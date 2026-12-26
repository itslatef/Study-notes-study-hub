/**
 * Left Sidebar Navigation, Cycle-Safe Recursive Folder Tree, and Cloud/Security Status Pill.
 */
import { APP_CONFIG } from '../config.js';
import { ITEM_TYPES, TRASH_VIEW_ID } from '../constants.js';
import { state } from '../state.js';
import { icon } from '../icons.js';
import { escapeAttr, escapeHtml, sanitizeColor, isSafeHttpUrl } from '../security.js';
import { compareByCustomOrder, countDirectChildren } from '../items.js';

export function renderSyncStatusFooter() {
  const dot = document.getElementById('syncDot');
  const text = document.getElementById('syncStatusText');
  const keyLbl = document.getElementById('syncKeyLabel');
  const shieldEl = document.getElementById('syncSecurityBadge');
  if (!dot || !text || !keyLbl) return;

  const isDefault = Boolean(APP_CONFIG.defaultSyncKey && state.syncKey === APP_CONFIG.defaultSyncKey);
  const displayKey = isDefault
    ? 'Cloud Workspace'
    : state.syncKey.replace(/^sn-study-hub-/i, '').slice(0, 26);

  keyLbl.textContent = displayKey;
  text.textContent = state.syncLabel || 'Cloud Synced';

  dot.className = 'status-dot';
  if (state.syncStatus === 'syncing') {
    dot.classList.add('status-dot--syncing');
  } else if (state.syncStatus === 'online') {
    dot.classList.add('status-dot--online');
  } else if (state.syncStatus === 'locked') {
    dot.classList.add('status-dot--locked');
  } else {
    dot.classList.add('status-dot--local');
  }

  if (shieldEl) {
    if (state.e2eeLocked) {
      shieldEl.className = 'security-pill security-pill--locked';
      shieldEl.innerHTML = `${icon('lock', 'icon icon--xs')}<span>Locked</span>`;
      shieldEl.title = 'Workspace is end-to-end encrypted. Click to unlock.';
    } else if (state.e2eePassphrase) {
      shieldEl.className = 'security-pill security-pill--e2ee';
      shieldEl.innerHTML = `${icon('shield-check', 'icon icon--xs')}<span>E2EE</span>`;
      shieldEl.title = 'AES-256-GCM End-to-End Encryption Active';
    } else {
      shieldEl.className = 'security-pill security-pill--standard';
      shieldEl.innerHTML = `${icon('cloud', 'icon icon--xs')}<span>Sync</span>`;
      shieldEl.title = 'Standard Cloud Sync (Enable E2EE in Settings)';
    }
  }
}

