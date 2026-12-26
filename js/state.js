/**
 * Centralized application state, URL sync-key ingestion (scrubbed from history),
 * non-extractable vault passphrase coordination, dirty/tombstone tracking,
 * sessionStorage navigation persistence (Rule 14), and deterministic modal/history coordination.
 */
import { APP_CONFIG } from './config.js';
import { FOLDER_COLORS, SORT_MODES, SYNC_PROVIDERS } from './constants.js';
import { generatePrivateSyncKey } from './security.js';
import {
  safeLocalGet,
  safeLocalSet,
  safeLocalRemove,
  safeSessionGet,
  safeSessionSet,
  safeSessionRemove,
  saveVaultPassphrase,
  loadVaultPassphrase,
} from './storage.js';

/**
 * Extract sync key from URL hash (`#sync=...`) or legacy query (`?sync=...`),
 * immediately scrubbing the sensitive parameter from the browser address bar.
 * @returns {string}
 */
function resolveInitialSyncKey() {
  let fromUrl = '';

  try {
    if (typeof location !== 'undefined') {
      if (location.hash && location.hash.length > 1) {
        const hashParams = new URLSearchParams(location.hash.slice(1));
        const hashSync = (hashParams.get('sync') || '').trim();
        if (hashSync) {
          fromUrl = hashSync;
          hashParams.delete('sync');
          const nextHash = hashParams.toString();
          const cleanUrl = `${location.pathname}${location.search}${nextHash ? `#${nextHash}` : ''}`;
          if (typeof history !== 'undefined') history.replaceState(history.state, '', cleanUrl);
        }
      }

      if (!fromUrl && location.search) {
        const queryParams = new URLSearchParams(location.search);
        const querySync = (queryParams.get('sync') || '').trim();
        if (querySync) {
          fromUrl = querySync;
          queryParams.delete('sync');
          const nextQuery = queryParams.toString();
          const cleanUrl = `${location.pathname}${nextQuery ? `?${nextQuery}` : ''}${location.hash}`;
          if (typeof history !== 'undefined') history.replaceState(history.state, '', cleanUrl);
        }
      }
    }
  } catch {
    // Ignore history API errors in restricted contexts
  }

  if (fromUrl) {
    safeLocalSet('sn_sync_key', fromUrl);
    return fromUrl;
  }

  const stored = safeLocalGet('sn_sync_key', '').trim();
  if (stored) return stored;

  if (APP_CONFIG.defaultSyncKey) {
    return APP_CONFIG.defaultSyncKey;
  }

  const generated = generatePrivateSyncKey();
  safeLocalSet('sn_sync_key', generated);
  return generated;
}

function resolveInitialProvider() {
  const stored = safeLocalGet('sn_sync_provider', '').trim();
  if (stored === 'ntfy' || stored === 'cloud') return SYNC_PROVIDERS.CLOUD;
  if (stored === SYNC_PROVIDERS.GITHUB || stored === SYNC_PROVIDERS.FIREBASE || stored === SYNC_PROVIDERS.CUSTOM) {
    return stored;
  }
  // Seamless migration: if user had a Firebase URL configured in v27, default to firebase
  if (safeLocalGet('sn_firebase_url', '').trim()) return SYNC_PROVIDERS.FIREBASE;
  return SYNC_PROVIDERS.CLOUD;
}

function resolveInitialTheme() {
  const stored = safeLocalGet('sn_theme', '').trim();
  if (stored === 'light' || stored === 'dark') return stored;
  return 'dark';
}

function resolveInitialSortMode() {
  const stored = safeLocalGet('sn_sort_mode', SORT_MODES.MANUAL).trim();
  return Object.values(SORT_MODES).includes(stored) ? stored : SORT_MODES.MANUAL;
}

/**
 * Synchronous session-only passphrase peek (async IndexedDB non-extractable vault loads in initApp).
 */
export function loadStoredPassphrase(syncKey) {
  const fromSession = safeSessionGet(`sn_e2ee_${syncKey}`, '');
  if (fromSession) return { passphrase: fromSession, remember: false };
  return { passphrase: '', remember: false };
}

