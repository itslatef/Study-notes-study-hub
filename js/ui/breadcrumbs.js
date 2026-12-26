/**
 * Breadcrumb Trail, Bulk Multi-Select Bar, Type Filter Chips, and View Mode Toggle.
 */
import { TRASH_VIEW_ID } from '../constants.js';
import { state } from '../state.js';
import { icon } from '../icons.js';
import { escapeAttr, escapeHtml, sanitizeColor } from '../security.js';
import { getBreadcrumbTrail } from '../items.js';

export function renderBreadcrumbs() {
  const bar = document.getElementById('breadcrumbBar');
  if (!bar) return;

  if (state.currentFolderId === TRASH_VIEW_ID) {
    const trashedCount = state.items.filter((i) => Boolean(i.deletedAt)).length;
    bar.innerHTML = `
      <button type="button" data-bc-id="" class="bc-btn">
        <span class="bc-home-icon">${icon('home', 'icon icon--sm')}</span>
        <span>All Notes</span>
      </button>
      <span class="bc-sep">${icon('chevron-right', 'icon icon--xs')}</span>
      <span class="bc-trash-pill">
        ${icon('trash-2', 'icon icon--xs')}
        <span>Trash (7-Day Auto-Purge)</span>
      </span>
      ${trashedCount > 0 ? `
        <button type="button" data-empty-trash="1" class="btn btn--danger-soft btn--xs">
          Empty Trash (${trashedCount})
        </button>
      ` : ''}
    `;
    return;
  }

  const trail = getBreadcrumbTrail(state.items, state.currentFolderId);
  let html = `
    <button type="button" data-bc-id="" class="bc-btn ${state.currentFolderId === null ? 'is-current' : ''}">
      <span class="bc-home-icon">${icon('home', 'icon icon--sm')}</span>
      <span>All Notes</span>
    </button>
  `;

  trail.forEach((folder, idx) => {
    const isLast = idx === trail.length - 1;
    const safeColor = sanitizeColor(folder.color, '#ff6b4a');
    html += `
      <span class="bc-sep">${icon('chevron-right', 'icon icon--xs')}</span>
      <button type="button" data-bc-id="${escapeAttr(folder.id)}" class="bc-btn ${isLast ? 'is-current' : ''}">
        <span class="bc-dot" style="background-color: ${safeColor}"></span>
        <span class="bc-name">${escapeHtml(folder.name)}</span>
      </button>
    `;
  });

  bar.innerHTML = html;
}

export function renderBulkBar() {
  const bar = document.getElementById('bulkActionBar');
  const selectBtn = document.getElementById('selectModeBtn');
  const countBadge = document.getElementById('selectedCountBadge');
  if (!bar) return;

  const active = state.selectMode && state.currentFolderId !== TRASH_VIEW_ID;
  bar.classList.toggle('hidden', !active);
  if (countBadge) countBadge.textContent = `${state.selectedIds.size} selected`;
  if (selectBtn) {
    selectBtn.classList.toggle('is-active', active);
    selectBtn.setAttribute('aria-pressed', String(active));
  }
}

export function renderWorkspaceToolbar() {
  const filterBar = document.getElementById('filterChipBar');
  const gridBtn = document.getElementById('viewGridBtn');
  const listBtn = document.getElementById('viewListBtn');
  const clearSearchBtn = document.getElementById('clearSearchBtn');

  if (clearSearchBtn) {
    clearSearchBtn.classList.toggle('hidden', !state.searchQuery);
  }

  if (gridBtn && listBtn) {
    gridBtn.classList.toggle('is-active', state.viewMode === 'grid');
    listBtn.classList.toggle('is-active', state.viewMode === 'list');
    gridBtn.setAttribute('aria-pressed', String(state.viewMode === 'grid'));
    listBtn.setAttribute('aria-pressed', String(state.viewMode === 'list'));
  }

  if (!filterBar) return;
  const isTrash = state.currentFolderId === TRASH_VIEW_ID;
  filterBar.classList.toggle('hidden', isTrash);
  if (isTrash) return;

  filterBar.querySelectorAll('[data-type-filter]').forEach((btn) => {
    const val = btn.getAttribute('data-type-filter');
    const isActive = state.typeFilter === val;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
}
