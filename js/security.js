/**
 * Security primitives: HTML/attribute escaping, strict URL/color validation,
 * CSPRNG IDs, and remote workspace schema sanitization with cycle protection.
 */
import { VALID_ITEM_TYPES, ITEM_TYPES } from './constants.js';
import { APP_CONFIG } from './config.js';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const DANGEROUS_SCHEME_RE = /^\s*(javascript|data|vbscript|file|blob):/i;

/**
 * Pure string HTML text escaping (safe, fast, DOM-independent).
 * @param {unknown} str
 * @returns {string}
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Strict HTML attribute value escaping (including single quotes and backticks).
 * @param {unknown} str
 * @returns {string}
 */
export function escapeAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/`/g, '&#96;');
}

/**
 * Strip `<script>` blocks from HTML before placing inside `sandbox=""` card thumbnails.
 * Keeps `sandbox=""` as defense-in-depth while preventing noisy browser console messages.
 * @param {string} html
 * @returns {string}
 */
export function stripScriptsForPreview(html) {
  return String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '');
}

/**
 * Validate a 6-digit hex CSS color string to prevent style/attribute injection.
 * @param {unknown} color
 * @param {string} [fallback='#ff5733']
 * @returns {string}
 */
export function sanitizeColor(color, fallback = '#ff5733') {
  if (typeof color === 'string') {
    const trimmed = color.trim();
    if (HEX_COLOR_RE.test(trimmed)) return trimmed.toLowerCase();
  }
  return fallback;
}

/**
 * Verify that a URL uses an explicit safe http: or https: protocol.
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
export function isSafeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Return normalized http/https URL or null if unsafe/malformed.
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function sanitizeHttpUrl(rawUrl) {
  if (!isSafeHttpUrl(rawUrl)) return null;
  try {
    return new URL(String(rawUrl).trim()).href;
  } catch {
    return null;
  }
}

/**
 * Normalize user-entered link URLs: blocks dangerous schemes, auto-prepends https://.
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function normalizeUserUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || DANGEROUS_SCHEME_RE.test(trimmed)) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return sanitizeHttpUrl(withScheme);
}

/**
 * Verify that an ntfy.sh attachment URL belongs to the trusted ntfy origin (HTTPS only).
 * Prevents SSRF / tracking / rogue snapshot fetches from spoofed messages.
 * @param {unknown} url
 * @param {string} [expectedOrigin=APP_CONFIG.ntfyOrigin]
 * @returns {boolean}
 */
export function isSafeNtfyAttachmentUrl(url, expectedOrigin = APP_CONFIG.ntfyOrigin) {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    const expected = new URL(expectedOrigin);
    return parsed.protocol === 'https:' && parsed.origin === expected.origin;
  } catch {
    return false;
  }
}

/**
 * Validate optional Firebase Realtime DB URL (must be HTTPS).
 * @param {unknown} url
 * @returns {string | null}
 */
export function sanitizeFirebaseUrl(url) {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * Validate Google Apps Script Web App URL before transmitting gdriveSecret.
 * @param {unknown} url
 * @returns {string | null}
 */
export function sanitizeGdriveUrl(url) {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const allowedHost =
      parsed.hostname === 'script.google.com' ||
      parsed.hostname === 'script.googleusercontent.com';
    if (parsed.protocol !== 'https:' || !allowedHost) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Generate a collision-resistant ID using Web Crypto CSPRNG.
 * @param {string} [prefix='id']
 * @returns {string}
 */
export function generateSecureId(prefix = 'id') {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${Date.now().toString(36)}-${hex.slice(0, 10)}`;
}

/**
 * Generate a high-entropy 128-bit private Cloud Sync Room key.
 * @returns {string}
 */
export function generatePrivateSyncKey() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `sn-${hex}`;
}

/**
 * Sanitize a single playlist episode entry.
 * @param {unknown} raw
 * @param {number} fallbackIdx
 * @returns {object | null}
 */
