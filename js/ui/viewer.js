/**
 * Isolated Fullscreen HTML / Markdown Document Viewer.
 * Security:
 * - Strictly omits `allow-same-origin` so user HTML notes can run interactive JS/KaTeX/Canvas
 *   while having ZERO access to parent localStorage, IndexedDB, vault keys, cookies, or DOM.
 * - Discreet bottom-left floating dock for Close, Edit, Print / Save PDF, and Download.
 */
import { ITEM_TYPES } from '../constants.js';
import { state, pushHistoryState, saveNavPosition } from '../state.js';
import { persistLocalSnapshot } from '../sync.js';

export function openViewer(fileId, fromHistory = false) {
  const file = state.items.find((i) => i.id === fileId && i.type === ITEM_TYPES.FILE && !i.deletedAt);
  if (!file) return;

  state.viewingFileId = fileId;
  state.openMenuFileId = null;

  // Record recent activity timestamp locally without forcing a noisy cloud push
  file.lastOpenedAt = Date.now();
  persistLocalSnapshot().catch(() => {});

  const overlay = document.getElementById('viewerOverlay');
  const iframe = document.getElementById('viewerIframe');
  const titleEl = document.getElementById('viewerFileTitle');
  if (!overlay || !iframe) return;

  if (titleEl) titleEl.textContent = file.name;
  iframe.srcdoc = file.htmlContent || '';
  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden', 'false');

  if (!fromHistory) {
    pushHistoryState();
  }
}

export function closeViewerDom() {
  const overlay = document.getElementById('viewerOverlay');
  const iframe = document.getElementById('viewerIframe');
  if (iframe) iframe.srcdoc = '';
  if (overlay) {
    overlay.classList.add('hidden');
    overlay.setAttribute('aria-hidden', 'true');
  }
  state.viewingFileId = null;
  saveNavPosition();
}

export function closeViewer() {
  if (state.viewingFileId) {
    if (history.state && history.state.fileId === state.viewingFileId) {
      history.back();
    } else {
      closeViewerDom();
    }
  } else {
    closeViewerDom();
  }
}

/**
 * Print or Save as PDF via an isolated print window (works cleanly with sandboxed viewer).
 */
export function printActiveNote() {
  if (!state.viewingFileId) return;
  const file = state.items.find((i) => i.id === state.viewingFileId && i.type === ITEM_TYPES.FILE);
  if (!file) return;

  const iframe = document.getElementById('viewerIframe');
  try {
    if (iframe && iframe.contentWindow) {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
      return;
    }
  } catch {
    // Fallback below if cross-origin sandbox blocks direct contentWindow.print()
  }

  const blob = new Blob([file.htmlContent || ''], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank', 'noopener,noreferrer');
  if (win) {
    setTimeout(() => {
      try {
        win.print();
      } catch {
        // User can print directly from opened tab
      }
    }, 450);
  }
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

/**
 * Trigger a clean local `.html` (or `.md` if Markdown note) download of the active document.
 */
export function downloadActiveHtmlNote() {
  if (!state.viewingFileId) return;
  const file = state.items.find((i) => i.id === state.viewingFileId && i.type === ITEM_TYPES.FILE);
  if (!file) return;

  const safeFileName = (file.name || 'folio-document')
    .replace(/[^a-zA-Z0-9._-\s]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 80) || 'folio-document';

  const blob = new Blob([file.htmlContent || ''], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeFileName.endsWith('.html') ? safeFileName : `${safeFileName}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
