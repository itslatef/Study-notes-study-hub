/**
 * Cloud Sync Engine:
 * - Serialized push queue (eliminates concurrent PUT races)
 * - SSE echo suppression (eliminates self-triggered merge/push loops)
 * - Multi-candidate ntfy.sh pull (origin-validated + 404 expiry fallback)
 * - Optional Firebase Realtime DB transport
 * - Transparent Web Crypto AES-256-GCM End-to-End Encryption
 * - Permanent videos-catalog.json sync (deletion/rename safe, exact lesson matching)
 */
import { APP_CONFIG } from './config.js';
import { CATALOG_SUBJECT_ALIASES, ITEM_TYPES, TRASH_VIEW_ID } from './constants.js';
import { state, saveStoredPassphrase, loadStoredPassphrase, saveNavPosition } from './state.js';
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
  sanitizeItemsList,
  sanitizeEpisode,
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

export function registerSyncHooks(nextHooks) {
  hooks = { ...hooks, ...nextHooks };
}

export function setSyncIndicator(status, label) {
  state.syncStatus = status;
  state.syncLabel = label || (
    status === 'syncing'
      ? 'Syncing Cloud...'
      : status === 'online'
        ? (state.e2eePassphrase ? 'Encrypted & Synced' : 'Cloud Synced')
        : status === 'locked'
          ? 'Encrypted — Unlock Required'
          : 'Saved Locally'
  );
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

/**
 * Leading numeric index helper so lesson "1" never falsely matches "10" or "11".
 */
function extractLeadingNumber(normText) {
  const m = String(normText || '').match(/^(\d+(?:\s+\d+)?)\b/);
  return m ? m[1] : null;
}

/**
 * Exact-first lesson folder matcher that prevents "1" matching "10".
 */
export function isCatalogLessonMatch(folderName, targetLessonName) {
  const fn = normalizeCatalogLesson(folderName);
  const target = normalizeCatalogLesson(targetLessonName);
  if (!fn || !target) return false;
  if (fn === target) return true;

  // Only allow substring match when both are substantial AND leading lesson numbers agree (if present)
  if (fn.length < 4 || target.length < 4) return false;
  const n1 = extractLeadingNumber(fn);
  const n2 = extractLeadingNumber(target);
  if (n1 !== null && n2 !== null && n1 !== n2) return false;

  return fn.includes(target) || target.includes(fn);
}

async function persistLocalSnapshot() {
  await writeLocalState(state.syncKey, {
    items: state.items,
    dismissedCatalogIds: state.dismissedCatalogIds,
    updatedAt: state.updatedAt,
    lastCloudKey: state.lastCloudKey,
    lastRev: state.lastRev,
    hasPendingPush: state.hasPendingPush,
  });
}

function reconcileActiveViewsAfterRemoteUpdate() {
  let navChanged = false;
  if (
    state.currentFolderId &&
    state.currentFolderId !== TRASH_VIEW_ID &&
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
      setSyncIndicator('locked', 'Encrypted — Unlock Required');
      hooks.onLockedWorkspace();
      return null;
    }

    try {
      const decrypted = await decryptPayload(rawRemote, state.e2eePassphrase);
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
 * Unlock a remotely encrypted workspace using the user's passphrase.
 * @param {string} passphrase
 * @param {boolean} [remember=false]
 */
export async function unlockEncryptedWorkspace(passphrase, remember = false) {
  const pending = state.pendingEncryptedEnvelope;
  if (!pending || !pending.envelope) {
    state.e2eePassphrase = passphrase;
    state.e2eeRemember = remember;
    saveStoredPassphrase(state.syncKey, passphrase, remember);
    state.e2eeLocked = false;
    setSyncIndicator('online', 'Encrypted & Synced');
    return true;
  }

  // Throws cleanly if passphrase is wrong
  const decrypted = await decryptPayload(pending.envelope, passphrase);

  state.e2eePassphrase = passphrase;
  state.e2eeRemember = remember;
  saveStoredPassphrase(state.syncKey, passphrase, remember);
  state.e2eeLocked = false;
  state.pendingEncryptedEnvelope = null;

  if (decrypted && Array.isArray(decrypted.items)) {
    await applyRemoteSnapshot(
      decrypted.items,
      decrypted.updatedAt || pending.envelope.updatedAt,
      pending.key,
      decrypted.rev || pending.rev,
      decrypted.dismissedCatalogIds
    );
  }
  setSyncIndicator('online', 'Encrypted & Synced');
  return true;
}

/**
 * Apply a validated remote snapshot (Rule 5: merge ONLY when `hasPendingPush === true`).
 */
export async function applyRemoteSnapshot(
  rawRemoteItems,
  remoteUpdatedAt,
  remoteKey = null,
  remoteRev = null,
  remoteDismissedIds = null
) {
  const remoteItems = sanitizeItemsList(rawRemoteItems);
  const mergedDismissed = Array.from(new Set([
    ...(Array.isArray(state.dismissedCatalogIds) ? state.dismissedCatalogIds : []),
    ...(Array.isArray(remoteDismissedIds) ? remoteDismissedIds.filter((x) => typeof x === 'string') : []),
  ]));
  state.dismissedCatalogIds = mergedDismissed;

  const shouldMerge = Boolean(state.hasPendingPush);
  const prevItems = state.items;

  if (shouldMerge) {
    state.items = sanitizeItemsList(mergeItemLists(state.items, remoteItems, mergedDismissed));
    state.updatedAt = Math.max(Date.now(), state.updatedAt || 0, Number(remoteUpdatedAt) || 0);
  } else {
    state.items = remoteItems;
    state.updatedAt = Number(remoteUpdatedAt) || Date.now();
  }

  if (remoteKey) state.lastCloudKey = remoteKey;
  if (remoteRev) state.lastRev = remoteRev;

  // Clean up local video blobs for any playlist episodes that were permanently purged remotely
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

  if (shouldMerge) {
    await pushToCloud();
  }
}

/**
 * Serialized Cloud Push Queue:
 * Guarantees atomic ordering, prevents concurrent PUT races, suppresses SSE self-echo,
 * and encrypts payloads when E2EE passphrase is enabled.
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

  state.isPushing = true;
  try {
    do {
      state.pushQueued = false;
      const currentRev = state.lastRev || generateSecureId('rev');
      state.lastRev = currentRev;
      state.inFlightRevs.add(currentRev);

      const plainPayload = {
        items: state.items,
        dismissedCatalogIds: state.dismissedCatalogIds,
        updatedAt: state.updatedAt,
        rev: currentRev,
      };

      setSyncIndicator('syncing', state.e2eePassphrase ? 'Encrypting & Syncing...' : 'Syncing Cloud...');

      try {
        const wirePayload = state.e2eePassphrase
          ? await encryptPayload(plainPayload, state.e2eePassphrase)
          : plainPayload;
        const body = JSON.stringify(wirePayload);

        const safeFirebase = sanitizeFirebaseUrl(state.firebaseUrl);
        if (safeFirebase) {
          const res = await fetch(`${safeFirebase}/study_hub/${encodeURIComponent(state.syncKey)}.json`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body,
          });
          if (!res.ok) throw new Error(`Firebase PUT failed (${res.status})`);

          // Only clear pending flag if no newer local edit happened mid-flight
          if (state.lastRev === currentRev && !state.pushQueued) {
            state.hasPendingPush = false;
          }
          await persistLocalSnapshot();
          setSyncIndicator('online', state.e2eePassphrase ? 'Encrypted (Firebase)' : 'Synced (Firebase)');
        } else {
          // Rule 1: Atomic ntfy.sh attachment PUT (NO Bytebin)
          const topic = getTopicName();
          const ntfyRes = await fetch(`${APP_CONFIG.ntfyOrigin}/${encodeURIComponent(topic)}`, {
            method: 'PUT',
            headers: { Filename: 'state.json' },
            body,
          });
          if (!ntfyRes.ok) throw new Error(`Ntfy PUT failed (${ntfyRes.status})`);
          const ntfyEvt = await ntfyRes.json();

          if (ntfyEvt && ntfyEvt.id) {
            state.lastCloudKey = ntfyEvt.id;
          }
          if (state.lastRev === currentRev && !state.pushQueued) {
            state.hasPendingPush = false;
          }
          await persistLocalSnapshot();
          setSyncIndicator('online', state.e2eePassphrase ? 'Encrypted & Synced' : 'Cloud Synced');
        }
      } catch {
        setSyncIndicator('local', 'Saved Locally (Offline)');
        // Stop draining queue until next mutation or online event
        state.pushQueued = false;
      } finally {
        // Keep rev in inFlightRevs briefly to suppress delayed SSE self-echoes
        setTimeout(() => state.inFlightRevs.delete(currentRev), 15000);
      }
    } while (state.pushQueued);
  } finally {
    state.isPushing = false;
  }
}

/**
 * Pull latest snapshot from Firebase or ntfy.sh.
 * - Uses server order (`evt.time`) + `rev`/`key` (Rule 2: NO client clock comparison)
 * - Always uses `cache: 'no-store'` + cache-bust param (Rule 3)
 * - Only calls `pushToCloud()` when `state.hasPendingPush === true` (Rule 5)
 * - Walks ntfy candidates newest-to-oldest to survive 3h attachment expiry gracefully
 */
export async function pullFromCloud(silent = false) {
  if (state.isPulling) return;
  state.isPulling = true;
  if (!silent) setSyncIndicator('syncing', 'Checking Cloud...');

  try {
    const safeFirebase = sanitizeFirebaseUrl(state.firebaseUrl);
    if (safeFirebase) {
      const res = await fetch(
        `${safeFirebase}/study_hub/${encodeURIComponent(state.syncKey)}.json?_t=${Date.now()}`,
        { cache: 'no-store' }
      );
      if (!res.ok) throw new Error(`Firebase GET failed (${res.status})`);
      const rawRemote = await res.json();

      if (rawRemote) {
        const remoteRev = rawRemote.rev || null;
        const isDifferent = remoteRev
          ? remoteRev !== state.lastRev
          : (Number(rawRemote.updatedAt) || 0) !== state.updatedAt;

        if (isDifferent) {
          const decoded = await decodeRemotePayload(rawRemote, null, remoteRev);
          if (decoded && Array.isArray(decoded.items)) {
            await applyRemoteSnapshot(
              decoded.items,
              decoded.updatedAt,
              null,
              decoded.rev || remoteRev,
              decoded.dismissedCatalogIds
            );
          }
        } else if (state.hasPendingPush) {
          await pushToCloud();
        }
      } else if (state.hasPendingPush) {
        // Rule 5: NEVER push unless local device actually has pending unsynced edits!
        await pushToCloud();
      }

      if (!state.e2eeLocked) {
        await syncPermanentVideoCatalog();
        setSyncIndicator('online', state.e2eePassphrase ? 'Encrypted (Firebase)' : 'Synced (Firebase)');
      }
      return;
    }

    const topic = getTopicName();
    const res = await fetch(
      `${APP_CONFIG.ntfyOrigin}/${encodeURIComponent(topic)}/json?poll=1&since=all&_t=${Date.now()}`,
      { cache: 'no-store' }
    );
    if (!res.ok) throw new Error(`Ntfy poll failed (${res.status})`);

    const text = await res.text();
    const lines = text.trim().split('\n').filter(Boolean);

    // Collect valid attachment candidates ordered newest-to-oldest by ntfy server time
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
          });
        }
      } catch {
        // Ignore malformed NDJSON line
      }
    }

    candidates.sort((a, b) => b.srvTime - a.srvTime);

    let appliedOrCurrent = false;
    let encounteredFetchFailure = false;

    for (const candidate of candidates) {
      if (!candidate.key) continue;

      // Top valid candidate matches our current synced key — already up to date!
      if (candidate.key === state.lastCloudKey) {
        appliedOrCurrent = true;
        break;
      }

      try {
        const sep = candidate.url.includes('?') ? '&' : '?';
        const blobRes = await fetch(`${candidate.url}${sep}_t=${Date.now()}`, { cache: 'no-store' });
        if (!blobRes.ok) {
          // 404/410 = expired attachment (>3h TTL); continue walking to older non-expired candidate
          if (blobRes.status !== 404 && blobRes.status !== 410) {
            encounteredFetchFailure = true;
          }
          continue;
        }
        const rawRemote = await blobRes.json();
        if (rawRemote && rawRemote.rev && state.inFlightRevs.has(rawRemote.rev)) {
          state.lastCloudKey = candidate.key;
          appliedOrCurrent = true;
          break;
        }

        const decoded = await decodeRemotePayload(rawRemote, candidate.key, rawRemote?.rev || null);
        if (state.e2eeLocked) {
          appliedOrCurrent = true;
          break;
        }
        if (decoded && Array.isArray(decoded.items)) {
          await applyRemoteSnapshot(
            decoded.items,
            decoded.updatedAt,
            candidate.key,
            decoded.rev || null,
            decoded.dismissedCatalogIds
          );
          appliedOrCurrent = true;
          break;
        }
      } catch {
        encounteredFetchFailure = true;
      }
    }

    if (!state.e2eeLocked) {
      if (state.hasPendingPush && (!appliedOrCurrent || candidates.length === 0)) {
        await pushToCloud();
      }
      await syncPermanentVideoCatalog();
      if (encounteredFetchFailure && !appliedOrCurrent) {
        setSyncIndicator('local', 'Sync Retrying...');
      } else {
        setSyncIndicator('online', state.e2eePassphrase ? 'Encrypted & Synced' : 'Cloud Synced');
      }
    }
  } catch {
    if (!state.e2eeLocked) {
      await syncPermanentVideoCatalog().catch(() => {});
    }
    if (!silent && !state.e2eeLocked) {
      setSyncIndicator('local', 'Saved Locally');
    }
  } finally {
    state.isPulling = false;
  }
}