export function sanitizeEpisode(raw, fallbackIdx = 1) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim().slice(0, 180)
    : generateSecureId('ep');
  const title = typeof raw.title === 'string' && raw.title.trim()
    ? raw.title.trim().slice(0, 300)
    : `Episode ${fallbackIdx}`;
  const storage = ['url', 'gdrive', 'idb'].includes(raw.storage) ? raw.storage : 'url';
  const number = Number.isFinite(Number(raw.number)) ? Number(raw.number) : fallbackIdx;

  const ep = { id, number, title, storage };
  if (typeof raw.fileName === 'string' && raw.fileName.trim()) {
    ep.fileName = raw.fileName.trim().slice(0, 300);
  }
  if (typeof raw.driveFileId === 'string' && raw.driveFileId.trim()) {
    ep.driveFileId = raw.driveFileId.trim().slice(0, 200);
  }
  if (storage !== 'idb') {
    const safeUrl = sanitizeHttpUrl(raw.url);
    if (!safeUrl) return null;
    ep.url = safeUrl;
  } else if (raw.url && isSafeHttpUrl(raw.url)) {
    ep.url = sanitizeHttpUrl(raw.url);
  }
  return ep;
}

/**
 * Validate and sanitize an untrusted workspace item from local storage or remote cloud sync.
 * Preserves all legitimate user fields while neutralizing malformed or dangerous payloads.
 * @param {unknown} raw
 * @returns {object | null}
 */
export function sanitizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!VALID_ITEM_TYPES.has(raw.type)) return null;
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null;

  const id = raw.id.trim().slice(0, 180);
  const parentId = typeof raw.parentId === 'string' && raw.parentId.trim() && raw.parentId.trim() !== id
    ? raw.parentId.trim().slice(0, 180)
    : null;
  const name = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim().slice(0, 300)
    : 'Untitled';

  const now = Date.now();
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0
    ? Number(raw.updatedAt)
    : now;
  const createdAt = Number.isFinite(Number(raw.createdAt)) && Number(raw.createdAt) > 0
    ? Number(raw.createdAt)
    : undefined;
  const deletedAt = Number.isFinite(Number(raw.deletedAt)) && Number(raw.deletedAt) > 0
    ? Number(raw.deletedAt)
    : undefined;
  const order = typeof raw.order === 'number' && Number.isFinite(raw.order) ? raw.order : undefined;

  const clean = {
    id,
    parentId,
    type: raw.type,
    name,
    updatedAt,
  };
  if (createdAt !== undefined) clean.createdAt = createdAt;
  if (deletedAt !== undefined) clean.deletedAt = deletedAt;
  if (order !== undefined) clean.order = order;

  if (raw.type === ITEM_TYPES.FOLDER) {
    clean.color = sanitizeColor(raw.color, '#ff5733');
    clean.icon = typeof raw.icon === 'string' ? raw.icon.slice(0, 16) : '';
    clean.htmlContent = '';
  } else if (raw.type === ITEM_TYPES.FILE) {
    clean.color = '';
    clean.icon = '';
    clean.htmlContent = typeof raw.htmlContent === 'string' ? raw.htmlContent : '';
  } else if (raw.type === ITEM_TYPES.LINK) {
    const safeUrl = sanitizeHttpUrl(raw.url);
    if (!safeUrl) return null;
    clean.url = safeUrl;
  } else if (raw.type === ITEM_TYPES.PLAYLIST) {
    const rawEps = Array.isArray(raw.episodes) ? raw.episodes : [];
    const seenEpIds = new Set();
    clean.episodes = [];
    rawEps.forEach((ep, idx) => {
      const sanitized = sanitizeEpisode(ep, idx + 1);
      if (sanitized && !seenEpIds.has(sanitized.id)) {
        seenEpIds.add(sanitized.id);
        clean.episodes.push(sanitized);
      }
    });
  }

  return clean;
}

/**
 * Sanitize an entire array of items: deduplicates by ID and breaks any parentId cycles.
 * @param {unknown} rawItems
 * @returns {object[]}
 */
export function sanitizeItemsList(rawItems) {
  if (!Array.isArray(rawItems)) return [];

  const byId = new Map();
  for (const raw of rawItems) {
    const item = sanitizeItem(raw);
    if (!item) continue;
    const prev = byId.get(item.id);
    if (!prev || (item.updatedAt || 0) >= (prev.updatedAt || 0)) {
      byId.set(item.id, item);
    }
  }

  const items = Array.from(byId.values());

  // Break any circular folder references so tree rendering/recursion can never stack-overflow
  for (const item of items) {
    if (!item.parentId) continue;
    const visited = new Set([item.id]);
    let curr = item.parentId;
    let cyclic = false;
    while (curr) {
      if (visited.has(curr)) {
        cyclic = true;
        break;
      }
      visited.add(curr);
      const parent = byId.get(curr);
      if (!parent || parent.type !== ITEM_TYPES.FOLDER) break;
      curr = parent.parentId;
    }
    if (cyclic) {
      item.parentId = null;
    }
  }

  return items;
}