/**
 * Persist passphrase securely:
 * - Session-only: stored only in sessionStorage
 * - Remembered: wrapped by a NON-EXTRACTABLE AES-GCM CryptoKey inside IndexedDB `vault_keys`
 *   (NEVER plaintext in localStorage!)
 */
export async function saveStoredPassphrase(syncKey, passphrase, remember = false) {
  safeLocalRemove(`sn_e2ee_persist_${syncKey}`);
  if (!passphrase) {
    safeSessionRemove(`sn_e2ee_${syncKey}`);
    await saveVaultPassphrase(syncKey, '');
    state.e2eeProtectedByDeviceKey = false;
    return;
  }
  safeSessionSet(`sn_e2ee_${syncKey}`, passphrase);
  if (remember) {
    const ok = await saveVaultPassphrase(syncKey, passphrase);
    state.e2eeProtectedByDeviceKey = ok;
  } else {
    await saveVaultPassphrase(syncKey, '');
    state.e2eeProtectedByDeviceKey = true;
  }
}

/**
 * Hydrate remembered passphrase from the non-extractable IndexedDB vault on startup or room switch.
 */
export async function hydrateVaultPassphrase(syncKey) {
  const res = await loadVaultPassphrase(syncKey);
  state.e2eePassphrase = res.passphrase;
  state.e2eeRemember = res.remember;
  state.e2eeProtectedByDeviceKey = res.protectedByDeviceKey;
  return res;
}

const initialSyncKey = resolveInitialSyncKey();
const initialCrypto = loadStoredPassphrase(initialSyncKey);

export const state = {
  items: [],
  dismissedCatalogIds: [],
  purgedIds: {},
  dirtyIds: new Set(),
  updatedAt: 0,

  // Navigation, Theme & UI
  currentFolderId: null,
  expandedFolders: new Set(),
  searchQuery: '',
  typeFilter: 'all', // 'all' | 'folder' | 'file' | 'playlist' | 'link'
  tagFilter: '',
  sortMode: resolveInitialSortMode(),
  viewMode: safeLocalGet('sn_view_mode', 'grid') === 'list' ? 'list' : 'grid',
  theme: resolveInitialTheme(),
  openMenuFileId: null,

  // Active modals & viewers
  activeModal: null, // 'folder' | 'file' | 'link' | 'cloud' | 'move' | 'playlist' | 'episode' | 'unlock' | 'palette' | 'encryptBackup'
  activeSettingsTab: 'sync', // 'sync' | 'security' | 'storage' | 'backup'
  editingFolderId: null,
  editingFileId: null,
  editingLinkId: null,
  editingPlaylistId: null,
  editingEpisodeId: null,
  fileEditorMode: 'markdown', // 'markdown' | 'html'
  fileEditorLayout: 'split', // 'write' | 'split' | 'preview'
  viewingFileId: null,
  viewingPlaylistId: null,
  activeEpisodeId: null,
  episodeSearchQuery: '',
  playlistSidebarTab: 'episodes', // 'episodes' | 'bookmarks'
  playbackRate: Number(safeLocalGet('sn_playback_rate', '1')) || 1,

  // Multi-select & move
  selectMode: false,
  selectedIds: new Set(),
  movingIds: [],

  // Folder picker temp state
  selectedColor: FOLDER_COLORS[0].hex,
  selectedIcon: '',

  // Cloud sync & multi-provider config
  syncProvider: resolveInitialProvider(),
  syncKey: initialSyncKey,
  githubToken: safeLocalGet('sn_github_token', ''),
  githubGistId: safeLocalGet('sn_github_gist_id', ''),
  firebaseUrl: safeLocalGet('sn_firebase_url', ''),
  firebaseAuthToken: safeLocalGet('sn_firebase_auth', ''),
  customSyncUrl: safeLocalGet('sn_custom_sync_url', ''),
  customSyncToken: safeLocalGet('sn_custom_sync_token', ''),
  gdriveUrl: safeLocalGet('sn_gdrive_url', ''),
  gdriveSecret: safeLocalGet('sn_gdrive_secret', ''),

  // Vault / E2EE security state
  e2eePassphrase: initialCrypto.passphrase,
  e2eeRemember: initialCrypto.remember,
  e2eeProtectedByDeviceKey: false,
  e2eeLocked: false,
  manualVaultLocked: false,
  autoLockMinutes: Number(safeLocalGet('sn_autolock_min', '0')) || 0,
  pendingEncryptedEnvelope: null,

  // Sync runtime coordination & health telemetry
  lastCloudKey: null,
  lastRev: null,
  hasPendingPush: false,
  cloudAttachmentExpiresAt: null,
  lastSyncedAt: null,
  lastSyncError: '',
  syncLog: [],
  isPulling: false,
  isPushing: false,
  pushQueued: false,
  inFlightRevs: new Set(),
  sse: null,
  sseConnected: false,
  sseReconnectTimer: null,
  sseReconnectAttempts: 0,
  pollTimer: null,
  renewTimer: null,
  backoffUntil: 0,
  backoffMs: 0,
  syncStatus: 'local', // 'syncing' | 'online' | 'pending' | 'local' | 'locked' | 'error'
  syncLabel: 'Initializing...',
};

