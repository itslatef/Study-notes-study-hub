/**
 * Workspace Overview, Grid & List Renderer:
 * - Refined architectural dossier folder cards with top mineral spine & crisp vector emblems
 * - Targeted DOM toggles for card menus and multi-select (ZERO iframe flicker/reloads — Rule 13)
 * - Shared 3-dots card action menu (direct child of card with `.sn-menu-open`, includes Star & Duplicate)
 * - Strictly `sandbox=""` + `referrerpolicy="no-referrer"` on HTML preview thumbnails (Rule 7)
 * - Full-text search snippets, series watch progress bars, tags, and accurate Trash labels
 */
import { APP_CONFIG } from '../config.js';
import {
  ITEM_TYPES,
  TRASH_VIEW_ID,
  STARRED_VIEW_ID,
  RECENT_VIEW_ID,
  SORT_MODES,
  resolveDisplayColor,
} from '../constants.js';
import { state } from '../state.js';
import { icon, renderFolderEmblem } from '../icons.js';
import {
  escapeAttr,
  escapeHtml,
  sanitizeColor,
  isSafeHttpUrl,
  stripScriptsForPreview,
} from '../security.js';
import {
  computePlaylistProgress,
  countDirectChildren,
  filterVisibleItems,
  findSearchSnippet,
  formatShortDate,
  getItemTypeMeta,
  sortItemsByMode,
} from '../items.js';

/**
 * Shared 3-dots dropdown menu (direct child of card, never clipped — Rule 13).
 */
function renderCardMenu(item, menuOpen, variant = 'card') {
  const safeId = escapeAttr(item.id);
  let editAttr = `data-edit-file="${safeId}"`;
  let editIcon = item.noteFormat === 'markdown' ? 'pencil' : 'code-2';
  let editLabel = item.noteFormat === 'markdown' ? 'Edit Note' : 'Edit HTML';

  if (item.type === ITEM_TYPES.FOLDER) {
    editAttr = `data-edit-folder="${safeId}"`;
    editIcon = 'pencil';
    editLabel = 'Edit Folder';
  } else if (item.type === ITEM_TYPES.PLAYLIST) {
    editAttr = `data-edit-playlist="${safeId}"`;
    editIcon = 'pencil';
    editLabel = 'Rename Series';
  } else if (item.type === ITEM_TYPES.LINK) {
    editAttr = `data-edit-link="${safeId}"`;
    editIcon = 'pencil';
    editLabel = 'Edit Link';
  }

  const isInline = variant === 'inline';
  const wrapClass = isInline ? 'card-menu-anchor card-menu-anchor--inline' : 'card-menu-anchor';
  const triggerClass = isInline ? 'card-menu-trigger card-menu-trigger--subtle' : 'card-menu-trigger';

  return `
    <div class="${wrapClass}" data-menu-container="${safeId}">
      <button
        type="button"
        title="Actions"
        aria-label="More Actions"
        aria-haspopup="menu"
        aria-expanded="${menuOpen ? 'true' : 'false'}"
        data-file-menu="${safeId}"
        class="${triggerClass}"
      >
        ${icon('more-vertical', 'icon icon--xs')}
      </button>
      <div class="card-dropdown ${menuOpen ? 'is-open' : ''}" role="menu" data-dropdown-for="${safeId}">
        <button type="button" role="menuitem" ${editAttr} class="card-dropdown__item">
          ${icon(editIcon, 'icon icon--xs')}
          <span>${editLabel}</span>
        </button>
        <button type="button" role="menuitem" data-pin-item="${safeId}" class="card-dropdown__item">
          ${icon('star', 'icon icon--xs')}
          <span>${item.pinned ? 'Remove Star' : 'Star Item'}</span>
        </button>
        ${item.type !== ITEM_TYPES.FOLDER ? `
          <button type="button" role="menuitem" data-duplicate-item="${safeId}" class="card-dropdown__item">
            ${icon('copy', 'icon icon--xs')}
            <span>Duplicate</span>
          </button>
        ` : ''}
        <button type="button" role="menuitem" data-move-item="${safeId}" class="card-dropdown__item">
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
      ${icon('check', 'icon icon--xs')}
    </button>
  `;
}

