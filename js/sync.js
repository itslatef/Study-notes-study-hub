/**
 * Hardened Multi-Backend Cloud Sync Engine (`v29`):
 * - Strict async mutex eliminates pull/push/room-switch race conditions
 * - Fixes `hasPendingPush` deadlock: pending edits ALWAYS flush even when remote rev matches
 * - True 3-way conflict merge with `dirtyIds` + 30-day `purgedIds` tombstones (zero deleted-item resurrection)
 * - Default Provider: **Folio Cloud (CORS-native, permanent, zero 3h expiry)** via textdb.dev with:
 *     • Pure CORS Simple Request `POST` (`Content-Type: text/plain`, zero preflight, zero ntfy 40399 blocks)
 *     • Native GZIP compression (~3× smaller) + automatic multi-chunking for large vaults
 *     • 80-byte `-meta` revision polling (fast ~10s cross-device live sync with minimal bandwidth)
 *     • Automatic one-time zero-data-loss migration from legacy `ntfy.sh` (read-only GET)
 * - Additional Permanent Providers: GitHub Private Gist, Authenticated Firebase RTDB, Custom HTTPS Bearer REST
 * - Transparent Web Crypto AES-256-GCM + AAD End-to-End Encryption (`sn-e2ee-v2`, backward-compatible with `v1`)
 * - Permanent videos-catalog.json sync with Roman-numeral-safe deduplication & strict deletion/rename respect
 */
import { APP_CONFIG } from './config.js';
import {
  CATALOG_SUBJECT_ALIASES,
  ITEM_TYPES,
  SPECIAL_VIEW_IDS,
  SYNC_PROVIDERS,
} from './constants.js';
import {
  state,
  saveStoredPassphrase,
  hydrateVaultPassphrase,
  saveNavPosition,
  addSyncLog,
} from './state.js';
import {
  readLocalState,
  writeLocalState,
  safeLocalSet,
  deleteVideoBlobs,
} from './storage.js';
import {
  generateSecureId,
  isSafeNtfyAttachmentUrl,
  isSafeHttpUrl,
  sanitizeFirebaseUrl,
  sanitizeCustomSyncUrl,
  sanitizeGistId,
  sanitizeItemsList,
  sanitizeEpisode,
  sanitizePurgedIds,
  readResponseTextWithLimit,
} from './security.js';
import {
  isEncryptedPayload,
  encryptPayload,
  decryptPayload,
  compressTextGzipBase64,
  decompressGzipBase64,
} from './crypto.js';
import { mergeItemLists, extractVideoBlobIds } from './items.js';

let hooks = {
  onRenderAll: () => {},
  onRenderPlaylist: () => {},
  onSyncStatusChange: () => {},
  onLockedWorkspace: () => {},
  onCloseDeletedViewers: () => {},
};

// Strict FIFO async mutex so pull / push / room-switch NEVER interleave
let syncMutexChain = Promise.resolve();
function withSyncLock(fn) {
  const next = syncMutexChain.then(fn, fn);
  syncMutexChain = next.catch(() => {});
  return next;
}

export function registerSyncHooks(nextHooks) {
  hooks = { ...hooks, ...nextHooks };
}

export function getProviderDisplayName(provider = state.syncProvider) {
  switch (provider) {
    case SYNC_PROVIDERS.GITHUB:
      return 'GitHub Gist';
    case SYNC_PROVIDERS.FIREBASE:
      return 'Firebase RTDB';
    case SYNC_PROVIDERS.CUSTOM:
      return 'Custom HTTPS';
    case SYNC_PROVIDERS.CLOUD:
    default:
      return 'Folio Cloud';
  }
}

export function setSyncIndicator(status, label) {
  state.syncStatus = status;
  if (label) {
    state.syncLabel = label;
  } else if (status === 'syncing') {
    state.syncLabel = 'Synchronizing...';
  } else if (status === 'pending') {
    state.syncLabel = 'Pending Sync';
  } else if (status === 'online') {
    state.syncLabel = state.e2eePassphrase ? 'Encrypted & Synced' : 'Synchronized';
  } else if (status === 'locked') {
    state.syncLabel = 'Vault Locked';
  } else if (status === 'error') {
    state.syncLabel = 'Sync Error';
  } else {
    state.syncLabel = 'Saved Locally';
  }
  hooks.onSyncStatusChange(status, state.syncLabel);
}

export function getTopicName(syncKey = state.syncKey) {
  const clean = String(syncKey || APP_CONFIG.defaultSyncKey || 'workspace')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48);
  return `sn_study_cloud_${clean}`;
}

export function getCloudSlotKey(syncKey = state.syncKey) {
  const clean = String(syncKey || APP_CONFIG.defaultSyncKey || 'workspace')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 56);
  return `folio-v1-${clean}`;
}

