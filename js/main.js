/**
 * Application Bootstrap & Delegated Event Coordinator.
 * Wires storage, sync, security, viewers, drag-and-drop, keyboard shortcuts, and PWA SW.
 */
import { APP_CONFIG } from './config.js';
import { ITEM_TYPES, TRASH_VIEW_ID } from './constants.js';
import { hydrateStaticIcons, icon } from './icons.js';
import {
  generatePrivateSyncKey,
  generateSecureId,
  isSafeHttpUrl,
  normalizeUserUrl,
  sanitizeFirebaseUrl,
  sanitizeGdriveUrl,
  sanitizeItemsList,
} from './security.js';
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
  registerSyncHooks,
  pushToCloud,
  pullFromCloud,
  subscribeRealtimeCloud,
  startAutoSyncListeners,
  updateSyncConfiguration,
  unlockEncryptedWorkspace,
} from './sync.js';
import { uploadVideosBatchToGoogleDrive } from './uploader.js';
import { showToast, confirmDialog } from './ui/toast.js';
import { renderSidebarTree, renderSyncStatusFooter, toggleMobileSidebar } from './ui/sidebar.js';
import { renderBreadcrumbs, renderBulkBar, renderWorkspaceToolbar } from './ui/breadcrumbs.js';
import { renderGrid, setOpenCardMenuDom, updateCardSelectionDom } from './ui/grid.js';
import { openViewer, closeViewerDom, closeViewer, downloadActiveHtmlNote } from './ui/viewer.js';
import {
  openPlaylistViewer,
  closePlaylistViewerDom,
  closePlaylistViewer,
  renderPlaylistViewer,
  renderEpisodeSidebarList,
  applyPlaybackSpeed,
} from './ui/playlist.js';
import {
  renderFolderPickers,
  openFolderModal,
  closeFolderModal,
  openFileModal,
  closeFileModal,
  setFileModalTab,
  openLinkModal,
  closeLinkModal,
  openMoveModal,
  closeMoveModal,
  openCloudModal,
  closeCloudModal,
  updatePassphraseMeter,
  openUnlockModal,
  closeUnlockModal,
  openPlaylistModal,
  closePlaylistModal,
  openEpisodeModal,
  closeEpisodeModal,
  closeAllModalsDom,
  closeActiveModal,
} from './ui/modals.js';

function expandAncestors(folderId) {
  const trail = getBreadcrumbTrail(state.items, folderId);
  for (const f of trail) {
    state.expandedFolders.add(f.id);
  }
}

function purgeExpiredTrashWithCleanup() {
  const res = computePurgedTrash(state.items, Date.now());
  if (!res.changed) return false;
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
}

function navigateToFolder(folderId) {
  if (state.currentFolderId === folderId) return;
  state.currentFolderId = folderId;
  state.openMenuFileId = null;
  state.selectedIds.clear();
  if (folderId === TRASH_VIEW_ID) {
    state.selectMode = false;
    state.typeFilter = 'all';
  }
  if (folderId && folderId !== TRASH_VIEW_ID) {
    expandAncestors(folderId);
  }
  pushHistoryState();
  renderAll();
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

function recordCatalogDismissals(itemsToPurge) {
  const catalogIds = itemsToPurge
    .map((i) => i.id)
    .filter((id) => typeof id === 'string' && (id.startsWith('fld-cat-') || id.startsWith('vid-cat-')));
  if (catalogIds.length > 0) {
    state.dismissedCatalogIds = Array.from(new Set([...(state.dismissedCatalogIds || []), ...catalogIds]));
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
    }
  });

  // Un-dismiss if restored
  state.dismissedCatalogIds = (state.dismissedCatalogIds || []).filter((id) => !idsToRestore.has(id));

  renderAll();
  showToast(`Restored "${target.name}"`, 'success');
  await pushToCloud();
}

async function purgeItemForever(itemId) {
  const target = state.items.find((i) => i.id === itemId);
  if (!target) return;

  const meta = getItemTypeMeta(target.type);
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

  const blobIds = extractVideoBlobIds(removedItems);
  state.items = state.items.filter((i) => !idsToRemove.has(i.id));

  if (blobIds.length > 0) {
    await deleteVideoBlobs(blobIds);
  }

  renderAll();
  showToast(`Permanently deleted "${target.name}"`, 'info');
  await pushToCloud();
}

