/**
 * Workspace Grid & List Renderer:
 * - Targeted DOM toggles for card menus and multi-select (ZERO iframe flicker/reloads!)
 * - Shared 3-dots card action menu (direct child of card with `.sn-menu-open` per Rule 12)
 * - Strictly `sandbox=""` + `referrerpolicy="no-referrer"` on HTML preview thumbnails
 * - Escaped IDs, validated colors, safe URLs, accurate Trash labels for all 4 item types
 */
import { APP_CONFIG } from '../config.js';
import { FOLDER_COLORS, ITEM_TYPES, TRASH_VIEW_ID } from '../constants.js';
import { state } from '../state.js';
import { icon } from '../icons.js';
import {
  escapeAttr,
  escapeHtml,
  sanitizeColor,
  isSafeHttpUrl,
  stripScriptsForPreview,
} from '../security.js';
import {
  compareByCustomOrder,
  countDirectChildren,
  filterVisibleItems,
  formatShortDate,
  getItemTypeMeta,
} from '../items.js';

function getFolderDeepColor(hex) {
  const match = FOLDER_COLORS.find((c) => c.hex.toLowerCase() === String(hex || '').toLowerCase());
  return match ? match.deep : `${hex}cc`;
}

/**
 * Shared 3-dots dropdown menu (direct child of `.sn-file-card` / `.sn-folder-card`, never clipped).
 */
function renderCardMenu(item, menuOpen, variant = 'card') {
  const safeId = escapeAttr(item.id);
  let editAttr = `data-edit-file="${safeId}"`;
  let editIcon = 'code-2';
  let editLabel = 'Edit Code';
  let editTone = 'sky';

  if (item.type === ITEM_TYPES.FOLDER) {
    editAttr = `data-edit-folder="${safeId}"`;
    editIcon = 'pencil';
    editLabel = 'Edit Folder';
    editTone = 'amber';
  } else if (item.type === ITEM_TYPES.PLAYLIST) {
    editAttr = `data-edit-playlist="${safeId}"`;
    editIcon = 'pencil';
    editLabel = 'Rename Series';
    editTone = 'purple';
  } else if (item.type === ITEM_TYPES.LINK) {
    editAttr = `data-edit-link="${safeId}"`;
    editIcon = 'pencil';
    editLabel = 'Edit Link';
    editTone = 'emerald';
  }

  const wrapClass =
    variant === 'folder'
      ? 'card-menu-anchor card-menu-anchor--folder'
      : variant === 'list'
        ? 'card-menu-anchor card-menu-anchor--list'
        : 'card-menu-anchor';

  return `
    <div class="${wrapClass}" data-menu-container="${safeId}">
      <button
        type="button"
        title="More Actions"
        aria-label="More Actions"
        aria-haspopup="menu"
        aria-expanded="${menuOpen ? 'true' : 'false'}"
        data-file-menu="${safeId}"
        class="card-menu-trigger ${variant === 'folder' ? 'card-menu-trigger--folder' : ''}"
      >
        ${icon('more-vertical', 'icon icon--sm')}
      </button>
      <div class="card-dropdown ${menuOpen ? 'is-open' : ''}" role="menu" data-dropdown-for="${safeId}">
        <button type="button" role="menuitem" ${editAttr} class="card-dropdown__item card-dropdown__item--${editTone}">
          ${icon(editIcon, 'icon icon--xs')}
          <span>${editLabel}</span>
        </button>
        <button type="button" role="menuitem" data-move-item="${safeId}" class="card-dropdown__item card-dropdown__item--sky">
          ${icon('folder-input', 'icon icon--xs')}
          <span>Move</span>
        </button>
        <div class="card-dropdown__order-row">
          <button type="button" role="menuitem" data-order-earlier="${safeId}" title="Move Earlier" class="card-dropdown__order-btn">
            ${icon('arrow-left', 'icon icon--xs')}
            <span>Before</span>
          </button>
          <button type="button" role="menuitem" data-order-later="${safeId}" title="Move Later" class="card-dropdown__order-btn">
            <span>After</span>
            ${icon('arrow-right', 'icon icon--xs')}
          </button>
        </div>
        <button type="button" role="menuitem" data-delete-item="${safeId}" class="card-dropdown__item card-dropdown__item--danger">
          ${icon('trash-2', 'icon icon--xs')}
          <span>Move to Trash</span>
        </button>
      </div>
    </div>
  `;
}

function renderSelectBadge(itemId, isSelected) {
  if (!state.selectMode) return '';
  return `
    <button
      type="button"
      data-toggle-select="${escapeAttr(itemId)}"
      aria-label="${isSelected ? 'Deselect item' : 'Select item'}"
      aria-pressed="${isSelected ? 'true' : 'false'}"
      class="card-select-btn ${isSelected ? 'is-checked' : ''}"
    >
      ${icon('check', 'icon icon--sm')}
    </button>
  `;
}

