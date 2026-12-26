/**
 * Centralized application state, URL sync-key ingestion (scrubbed from history),
 * sessionStorage navigation persistence (Rule 13), and deterministic modal/history coordination.
 */
import { APP_CONFIG } from './config.js';
import { FOLDER_COLORS } from './constants.js';
import { generatePrivateSyncKey } from './security.js';
import {
  safeLocalGet,
  safeLocalSet,
  safeLocalRemove,
  safeSessionGet,
  safeSessionSet,
  safeSessionRemove,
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
      // 1. Prefer fragment `#sync=...` (never transmitted to servers or Referer headers)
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

      // 2. Legacy `?sync=...` backward compatibility — read and scrub immediately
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

  // Commercial multi-user mode: mint a private 128-bit CSPRNG key
  const generated = generatePrivateSyncKey();
  safeLocalSet('sn_sync_key', generated);
  return generated;
}

export function loadStoredPassphrase(syncKey) {
  const fromSession = safeSessionGet(`sn_e2ee_${syncKey}`, '');
  if (fromSession) return { passphrase: fromSession, remember: false };
  const fromLocal = safeLocalGet(`sn_e2ee_persist_${syncKey}`, '');
  if (fromLocal) return { passphrase: fromLocal, remember: true };
  return { passphrase: '', remember: false };
}

export function saveStoredPassphrase(syncKey, passphrase, remember = false) {
  if (!passphrase) {
    safeSessionRemove(`sn_e2ee_${syncKey}`);
    safeLocalRemove(`sn_e2ee_persist_${syncKey}`);
    return;
  }
  safeSessionSet(`sn_e2ee_${syncKey}`, passphrase);
  if (remember) {
    safeLocalSet(`sn_e2ee_persist_${syncKey}`, passphrase);
  } else {
    safeLocalRemove(`sn_e2ee_persist_${syncKey}`);
  }
}

const initialSyncKey = resolveInitialSyncKey();
const initialCrypto = loadStoredPassphrase(initialSyncKey);

export const state = {
  items: [],
  dismissedCatalogIds: [],
  updatedAt: 0,

  // Navigation & UI
  currentFolderId: null,
  expandedFolders: new Set(),
  searchQuery: '',
  typeFilter: 'all', // 'all' | 'folder' | 'file' | 'playlist' | 'link'
  viewMode: safeLocalGet('sn_view_mode', 'grid') === 'list' ? 'list' : 'grid',
  openMenuFileId: null,

  // Active modals & viewers
  activeModal: null, // 'folder' | 'file' | 'link' | 'cloud' | 'move' | 'playlist' | 'episode' | 'unlock'
  editingFolderId: null,
  editingFileId: null,
  editingLinkId: null,
  editingPlaylistId: null,
  editingEpisodeId: null,
  viewingFileId: null,
  viewingPlaylistId: null,
  activeEpisodeId: null,
  episodeSearchQuery: '',
  playbackRate: Number(safeLocalGet('sn_playback_rate', '1')) || 1,

  // Multi-select & move
  selectMode: false,
  selectedIds: new Set(),
  movingIds: [],

  // Folder picker temp state
  selectedColor: FOLDER_COLORS[1].hex,
  selectedIcon: '',

  // Cloud sync & security config
  syncKey: initialSyncKey,
  firebaseUrl: safeLocalGet('sn_firebase_url', ''),
  gdriveUrl: safeLocalGet('sn_gdrive_url', ''),
  gdriveSecret: safeLocalGet('sn_gdrive_secret', ''),
  e2eePassphrase: initialCrypto.passphrase,
  e2eeRemember: initialCrypto.remember,
  e2eeLocked: false,
  pendingEncryptedEnvelope: null,

  // Sync runtime coordination
  lastCloudKey: null,
  lastRev: null,
  hasPendingPush: false,
  isPulling: false,
  isPushing: false,
  pushQueued: false,
  inFlightRevs: new Set(),
  sse: null,
  sseReconnectTimer: null,
  sseReconnectAttempts: 0,
  pollTimer: null,
  syncStatus: 'local', // 'syncing' | 'online' | 'local' | 'locked' | 'error'
  syncLabel: 'Initializing...',
};

/**
 * Persist current navigation location in sessionStorage ONLY (Rule 13).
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
 * @returns {{ folderId: string|null, fileId: string|null, playlistId: string|null, episodeId: string|null } | null}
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

/**
 * Push a structured history snapshot so browser Back works predictably on mobile & desktop.
 */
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

/**
 * Replace current history entry without adding a new stack frame.
 */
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

/**
 * Close an active modal cleanly while keeping browser history stack synchronized.
 * Fixes the undefined `closeModalViaHistory` ReferenceError and modal-submit history leaks.
 * @param {string} modalName
 * @param {() => void} closeDomFn
 * @param {boolean} [preferReplace=false] Use replaceState on form submit so subsequent navigation never collides with async popstate
 */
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