async function importDroppedHtmlFiles(fileList) {
  const htmlFiles = Array.from(fileList || []).filter(
    (f) => /\.html?$/i.test(f.name) || f.type === 'text/html'
  );
  if (htmlFiles.length === 0) return;

  const targetParent = state.currentFolderId === TRASH_VIEW_ID ? null : state.currentFolderId;
  let added = 0;

  for (const file of htmlFiles) {
    try {
      const content = await file.text();
      if (!content.trim()) continue;
      const detected = extractHtmlTitle(content);
      const fallbackName = file.name.replace(/\.html?$/i, '').trim();
      const name = detected !== 'Untitled HTML Note' ? detected : (fallbackName || detected);
      const newFile = createFileItem(state.items, {
        parentId: targetParent,
        name,
        htmlContent: content,
      });
      state.items.push(newFile);
      added++;
    } catch {
      // Skip unreadable file
    }
  }

  if (added > 0) {
    if (targetParent) state.expandedFolders.add(targetParent);
    renderAll();
    showToast(`Imported ${added} HTML ${added === 1 ? 'note' : 'notes'}`, 'success');
    await pushToCloud();
  }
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
    ['unlockModal', () => closeUnlockModal()],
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
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;

    // Ctrl+K / Cmd+K or `/` focuses workspace search
    if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (!isTyping && e.key === '/' && !state.activeModal && !state.viewingFileId && !state.viewingPlaylistId)) {
      e.preventDefault();
      const input = document.getElementById('searchInput');
      input?.focus();
      input?.select();
      return;
    }

    // Video Series keyboard navigation (Alt+Left / Alt+Right)
    if (state.viewingPlaylistId && !state.activeModal && e.altKey) {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        document.getElementById('playlistPrevBtn')?.click();
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        document.getElementById('playlistNextBtn')?.click();
        return;
      }
    }

    if (e.key === 'Escape') {
      // Confirm dialog handles its own Escape in capture phase
      if (state.activeModal) {
        e.preventDefault();
        closeActiveModal();
      } else if (state.openMenuFileId) {
        e.preventDefault();
        setOpenCardMenuDom(null);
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
  hydrateStaticIcons(document);
  purgeLegacyAiStorage();
  safeLocalSet('sn_sync_key', state.syncKey);

  // Clean up any stale pre-v27 caches safely
  if ('caches' in window) {
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== APP_CONFIG.cacheName).map((k) => caches.delete(k))))
      .catch(() => {});
  }

  registerSyncHooks({
    onRenderAll: renderAll,
    onRenderPlaylist: () => renderPlaylistViewer(),
    onSyncStatusChange: () => renderSyncStatusFooter(),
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

  // Load persisted local workspace snapshot (Rule 5: fresh device starts cleanly empty)
  const localData = await readLocalState(state.syncKey);
  if (localData && Array.isArray(localData.items) && localData.items.length > 0) {
    state.items = sanitizeItemsList(localData.items);
    state.dismissedCatalogIds = Array.isArray(localData.dismissedCatalogIds)
      ? localData.dismissedCatalogIds
      : [];
    state.updatedAt = Number(localData.updatedAt) || Date.now();
    state.lastCloudKey = localData.lastCloudKey || null;
    state.lastRev = localData.lastRev || null;
    state.hasPendingPush = Boolean(localData.hasPendingPush);
  } else {
    state.items = [];
    state.dismissedCatalogIds = [];
    state.updatedAt = 0;
    state.lastCloudKey = null;
    state.lastRev = null;
    state.hasPendingPush = false;
  }

  state.items
    .filter((i) => i.type === ITEM_TYPES.FOLDER && i.parentId === null && !i.deletedAt)
    .forEach((f) => state.expandedFolders.add(f.id));

  // Restore last navigation position within current browser session (Rule 13)
  const savedNav = loadNavPosition();
  if (savedNav && savedNav.folderId) {
    if (savedNav.folderId === TRASH_VIEW_ID) {
      state.currentFolderId = TRASH_VIEW_ID;
    } else if (state.items.some((i) => i.id === savedNav.folderId && i.type === ITEM_TYPES.FOLDER && !i.deletedAt)) {
      state.currentFolderId = savedNav.folderId;
      expandAncestors(savedNav.folderId);
    }
  }

  replaceHistoryState();

  // Browser Back / Forward coordinator
  window.addEventListener('popstate', (e) => {
    const target = e.state || { folderId: null, fileId: null, playlistId: null, modal: null };

    if (state.activeModal && target.modal !== state.activeModal) {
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
      if (nextFolderId && nextFolderId !== TRASH_VIEW_ID) expandAncestors(nextFolderId);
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

  // Bind all interactive controls BEFORE awaiting network sync so UI is instant even offline!
  bindEventListeners();
  bindModalBackdrops();
  bindGlobalKeyboardShortcuts();

  await pullFromCloud();
  subscribeRealtimeCloud();
  startAutoSyncListeners();

  // Reclaim any orphaned IndexedDB video blobs in background after initial sync
  if (state.items.length > 0 && !state.e2eeLocked) {
    setTimeout(() => cleanupOrphanedVideoBlobs(state.items).catch(() => {}), 4000);
  }
}

function bindEventListeners() {
  // Sidebar root & trash
  document.getElementById('navAllRoot')?.addEventListener('click', () => {
    navigateToFolder(null);
    toggleMobileSidebar(false);
  });

  document.getElementById('navTrash')?.addEventListener('click', () => {
    navigateToFolder(TRASH_VIEW_ID);
    toggleMobileSidebar(false);
  });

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

  // View Mode (Grid / List) & Type Filter Chips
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

  document.getElementById('filterChipBar')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-type-filter]');
    if (!chip) return;
    const nextFilter = chip.getAttribute('data-type-filter') || 'all';
    if (state.typeFilter === nextFilter) return;
    state.typeFilter = nextFilter;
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
    searchDebounceTimer = setTimeout(() => {
      renderGrid();
    }, 120);
  });

  document.getElementById('clearSearchBtn')?.addEventListener('click', () => {
    state.searchQuery = '';
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    renderWorkspaceToolbar();
    renderGrid();
  });

  // Multi-Select Mode (targeted DOM update avoids reloading preview iframes!)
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
      message: 'Items stay in Trash for 7 days before being permanently removed.',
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
      const meta = getItemTypeMeta(targetItem.type);
      const ok = await confirmDialog({
        title: `Move ${meta.shortLabel} to Trash?`,
        message: `"${targetItem.name}" will be moved to Trash and kept for 7 days.`,
        confirmLabel: 'Move to Trash',
        danger: true,
      });
      if (ok) await moveItemsToTrash([targetId]);
      return;
    }

    // Ignore clicks on open menu container background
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
    if (!card || state.searchQuery.trim() || state.typeFilter !== 'all' || state.currentFolderId === TRASH_VIEW_ID) {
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

  // External Desktop Drag-and-Drop for .html Files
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
      await importDroppedHtmlFiles(e.dataTransfer.files);
    }
  });

  // Manual Sync + Mobile Sidebar + FAB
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
  document.getElementById('fabNewFolderBtn')?.addEventListener('click', () => {
    toggleFabMenu(false);
    openFolderModal(null);
  });
  document.getElementById('fabNewFileBtn')?.addEventListener('click', () => {
    toggleFabMenu(false);
    openFileModal(null);
  });
  document.getElementById('fabNewLinkBtn')?.addEventListener('click', () => {
    toggleFabMenu(false);
    openLinkModal(null);
  });
  document.getElementById('fabNewPlaylistBtn')?.addEventListener('click', () => {
    toggleFabMenu(false);
    openPlaylistModal(null);
  });

  // Click-outside dismissal (targeted DOM update — zero flicker!)
  document.addEventListener('click', (e) => {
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
    if (!name) return;

    if (state.editingFolderId) {
      const folder = state.items.find((i) => i.id === state.editingFolderId);
      if (folder) {
        folder.name = name;
        folder.color = state.selectedColor;
        folder.icon = state.selectedIcon;
        folder.updatedAt = Date.now();
      }
      showToast('Folder updated', 'success');
    } else {
      const newFolder = createFolderItem(state.items, {
        parentId: state.currentFolderId,
        name,
        color: state.selectedColor,
        icon: state.selectedIcon,
      });
      state.items.push(newFolder);
      if (newFolder.parentId) state.expandedFolders.add(newFolder.parentId);
      showToast(`Created folder "${name}"`, 'success');
    }

    closeFolderModal(true);
    renderAll();
    await pushToCloud();
  });

  // HTML File Modal events (with .html import + live preview tab)
  document.getElementById('htmlCodeInput')?.addEventListener('input', (e) => {
    const badge = document.getElementById('detectedTitleBadge');
    if (badge) badge.textContent = extractHtmlTitle(e.target.value);
  });
  document.getElementById('fileTabCodeBtn')?.addEventListener('click', () => setFileModalTab('code'));
  document.getElementById('fileTabPreviewBtn')?.addEventListener('click', () => setFileModalTab('preview'));
  document.getElementById('importHtmlFileBtn')?.addEventListener('click', () => {
    const picker = document.getElementById('importHtmlFileInput');
    if (picker) {
      picker.value = '';
      picker.click();
    }
  });
  document.getElementById('importHtmlFileInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const codeInput = document.getElementById('htmlCodeInput');
    const overrideInput = document.getElementById('fileTitleOverrideInput');
    const badge = document.getElementById('detectedTitleBadge');
    if (codeInput) codeInput.value = text;
    const detected = extractHtmlTitle(text);
    if (badge) badge.textContent = detected;
    if (overrideInput && !overrideInput.value.trim() && detected === 'Untitled HTML Note') {
      overrideInput.value = file.name.replace(/\.html?$/i, '');
    }
    showToast(`Loaded "${file.name}"`, 'info');
  });
  document.getElementById('closeFileModalBtn')?.addEventListener('click', () => closeFileModal());
  document.getElementById('cancelFileBtn')?.addEventListener('click', () => closeFileModal());
  document.getElementById('fileForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const htmlContent = document.getElementById('htmlCodeInput')?.value || '';
    if (!htmlContent.trim()) {
      showToast('Please paste or import HTML code first', 'warning');
      return;
    }

    const overrideName = document.getElementById('fileTitleOverrideInput')?.value.trim();
    const finalName = overrideName || extractHtmlTitle(htmlContent);

    if (state.editingFileId) {
      const file = state.items.find((i) => i.id === state.editingFileId);
      if (file) {
        file.name = finalName;
        file.htmlContent = htmlContent;
        file.updatedAt = Date.now();
      }
      if (state.viewingFileId === state.editingFileId) {
        const iframe = document.getElementById('viewerIframe');
        const titleEl = document.getElementById('viewerFileTitle');
        if (iframe) iframe.srcdoc = htmlContent;
        if (titleEl) titleEl.textContent = finalName;
      }
      showToast('HTML note saved', 'success');
    } else {
      const newFile = createFileItem(state.items, {
        parentId: state.currentFolderId,
        name: finalName,
        htmlContent,
      });
      state.items.push(newFile);
      if (newFile.parentId) state.expandedFolders.add(newFile.parentId);
      showToast(`Saved "${finalName}"`, 'success');
    }

    closeFileModal(true);
    renderAll();
    await pushToCloud();
  });

  // Dedicated Link Modal (replaces window.prompt)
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
        existing.updatedAt = Date.now();
      }
      showToast('Link updated', 'success');
    } else {
      const newLink = createLinkItem(state.items, {
        parentId: state.currentFolderId,
        name: finalTitle,
        url: safeUrl,
      });
      state.items.push(newLink);
      if (newLink.parentId) state.expandedFolders.add(newLink.parentId);
      showToast(`Added link "${finalTitle}"`, 'success');
    }

    closeLinkModal(true);
    renderAll();
    await pushToCloud();
  });

  // Fullscreen HTML Lesson Viewer toolbar
  document.getElementById('viewerBackBtn')?.addEventListener('click', () => closeViewer());
  document.getElementById('viewerEditBtn')?.addEventListener('click', () => {
    if (state.viewingFileId) openFileModal(state.viewingFileId);
  });
  document.getElementById('viewerDownloadBtn')?.addEventListener('click', () => {
    downloadActiveHtmlNote();
    showToast('Downloaded HTML note', 'success');
  });

  // Playlist Modal (fixed close/cancel bug + createdAt + clean history!)
  document.getElementById('closePlaylistModalBtn')?.addEventListener('click', () => closePlaylistModal());
  document.getElementById('cancelPlaylistBtn')?.addEventListener('click', () => closePlaylistModal());
  document.getElementById('playlistForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('playlistNameInput')?.value.trim();
    if (!name) return;

    let createdId = null;
    if (state.editingPlaylistId) {
      const existing = state.items.find((i) => i.id === state.editingPlaylistId && i.type === ITEM_TYPES.PLAYLIST);
      if (existing) {
        existing.name = name;
        existing.updatedAt = Date.now();
      }
      showToast('Series renamed', 'success');
    } else {
      const newPl = createPlaylistItem(state.items, {
        parentId: state.currentFolderId,
        name,
      });
      createdId = newPl.id;
      state.items.push(newPl);
      if (newPl.parentId) state.expandedFolders.add(newPl.parentId);
      showToast(`Created series "${name}"`, 'success');
    }

    closePlaylistModal(true);
    renderAll();
    await pushToCloud();

    if (createdId) {
      openPlaylistViewer(createdId);
    } else if (state.viewingPlaylistId) {
      renderPlaylistViewer();
    }
  });

  // Episode Modal (Add Video URL or Edit Episode)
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
    closeEpisodeModal(true);
    renderPlaylistViewer();
    renderAll();
    await pushToCloud();
  });

  // Playlist Viewer Controls
  document.getElementById('playlistBackBtn')?.addEventListener('click', () => closePlaylistViewer());
  document.getElementById('playlistAddUrlBtn')?.addEventListener('click', () => openEpisodeModal(null));
  document.getElementById('playlistSpeedSelect')?.addEventListener('change', (e) => {
    applyPlaybackSpeed(e.target.value);
  });

  document.getElementById('episodeSearchInput')?.addEventListener('input', (e) => {
    state.episodeSearchQuery = e.target.value;
    const playlist = state.items.find((i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST);
    if (!playlist) return;
    const sorted = getSortedEpisodes(playlist);
    const activeEp = sorted.find((ep) => ep.id === state.activeEpisodeId) || null;
    renderEpisodeSidebarList(sorted, activeEp);
  });

  // Delegated buttons inside empty player area (no inline onclick!)
  document.getElementById('playlistPlayerContainer')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-trigger-video-upload]')) {
      const input = document.getElementById('episodeFileInput');
      if (input) {
        input.value = '';
        input.click();
      }
    } else if (e.target.closest('[data-trigger-add-ep-url]')) {
      openEpisodeModal(null);
    }
  });

  const playlistAddEpBtn = document.getElementById('playlistAddEpBtn');
  const episodeFileInput = document.getElementById('episodeFileInput');
  playlistAddEpBtn?.addEventListener('click', () => {
    if (episodeFileInput) {
      episodeFileInput.value = '';
      episodeFileInput.click();
    }
  });

  episodeFileInput?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const playlist = state.items.find((i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST);
    if (!playlist) return;
    if (!Array.isArray(playlist.episodes)) playlist.episodes = [];

    // Rule 8: Natural ascending filename sort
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
        if (errors.length > 0) {
          showToast(`Some uploads failed: ${errors[0]}`, 'error', 5000);
        }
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

  // Cloud Sync, Security (E2EE) & Backup Modal
  document.getElementById('cloudConfigBtn')?.addEventListener('click', () => {
    if (state.e2eeLocked) {
      openUnlockModal(false);
    } else {
      openCloudModal();
    }
  });
  document.getElementById('closeCloudModalBtn')?.addEventListener('click', () => closeCloudModal());
  document.getElementById('cancelCloudBtn')?.addEventListener('click', () => closeCloudModal());

  document.getElementById('generateSyncKeyBtn')?.addEventListener('click', () => {
    const input = document.getElementById('syncKeyInput');
    if (input) {
      input.value = generatePrivateSyncKey();
      input.focus();
      input.select();
      showToast('Generated private 128-bit sync key', 'info');
    }
  });

  document.getElementById('e2eePassphraseInput')?.addEventListener('input', (e) => {
    updatePassphraseMeter(e.target.value);
  });

  document.getElementById('copyShareUrlBtn')?.addEventListener('click', async () => {
    const key = document.getElementById('syncKeyInput')?.value.trim() || state.syncKey;
    // Use fragment `#sync=` so key is NEVER sent to servers or Referer headers
    const shareUrl = `${location.origin}${location.pathname}#sync=${encodeURIComponent(key)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Copied private sync link (#sync=...)', 'success');
    } catch {
      showToast('Could not access clipboard — copy key manually', 'warning');
    }
  });

  document.getElementById('exportBackupBtn')?.addEventListener('click', () => {
    const payload = buildBackupExport(state.items, state.dismissedCatalogIds);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `study-notes-backup-${dateStamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported backup (${state.items.length} items)`, 'success');
  });

  document.getElementById('importBackupBtn')?.addEventListener('click', () => {
    const picker = document.getElementById('importBackupInput');
    if (picker) {
      picker.value = '';
      picker.click();
    }
  });

  document.getElementById('importBackupInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { items, dismissedCatalogIds } = parseBackupImport(text);
      const ok = await confirmDialog({
        title: `Restore ${items.length} Items from Backup?`,
        message: 'This merges the backup into your current workspace without losing existing items.',
        confirmLabel: 'Import Backup',
      });
      if (!ok) return;

      const byId = new Map(state.items.map((i) => [i.id, i]));
      for (const item of items) {
        byId.set(item.id, item);
      }
      state.items = sanitizeItemsList(Array.from(byId.values()));
      state.dismissedCatalogIds = Array.from(new Set([...(state.dismissedCatalogIds || []), ...dismissedCatalogIds]));
      closeCloudModal(true);
      renderAll();
      showToast(`Imported ${items.length} items from backup`, 'success');
      await pushToCloud();
    } catch (err) {
      showToast(err?.message || 'Failed to import backup file', 'error', 4500);
    }
  });

  document.getElementById('cloudForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newKey = (document.getElementById('syncKeyInput')?.value || '').trim();
    const rawFb = (document.getElementById('firebaseUrlInput')?.value || '').trim();
    const rawGdUrl = (document.getElementById('gdriveUrlInput')?.value || '').trim();
    const newGdSec = (document.getElementById('gdriveSecretInput')?.value || '').trim();
    const newPass = document.getElementById('e2eePassphraseInput')?.value || '';
    const newRem = Boolean(document.getElementById('e2eeRememberCheck')?.checked);

    if (!newKey) {
      showToast('Cloud Sync Room Key cannot be empty', 'error');
      return;
    }

    const safeFb = sanitizeFirebaseUrl(rawFb);
    if (rawFb && safeFb === null) {
      showToast('Firebase URL must start with https://', 'error');
      return;
    }

    const safeGd = sanitizeGdriveUrl(rawGdUrl);
    if (rawGdUrl && safeGd === null) {
      showToast('Apps Script URL must be https://script.google.com/...', 'error');
      return;
    }

    closeCloudModal(true);
    const res = await updateSyncConfiguration({
      syncKey: newKey,
      firebaseUrl: safeFb || '',
      gdriveUrl: safeGd || '',
      gdriveSecret: newGdSec,
      e2eePassphrase: newPass,
      e2eeRemember: newRem,
    });

    if (res.roomChanged) {
      showToast(`Switched to workspace "${newKey.slice(0, 24)}"`, 'success');
    } else if (res.encryptionChanged) {
      showToast(newPass ? 'End-to-End Encryption enabled (AES-256-GCM)' : 'Encryption disabled (Standard Sync)', 'success');
    } else {
      showToast('Cloud sync settings saved', 'success');
    }
  });

  // E2EE Unlock Modal
  document.getElementById('closeUnlockModalBtn')?.addEventListener('click', () => closeUnlockModal());
  document.getElementById('openSettingsFromUnlockBtn')?.addEventListener('click', () => {
    closeUnlockModal(true);
    openCloudModal();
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
      showToast('Workspace unlocked with AES-256-GCM', 'success');
    } catch {
      if (errEl) {
        errEl.textContent = 'Incorrect passphrase. Please try again.';
        errEl.classList.remove('hidden');
      }
    }
  });

  // Hydrate any dynamic icons injected during init
  const addEpBtn = document.getElementById('playlistAddEpBtn');
  if (addEpBtn && !addEpBtn.querySelector('svg')) {
    addEpBtn.innerHTML = `${icon('upload', 'icon icon--xs')}<span>Upload Videos</span>`;
  }
}

registerServiceWorker();
document.addEventListener('DOMContentLoaded', initApp);