/**
 * Sync permanent videos-catalog.json into the workspace (Rule 7):
 * - Scoped to configured `catalogSyncKeys` so personal videos never leak into private rooms
 * - Respects user renames, moves, soft deletions (`deletedAt`), AND permanent dismissals
 * - Preserves `createdAt` on all newly created catalog items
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

    // Rule 7: Match existing active playlist FIRST by stable ID OR matching episode URL (even if renamed/moved)
    let targetPl = state.items.find(
      (p) =>
        p.type === ITEM_TYPES.PLAYLIST &&
        !p.deletedAt &&
        (p.id === stablePlId ||
          (Array.isArray(p.episodes) && p.episodes.some((ep) => ep.url && entryUrlSet.has(ep.url))))
    );

    if (!targetPl) {
      // Respect BOTH Trash soft-deletions (`deletedAt`) AND permanent dismissals
      const deletedOrDismissed =
        dismissedSet.has(stableFolderId) ||
        dismissedSet.has(stablePlId) ||
        dismissedSet.has(stableSubjId) ||
        state.items.some((f) => (f.id === stableFolderId || f.id === stablePlId) && f.deletedAt);
      if (deletedOrDismissed) continue;

      // 1. Find or create Subject root folder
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
          color: '#6366f1',
          icon: '',
          htmlContent: '',
          createdAt: entryUpdated,
          updatedAt: entryUpdated,
        };
        state.items.push(subjFolder);
        changed = true;
      }

      // 2. Find or create Lesson subfolder (exact match first; safe numeric guard)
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
          color: '#14b8a6',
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

    // Playlist already exists: NEVER overwrite renamed playlist or episode titles — only append missing URLs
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
 * Subscribe to real-time ntfy.sh Server-Sent Events with echo suppression and exponential backoff.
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
  if (sanitizeFirebaseUrl(state.firebaseUrl)) return;
  if (typeof EventSource === 'undefined') return;

  try {
    const topic = getTopicName();
    const es = new EventSource(`${APP_CONFIG.ntfyOrigin}/${encodeURIComponent(topic)}/sse`);

    es.onopen = () => {
      state.sseReconnectAttempts = 0;
    };

    es.onmessage = async (e) => {
      if (state.isPulling) return;
      try {
        const evt = JSON.parse(e.data);
        if (!evt.attachment || !isSafeNtfyAttachmentUrl(evt.attachment.url)) return;
        const key = String(evt.id || '');
        if (!key || key === state.lastCloudKey) return;

        const sep = evt.attachment.url.includes('?') ? '&' : '?';
        const blobRes = await fetch(`${evt.attachment.url}${sep}_t=${Date.now()}`, { cache: 'no-store' });
        if (!blobRes.ok) return;

        const rawRemote = await blobRes.json();
        // Suppress self-echo from our own in-flight push
        if (rawRemote && rawRemote.rev && state.inFlightRevs.has(rawRemote.rev)) {
          state.lastCloudKey = key;
          await persistLocalSnapshot();
          return;
        }

        const decoded = await decodeRemotePayload(rawRemote, key, rawRemote?.rev || null);
        if (state.e2eeLocked) return;

        if (decoded && Array.isArray(decoded.items)) {
          await applyRemoteSnapshot(
            decoded.items,
            decoded.updatedAt,
            key,
            decoded.rev || null,
            decoded.dismissedCatalogIds
          );
          setSyncIndicator('online', state.e2eePassphrase ? 'Live Encrypted' : 'Live Synced');
        }
      } catch {
        // Ignore non-JSON keepalive or transient fetch error
      }
    };

    es.onerror = () => {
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
 * Register Rule 6 auto-sync listeners (visibility, focus, online, 15s fallback poll).
 */