/**
 * Mark one or more item IDs as locally mutated so 3-way sync preserves them cleanly.
 * @param {string | string[]} ids
 */
export function markItemsDirty(ids) {
  const list = Array.isArray(ids) ? ids : [ids];
  for (const id of list) {
    if (typeof id === 'string' && id) state.dirtyIds.add(id);
  }
}

/**
 * Record permanently purged item IDs as tombstones so they never resurrect on merge.
 * @param {string | string[]} ids
 */
export function recordPurgedItems(ids) {
  const now = Date.now();
  const list = Array.isArray(ids) ? ids : [ids];
  for (const id of list) {
    if (typeof id === 'string' && id) {
      state.purgedIds[id] = now;
      state.dirtyIds.delete(id);
    }
  }
}

/**
 * Append a compact diagnostic entry to the in-memory Sync Activity Log.
 * @param {'info'|'success'|'warn'|'error'} kind
 * @param {string} message
 */
export function addSyncLog(kind, message) {
  state.syncLog.unshift({ ts: Date.now(), kind, message: String(message) });
  if (state.syncLog.length > 20) state.syncLog.length = 20;
}

/**
 * Apply active visual theme ('dark' | 'light') to document root & meta theme-color.
 * @param {'dark'|'light'} nextTheme
 */
export function applyTheme(nextTheme) {
  const theme = nextTheme === 'light' ? 'light' : 'dark';
  state.theme = theme;
  safeLocalSet('sn_theme', theme);
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', theme === 'light' ? '#f6f5f1' : '#0c0d10');
  }
}

/**
 * Persist current navigation location in sessionStorage ONLY (Rule 14).
 * Refreshes & app switches restore position; fresh launches open at Home/Root.
 */
export function saveNavPosition() {
  safeSessionSet(
    `sn_nav_${state.syncKey}`,
    JSON.stringify({
      folderId: state.currentFolderId || null,
      fileId: state.viewingFileId || null,
      playlistId: state.viewingPlaylistId || null,
      episodeId: state.activeEpisodeId || null,
    })
  );
}

/**
 * Load saved session navigation position (and clean up any legacy localStorage entry).
 */
export function loadNavPosition() {
  safeLocalRemove(`sn_nav_${state.syncKey}`);
  const raw = safeSessionGet(`sn_nav_${state.syncKey}`, '');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function pushHistoryState() {
  saveNavPosition();
  try {
    history.pushState(
      {
        folderId: state.currentFolderId,
        fileId: state.viewingFileId,
        playlistId: state.viewingPlaylistId,
        modal: state.activeModal || null,
      },
      ''
    );
  } catch {
    // Ignore restricted history API contexts
  }
}

export function replaceHistoryState() {
  saveNavPosition();
  try {
    history.replaceState(
      {
        folderId: state.currentFolderId,
        fileId: state.viewingFileId,
        playlistId: state.viewingPlaylistId,
        modal: state.activeModal || null,
      },
      ''
    );
  } catch {
    // Ignore restricted history API contexts
  }
}

export function closeModalCleanly(modalName, closeDomFn, preferReplace = false) {
  const wasActive = state.activeModal === modalName;
  closeDomFn();
  if (!wasActive) return;

  if (preferReplace) {
    replaceHistoryState();
  } else if (history.state && history.state.modal === modalName) {
    history.back();
  }
}