export function normalizeCatalogName(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeCatalogLesson(text) {
  return normalizeCatalogName(text).replace(/^0+(\d+)\b/, '$1');
}

function normalizeRomanNumerals(normText) {
  return String(normText || '')
    .replace(/\biv\b/g, '4')
    .replace(/\biii\b/g, '3')
    .replace(/\bii\b/g, '2')
    .replace(/\bi\b/g, '1');
}

function extractLeadingNumber(normText) {
  const m = String(normText || '').match(/^(\d+(?:\s+\d+)?)\b/);
  return m ? m[1] : null;
}

/**
 * Exact-first lesson folder matcher that prevents "1" matching "10"
 * and treats Roman numerals (`II` == `2`, `III` == `3`) consistently.
 */
export function isCatalogLessonMatch(folderName, targetLessonName) {
  const fn = normalizeCatalogLesson(folderName);
  const target = normalizeCatalogLesson(targetLessonName);
  if (!fn || !target) return false;
  if (fn === target) return true;

  const fnRom = normalizeRomanNumerals(fn);
  const targetRom = normalizeRomanNumerals(target);
  if (fnRom === targetRom) return true;

  if (fnRom.length < 4 || targetRom.length < 4) return false;
  const n1 = extractLeadingNumber(fnRom);
  const n2 = extractLeadingNumber(targetRom);
  if (n1 !== null && n2 !== null && n1 !== n2) return false;

  return fnRom.includes(targetRom) || targetRom.includes(fnRom);
}

/**
 * Extract all catalog dismissal tokens for a list of items (works for BOTH `fld-cat-*`/`vid-cat-*`
 * AND random-ID playlists published by `upload_studyhub.py` via their GitHub release tags).
 * @param {object[]} items
 * @returns {string[]}
 */
export function extractCatalogDismissalTokens(items) {
  const tokens = new Set();
  for (const item of items || []) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.id === 'string') {
      if (item.id.startsWith('fld-cat-')) {
        tokens.add(item.id);
        const slug = item.id.slice('fld-cat-'.length).toLowerCase();
        if (slug) {
          tokens.add(`vid-cat-${slug}`);
          tokens.add(`tag:${slug}`);
        }
      } else if (item.id.startsWith('vid-cat-')) {
        tokens.add(item.id);
        const slug = item.id.slice('vid-cat-'.length).toLowerCase();
        if (slug) {
          tokens.add(`fld-cat-${slug}`);
          tokens.add(`tag:${slug}`);
        }
      }
    }
    if (item.type === ITEM_TYPES.PLAYLIST && Array.isArray(item.episodes)) {
      for (const ep of item.episodes) {
        const m = String(ep?.url || '').match(/\/releases\/download\/([^/?#]+)\//i);
        if (m && m[1]) {
          const slug = decodeURIComponent(m[1]).replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
          if (slug) {
            tokens.add(`tag:${slug}`);
            tokens.add(`fld-cat-${slug}`);
            tokens.add(`vid-cat-${slug}`);
          }
        }
      }
    }
  }
  return Array.from(tokens);
}

export async function persistLocalSnapshot() {
  state.purgedIds = sanitizePurgedIds(state.purgedIds);
  await writeLocalState(state.syncKey, {
    items: state.items,
    dismissedCatalogIds: state.dismissedCatalogIds,
    purgedIds: state.purgedIds,
    dirtyIds: Array.from(state.dirtyIds || []),
    updatedAt: state.updatedAt,
    lastCloudKey: state.lastCloudKey,
    lastRev: state.lastRev,
    hasPendingPush: state.hasPendingPush,
    lastSyncedAt: state.lastSyncedAt,
  });
}

function reconcileActiveViewsAfterRemoteUpdate() {
  let navChanged = false;
  if (
    state.currentFolderId &&
    !SPECIAL_VIEW_IDS.has(state.currentFolderId) &&
    !state.items.some((i) => i.id === state.currentFolderId && i.type === ITEM_TYPES.FOLDER && !i.deletedAt)
  ) {
    state.currentFolderId = null;
    navChanged = true;
  }

  const deletedViewingFile = Boolean(
    state.viewingFileId &&
    !state.items.some((i) => i.id === state.viewingFileId && i.type === ITEM_TYPES.FILE && !i.deletedAt)
  );
  const deletedViewingPlaylist = Boolean(
    state.viewingPlaylistId &&
    !state.items.some((i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST && !i.deletedAt)
  );

  if (deletedViewingFile || deletedViewingPlaylist) {
    hooks.onCloseDeletedViewers({ file: deletedViewingFile, playlist: deletedViewingPlaylist });
  }
  if (navChanged) {
    saveNavPosition();
  }
}

async function decodeRemotePayload(rawRemote, remoteKey, remoteRev) {
  if (isEncryptedPayload(rawRemote)) {
    if (!state.e2eePassphrase) {
      state.e2eeLocked = true;
      state.pendingEncryptedEnvelope = {
        envelope: rawRemote,
        key: remoteKey,
        rev: remoteRev || rawRemote.rev || null,
      };
      setSyncIndicator('locked', 'Vault Locked');
      hooks.onLockedWorkspace(false);
      return null;
    }

    try {
      const decrypted = await decryptPayload(rawRemote, state.e2eePassphrase, { roomId: state.syncKey });
      state.e2eeLocked = false;
      state.pendingEncryptedEnvelope = null;
      return decrypted;
    } catch {
      state.e2eeLocked = true;
      state.pendingEncryptedEnvelope = {
        envelope: rawRemote,
        key: remoteKey,
        rev: remoteRev || rawRemote.rev || null,
      };
      setSyncIndicator('locked', 'Wrong Passphrase');
      hooks.onLockedWorkspace(true);
      return null;
    }
  }

  state.e2eeLocked = false;
  state.pendingEncryptedEnvelope = null;
  return rawRemote;
}

/**
 * Unlock an encrypted or manually locked vault using the user's passphrase.
 */
export async function unlockEncryptedWorkspace(passphrase, remember = false) {
  const pending = state.pendingEncryptedEnvelope;
  if (!pending || !pending.envelope) {
    if (state.manualVaultLocked && state.e2eePassphrase && passphrase !== state.e2eePassphrase) {
      throw new Error('Incorrect passphrase');
    }
    state.e2eePassphrase = passphrase;
    state.e2eeRemember = remember;
    await saveStoredPassphrase(state.syncKey, passphrase, remember);
    state.e2eeLocked = false;
    state.manualVaultLocked = false;
    addSyncLog('success', 'Vault unlocked');
    setSyncIndicator('online', 'Encrypted & Synced');
    hooks.onRenderAll();
    return true;
  }

  const decrypted = await decryptPayload(pending.envelope, passphrase, { roomId: state.syncKey });

  state.e2eePassphrase = passphrase;
  state.e2eeRemember = remember;
  await saveStoredPassphrase(state.syncKey, passphrase, remember);
  state.e2eeLocked = false;
  state.manualVaultLocked = false;
  state.pendingEncryptedEnvelope = null;

  if (decrypted && Array.isArray(decrypted.items)) {
    await applyRemoteSnapshot(
      decrypted.items,
      decrypted.updatedAt || pending.envelope.updatedAt,
      pending.key,
      decrypted.rev || pending.rev,
      decrypted.dismissedCatalogIds,
      decrypted.purgedIds
    );
  }
  addSyncLog('success', 'Decrypted cloud workspace (AES-256-GCM)');
  setSyncIndicator('online', 'Encrypted & Synced');
  return true;
}

const LEGACY_STARTER_IDS = new Set(['fld-math', 'fld-cs', 'fld-db', 'fil-calculus', 'fil-algo']);

/**
 * Apply a validated remote snapshot (Rule 5: merge ONLY when `hasPendingPush === true`,
 * or on a one-time legacy v27->v30 upgrade where local has unpushed non-purged items).
 * Uses tombstone-safe merging (`purgedIds` + `dismissedCatalogIds`) so deleted items never
 * resurrect and unpushed local notes are NEVER silently dropped.
 */
export async function applyRemoteSnapshot(
  rawRemoteItems,
  remoteUpdatedAt,
  remoteKey = null,
  remoteRev = null,
  remoteDismissedIds = null,
  remotePurgedIds = null,
  skipAutoPushAfterMerge = false
) {
  const remoteItems = sanitizeItemsList(rawRemoteItems);
  const mergedDismissed = Array.from(new Set([
    ...(Array.isArray(state.dismissedCatalogIds) ? state.dismissedCatalogIds : []),
    ...(Array.isArray(remoteDismissedIds) ? remoteDismissedIds.filter((x) => typeof x === 'string') : []),
  ]));
  state.dismissedCatalogIds = mergedDismissed;

  const cleanRemotePurged = sanitizePurgedIds(remotePurgedIds);
  const mergedPurged = sanitizePurgedIds({ ...state.purgedIds });
  for (const [id, ts] of Object.entries(cleanRemotePurged)) {
    if (!mergedPurged[id] || ts > mergedPurged[id]) {
      mergedPurged[id] = ts;
    }
  }
  state.purgedIds = mergedPurged;

  const prevItems = state.items;
  let shouldMerge = Boolean(state.hasPendingPush);

  // One-time upgrade safety: if a legacy v27 device (!lastRev) has local non-starter items
  // missing from remote and not explicitly purged/dismissed, preserve them cleanly via merge!
  if (!shouldMerge && !state.lastRev && prevItems.length > 0) {
    const remoteIds = new Set(remoteItems.map((i) => i.id));
    const dismissedSet = new Set(mergedDismissed);
    const hasUnpushedLegacyItems = prevItems.some((item) => {
      if (!item || !item.id || LEGACY_STARTER_IDS.has(item.id)) return false;
      if (remoteIds.has(item.id) || dismissedSet.has(item.id)) return false;
      const purgedAt = Number(mergedPurged[item.id]) || 0;
      return !(purgedAt > 0 && purgedAt >= (item.updatedAt || 0));
    });
    if (hasUnpushedLegacyItems) {
      shouldMerge = true;
      state.hasPendingPush = true;
    }
  }

  if (shouldMerge) {
    state.items = sanitizeItemsList(
      mergeItemLists(state.items, remoteItems, {
        dismissedIds: mergedDismissed,
        dirtyIds: state.dirtyIds,
        purgedIds: mergedPurged,
      })
    );
    state.updatedAt = Math.max(Date.now(), state.updatedAt || 0, Number(remoteUpdatedAt) || 0);
  } else {
    state.items = remoteItems;
    state.updatedAt = Number(remoteUpdatedAt) || Date.now();
    state.dirtyIds.clear();
  }

  if (remoteKey) state.lastCloudKey = remoteKey;
  if (remoteRev) state.lastRev = remoteRev;
  state.lastSyncedAt = Date.now();

  if (!shouldMerge && prevItems.length > 0) {
    const survivingBlobs = new Set(extractVideoBlobIds(state.items));
    const removedBlobs = extractVideoBlobIds(prevItems).filter((id) => !survivingBlobs.has(id));
    if (removedBlobs.length > 0) {
      deleteVideoBlobs(removedBlobs).catch(() => {});
    }
  }

  reconcileActiveViewsAfterRemoteUpdate();
  await persistLocalSnapshot();
  hooks.onRenderAll();
  if (state.viewingPlaylistId) {
    hooks.onRenderPlaylist();
  }

  if (shouldMerge && !skipAutoPushAfterMerge) {
    await executePushLocked({ isMigration: false });
  }
}

/* ==================== FOLIO CLOUD (CORS-NATIVE PERMANENT RELAY) ==================== */

async function postTextDbSlot(slotName, textBody) {
  const url = `${APP_CONFIG.cloudRelayOrigin}/api/data/${encodeURIComponent(slotName)}`;
  const res = await fetch(url, {
    method: 'POST',
    // Strictly `text/plain` without charset -> CORS Simple Request (zero preflight roundtrip!)
    headers: { 'Content-Type': 'text/plain' },
    body: textBody,
  });
  if (!res.ok) {
    const err = new Error(`Folio Cloud write failed (HTTP ${res.status})`);
    err.status = res.status;
    throw err;
  }
  return res;
}

async function getTextDbSlot(slotName, maxBytes = APP_CONFIG.maxNtfyAttachmentBytes) {
  const url = `${APP_CONFIG.cloudRelayOrigin}/api/data/${encodeURIComponent(slotName)}?_t=${Date.now()}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    const err = new Error(`Folio Cloud read failed (HTTP ${res.status})`);
    err.status = res.status;
    throw err;
  }
  return readResponseTextWithLimit(res, maxBytes);
}

/**
 * Push a JSON string to Folio Cloud with automatic GZIP compression (~3× smaller)
 * and transparent multi-chunking if the compressed payload exceeds 680 KB.
 */
async function pushToFolioCloud(body, currentRev, updatedAt) {
  const slotKey = getCloudSlotKey();
  const limit = APP_CONFIG.textdbChunkLimitBytes;

  let wireString = body;
  let compressedB64 = await compressTextGzipBase64(body);

  if (compressedB64 && compressedB64.length + 120 < body.length) {
    if (compressedB64.length <= limit) {
      wireString = JSON.stringify({
        format: 'sn-gz-v1',
        rev: currentRev,
        updatedAt,
        gz: compressedB64,
      });
    } else {
      // Multi-chunk upload for massive multi-megabyte workspaces
      const chunkSize = 620 * 1024;
      const chunks = [];
      for (let i = 0; i < compressedB64.length; i += chunkSize) {
        chunks.push(compressedB64.slice(i, i + chunkSize));
      }
      if (chunks.length > 24) {
        throw new Error('Workspace exceeds 15 MB cloud limit — switch to GitHub Private Gist or Custom HTTPS');
      }
      for (let i = 0; i < chunks.length; i++) {
        await postTextDbSlot(`${slotKey}-c${i}`, chunks[i]);
      }
      wireString = JSON.stringify({
        format: 'sn-chunked-v1',
        rev: currentRev,
        updatedAt,
        count: chunks.length,
        compressed: true,
      });
    }
  } else if (new TextEncoder().encode(body).byteLength > limit) {
    // Fallback chunking without gzip
    const chunkSize = 600 * 1024;
    const chunks = [];
    for (let i = 0; i < body.length; i += chunkSize) {
      chunks.push(body.slice(i, i + chunkSize));
    }
    for (let i = 0; i < chunks.length; i++) {
      await postTextDbSlot(`${slotKey}-c${i}`, chunks[i]);
    }
    wireString = JSON.stringify({
      format: 'sn-chunked-v1',
      rev: currentRev,
      updatedAt,
      count: chunks.length,
      compressed: false,
    });
  }

  await postTextDbSlot(slotKey, wireString);

  // Publish lightweight 80-byte revision beacon for zero-waste polling
  postTextDbSlot(`${slotKey}-meta`, JSON.stringify({ rev: currentRev, updatedAt })).catch(() => {});

  return { cloudKey: currentRev, expiresAt: null };
}

/**
 * Unwrap a Folio Cloud envelope (`sn-gz-v1`, `sn-chunked-v1`, or plain JSON) into a parsed object.
 */
async function unwrapFolioCloudPayload(rawText, slotKey) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;
  const parsed = JSON.parse(trimmed);
  if (!parsed || typeof parsed !== 'object') return null;

  if (parsed.format === 'sn-gz-v1' && typeof parsed.gz === 'string') {
    const inflated = await decompressGzipBase64(parsed.gz);
    return JSON.parse(inflated);
  }

  if (parsed.format === 'sn-chunked-v1' && Number.isInteger(parsed.count) && parsed.count > 0 && parsed.count <= 24) {
    const parts = await Promise.all(
      Array.from({ length: parsed.count }, (_, idx) => getTextDbSlot(`${slotKey}-c${idx}`, 1024 * 1024))
    );
    const joined = parts.join('');
    const jsonStr = parsed.compressed ? await decompressGzipBase64(joined) : joined;
    return JSON.parse(jsonStr);
  }

  return parsed;
}

/**
 * One-time read-only legacy recovery from `ntfy.sh` (`GET` still works in browsers!).
 * Guarantees 100% zero-data-loss migration when moving from `ntfy.sh` (which blocked browser PUT with 40399)
 * to permanent Folio Cloud.
 */
async function fetchLegacyNtfySnapshotReadOnly() {
  try {
    const topic = getTopicName();
    const res = await fetch(
      `${APP_CONFIG.ntfyOrigin}/${encodeURIComponent(topic)}/json?poll=1&since=all&_t=${Date.now()}`,
      { cache: 'no-store' }
    );
    if (!res.ok) return null;
    const text = await readResponseTextWithLimit(res, 4 * 1024 * 1024);
    const lines = text.trim().split('\n').filter(Boolean);

    const candidates = [];
    for (const line of lines) {
      try {
        const evt = JSON.parse(line);
        if (evt.event !== 'message') continue;
        if (evt.attachment && isSafeNtfyAttachmentUrl(evt.attachment.url)) {
          candidates.push({
            key: String(evt.id || ''),
            url: evt.attachment.url,
            srvTime: typeof evt.time === 'number' ? evt.time : 0,
            expiresAt: evt.attachment.expires ? Number(evt.attachment.expires) * 1000 : null,
          });
        }
      } catch {
        // Ignore malformed NDJSON line
      }
    }

    candidates.sort((a, b) => b.srvTime - a.srvTime);
    const now = Date.now();
    for (const c of candidates) {
      if (c.expiresAt && c.expiresAt <= now) continue;
      try {
        const sep = c.url.includes('?') ? '&' : '?';
        const blobRes = await fetch(`${c.url}${sep}_t=${Date.now()}`, { cache: 'no-store' });
        if (!blobRes.ok) continue;
        const rawText = await readResponseTextWithLimit(blobRes);
        const parsed = JSON.parse(rawText);
        if (parsed && (Array.isArray(parsed.items) || isEncryptedPayload(parsed))) {
          return { key: c.key, raw: parsed };
        }
      } catch {
        // Continue to older candidate
      }
    }
  } catch {
    // Legacy ntfy unreachable — skip silently
  }
  return null;
}

/* ==================== OTHER CLOUD PROVIDER ADAPTERS ==================== */

function getFirebaseEndpointUrl() {
  const safeBase = sanitizeFirebaseUrl(state.firebaseUrl);
  if (!safeBase) throw new Error('Invalid Firebase Realtime DB URL (must be https://)');
  const base = `${safeBase}/study_hub/${encodeURIComponent(state.syncKey)}.json`;
  const auth = (state.firebaseAuthToken || '').trim();
  return auth ? `${base}?auth=${encodeURIComponent(auth)}` : base;
}

async function pushToProvider(body, currentRev, updatedAt) {
  const provider = state.syncProvider || SYNC_PROVIDERS.CLOUD;

  if (provider === SYNC_PROVIDERS.GITHUB) {
    const token = (state.githubToken || '').trim();
    if (!token) throw new Error('GitHub Personal Access Token (gist scope) is required');
    const gistFileName = `folio-${getTopicName()}.json`;
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
    const existingGistId = sanitizeGistId(state.githubGistId);
    if (existingGistId) {
      const res = await fetch(`${APP_CONFIG.githubApiOrigin}/gists/${encodeURIComponent(existingGistId)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          description: `Folio Encrypted Workspace (${state.syncKey.slice(0, 18)})`,
          files: { [gistFileName]: { content: body } },
        }),
      });
      if (!res.ok) throw new Error(`GitHub Gist PATCH failed (HTTP ${res.status})`);
      const gist = await res.json();
      return { cloudKey: gist?.history?.[0]?.version || gist?.updated_at || currentRev, expiresAt: null };
    }

    const res = await fetch(`${APP_CONFIG.githubApiOrigin}/gists`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        description: `Folio Workspace Vault (${state.syncKey.slice(0, 18)})`,
        public: false,
        files: { [gistFileName]: { content: body } },
      }),
    });
    if (!res.ok) throw new Error(`GitHub Gist creation failed (HTTP ${res.status})`);
    const created = await res.json();
    if (created?.id) {
      state.githubGistId = String(created.id);
      safeLocalSet('sn_github_gist_id', state.githubGistId);
      addSyncLog('info', `Created private GitHub Gist (${state.githubGistId.slice(0, 8)}…)`);
    }
    return { cloudKey: created?.history?.[0]?.version || created?.updated_at || currentRev, expiresAt: null };
  }

  if (provider === SYNC_PROVIDERS.FIREBASE) {
    const endpoint = getFirebaseEndpointUrl();
    const res = await fetch(endpoint, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    if (!res.ok) throw new Error(`Firebase PUT failed (HTTP ${res.status})`);
    return { cloudKey: currentRev, expiresAt: null };
  }

  if (provider === SYNC_PROVIDERS.CUSTOM) {
    const endpoint = sanitizeCustomSyncUrl(state.customSyncUrl);
    if (!endpoint) throw new Error('Invalid Custom Sync HTTPS URL');
    const headers = { 'Content-Type': 'application/json' };
    if (state.customSyncToken?.trim()) {
      headers.Authorization = `Bearer ${state.customSyncToken.trim()}`;
    }
    const res = await fetch(endpoint, { method: 'PUT', headers, body });
    if (!res.ok) throw new Error(`Custom endpoint PUT failed (HTTP ${res.status})`);
    return { cloudKey: currentRev, expiresAt: null };
  }

  // Default: Folio Cloud (CORS-native, permanent, gzip-compressed, auto-chunked)
  return pushToFolioCloud(body, currentRev, updatedAt);
}

