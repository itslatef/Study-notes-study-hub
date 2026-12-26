/**
 * Pure domain logic for items, folders, ordering, sorting, trash retention,
 * full-text search, 3-way conflict merging with tombstones, episode progress,
 * cycle-safe traversal, HTML auto-title extraction, and workspace backup import/export.
 */
import { APP_CONFIG } from './config.js';
import {
  ITEM_TYPES,
  TRASH_VIEW_ID,
  STARRED_VIEW_ID,
  RECENT_VIEW_ID,
  SORT_MODES,
} from './constants.js';
import {
  generateSecureId,
  sanitizeColor,
  sanitizeItemsList,
  sanitizePurgedIds,
  sanitizeTags,
} from './security.js';

/**
 * Extract readable document title from HTML `<title>` or `<h1>`.
 * Works in browser (DOMParser) and Node.js tests (regex fallback).
 * @param {string} htmlCode
 * @returns {string}
 */
export function extractHtmlTitle(htmlCode) {
  if (!htmlCode || typeof htmlCode !== 'string' || !htmlCode.trim()) {
    return 'Untitled HTML Note';
  }
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(htmlCode, 'text/html');
      const titleEl = doc.querySelector('title');
      if (titleEl && titleEl.textContent.trim()) return titleEl.textContent.trim().slice(0, 200);
      const h1El = doc.querySelector('h1');
      if (h1El && h1El.textContent.trim()) return h1El.textContent.trim().slice(0, 200);
    } catch {
      // Fallback below
    }
  }
  const titleMatch = htmlCode.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch && titleMatch[1].trim()) {
    return titleMatch[1].replace(/<[^>]+>/g, '').trim().slice(0, 200);
  }
  const h1Match = htmlCode.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match && h1Match[1].trim()) {
    return h1Match[1].replace(/<[^>]+>/g, '').trim().slice(0, 200);
  }
  return 'Untitled HTML Note';
}

/**
 * Strip tags/scripts/styles from HTML to obtain searchable plain text.
 * @param {string} html
 * @returns {string}
 */