function renderTrashItemCard(item, now) {
  const safeId = escapeAttr(item.id);
  const msLeft = Math.max(0, APP_CONFIG.trashRetentionMs - (now - (item.deletedAt || now)));
  const daysLeft = Math.max(1, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
  const meta = getItemTypeMeta(item.type);

  return `
    <article class="sn-file-card sn-trash-card" data-card-id="${safeId}">
      <div class="sn-file-preview-wrap sn-preview-trash">
        <div class="preview-orb preview-orb--rose">
          ${icon(meta.icon, 'icon icon--md')}
        </div>
        <span class="trash-countdown">${daysLeft}d left before purge</span>
        <span class="card-type-badge card-type-badge--neutral">${meta.badge}</span>
      </div>
      <div class="sn-card-footer sn-card-footer--trash">
        <h3 class="sn-card-title" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</h3>
        <div class="trash-actions">
          <button type="button" data-restore-item="${safeId}" class="btn btn--emerald-soft btn--xs btn--flex">
            ${icon('rotate-ccw', 'icon icon--xs')}
            <span>Restore</span>
          </button>
          <button type="button" data-purge-item="${safeId}" class="btn btn--danger-soft btn--xs btn--flex">
            ${icon('trash-2', 'icon icon--xs')}
            <span>Delete</span>
          </button>
        </div>
      </div>
    </article>
  `;
}

function renderListRow(item, isSelected, menuOpen, canDrag) {
  const safeId = escapeAttr(item.id);
  const meta = getItemTypeMeta(item.type);
  const dateStr = formatShortDate(item.createdAt || item.updatedAt);

  let openAttr = `data-open-file="${safeId}"`;
  let subtitle = 'HTML Study Note';
  let swatchHtml = `<span class="list-icon list-icon--${meta.tone}">${icon(meta.icon, 'icon icon--sm')}</span>`;

  if (item.type === ITEM_TYPES.FOLDER) {
    const count = countDirectChildren(state.items, item.id);
    const safeColor = sanitizeColor(item.color, '#ff5733');
    openAttr = `data-open-folder="${safeId}"`;
    subtitle = `${count} ${count === 1 ? 'item' : 'items'}`;
    swatchHtml = `<span class="list-folder-swatch" style="background-color: ${safeColor}">${item.icon ? escapeHtml(item.icon) : icon('folder', 'icon icon--sm')}</span>`;
  } else if (item.type === ITEM_TYPES.PLAYLIST) {
    const epCount = Array.isArray(item.episodes) ? item.episodes.length : 0;
    openAttr = `data-open-playlist="${safeId}"`;
    subtitle = `${epCount} ${epCount === 1 ? 'Episode' : 'Episodes'}`;
  } else if (item.type === ITEM_TYPES.LINK) {
    const safeUrl = isSafeHttpUrl(item.url) ? item.url : '';
    openAttr = `data-open-link="${escapeAttr(safeUrl)}"`;
    try {
      subtitle = new URL(safeUrl).hostname.replace(/^www\./, '');
    } catch {
      subtitle = 'External Link';
    }
  }

  return `
    <article
      class="sn-list-row ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}"
      draggable="${canDrag ? 'true' : 'false'}"
      data-drag-id="${safeId}"
      data-card-id="${safeId}"
      ${openAttr}
    >
      ${state.selectMode ? `
        <button
          type="button"
          data-toggle-select="${safeId}"
          aria-label="${isSelected ? 'Deselect' : 'Select'}"
          aria-pressed="${isSelected ? 'true' : 'false'}"
          class="list-select-btn ${isSelected ? 'is-checked' : ''}"
        >
          ${icon('check', 'icon icon--xs')}
        </button>
      ` : ''}
      ${swatchHtml}
      <div class="sn-list-main">
        <h3 class="sn-list-title">${escapeHtml(item.name)}</h3>
        <span class="sn-list-sub">${escapeHtml(subtitle)}</span>
      </div>
      <span class="sn-list-badge sn-list-badge--${meta.tone}">${meta.badge}</span>
      <span class="sn-list-date">${escapeHtml(dateStr)}</span>
      ${renderCardMenu(item, menuOpen, 'list')}
    </article>
  `;
}

function renderGridCard(item, isSelected, menuOpen, canDrag) {
  const safeId = escapeAttr(item.id);
  const selectBadge = renderSelectBadge(item.id, isSelected);
  const dateStr = formatShortDate(item.createdAt || item.updatedAt);

  if (item.type === ITEM_TYPES.FOLDER) {
    const count = countDirectChildren(state.items, item.id);
    const bg = sanitizeColor(item.color, '#ff5733');
    const deep = getFolderDeepColor(bg);
    const watermark = item.icon || '';

    return `
      <article
        class="sn-folder-card ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}"
        draggable="${canDrag ? 'true' : 'false'}"
        data-drag-id="${safeId}"
        data-card-id="${safeId}"
        data-open-folder="${safeId}"
        style="background: linear-gradient(145deg, ${bg}, ${deep});"
      >
        ${selectBadge}
        <div class="sn-folder-top">
          <span class="sn-folder-count ${state.selectMode ? 'is-shifted' : ''}">${count}</span>
          ${renderCardMenu(item, menuOpen, 'folder')}
        </div>
        ${watermark ? `<div class="sn-folder-watermark" aria-hidden="true">${escapeHtml(watermark)}</div>` : ''}
        <div class="sn-folder-bottom">
          <h3 class="sn-folder-title" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</h3>
          ${dateStr ? `<span class="sn-folder-date">${escapeHtml(dateStr)}</span>` : ''}
        </div>
      </article>
    `;
  }

  if (item.type === ITEM_TYPES.PLAYLIST) {
    const eps = Array.isArray(item.episodes) ? item.episodes : [];
    return `
      <article
        class="sn-file-card ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}"
        draggable="${canDrag ? 'true' : 'false'}"
        data-drag-id="${safeId}"
        data-card-id="${safeId}"
        data-open-playlist="${safeId}"
      >
        ${selectBadge}
        ${renderCardMenu(item, menuOpen, 'card')}
        <div class="sn-file-preview-wrap sn-preview-playlist">
          <div class="preview-orb preview-orb--purple">
            ${icon('play-circle', 'icon icon--lg')}
          </div>
          <span class="preview-meta preview-meta--purple">${eps.length} ${eps.length === 1 ? 'Episode' : 'Episodes'}</span>
          <span class="card-type-badge card-type-badge--purple ${state.selectMode ? 'is-shifted' : ''}">VIDEOS</span>
        </div>
        <div class="sn-card-footer">
          <h3 class="sn-card-title" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</h3>
          <div class="sn-card-meta">
            <span>${escapeHtml(dateStr)}</span>
            <span class="sn-card-cta sn-card-cta--purple">Watch →</span>
          </div>
        </div>
      </article>
    `;
  }

  if (item.type === ITEM_TYPES.LINK) {
    const safeUrl = isSafeHttpUrl(item.url) ? item.url : '';
    let hostLabel = '';
    try {
      hostLabel = new URL(safeUrl).hostname.replace(/^www\./, '');
    } catch {
      hostLabel = 'External Link';
    }
    return `
      <article
        class="sn-file-card ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}"
        draggable="${canDrag ? 'true' : 'false'}"
        data-drag-id="${safeId}"
        data-card-id="${safeId}"
        data-open-link="${escapeAttr(safeUrl)}"
      >
        ${selectBadge}
        ${renderCardMenu(item, menuOpen, 'card')}
        <div class="sn-file-preview-wrap sn-preview-link">
          <div class="preview-orb preview-orb--emerald">
            ${icon('external-link', 'icon icon--lg')}
          </div>
          <span class="preview-meta preview-meta--muted">${escapeHtml(hostLabel)}</span>
          <span class="card-type-badge card-type-badge--emerald ${state.selectMode ? 'is-shifted' : ''}">LINK</span>
        </div>
        <div class="sn-card-footer">
          <h3 class="sn-card-title" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</h3>
          <div class="sn-card-meta">
            <span>${escapeHtml(dateStr)}</span>
            <span class="sn-card-cta sn-card-cta--emerald">Open ↗</span>
          </div>
        </div>
      </article>
    `;
  }

  // HTML Study Note Card: STRICTLY sandbox="" so thumbnails NEVER execute JavaScript!
  return `
    <article
      class="sn-file-card ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}"
      draggable="${canDrag ? 'true' : 'false'}"
      data-drag-id="${safeId}"
      data-card-id="${safeId}"
      data-open-file="${safeId}"
    >
      ${selectBadge}
      ${renderCardMenu(item, menuOpen, 'card')}
      <div class="sn-file-preview-wrap">
        <iframe
          class="sn-file-preview-iframe"
          sandbox=""
          referrerpolicy="no-referrer"
          loading="lazy"
          tabindex="-1"
          title="${escapeAttr(item.name)} preview"
          srcdoc="${escapeAttr(stripScriptsForPreview(item.htmlContent || ''))}"
        ></iframe>
        <span class="card-type-badge card-type-badge--amber ${state.selectMode ? 'is-shifted' : ''}">HTML</span>
      </div>
      <div class="sn-card-footer">
        <h3 class="sn-card-title" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</h3>
        <div class="sn-card-meta">
          <span>${escapeHtml(dateStr)}</span>
          <span class="sn-card-cta sn-card-cta--accent">Open →</span>
        </div>
      </div>
    </article>
  `;
}

/**
 * Toggle 3-dots card menu in-place WITHOUT rebuilding `#itemsGrid` (zero iframe flicker!).
 * @param {string | null} itemId
 */
export function setOpenCardMenuDom(itemId) {
  const grid = document.getElementById('itemsGrid');
  state.openMenuFileId = itemId || null;
  if (!grid) return;

  grid.querySelectorAll('.sn-menu-open').forEach((el) => el.classList.remove('sn-menu-open'));
  grid.querySelectorAll('.card-dropdown.is-open').forEach((el) => el.classList.remove('is-open'));
  grid.querySelectorAll('[data-file-menu][aria-expanded="true"]').forEach((btn) => {
    btn.setAttribute('aria-expanded', 'false');
  });

  if (!itemId) return;

  const esc = CSS.escape ? CSS.escape(itemId) : itemId.replace(/["\\]/g, '\\$&');
  const card = grid.querySelector(`[data-card-id="${esc}"]`);
  const dropdown = grid.querySelector(`[data-dropdown-for="${esc}"]`);
  const trigger = grid.querySelector(`[data-file-menu="${esc}"]`);

  if (card) card.classList.add('sn-menu-open');
  if (dropdown) dropdown.classList.add('is-open');
  if (trigger) trigger.setAttribute('aria-expanded', 'true');
}

/**
 * Toggle selection styling on a single card in-place WITHOUT rebuilding `#itemsGrid`.
 * @param {string} itemId
 */
export function updateCardSelectionDom(itemId) {
  const grid = document.getElementById('itemsGrid');
  if (!grid || !itemId) return;
  const esc = CSS.escape ? CSS.escape(itemId) : itemId.replace(/["\\]/g, '\\$&');
  const card = grid.querySelector(`[data-card-id="${esc}"]`);
  const btn = grid.querySelector(`[data-toggle-select="${esc}"]`);
  const selected = state.selectedIds.has(itemId);

  if (card) card.classList.toggle('sn-selected-card', selected);
  if (btn) {
    btn.classList.toggle('is-checked', selected);
    btn.setAttribute('aria-pressed', String(selected));
    btn.setAttribute('aria-label', selected ? 'Deselect item' : 'Select item');
  }
}

export function renderGrid() {
  const grid = document.getElementById('itemsGrid');
  const emptyState = document.getElementById('emptyState');
  if (!grid || !emptyState) return;

  const isTrash = state.currentFolderId === TRASH_VIEW_ID;
  const visibleItems = filterVisibleItems(state.items, {
    currentFolderId: state.currentFolderId,
    searchQuery: state.searchQuery,
    typeFilter: state.typeFilter,
  });

  visibleItems.sort((a, b) => {
    if (isTrash) return (b.deletedAt || 0) - (a.deletedAt || 0);
    return compareByCustomOrder(a, b);
  });

  if (visibleItems.length === 0) {
    grid.innerHTML = '';
    emptyState.classList.remove('hidden');
    const emptyTitle = document.getElementById('emptyStateTitle');
    const emptyDesc = document.getElementById('emptyStateDesc');
    if (emptyTitle && emptyDesc) {
      if (state.e2eeLocked) {
        emptyTitle.textContent = 'Encrypted Workspace Locked';
        emptyDesc.textContent = 'Enter your encryption passphrase in Cloud Settings to unlock and view your synced study notes.';
      } else if (isTrash) {
        emptyTitle.textContent = 'Trash is empty';
        emptyDesc.textContent = 'Deleted items stay here for 7 days before being permanently removed.';
      } else if (state.searchQuery.trim() || state.typeFilter !== 'all') {
        emptyTitle.textContent = 'No matching items';
        emptyDesc.textContent = 'Try adjusting your search keywords or resetting the type filter above.';
      } else {
        emptyTitle.textContent = 'This folder is empty';
        emptyDesc.innerHTML = 'Tap the <span class="text-accent font-bold">+</span> button or drop an <code class="inline-code">.html</code> file here to get started.';
      }
    }
    return;
  }

  emptyState.classList.add('hidden');

  if (isTrash) {
    grid.className = 'items-grid';
    const now = Date.now();
    grid.innerHTML = visibleItems.map((item) => renderTrashItemCard(item, now)).join('');
    return;
  }

  const canDrag = !state.searchQuery.trim() && state.typeFilter === 'all' && !state.selectMode;
  const isList = state.viewMode === 'list';
  grid.className = isList ? 'items-list' : 'items-grid';

  grid.innerHTML = visibleItems
    .map((item) => {
      const isSelected = state.selectedIds.has(item.id);
      const menuOpen = state.openMenuFileId === item.id;
      return isList
        ? renderListRow(item, isSelected, menuOpen, canDrag)
        : renderGridCard(item, isSelected, menuOpen, canDrag);
    })
    .join('');
}
