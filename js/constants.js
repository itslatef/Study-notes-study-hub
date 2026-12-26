/**
 * Core domain constants: curated archival palette, discipline emblems,
 * item types, navigation views, sort modes, sync providers, and catalog aliases.
 */

export const ITEM_TYPES = Object.freeze({
  FOLDER: 'folder',
  FILE: 'file',
  LINK: 'link',
  PLAYLIST: 'playlist',
});

export const VALID_ITEM_TYPES = new Set(Object.values(ITEM_TYPES));

export const TRASH_VIEW_ID = '__TRASH__';
export const STARRED_VIEW_ID = '__STARRED__';
export const RECENT_VIEW_ID = '__RECENT__';

export const SPECIAL_VIEW_IDS = new Set([
  TRASH_VIEW_ID,
  STARRED_VIEW_ID,
  RECENT_VIEW_ID,
]);

export const SORT_MODES = Object.freeze({
  MANUAL: 'manual',
  UPDATED: 'updated',
  CREATED: 'created',
  NAME: 'name',
});

export const SYNC_PROVIDERS = Object.freeze({
  CLOUD: 'cloud',
  NTFY: 'cloud', // Seamless migration alias (ntfy.sh blocks cross-origin browser writes with 40399)
  GITHUB: 'github',
  FIREBASE: 'firebase',
  CUSTOM: 'custom',
});

/**
 * Curated Archival Mineral Palette — formal, desaturated, timeless tones
 * designed for obsidian dark and warm alabaster light surfaces.
 */
export const FOLDER_COLORS = Object.freeze([
  { name: 'Antique Brass', hex: '#c8a464', deep: '#96743b' },
  { name: 'Slate Cobalt', hex: '#527ab8', deep: '#35568a' },
  { name: 'Petrol Teal', hex: '#3e8e8b', deep: '#286664' },
  { name: 'Terracotta Clay', hex: '#c26a56', deep: '#934838' },
  { name: 'Steel Indigo', hex: '#6c72b8', deep: '#4a4f8c' },
  { name: 'Forest Pine', hex: '#4a8c6c', deep: '#31654c' },
  { name: 'Burgundy Plum', hex: '#9e5874', deep: '#723a51' },
  { name: 'Sage Olive', hex: '#7c8f54', deep: '#59693a' },
  { name: 'Warm Umber', hex: '#8f6b56', deep: '#684b3a' },
  { name: 'Graphite Slate', hex: '#6b7280', deep: '#4b5563' },
]);

/**
 * Legacy neon palette refinement map: preserves stored hex in user data while
 * presenting garish historical colors with architectural restraint in the UI.
 */
const LEGACY_COLOR_REFINEMENT = Object.freeze({
  '#ff5733': '#c26a56',
  '#eab308': '#c8a464',
  '#f59e0b': '#c68d4a',
  '#ec4899': '#a85a7c',
  '#84cc16': '#6c8f4e',
  '#0ea5e9': '#4d87b8',
  '#a855f7': '#856bb8',
  '#14b8a6': '#3e8e8b',
  '#6366f1': '#6c72b8',
  '#8d5b4c': '#8f6b56',
});

/**
 * Return refined display accent hex for a folder color without altering stored data.
 * @param {string} hex
 * @returns {string}
 */
export function resolveDisplayColor(hex) {
  const key = String(hex || '').toLowerCase();
  return LEGACY_COLOR_REFINEMENT[key] || (key && /^#[0-9a-f]{6}$/.test(key) ? key : '#c8a464');
}

/**
 * Curated Folder Emblems — crisp vector SVG discipline marks (`svg:<name>`)
 * plus formal mathematical/typographic glyphs. Zero cartoonish OS emojis.
 */
export const FOLDER_ICONS = Object.freeze([
  '',
  'svg:book-open',
  'svg:sigma',
  'svg:code-2',
  'svg:database',
  'svg:cpu',
  'svg:atom',
  'svg:flask',
  'svg:scale',
  'svg:compass',
  'svg:terminal',
  'svg:bar-chart',
  'svg:network',
  'svg:shield',
  'svg:layers',
  'svg:globe',
  'svg:briefcase',
  'svg:calculator',
  'svg:pen-tool',
  '∑', '∫', '∏', '√', '∞', '∂', '∇', '∆',
  'λ', 'π', 'Ω', 'α', 'β', 'γ', 'σ', 'μ',
  '∀', '∃', '∈', '⊂', '⊕', '⊥', '</>', '{ }',
]);

// Supports both historical spelling ('datenbaksysteme ii') and standard German ('datenbanksysteme ii')
export const CATALOG_SUBJECT_ALIASES = Object.freeze({
  'dbs2': 'datenbaksysteme ii',
  'dbs 2': 'datenbaksysteme ii',
  'datenbaksysteme 2': 'datenbaksysteme ii',
  'datenbaksysteme ii': 'datenbaksysteme ii',
  'datenbanksysteme 2': 'datenbaksysteme ii',
  'datenbanksysteme ii': 'datenbaksysteme ii',
  'mathe3': 'mathe 3',
  'mathe 3': 'mathe 3',
  'mathematik 3': 'mathe 3',
  'gdi': 'gdi',
});

export const PLAYBACK_SPEEDS = Object.freeze([0.75, 1, 1.25, 1.5, 1.75, 2]);