export function startAutoSyncListeners() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      pullFromCloud(true);
      if (!sanitizeFirebaseUrl(state.firebaseUrl) && (!state.sse || state.sse.readyState === EventSource.CLOSED)) {
        subscribeRealtimeCloud();
      }
    }
  });

  window.addEventListener('focus', () => {
    pullFromCloud(true);
  });

  window.addEventListener('online', () => {
    state.sseReconnectAttempts = 0;
    pullFromCloud(true);
    subscribeRealtimeCloud();
  });

  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      pullFromCloud(true);
    }
  }, APP_CONFIG.fallbackPollMs);
}

/**
 * Safely switch sync workspace / Firebase URL / E2EE passphrase WITHOUT clobbering the target room!
 * Fixes the critical data-loss bug where switching syncKey blindly pushed old room items over the new room.
 */
export async function updateSyncConfiguration({
  syncKey,
  firebaseUrl,
  gdriveUrl,
  gdriveSecret,
  e2eePassphrase,
  e2eeRemember,
}) {
  const prevKey = state.syncKey;
  const prevFb = state.firebaseUrl;
  const prevPass = state.e2eePassphrase;

  const roomChanged = syncKey !== prevKey || firebaseUrl !== prevFb;
  const encryptionChanged = e2eePassphrase !== prevPass;

  // 1. Always save current room cleanly before switching
  await persistLocalSnapshot();

  // 2. Apply validated settings
  state.syncKey = syncKey;
  state.firebaseUrl = firebaseUrl;
  state.gdriveUrl = gdriveUrl;
  state.gdriveSecret = gdriveSecret;
  state.e2eePassphrase = e2eePassphrase;
  state.e2eeRemember = Boolean(e2eeRemember);

  safeLocalSet('sn_sync_key', syncKey);
  safeLocalSet('sn_firebase_url', firebaseUrl);
  safeLocalSet('sn_gdrive_url', gdriveUrl);
  safeLocalSet('sn_gdrive_secret', gdriveSecret);
  saveStoredPassphrase(syncKey, e2eePassphrase, e2eeRemember);

  if (roomChanged) {
    // Tear down old room state completely so we NEVER overwrite the new room
    if (state.sse) {
      state.sse.close();
      state.sse = null;
    }
    state.currentFolderId = null;
    state.viewingFileId = null;
    state.viewingPlaylistId = null;
    state.activeEpisodeId = null;
    state.selectedIds.clear();
    state.selectMode = false;
    state.e2eeLocked = false;
    state.pendingEncryptedEnvelope = null;

    // Load target room's own saved passphrase if user left passphrase untouched
    if (!e2eePassphrase) {
      const targetCrypto = loadStoredPassphrase(syncKey);
      state.e2eePassphrase = targetCrypto.passphrase;
      state.e2eeRemember = targetCrypto.remember;
    }

    const localData = await readLocalState(syncKey);
    if (localData && Array.isArray(localData.items)) {
      state.items = sanitizeItemsList(localData.items);
      state.dismissedCatalogIds = Array.isArray(localData.dismissedCatalogIds) ? localData.dismissedCatalogIds : [];
      state.updatedAt = localData.updatedAt || 0;
      state.lastCloudKey = localData.lastCloudKey || null;
      state.lastRev = localData.lastRev || null;
      state.hasPendingPush = Boolean(localData.hasPendingPush);
    } else {
      // Rule 5: Fresh room starts cleanly empty without pending push
      state.items = [];
      state.dismissedCatalogIds = [];
      state.updatedAt = 0;
      state.lastCloudKey = null;
      state.lastRev = null;
      state.hasPendingPush = false;
    }

    hooks.onRenderAll();
    await pullFromCloud();
    subscribeRealtimeCloud();
    return { roomChanged: true, encryptionChanged };
  }

  // Same room: if user enabled/changed/disabled E2EE passphrase, re-encrypt & push current snapshot
  if (encryptionChanged && state.items.length > 0 && !state.e2eeLocked) {
    await pushToCloud();
  } else {
    await pullFromCloud();
  }
  subscribeRealtimeCloud();
  return { roomChanged: false, encryptionChanged };
}