function renderTagsMarkup(tags) {
  if (!Array.isArray(tags) || tags.length === 0) return '';
  return `<div class="card-tags">${tags
    .slice(0, 3)
    .map((t) => `<span class="card-tag-pill">${escapeHtml(t)}</span>`)
    .join('')}</div>`;
}

function renderTrashItemCard(item, now) {
  const safeId = escapeAttr(item.id);
  const msLeft = Math.max(0, APP_CONFIG.trashRetentionMs - (now - (item.deletedAt || now)));
  const daysLeft = Math.max(1, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
  const meta = getItemTypeMeta(item.type, item);

  return `
    <article class="sn-file-card sn-trash-card" data-card-id="${safeId}">
      <div class="sn-file-preview-wrap sn-preview-trash">
        <div class="preview-orb preview-orb--crimson">
          ${icon(meta.icon, 'icon icon--md')}
        </div>
        <span class="trash-countdown">${daysLeft}d left before purge</span>
        <span class="card-type-badge card-type-badge--neutral">${meta.badge}</span>
      </div>
      <div class="sn-card-footer">
        <h3 class="sn-card-title" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</h3>
        <div class="trash-actions">
          <button type="button" data-restore-item="${safeId}" class="btn btn--sage-soft btn--xs btn--flex">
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
  const meta = getItemTypeMeta(item.type, item);
  const dateStr = formatShortDate(item.createdAt || item.updatedAt);

  let openAttr = `data-open-file="${safeId}"`;
  let subtitle = item.noteFormat === 'markdown' ? 'Markdown Study Note' : 'HTML Study Document';
  let swatchHtml = `<span class="list-icon list-icon--${meta.tone}">${icon(meta.icon, 'icon icon--sm')}</span>`;

  if (item.type === ITEM_TYPES.FOLDER) {
    const count = countDirectChildren(state.items, item.id);
    const displayColor = resolveDisplayColor(sanitizeColor(item.color, '#c8a464'));
    openAttr = `data-open-folder="${safeId}"`;
    subtitle = `${count} ${count === 1 ? 'item' : 'items'}`;
    swatchHtml = `<span class="list-folder-swatch" style="background: color-mix(in srgb, ${displayColor} 15%, transparent); color: ${displayColor}; border: 1px solid color-mix(in srgb, ${displayColor} 32%, transparent);">${renderFolderEmblem(item.icon, 'icon icon--sm', escapeHtml)}</span>`;
  } else if (item.type === ITEM_TYPES.PLAYLIST) {
    const prog = computePlaylistProgress(item);
    openAttr = `data-open-playlist="${safeId}"`;
    subtitle = prog.watchedCount > 0
      ? `${prog.watchedCount}/${prog.totalCount} watched (${prog.percent}%)`
      : `${prog.totalCount} ${prog.totalCount === 1 ? 'Episode' : 'Episodes'}`;
  } else if (item.type === ITEM_TYPES.LINK) {
    const safeUrl = isSafeHttpUrl(item.url) ? item.url : '';
    openAttr = `data-open-link="${escapeAttr(safeUrl)}"`;
    try {
      subtitle = new URL(safeUrl).hostname.replace(/^www\./, '');
    } catch {
      subtitle = 'External Resource';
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
      <button type="button" data-pin-item="${safeId}" class="card-pin-btn ${item.pinned ? 'is-pinned' : ''}" title="${item.pinned ? 'Unstar' : 'Star'}" aria-label="Toggle star">
        ${icon('star', 'icon icon--xs')}
      </button>
      ${renderCardMenu(item, menuOpen, 'inline')}
    </article>
  `;
}

function renderGridCard(item, isSelected, menuOpen, canDrag) {
  const safeId = escapeAttr(item.id);
  const selectBadge = renderSelectBadge(item.id, isSelected);
  const dateStr = formatShortDate(item.createdAt || item.updatedAt);
  const snippet = state.searchQuery.trim() && item.type === ITEM_TYPES.FILE
    ? findSearchSnippet(item, state.searchQuery)
    : '';

  if (item.type === ITEM_TYPES.FOLDER) {
    const count = countDirectChildren(state.items, item.id);
    const displayColor = resolveDisplayColor(sanitizeColor(item.color, '#c8a464'));

    return `
      <article
        class="sn-folder-card ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}"
        draggable="${canDrag ? 'true' : 'false'}"
        data-drag-id="${safeId}"
        data-card-id="${safeId}"
        data-open-folder="${safeId}"
        style="--folder-accent: ${displayColor};"
      >
        ${selectBadge}
        <div class="sn-folder-top">
          <div class="sn-folder-emblem ${state.selectMode ? 'is-shifted' : ''}">
            ${renderFolderEmblem(item.icon, 'icon icon--md', escapeHtml)}
          </div>
          <div class="sn-folder-top-actions">
            <button type="button" data-pin-item="${safeId}" class="card-pin-btn ${item.pinned ? 'is-pinned' : ''}" title="${item.pinned ? 'Unstar' : 'Star'}" aria-label="Toggle star">
              ${icon('star', 'icon icon--xs')}
            </button>
            ${renderCardMenu(item, menuOpen, 'inline')}
          </div>
        </div>
        <div class="sn-folder-bottom">
          <h3 class="sn-folder-title" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</h3>
          ${renderTagsMarkup(item.tags)}
          <div class="sn-folder-meta">
            <span class="sn-folder-count-label">${count} ${count === 1 ? 'item' : 'items'}</span>
            ${dateStr ? `<span>${escapeHtml(dateStr)}</span>` : ''}
          </div>
        </div>
      </article>
    `;
  }

  if (item.type === ITEM_TYPES.PLAYLIST) {
    const prog = computePlaylistProgress(item);
    return `
      <article
        class="sn-file-card ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}"
        draggable="${canDrag ? 'true' : 'false'}"
        data-drag-id="${safeId}"
        data-card-id="${safeId}"
        data-open-playlist="${safeId}"
      >
        ${selectBadge}
        <button type="button" data-pin-item="${safeId}" class="card-pin-btn card-pin-float ${item.pinned ? 'is-pinned' : ''}" title="${item.pinned ? 'Unstar' : 'Star'}" aria-label="Toggle star">
          ${icon('star', 'icon icon--xs')}
        </button>
        ${renderCardMenu(item, menuOpen, 'card')}
        <div class="sn-file-preview-wrap sn-preview-playlist">
          <div class="preview-orb preview-orb--amethyst">
            ${icon('play-circle', 'icon icon--md')}
          </div>
          <span class="preview-meta preview-meta--amethyst">
            ${prog.watchedCount > 0 ? `${prog.watchedCount}/${prog.totalCount} watched · ${prog.percent}%` : `${prog.totalCount} ${prog.totalCount === 1 ? 'Episode' : 'Episodes'}`}
          </span>
          <span class="card-type-badge card-type-badge--amethyst ${state.selectMode ? 'is-shifted' : ''}">VIDEOS</span>
          ${prog.percent > 0 ? `<div class="card-progress-bar"><div class="card-progress-bar__fill" style="width:${prog.percent}%"></div></div>` : ''}
        </div>
        <div class="sn-card-footer">
          <h3 class="sn-card-title" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</h3>
          ${renderTagsMarkup(item.tags)}
          <div class="sn-card-meta">
            <span>${escapeHtml(dateStr)}</span>
            <span class="sn-card-cta sn-card-cta--amethyst">Watch →</span>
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
      hostLabel = 'External Resource';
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
        <button type="button" data-pin-item="${safeId}" class="card-pin-btn card-pin-float ${item.pinned ? 'is-pinned' : ''}" title="${item.pinned ? 'Unstar' : 'Star'}" aria-label="Toggle star">
          ${icon('star', 'icon icon--xs')}
        </button>
        ${renderCardMenu(item, menuOpen, 'card')}
        <div class="sn-file-preview-wrap sn-preview-link">
          <div class="preview-orb preview-orb--sage">
            ${icon('external-link', 'icon icon--md')}
          </div>
          <span class="preview-meta preview-meta--muted">${escapeHtml(hostLabel)}</span>
          <span class="card-type-badge card-type-badge--sage ${state.selectMode ? 'is-shifted' : ''}">LINK</span>
        </div>
        <div class="sn-card-footer">
          <h3 class="sn-card-title" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</h3>
          ${renderTagsMarkup(item.tags)}
          <div class="sn-card-meta">
            <span>${escapeHtml(dateStr)}</span>
            <span class="sn-card-cta sn-card-cta--sage">Open ↗</span>
          </div>
        </div>
      </article>
    `;
  }

  // Study Note / HTML Document Card: STRICTLY sandbox="" so thumbnails NEVER execute JavaScript (Rule 7)!
  const badgeText = item.noteFormat === 'markdown' ? 'NOTE' : 'HTML';
  return `
    <article
      class="sn-file-card ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}"
      draggable="${canDrag ? 'true' : 'false'}"
      data-drag-id="${safeId}"
      data-card-id="${safeId}"
      data-open-file="${safeId}"
    >
      ${selectBadge}
      <button type="button" data-pin-item="${safeId}" class="card-pin-btn card-pin-float ${item.pinned ? 'is-pinned' : ''}" title="${item.pinned ? 'Unstar' : 'Star'}" aria-label="Toggle star">
        ${icon('star', 'icon icon--xs')}
      </button>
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
        <span class="card-type-badge card-type-badge--cobalt ${state.selectMode ? 'is-shifted' : ''}">${badgeText}</span>
      </div>
      <div class="sn-card-footer">
        <h3 class="sn-card-title" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</h3>
        ${snippet ? `<p class="sn-card-snippet">${escapeHtml(snippet)}</p>` : ''}
        ${renderTagsMarkup(item.tags)}
        <div class="sn-card-meta">
          <span>${escapeHtml(dateStr)}</span>
          <span class="sn-card-cta sn-card-cta--cobalt">Read →</span>
        </div>
      </div>
    </article>
  `;
}

/**
 * Render the restrained Root Workspace Overview header + "Continue Studying" shelf.
 */
function renderWorkspaceOverview() {
  const el = document.getElementById('workspaceOverview');
  if (!el) return;

  const showOverview =
    state.currentFolderId === null &&
    !state.searchQuery.trim() &&
    state.typeFilter === 'all' &&
    !state.tagFilter &&
    !state.e2eeLocked &&
    state.items.some((i) => !i.deletedAt);

  if (!showOverview) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }

  const active = state.items.filter((i) => !i.deletedAt);
  const folderCount = active.filter((i) => i.type === ITEM_TYPES.FOLDER).length;
  const noteCount = active.filter((i) => i.type === ITEM_TYPES.FILE).length;
  const playlists = active.filter((i) => i.type === ITEM_TYPES.PLAYLIST);
  const episodeCount = playlists.reduce((sum, p) => sum + (Array.isArray(p.episodes) ? p.episodes.length : 0), 0);

  // Recent items the user actively opened (top 3)
  const continueItems = active
    .filter((i) => i.type !== ITEM_TYPES.FOLDER && Boolean(i.lastOpenedAt))
    .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0))
    .slice(0, 3);

  const continueHtml = continueItems.length > 0
    ? `
      <div class="continue-shelf">
        <span class="continue-shelf__title">Continue Studying</span>
        <div class="continue-grid">
          ${continueItems
            .map((item) => {
              const meta = getItemTypeMeta(item.type, item);
              const safeId = escapeAttr(item.id);
              const openAttr =
                item.type === ITEM_TYPES.PLAYLIST
                  ? `data-open-playlist="${safeId}"`
                  : item.type === ITEM_TYPES.LINK
                    ? `data-open-link="${escapeAttr(item.url || '')}"`
                    : `data-open-file="${safeId}"`;
              const parentFolder = item.parentId
                ? state.items.find((f) => f.id === item.parentId && !f.deletedAt)
                : null;
              const prefix = parentFolder ? `${parentFolder.name} · ` : '';
              const sub =
                item.type === ITEM_TYPES.PLAYLIST
                  ? `${prefix}${computePlaylistProgress(item).percent}% completed`
                  : `${prefix}${meta.shortLabel}`;
              return `
                <button type="button" class="continue-card" ${openAttr}>
                  <span class="continue-card__icon continue-card__icon--${meta.tone}">${icon(meta.icon, 'icon icon--sm')}</span>
                  <div class="continue-card__body">
                    <div class="continue-card__name">${escapeHtml(item.name)}</div>
                    <div class="continue-card__meta">${escapeHtml(sub)} · ${escapeHtml(formatShortDate(item.lastOpenedAt))}</div>
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `
    : '';

  el.classList.remove('hidden');
  el.innerHTML = `
    <div class="overview-header">
      <div>
        <h2 class="overview-heading">Academic Collections</h2>
        <p class="overview-sub">Structured notes, interactive study sheets, and lecture series synchronized locally and in the cloud.</p>
      </div>
      <div class="overview-metrics">
        <div class="metric-item"><span class="metric-item__val">${folderCount}</span><span class="metric-item__lbl">Folders</span></div>
        <div class="metric-item"><span class="metric-item__val">${noteCount}</span><span class="metric-item__lbl">Notes</span></div>
        <div class="metric-item"><span class="metric-item__val">${episodeCount}</span><span class="metric-item__lbl">Lectures</span></div>
      </div>
    </div>
    ${continueHtml}
  `;
}

/**
 * Toggle 3-dots card menu in-place WITHOUT rebuilding `#itemsGrid` (zero iframe flicker — Rule 13).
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

  renderWorkspaceOverview();

  const isTrash = state.currentFolderId === TRASH_VIEW_ID;
  const isRecent = state.currentFolderId === RECENT_VIEW_ID;
  const isStarred = state.currentFolderId === STARRED_VIEW_ID;

  let visibleItems = filterVisibleItems(state.items, {
    currentFolderId: state.currentFolderId,
    searchQuery: state.searchQuery,
    typeFilter: state.typeFilter,
    tagFilter: state.tagFilter,
  });

  if (isTrash) {
    visibleItems.sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
  } else if (isRecent) {
    visibleItems = visibleItems
      .sort((a, b) => (b.lastOpenedAt || b.updatedAt || 0) - (a.lastOpenedAt || a.updatedAt || 0))
      .slice(0, 24);
  } else {
    visibleItems = sortItemsByMode(visibleItems, state.sortMode);
  }

  if (visibleItems.length === 0) {
    grid.innerHTML = '';
    emptyState.classList.remove('hidden');
    const emptyTitle = document.getElementById('emptyStateTitle');
    const emptyDesc = document.getElementById('emptyStateDesc');
    if (emptyTitle && emptyDesc) {
      if (state.e2eeLocked || state.manualVaultLocked) {
        emptyTitle.textContent = 'Encrypted Vault Locked';
        emptyDesc.textContent = 'Enter your vault passphrase to decrypt and display your workspace.';
      } else if (isTrash) {
        emptyTitle.textContent = 'Trash is empty';
        emptyDesc.textContent = 'Deleted items remain recoverable for 7 days before permanent removal.';
      } else if (isStarred) {
        emptyTitle.textContent = 'No starred items';
        emptyDesc.textContent = 'Star any folder, note, video series, or link to pin it here for immediate access.';
      } else if (isRecent) {
        emptyTitle.textContent = 'No recent activity yet';
        emptyDesc.textContent = 'Notes and lecture series you open or edit appear here automatically.';
      } else if (state.searchQuery.trim() || state.typeFilter !== 'all' || state.tagFilter) {
        emptyTitle.textContent = 'No matching items';
        emptyDesc.textContent = 'Try adjusting your search keywords or clearing active type and tag filters.';
      } else {
        emptyTitle.textContent = 'This collection is empty';
        emptyDesc.innerHTML = 'Use <strong class="text-accent">+ New</strong> above or drop <code class="inline-code">.html</code> / <code class="inline-code">.md</code> files here.';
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

  const canDrag =
    state.sortMode === SORT_MODES.MANUAL &&
    !state.searchQuery.trim() &&
    state.typeFilter === 'all' &&
    !state.tagFilter &&
    !state.selectMode &&
    !isStarred &&
    !isRecent;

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
