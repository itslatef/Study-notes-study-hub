/**
 * Breadcrumb Trail, Bulk Multi-Select Bar, Type/Tag Filters, Sort Selector, and Theme Icon.
 */
import {
  TRASH_VIEW_ID,
  STARRED_VIEW_ID,
  RECENT_VIEW_ID,
  resolveDisplayColor,
} from '../constants.js';
import { state } from '../state.js';
import { icon } from '../icons.js';
import { escapeAttr, escapeHtml, sanitizeColor } from '../security.js';
import { getBreadcrumbTrail, collectWorkspaceTags } from '../items.js';

export function renderBreadcrumbs() {
  const bar = document.getElementById('breadcrumbBar');
  if (!bar) return;

  if (state.currentFolderId === TRASH_VIEW_ID) {
    const trashedCount = state.items.filter((i) => Boolean(i.deletedAt)).length;
    bar.innerHTML = `
      <button type="button" data-bc-id="" class="bc-btn">
        <span class="bc-home-icon">${icon('home', 'icon icon--xs')}</span>
        <span>Workspace</span>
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

  if (state.currentFolderId === STARRED_VIEW_ID) {
    bar.innerHTML = `
      <button type="button" data-bc-id="" class="bc-btn">
        <span class="bc-home-icon">${icon('home', 'icon icon--xs')}</span>
        <span>Workspace</span>
      </button>
      <span class="bc-sep">${icon('chevron-right', 'icon icon--xs')}</span>
      <span class="bc-special-pill">
        ${icon('star', 'icon icon--xs')}
        <span>Starred Items</span>
      </span>
    `;
    return;
  }

  if (state.currentFolderId === RECENT_VIEW_ID) {
    bar.innerHTML = `
      <button type="button" data-bc-id="" class="bc-btn">
        <span class="bc-home-icon">${icon('home', 'icon icon--xs')}</span>
        <span>Workspace</span>
      </button>
      <span class="bc-sep">${icon('chevron-right', 'icon icon--xs')}</span>
      <span class="bc-special-pill">
        ${icon('clock', 'icon icon--xs')}
        <span>Recent Activity</span>
      </span>
    `;
    return;
  }

  const trail = getBreadcrumbTrail(state.items, state.currentFolderId);
  let html = `
    <button type="button" data-bc-id="" class="bc-btn ${state.currentFolderId === null ? 'is-current' : ''}">
      <span class="bc-home-icon">${icon('home', 'icon icon--xs')}</span>
      <span>Workspace</span>
    </button>
  `;

  trail.forEach((folder, idx) => {
    const isLast = idx === trail.length - 1;
    const safeColor = resolveDisplayColor(sanitizeColor(folder.color, '#c8a464'));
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
  const toolbarStrip = document.getElementById('toolbarStrip');
  const filterBar = document.getElementById('filterChipBar');
  const tagStrip = document.getElementById('tagFilterStrip');
  const sortSelect = document.getElementById('sortModeSelect');
  const gridBtn = document.getElementById('viewGridBtn');
  const listBtn = document.getElementById('viewListBtn');
  const clearSearchBtn = document.getElementById('clearSearchBtn');
  const themeIcon = document.getElementById('themeToggleIcon');

  if (clearSearchBtn) {
    clearSearchBtn.classList.toggle('hidden', !state.searchQuery);
  }

  if (themeIcon) {
    themeIcon.innerHTML = icon(state.theme === 'dark' ? 'sun' : 'moon', 'icon icon--xs');
  }

  if (gridBtn && listBtn) {
    gridBtn.classList.toggle('is-active', state.viewMode === 'grid');
    listBtn.classList.toggle('is-active', state.viewMode === 'list');
    gridBtn.setAttribute('aria-pressed', String(state.viewMode === 'grid'));
    listBtn.setAttribute('aria-pressed', String(state.viewMode === 'list'));
  }

  if (sortSelect) {
    sortSelect.value = state.sortMode || 'manual';
  }

  const isTrash = state.currentFolderId === TRASH_VIEW_ID;
  if (toolbarStrip) {
    toolbarStrip.classList.toggle('hidden', isTrash);
  }
  if (tagStrip) {
    const tags = isTrash ? [] : collectWorkspaceTags(state.items);
    if (tags.length === 0) {
      tagStrip.classList.add('hidden');
      tagStrip.innerHTML = '';
    } else {
      tagStrip.classList.remove('hidden');
      const allActive = !state.tagFilter;
      tagStrip.innerHTML = `
        <button type="button" data-tag-filter="" class="tag-chip ${allActive ? 'is-active' : ''}">
          ${icon('tag', 'icon icon--xs')}
          <span>All Tags</span>
        </button>
        ${tags
          .map(
            ({ tag, count }) => `
          <button type="button" data-tag-filter="${escapeAttr(tag)}" class="tag-chip ${state.tagFilter.toLowerCase() === tag.toLowerCase() ? 'is-active' : ''}">
            <span>${escapeHtml(tag)}</span>
            <span style="opacity:0.65">${count}</span>
          </button>
        `
          )
          .join('')}
      `;
    }
  }

  if (!filterBar || isTrash) return;
  filterBar.querySelectorAll('[data-type-filter]').forEach((btn) => {
    const val = btn.getAttribute('data-type-filter');
    const isActive = state.typeFilter === val;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
}
