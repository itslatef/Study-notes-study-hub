/**
 * Folio — Application Bootstrap & Delegated Event Coordinator.
 * Wires non-extractable vault storage, multi-provider cloud sync, Markdown/HTML Note Studio,
 * Command Palette, Focus Timer, Video Learning Studio, Idle Auto-Lock, Drag-and-Drop, and PWA SW.
 */
import { APP_CONFIG } from './config.js';
import {
  ITEM_TYPES,
  TRASH_VIEW_ID,
  STARRED_VIEW_ID,
  RECENT_VIEW_ID,
  SPECIAL_VIEW_IDS,
  SORT_MODES,
  SYNC_PROVIDERS,
} from './constants.js';
import { hydrateStaticIcons } from './icons.js';
import {
  generatePrivateSyncKey,
  generateSecureId,
  isSafeHttpUrl,
  normalizeUserUrl,
  sanitizeFirebaseUrl,
  sanitizeCustomSyncUrl,
  sanitizeGistId,
  sanitizeGdriveUrl,
  sanitizeItemsList,
  sanitizePurgedIds,
  sanitizeTags,
} from './security.js';
import {
  encryptPayload,
  decryptPayload,
  isEncryptedPayload,
} from './crypto.js';
import {
  readLocalState,
  writeVideoBlob,
  deleteVideoBlobs,
  cleanupOrphanedVideoBlobs,
  safeLocalSet,
  purgeLegacyAiStorage,
} from './storage.js';
import {
  state,
  applyTheme,
  hydrateVaultPassphrase,
  markItemsDirty,
  recordPurgedItems,
  loadNavPosition,
  saveNavPosition,
  pushHistoryState,
  replaceHistoryState,
} from './state.js';
import {
  buildBackupExport,
  computePurgedTrash,
  createFileItem,
  createFolderItem,
  createLinkItem,
  createPlaylistItem,
  duplicateWorkspaceItem,
  extractEpisodeNumber,
  extractHtmlTitle,
  extractVideoBlobIds,
  filterVisibleItems,
  getBreadcrumbTrail,
  getDescendantsIds,
  getItemTypeMeta,
  getSortedEpisodes,
  parseBackupImport,
  reorderSiblingItemsInList,
  stepSiblingOrderInList,
} from './items.js';
import {
  compileMarkdownToDocument,
  extractMarkdownTitle,
} from './markdown.js';
import {
  registerSyncHooks,
  pushToCloud,
  forcePushLocalSnapshot,
  pullFromCloud,
  subscribeRealtimeCloud,
  startAutoSyncListeners,
  updateSyncConfiguration,
  unlockEncryptedWorkspace,
  persistLocalSnapshot,
  extractCatalogDismissalTokens,
} from './sync.js';
import { uploadVideosBatchToGoogleDrive } from './uploader.js';
import { showToast, confirmDialog } from './ui/toast.js';
import { renderSidebarTree, renderSyncStatusFooter, toggleMobileSidebar } from './ui/sidebar.js';
import { renderBreadcrumbs, renderBulkBar, renderWorkspaceToolbar } from './ui/breadcrumbs.js';
import { renderGrid, setOpenCardMenuDom, updateCardSelectionDom } from './ui/grid.js';
import { openViewer, closeViewerDom, closeViewer, printActiveNote, downloadActiveHtmlNote } from './ui/viewer.js';
import {
  openPlaylistViewer,
  closePlaylistViewerDom,
  closePlaylistViewer,
  renderPlaylistViewer,
  renderEpisodeSidebarList,
  applyPlaybackSpeed,
  togglePictureInPicture,
  setPlaylistSidebarTab,
  addBookmarkAtCurrentTime,
  deleteBookmarkById,
  toggleActiveEpisodeWatched,
  seekActiveVideoTo,
} from './ui/playlist.js';
import {
  renderFolderPickers,
  openFolderModal,
  closeFolderModal,
  openFileModal,
  closeFileModal,
  setFileModalTab,
  setFileEditorMode,
  updateNoteStudioPreview,
  insertMarkdownSnippet,
  applyNoteTemplate,
  openLinkModal,
  closeLinkModal,
  openMoveModal,
  closeMoveModal,
  openCloudModal,
  closeCloudModal,
  setSettingsTab,
  setSyncProviderDraft,
  getSelectedProviderDraft,
  renderSyncHealthDiagnostics,
  renderSecurityPosture,
  updatePassphraseMeter,
  openBackupCryptoModal,
  getBackupCryptoCallback,
  closeBackupCryptoModal,
  openUnlockModal,
  closeUnlockModal,
  openPlaylistModal,
  closePlaylistModal,
  openEpisodeModal,
  closeEpisodeModal,
  closeAllModalsDom,
  closeActiveModal,
} from './ui/modals.js';
import {
  registerPaletteActions,
  openPaletteModal,
  closePaletteModal,
  renderPaletteResults,
  movePaletteSelection,
  executePaletteEntry,
} from './ui/palette.js';
import {
  setTimerPreset,
  toggleTimerStartPause,
  resetFocusTimer,
  toggleTimerPopover,
} from './ui/timer.js';

function parseTagInput(raw) {
  return sanitizeTags(String(raw || '').split(','));
}

function expandAncestors(folderId) {
  const trail = getBreadcrumbTrail(state.items, folderId);
  for (const f of trail) {
    state.expandedFolders.add(f.id);
  }
}

function purgeExpiredTrashWithCleanup() {
  const res = computePurgedTrash(state.items, Date.now());
  if (!res.changed) return false;
  recordCatalogDismissals(res.purged);
  recordPurgedItems(res.purged.map((i) => i.id));
  state.items = res.items;
  if (res.removedBlobIds.length > 0) {
    deleteVideoBlobs(res.removedBlobIds).catch(() => {});
  }
  return true;
}

function renderAll() {
  purgeExpiredTrashWithCleanup();
  renderSyncStatusFooter();
  renderSidebarTree();
  renderBreadcrumbs();
  renderBulkBar();
  renderWorkspaceToolbar();
  renderGrid();
  if (state.activeModal === 'cloud' && state.activeSettingsTab === 'sync') {
    renderSyncHealthDiagnostics();
  }
}

function navigateToFolder(folderId) {
  if (state.currentFolderId === folderId) return;
  state.currentFolderId = folderId;
  state.openMenuFileId = null;
  state.selectedIds.clear();
  if (folderId === TRASH_VIEW_ID) {
    state.selectMode = false;
    state.typeFilter = 'all';
    state.tagFilter = '';
  }
  if (folderId && !SPECIAL_VIEW_IDS.has(folderId)) {
    expandAncestors(folderId);
  }
  pushHistoryState();
  renderAll();
}

function toggleCreateMenu(forceState) {
  const menu = document.getElementById('topbarCreateMenu');
  const btn = document.getElementById('topbarCreateBtn');
  if (!menu || !btn) return;
  const isHidden = menu.classList.contains('hidden');
  const shouldOpen = typeof forceState === 'boolean' ? forceState : isHidden;
  menu.classList.toggle('hidden', !shouldOpen);
  btn.setAttribute('aria-expanded', String(shouldOpen));
}

function toggleFabMenu(forceState) {
  const menu = document.getElementById('fabMenu');
  const btn = document.getElementById('fabMainBtn');
  if (!menu || !btn) return;
  const isHidden = menu.classList.contains('hidden');
  const shouldOpen = typeof forceState === 'boolean' ? forceState : isHidden;
  menu.classList.toggle('hidden', !shouldOpen);
  btn.classList.toggle('is-open', shouldOpen);
  btn.setAttribute('aria-expanded', String(shouldOpen));
}

function lockVaultNow() {
  if (!state.e2eePassphrase) {
    showToast('Set a Vault Encryption Passphrase in Security settings first', 'warning');
    return;
  }
  state.manualVaultLocked = true;
  closeAllModalsDom();
  closeViewerDom();
  closePlaylistViewerDom();
  renderSyncStatusFooter();
  openUnlockModal(false);
}

function recordCatalogDismissals(itemsToPurge) {
  const tokens = extractCatalogDismissalTokens(itemsToPurge);
  if (tokens.length > 0) {
    state.dismissedCatalogIds = Array.from(new Set([...(state.dismissedCatalogIds || []), ...tokens]));
  }
}

async function applyMoveToFolder(destFolderId) {
  const targetParent = destFolderId === '__ROOT__' ? null : destFolderId;
  const movingSet = new Set(state.movingIds);
  if (movingSet.size === 0) return;

  const now = Date.now();
  state.items.forEach((item) => {
    if (movingSet.has(item.id)) {
      item.parentId = targetParent;
      item.updatedAt = now;
    }
  });
  markItemsDirty([...movingSet]);

  if (targetParent) state.expandedFolders.add(targetParent);
  const movedCount = movingSet.size;
  state.selectedIds.clear();
  state.selectMode = false;
  closeMoveModal(true);
  renderAll();
  showToast(`Moved ${movedCount} ${movedCount === 1 ? 'item' : 'items'}`, 'success');
  await pushToCloud();
}

async function moveItemsToTrash(itemIds) {
  const ids = (Array.isArray(itemIds) ? itemIds : [itemIds]).filter(Boolean);
  if (ids.length === 0) return;

  const allToTrash = new Set();
  for (const id of ids) {
    const item = state.items.find((i) => i.id === id);
    if (!item) continue;
    if (item.type === ITEM_TYPES.FOLDER) {
      getDescendantsIds(state.items, id).forEach((d) => allToTrash.add(d));
    } else {
      allToTrash.add(id);
    }
  }

  const now = Date.now();
  state.items.forEach((item) => {
    if (allToTrash.has(item.id) && !item.deletedAt) {
      item.deletedAt = now;
      item.updatedAt = now;
    }
  });
  markItemsDirty([...allToTrash]);

  ids.forEach((id) => state.selectedIds.delete(id));
  if (state.selectedIds.size === 0) state.selectMode = false;
  renderAll();
  showToast(`Moved ${ids.length} ${ids.length === 1 ? 'item' : 'items'} to Trash`, 'info');
  await pushToCloud();
}