/**
 * Internal locked push executor (must be called inside `withSyncLock`).
 */
async function executePushLocked({ isMigration = false } = {}) {
  state.isPushing = true;
  try {
    do {
      state.pushQueued = false;
      const currentRev = isMigration && state.lastRev ? state.lastRev : (state.lastRev || generateSecureId('rev'));
      state.lastRev = currentRev;
      state.inFlightRevs.add(currentRev);

      const plainPayload = {
        items: state.items,
        dismissedCatalogIds: state.dismissedCatalogIds,
        purgedIds: sanitizePurgedIds(state.purgedIds),
        updatedAt: state.updatedAt || Date.now(),
        rev: currentRev,
      };

      setSyncIndicator(
        'syncing',
        isMigration
          ? 'Migrating to Folio Cloud...'
          : (state.e2eePassphrase ? 'Encrypting & Syncing...' : 'Syncing Cloud...')
      );

      try {
        const wirePayload = state.e2eePassphrase
          ? await encryptPayload(plainPayload, state.e2eePassphrase, { roomId: state.syncKey })
          : plainPayload;
        const body = JSON.stringify(wirePayload);

        const result = await pushToProvider(body, currentRev, plainPayload.updatedAt);

        if (result.cloudKey) state.lastCloudKey = result.cloudKey;
        state.cloudAttachmentExpiresAt = result.expiresAt;
        state.lastSyncedAt = Date.now();
        state.lastSyncError = '';
        state.backoffMs = 0;
        state.backoffUntil = 0;

        if (state.lastRev === currentRev && !state.pushQueued) {
          state.hasPendingPush = false;
          state.dirtyIds.clear();
        }

        await persistLocalSnapshot();
        const provLabel = getProviderDisplayName();
        addSyncLog(
          'success',
          isMigration
            ? `Migrated ${state.items.length} items to ${provLabel}`
            : `Synced ${state.items.length} items to ${provLabel}`
        );
        setSyncIndicator(
          'online',
          state.e2eePassphrase ? `Encrypted (${provLabel})` : `Synced (${provLabel})`
        );
      } catch (err) {
        const msg = err?.message || 'Network unavailable';
        state.lastSyncError = msg;
        if (err?.status === 429) {
          state.backoffMs = Math.min((state.backoffMs || 5000) * 2, 60000);
          state.backoffUntil = Date.now() + state.backoffMs;
        }
        addSyncLog('error', `Push failed: ${msg}`);
        setSyncIndicator(
          state.hasPendingPush ? 'pending' : 'local',
          state.hasPendingPush ? 'Pending Sync (Offline)' : 'Saved Locally'
        );
        state.pushQueued = false;
      } finally {
        setTimeout(() => state.inFlightRevs.delete(currentRev), 18000);
      }
    } while (state.pushQueued);
  } finally {
    state.isPushing = false;
  }
}

