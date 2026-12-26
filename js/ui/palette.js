/**
 * Command Palette (`⌘K` / `Ctrl+K`) with Full-Text Search, Episode Jump, & Quick Actions.
 */
import { ITEM_TYPES } from '../constants.js';
import { state, pushHistoryState, closeModalCleanly } from '../state.js';
import { icon } from '../icons.js';
import { escapeAttr, escapeHtml } from '../security.js';
import {
  extractPlainTextFromHtml,
  findSearchSnippet,
  formatEpisodeDisplayTitle,
  getItemTypeMeta,
} from '../items.js';

let currentEntries = [];
let activeIdx = 0;
let paletteActions = {};

export function registerPaletteActions(actions) {
  paletteActions = { ...paletteActions, ...actions };
}

function buildCommands(query) {
  const allCmds = [
    { id: 'cmd:new-html', title: 'New HTML Document', sub: 'Paste code or import an .html file', icon: 'file-code-2', tone: 'cobalt' },
    { id: 'cmd:new-playlist', title: 'New Video Series', sub: 'Create an ordered video playlist', icon: 'play-circle', tone: 'amethyst' },
    { id: 'cmd:new-folder', title: 'New Folder', sub: 'Organize courses and lessons', icon: 'folder-plus', tone: 'accent' },
    { id: 'cmd:sync', title: 'Sync Now', sub: 'Refresh and save changes to the cloud', icon: 'refresh-cw', tone: 'accent' },
    { id: 'cmd:theme', title: state.theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme', sub: 'Toggle light or dark mode', icon: state.theme === 'dark' ? 'sun' : 'moon', tone: 'accent' },
    { id: 'cmd:settings', title: 'Sync & Backup', sub: 'Sync Code, Password, and Backup', icon: 'cloud', tone: 'accent' },
    ...(state.e2eePassphrase ? [{ id: 'cmd:lock', title: 'Lock Workspace', sub: 'Require your Sync Password to reopen', icon: 'lock', tone: 'accent' }] : []),
  ];
  if (!query) return allCmds;
  return allCmds.filter((c) => `${c.title} ${c.sub}`.toLowerCase().includes(query));
}

function buildWorkspaceMatches(query) {
  const active = state.items.filter((i) => !i.deletedAt);
  const hits = [];

  for (const item of active) {
    const nameMatch = String(item.name || '').toLowerCase().includes(query);
    const tagMatch = Array.isArray(item.tags) && item.tags.some((t) => t.toLowerCase().includes(query));
    const meta = getItemTypeMeta(item.type, item);

    if (!query) {
      if (item.pinned || item.lastOpenedAt) {
        hits.push({
          id: `item:${item.id}`,
          kind: 'item',
          item,
          title: item.name,
          sub: item.pinned ? `Starred · ${meta.shortLabel}` : `Recent · ${meta.shortLabel}`,
          icon: meta.icon,
          tone: meta.tone,
          score: (item.pinned ? 10 : 0) + (item.lastOpenedAt || 0) / 1e12,
        });
      }
      continue;
    }

    if (nameMatch || tagMatch) {
      hits.push({
        id: `item:${item.id}`,
        kind: 'item',
        item,
        title: item.name,
        sub: tagMatch ? `Tag · ${item.tags.join(', ')}` : meta.shortLabel,
        icon: meta.icon,
        tone: meta.tone,
        score: nameMatch ? 50 : 30,
      });
    } else if (item.type === ITEM_TYPES.FILE) {
      const body = item.markdownContent || extractPlainTextFromHtml(item.htmlContent || '');
      if (body.toLowerCase().includes(query)) {
        hits.push({
          id: `item:${item.id}`,
          kind: 'item',
          item,
          title: item.name,
          sub: findSearchSnippet(item, query) || 'Matched inside note content',
          icon: meta.icon,
          tone: meta.tone,
          score: 20,
        });
      }
    }

    // Direct episode jumps with parent folder context!
    if (item.type === ITEM_TYPES.PLAYLIST && Array.isArray(item.episodes)) {
      const parentFld = item.parentId
        ? active.find((f) => f.id === item.parentId && f.type === ITEM_TYPES.FOLDER)
        : null;
      const locLabel = parentFld ? `${parentFld.name} · ${item.name}` : item.name;
      for (const ep of item.episodes) {
        const display = formatEpisodeDisplayTitle(ep.title);
        if (
          String(ep.title || '').toLowerCase().includes(query) ||
          display.toLowerCase().includes(query)
        ) {
          hits.push({
            id: `ep:${item.id}:${ep.id}`,
            kind: 'episode',
            item,
            episode: ep,
            title: display,
            sub: locLabel,
            icon: 'play-circle',
            tone: 'amethyst',
            score: 35,
          });
        }
      }
    }
  }

  return hits.sort((a, b) => b.score - a.score).slice(0, 14);
}

export function renderPaletteResults(rawQuery = '') {
  const listEl = document.getElementById('paletteResults');
  if (!listEl) return;

  const query = String(rawQuery || '').trim().toLowerCase();
  const itemMatches = buildWorkspaceMatches(query);
  const cmdMatches = buildCommands(query);

  currentEntries = [...itemMatches, ...cmdMatches];
  activeIdx = 0;

  if (currentEntries.length === 0) {
    listEl.innerHTML = '<div class="tree-empty">No matching documents, episodes, or actions.</div>';
    return;
  }

  let html = '';
  let idx = 0;

  if (itemMatches.length > 0) {
    html += `<div class="palette-group-lbl">${query ? 'Matching Workspace Items' : 'Starred & Recent'}</div>`;
    for (const entry of itemMatches) {
      html += renderPaletteRow(entry, idx++);
    }
  }
  if (cmdMatches.length > 0) {
    html += '<div class="palette-group-lbl">Actions</div>';
    for (const entry of cmdMatches) {
      html += renderPaletteRow(entry, idx++);
    }
  }

  listEl.innerHTML = html;
}

function renderPaletteRow(entry, index) {
  return `
    <button type="button" role="option" data-palette-idx="${index}" class="palette-row ${index === activeIdx ? 'is-active' : ''}">
      <span class="tree-leaf-icon tree-leaf-icon--${entry.tone === 'brass' ? 'accent' : entry.tone}">${icon(entry.icon, 'icon icon--sm')}</span>
      <div class="palette-row__main">
        <div class="palette-row__title">${escapeHtml(entry.title)}</div>
        <div class="palette-row__sub">${escapeHtml(entry.sub)}</div>
      </div>
    </button>
  `;
}

export function movePaletteSelection(delta) {
  if (currentEntries.length === 0) return;
  activeIdx = (activeIdx + delta + currentEntries.length) % currentEntries.length;
  const rows = document.querySelectorAll('#paletteResults [data-palette-idx]');
  rows.forEach((row) => {
    const isAct = Number(row.getAttribute('data-palette-idx')) === activeIdx;
    row.classList.toggle('is-active', isAct);
    if (isAct) row.scrollIntoView({ block: 'nearest' });
  });
}

export function executePaletteEntry(index = activeIdx) {
  const entry = currentEntries[index];
  if (!entry) return;
  closePaletteModal(true);

  if (entry.kind === 'episode') {
    paletteActions.onOpenEpisode?.(entry.item.id, entry.episode.id);
    return;
  }
  if (entry.kind === 'item') {
    paletteActions.onOpenItem?.(entry.item);
    return;
  }
  paletteActions.onRunCommand?.(entry.id);
}

export function openPaletteModal() {
  const modal = document.getElementById('paletteModal');
  const input = document.getElementById('paletteInput');
  if (!modal || !input) return;
  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
  state.activeModal = 'palette';
  pushHistoryState();
  input.value = '';
  renderPaletteResults('');
  setTimeout(() => input.focus(), 30);
}

export function closePaletteModalDom() {
  const modal = document.getElementById('paletteModal');
  if (modal) {
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
  }
  if (state.activeModal === 'palette') state.activeModal = null;
}

export function closePaletteModal(preferReplace = false) {
  closeModalCleanly('palette', closePaletteModalDom, preferReplace);
}
