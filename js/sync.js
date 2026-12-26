/**
 * Hardened Multi-Backend Cloud Sync Engine:
 * - Strict async mutex eliminates pull/push/SSE race conditions
 * - Fixes `hasPendingPush` deadlock: pending edits ALWAYS flush even when remote key matches `lastCloudKey`
 * - True 3-way conflict merge with `dirtyIds` + 30-day `purgedIds` tombstones (zero deleted-item resurrection)
 * - Fixes ntfy.sh 3-hour attachment expiry with automatic proactive renewal & expired-relay re-hydration
 * - 4 First-Class Providers: Instant Relay (`ntfy.sh`), Permanent GitHub Private Gist, Authenticated Firebase RTDB, Custom HTTPS Bearer REST
 * - Enforces 15 MB payload size ceiling before JSON.parse
 * - Transparent Web Crypto AES-256-GCM + AAD End-to-End Encryption (`sn-e2ee-v2`, backward-compatible with `v1`)
 * - Smart SSE-aware polling + HTTP 429 exponential backoff + live Sync Telemetry Log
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
} from './crypto.js';
import { mergeItemLists, extractVideoBlobIds } from './items.js';

let hooks = {
  onRenderAll: () => {},
  onRenderPlaylist: () => {},
  onSyncStatusChange: () => {},
  onLockedWorkspace: () => {},
  onCloseDeletedViewers: () => {},
};

// Strict FIFO async mutex so pull / push / SSE / room-switch NEVER interleave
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
    case SYNC_PROVIDERS.NTFY:
    default:
      return 'ntfy Relay';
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
    // Manual screen lock verification against existing passphrase if already set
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

  // Throws cleanly if passphrase is wrong or AAD/ciphertext tampered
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

/**
 * Apply a validated remote snapshot (Rule 5: merge ONLY when `hasPendingPush === true`).
 * Uses 3-way merge (`dirtyIds` + `purgedIds` tombstones) so deleted items never resurrect.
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

  const shouldMerge = Boolean(state.hasPendingPush);
  const prevItems = state.items;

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
    await executePushLocked({ isRenewal: false });
  }
}

/* ==================== PROVIDER TRANSPORT ADAPTERS ==================== */

function getFirebaseEndpointUrl() {
  const safeBase = sanitizeFirebaseUrl(state.firebaseUrl);
  if (!safeBase) throw new Error('Invalid Firebase Realtime DB URL (must be https://)');
  const base = `${safeBase}/study_hub/${encodeURIComponent(state.syncKey)}.json`;
  const auth = (state.firebaseAuthToken || '').trim();
  return auth ? `${base}?auth=${encodeURIComponent(auth)}` : base;
}

async function pushToProvider(body, currentRev) {
  const provider = state.syncProvider || SYNC_PROVIDERS.NTFY;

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

    // Create a brand new private secret Gist automatically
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

  // Default: ntfy.sh atomic attachment PUT (Rule 1: NO Bytebin)
  const topic = getTopicName();
  const ntfyRes = await fetch(`${APP_CONFIG.ntfyOrigin}/${encodeURIComponent(topic)}`, {
    method: 'PUT',
    headers: { Filename: 'state.json' },
    body,
  });
  if (!ntfyRes.ok) {
    const err = new Error(`ntfy PUT failed (HTTP ${ntfyRes.status})`);
    err.status = ntfyRes.status;
    throw err;
  }
  const ntfyEvt = await ntfyRes.json();
  const expiresAt = ntfyEvt?.attachment?.expires ? Number(ntfyEvt.attachment.expires) * 1000 : Date.now() + 3 * 3600 * 1000;
  return {
    cloudKey: ntfyEvt?.id ? String(ntfyEvt.id) : currentRev,
    expiresAt,
  };
}

/**
 * Internal locked push executor (must be called inside `withSyncLock`).
 */
