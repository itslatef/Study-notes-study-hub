/**
 * Core domain constants: palette, folder symbols, item types, and catalog aliases.
 */

export const ITEM_TYPES = Object.freeze({
  FOLDER: 'folder',
  FILE: 'file',
  LINK: 'link',
  PLAYLIST: 'playlist',
});

export const VALID_ITEM_TYPES = new Set(Object.values(ITEM_TYPES));

export const TRASH_VIEW_ID = '__TRASH__';

export const FOLDER_COLORS = Object.freeze([
  { name: 'Sunflower', hex: '#eab308', deep: '#ca8a04' },
  { name: 'Coral Red', hex: '#ff5733', deep: '#d9381e' },
  { name: 'Hot Pink', hex: '#ec4899', deep: '#be185d' },
  { name: 'Amber Gold', hex: '#f59e0b', deep: '#b45309' },
  { name: 'Lime Leaf', hex: '#84cc16', deep: '#4d7c0f' },
  { name: 'Sky Blue', hex: '#0ea5e9', deep: '#0369a1' },
  { name: 'Royal Purple', hex: '#a855f7', deep: '#7e22ce' },
  { name: 'Warm Mocha', hex: '#8d5b4c', deep: '#5c382e' },
  { name: 'Ocean Teal', hex: '#14b8a6', deep: '#0f766e' },
  { name: 'Deep Indigo', hex: '#6366f1', deep: '#4338ca' },
]);

export const FOLDER_ICONS = Object.freeze([
  '', '</>', '{ }', '[ ]', '()', '=>', '!=', '&&', '||', '01', '10',
  '∑', '∫', '∏', '√', '∞', '≈', '≠', '≤', '≥', '±', '×÷+', '∂', '∆', '∇',
  'λ', 'π', 'θ', 'Ω', 'μ', 'σ', 'α', 'β', 'γ', '∈', '∉', '⊂', '∪', '∩',
  '∀', '∃', '⊢', '⊨', '⊕', '⊗', '⊥', '∠',
  '💻', '🖥️', '⌨️', '🖱️', '🌐', '📡', '🔌', '🔋', '💾', '🗄️',
  '📊', '📈', '📉', '📋', '📁', '📂', '🗂️', '📄', '📑', '🔖',
  '📐', '📏', '🧮', '🔬', '🔭', '🧪', '🧬', '⚛️', '⚡', '🧲',
  '⚙️', '🔧', '🛠️', '🧱', '⛓️', '🔒', '🔓', '🔑', '🛡️', '🐛',
  '🤖', '🧠', '💡', '🎓', '📚', '📖', '✏️', '📝', '🎯',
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