async function restoreItemFromTrash(itemId) {
  const target = state.items.find((i) => i.id === itemId);
  if (!target) return;

  const idsToRestore = new Set(
    target.type === ITEM_TYPES.FOLDER ? getDescendantsIds(state.items, itemId) : [itemId]
  );
  const now = Date.now();

  const parentItem = target.parentId ? state.items.find((i) => i.id === target.parentId) : null;
  if (!parentItem || (parentItem.deletedAt && !idsToRestore.has(parentItem.id))) {
    target.parentId = null;
  }

  state.items.forEach((item) => {
    if (idsToRestore.has(item.id)) {
      delete item.deletedAt;
      item.updatedAt = now;
      delete state.purgedIds[item.id];
    }
  });
  markItemsDirty([...idsToRestore]);

  const restoredItems = state.items.filter((i) => idsToRestore.has(i.id));
  const restoredTokens = new Set([...idsToRestore, ...extractCatalogDismissalTokens(restoredItems)]);
  state.dismissedCatalogIds = (state.dismissedCatalogIds || []).filter((id) => !restoredTokens.has(id));

  renderAll();
  showToast(`Restored "${target.name}"`, 'success');
  await pushToCloud();
}

async function purgeItemForever(itemId) {
  const target = state.items.find((i) => i.id === itemId);
  if (!target) return;

  const meta = getItemTypeMeta(target.type, target);
  const ok = await confirmDialog({
    title: 'Delete Permanently?',
    message: `Permanently delete the ${meta.singular} "${target.name}"? This cannot be undone.`,
    confirmLabel: 'Delete Forever',
    danger: true,
  });
  if (!ok) return;

  const idsToRemove = new Set(
    target.type === ITEM_TYPES.FOLDER ? getDescendantsIds(state.items, itemId) : [itemId]
  );
  const removedItems = state.items.filter((i) => idsToRemove.has(i.id));
  recordCatalogDismissals(removedItems);
  recordPurgedItems([...idsToRemove]);

  const blobIds = extractVideoBlobIds(removedItems);
  state.items = state.items.filter((i) => !idsToRemove.has(i.id));

  if (blobIds.length > 0) {
    await deleteVideoBlobs(blobIds);
  }

  renderAll();
  showToast(`Permanently deleted "${target.name}"`, 'info');
  await pushToCloud();
}

async function toggleItemPin(itemId) {
  const item = state.items.find((i) => i.id === itemId && !i.deletedAt);
  if (!item) return;
  item.pinned = !item.pinned;
  if (!item.pinned) delete item.pinned;
  item.updatedAt = Date.now();
  markItemsDirty(item.id);
  renderAll();
  showToast(item.pinned ? `Starred "${item.name}"` : `Removed star from "${item.name}"`, 'info', 2200);
  await pushToCloud();
}

async function handleDuplicateItem(itemId) {
  const item = state.items.find((i) => i.id === itemId && !i.deletedAt);
  if (!item) return;
  const clone = duplicateWorkspaceItem(state.items, item);
  if (!clone) return;
  state.items.push(clone);
  markItemsDirty(clone.id);
  renderAll();
  showToast(`Duplicated "${item.name}"`, 'success');
  await pushToCloud();
}

async function importDroppedNoteFiles(fileList) {
  const noteFiles = Array.from(fileList || []).filter((f) =>
    /\.(html?|md|markdown|txt)$/i.test(f.name) ||
    f.type === 'text/html' ||
    f.type === 'text/markdown' ||
    f.type === 'text/plain'
  );
  if (noteFiles.length === 0) return;

  const targetParent = SPECIAL_VIEW_IDS.has(state.currentFolderId) ? null : state.currentFolderId;
  let added = 0;
  const addedIds = [];

  for (const file of noteFiles) {
    try {
      const content = await file.text();
      if (!content.trim()) continue;
      const isHtml = /\.html?$/i.test(file.name) || file.type === 'text/html';
      const fallbackName = file.name.replace(/\.(html?|md|markdown|txt)$/i, '').trim();

      let newFile;
      if (isHtml) {
        const detected = extractHtmlTitle(content);
        const name = detected !== 'Untitled HTML Note' ? detected : (fallbackName || detected);
        newFile = createFileItem(state.items, {
          parentId: targetParent,
          name,
          htmlContent: content,
        });
      } else {
        const detected = extractMarkdownTitle(content);
        const name = detected !== 'Untitled Note' ? detected : (fallbackName || detected);
        newFile = createFileItem(state.items, {
          parentId: targetParent,
          name,
          markdownContent: content,
          noteFormat: 'markdown',
          htmlContent: compileMarkdownToDocument(content, name),
        });
      }

      state.items.push(newFile);
      addedIds.push(newFile.id);
      added++;
    } catch {
      // Skip unreadable file
    }
  }

  if (added > 0) {
    markItemsDirty(addedIds);
    if (targetParent) state.expandedFolders.add(targetParent);
    renderAll();
    showToast(`Imported ${added} ${added === 1 ? 'document' : 'documents'}`, 'success');
    await pushToCloud();
  }
}

function triggerDownloadJson(obj, fileName) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setupIdleAutoLock() {
  let lastActivityAt = Date.now();
  const bump = () => { lastActivityAt = Date.now(); };
  ['pointerdown', 'keydown', 'scroll'].forEach((evt) =>
    window.addEventListener(evt, bump, { passive: true })
  );
  setInterval(() => {
    if (!state.autoLockMinutes || !state.e2eePassphrase) return;
    if (state.e2eeLocked || state.manualVaultLocked) return;
    if (Date.now() - lastActivityAt >= state.autoLockMinutes * 60 * 1000) {
      lockVaultNow();
    }
  }, 15000);
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  });
}

function bindModalBackdrops() {
  const modalMap = [
    ['folderModal', () => closeFolderModal()],
    ['fileModal', () => closeFileModal()],
    ['linkModal', () => closeLinkModal()],
    ['cloudModal', () => closeCloudModal()],
    ['moveModal', () => closeMoveModal()],
    ['playlistModal', () => closePlaylistModal()],
    ['episodeModal', () => closeEpisodeModal()],
    ['backupCryptoModal', () => closeBackupCryptoModal()],
    ['paletteModal', () => closePaletteModal()],
  ];

  for (const [id, closer] of modalMap) {
    document.getElementById(id)?.addEventListener('click', (e) => {
      if (e.target && e.target.id === id) {
        closer();
      }
    });
  }
}

function bindGlobalKeyboardShortcuts() {
  document.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName ? e.target.tagName.toLowerCase() : '';
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;

    // ⌘K / Ctrl+K opens Command Palette
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (state.activeModal === 'palette') closePaletteModal();
      else if (!state.e2eeLocked && !state.manualVaultLocked) openPaletteModal();
      return;
    }

    // Palette arrow & Enter navigation
    if (state.activeModal === 'palette') {
      if (e.key === 'ArrowDown') { e.preventDefault(); movePaletteSelection(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); movePaletteSelection(-1); return; }
      if (e.key === 'Enter') { e.preventDefault(); executePaletteEntry(); return; }
    }

    // `/` focuses toolbar search when idle
    if (!isTyping && e.key === '/' && !state.activeModal && !state.viewingFileId && !state.viewingPlaylistId) {
      e.preventDefault();
      const input = document.getElementById('searchInput');
      input?.focus();
      input?.select();
      return;
    }

    // Video Learning Studio shortcuts
    if (state.viewingPlaylistId && !state.activeModal && !isTyping) {
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        document.getElementById('playlistPrevBtn')?.click();
        return;
      }
      if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        document.getElementById('playlistNextBtn')?.click();
        return;
      }
      const video = document.querySelector('#playlistPlayerContainer video');
      if (video) {
        if (e.key === ' ') {
          e.preventDefault();
          if (video.paused) video.play().catch(() => {});
          else video.pause();
          return;
        }
        if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
          e.preventDefault();
          video.currentTime = Math.max(0, video.currentTime - 10);
          return;
        }
        if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
          e.preventDefault();
          video.currentTime = Math.min(video.duration || video.currentTime + 10, video.currentTime + 10);
          return;
        }
        if (e.key.toLowerCase() === 'm') {
          e.preventDefault();
          video.muted = !video.muted;
          return;
        }
        if (e.key.toLowerCase() === 'b') {
          e.preventDefault();
          addBookmarkAtCurrentTime('').then((ok) => {
            if (ok) {
              setPlaylistSidebarTab('bookmarks');
              showToast('Saved timestamp bookmark', 'success', 2200);
            }
          });
          return;
        }
      }
    }

    if (e.key === 'Escape') {
      if (state.activeModal) {
        e.preventDefault();
        closeActiveModal();
      } else if (state.openMenuFileId) {
        e.preventDefault();
        setOpenCardMenuDom(null);
      } else if (!document.getElementById('topbarCreateMenu')?.classList.contains('hidden')) {
        e.preventDefault();
        toggleCreateMenu(false);
      } else if (!document.getElementById('timerPopover')?.classList.contains('hidden')) {
        e.preventDefault();
        toggleTimerPopover(false);
      } else if (!document.getElementById('fabMenu')?.classList.contains('hidden')) {
        e.preventDefault();
        toggleFabMenu(false);
      } else if (state.viewingFileId) {
        e.preventDefault();
        closeViewer();
      } else if (state.viewingPlaylistId) {
        e.preventDefault();
        closePlaylistViewer();
      } else if (state.selectMode) {
        e.preventDefault();
        state.selectMode = false;
        state.selectedIds.clear();
        renderAll();
      } else if (state.searchQuery) {
        e.preventDefault();
        state.searchQuery = '';
        const input = document.getElementById('searchInput');
        if (input) input.value = '';
        renderWorkspaceToolbar();
        renderGrid();
      }
    }
  });
}

