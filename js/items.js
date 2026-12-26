/**
 * Pure domain logic for items, folders, ordering, trash retention, filtering,
 * cycle-safe traversal, HTML auto-title extraction, and workspace backup import/export.
 */
import { APP_CONFIG } from './config.js';
import { ITEM_TYPES, TRASH_VIEW_ID } from './constants.js';
import {
  generateSecureId,
  sanitizeColor,
  sanitizeItemsList,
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
 * Format timestamp in consistent en-US short format (Rule 9).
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
 * Compare two sibling items using user's manual custom order (Rule 11).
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
 * Compute `order` for a newly created item so it appears FIRST in its folder (Rule 11).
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
  siblings.forEach((item, idx) => {
    item.order = idx;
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
  siblings.forEach((it, i) => {
    it.order = i;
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
 * Consistent type metadata for cards, trash, delete prompts, and list view.
 * Fixes playlist items being mislabeled as "HTML".
 */
export function getItemTypeMeta(type) {
  switch (type) {
    case ITEM_TYPES.FOLDER:
      return { badge: 'FOLDER', singular: 'folder (and all items inside it)', shortLabel: 'Folder', icon: 'folder', tone: 'amber' };
    case ITEM_TYPES.PLAYLIST:
      return { badge: 'VIDEOS', singular: 'video series', shortLabel: 'Video Series', icon: 'play-circle', tone: 'purple' };
    case ITEM_TYPES.LINK:
      return { badge: 'LINK', singular: 'link', shortLabel: 'Link', icon: 'external-link', tone: 'emerald' };
    case ITEM_TYPES.FILE:
    default:
      return { badge: 'HTML', singular: 'HTML note', shortLabel: 'HTML Note', icon: 'file-code-2', tone: 'sky' };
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
 * Merge local unsynced mutations with remote snapshot (only invoked when `hasPendingPush === true`).
 * Preserves the newer version per item ID and respects explicit permanent dismissals.
 */
export function mergeItemLists(localItems, remoteItems, dismissedIds = []) {
  const dismissedSet = new Set(dismissedIds || []);
  const byId = new Map();

  for (const item of remoteItems || []) {
    if (!dismissedSet.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  for (const item of localItems || []) {
    if (dismissedSet.has(item.id)) continue;
    const existing = byId.get(item.id);
    if (!existing || (item.updatedAt || 0) >= (existing.updatedAt || 0)) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values());
}

/**
 * Filter items for the current folder, Trash view, search query, and type chip filter.
 * Null-safe and searches playlist episode titles as well.
 */
export function filterVisibleItems(items, { currentFolderId, searchQuery = '', typeFilter = 'all' }) {
  const isTrash = currentFolderId === TRASH_VIEW_ID;
  const query = String(searchQuery || '').trim().toLowerCase();

  // Build active folder lookup so orphaned items (whose parent no longer exists) remain accessible at Root
  const activeFolderIds = new Set(
    items.filter((i) => !i.deletedAt && i.type === ITEM_TYPES.FOLDER).map((i) => i.id)
  );

  const matchesQuery = (item) => {
    if (!query) return true;
    const name = String(item.name || '').toLowerCase();
    if (name.includes(query)) return true;
    if (item.icon && String(item.icon).toLowerCase().includes(query)) return true;
    if (item.url && String(item.url).toLowerCase().includes(query)) return true;
    if (item.type === ITEM_TYPES.PLAYLIST && Array.isArray(item.episodes)) {
      return item.episodes.some((ep) => String(ep.title || '').toLowerCase().includes(query));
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

    if (query) {
      return matchesQuery(item);
    }

    if (currentFolderId === null) {
      // Root displays root items + any orphaned active items whose parent vanished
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

/**
 * Construct a new Folder item with preserved `createdAt` and first-position `order`.
 */
export function createFolderItem(items, { parentId, name, color, icon }) {
  const now = Date.now();
  const safeParent = parentId === TRASH_VIEW_ID ? null : parentId;
  return {
    id: generateSecureId('fld'),
    parentId: safeParent,
    type: ITEM_TYPES.FOLDER,
    name: String(name || 'New Folder').trim(),
    color: sanitizeColor(color, '#ff5733'),
    icon: typeof icon === 'string' ? icon : '',
    htmlContent: '',
    order: getNextFirstOrder(items, safeParent),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Construct a new HTML File item with preserved `createdAt` and first-position `order`.
 */
export function createFileItem(items, { parentId, name, htmlContent }) {
  const now = Date.now();
  const safeParent = parentId === TRASH_VIEW_ID ? null : parentId;
  return {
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
}

/**
 * Construct a new Link item with preserved `createdAt` and first-position `order`.
 */
export function createLinkItem(items, { parentId, name, url }) {
  const now = Date.now();
  const safeParent = parentId === TRASH_VIEW_ID ? null : parentId;
  return {
    id: generateSecureId('lnk'),
    parentId: safeParent,
    type: ITEM_TYPES.LINK,
    name: String(name || url).trim(),
    url,
    order: getNextFirstOrder(items, safeParent),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Construct a new Video Series (Playlist) item with preserved `createdAt` and first-position `order`.
 */
export function createPlaylistItem(items, { parentId, name }) {
  const now = Date.now();
  const safeParent = parentId === TRASH_VIEW_ID ? null : parentId;
  return {
    id: generateSecureId('vid'),
    parentId: safeParent,
    type: ITEM_TYPES.PLAYLIST,
    name: String(name || 'Lecture Videos').trim(),
    episodes: [],
    order: getNextFirstOrder(items, safeParent),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Build a portable, versioned JSON workspace backup payload.
 */
export function buildBackupExport(items, dismissedCatalogIds = []) {
  return {
    app: APP_CONFIG.appName,
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    itemCount: items.length,
    dismissedCatalogIds: Array.isArray(dismissedCatalogIds) ? dismissedCatalogIds : [],
    items,
  };
}

/**
 * Parse and strictly sanitize a workspace backup JSON file.
 * @param {string} jsonText
 * @returns {{ items: object[], dismissedCatalogIds: string[] }}
 */
export function parseBackupImport(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid JSON file. Please select a valid Study Notes backup.');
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

  return { items: sanitized, dismissedCatalogIds };
}