async function executePushLocked({ isRenewal = false } = {}) {
  state.isPushing = true;
  try {
    do {
      state.pushQueued = false;
      const currentRev = isRenewal && state.lastRev ? state.lastRev : (state.lastRev || generateSecureId('rev'));
      state.lastRev = currentRev;
      state.inFlightRevs.add(currentRev);

      const plainPayload = {
        items: state.items,
        dismissedCatalogIds: state.dismissedCatalogIds,
        purgedIds: sanitizePurgedIds(state.purgedIds),
        updatedAt: state.updatedAt,
        rev: currentRev,
      };

      setSyncIndicator(
        'syncing',
        isRenewal
          ? 'Refreshing Cloud Relay...'
          : (state.e2eePassphrase ? 'Encrypting & Syncing...' : 'Syncing Cloud...')
      );

      try {
        const wirePayload = state.e2eePassphrase
          ? await encryptPayload(plainPayload, state.e2eePassphrase, { roomId: state.syncKey })
          : plainPayload;
        const body = JSON.stringify(wirePayload);

        const byteSize = new TextEncoder().encode(body).byteLength;
        if (state.syncProvider === SYNC_PROVIDERS.NTFY && byteSize > APP_CONFIG.maxNtfyAttachmentBytes) {
          throw new Error('Workspace exceeds 15 MB ntfy relay limit — switch to GitHub Gist or Custom HTTPS');
        }

        const result = await pushToProvider(body, currentRev);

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
          isRenewal
            ? `Refreshed ${provLabel} attachment (${state.items.length} items)`
            : `Pushed ${state.items.length} items to ${provLabel}`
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
 * Saves locally immediately, queues cleanly if a sync operation is in flight, and pushes atomically.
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

  return withSyncLock(() => executePushLocked({ isRenewal: false }));
}

/**
 * Explicit user recovery action: force-push current local snapshot to the active cloud provider.
 */
export async function forcePushLocalSnapshot() {
  state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1);
  state.lastRev = generateSecureId('rev');
  state.hasPendingPush = true;
  await persistLocalSnapshot();
  return withSyncLock(() => executePushLocked({ isRenewal: false }));
}

/**
 * Pull latest snapshot from active provider (ntfy, GitHub Gist, Firebase, or Custom HTTPS).
 * - Uses server order + `rev`/`key` (Rule 2: NO client clock comparison)
 * - Always uses `cache: 'no-store'` + cache-bust param (Rule 3)
 * - Strictly honors Rule 5 while FIXING the `hasPendingPush` deadlock bug!
 * - Auto-renews expiring ntfy.sh 3h attachments when this device holds the latest revision!
 */
export async function pullFromCloud(silent = false) {
  if (!silent) {
    state.backoffUntil = 0; // Manual sync overrides temporary rate-limit backoff
  }
  if (silent && state.backoffUntil && Date.now() < state.backoffUntil) {
    return;
  }

  return withSyncLock(async () => {
    if (state.isPulling) return;
    state.isPulling = true;
    if (!silent) setSyncIndicator('syncing', 'Checking Cloud...');

    const provider = state.syncProvider || SYNC_PROVIDERS.NTFY;

    try {
      // 1. GITHUB PRIVATE GIST PROVIDER (Permanent, zero expiry!)
      if (provider === SYNC_PROVIDERS.GITHUB) {
        const token = (state.githubToken || '').trim();
        const gistId = sanitizeGistId(state.githubGistId);
        if (!token) throw new Error('GitHub token missing in Cloud Sync settings');

        if (!gistId) {
          if (state.hasPendingPush) {
            await executePushLocked({ isRenewal: false });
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
          await executePushLocked({ isRenewal: false });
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

      // 2. FIREBASE REALTIME DB PROVIDER (Now with Auth Token support!)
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
          await executePushLocked({ isRenewal: false });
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
          await executePushLocked({ isRenewal: false });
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

      // 4. DEFAULT: NTFY.SH INSTANT RELAY WITH 3H EXPIRY RENEWAL & RATE-LIMIT SAFETY
      const topic = getTopicName();
      const res = await fetch(
        `${APP_CONFIG.ntfyOrigin}/${encodeURIComponent(topic)}/json?poll=1&since=all&_t=${Date.now()}`,
        { cache: 'no-store' }
      );
      if (!res.ok) {
        const err = new Error(`ntfy poll failed (HTTP ${res.status})`);
        err.status = res.status;
        throw err;
      }

      const text = await readResponseTextWithLimit(res, 4 * 1024 * 1024);
      const lines = text.trim().split('\n').filter(Boolean);

      const candidates = [];
      for (const line of lines) {
        try {
          const evt = JSON.parse(line);
          if (evt.event !== 'message') continue;
          const srvTime = typeof evt.time === 'number' ? evt.time : 0;
          if (evt.attachment && isSafeNtfyAttachmentUrl(evt.attachment.url)) {
            candidates.push({
              key: String(evt.id || ''),
              url: evt.attachment.url,
              srvTime,
              expiresAt: evt.attachment.expires ? Number(evt.attachment.expires) * 1000 : null,
            });
          }
        } catch {
          // Ignore malformed NDJSON line
        }
      }

      candidates.sort((a, b) => b.srvTime - a.srvTime);

      let appliedOrCurrent = false;
      let needsExpiryRenewal = false;
      let encounteredFetchFailure = false;
      let allExpired = candidates.length > 0;

      for (const candidate of candidates) {
        if (!candidate.key) continue;
        const now = Date.now();
        const isAlreadyExpired = Boolean(candidate.expiresAt && candidate.expiresAt <= now);

        // Top valid candidate matches our current synced key!
        if (candidate.key === state.lastCloudKey) {
          state.cloudAttachmentExpiresAt = candidate.expiresAt;
          if (isAlreadyExpired) {
            // Our authoritative snapshot expired on ntfy (>3h) — re-upload cleanly!
            needsExpiryRenewal = state.items.length > 0;
            appliedOrCurrent = true;
            break;
          }
          if (candidate.expiresAt && candidate.expiresAt - now < APP_CONFIG.ntfyRenewThresholdMs) {
            needsExpiryRenewal = state.items.length > 0;
          }
          allExpired = false;
          appliedOrCurrent = true;
          break;
        }

        if (isAlreadyExpired) {
          continue;
        }

        try {
          const sep = candidate.url.includes('?') ? '&' : '?';
          const blobRes = await fetch(`${candidate.url}${sep}_t=${Date.now()}`, { cache: 'no-store' });
          if (!blobRes.ok) {
            if (blobRes.status !== 404 && blobRes.status !== 410) {
              encounteredFetchFailure = true;
              allExpired = false;
            }
            continue;
          }

          allExpired = false;
          const rawText = await readResponseTextWithLimit(blobRes);
          const rawRemote = JSON.parse(rawText);

          if (rawRemote && rawRemote.rev && state.inFlightRevs.has(rawRemote.rev)) {
            state.lastCloudKey = candidate.key;
            state.cloudAttachmentExpiresAt = candidate.expiresAt;
            appliedOrCurrent = true;
            break;
          }

          const decoded = await decodeRemotePayload(rawRemote, candidate.key, rawRemote?.rev || null);
          if (state.e2eeLocked) {
            appliedOrCurrent = true;
            break;
          }
          if (decoded && Array.isArray(decoded.items)) {
            state.cloudAttachmentExpiresAt = candidate.expiresAt;
            await applyRemoteSnapshot(
              decoded.items,
              decoded.updatedAt,
              candidate.key,
              decoded.rev || null,
              decoded.dismissedCatalogIds,
              decoded.purgedIds,
              true
            );
            addSyncLog('success', `Pulled ${decoded.items.length} items from ntfy Relay`);
            appliedOrCurrent = true;
            break;
          }
        } catch {
          encounteredFetchFailure = true;
          allExpired = false;
        }
      }

      if (!state.e2eeLocked) {
        // CRITICAL FIX: ALWAYS flush pending local edits even if `candidate.key === state.lastCloudKey`!
        if (state.hasPendingPush) {
          await executePushLocked({ isRenewal: false });
        } else if (
          needsExpiryRenewal ||
          ((allExpired || candidates.length === 0) && state.lastCloudKey && state.items.length > 0)
        ) {
          // Proactive keepalive: THIS previously-synced device re-hydrates the 3h-expiring relay (strictly honors Rule 5: fresh empty devices NEVER push!)
          await executePushLocked({ isRenewal: true });
        }

        await syncPermanentVideoCatalog();

        if (state.hasPendingPush) {
          setSyncIndicator('pending', 'Pending Sync');
        } else if (encounteredFetchFailure && !appliedOrCurrent) {
          setSyncIndicator('local', 'Sync Retrying...');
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
        addSyncLog('warn', `Rate-limited by relay (HTTP 429) — backing off ${Math.round(state.backoffMs / 1000)}s`);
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
 * Sync permanent videos-catalog.json into the workspace (Rule 8):
 * - Scoped to configured `catalogSyncKeys` so personal videos never leak into private rooms
 * - Respects user renames, moves, soft deletions (`deletedAt`), permanent dismissals, AND `purgedIds`
 * - Uses Roman-numeral-safe exact lesson matching (`isCatalogLessonMatch`)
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

  const dismissedSet = new Set(state.dismissedCatalogIds || []);
  const purgedMap = state.purgedIds || {};
  let changed = false;
  const now = Date.now();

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

    // Rule 8: Match existing active playlist FIRST by stable ID OR matching episode URL (even if renamed/moved)
    let targetPl = state.items.find(
      (p) =>
        p.type === ITEM_TYPES.PLAYLIST &&
        !p.deletedAt &&
        (p.id === stablePlId ||
          (Array.isArray(p.episodes) && p.episodes.some((ep) => ep.url && entryUrlSet.has(ep.url))))
    );

    if (!targetPl) {
      const deletedOrDismissed =
        dismissedSet.has(stableFolderId) ||
        dismissedSet.has(stablePlId) ||
        dismissedSet.has(stableSubjId) ||
        Boolean(purgedMap[stableFolderId] || purgedMap[stablePlId] || purgedMap[stableSubjId]) ||
        state.items.some((f) => (f.id === stableFolderId || f.id === stablePlId) && f.deletedAt);
      if (deletedOrDismissed) continue;

      const roots = state.items.filter((i) => i.type === ITEM_TYPES.FOLDER && !i.parentId && !i.deletedAt);
      let subjFolder =
        roots.find((f) => {
          const fn = normalizeCatalogName(f.name);
          return fn === subjTarget || (CATALOG_SUBJECT_ALIASES[fn] || fn) === subjTarget;
        }) ||
        roots.find((f) => {
          const fn = normalizeCatalogName(f.name);
          return fn.length >= 3 && subjTarget.length >= 3 && (fn.includes(subjTarget) || subjTarget.includes(fn));
        });

      if (!subjFolder) {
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
        state.items.push(subjFolder);
        changed = true;
      }

      const children = state.items.filter(
        (i) => i.type === ITEM_TYPES.FOLDER && i.parentId === subjFolder.id && !i.deletedAt
      );
      let lessonFolder =
        children.find((f) => normalizeCatalogLesson(f.name) === lesTarget) ||
        children.find((f) => isCatalogLessonMatch(f.name, entry.lesson));

      if (!lessonFolder) {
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
        state.items.push(lessonFolder);
        changed = true;
      }

      const existingPls = state.items.filter(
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
        state.items.push(targetPl);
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
 * Subscribe to real-time ntfy.sh Server-Sent Events with mutex safety, echo suppression,
 * and exponential backoff reconnection.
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

  if (state.syncProvider !== SYNC_PROVIDERS.NTFY) return;
  if (typeof EventSource === 'undefined') return;

  try {
    const topic = getTopicName();
    const es = new EventSource(`${APP_CONFIG.ntfyOrigin}/${encodeURIComponent(topic)}/sse`);

    es.onopen = () => {
      state.sseReconnectAttempts = 0;
      state.sseConnected = true;
      hooks.onSyncStatusChange(state.syncStatus, state.syncLabel);
    };

    es.onmessage = (e) => {
      withSyncLock(async () => {
        try {
          const evt = JSON.parse(e.data);
          if (!evt.attachment || !isSafeNtfyAttachmentUrl(evt.attachment.url)) return;
          const key = String(evt.id || '');
          if (!key || key === state.lastCloudKey) return;

          const sep = evt.attachment.url.includes('?') ? '&' : '?';
          const blobRes = await fetch(`${evt.attachment.url}${sep}_t=${Date.now()}`, { cache: 'no-store' });
          if (!blobRes.ok) return;

          const rawText = await readResponseTextWithLimit(blobRes);
          const rawRemote = JSON.parse(rawText);

          // Suppress self-echo from our own in-flight push
          if (rawRemote && rawRemote.rev && state.inFlightRevs.has(rawRemote.rev)) {
            state.lastCloudKey = key;
            if (evt.attachment.expires) {
              state.cloudAttachmentExpiresAt = Number(evt.attachment.expires) * 1000;
            }
            await persistLocalSnapshot();
            return;
          }

          const decoded = await decodeRemotePayload(rawRemote, key, rawRemote?.rev || null);
          if (state.e2eeLocked) return;

          if (decoded && Array.isArray(decoded.items)) {
            if (evt.attachment.expires) {
              state.cloudAttachmentExpiresAt = Number(evt.attachment.expires) * 1000;
            }
            await applyRemoteSnapshot(
              decoded.items,
              decoded.updatedAt,
              key,
              decoded.rev || null,
              decoded.dismissedCatalogIds,
              decoded.purgedIds
            );
            addSyncLog('success', `Live update received (${decoded.items.length} items)`);
            setSyncIndicator('online', state.e2eePassphrase ? 'Live Encrypted' : 'Live Synced');
          }
        } catch {
          // Ignore keepalive or transient SSE fetch errors
        }
      });
    };

    es.onerror = () => {
      state.sseConnected = false;
      if (state.sse === es) {
        es.close();
        state.sse = null;
      }
      if (!state.sseReconnectTimer && document.visibilityState === 'visible') {
        const delay = Math.min(
          APP_CONFIG.sseBaseReconnectMs * Math.pow(2, state.sseReconnectAttempts),
          APP_CONFIG.sseMaxReconnectMs
        );
        state.sseReconnectAttempts = Math.min(state.sseReconnectAttempts + 1, 5);
        state.sseReconnectTimer = setTimeout(() => {
          state.sseReconnectTimer = null;
          subscribeRealtimeCloud();
          pullFromCloud(true);
        }, delay);
      }
    };

    state.sse = es;
  } catch {
    // Ignore EventSource init error
  }
}

/**
 * Register Rule 6 auto-sync listeners with focus/visibility coalescing,
 * SSE-aware smart polling (prevents HTTP 429), and proactive ntfy renewal checks.
 */
export function startAutoSyncListeners() {
  let lastResumePullAt = 0;
  const triggerCoalescedResumeSync = () => {
    const now = Date.now();
    if (now - lastResumePullAt < 1500) return;
    lastResumePullAt = now;
    pullFromCloud(true);
    if (
      state.syncProvider === SYNC_PROVIDERS.NTFY &&
      (!state.sse || state.sse.readyState === EventSource.CLOSED)
    ) {
      subscribeRealtimeCloud();
    }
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
    state.sseReconnectAttempts = 0;
    state.backoffUntil = 0;
    state.backoffMs = 0;
    addSyncLog('info', 'Network connection restored');
    pullFromCloud(true);
    subscribeRealtimeCloud();
  });

  window.addEventListener('offline', () => {
    state.sseConnected = false;
    setSyncIndicator(
      state.hasPendingPush ? 'pending' : 'local',
      state.hasPendingPush ? 'Pending Sync (Offline)' : 'Offline Mode'
    );
  });

  // Adaptive polling loop: 60s when SSE is live, 15s when disconnected or non-SSE backend
  if (state.pollTimer) clearInterval(state.pollTimer);
  let lastPollAt = Date.now();
  state.pollTimer = setInterval(() => {
    if (document.visibilityState !== 'visible' || !navigator.onLine) return;
    const interval =
      state.syncProvider === SYNC_PROVIDERS.NTFY && state.sseConnected && !state.hasPendingPush
        ? APP_CONFIG.ssePollMs
        : APP_CONFIG.fallbackPollMs;
    if (Date.now() - lastPollAt >= interval) {
      lastPollAt = Date.now();
      pullFromCloud(true);
    }
  }, 5000);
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

    const nextProvider = Object.values(SYNC_PROVIDERS).includes(syncProvider)
      ? syncProvider
      : SYNC_PROVIDERS.NTFY;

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
      if (state.sse) {
        state.sse.close();
        state.sse = null;
      }
      state.sseConnected = false;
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
      await executePushLocked({ isRenewal: false });
      return { roomChanged: false, encryptionChanged };
    }

    return { roomChanged: false, encryptionChanged };
  }).then(async (res) => {
    // Run post-config pull & SSE outside the config lock so mutex never deadlocks
    await pullFromCloud(false);
    subscribeRealtimeCloud();
    return res;
  });
}