async function initApp() {
  applyTheme(state.theme);
  hydrateStaticIcons(document);
  purgeLegacyAiStorage();
  safeLocalSet('sn_sync_key', state.syncKey);

  // Hydrate remembered passphrase securely from non-extractable IndexedDB vault
  await hydrateVaultPassphrase(state.syncKey);

  // Clean up any stale older Service Worker caches safely
  if ('caches' in window) {
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== APP_CONFIG.cacheName).map((k) => caches.delete(k))))
      .catch(() => {});
  }

  registerSyncHooks({
    onRenderAll: renderAll,
    onRenderPlaylist: () => renderPlaylistViewer(),
    onSyncStatusChange: () => {
      renderSyncStatusFooter();
      if (state.activeModal === 'cloud' && state.activeSettingsTab === 'sync') {
        renderSyncHealthDiagnostics();
      }
    },
    onLockedWorkspace: (wrongAttempt) => {
      renderSyncStatusFooter();
      renderGrid();
      openUnlockModal(Boolean(wrongAttempt));
    },
    onCloseDeletedViewers: ({ file, playlist }) => {
      if (file) closeViewerDom();
      if (playlist) closePlaylistViewerDom();
    },
  });

  registerPaletteActions({
    onOpenItem: (item) => {
      if (item.type === ITEM_TYPES.FOLDER) navigateToFolder(item.id);
      else if (item.type === ITEM_TYPES.PLAYLIST) openPlaylistViewer(item.id);
      else if (item.type === ITEM_TYPES.LINK && isSafeHttpUrl(item.url)) {
        window.open(item.url, '_blank', 'noopener,noreferrer');
      } else if (item.type === ITEM_TYPES.FILE) {
        openViewer(item.id);
      }
    },
    onOpenEpisode: (playlistId, episodeId) => {
      openPlaylistViewer(playlistId, false, episodeId);
    },
    onRunCommand: (cmdId) => {
      if (cmdId === 'cmd:new-md') openFileModal(null, 'markdown');
      else if (cmdId === 'cmd:new-html') openFileModal(null, 'html');
      else if (cmdId === 'cmd:new-folder') openFolderModal(null);
      else if (cmdId === 'cmd:new-playlist') openPlaylistModal(null);
      else if (cmdId === 'cmd:new-link') openLinkModal(null);
      else if (cmdId === 'cmd:sync') pullFromCloud(false);
      else if (cmdId === 'cmd:theme') {
        applyTheme(state.theme === 'dark' ? 'light' : 'dark');
        renderWorkspaceToolbar();
      } else if (cmdId === 'cmd:settings') openCloudModal('sync');
      else if (cmdId === 'cmd:lock') lockVaultNow();
    },
  });

  // Load persisted local workspace snapshot (Rule 5: fresh device starts cleanly empty)
  const localData = await readLocalState(state.syncKey);
  if (localData && Array.isArray(localData.items) && localData.items.length > 0) {
    state.items = sanitizeItemsList(localData.items);
    state.dismissedCatalogIds = Array.isArray(localData.dismissedCatalogIds)
      ? localData.dismissedCatalogIds
      : [];
    state.purgedIds = sanitizePurgedIds(localData.purgedIds);
    state.dirtyIds = new Set(Array.isArray(localData.dirtyIds) ? localData.dirtyIds : []);
    state.updatedAt = Number(localData.updatedAt) || Date.now();
    state.lastCloudKey = localData.lastCloudKey || null;
    state.lastRev = localData.lastRev || null;
    state.hasPendingPush = Boolean(localData.hasPendingPush);
    state.lastSyncedAt = localData.lastSyncedAt || null;
  } else {
    state.items = [];
    state.dismissedCatalogIds = [];
    state.purgedIds = {};
    state.dirtyIds = new Set();
    state.updatedAt = 0;
    state.lastCloudKey = null;
    state.lastRev = null;
    state.hasPendingPush = false;
  }

  state.items
    .filter((i) => i.type === ITEM_TYPES.FOLDER && i.parentId === null && !i.deletedAt)
    .forEach((f) => state.expandedFolders.add(f.id));

  // Restore last navigation position within current browser session (Rule 14)
  const savedNav = loadNavPosition();
  if (savedNav && savedNav.folderId) {
    if (SPECIAL_VIEW_IDS.has(savedNav.folderId)) {
      state.currentFolderId = savedNav.folderId;
    } else if (state.items.some((i) => i.id === savedNav.folderId && i.type === ITEM_TYPES.FOLDER && !i.deletedAt)) {
      state.currentFolderId = savedNav.folderId;
      expandAncestors(savedNav.folderId);
    }
  }

  replaceHistoryState();

  window.addEventListener('popstate', (e) => {
    const target = e.state || { folderId: null, fileId: null, playlistId: null, modal: null };

    if (state.activeModal && target.modal !== state.activeModal && !state.manualVaultLocked) {
      closeAllModalsDom();
    }

    if (state.viewingFileId && target.fileId !== state.viewingFileId) {
      closeViewerDom();
    } else if (!state.viewingFileId && target.fileId) {
      openViewer(target.fileId, true);
    }

    if (state.viewingPlaylistId && target.playlistId !== state.viewingPlaylistId) {
      closePlaylistViewerDom();
    } else if (!state.viewingPlaylistId && target.playlistId) {
      openPlaylistViewer(target.playlistId, true);
    }

    const nextFolderId = target.folderId || null;
    if (state.currentFolderId !== nextFolderId) {
      state.currentFolderId = nextFolderId;
      if (nextFolderId && !SPECIAL_VIEW_IDS.has(nextFolderId)) expandAncestors(nextFolderId);
    }

    state.openMenuFileId = null;
    saveNavPosition();
    renderAll();
  });

  renderAll();

  if (savedNav?.fileId && state.items.some((i) => i.id === savedNav.fileId && i.type === ITEM_TYPES.FILE && !i.deletedAt)) {
    openViewer(savedNav.fileId, false);
  } else if (savedNav?.playlistId && state.items.some((i) => i.id === savedNav.playlistId && i.type === ITEM_TYPES.PLAYLIST && !i.deletedAt)) {
    openPlaylistViewer(savedNav.playlistId, false, savedNav.episodeId || null);
  }

  // Bind UI controls BEFORE network sync so interface is instantaneous even offline
  bindEventListeners();
  bindModalBackdrops();
  bindGlobalKeyboardShortcuts();
  setupIdleAutoLock();

  await pullFromCloud();
  subscribeRealtimeCloud();
  startAutoSyncListeners();

  if (state.items.length > 0 && !state.e2eeLocked) {
    setTimeout(() => cleanupOrphanedVideoBlobs(state.items).catch(() => {}), 4000);
  }
}