export function renderSidebarTree() {
  const treeEl = document.getElementById('folderTree');
  const rootNav = document.getElementById('navAllRoot');
  const trashNav = document.getElementById('navTrash');
  const totalBadge = document.getElementById('totalItemsBadge');
  const trashBadge = document.getElementById('trashItemsBadge');

  if (!treeEl) return;

  const activeItems = state.items.filter((i) => !i.deletedAt);
  const trashedItems = state.items.filter((i) => Boolean(i.deletedAt));

  if (totalBadge) totalBadge.textContent = String(activeItems.length);
  if (trashBadge) trashBadge.textContent = String(trashedItems.length);

  if (rootNav) {
    rootNav.classList.toggle('active', state.currentFolderId === null && !state.viewingFileId && !state.viewingPlaylistId);
  }
  if (trashNav) {
    trashNav.classList.toggle('active', state.currentFolderId === TRASH_VIEW_ID && !state.viewingFileId && !state.viewingPlaylistId);
  }

  const folders = activeItems
    .filter((i) => i.type === ITEM_TYPES.FOLDER)
    .sort(compareByCustomOrder);

  const leaves = activeItems
    .filter((i) => i.type === ITEM_TYPES.FILE || i.type === ITEM_TYPES.LINK || i.type === ITEM_TYPES.PLAYLIST)
    .sort(compareByCustomOrder);

  // Pre-index children by parentId for O(n) tree construction instead of O(n^2) filtering
  const foldersByParent = new Map();
  for (const f of folders) {
    const key = f.parentId || null;
    if (!foldersByParent.has(key)) foldersByParent.set(key, []);
    foldersByParent.get(key).push(f);
  }

  const leavesByParent = new Map();
  for (const l of leaves) {
    const key = l.parentId || null;
    if (!leavesByParent.has(key)) leavesByParent.set(key, []);
    leavesByParent.get(key).push(l);
  }

  const visited = new Set();

  function buildSubtree(parentId, depth = 0) {
    if (depth > 25) return '';
    const childFolders = foldersByParent.get(parentId) || [];
    const childLeaves = leavesByParent.get(parentId) || [];
    if (childFolders.length === 0 && childLeaves.length === 0) return '';

    const padLeft = 10 + depth * 14;

    const foldersHtml = childFolders
      .map((folder) => {
        if (visited.has(folder.id)) return '';
        visited.add(folder.id);

        const safeId = escapeAttr(folder.id);
        const safeColor = sanitizeColor(folder.color, '#ff6b4a');
        const hasChildren =
          (foldersByParent.get(folder.id)?.length || 0) > 0 ||
          (leavesByParent.get(folder.id)?.length || 0) > 0;
        const isExpanded = state.expandedFolders.has(folder.id);
        const isActive = state.currentFolderId === folder.id && !state.viewingFileId && !state.viewingPlaylistId;
        const count = countDirectChildren(state.items, folder.id);

        return `
          <div class="tree-branch">
            <div class="tree-row ${isActive ? 'active' : ''}" style="padding-left: ${padLeft}px" data-folder-id="${safeId}" role="treeitem" aria-expanded="${hasChildren ? isExpanded : 'false'}">
              <button
                type="button"
                class="tree-toggle ${hasChildren ? '' : 'tree-toggle--hidden'}"
                data-toggle-id="${safeId}"
                aria-label="${isExpanded ? 'Collapse folder' : 'Expand folder'}"
              >
                ${icon(isExpanded ? 'chevron-down' : 'chevron-right', 'icon icon--xs')}
              </button>
              <span class="tree-swatch" style="background-color: ${safeColor}"></span>
              <span class="tree-label">${escapeHtml(folder.name)}</span>
              <span class="tree-count">${count}</span>
            </div>
            ${hasChildren && isExpanded ? `<div class="tree-children" role="group">${buildSubtree(folder.id, depth + 1)}</div>` : ''}
          </div>
        `;
      })
      .join('');

    const leavesHtml = childLeaves
      .map((item) => {
        const safeId = escapeAttr(item.id);
        if (item.type === ITEM_TYPES.PLAYLIST) {
          const isViewing = state.viewingPlaylistId === item.id;
          return `
            <div class="tree-row tree-row--leaf ${isViewing ? 'active' : ''}" style="padding-left: ${padLeft + 22}px" data-tree-playlist="${safeId}" role="treeitem">
              <span class="tree-leaf-icon tree-leaf-icon--purple">${icon('play-circle', 'icon icon--xs')}</span>
              <span class="tree-label">${escapeHtml(item.name)}</span>
            </div>
          `;
        }
        if (item.type === ITEM_TYPES.LINK) {
          if (!isSafeHttpUrl(item.url)) return '';
          return `
            <div class="tree-row tree-row--leaf" style="padding-left: ${padLeft + 22}px" data-tree-link-url="${escapeAttr(item.url)}" role="treeitem">
              <span class="tree-leaf-icon tree-leaf-icon--emerald">${icon('external-link', 'icon icon--xs')}</span>
              <span class="tree-label">${escapeHtml(item.name)}</span>
            </div>
          `;
        }
        const isViewing = state.viewingFileId === item.id;
        return `
          <div class="tree-row tree-row--leaf ${isViewing ? 'active' : ''}" style="padding-left: ${padLeft + 22}px" data-tree-file-id="${safeId}" role="treeitem">
            <span class="tree-leaf-icon tree-leaf-icon--sky">${icon('file-code', 'icon icon--xs')}</span>
            <span class="tree-label">${escapeHtml(item.name)}</span>
          </div>
        `;
      })
      .join('');

    return foldersHtml + leavesHtml;
  }

  treeEl.innerHTML = buildSubtree(null, 0) || '<div class="tree-empty">No folders yet</div>';
}

export function toggleMobileSidebar(show) {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  if (!sidebar || !backdrop) return;
  sidebar.classList.toggle('is-open', Boolean(show));
  backdrop.classList.toggle('hidden', !show);
}