export function extractPlainTextFromHtml(html) {
  if (!html || typeof html !== 'string') return '';
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Find a compact matching text excerpt around `query` inside a note's body text.
 * @param {object} item
 * @param {string} query
 * @returns {string}
 */
export function findSearchSnippet(item, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q || !item) return '';
  const source = item.markdownContent
    ? String(item.markdownContent).replace(/[#*`>_~[\]()]/g, ' ').replace(/\s+/g, ' ').trim()
    : item.htmlContent
      ? extractPlainTextFromHtml(item.htmlContent)
      : '';
  if (!source) return '';
  const idx = source.toLowerCase().indexOf(q);
  if (idx === -1) return '';
  const start = Math.max(0, idx - 36);
  const end = Math.min(source.length, idx + q.length + 74);
  return `${start > 0 ? '…' : ''}${source.slice(start, end).trim()}${end < source.length ? '…' : ''}`;
}

/**
 * Format timestamp in consistent en-US short format (Rule 10).
 * @param {number} ts
 * @returns {string}
 */
export function formatShortDate(ts) {
  if (!ts || !Number.isFinite(Number(ts))) return '';
  try {
    return new Date(Number(ts)).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

/**
 * Format seconds into `MM:SS` or `H:MM:SS` for video timestamps & bookmarks.
 * @param {number} sec
 * @returns {string}
 */
export function formatDurationSeconds(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * Non-destructive render-time formatter that makes raw snake_case filenames
 * (e.g. `video_01_monotonie_schranken_und_das_monotoniekriterium`) readable
 * without EVER mutating stored `episode.title` (strictly honors Rule 8).
 * @param {string} rawTitle
 * @returns {string}
 */
export function formatEpisodeDisplayTitle(rawTitle) {
  const str = String(rawTitle || '').trim();
  if (!str) return 'Untitled Episode';
  // Only humanize clear snake_case filename patterns (contains underscores, no spaces)
  if (!str.includes('_') || str.includes(' ')) return str;
  const stripped = str.replace(/^(?:video|ep|episode|teil|folge)[_-]*0*\d+[a-z]?[_-]+/i, '');
  const base = stripped || str;
  return base
    .split('_')
    .filter(Boolean)
    .map((word, idx) => {
      const low = word.toLowerCase();
      if (/^(ieee|sql|jpa|cpu|ram|utf|ascii|x86|db|dbs2|gdi|ii|iii|iv)$/i.test(low)) {
        return low.toUpperCase();
      }
      if (idx > 0 && /^(und|der|die|das|im|in|von|zu|mit|fuer|für|am|an|auf|aus|vs|des|dem|den|zum|zur|ein|eine)$/.test(low)) {
        return low;
      }
      return low.charAt(0).toUpperCase() + low.slice(1);
    })
    .join(' ');
}

/**
 * Compute aggregate watch progress for a Video Series playlist.
 * @param {object} playlist
 * @returns {{ watchedCount: number, totalCount: number, percent: number }}
 */
export function computePlaylistProgress(playlist) {
  const eps = Array.isArray(playlist?.episodes) ? playlist.episodes : [];
  const totalCount = eps.length;
  if (totalCount === 0) return { watchedCount: 0, totalCount: 0, percent: 0 };
  let watchedCount = 0;
  for (const ep of eps) {
    if (ep.completed) {
      watchedCount++;
    } else if (ep.durationSec > 0 && ep.watchedSec >= ep.durationSec * 0.9) {
      watchedCount++;
    }
  }
  return {
    watchedCount,
    totalCount,
    percent: Math.round((watchedCount / totalCount) * 100),
  };
}

/**
 * Compare two sibling items using user's manual custom order (Rule 12).
 * Folders and files are sorted together without forced grouping.
 */
export function compareByCustomOrder(a, b) {
  const aHas = typeof a.order === 'number' && Number.isFinite(a.order);
  const bHas = typeof b.order === 'number' && Number.isFinite(b.order);
  if (aHas && bHas && a.order !== b.order) return a.order - b.order;
  if (aHas !== bHas) return aHas ? -1 : 1;
  return (b.updatedAt || 0) - (a.updatedAt || 0);
}

/**
 * Sort visible items according to the selected sort mode (defaults to Manual Order per Rule 12).
 * @param {object[]} list
 * @param {string} [sortMode=SORT_MODES.MANUAL]
 * @returns {object[]}
 */
export function sortItemsByMode(list, sortMode = SORT_MODES.MANUAL) {
  const copy = [...list];
  if (sortMode === SORT_MODES.UPDATED) {
    return copy.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }
  if (sortMode === SORT_MODES.CREATED) {
    return copy.sort((a, b) => (b.createdAt || b.updatedAt || 0) - (a.createdAt || a.updatedAt || 0));
  }
  if (sortMode === SORT_MODES.NAME) {
    return copy.sort((a, b) =>
      String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' })
    );
  }
  return copy.sort(compareByCustomOrder);
}

/**
 * Compute `order` for a newly created item so it appears FIRST in its folder (Rule 12).
 */
export function getNextFirstOrder(items, parentId) {
  const siblings = items.filter((i) => !i.deletedAt && i.parentId === parentId);
  const orders = siblings.map((i) => i.order).filter((o) => typeof o === 'number' && Number.isFinite(o));
  return orders.length > 0 ? Math.min(...orders) - 1 : 0;
}

/**
 * Reorder a dragged sibling item onto a target sibling item's position.
 * Returns true if ordering changed.
 */
export function reorderSiblingItemsInList(items, draggedId, targetId) {
  if (!draggedId || !targetId || draggedId === targetId) return false;
  const dragged = items.find((i) => i.id === draggedId && !i.deletedAt);
  const target = items.find((i) => i.id === targetId && !i.deletedAt);
  if (!dragged || !target || dragged.parentId !== target.parentId) return false;

  const siblings = items
    .filter((i) => !i.deletedAt && i.parentId === dragged.parentId)
    .sort(compareByCustomOrder);

  const fromIdx = siblings.findIndex((i) => i.id === draggedId);
  const toIdx = siblings.findIndex((i) => i.id === targetId);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return false;

  const [moved] = siblings.splice(fromIdx, 1);
  siblings.splice(toIdx, 0, moved);
  const now = Date.now();
  siblings.forEach((item, idx) => {
    item.order = idx;
    item.updatedAt = Math.max(now, item.updatedAt || 0);
  });
  return true;
}

/**
 * Shift a sibling item earlier (-1) or later (+1).
 * Returns true if ordering changed.
 */
export function stepSiblingOrderInList(items, itemId, delta) {
  const item = items.find((i) => i.id === itemId && !i.deletedAt);
  if (!item) return false;
  const siblings = items
    .filter((i) => !i.deletedAt && i.parentId === item.parentId)
    .sort(compareByCustomOrder);

  const idx = siblings.findIndex((i) => i.id === itemId);
  const newIdx = idx + delta;
  if (idx === -1 || newIdx < 0 || newIdx >= siblings.length) return false;

  const [moved] = siblings.splice(idx, 1);
  siblings.splice(newIdx, 0, moved);
  const now = Date.now();
  siblings.forEach((it, i) => {
    it.order = i;
    it.updatedAt = Math.max(now, it.updatedAt || 0);
  });
  return true;
}

/**
 * Collect folderId and all nested descendant item IDs safely with cycle protection.
 * @param {object[]} items
 * @param {string} folderId
 * @returns {string[]}
 */
export function getDescendantsIds(items, folderId) {
  const visited = new Set();
  const result = [];

  function walk(id) {
    if (!id || visited.has(id)) return;
    visited.add(id);
    result.push(id);
    for (const child of items) {
      if (child.parentId === id && !visited.has(child.id)) {
        if (child.type === ITEM_TYPES.FOLDER) {
          walk(child.id);
        } else {
          visited.add(child.id);
          result.push(child.id);
        }
      }
    }
  }

  walk(folderId);
  return result;
}

/**
 * Collect all IndexedDB video blob episode IDs belonging to a set of items.
 * @param {object[]} items
 * @returns {string[]}
 */
export function extractVideoBlobIds(items) {
  const blobIds = [];
  for (const item of items || []) {
    if (item && item.type === ITEM_TYPES.PLAYLIST && Array.isArray(item.episodes)) {
      for (const ep of item.episodes) {
        if (ep && ep.id && ep.storage === 'idb') {
          blobIds.push(ep.id);
        }
      }
    }
  }
  return blobIds;
}

/**
 * Return breadcrumb trail from root down to `folderId`, safe against cycles.
 */
export function getBreadcrumbTrail(items, folderId) {
  const trail = [];
  let currId = folderId;
  const visited = new Set();
  while (currId && !visited.has(currId)) {
    visited.add(currId);
    const folder = items.find((i) => i.id === currId && i.type === ITEM_TYPES.FOLDER && !i.deletedAt);
    if (!folder) break;
    trail.unshift(folder);
    currId = folder.parentId;
  }
  return trail;
}

/**
 * Count direct active children inside a folder.
 */
export function countDirectChildren(items, folderId) {
  let count = 0;
  for (const item of items) {
    if (!item.deletedAt && item.parentId === folderId) count++;
  }
  return count;
}

/**
 * Collect all unique tags used across active workspace items, ordered by frequency.
 * @param {object[]} items
 * @returns {Array<{ tag: string, count: number }>}
 */
export function collectWorkspaceTags(items) {
  const counts = new Map();
  for (const item of items || []) {
    if (item.deletedAt || !Array.isArray(item.tags)) continue;
    for (const tag of item.tags) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/**
 * Consistent type metadata for cards, trash, delete prompts, and list view.
 */
export function getItemTypeMeta(type, item = null) {
  switch (type) {
    case ITEM_TYPES.FOLDER:
      return { badge: 'FOLDER', singular: 'folder (and all items inside it)', shortLabel: 'Folder', icon: 'folder', tone: 'brass' };
    case ITEM_TYPES.PLAYLIST:
      return { badge: 'VIDEOS', singular: 'video series', shortLabel: 'Video Series', icon: 'play-circle', tone: 'amethyst' };
    case ITEM_TYPES.LINK:
      return { badge: 'LINK', singular: 'reference link', shortLabel: 'Link', icon: 'external-link', tone: 'sage' };
    case ITEM_TYPES.FILE:
    default:
      if (item?.noteFormat === 'markdown') {
        return { badge: 'NOTE', singular: 'study note', shortLabel: 'Study Note', icon: 'file-text', tone: 'cobalt' };
      }
      return { badge: 'HTML', singular: 'HTML note', shortLabel: 'HTML Note', icon: 'file-code-2', tone: 'cobalt' };
  }
}

/**
 * Purge trashed items older than `APP_CONFIG.trashRetentionMs`.
 * Returns surviving items, purged items, and reclaimed IndexedDB video blob IDs.
 */
export function computePurgedTrash(items, now = Date.now()) {
  const kept = [];
  const purged = [];
  for (const item of items) {
    if (item.deletedAt && now - item.deletedAt >= APP_CONFIG.trashRetentionMs) {
      purged.push(item);
    } else {
      kept.push(item);
    }
  }
  return {
    items: kept,
    purged,
    removedBlobIds: extractVideoBlobIds(purged),
    changed: purged.length > 0,
  };
}

/**
 * Merge episode lists when two devices concurrently updated the same playlist:
 * unions episodes by ID/URL, preserves highest watch progress and merged bookmarks.
 */
function mergePlaylistEpisodes(localEps = [], remoteEps = []) {
  const byKey = new Map();
  const keyOf = (ep) => ep.url || ep.id;

  for (const ep of remoteEps) {
    byKey.set(keyOf(ep), { ...ep });
  }
  for (const ep of localEps) {
    const k = keyOf(ep);
    const existing = byKey.get(k);
    if (!existing) {
      byKey.set(k, { ...ep });
    } else {
      const mergedBookmarksMap = new Map();
      for (const bm of [...(existing.bookmarks || []), ...(ep.bookmarks || [])]) {
        mergedBookmarksMap.set(bm.id, bm);
      }
      const bookmarks = Array.from(mergedBookmarksMap.values()).sort((a, b) => a.timeSec - b.timeSec);
      byKey.set(k, {
        ...existing,
        ...ep,
        watchedSec: Math.max(existing.watchedSec || 0, ep.watchedSec || 0) || undefined,
        durationSec: Math.max(existing.durationSec || 0, ep.durationSec || 0) || undefined,
        completed: Boolean(existing.completed || ep.completed) || undefined,
        ...(bookmarks.length > 0 ? { bookmarks } : {}),
      });
    }
  }
  return Array.from(byKey.values());
}

/**
 * Remove strictly redundant auto-generated catalog clones (`vid-cat-*` / empty `fld-cat-*`)
 * when an active non-catalog playlist already covers 100% of the same episode URLs.
 * NEVER touches user files, links, non-catalog items, or any `fld-cat-*` folder that
 * still contains user notes, links, subfolders, or unique playlists.
 */
export function deduplicateCatalogArtifacts(items) {
  const list = Array.isArray(items) ? items : [];
  const activeNonCatUrls = new Set();
  for (const it of list) {
    if (
      it &&
      !it.deletedAt &&
      it.type === ITEM_TYPES.PLAYLIST &&
      typeof it.id === 'string' &&
      !it.id.startsWith('vid-cat-') &&
      Array.isArray(it.episodes)
    ) {
      for (const ep of it.episodes) {
        if (ep?.url) activeNonCatUrls.add(ep.url);
      }
    }
  }
  if (activeNonCatUrls.size === 0) return list;

  const redundantIds = new Set();
  for (const it of list) {
    if (
      it &&
      !it.deletedAt &&
      it.type === ITEM_TYPES.PLAYLIST &&
      typeof it.id === 'string' &&
      it.id.startsWith('vid-cat-') &&
      Array.isArray(it.episodes) &&
      it.episodes.length > 0 &&
      it.episodes.every((ep) => ep?.url && activeNonCatUrls.has(ep.url))
    ) {
      redundantIds.add(it.id);
    }
  }
  if (redundantIds.size === 0) return list;

  const candidateFolderIds = new Set();
  for (const it of list) {
    if (redundantIds.has(it.id) && it.parentId && String(it.parentId).startsWith('fld-cat-')) {
      candidateFolderIds.add(it.parentId);
    }
  }
  for (const fid of candidateFolderIds) {
    const folder = list.find((i) => i.id === fid && !i.deletedAt && i.type === ITEM_TYPES.FOLDER);
    if (!folder) continue;
    const hasOtherChildren = list.some(
      (child) => child.parentId === fid && !redundantIds.has(child.id)
    );
    if (!hasOtherChildren) {
      redundantIds.add(fid);
    }
  }

  return list.filter((it) => !redundantIds.has(it.id));
}

/**
 * Merge local unsynced mutations with remote snapshot (invoked ONLY when `hasPendingPush === true`
 * or on a one-time legacy v27->v30 migration).
 * Supports BOTH legacy 3rd-arg `dismissedIds: string[]` AND full 3-way merge options:
 * `{ dismissedIds, dirtyIds, purgedIds }`.
 * - Permanently purged tombstones (`purgedIds`) NEVER resurrect deleted items.
 * - NEVER silently drops unpushed local items missing from `dirtyIds` (zero data loss across upgrades).
 * - Concurrent playlist edits union episodes cleanly.
 * - Strictly collapses redundant `fld-cat-*` / `vid-cat-*` duplicates covered by active playlists.
 */
export function mergeItemLists(localItems, remoteItems, dismissedOrOpts = []) {
  const isOpts = dismissedOrOpts && !Array.isArray(dismissedOrOpts) && typeof dismissedOrOpts === 'object';
  const dismissedSet = new Set(isOpts ? (dismissedOrOpts.dismissedIds || []) : (dismissedOrOpts || []));
  const dirtySet = isOpts && dismissedOrOpts.dirtyIds ? new Set(dismissedOrOpts.dirtyIds) : null;
  const purgedMap = isOpts && dismissedOrOpts.purgedIds ? dismissedOrOpts.purgedIds : {};

  const isPurged = (item) => {
    if (!item || !item.id) return true;
    if (dismissedSet.has(item.id)) return true;
    const purgedAt = Number(purgedMap[item.id]) || 0;
    return purgedAt > 0 && purgedAt >= (item.updatedAt || 0);
  };

  const byId = new Map();

  for (const item of remoteItems || []) {
    if (!isPurged(item)) {
      byId.set(item.id, item);
    }
  }

  for (const item of localItems || []) {
    if (isPurged(item)) continue;
    const existing = byId.get(item.id);
    if (!existing) {
      // Preserve local unpushed item unless explicitly recorded in `purgedIds` or `dismissedIds`!
      byId.set(item.id, item);
      continue;
    }

    const localUpdated = item.updatedAt || 0;
    const remoteUpdated = existing.updatedAt || 0;
    const localIsDirty = dirtySet ? dirtySet.has(item.id) : true;
    if (localUpdated > remoteUpdated || (localIsDirty && localUpdated >= remoteUpdated)) {
      if (item.type === ITEM_TYPES.PLAYLIST && existing.type === ITEM_TYPES.PLAYLIST) {
        byId.set(item.id, {
          ...item,
          episodes: mergePlaylistEpisodes(item.episodes, existing.episodes),
        });
      } else {
        byId.set(item.id, item);
      }
    }
  }

  return deduplicateCatalogArtifacts(Array.from(byId.values()));
}

/**
 * Filter items for the current folder, Starred/Recent/Trash views, search query, type filter, and tag filter.
 * Includes full-text search inside HTML/Markdown study notes, tags, URLs, and playlist episode titles.
 */
export function filterVisibleItems(
  items,
  { currentFolderId, searchQuery = '', typeFilter = 'all', tagFilter = '' }
) {
  const isTrash = currentFolderId === TRASH_VIEW_ID;
  const isStarred = currentFolderId === STARRED_VIEW_ID;
  const isRecent = currentFolderId === RECENT_VIEW_ID;
  const query = String(searchQuery || '').trim().toLowerCase();
  const activeTag = String(tagFilter || '').trim().toLowerCase();

  const activeFolderIds = new Set(
    items.filter((i) => !i.deletedAt && i.type === ITEM_TYPES.FOLDER).map((i) => i.id)
  );

  const matchesQuery = (item) => {
    if (!query) return true;
    const name = String(item.name || '').toLowerCase();
    if (name.includes(query)) return true;
    if (item.icon && String(item.icon).toLowerCase().includes(query)) return true;
    if (item.url && String(item.url).toLowerCase().includes(query)) return true;
    if (Array.isArray(item.tags) && item.tags.some((t) => String(t).toLowerCase().includes(query))) {
      return true;
    }
    if (item.type === ITEM_TYPES.PLAYLIST && Array.isArray(item.episodes)) {
      return item.episodes.some((ep) =>
        String(ep.title || '').toLowerCase().includes(query) ||
        formatEpisodeDisplayTitle(ep.title).toLowerCase().includes(query) ||
        (Array.isArray(ep.bookmarks) && ep.bookmarks.some((bm) => String(bm.note || '').toLowerCase().includes(query)))
      );
    }
    if (item.type === ITEM_TYPES.FILE) {
      if (item.markdownContent && String(item.markdownContent).toLowerCase().includes(query)) {
        return true;
      }
      if (item.htmlContent && extractPlainTextFromHtml(item.htmlContent).toLowerCase().includes(query)) {
        return true;
      }
    }
    return false;
  };

  return items.filter((item) => {
    if (isTrash) {
      if (!item.deletedAt) return false;
      return matchesQuery(item);
    }

    if (item.deletedAt) return false;
    if (typeFilter && typeFilter !== 'all' && item.type !== typeFilter) return false;
    if (activeTag) {
      const hasTag = Array.isArray(item.tags) && item.tags.some((t) => String(t).toLowerCase() === activeTag);
      if (!hasTag) return false;
    }

    if (query) {
      return matchesQuery(item);
    }

    if (isStarred) {
      return Boolean(item.pinned);
    }
    if (isRecent) {
      return item.type !== ITEM_TYPES.FOLDER && Boolean(item.lastOpenedAt || item.updatedAt);
    }

    if (currentFolderId === null) {
      return item.parentId === null || !activeFolderIds.has(item.parentId);
    }
    return item.parentId === currentFolderId;
  });
}

/**
 * Extract leading numeric sequence from episode title/filename for natural ordering.
 */
export function extractEpisodeNumber(fileName, fallbackNum = 0) {
  const str = String(fileName || '');
  const specific = str.match(/(?:^|[_\-\s])(?:video|ep|episode|teil|folge)[_\-\s]*0*(\d+)/i);
  if (specific) return parseInt(specific[1], 10);
  const generic = str.match(/\d+/);
  return generic ? parseInt(generic[0], 10) : fallbackNum;
}

/**
 * Return episodes sorted ascending by episode number, then natural alphanumeric title.
 */
export function getSortedEpisodes(playlist) {
  const eps = Array.isArray(playlist?.episodes) ? [...playlist.episodes] : [];
  return eps.sort((a, b) => {
    const na = typeof a.number === 'number' && Number.isFinite(a.number)
      ? a.number
      : extractEpisodeNumber(a.title, 0);
    const nb = typeof b.number === 'number' && Number.isFinite(b.number)
      ? b.number
      : extractEpisodeNumber(b.title, 0);
    if (na !== nb) return na - nb;
    return String(a.title || '').localeCompare(String(b.title || ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });
}

function normalizeParentId(parentId) {
  if (!parentId || parentId === TRASH_VIEW_ID || parentId === STARRED_VIEW_ID || parentId === RECENT_VIEW_ID) {
    return null;
  }
  return parentId;
}

/**
 * Construct a new Folder item with preserved `createdAt` and first-position `order`.
 */
export function createFolderItem(items, { parentId, name, color, icon, tags = [] }) {
  const now = Date.now();
  const safeParent = normalizeParentId(parentId);
  const cleanTags = sanitizeTags(tags);
  const item = {
    id: generateSecureId('fld'),
    parentId: safeParent,
    type: ITEM_TYPES.FOLDER,
    name: String(name || 'New Folder').trim(),
    color: sanitizeColor(color, '#c8a464'),
    icon: typeof icon === 'string' ? icon : '',
    htmlContent: '',
    order: getNextFirstOrder(items, safeParent),
    createdAt: now,
    updatedAt: now,
  };
  if (cleanTags.length > 0) item.tags = cleanTags;
  return item;
}

/**
 * Construct a new HTML or Markdown Study Note item with preserved `createdAt` and first-position `order`.
 */
export function createFileItem(items, { parentId, name, htmlContent, markdownContent, noteFormat, tags = [] }) {
  const now = Date.now();
  const safeParent = normalizeParentId(parentId);
  const cleanTags = sanitizeTags(tags);
  const item = {
    id: generateSecureId('fil'),
    parentId: safeParent,
    type: ITEM_TYPES.FILE,
    name: String(name || extractHtmlTitle(htmlContent)).trim(),
    color: '',
    icon: '',
    htmlContent: String(htmlContent || ''),
    order: getNextFirstOrder(items, safeParent),
    createdAt: now,
    updatedAt: now,
  };
  if (noteFormat === 'markdown' && typeof markdownContent === 'string') {
    item.noteFormat = 'markdown';
    item.markdownContent = markdownContent;
  }
  if (cleanTags.length > 0) item.tags = cleanTags;
  return item;
}

/**
 * Construct a new Link item with preserved `createdAt` and first-position `order`.
 */
export function createLinkItem(items, { parentId, name, url, tags = [] }) {
  const now = Date.now();
  const safeParent = normalizeParentId(parentId);
  const cleanTags = sanitizeTags(tags);
  const item = {
    id: generateSecureId('lnk'),
    parentId: safeParent,
    type: ITEM_TYPES.LINK,
    name: String(name || url).trim(),
    url,
    order: getNextFirstOrder(items, safeParent),
    createdAt: now,
    updatedAt: now,
  };
  if (cleanTags.length > 0) item.tags = cleanTags;
  return item;
}

/**
 * Construct a new Video Series (Playlist) item with preserved `createdAt` and first-position `order`.
 */
export function createPlaylistItem(items, { parentId, name, tags = [] }) {
  const now = Date.now();
  const safeParent = normalizeParentId(parentId);
  const cleanTags = sanitizeTags(tags);
  const item = {
    id: generateSecureId('vid'),
    parentId: safeParent,
    type: ITEM_TYPES.PLAYLIST,
    name: String(name || 'Lecture Videos').trim(),
    episodes: [],
    order: getNextFirstOrder(items, safeParent),
    createdAt: now,
    updatedAt: now,
  };
  if (cleanTags.length > 0) item.tags = cleanTags;
  return item;
}

/**
 * Duplicate a non-folder workspace item cleanly with a fresh CSPRNG ID and `createdAt`.
 * @param {object[]} items
 * @param {object} source
 * @returns {object | null}
 */
export function duplicateWorkspaceItem(items, source) {
  if (!source || source.type === ITEM_TYPES.FOLDER) return null;
  const now = Date.now();
  const prefix = source.type === ITEM_TYPES.FILE ? 'fil' : source.type === ITEM_TYPES.LINK ? 'lnk' : 'vid';
  const clone = {
    ...source,
    id: generateSecureId(prefix),
    name: `${source.name} (Copy)`,
    order: getNextFirstOrder(items, source.parentId),
    createdAt: now,
    updatedAt: now,
  };
  delete clone.deletedAt;
  if (Array.isArray(source.tags)) clone.tags = [...source.tags];
  if (source.type === ITEM_TYPES.PLAYLIST && Array.isArray(source.episodes)) {
    clone.episodes = source.episodes
      .filter((ep) => ep.storage !== 'idb')
      .map((ep) => ({ ...ep, id: generateSecureId('ep') }));
  }
  return clone;
}

/**
 * Build a portable, versioned JSON workspace backup payload.
 */
export function buildBackupExport(items, dismissedCatalogIds = [], purgedIds = {}) {
  return {
    app: APP_CONFIG.appName,
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
    itemCount: items.length,
    dismissedCatalogIds: Array.isArray(dismissedCatalogIds) ? dismissedCatalogIds : [],
    purgedIds: sanitizePurgedIds(purgedIds),
    items,
  };
}

/**
 * Parse and strictly sanitize a workspace backup JSON object or string.
 * @param {string | object} jsonInput
 * @returns {{ items: object[], dismissedCatalogIds: string[], purgedIds: Record<string, number> }}
 */
export function parseBackupImport(jsonInput) {
  let parsed;
  if (typeof jsonInput === 'string') {
    try {
      parsed = JSON.parse(jsonInput);
    } catch {
      throw new Error('Invalid JSON file. Please select a valid Folio workspace backup.');
    }
  } else if (jsonInput && typeof jsonInput === 'object') {
    parsed = jsonInput;
  } else {
    throw new Error('Invalid backup input.');
  }

  const rawItems = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
      ? parsed.items
      : null;

  if (!rawItems) {
    throw new Error('Backup file does not contain a valid items array.');
  }

  const sanitized = sanitizeItemsList(rawItems);
  const dismissedCatalogIds = Array.isArray(parsed?.dismissedCatalogIds)
    ? parsed.dismissedCatalogIds.filter((x) => typeof x === 'string' && x.trim())
    : [];
  const purgedIds = sanitizePurgedIds(parsed?.purgedIds);

  return { items: sanitized, dismissedCatalogIds, purgedIds };
}
