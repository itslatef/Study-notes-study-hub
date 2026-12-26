/**
 * Security primitives: HTML/attribute escaping, strict URL/color validation,
 * payload byte limits, prototype-pollution immunity, CSPRNG IDs,
 * and remote workspace schema sanitization with cycle protection.
 */
import { VALID_ITEM_TYPES, ITEM_TYPES } from './constants.js';
import { APP_CONFIG } from './config.js';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const DANGEROUS_SCHEME_RE = /^\s*(javascript|data|vbscript|file|blob):/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const GIST_ID_RE = /^[a-fA-F0-9]{16,64}$/;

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
 * Validate optional Custom REST / WebDAV sync endpoint (HTTPS, or localhost HTTP for self-hosted dev).
 * @param {unknown} url
 * @returns {string | null}
 */
export function sanitizeCustomSyncUrl(url) {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isLocalDev =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (parsed.protocol !== 'https:' && !isLocalDev) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Validate optional GitHub Gist ID (hex string).
 * @param {unknown} id
 * @returns {string | null}
 */
export function sanitizeGistId(id) {
  if (typeof id !== 'string') return null;
  const trimmed = id.trim();
  if (!trimmed) return '';
  return GIST_ID_RE.test(trimmed) ? trimmed : null;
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
 * Safely read a fetch Response text enforcing a strict byte-size ceiling before JSON.parse.
 * Prevents OOM / DoS from oversized payloads on shared/public relays.
 * @param {Response} response
 * @param {number} [maxBytes=APP_CONFIG.maxNtfyAttachmentBytes]
 * @returns {Promise<string>}
 */
export async function readResponseTextWithLimit(response, maxBytes = APP_CONFIG.maxNtfyAttachmentBytes) {
  const lenHeader = response.headers?.get?.('content-length');
  if (lenHeader) {
    const parsedLen = Number(lenHeader);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      throw new Error(`Remote payload exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`);
    }
  }
  const text = await response.text();
  const actualBytes = new TextEncoder().encode(text).byteLength;
  if (actualBytes > maxBytes) {
    throw new Error(`Remote payload exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`);
  }
  return text;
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
 * Evaluate sync room key entropy for the Security Posture panel.
 * @param {string} syncKey
 * @returns {{ level: 'strong'|'fair'|'weak', label: string }}
 */
export function evaluateRoomKeyEntropy(syncKey) {
  const s = String(syncKey || '').trim();
  if (/^sn-[a-f0-9]{32,}$/i.test(s) || (s.length >= 28 && /[a-z]/i.test(s) && /\d/.test(s))) {
    return { level: 'strong', label: 'High-entropy private room identifier' };
  }
  if (s.length >= 16) {
    return { level: 'fair', label: 'Named room key — enable E2EE for confidentiality' };
  }
  return { level: 'weak', label: 'Short room key — generate a 128-bit key or enable E2EE' };
}

/**
 * Sanitize optional item tags array.
 * @param {unknown} rawTags
 * @returns {string[]}
 */
export function sanitizeTags(rawTags) {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set();
  const out = [];
  for (const t of rawTags) {
    if (typeof t !== 'string') continue;
    const clean = t.trim().replace(/\s+/g, ' ').slice(0, 32);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(clean);
      if (out.length >= 10) break;
    }
  }
  return out;
}

/**
 * Sanitize optional timestamped video bookmarks array on an episode.
 * @param {unknown} rawBookmarks
 * @returns {Array<{ id: string, timeSec: number, note: string }>}
 */
export function sanitizeBookmarks(rawBookmarks) {
  if (!Array.isArray(rawBookmarks)) return [];
  const seen = new Set();
  const out = [];
  for (const b of rawBookmarks) {
    if (!b || typeof b !== 'object') continue;
    const timeSec = Number(b.timeSec);
    if (!Number.isFinite(timeSec) || timeSec < 0 || timeSec > 86400) continue;
    const id = typeof b.id === 'string' && b.id.trim()
      ? b.id.trim().slice(0, 120)
      : generateSecureId('bm');
    if (seen.has(id)) continue;
    seen.add(id);
    const note = typeof b.note === 'string' && b.note.trim()
      ? b.note.trim().slice(0, 240)
      : 'Bookmark';
    out.push({ id, timeSec: Math.floor(timeSec), note });
    if (out.length >= 100) break;
  }
  out.sort((a, b) => a.timeSec - b.timeSec);
  return out;
}

/**
 * Sanitize permanent-deletion tombstones map (`{ [itemId]: purgedAtMs }`).
 * Protects against prototype pollution and automatically prunes expired entries.
 * @param {unknown} raw
 * @param {number} [now=Date.now()]
 * @returns {Record<string, number>}
 */
export function sanitizePurgedIds(raw, now = Date.now()) {
  const out = Object.create(null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = Object.entries(raw);
  let count = 0;
  for (const [k, v] of entries) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    if (typeof k !== 'string' || !k.trim() || k.length > 180) continue;
    const ts = Number(v);
    if (!Number.isFinite(ts) || ts <= 0) continue;
    if (now - ts > APP_CONFIG.tombstoneRetentionMs) continue;
    out[k.trim()] = ts;
    count++;
    if (count >= 2000) break;
  }
  return { ...out };
}

/**
 * Sanitize a single playlist episode entry (preserving watch progress & bookmarks).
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

  // Optional watch progress & study bookmarks
  if (Number.isFinite(Number(raw.watchedSec)) && Number(raw.watchedSec) >= 0) {
    ep.watchedSec = Math.floor(Number(raw.watchedSec));
  }
  if (Number.isFinite(Number(raw.durationSec)) && Number(raw.durationSec) > 0) {
    ep.durationSec = Math.floor(Number(raw.durationSec));
  }
  if (raw.completed === true) {
    ep.completed = true;
  }
  const bookmarks = sanitizeBookmarks(raw.bookmarks);
  if (bookmarks.length > 0) {
    ep.bookmarks = bookmarks;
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
  if (FORBIDDEN_KEYS.has(id)) return null;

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
  const lastOpenedAt = Number.isFinite(Number(raw.lastOpenedAt)) && Number(raw.lastOpenedAt) > 0
    ? Number(raw.lastOpenedAt)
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
  if (lastOpenedAt !== undefined) clean.lastOpenedAt = lastOpenedAt;
  if (order !== undefined) clean.order = order;
  if (raw.pinned === true) clean.pinned = true;

  const tags = sanitizeTags(raw.tags);
  if (tags.length > 0) clean.tags = tags;

  if (raw.type === ITEM_TYPES.FOLDER) {
    clean.color = sanitizeColor(raw.color, '#ff5733');
    clean.icon = typeof raw.icon === 'string' ? raw.icon.slice(0, 32) : '';
    clean.htmlContent = '';
  } else if (raw.type === ITEM_TYPES.FILE) {
    clean.color = '';
    clean.icon = '';
    const html = typeof raw.htmlContent === 'string' ? raw.htmlContent : '';
    clean.htmlContent = html.length > APP_CONFIG.maxHtmlNoteBytes
      ? html.slice(0, APP_CONFIG.maxHtmlNoteBytes)
      : html;
    if (raw.noteFormat === 'markdown' && typeof raw.markdownContent === 'string') {
      clean.noteFormat = 'markdown';
      clean.markdownContent = raw.markdownContent.length > APP_CONFIG.maxHtmlNoteBytes
        ? raw.markdownContent.slice(0, APP_CONFIG.maxHtmlNoteBytes)
        : raw.markdownContent;
    }
  } else if (raw.type === ITEM_TYPES.LINK) {
    const safeUrl = sanitizeHttpUrl(raw.url);
    if (!safeUrl) return null;
    clean.url = safeUrl;
  } else if (raw.type === ITEM_TYPES.PLAYLIST) {
    const rawEps = Array.isArray(raw.episodes) ? raw.episodes : [];
    const seenEpIds = new Set();
    clean.episodes = [];
    rawEps.forEach((ep, idx) => {
      if (clean.episodes.length >= 500) return;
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
 * Sanitize an entire array of items: deduplicates by ID, enforces item cap,
 * and breaks any parentId cycles.
 * @param {unknown} rawItems
 * @returns {object[]}
 */
export function sanitizeItemsList(rawItems) {
  if (!Array.isArray(rawItems)) return [];

  const byId = new Map();
  for (const raw of rawItems) {
    if (byId.size >= APP_CONFIG.maxItemsLimit) break;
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