function bindEventListeners() {
  // Sidebar primary views
  document.getElementById('openPaletteBtn')?.addEventListener('click', () => {
    toggleMobileSidebar(false);
    openPaletteModal();
  });
  document.getElementById('navAllRoot')?.addEventListener('click', () => {
    navigateToFolder(null);
    toggleMobileSidebar(false);
  });
  document.getElementById('navStarred')?.addEventListener('click', () => {
    navigateToFolder(STARRED_VIEW_ID);
    toggleMobileSidebar(false);
  });
  document.getElementById('navRecent')?.addEventListener('click', () => {
    navigateToFolder(RECENT_VIEW_ID);
    toggleMobileSidebar(false);
  });
  document.getElementById('navTrash')?.addEventListener('click', () => {
    navigateToFolder(TRASH_VIEW_ID);
    toggleMobileSidebar(false);
  });
  document.getElementById('sidebarNewFolderBtn')?.addEventListener('click', () => {
    toggleMobileSidebar(false);
    openFolderModal(null);
  });
  document.getElementById('quickLockVaultBtn')?.addEventListener('click', () => lockVaultNow());

  // Sidebar recursive tree clicks
  document.getElementById('folderTree')?.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('[data-toggle-id]');
    if (toggleBtn) {
      e.stopPropagation();
      const id = toggleBtn.getAttribute('data-toggle-id');
      if (state.expandedFolders.has(id)) state.expandedFolders.delete(id);
      else state.expandedFolders.add(id);
      renderSidebarTree();
      return;
    }

    const playlistRow = e.target.closest('[data-tree-playlist]');
    if (playlistRow) {
      openPlaylistViewer(playlistRow.getAttribute('data-tree-playlist'));
      toggleMobileSidebar(false);
      return;
    }

    const linkRow = e.target.closest('[data-tree-link-url]');
    if (linkRow) {
      const url = linkRow.getAttribute('data-tree-link-url');
      if (url && isSafeHttpUrl(url)) window.open(url, '_blank', 'noopener,noreferrer');
      toggleMobileSidebar(false);
      return;
    }

    const fileRow = e.target.closest('[data-tree-file-id]');
    if (fileRow) {
      openViewer(fileRow.getAttribute('data-tree-file-id'));
      renderSidebarTree();
      toggleMobileSidebar(false);
      return;
    }

    const row = e.target.closest('[data-folder-id]');
    if (row) {
      const id = row.getAttribute('data-folder-id');
      state.expandedFolders.add(id);
      navigateToFolder(id);
      toggleMobileSidebar(false);
    }
  });

  // Topbar "+ New" Executive Menu
  document.getElementById('topbarCreateBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleCreateMenu();
  });
  document.getElementById('topbarCreateMenu')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-create-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-create-action');
    toggleCreateMenu(false);
    if (action === 'markdown') openFileModal(null, 'markdown');
    else if (action === 'html') openFileModal(null, 'html');
    else if (action === 'playlist') openPlaylistModal(null);
    else if (action === 'link') openLinkModal(null);
    else if (action === 'folder') openFolderModal(null);
    else if (action === 'import-files') {
      const picker = document.getElementById('quickImportFilesInput');
      if (picker) { picker.value = ''; picker.click(); }
    }
  });
  document.getElementById('quickImportFilesInput')?.addEventListener('change', async (e) => {
    if (e.target.files?.length) await importDroppedNoteFiles(e.target.files);
  });

  // Theme Toggle
  document.getElementById('themeToggleBtn')?.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    renderWorkspaceToolbar();
  });

  // Focus Timer Controls
  document.getElementById('focusTimerBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleTimerPopover();
  });
  document.getElementById('closeTimerPopoverBtn')?.addEventListener('click', () => toggleTimerPopover(false));
  document.getElementById('timerPopover')?.addEventListener('click', (e) => {
    const presetBtn = e.target.closest('[data-timer-preset]');
    if (presetBtn) setTimerPreset(Number(presetBtn.getAttribute('data-timer-preset')));
  });
  document.getElementById('timerStartPauseBtn')?.addEventListener('click', () => toggleTimerStartPause());
  document.getElementById('timerResetBtn')?.addEventListener('click', () => resetFocusTimer());

  // Command Palette Events
  document.getElementById('paletteInput')?.addEventListener('input', (e) => {
    renderPaletteResults(e.target.value);
  });
  document.getElementById('paletteResults')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-palette-idx]');
    if (!row) return;
    executePaletteEntry(Number(row.getAttribute('data-palette-idx')));
  });

  // Breadcrumbs & Empty Trash
  document.getElementById('breadcrumbBar')?.addEventListener('click', async (e) => {
    const emptyTrashBtn = e.target.closest('[data-empty-trash]');
    if (emptyTrashBtn) {
      const trashed = state.items.filter((i) => Boolean(i.deletedAt));
      if (trashed.length === 0) return;
      const ok = await confirmDialog({
        title: 'Empty Trash?',
        message: `Permanently delete all ${trashed.length} item(s) in Trash? This cannot be undone.`,
        confirmLabel: 'Empty Trash',
        danger: true,
      });
      if (!ok) return;

      recordCatalogDismissals(trashed);
      recordPurgedItems(trashed.map((i) => i.id));
      const blobIds = extractVideoBlobIds(trashed);
      state.items = state.items.filter((i) => !i.deletedAt);
      if (blobIds.length > 0) await deleteVideoBlobs(blobIds);
      renderAll();
      showToast('Trash emptied permanently', 'info');
      await pushToCloud();
      return;
    }

    const btn = e.target.closest('[data-bc-id]');
    if (!btn) return;
    navigateToFolder(btn.getAttribute('data-bc-id') || null);
  });

  // Overview Continue Studying cards
  document.getElementById('workspaceOverview')?.addEventListener('click', (e) => {
    const pl = e.target.closest('[data-open-playlist]');
    if (pl) { openPlaylistViewer(pl.getAttribute('data-open-playlist')); return; }
    const fl = e.target.closest('[data-open-file]');
    if (fl) { openViewer(fl.getAttribute('data-open-file')); return; }
    const lk = e.target.closest('[data-open-link]');
    if (lk) {
      const url = lk.getAttribute('data-open-link');
      if (url && isSafeHttpUrl(url)) window.open(url, '_blank', 'noopener,noreferrer');
    }
  });

  // View Mode (Grid / List), Sort Mode, Type Filter & Tag Filter
  document.getElementById('viewGridBtn')?.addEventListener('click', () => {
    if (state.viewMode === 'grid') return;
    state.viewMode = 'grid';
    safeLocalSet('sn_view_mode', 'grid');
    renderWorkspaceToolbar();
    renderGrid();
  });
  document.getElementById('viewListBtn')?.addEventListener('click', () => {
    if (state.viewMode === 'list') return;
    state.viewMode = 'list';
    safeLocalSet('sn_view_mode', 'list');
    renderWorkspaceToolbar();
    renderGrid();
  });
  document.getElementById('sortModeSelect')?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (Object.values(SORT_MODES).includes(val)) {
      state.sortMode = val;
      safeLocalSet('sn_sort_mode', val);
      renderGrid();
    }
  });
  document.getElementById('filterChipBar')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-type-filter]');
    if (!chip) return;
    const nextFilter = chip.getAttribute('data-type-filter') || 'all';
    if (state.typeFilter === nextFilter) return;
    state.typeFilter = nextFilter;
    renderWorkspaceToolbar();
    renderGrid();
  });
  document.getElementById('tagFilterStrip')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-tag-filter]');
    if (!chip) return;
    const nextTag = chip.getAttribute('data-tag-filter') || '';
    state.tagFilter = state.tagFilter === nextTag ? '' : nextTag;
    renderWorkspaceToolbar();
    renderGrid();
  });

  // Debounced Search + Clear Button
  let searchDebounceTimer = null;
  const searchInput = document.getElementById('searchInput');
  searchInput?.addEventListener('input', (e) => {
    const val = e.target.value;
    state.searchQuery = val;
    document.getElementById('clearSearchBtn')?.classList.toggle('hidden', !val);
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => renderGrid(), 120);
  });
  document.getElementById('clearSearchBtn')?.addEventListener('click', () => {
    state.searchQuery = '';
    if (searchInput) { searchInput.value = ''; searchInput.focus(); }
    renderWorkspaceToolbar();
    renderGrid();
  });

  // Multi-Select Mode (in-place DOM update — zero flicker!)
  const toggleItemSelection = (id) => {
    if (!id) return;
    if (state.selectedIds.has(id)) state.selectedIds.delete(id);
    else state.selectedIds.add(id);
    renderBulkBar();
    updateCardSelectionDom(id);
  };

  document.getElementById('selectModeBtn')?.addEventListener('click', () => {
    if (state.currentFolderId === TRASH_VIEW_ID) return;
    state.selectMode = !state.selectMode;
    if (!state.selectMode) state.selectedIds.clear();
    renderAll();
  });
  document.getElementById('cancelSelectBtn')?.addEventListener('click', () => {
    state.selectMode = false;
    state.selectedIds.clear();
    renderAll();
  });
  document.getElementById('selectAllBtn')?.addEventListener('click', () => {
    const visible = filterVisibleItems(state.items, {
      currentFolderId: state.currentFolderId,
      searchQuery: state.searchQuery,
      typeFilter: state.typeFilter,
      tagFilter: state.tagFilter,
    });
    const allSelected = visible.length > 0 && visible.every((i) => state.selectedIds.has(i.id));
    visible.forEach((i) => {
      if (allSelected) state.selectedIds.delete(i.id);
      else state.selectedIds.add(i.id);
    });
    renderBulkBar();
    visible.forEach((i) => updateCardSelectionDom(i.id));
  });
  document.getElementById('bulkMoveBtn')?.addEventListener('click', () => {
    if (state.selectedIds.size > 0) openMoveModal([...state.selectedIds]);
  });
  document.getElementById('bulkDeleteBtn')?.addEventListener('click', async () => {
    const count = state.selectedIds.size;
    if (count === 0) return;
    const ok = await confirmDialog({
      title: `Move ${count} ${count === 1 ? 'Item' : 'Items'} to Trash?`,
      message: 'Items stay recoverable in Trash for 7 days before permanent removal.',
      confirmLabel: 'Move to Trash',
      danger: true,
    });
    if (ok) await moveItemsToTrash([...state.selectedIds]);
  });

  // Move Modal
  document.getElementById('closeMoveModalBtn')?.addEventListener('click', () => closeMoveModal());
  document.getElementById('cancelMoveBtn')?.addEventListener('click', () => closeMoveModal());
  document.getElementById('moveFolderList')?.addEventListener('click', async (e) => {
    const destBtn = e.target.closest('[data-move-dest]');
    if (!destBtn) return;
    await applyMoveToFolder(destBtn.getAttribute('data-move-dest'));
  });

  // Main Grid / List interactions
  const gridEl = document.getElementById('itemsGrid');
  gridEl?.addEventListener('click', async (e) => {
    const selectToggleBtn = e.target.closest('[data-toggle-select]');
    if (selectToggleBtn) {
      e.stopPropagation();
      toggleItemSelection(selectToggleBtn.getAttribute('data-toggle-select'));
      return;
    }

    const pinBtn = e.target.closest('[data-pin-item]');
    if (pinBtn) {
      e.stopPropagation();
      setOpenCardMenuDom(null);
      await toggleItemPin(pinBtn.getAttribute('data-pin-item'));
      return;
    }

    const dupBtn = e.target.closest('[data-duplicate-item]');
    if (dupBtn) {
      e.stopPropagation();
      setOpenCardMenuDom(null);
      await handleDuplicateItem(dupBtn.getAttribute('data-duplicate-item'));
      return;
    }

    const restoreBtn = e.target.closest('[data-restore-item]');
    if (restoreBtn) {
      e.stopPropagation();
      await restoreItemFromTrash(restoreBtn.getAttribute('data-restore-item'));
      return;
    }

    const purgeBtn = e.target.closest('[data-purge-item]');
    if (purgeBtn) {
      e.stopPropagation();
      await purgeItemForever(purgeBtn.getAttribute('data-purge-item'));
      return;
    }

    const menuBtn = e.target.closest('[data-file-menu]');
    if (menuBtn) {
      e.stopPropagation();
      const id = menuBtn.getAttribute('data-file-menu');
      setOpenCardMenuDom(state.openMenuFileId === id ? null : id);
      return;
    }

    const editFolderBtn = e.target.closest('[data-edit-folder]');
    if (editFolderBtn) {
      e.stopPropagation();
      setOpenCardMenuDom(null);
      openFolderModal(editFolderBtn.getAttribute('data-edit-folder'));
      return;
    }

    const editFileBtn = e.target.closest('[data-edit-file]');
    if (editFileBtn) {
      e.stopPropagation();
      setOpenCardMenuDom(null);
      openFileModal(editFileBtn.getAttribute('data-edit-file'));
      return;
    }

    const editPlaylistBtn = e.target.closest('[data-edit-playlist]');
    if (editPlaylistBtn) {
      e.stopPropagation();
      setOpenCardMenuDom(null);
      openPlaylistModal(editPlaylistBtn.getAttribute('data-edit-playlist'));
      return;
    }

    const editLinkBtn = e.target.closest('[data-edit-link]');
    if (editLinkBtn) {
      e.stopPropagation();
      setOpenCardMenuDom(null);
      openLinkModal(editLinkBtn.getAttribute('data-edit-link'));
      return;
    }

    const earlierBtn = e.target.closest('[data-order-earlier]');
    if (earlierBtn) {
      e.stopPropagation();
      const id = earlierBtn.getAttribute('data-order-earlier');
      setOpenCardMenuDom(null);
      if (stepSiblingOrderInList(state.items, id, -1)) {
        const item = state.items.find((i) => i.id === id);
        if (item) {
          markItemsDirty(state.items.filter((x) => !x.deletedAt && x.parentId === item.parentId).map((x) => x.id));
        }
        renderAll();
        await pushToCloud();
      }
      return;
    }

    const laterBtn = e.target.closest('[data-order-later]');
    if (laterBtn) {
      e.stopPropagation();
      const id = laterBtn.getAttribute('data-order-later');
      setOpenCardMenuDom(null);
      if (stepSiblingOrderInList(state.items, id, 1)) {
        const item = state.items.find((i) => i.id === id);
        if (item) {
          markItemsDirty(state.items.filter((x) => !x.deletedAt && x.parentId === item.parentId).map((x) => x.id));
        }
        renderAll();
        await pushToCloud();
      }
      return;
    }

    const moveBtn = e.target.closest('[data-move-item]');
    if (moveBtn) {
      e.stopPropagation();
      setOpenCardMenuDom(null);
      openMoveModal([moveBtn.getAttribute('data-move-item')]);
      return;
    }

    const deleteBtn = e.target.closest('[data-delete-item]');
    if (deleteBtn) {
      e.stopPropagation();
      setOpenCardMenuDom(null);
      const targetId = deleteBtn.getAttribute('data-delete-item');
      const targetItem = state.items.find((i) => i.id === targetId);
      if (!targetItem) return;
      const meta = getItemTypeMeta(targetItem.type, targetItem);
      const ok = await confirmDialog({
        title: `Move ${meta.shortLabel} to Trash?`,
        message: `"${targetItem.name}" will be moved to Trash and kept recoverable for 7 days.`,
        confirmLabel: 'Move to Trash',
        danger: true,
      });
      if (ok) await moveItemsToTrash([targetId]);
      return;
    }

    if (e.target.closest('[data-menu-container]')) return;

    if (state.selectMode) {
      const cardEl = e.target.closest('[data-card-id]');
      if (cardEl) toggleItemSelection(cardEl.getAttribute('data-card-id'));
      return;
    }

    const folderCard = e.target.closest('[data-open-folder]');
    if (folderCard) {
      navigateToFolder(folderCard.getAttribute('data-open-folder'));
      return;
    }

    const playlistCard = e.target.closest('[data-open-playlist]');
    if (playlistCard) {
      openPlaylistViewer(playlistCard.getAttribute('data-open-playlist'));
      return;
    }

    const linkCard = e.target.closest('[data-open-link]');
    if (linkCard) {
      const url = linkCard.getAttribute('data-open-link');
      if (url && isSafeHttpUrl(url)) {
        window.open(url, '_blank', 'noopener,noreferrer');
      } else {
        showToast('Blocked invalid or unsafe link URL', 'error');
      }
      return;
    }

    const fileCard = e.target.closest('[data-open-file]');
    if (fileCard) {
      openViewer(fileCard.getAttribute('data-open-file'));
    }
  });

  // Flicker-free Drag-and-Drop custom ordering on #itemsGrid
  let draggedItemId = null;
  const dragEnterCounts = new WeakMap();

  gridEl?.addEventListener('dragstart', (e) => {
    const card = e.target.closest('[data-drag-id]');
    if (
      !card ||
      state.sortMode !== SORT_MODES.MANUAL ||
      state.searchQuery.trim() ||
      state.typeFilter !== 'all' ||
      state.tagFilter ||
      SPECIAL_VIEW_IDS.has(state.currentFolderId)
    ) {
      return;
    }
    draggedItemId = card.getAttribute('data-drag-id');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', draggedItemId);
    card.classList.add('is-dragging');
  });

  gridEl?.addEventListener('dragenter', (e) => {
    const card = e.target.closest('[data-drag-id]');
    if (!card || !draggedItemId || card.getAttribute('data-drag-id') === draggedItemId) return;
    const count = (dragEnterCounts.get(card) || 0) + 1;
    dragEnterCounts.set(card, count);
    card.classList.add('is-drop-target');
  });

  gridEl?.addEventListener('dragover', (e) => {
    const card = e.target.closest('[data-drag-id]');
    if (!card || !draggedItemId) return;
    if (card.getAttribute('data-drag-id') !== draggedItemId) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    }
  });

  gridEl?.addEventListener('dragleave', (e) => {
    const card = e.target.closest('[data-drag-id]');
    if (!card || !draggedItemId) return;
    const next = Math.max(0, (dragEnterCounts.get(card) || 1) - 1);
    dragEnterCounts.set(card, next);
    if (next === 0) card.classList.remove('is-drop-target');
  });

  gridEl?.addEventListener('drop', async (e) => {
    const card = e.target.closest('[data-drag-id]');
    if (!card || !draggedItemId) return;
    e.preventDefault();
    card.classList.remove('is-drop-target');
    dragEnterCounts.set(card, 0);
    const targetId = card.getAttribute('data-drag-id');
    const srcId = draggedItemId;
    draggedItemId = null;
    if (srcId && targetId && srcId !== targetId && reorderSiblingItemsInList(state.items, srcId, targetId)) {
      const movedItem = state.items.find((i) => i.id === srcId);
      if (movedItem) {
        markItemsDirty(state.items.filter((x) => !x.deletedAt && x.parentId === movedItem.parentId).map((x) => x.id));
      }
      renderAll();
      await pushToCloud();
    }
  });

  gridEl?.addEventListener('dragend', () => {
    draggedItemId = null;
    gridEl.querySelectorAll('[data-drag-id]').forEach((el) => {
      el.classList.remove('is-dragging', 'is-drop-target');
      dragEnterCounts.set(el, 0);
    });
  });

  // External Desktop Drag-and-Drop for .html / .md / .txt files
  const workspaceMain = document.getElementById('workspaceMain');
  const dropOverlay = document.getElementById('htmlDropOverlay');
  let extDragDepth = 0;

  workspaceMain?.addEventListener('dragenter', (e) => {
    if (draggedItemId || state.currentFolderId === TRASH_VIEW_ID) return;
    if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files')) {
      extDragDepth++;
      dropOverlay?.classList.remove('hidden');
    }
  });
  workspaceMain?.addEventListener('dragover', (e) => {
    if (draggedItemId || state.currentFolderId === TRASH_VIEW_ID) return;
    if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  });
  workspaceMain?.addEventListener('dragleave', () => {
    if (extDragDepth > 0) {
      extDragDepth--;
      if (extDragDepth === 0) dropOverlay?.classList.add('hidden');
    }
  });
  workspaceMain?.addEventListener('drop', async (e) => {
    if (draggedItemId) return;
    extDragDepth = 0;
    dropOverlay?.classList.add('hidden');
    if (e.dataTransfer?.files?.length) {
      e.preventDefault();
      await importDroppedNoteFiles(e.dataTransfer.files);
    }
  });

  // Manual Sync + Mobile Sidebar + Mobile FAB
  document.getElementById('manualSyncBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('manualSyncBtn');
    btn?.classList.add('is-spinning');
    await pullFromCloud(false);
    btn?.classList.remove('is-spinning');
  });

  document.getElementById('openSidebarBtn')?.addEventListener('click', () => toggleMobileSidebar(true));
  document.getElementById('closeSidebarBtn')?.addEventListener('click', () => toggleMobileSidebar(false));
  document.getElementById('sidebarBackdrop')?.addEventListener('click', () => toggleMobileSidebar(false));

  document.getElementById('fabMainBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleFabMenu();
  });
  document.getElementById('fabNewFolderBtn')?.addEventListener('click', () => { toggleFabMenu(false); openFolderModal(null); });
  document.getElementById('fabNewFileBtn')?.addEventListener('click', () => { toggleFabMenu(false); openFileModal(null, 'markdown'); });
  document.getElementById('fabNewLinkBtn')?.addEventListener('click', () => { toggleFabMenu(false); openLinkModal(null); });
  document.getElementById('fabNewPlaylistBtn')?.addEventListener('click', () => { toggleFabMenu(false); openPlaylistModal(null); });

  // Click-outside dismissal (targeted DOM update — zero flicker!)
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#topbarCreateMenu') && !e.target.closest('#topbarCreateBtn')) {
      toggleCreateMenu(false);
    }
    if (!e.target.closest('#timerPopover') && !e.target.closest('#focusTimerBtn')) {
      toggleTimerPopover(false);
    }
    if (!e.target.closest('#fabMenu') && !e.target.closest('#fabMainBtn')) {
      toggleFabMenu(false);
    }
    if (state.openMenuFileId && !e.target.closest('[data-menu-container]')) {
      setOpenCardMenuDom(null);
    }
  });

  // Folder Modal events
  document.getElementById('folderNameInput')?.addEventListener('input', () => renderFolderPickers());
  document.getElementById('colorPickerGrid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-color]');
    if (!btn) return;
    state.selectedColor = btn.getAttribute('data-pick-color');
    renderFolderPickers();
  });
  document.getElementById('iconPickerGrid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-icon]');
    if (!btn) return;
    state.selectedIcon = btn.getAttribute('data-pick-icon');
    renderFolderPickers();
  });
  document.getElementById('closeFolderModalBtn')?.addEventListener('click', () => closeFolderModal());
  document.getElementById('cancelFolderBtn')?.addEventListener('click', () => closeFolderModal());
  document.getElementById('folderForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('folderNameInput')?.value.trim();
    const tags = parseTagInput(document.getElementById('folderTagsInput')?.value);
    if (!name) return;

    if (state.editingFolderId) {
      const folder = state.items.find((i) => i.id === state.editingFolderId);
      if (folder) {
        folder.name = name;
        folder.color = state.selectedColor;
        folder.icon = state.selectedIcon;
        if (tags.length > 0) folder.tags = tags;
        else delete folder.tags;
        folder.updatedAt = Date.now();
        markItemsDirty(folder.id);
      }
      showToast('Folder updated', 'success');
    } else {
      const newFolder = createFolderItem(state.items, {
        parentId: state.currentFolderId,
        name,
        color: state.selectedColor,
        icon: state.selectedIcon,
        tags,
      });
      state.items.push(newFolder);
      markItemsDirty(newFolder.id);
      if (newFolder.parentId) state.expandedFolders.add(newFolder.parentId);
      showToast(`Created folder "${name}"`, 'success');
    }

    closeFolderModal(true);
    renderAll();
    await pushToCloud();
  });

  // Dual-Mode Note Studio events
  let previewDebounce = null;
  document.getElementById('htmlCodeInput')?.addEventListener('input', () => {
    clearTimeout(previewDebounce);
    previewDebounce = setTimeout(() => updateNoteStudioPreview(), 140);
  });
  document.getElementById('fileTitleOverrideInput')?.addEventListener('input', () => {
    clearTimeout(previewDebounce);
    previewDebounce = setTimeout(() => updateNoteStudioPreview(), 160);
  });
  document.getElementById('fileModeMarkdownBtn')?.addEventListener('click', () => setFileEditorMode('markdown'));
  document.getElementById('fileModeHtmlBtn')?.addEventListener('click', () => setFileEditorMode('html'));
  document.getElementById('fileTabCodeBtn')?.addEventListener('click', () => setFileModalTab('write'));
  document.getElementById('fileTabSplitBtn')?.addEventListener('click', () => setFileModalTab('split'));
  document.getElementById('fileTabPreviewBtn')?.addEventListener('click', () => setFileModalTab('preview'));

  document.getElementById('mdFormatBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-md-insert]');
    if (btn) insertMarkdownSnippet(btn.getAttribute('data-md-insert'));
  });

  document.getElementById('noteTemplateSelect')?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (val) {
      applyNoteTemplate(val);
      e.target.value = '';
    }
  });

  document.getElementById('importHtmlFileBtn')?.addEventListener('click', () => {
    const picker = document.getElementById('importHtmlFileInput');
    if (picker) { picker.value = ''; picker.click(); }
  });
  document.getElementById('importHtmlFileInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const isHtml = /\.html?$/i.test(file.name) || file.type === 'text/html';
    const codeInput = document.getElementById('htmlCodeInput');
    const overrideInput = document.getElementById('fileTitleOverrideInput');
    setFileEditorMode(isHtml ? 'html' : 'markdown');
    if (codeInput) codeInput.value = text;
    const detected = isHtml ? extractHtmlTitle(text) : extractMarkdownTitle(text);
    if (overrideInput && !overrideInput.value.trim() && (detected === 'Untitled HTML Note' || detected === 'Untitled Note')) {
      overrideInput.value = file.name.replace(/\.(html?|md|markdown|txt)$/i, '');
    }
    updateNoteStudioPreview();
    showToast(`Loaded "${file.name}"`, 'info');
  });

  document.getElementById('closeFileModalBtn')?.addEventListener('click', () => closeFileModal());
  document.getElementById('cancelFileBtn')?.addEventListener('click', () => closeFileModal());
  document.getElementById('fileForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawCode = document.getElementById('htmlCodeInput')?.value || '';
    if (!rawCode.trim()) {
      showToast('Please write or import content before saving', 'warning');
      return;
    }

    const overrideName = document.getElementById('fileTitleOverrideInput')?.value.trim();
    const tags = parseTagInput(document.getElementById('fileTagsInput')?.value);
    const isMd = state.fileEditorMode === 'markdown';
    const finalName = overrideName || (isMd ? extractMarkdownTitle(rawCode) : extractHtmlTitle(rawCode));
    const compiledHtml = isMd ? compileMarkdownToDocument(rawCode, finalName) : rawCode;

    if (state.editingFileId) {
      const file = state.items.find((i) => i.id === state.editingFileId);
      if (file) {
        file.name = finalName;
        file.htmlContent = compiledHtml;
        if (isMd) {
          file.noteFormat = 'markdown';
          file.markdownContent = rawCode;
        } else {
          delete file.noteFormat;
          delete file.markdownContent;
        }
        if (tags.length > 0) file.tags = tags;
        else delete file.tags;
        file.updatedAt = Date.now();
        markItemsDirty(file.id);
      }
      if (state.viewingFileId === state.editingFileId) {
        const iframe = document.getElementById('viewerIframe');
        const titleEl = document.getElementById('viewerFileTitle');
        if (iframe) iframe.srcdoc = compiledHtml;
        if (titleEl) titleEl.textContent = finalName;
      }
      showToast('Document saved', 'success');
    } else {
      const newFile = createFileItem(state.items, {
        parentId: state.currentFolderId,
        name: finalName,
        htmlContent: compiledHtml,
        markdownContent: isMd ? rawCode : undefined,
        noteFormat: isMd ? 'markdown' : undefined,
        tags,
      });
      state.items.push(newFile);
      markItemsDirty(newFile.id);
      if (newFile.parentId) state.expandedFolders.add(newFile.parentId);
      showToast(`Saved "${finalName}"`, 'success');
    }

    closeFileModal(true);
    renderAll();
    await pushToCloud();
  });

  // Reference Link Modal
  document.getElementById('closeLinkModalBtn')?.addEventListener('click', () => closeLinkModal());
  document.getElementById('cancelLinkBtn')?.addEventListener('click', () => closeLinkModal());
  document.getElementById('linkForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawUrl = document.getElementById('linkUrlInput')?.value || '';
    const safeUrl = normalizeUserUrl(rawUrl);
    if (!safeUrl) {
      showToast('Please enter a valid http:// or https:// URL', 'error');
      return;
    }

    let finalTitle = (document.getElementById('linkTitleInput')?.value || '').trim();
    const tags = parseTagInput(document.getElementById('linkTagsInput')?.value);
    if (!finalTitle) {
      try {
        const u = new URL(safeUrl);
        const host = u.hostname.replace(/^www\./, '');
        const seg = u.pathname.split('/').filter(Boolean).pop();
        finalTitle = seg ? `${host} — ${decodeURIComponent(seg)}` : host;
      } catch {
        finalTitle = safeUrl;
      }
    }

    if (state.editingLinkId) {
      const existing = state.items.find((i) => i.id === state.editingLinkId && i.type === ITEM_TYPES.LINK);
      if (existing) {
        existing.name = finalTitle;
        existing.url = safeUrl;
        if (tags.length > 0) existing.tags = tags;
        else delete existing.tags;
        existing.updatedAt = Date.now();
        markItemsDirty(existing.id);
      }
      showToast('Link updated', 'success');
    } else {
      const newLink = createLinkItem(state.items, {
        parentId: state.currentFolderId,
        name: finalTitle,
        url: safeUrl,
        tags,
      });
      state.items.push(newLink);
      markItemsDirty(newLink.id);
      if (newLink.parentId) state.expandedFolders.add(newLink.parentId);
      showToast(`Saved link "${finalTitle}"`, 'success');
    }

    closeLinkModal(true);
    renderAll();
    await pushToCloud();
  });

  // Fullscreen Viewer Dock
  document.getElementById('viewerBackBtn')?.addEventListener('click', () => closeViewer());
  document.getElementById('viewerEditBtn')?.addEventListener('click', () => {
    if (state.viewingFileId) openFileModal(state.viewingFileId);
  });
  document.getElementById('viewerPrintBtn')?.addEventListener('click', () => printActiveNote());
  document.getElementById('viewerDownloadBtn')?.addEventListener('click', () => {
    downloadActiveHtmlNote();
    showToast('Downloaded HTML document', 'success');
  });

  // Playlist Modal
  document.getElementById('closePlaylistModalBtn')?.addEventListener('click', () => closePlaylistModal());
  document.getElementById('cancelPlaylistBtn')?.addEventListener('click', () => closePlaylistModal());
  document.getElementById('playlistForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('playlistNameInput')?.value.trim();
    const tags = parseTagInput(document.getElementById('playlistTagsInput')?.value);
    if (!name) return;

    let createdId = null;
    if (state.editingPlaylistId) {
      const existing = state.items.find((i) => i.id === state.editingPlaylistId && i.type === ITEM_TYPES.PLAYLIST);
      if (existing) {
        existing.name = name;
        if (tags.length > 0) existing.tags = tags;
        else delete existing.tags;
        existing.updatedAt = Date.now();
        markItemsDirty(existing.id);
      }
      showToast('Series updated', 'success');
    } else {
      const newPl = createPlaylistItem(state.items, {
        parentId: state.currentFolderId,
        name,
        tags,
      });
      createdId = newPl.id;
      state.items.push(newPl);
      markItemsDirty(newPl.id);
      if (newPl.parentId) state.expandedFolders.add(newPl.parentId);
      showToast(`Created series "${name}"`, 'success');
    }

    closePlaylistModal(true);
    renderAll();
    await pushToCloud();

    if (createdId) openPlaylistViewer(createdId);
    else if (state.viewingPlaylistId) renderPlaylistViewer();
  });

  // Episode Modal
  document.getElementById('closeEpisodeModalBtn')?.addEventListener('click', () => closeEpisodeModal());
  document.getElementById('cancelEpisodeBtn')?.addEventListener('click', () => closeEpisodeModal());
  document.getElementById('episodeForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const playlist = state.items.find((i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST);
    if (!playlist) return;

    const num = parseInt(document.getElementById('episodeNumberInput')?.value || '1', 10) || 1;
    const title = (document.getElementById('episodeTitleInput')?.value || '').trim() || `Episode ${num}`;
    const rawUrl = (document.getElementById('episodeUrlInput')?.value || '').trim();

    if (!Array.isArray(playlist.episodes)) playlist.episodes = [];
    const now = Date.now();

    if (state.editingEpisodeId) {
      const ep = playlist.episodes.find((x) => x.id === state.editingEpisodeId);
      if (!ep) return;
      if (ep.storage !== 'idb') {
        const safeUrl = normalizeUserUrl(rawUrl);
        if (!safeUrl) {
          showToast('Please enter a valid https:// or http:// video URL', 'error');
          return;
        }
        ep.url = safeUrl;
      }
      ep.number = num;
      ep.title = title;
      showToast('Episode updated', 'success');
    } else {
      const safeUrl = normalizeUserUrl(rawUrl);
      if (!safeUrl) {
        showToast('Please enter a valid https:// or http:// video URL', 'error');
        return;
      }
      const epId = generateSecureId('ep');
      playlist.episodes.push({ id: epId, number: num, title, url: safeUrl, storage: 'url' });
      if (!state.activeEpisodeId) state.activeEpisodeId = epId;
      showToast(`Added "${title}"`, 'success');
    }

    playlist.updatedAt = now;
    markItemsDirty(playlist.id);
    closeEpisodeModal(true);
    renderPlaylistViewer();
    renderAll();
    await pushToCloud();
  });

  // Video Learning Studio Controls
  document.getElementById('playlistBackBtn')?.addEventListener('click', () => closePlaylistViewer());
  document.getElementById('playlistAddUrlBtn')?.addEventListener('click', () => openEpisodeModal(null));
  document.getElementById('playlistSpeedSelect')?.addEventListener('change', (e) => applyPlaybackSpeed(e.target.value));
  document.getElementById('playlistPipBtn')?.addEventListener('click', () => togglePictureInPicture());
  document.getElementById('playlistMarkDoneBtn')?.addEventListener('click', async () => {
    const done = await toggleActiveEpisodeWatched();
    renderAll();
    showToast(done ? 'Marked episode as watched' : 'Marked episode as unwatched', 'info', 2000);
  });
  document.getElementById('playlistAddBookmarkBtn')?.addEventListener('click', () => {
    setPlaylistSidebarTab('bookmarks');
    document.getElementById('bookmarkNoteInput')?.focus();
  });

  document.getElementById('epTabListBtn')?.addEventListener('click', () => setPlaylistSidebarTab('episodes'));
  document.getElementById('epTabBookmarksBtn')?.addEventListener('click', () => setPlaylistSidebarTab('bookmarks'));

  document.getElementById('addBookmarkForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('bookmarkNoteInput');
    const note = input?.value.trim() || '';
    const ok = await addBookmarkAtCurrentTime(note);
    if (ok) {
      if (input) input.value = '';
      showToast('Saved timestamp bookmark', 'success', 2000);
    }
  });

  document.getElementById('playlistBookmarksList')?.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-delete-bookmark]');
    if (delBtn) {
      e.stopPropagation();
      await deleteBookmarkById(delBtn.getAttribute('data-delete-bookmark'));
      return;
    }
    const row = e.target.closest('[data-seek-bookmark]');
    if (row) {
      seekActiveVideoTo(Number(row.getAttribute('data-seek-bookmark')));
    }
  });

  document.getElementById('episodeSearchInput')?.addEventListener('input', (e) => {
    state.episodeSearchQuery = e.target.value;
    const playlist = state.items.find((i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST);
    if (!playlist) return;
    const sorted = getSortedEpisodes(playlist);
    const activeEp = sorted.find((ep) => ep.id === state.activeEpisodeId) || null;
    renderEpisodeSidebarList(sorted, activeEp);
  });

  document.getElementById('playlistPlayerContainer')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-trigger-video-upload]')) {
      const input = document.getElementById('episodeFileInput');
      if (input) { input.value = ''; input.click(); }
    } else if (e.target.closest('[data-trigger-add-ep-url]')) {
      openEpisodeModal(null);
    }
  });

  const playlistAddEpBtn = document.getElementById('playlistAddEpBtn');
  const episodeFileInput = document.getElementById('episodeFileInput');
  playlistAddEpBtn?.addEventListener('click', () => {
    if (episodeFileInput) { episodeFileInput.value = ''; episodeFileInput.click(); }
  });

  episodeFileInput?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const playlist = state.items.find((i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST);
    if (!playlist) return;
    if (!Array.isArray(playlist.episodes)) playlist.episodes = [];

    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

    const origHtml = playlistAddEpBtn.innerHTML;
    playlistAddEpBtn.disabled = true;

    let firstAddedId = null;
    let addedCount = 0;
    const useGdrive = Boolean(sanitizeGdriveUrl(state.gdriveUrl));

    try {
      if (useGdrive) {
        const { uploaded, errors } = await uploadVideosBatchToGoogleDrive(files, {
          gdriveUrl: state.gdriveUrl,
          gdriveSecret: state.gdriveSecret,
          existingCount: playlist.episodes.length,
          onProgress: (done, total) => {
            playlistAddEpBtn.textContent = `Uploading ${done}/${total}...`;
          },
        });
        for (const ep of uploaded) {
          playlist.episodes.push(ep);
          if (!firstAddedId) firstAddedId = ep.id;
          addedCount++;
        }
        if (errors.length > 0) showToast(`Some uploads failed: ${errors[0]}`, 'error', 5000);
      } else {
        for (let idx = 0; idx < files.length; idx++) {
          const file = files[idx];
          const epId = generateSecureId('ep');
          const cleanTitle = file.name.replace(/\.[^/.]+$/, '');
          const epNum = extractEpisodeNumber(cleanTitle, playlist.episodes.length + 1);
          await writeVideoBlob(epId, file);
          playlist.episodes.push({
            id: epId,
            number: epNum,
            title: cleanTitle,
            fileName: file.name,
            storage: 'idb',
          });
          if (!firstAddedId) firstAddedId = epId;
          addedCount++;
        }
      }
    } catch (err) {
      showToast(`Upload error: ${err?.message || 'Unknown error'}`, 'error', 5000);
    } finally {
      playlistAddEpBtn.disabled = false;
      playlistAddEpBtn.innerHTML = origHtml;
    }

    if (addedCount > 0) {
      if (!state.activeEpisodeId && firstAddedId) state.activeEpisodeId = firstAddedId;
      playlist.updatedAt = Date.now();
      markItemsDirty(playlist.id);
      await renderPlaylistViewer();
      renderAll();
      showToast(`Added ${addedCount} ${addedCount === 1 ? 'video' : 'videos'}`, 'success');
      await pushToCloud();
    }
  });

  document.getElementById('playlistPrevBtn')?.addEventListener('click', () => {
    const playlist = state.items.find((i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST);
    if (!playlist) return;
    const sorted = getSortedEpisodes(playlist);
    const idx = sorted.findIndex((e) => e.id === state.activeEpisodeId);
    if (idx > 0) {
      state.activeEpisodeId = sorted[idx - 1].id;
      renderPlaylistViewer();
    }
  });

  document.getElementById('playlistNextBtn')?.addEventListener('click', () => {
    const playlist = state.items.find((i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST);
    if (!playlist) return;
    const sorted = getSortedEpisodes(playlist);
    const idx = sorted.findIndex((e) => e.id === state.activeEpisodeId);
    if (idx >= 0 && idx < sorted.length - 1) {
      state.activeEpisodeId = sorted[idx + 1].id;
      renderPlaylistViewer();
    }
  });

  document.getElementById('playlistEpisodesList')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-episode]');
    if (editBtn) {
      e.stopPropagation();
      openEpisodeModal(editBtn.getAttribute('data-edit-episode'));
      return;
    }

    const delBtn = e.target.closest('[data-delete-episode]');
    if (delBtn) {
      e.stopPropagation();
      const epId = delBtn.getAttribute('data-delete-episode');
      const playlist = state.items.find((i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST);
      if (!playlist) return;
      const ep = (playlist.episodes || []).find((x) => x.id === epId);
      const ok = await confirmDialog({
        title: 'Delete Episode?',
        message: `Remove "${ep?.title || 'this episode'}" from "${playlist.name}"?`,
        confirmLabel: 'Delete Episode',
        danger: true,
      });
      if (!ok) return;

      await deleteVideoBlobs(epId);
      playlist.episodes = (playlist.episodes || []).filter((x) => x.id !== epId);
      if (state.activeEpisodeId === epId) state.activeEpisodeId = null;
      playlist.updatedAt = Date.now();
      markItemsDirty(playlist.id);
      renderPlaylistViewer();
      renderAll();
      showToast('Episode deleted', 'info');
      await pushToCloud();
      return;
    }

    const row = e.target.closest('[data-select-episode]');
    if (row) {
      const epId = row.getAttribute('data-select-episode');
      if (state.activeEpisodeId !== epId) {
        state.activeEpisodeId = epId;
        renderPlaylistViewer();
      }
    }
  });

  // 4-Tab Workspace Settings Center
  document.getElementById('cloudConfigBtn')?.addEventListener('click', () => {
    if (state.e2eeLocked || state.manualVaultLocked) openUnlockModal(false);
    else openCloudModal('sync');
  });
  document.getElementById('closeCloudModalBtn')?.addEventListener('click', () => closeCloudModal());
  document.getElementById('cancelCloudBtn')?.addEventListener('click', () => closeCloudModal());

  document.getElementById('settingsTabBar')?.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('[data-settings-tab]');
    if (tabBtn) setSettingsTab(tabBtn.getAttribute('data-settings-tab'));
  });

  document.getElementById('syncProviderGrid')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-pick-provider]');
    if (card) setSyncProviderDraft(card.getAttribute('data-pick-provider'));
  });

  document.getElementById('generateSyncKeyBtn')?.addEventListener('click', () => {
    const input = document.getElementById('syncKeyInput');
    if (input) {
      input.value = generatePrivateSyncKey();
      input.focus();
      input.select();
      renderSecurityPosture();
      showToast('Generated private 128-bit sync room key', 'info');
    }
  });

  document.getElementById('syncKeyInput')?.addEventListener('input', () => renderSecurityPosture());
  document.getElementById('e2eePassphraseInput')?.addEventListener('input', (e) => {
    updatePassphraseMeter(e.target.value);
  });

  document.getElementById('lockVaultNowBtn')?.addEventListener('click', () => lockVaultNow());

  document.getElementById('forcePushSyncBtn')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Push Local Snapshot to Cloud?',
      message: `Upload your current local workspace (${state.items.length} items) to the active sync provider now?`,
      confirmLabel: 'Push Now',
    });
    if (!ok) return;
    await forcePushLocalSnapshot();
    renderSyncHealthDiagnostics();
    showToast('Local snapshot pushed to cloud', 'success');
  });

  document.getElementById('runBlobGcBtn')?.addEventListener('click', async () => {
    const reclaimed = await cleanupOrphanedVideoBlobs(state.items);
    showToast(
      reclaimed > 0 ? `Reclaimed ${reclaimed} orphaned local video blob(s)` : 'Local video storage is clean',
      'info'
    );
  });

  document.getElementById('copyShareUrlBtn')?.addEventListener('click', async () => {
    const key = document.getElementById('syncKeyInput')?.value.trim() || state.syncKey;
    const shareUrl = `${location.origin}${location.pathname}#sync=${encodeURIComponent(key)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Copied private sync link (#sync=...)', 'success');
    } catch {
      showToast('Clipboard unavailable — copy room key manually', 'warning');
    }
  });

  document.getElementById('exportBackupBtn')?.addEventListener('click', () => {
    const payload = buildBackupExport(state.items, state.dismissedCatalogIds, state.purgedIds);
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerDownloadJson(payload, `folio-backup-${dateStamp}.json`);
    showToast(`Exported backup (${state.items.length} items)`, 'success');
  });

  document.getElementById('exportEncryptedBackupBtn')?.addEventListener('click', () => {
    openBackupCryptoModal({
      title: 'Encrypt Workspace Backup',
      subtitle: 'Choose a strong password to encrypt this backup with AES-256-GCM.',
      submitLabel: 'Encrypt & Download',
      onSubmit: async (password) => {
        const plain = buildBackupExport(state.items, state.dismissedCatalogIds, state.purgedIds);
        const envelope = await encryptPayload(plain, password, { roomId: 'folio-backup' });
        const dateStamp = new Date().toISOString().slice(0, 10);
        triggerDownloadJson(envelope, `folio-backup-${dateStamp}.enc.json`);
        closeBackupCryptoModal(true);
        showToast('Exported AES-256-GCM encrypted backup', 'success');
      },
    });
  });

  document.getElementById('closeBackupCryptoBtn')?.addEventListener('click', () => closeBackupCryptoModal());
  document.getElementById('cancelBackupCryptoBtn')?.addEventListener('click', () => closeBackupCryptoModal());
  document.getElementById('backupCryptoForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pass = document.getElementById('backupCryptoInput')?.value || '';
    const errEl = document.getElementById('backupCryptoError');
    const cb = getBackupCryptoCallback();
    if (!pass || !cb) return;
    try {
      await cb(pass);
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || 'Incorrect password or invalid encrypted file.';
        errEl.classList.remove('hidden');
      }
    }
  });

  document.getElementById('importBackupBtn')?.addEventListener('click', () => {
    const picker = document.getElementById('importBackupInput');
    if (picker) { picker.value = ''; picker.click(); }
  });

  const applyImportedBackup = async (rawObject) => {
    const { items, dismissedCatalogIds, purgedIds } = parseBackupImport(rawObject);
    const ok = await confirmDialog({
      title: `Restore ${items.length} Items from Backup?`,
      message: 'This merges the backup into your current workspace without deleting existing items.',
      confirmLabel: 'Import Backup',
    });
    if (!ok) return;

    const now = Date.now();
    const byId = new Map(state.items.map((i) => [i.id, i]));
    const importedIds = new Set();
    for (const item of items) {
      const restored = { ...item, updatedAt: Math.max(now, Number(item.updatedAt) || 0) };
      byId.set(restored.id, restored);
      importedIds.add(restored.id);
    }
    state.items = sanitizeItemsList(Array.from(byId.values()));
    const importedTokens = new Set([...importedIds, ...extractCatalogDismissalTokens(items)]);
    state.dismissedCatalogIds = Array.from(
      new Set([...(state.dismissedCatalogIds || []), ...dismissedCatalogIds])
    ).filter((id) => !importedTokens.has(id));
    const nextPurged = sanitizePurgedIds({ ...state.purgedIds, ...purgedIds });
    for (const id of importedIds) delete nextPurged[id];
    state.purgedIds = nextPurged;
    markItemsDirty([...importedIds]);
    closeCloudModal(true);
    renderAll();
    showToast(`Imported ${items.length} items from backup`, 'success');
    await pushToCloud();
  };

  document.getElementById('importBackupInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (isEncryptedPayload(parsed)) {
        openBackupCryptoModal({
          title: 'Decrypt Backup Archive',
          subtitle: 'This backup is encrypted with AES-256-GCM. Enter its password to restore.',
          submitLabel: 'Decrypt & Restore',
          onSubmit: async (password) => {
            const decrypted = await decryptPayload(parsed, password, { roomId: 'folio-backup' });
            closeBackupCryptoModal(true);
            await applyImportedBackup(decrypted);
          },
        });
      } else {
        await applyImportedBackup(parsed);
      }
    } catch (err) {
      showToast(err?.message || 'Failed to parse backup file', 'error', 4500);
    }
  });

  document.getElementById('cloudForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const provider = getSelectedProviderDraft();
    const newKey = (document.getElementById('syncKeyInput')?.value || '').trim();
    const ghToken = (document.getElementById('githubTokenInput')?.value || '').trim();
    const rawGhGist = (document.getElementById('githubGistIdInput')?.value || '').trim();
    const rawFb = (document.getElementById('firebaseUrlInput')?.value || '').trim();
    const fbAuth = (document.getElementById('firebaseAuthInput')?.value || '').trim();
    const rawCustomUrl = (document.getElementById('customSyncUrlInput')?.value || '').trim();
    const customToken = (document.getElementById('customSyncTokenInput')?.value || '').trim();
    const rawGdUrl = (document.getElementById('gdriveUrlInput')?.value || '').trim();
    const newGdSec = (document.getElementById('gdriveSecretInput')?.value || '').trim();
    const newPass = document.getElementById('e2eePassphraseInput')?.value || '';
    const newRem = Boolean(document.getElementById('e2eeRememberCheck')?.checked);
    const autoLockMinutes = Number(document.getElementById('autoLockSelect')?.value || 0);

    if (!newKey) {
      showToast('Workspace Room Key cannot be empty', 'error');
      return;
    }
    if (provider === SYNC_PROVIDERS.GITHUB && !ghToken) {
      showToast('GitHub Personal Access Token (gist scope) is required for GitHub Gist sync', 'error');
      return;
    }
    const safeGistId = sanitizeGistId(rawGhGist);
    if (rawGhGist && safeGistId === null) {
      showToast('GitHub Gist ID must be a valid hexadecimal ID', 'error');
      return;
    }
    const safeFb = sanitizeFirebaseUrl(rawFb);
    if (provider === SYNC_PROVIDERS.FIREBASE && !safeFb) {
      showToast('Firebase Realtime DB URL must start with https://', 'error');
      return;
    }
    const safeCustom = sanitizeCustomSyncUrl(rawCustomUrl);
    if (provider === SYNC_PROVIDERS.CUSTOM && !safeCustom) {
      showToast('Custom Sync Endpoint must use https://', 'error');
      return;
    }
    const safeGd = sanitizeGdriveUrl(rawGdUrl);
    if (rawGdUrl && safeGd === null) {
      showToast('Apps Script URL must be https://script.google.com/...', 'error');
      return;
    }

    closeCloudModal(true);
    const res = await updateSyncConfiguration({
      syncProvider: provider,
      syncKey: newKey,
      githubToken: ghToken,
      githubGistId: safeGistId || '',
      firebaseUrl: safeFb || '',
      firebaseAuthToken: fbAuth,
      customSyncUrl: safeCustom || '',
      customSyncToken: customToken,
      gdriveUrl: safeGd || '',
      gdriveSecret: newGdSec,
      e2eePassphrase: newPass,
      e2eeRemember: newRem,
      autoLockMinutes,
    });

    if (res.roomChanged) {
      showToast(`Connected to workspace "${newKey.slice(0, 22)}"`, 'success');
    } else if (res.encryptionChanged) {
      showToast(
        newPass ? 'End-to-End Encryption enabled (AES-256-GCM + AAD)' : 'Encryption disabled (Standard Sync)',
        'success'
      );
    } else {
      showToast('Workspace settings saved', 'success');
    }
  });

  // Vault Lock / E2EE Unlock Screen
  document.getElementById('openSettingsFromUnlockBtn')?.addEventListener('click', () => {
    state.manualVaultLocked = false;
    closeUnlockModal(true);
    openCloudModal('sync');
  });
  document.getElementById('unlockForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pass = document.getElementById('unlockPassphraseInput')?.value || '';
    const remember = Boolean(document.getElementById('unlockRememberCheck')?.checked);
    const errEl = document.getElementById('unlockErrorMsg');
    if (!pass) return;

    try {
      await unlockEncryptedWorkspace(pass, remember);
      closeUnlockModal(true);
      showToast('Vault unlocked with AES-256-GCM', 'success');
    } catch {
      if (errEl) {
        errEl.textContent = 'Incorrect passphrase. Please verify and try again.';
        errEl.classList.remove('hidden');
      }
    }
  });
}

registerServiceWorker();
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { initApp(); });
} else {
  initApp();
}