/**
 * Public serialized Cloud Push entry point.
 */
export async function pushToCloud() {
  state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1);
  const rev = generateSecureId('rev');
  state.lastRev = rev;
  state.hasPendingPush = true;

  await persistLocalSnapshot();

  if (state.isPushing) {
    state.pushQueued = true;
    return;
  }

  return withSyncLock(() => executePushLocked({ isMigration: false }));
}

/**
 * Explicit user recovery action: force-push current local snapshot to the active cloud provider.
 */
export async function forcePushLocalSnapshot() {
  state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1);
  state.lastRev = generateSecureId('rev');
  state.hasPendingPush = true;
  await persistLocalSnapshot();
  return withSyncLock(() => executePushLocked({ isMigration: false }));
}

/**
 * Pull latest snapshot from active provider (Folio Cloud, GitHub Gist, Firebase, or Custom HTTPS).
 * - Uses `rev`/`key` comparison (Rule 2: NO client clock comparison)
 * - Always uses `cache: 'no-store'` + cache-bust param (Rule 3)
 * - Strictly honors Rule 5 while ALWAYS flushing `hasPendingPush === true`!
 */
export async function pullFromCloud(silent = false) {
  if (!silent) {
    state.backoffUntil = 0;
  }
  if (silent && state.backoffUntil && Date.now() < state.backoffUntil) {
    return;
  }

  return withSyncLock(async () => {
    if (state.isPulling) return;
    state.isPulling = true;
    if (!silent) setSyncIndicator('syncing', 'Checking Cloud...');

    const provider = state.syncProvider || SYNC_PROVIDERS.CLOUD;

    try {
      // 1. GITHUB PRIVATE GIST PROVIDER
      if (provider === SYNC_PROVIDERS.GITHUB) {
        const token = (state.githubToken || '').trim();
        const gistId = sanitizeGistId(state.githubGistId);
        if (!token) throw new Error('GitHub token missing in Cloud Sync settings');

        if (!gistId) {
          if (state.hasPendingPush) {
            await executePushLocked({ isMigration: false });
          } else {
            setSyncIndicator('local', 'Configure Gist ID or Save Edit');
          }
          return;
        }

        const res = await fetch(
          `${APP_CONFIG.githubApiOrigin}/gists/${encodeURIComponent(gistId)}?_t=${Date.now()}`,
          {
            cache: 'no-store',
            headers: {
              Accept: 'application/vnd.github+json',
              Authorization: `Bearer ${token}`,
            },
          }
        );
        if (!res.ok) throw new Error(`GitHub Gist GET failed (HTTP ${res.status})`);
        const gist = await res.json();
        const files = gist?.files || {};
        const expectedName = `folio-${getTopicName()}.json`;
        const targetFile = files[expectedName] || Object.values(files).find((f) => f?.filename?.endsWith('.json'));

        let rawText = targetFile?.content || '';
        if (targetFile?.truncated && targetFile?.raw_url && isSafeHttpUrl(targetFile.raw_url)) {
          const rawRes = await fetch(`${targetFile.raw_url}?_t=${Date.now()}`, { cache: 'no-store' });
          if (rawRes.ok) rawText = await readResponseTextWithLimit(rawRes);
        }

        if (rawText) {
          const rawRemote = JSON.parse(rawText);
          const remoteKey = gist?.history?.[0]?.version || gist?.updated_at || null;
          const remoteRev = rawRemote?.rev || null;
          const isDifferent = remoteRev
            ? remoteRev !== state.lastRev
            : (remoteKey ? remoteKey !== state.lastCloudKey : (Number(rawRemote?.updatedAt) || 0) !== state.updatedAt);

          if (isDifferent) {
            const decoded = await decodeRemotePayload(rawRemote, remoteKey, remoteRev);
            if (decoded && Array.isArray(decoded.items)) {
              await applyRemoteSnapshot(
                decoded.items,
                decoded.updatedAt,
                remoteKey,
                decoded.rev || remoteRev,
                decoded.dismissedCatalogIds,
                decoded.purgedIds,
                true
              );
              addSyncLog('success', `Pulled ${decoded.items.length} items from GitHub Gist`);
            }
          }
        }

        if (!state.e2eeLocked && state.hasPendingPush) {
          await executePushLocked({ isMigration: false });
        }
        if (!state.e2eeLocked) {
          await syncPermanentVideoCatalog();
          state.lastSyncedAt = Date.now();
          state.lastSyncError = '';
          setSyncIndicator(
            state.hasPendingPush ? 'pending' : 'online',
            state.hasPendingPush
              ? 'Pending Sync'
              : (state.e2eePassphrase ? 'Encrypted (GitHub Gist)' : 'Synced (GitHub Gist)')
          );
        }
        return;
      }

      // 2. FIREBASE REALTIME DB PROVIDER
      if (provider === SYNC_PROVIDERS.FIREBASE) {
        const endpoint = getFirebaseEndpointUrl();
        const sep = endpoint.includes('?') ? '&' : '?';
        const res = await fetch(`${endpoint}${sep}_t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`Firebase GET failed (HTTP ${res.status})`);
        const text = await readResponseTextWithLimit(res);
        const rawRemote = text ? JSON.parse(text) : null;

        if (rawRemote) {
          const remoteRev = rawRemote.rev || null;
          const isDifferent = remoteRev
            ? remoteRev !== state.lastRev
            : (Number(rawRemote.updatedAt) || 0) !== state.updatedAt;

          if (isDifferent) {
            const decoded = await decodeRemotePayload(rawRemote, remoteRev, remoteRev);
            if (decoded && Array.isArray(decoded.items)) {
              await applyRemoteSnapshot(
                decoded.items,
                decoded.updatedAt,
                remoteRev,
                decoded.rev || remoteRev,
                decoded.dismissedCatalogIds,
                decoded.purgedIds,
                true
              );
              addSyncLog('success', `Pulled ${decoded.items.length} items from Firebase`);
            }
          }
        }

        if (!state.e2eeLocked && state.hasPendingPush) {
          await executePushLocked({ isMigration: false });
        }
        if (!state.e2eeLocked) {
          await syncPermanentVideoCatalog();
          state.lastSyncedAt = Date.now();
          state.lastSyncError = '';
          setSyncIndicator(
            state.hasPendingPush ? 'pending' : 'online',
            state.hasPendingPush
              ? 'Pending Sync'
              : (state.e2eePassphrase ? 'Encrypted (Firebase)' : 'Synced (Firebase)')
          );
        }
        return;
      }

      // 3. CUSTOM HTTPS BEARER REST PROVIDER
      if (provider === SYNC_PROVIDERS.CUSTOM) {
        const endpoint = sanitizeCustomSyncUrl(state.customSyncUrl);
        if (!endpoint) throw new Error('Invalid Custom Sync HTTPS URL');
        const sep = endpoint.includes('?') ? '&' : '?';
        const headers = {};
        if (state.customSyncToken?.trim()) {
          headers.Authorization = `Bearer ${state.customSyncToken.trim()}`;
        }
        const res = await fetch(`${endpoint}${sep}_t=${Date.now()}`, { cache: 'no-store', headers });
        if (res.status !== 404 && !res.ok) {
          throw new Error(`Custom endpoint GET failed (HTTP ${res.status})`);
        }
        if (res.ok) {
          const text = await readResponseTextWithLimit(res);
          const rawRemote = text ? JSON.parse(text) : null;
          if (rawRemote) {
            const remoteRev = rawRemote.rev || null;
            const isDifferent = remoteRev
              ? remoteRev !== state.lastRev
              : (Number(rawRemote.updatedAt) || 0) !== state.updatedAt;
            if (isDifferent) {
              const decoded = await decodeRemotePayload(rawRemote, remoteRev, remoteRev);
              if (decoded && Array.isArray(decoded.items)) {
                await applyRemoteSnapshot(
                  decoded.items,
                  decoded.updatedAt,
                  remoteRev,
                  decoded.rev || remoteRev,
                  decoded.dismissedCatalogIds,
                  decoded.purgedIds,
                  true
                );
                addSyncLog('success', `Pulled ${decoded.items.length} items from Custom HTTPS`);
              }
            }
          }
        }

        if (!state.e2eeLocked && state.hasPendingPush) {
          await executePushLocked({ isMigration: false });
        }
        if (!state.e2eeLocked) {
          await syncPermanentVideoCatalog();
          state.lastSyncedAt = Date.now();
          state.lastSyncError = '';
          setSyncIndicator(
            state.hasPendingPush ? 'pending' : 'online',
            state.hasPendingPush
              ? 'Pending Sync'
              : (state.e2eePassphrase ? 'Encrypted (Custom)' : 'Synced (Custom)')
          );
        }
        return;
      }

      // 4. DEFAULT: FOLIO CLOUD (CORS-NATIVE PERMANENT RELAY + 80-BYTE META POLLING + NTFY MIGRATION)
      const slotKey = getCloudSlotKey();

      // Fast path: 80-byte revision check skips full download when already up-to-date!
      let skipFullRead = false;
      if (state.lastRev && !state.hasPendingPush) {
        try {
          const metaText = await getTextDbSlot(`${slotKey}-meta`, 8192);
          if (metaText && metaText.trim()) {
            const meta = JSON.parse(metaText);
            if (meta && meta.rev && meta.rev === state.lastRev) {
              skipFullRead = true;
            }
          }
        } catch {
          // Proceed with full read if meta check fails
        }
      }

      let migratedFromNtfy = false;

      if (!skipFullRead) {
        const rawText = await getTextDbSlot(slotKey);
        const rawRemote = await unwrapFolioCloudPayload(rawText, slotKey);

        if (rawRemote) {
          const remoteRev = rawRemote.rev || null;
          const isDifferent = remoteRev
            ? remoteRev !== state.lastRev
            : (Number(rawRemote.updatedAt) || 0) !== state.updatedAt;

          if (isDifferent) {
            const decoded = await decodeRemotePayload(rawRemote, remoteRev, remoteRev);
            if (decoded && Array.isArray(decoded.items)) {
              await applyRemoteSnapshot(
                decoded.items,
                decoded.updatedAt,
                remoteRev,
                decoded.rev || remoteRev,
                decoded.dismissedCatalogIds,
                decoded.purgedIds,
                true
              );
              addSyncLog('success', `Pulled ${decoded.items.length} items from Folio Cloud`);
            }
          }
        } else {
          // Folio Cloud slot is brand-new/empty -> check legacy ntfy.sh ONCE (read-only GET) for seamless zero-data-loss migration!
          const legacy = await fetchLegacyNtfySnapshotReadOnly();
          if (legacy && legacy.raw) {
            const decoded = await decodeRemotePayload(legacy.raw, legacy.key, legacy.raw?.rev || null);
            if (decoded && Array.isArray(decoded.items) && decoded.items.length > 0) {
              await applyRemoteSnapshot(
                decoded.items,
                decoded.updatedAt,
                legacy.key,
                decoded.rev || generateSecureId('rev'),
                decoded.dismissedCatalogIds,
                decoded.purgedIds,
                true
              );
              migratedFromNtfy = true;
              addSyncLog('info', `Recovered ${decoded.items.length} items from legacy ntfy relay`);
            }
          } else if (state.items.length > 0 && state.lastCloudKey) {
            // Device already had previously synced local items while new Folio Cloud slot is empty -> seed cleanly
            migratedFromNtfy = true;
          }
        }
      }

      if (!state.e2eeLocked) {
        if (state.hasPendingPush) {
          await executePushLocked({ isMigration: false });
        } else if (migratedFromNtfy && state.items.length > 0) {
          await executePushLocked({ isMigration: true });
        }

        await syncPermanentVideoCatalog();

        if (state.hasPendingPush) {
          setSyncIndicator('pending', 'Pending Sync');
        } else {
          state.lastSyncedAt = Date.now();
          state.lastSyncError = '';
          state.backoffMs = 0;
          setSyncIndicator('online', state.e2eePassphrase ? 'Encrypted & Synced' : 'Synchronized');
        }
      }
    } catch (err) {
      const msg = err?.message || 'Network unavailable';
      state.lastSyncError = msg;
      if (err?.status === 429) {
        state.backoffMs = Math.min((state.backoffMs || 5000) * 2, 60000);
        state.backoffUntil = Date.now() + state.backoffMs;
        addSyncLog('warn', `Rate-limited (HTTP 429) — backing off ${Math.round(state.backoffMs / 1000)}s`);
      } else if (!silent) {
        addSyncLog('warn', `Pull failed: ${msg}`);
      }
      if (!state.e2eeLocked) {
        await syncPermanentVideoCatalog().catch(() => {});
      }
      if (!silent && !state.e2eeLocked) {
        setSyncIndicator(
          state.hasPendingPush ? 'pending' : 'local',
          state.hasPendingPush ? 'Pending Sync (Offline)' : 'Saved Locally'
        );
      }
    } finally {
      state.isPulling = false;
    }
  });
}

/**
 * Pure, testable permanent video catalog reconciliation engine (Rule 8):
 * - Matches active playlists by stable ID OR episode URLs (never creates duplicates)
 * - Respects soft deletions (`deletedAt`) for BOTH `fld-cat-*`/`vid-cat-*` AND random-ID
 *   lesson folders / playlists published by `upload_studyhub.py`
 * - Respects permanent dismissals (`dismissedIds`, including `tag:<slug>`) AND `purgedIds`
 * - Uses Roman-numeral-safe exact lesson matching (`isCatalogLessonMatch`)
 * @returns {{ changed: boolean, items: object[] }}
 */
export function applyVideoCatalogToItems(items, catalog, dismissedIds = [], purgedIds = {}, now = Date.now()) {
  if (!catalog || !Array.isArray(catalog.series) || !catalog.series.length) {
    return { changed: false, items };
  }

  const dismissedSet = new Set(dismissedIds || []);
  const purgedMap = purgedIds || {};
  let changed = false;

  for (const entry of catalog.series) {
    if (!entry || !entry.subject || !entry.lesson || !Array.isArray(entry.episodes) || !entry.episodes.length) {
      continue;
    }

    const cleanEpisodes = entry.episodes
      .map((ep, idx) => sanitizeEpisode(ep, idx + 1))
      .filter((ep) => ep && ep.url && isSafeHttpUrl(ep.url));
    if (cleanEpisodes.length === 0) continue;

    const entryUpdated = Number(entry.updatedAt) || now;
    const plName = String(entry.playlistName || 'Lecture Videos').trim() || 'Lecture Videos';

    const subjNorm = normalizeCatalogName(entry.subject);
    const subjTarget = CATALOG_SUBJECT_ALIASES[subjNorm] || subjNorm;
    const stableSubjId = `fld-cat-${subjTarget.replace(/\s+/g, '-')}`;
    const lesTarget = normalizeCatalogLesson(entry.lesson);
    const slug = (entry.tag || lesTarget).replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
    const stableFolderId = `fld-cat-${slug}`;
    const stablePlId = `vid-cat-${slug}`;

    const entryUrlSet = new Set(cleanEpisodes.map((e) => e.url));

    // 1. Reuse any existing ACTIVE playlist matching stable ID or ANY episode URL
    let targetPl = items.find(
      (p) =>
        p.type === ITEM_TYPES.PLAYLIST &&
        !p.deletedAt &&
        (p.id === stablePlId ||
          (Array.isArray(p.episodes) && p.episodes.some((ep) => ep.url && entryUrlSet.has(ep.url))))
    );

    if (!targetPl) {
      // 2. Respect permanent dismissals, purged tombstones, AND trashed items (both stable & random IDs!)
      const hasDismissedTag = dismissedSet.has(`tag:${slug}`) ||
        cleanEpisodes.some((ep) => {
          const m = String(ep.url || '').match(/\/releases\/download\/([^/?#]+)\//i);
          return m && m[1] && dismissedSet.has(`tag:${decodeURIComponent(m[1]).replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}`);
        });

      const hasTrashedMatchingSeries = items.some(
        (it) =>
          Boolean(it.deletedAt) &&
          (it.id === stableFolderId ||
            it.id === stablePlId ||
            (it.type === ITEM_TYPES.PLAYLIST &&
              Array.isArray(it.episodes) &&
              it.episodes.some((ep) => ep.url && entryUrlSet.has(ep.url))))
      );

      const deletedOrDismissed =
        dismissedSet.has(stableFolderId) ||
        dismissedSet.has(stablePlId) ||
        hasDismissedTag ||
        Boolean(purgedMap[stableFolderId] || purgedMap[stablePlId]) ||
        hasTrashedMatchingSeries;

      if (deletedOrDismissed) continue;

      // 3. Find matching root subject folder (only honor trashed/purged/dismissed stableSubjId when NO active subject exists!)
      const matchesSubject = (f) => {
        const fn = normalizeCatalogName(f.name);
        if (fn === subjTarget || (CATALOG_SUBJECT_ALIASES[fn] || fn) === subjTarget) return true;
        return fn.length >= 3 && subjTarget.length >= 3 && (fn.includes(subjTarget) || subjTarget.includes(fn));
      };

      const roots = items.filter((i) => i.type === ITEM_TYPES.FOLDER && !i.parentId && !i.deletedAt);
      let subjFolder =
        roots.find((f) => {
          const fn = normalizeCatalogName(f.name);
          return fn === subjTarget || (CATALOG_SUBJECT_ALIASES[fn] || fn) === subjTarget;
        }) || roots.find(matchesSubject);

      if (!subjFolder) {
        const trashedSubject = items.some(
          (i) => i.type === ITEM_TYPES.FOLDER && !i.parentId && i.deletedAt && matchesSubject(i)
        );
        if (trashedSubject || dismissedSet.has(stableSubjId) || Boolean(purgedMap[stableSubjId])) {
          continue;
        }

        subjFolder = {
          id: stableSubjId,
          parentId: null,
          type: ITEM_TYPES.FOLDER,
          name: entry.subject,
          color: '#6c72b8',
          icon: '',
          htmlContent: '',
          createdAt: entryUpdated,
          updatedAt: entryUpdated,
        };
        items.push(subjFolder);
        changed = true;
      }

      // 4. Find matching active lesson folder; NEVER create duplicate if user trashed a matching lesson folder!
      const children = items.filter(
        (i) => i.type === ITEM_TYPES.FOLDER && i.parentId === subjFolder.id && !i.deletedAt
      );
      let lessonFolder =
        children.find((f) => normalizeCatalogLesson(f.name) === lesTarget) ||
        children.find((f) => isCatalogLessonMatch(f.name, entry.lesson));

      if (!lessonFolder) {
        const hasTrashedLessonFolder = items.some(
          (f) =>
            f.type === ITEM_TYPES.FOLDER &&
            f.parentId === subjFolder.id &&
            Boolean(f.deletedAt) &&
            (f.id === stableFolderId ||
              normalizeCatalogLesson(f.name) === lesTarget ||
              isCatalogLessonMatch(f.name, entry.lesson))
        );
        if (hasTrashedLessonFolder) continue;

        lessonFolder = {
          id: stableFolderId,
          parentId: subjFolder.id,
          type: ITEM_TYPES.FOLDER,
          name: entry.lesson,
          color: '#3e8e8b',
          icon: '',
          htmlContent: '',
          createdAt: entryUpdated,
          updatedAt: entryUpdated,
        };
        items.push(lessonFolder);
        changed = true;
      }

      // 5. Find or create playlist under lessonFolder (skip if user trashed a matching playlist here)
      const hasTrashedPlaylistHere = items.some(
        (i) =>
          i.type === ITEM_TYPES.PLAYLIST &&
          i.parentId === lessonFolder.id &&
          Boolean(i.deletedAt) &&
          (i.id === stablePlId || (i.name || '').trim().toLowerCase() === plName.toLowerCase())
      );
      if (hasTrashedPlaylistHere) continue;

      const existingPls = items.filter(
        (i) => i.type === ITEM_TYPES.PLAYLIST && i.parentId === lessonFolder.id && !i.deletedAt
      );
      targetPl =
        existingPls.find((p) => (p.name || '').trim().toLowerCase() === plName.toLowerCase()) ||
        existingPls.find((p) => !Array.isArray(p.episodes) || p.episodes.length === 0);

      if (!targetPl) {
        targetPl = {
          id: stablePlId,
          parentId: lessonFolder.id,
          type: ITEM_TYPES.PLAYLIST,
          name: plName,
          episodes: cleanEpisodes,
          order: 0,
          createdAt: entryUpdated,
          updatedAt: entryUpdated,
        };
        items.push(targetPl);
        changed = true;
        continue;
      }
    }

    const existingUrls = new Set((targetPl.episodes || []).map((e) => e.url).filter(Boolean));
    const missingEps = cleanEpisodes.filter((e) => e.url && !existingUrls.has(e.url));
    if (missingEps.length > 0) {
      targetPl.episodes = [...(targetPl.episodes || []), ...missingEps];
      changed = true;
    }
  }

  return { changed, items };
}

/**
 * Sync permanent videos-catalog.json into the workspace (Rule 8).
 */
export async function syncPermanentVideoCatalog() {
  if (!APP_CONFIG.catalogUrls.length) return false;
  if (
    APP_CONFIG.catalogSyncKeys.length > 0 &&
    !APP_CONFIG.catalogSyncKeys.includes(state.syncKey)
  ) {
    return false;
  }

  let catalog = null;
  const bust = Date.now();
  for (const baseUrl of APP_CONFIG.catalogUrls) {
    try {
      const sep = baseUrl.includes('?') ? '&' : '?';
      const r = await fetch(`${baseUrl}${sep}_t=${bust}`, { cache: 'no-store' });
      if (r.ok) {
        const parsed = await r.json();
        if (parsed && Array.isArray(parsed.series)) {
          catalog = parsed;
          break;
        }
      }
    } catch {
      // Try next fallback URL
    }
  }

  if (!catalog || !catalog.series.length) return false;

  const now = Date.now();
  const { changed } = applyVideoCatalogToItems(
    state.items,
    catalog,
    state.dismissedCatalogIds,
    state.purgedIds,
    now
  );

  if (changed) {
    state.updatedAt = Math.max(state.updatedAt || 0, Number(catalog.updatedAt) || now);
    await persistLocalSnapshot();
    hooks.onRenderAll();
    if (state.viewingPlaylistId) {
      hooks.onRenderPlaylist();
    }
  }
  return changed;
}

/**
 * Tear down any legacy SSE connection cleanly (Folio Cloud uses 80-byte meta polling with zero CORS issues).
 */
export function subscribeRealtimeCloud() {
  if (state.sseReconnectTimer) {
    clearTimeout(state.sseReconnectTimer);
    state.sseReconnectTimer = null;
  }
  if (state.sse) {
    state.sse.close();
    state.sse = null;
  }
  state.sseConnected = false;
}

/**
 * Register Rule 6 auto-sync listeners (visibility, focus, online, 10s lightweight revision poll).
 */
export function startAutoSyncListeners() {
  let lastResumePullAt = 0;
  const triggerCoalescedResumeSync = () => {
    const now = Date.now();
    if (now - lastResumePullAt < 1200) return;
    lastResumePullAt = now;
    pullFromCloud(true);
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      triggerCoalescedResumeSync();
    }
  });

  window.addEventListener('focus', () => {
    triggerCoalescedResumeSync();
  });

  window.addEventListener('online', () => {
    state.backoffUntil = 0;
    state.backoffMs = 0;
    addSyncLog('info', 'Network connection restored');
    pullFromCloud(true);
  });

  window.addEventListener('offline', () => {
    setSyncIndicator(
      state.hasPendingPush ? 'pending' : 'local',
      state.hasPendingPush ? 'Pending Sync (Offline)' : 'Offline Mode'
    );
  });

  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      pullFromCloud(true);
    }
  }, APP_CONFIG.fallbackPollMs);
}

/**
 * Safely switch cloud provider, workspace room, or E2EE passphrase WITHOUT clobbering the target room!
 */
export async function updateSyncConfiguration({
  syncProvider,
  syncKey,
  githubToken,
  githubGistId,
  firebaseUrl,
  firebaseAuthToken,
  customSyncUrl,
  customSyncToken,
  gdriveUrl,
  gdriveSecret,
  e2eePassphrase,
  e2eeRemember,
  autoLockMinutes,
}) {
  return withSyncLock(async () => {
    const prevProvider = state.syncProvider;
    const prevKey = state.syncKey;
    const prevFb = state.firebaseUrl;
    const prevGist = state.githubGistId;
    const prevCustom = state.customSyncUrl;
    const prevPass = state.e2eePassphrase;

    const normalizedProvider = syncProvider === 'ntfy' ? SYNC_PROVIDERS.CLOUD : syncProvider;
    const nextProvider = Object.values(SYNC_PROVIDERS).includes(normalizedProvider)
      ? normalizedProvider
      : SYNC_PROVIDERS.CLOUD;

    const roomChanged =
      nextProvider !== prevProvider ||
      syncKey !== prevKey ||
      firebaseUrl !== prevFb ||
      githubGistId !== prevGist ||
      customSyncUrl !== prevCustom;
    const encryptionChanged = e2eePassphrase !== prevPass;

    // 1. Always save current room cleanly before switching
    await persistLocalSnapshot();

    // 2. Apply validated settings
    state.syncProvider = nextProvider;
    state.syncKey = syncKey;
    state.githubToken = githubToken || '';
    state.githubGistId = githubGistId || '';
    state.firebaseUrl = firebaseUrl || '';
    state.firebaseAuthToken = firebaseAuthToken || '';
    state.customSyncUrl = customSyncUrl || '';
    state.customSyncToken = customSyncToken || '';
    state.gdriveUrl = gdriveUrl || '';
    state.gdriveSecret = gdriveSecret || '';
    state.e2eePassphrase = e2eePassphrase || '';
    state.e2eeRemember = Boolean(e2eeRemember);
    if (Number.isFinite(Number(autoLockMinutes))) {
      state.autoLockMinutes = Math.max(0, Math.min(120, Number(autoLockMinutes)));
      safeLocalSet('sn_autolock_min', String(state.autoLockMinutes));
    }

    safeLocalSet('sn_sync_provider', nextProvider);
    safeLocalSet('sn_sync_key', syncKey);
    safeLocalSet('sn_github_token', state.githubToken);
    safeLocalSet('sn_github_gist_id', state.githubGistId);
    safeLocalSet('sn_firebase_url', state.firebaseUrl);
    safeLocalSet('sn_firebase_auth', state.firebaseAuthToken);
    safeLocalSet('sn_custom_sync_url', state.customSyncUrl);
    safeLocalSet('sn_custom_sync_token', state.customSyncToken);
    safeLocalSet('sn_gdrive_url', state.gdriveUrl);
    safeLocalSet('sn_gdrive_secret', state.gdriveSecret);
    await saveStoredPassphrase(syncKey, state.e2eePassphrase, state.e2eeRemember);

    if (roomChanged) {
      subscribeRealtimeCloud();
      state.cloudAttachmentExpiresAt = null;
      state.currentFolderId = null;
      state.viewingFileId = null;
      state.viewingPlaylistId = null;
      state.activeEpisodeId = null;
      state.selectedIds.clear();
      state.selectMode = false;
      state.e2eeLocked = false;
      state.manualVaultLocked = false;
      state.pendingEncryptedEnvelope = null;

      if (!e2eePassphrase) {
        await hydrateVaultPassphrase(syncKey);
      }

      const localData = await readLocalState(syncKey);
      if (localData && Array.isArray(localData.items)) {
        state.items = sanitizeItemsList(localData.items);
        state.dismissedCatalogIds = Array.isArray(localData.dismissedCatalogIds)
          ? localData.dismissedCatalogIds
          : [];
        state.purgedIds = sanitizePurgedIds(localData.purgedIds);
        state.dirtyIds = new Set(Array.isArray(localData.dirtyIds) ? localData.dirtyIds : []);
        state.updatedAt = localData.updatedAt || 0;
        state.lastCloudKey = localData.lastCloudKey || null;
        state.lastRev = localData.lastRev || null;
        state.hasPendingPush = Boolean(localData.hasPendingPush);
      } else {
        // Rule 5: Fresh room starts cleanly empty without pending push
        state.items = [];
        state.dismissedCatalogIds = [];
        state.purgedIds = {};
        state.dirtyIds = new Set();
        state.updatedAt = 0;
        state.lastCloudKey = null;
        state.lastRev = null;
        state.hasPendingPush = false;
      }

      addSyncLog('info', `Switched sync target (${getProviderDisplayName(nextProvider)} · ${syncKey.slice(0, 16)})`);
      hooks.onRenderAll();
      return { roomChanged: true, encryptionChanged };
    }

    if (encryptionChanged && state.items.length > 0 && !state.e2eeLocked) {
      state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1);
      state.lastRev = generateSecureId('rev');
      state.hasPendingPush = true;
      await persistLocalSnapshot();
      await executePushLocked({ isMigration: false });
      return { roomChanged: false, encryptionChanged };
    }

    return { roomChanged: false, encryptionChanged };
  }).then(async (res) => {
    await pullFromCloud(false);
    return res;
  });
}
