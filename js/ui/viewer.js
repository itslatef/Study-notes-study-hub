/**
 * Isolated Fullscreen HTML Lesson Viewer.
 * Security:
 * - Strictly removes `allow-same-origin` so user HTML notes can execute interactive JS/KaTeX/MathJax
 *   while having ZERO access to parent localStorage, IndexedDB, cookies, or DOM.
 * - Includes discreet floating pill on bottom-left for Close, Quick Edit, and Download .html.
 */
import { ITEM_TYPES } from '../constants.js';
import { state, pushHistoryState, saveNavPosition } from '../state.js';

export function openViewer(fileId, fromHistory = false) {
  const file = state.items.find((i) => i.id === fileId && i.type === ITEM_TYPES.FILE && !i.deletedAt);
  if (!file) return;

  state.viewingFileId = fileId;
  state.openMenuFileId = null;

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
 * Trigger a clean local `.html` file download of the currently viewed note.
 */
export function downloadActiveHtmlNote() {
  if (!state.viewingFileId) return;
  const file = state.items.find((i) => i.id === state.viewingFileId && i.type === ITEM_TYPES.FILE);
  if (!file) return;

  const safeFileName = (file.name || 'study-note')
    .replace(/[^a-zA-Z0-9._-\s]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 80) || 'study-note';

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
