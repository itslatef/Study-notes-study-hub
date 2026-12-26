/**
 * Accessible Modal Controllers:
 * - Folder Modal (with live folder preview)
 * - HTML File Modal (with .html import + sandboxed live preview tab)
 * - Link Modal (replaces legacy window.prompt)
 * - Move Modal (cycle-safe folder destination picker)
 * - Cloud Sync, E2EE Security & Backup Modal
 * - E2EE Unlock Modal
 * - Playlist Modal & Episode Modal (Add URL or Edit local/remote episode)
 */
import { FOLDER_COLORS, FOLDER_ICONS, ITEM_TYPES } from '../constants.js';
import { state, pushHistoryState, closeModalCleanly } from '../state.js';
import { icon } from '../icons.js';
import {
  escapeAttr,
  escapeHtml,
  sanitizeColor,
  stripScriptsForPreview,
} from '../security.js';
import { evaluatePassphraseStrength } from '../crypto.js';
import { getStorageEstimate, formatBytes } from '../storage.js';
import {
  extractHtmlTitle,
  getDescendantsIds,
  getSortedEpisodes,
} from '../items.js';

function showModalEl(id, modalName, focusEl) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
  state.activeModal = modalName;
  pushHistoryState();
  if (focusEl) {
    setTimeout(() => focusEl.focus(), 40);
  }
}

function hideModalEl(id, modalName) {
  const modal = document.getElementById(id);
  if (modal) {
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
  }
  if (state.activeModal === modalName) {
    state.activeModal = null;
  }
}

/* ==================== 1. FOLDER MODAL ==================== */
export function renderFolderPickers() {
  const colorGrid = document.getElementById('colorPickerGrid');
  const iconGrid = document.getElementById('iconPickerGrid');
  const previewCard = document.getElementById('folderLivePreview');
  const previewMark = document.getElementById('folderLiveWatermark');
  const previewTitle = document.getElementById('folderLiveTitle');
  const nameInput = document.getElementById('folderNameInput');

  if (colorGrid) {
    colorGrid.innerHTML = FOLDER_COLORS.map((c) => `
      <button
        type="button"
        title="${escapeAttr(c.name)}"
        aria-label="${escapeAttr(c.name)}"
        aria-pressed="${state.selectedColor === c.hex ? 'true' : 'false'}"
        data-pick-color="${escapeAttr(c.hex)}"
        class="swatch-btn ${state.selectedColor === c.hex ? 'selected' : ''}"
        style="background-color: ${escapeAttr(c.hex)}"
      ></button>
    `).join('');
  }

  if (iconGrid) {
    iconGrid.innerHTML = FOLDER_ICONS.map((sym) => {
      const isNone = sym === '';
      return `
        <button
          type="button"
          title="${isNone ? 'No Icon' : escapeAttr(sym)}"
          aria-pressed="${state.selectedIcon === sym ? 'true' : 'false'}"
          data-pick-icon="${escapeAttr(sym)}"
          class="icon-btn ${isNone ? 'icon-btn--none' : ''} ${state.selectedIcon === sym ? 'selected' : ''}"
        >${isNone ? 'None' : escapeHtml(sym)}</button>
      `;
    }).join('');
  }

  if (previewCard) {
    const colorObj = FOLDER_COLORS.find((c) => c.hex === state.selectedColor) || FOLDER_COLORS[1];
    previewCard.style.background = `linear-gradient(145deg, ${colorObj.hex}, ${colorObj.deep})`;
  }
  if (previewMark) {
    previewMark.textContent = state.selectedIcon || '';
  }
  if (previewTitle && nameInput) {
    previewTitle.textContent = nameInput.value.trim() || 'New Study Folder';
  }
}

export function openFolderModal(folderId = null) {
  state.editingFolderId = folderId;
  state.openMenuFileId = null;
  const title = document.getElementById('folderModalTitle');
  const nameInput = document.getElementById('folderNameInput');
  if (!nameInput) return;

  if (folderId) {
    const folder = state.items.find((i) => i.id === folderId && i.type === ITEM_TYPES.FOLDER);
    if (!folder) return;
    if (title) title.textContent = 'Edit Folder';
    nameInput.value = folder.name;
    state.selectedColor = sanitizeColor(folder.color, FOLDER_COLORS[0].hex);
    state.selectedIcon = folder.icon || '';
  } else {
    if (title) title.textContent = 'New Study Folder';
    nameInput.value = '';
    state.selectedColor = FOLDER_COLORS[Math.floor(Math.random() * FOLDER_COLORS.length)].hex;
    state.selectedIcon = '';
  }

  renderFolderPickers();
  showModalEl('folderModal', 'folder', nameInput);
}

export function closeFolderModalDom() {
  state.editingFolderId = null;
  hideModalEl('folderModal', 'folder');
}

export function closeFolderModal(preferReplace = false) {
  closeModalCleanly('folder', closeFolderModalDom, preferReplace);
}

/* ==================== 2. HTML FILE MODAL ==================== */
export function setFileModalTab(tab = 'code') {
  const codeBtn = document.getElementById('fileTabCodeBtn');
  const prevBtn = document.getElementById('fileTabPreviewBtn');
  const codeArea = document.getElementById('htmlCodeInput');
  const previewFrame = document.getElementById('fileLivePreviewIframe');
  if (!codeArea || !previewFrame) return;

  const isPreview = tab === 'preview';
  codeBtn?.classList.toggle('is-active', !isPreview);
  prevBtn?.classList.toggle('is-active', isPreview);
  codeArea.classList.toggle('hidden', isPreview);
  previewFrame.classList.toggle('hidden', !isPreview);

  if (isPreview) {
    // Strictly sandboxed live preview
    previewFrame.srcdoc = stripScriptsForPreview(codeArea.value) || '<p style="font-family:sans-serif;color:#888;padding:24px;">Paste HTML code to preview...</p>';
  } else {
    previewFrame.srcdoc = '';
  }
}

export function openFileModal(fileId = null) {
  state.editingFileId = fileId;
  state.openMenuFileId = null;

  const title = document.getElementById('fileModalTitle');
  const codeInput = document.getElementById('htmlCodeInput');
  const overrideInput = document.getElementById('fileTitleOverrideInput');
  const badge = document.getElementById('detectedTitleBadge');
  if (!codeInput) return;

  setFileModalTab('code');

  if (fileId) {
    const file = state.items.find((i) => i.id === fileId && i.type === ITEM_TYPES.FILE);
    if (!file) return;
    if (title) title.textContent = 'Edit HTML Study Note';
    codeInput.value = file.htmlContent || '';
    const autoName = extractHtmlTitle(file.htmlContent);
    if (badge) badge.textContent = autoName;
    if (overrideInput) overrideInput.value = file.name !== autoName ? file.name : '';
  } else {
    if (title) title.textContent = 'New HTML Study Note';
    codeInput.value = '';
    if (overrideInput) overrideInput.value = '';
    if (badge) badge.textContent = 'Untitled HTML Note';
  }

  showModalEl('fileModal', 'file', codeInput);
}

export function closeFileModalDom() {
  state.editingFileId = null;
  const previewFrame = document.getElementById('fileLivePreviewIframe');
  if (previewFrame) previewFrame.srcdoc = '';
  hideModalEl('fileModal', 'file');
}

export function closeFileModal(preferReplace = false) {
  closeModalCleanly('file', closeFileModalDom, preferReplace);
}

/* ==================== 3. LINK MODAL ==================== */
export function openLinkModal(linkId = null) {
  state.editingLinkId = linkId;
  state.openMenuFileId = null;

  const titleEl = document.getElementById('linkModalTitle');
  const urlInput = document.getElementById('linkUrlInput');
  const nameInput = document.getElementById('linkTitleInput');
  if (!urlInput || !nameInput) return;

  if (linkId) {
    const existing = state.items.find((i) => i.id === linkId && i.type === ITEM_TYPES.LINK);
    if (!existing) return;
    if (titleEl) titleEl.textContent = 'Edit Link';
    urlInput.value = existing.url || '';
    nameInput.value = existing.name || '';
  } else {
    if (titleEl) titleEl.textContent = 'Add Study Link';
    urlInput.value = '';
    nameInput.value = '';
  }

  showModalEl('linkModal', 'link', urlInput);
}

export function closeLinkModalDom() {
  state.editingLinkId = null;
  hideModalEl('linkModal', 'link');
}

export function closeLinkModal(preferReplace = false) {
  closeModalCleanly('link', closeLinkModalDom, preferReplace);
}

/* ==================== 4. MOVE MODAL ==================== */
export function openMoveModal(itemIds) {
  const validIds = (Array.isArray(itemIds) ? itemIds : [itemIds]).filter(Boolean);
  if (validIds.length === 0) return;
  state.openMenuFileId = null;
  state.movingIds = validIds;

  const titleEl = document.getElementById('moveModalTitle');
  const subtitleEl = document.getElementById('moveModalSubtitle');
  const listEl = document.getElementById('moveFolderList');
  if (!listEl) return;

  if (validIds.length === 1) {
    const single = state.items.find((i) => i.id === validIds[0]);
    if (titleEl) titleEl.textContent = 'Move Item';
    if (subtitleEl) {
      subtitleEl.textContent = single ? `Choose destination for "${single.name}":` : 'Choose destination folder:';
    }
  } else {
    if (titleEl) titleEl.textContent = `Move ${validIds.length} Items`;
    if (subtitleEl) subtitleEl.textContent = `Choose destination folder for ${validIds.length} selected items:`;
  }

  // Exclude moved folders and all their cycle-safe descendants
  const excludedIds = new Set();
  for (const id of validIds) {
    const item = state.items.find((i) => i.id === id);
    if (item && item.type === ITEM_TYPES.FOLDER) {
      getDescendantsIds(state.items, item.id).forEach((d) => excludedIds.add(d));
    }
  }

  const activeFolders = state.items
    .filter((i) => !i.deletedAt && i.type === ITEM_TYPES.FOLDER && !excludedIds.has(i.id))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

  const visited = new Set();

  function buildFolderOptions(parentId, depth = 0) {
    if (depth > 25) return '';
    const children = activeFolders.filter((f) => (f.parentId || null) === parentId);
    return children
      .map((f) => {
        if (visited.has(f.id)) return '';
        visited.add(f.id);
        const pad = 12 + depth * 16;
        const safeColor = sanitizeColor(f.color, '#ff6b4a');
        return `
          <button
            type="button"
            data-move-dest="${escapeAttr(f.id)}"
            style="padding-left: ${pad}px"
            class="move-dest-btn"
          >
            <span class="tree-swatch" style="background-color: ${safeColor}"></span>
            <span class="move-dest-btn__name">${escapeHtml(f.name)}</span>
            ${icon('chevron-right', 'icon icon--xs')}
          </button>
          ${buildFolderOptions(f.id, depth + 1)}
        `;
      })
      .join('');
  }

  listEl.innerHTML = `
    <button type="button" data-move-dest="__ROOT__" class="move-dest-btn move-dest-btn--root">
      <span class="bc-home-icon">${icon('home', 'icon icon--sm')}</span>
      <span class="move-dest-btn__name">All Notes (Root Workspace)</span>
      ${icon('chevron-right', 'icon icon--xs')}
    </button>
    ${buildFolderOptions(null, 0)}
  `;

  showModalEl('moveModal', 'move');
}

export function closeMoveModalDom() {
  state.movingIds = [];
  hideModalEl('moveModal', 'move');
}

export function closeMoveModal(preferReplace = false) {
  closeModalCleanly('move', closeMoveModalDom, preferReplace);
}

/* ==================== 5. CLOUD SYNC, E2EE & BACKUP MODAL ==================== */
export function updatePassphraseMeter(passphrase) {
  const meter = document.getElementById('e2eeStrengthMeter');
  const label = document.getElementById('e2eeStrengthLabel');
  if (!meter || !label) return;
  const res = evaluatePassphraseStrength(passphrase);
  meter.className = `strength-bar strength-bar--${res.level}`;
  label.textContent = res.label;
}

export async function openCloudModal() {
  const syncKeyInput = document.getElementById('syncKeyInput');
  const fbInput = document.getElementById('firebaseUrlInput');
  const gdUrlInput = document.getElementById('gdriveUrlInput');
  const gdSecInput = document.getElementById('gdriveSecretInput');
  const passInput = document.getElementById('e2eePassphraseInput');
  const remCheck = document.getElementById('e2eeRememberCheck');
  const statsEl = document.getElementById('storageDiagnostics');

  if (syncKeyInput) syncKeyInput.value = state.syncKey;
  if (fbInput) fbInput.value = state.firebaseUrl;
  if (gdUrlInput) gdUrlInput.value = state.gdriveUrl;
  if (gdSecInput) gdSecInput.value = state.gdriveSecret;
  if (passInput) passInput.value = state.e2eePassphrase || '';
  if (remCheck) remCheck.checked = Boolean(state.e2eeRemember);
  updatePassphraseMeter(state.e2eePassphrase || '');

  if (statsEl) {
    const activeCount = state.items.filter((i) => !i.deletedAt).length;
    const trashCount = state.items.filter((i) => Boolean(i.deletedAt)).length;
    statsEl.textContent = `${activeCount} active items · ${trashCount} in Trash · checking storage...`;
    getStorageEstimate().then((est) => {
      if (!statsEl) return;
      const quotaStr = est
        ? `${formatBytes(est.usedBytes)} / ${formatBytes(est.quotaBytes)} (${est.percent.toFixed(1)}%)`
        : 'IndexedDB active';
      statsEl.textContent = `${activeCount} active · ${trashCount} in Trash · Local storage: ${quotaStr}`;
    });
  }

  showModalEl('cloudModal', 'cloud', syncKeyInput);
}

export function closeCloudModalDom() {
  hideModalEl('cloudModal', 'cloud');
}

export function closeCloudModal(preferReplace = false) {
  closeModalCleanly('cloud', closeCloudModalDom, preferReplace);
}

/* ==================== 6. E2EE UNLOCK MODAL ==================== */
export function openUnlockModal(wrongAttempt = false) {
  const input = document.getElementById('unlockPassphraseInput');
  const errEl = document.getElementById('unlockErrorMsg');
  if (input) input.value = '';
  if (errEl) {
    errEl.textContent = wrongAttempt ? 'Incorrect passphrase. Please try again.' : '';
    errEl.classList.toggle('hidden', !wrongAttempt);
  }
  showModalEl('unlockModal', 'unlock', input);
}

export function closeUnlockModalDom() {
  hideModalEl('unlockModal', 'unlock');
}

export function closeUnlockModal(preferReplace = false) {
  closeModalCleanly('unlock', closeUnlockModalDom, preferReplace);
}

/* ==================== 7. PLAYLIST MODAL ==================== */
export function openPlaylistModal(playlistId = null) {
  state.editingPlaylistId = playlistId;
  state.openMenuFileId = null;

  const titleEl = document.getElementById('playlistModalTitle');
  const nameInput = document.getElementById('playlistNameInput');
  if (!nameInput) return;

  if (playlistId) {
    const existing = state.items.find((i) => i.id === playlistId && i.type === ITEM_TYPES.PLAYLIST);
    if (!existing) return;
    if (titleEl) titleEl.textContent = 'Rename Video Series';
    nameInput.value = existing.name;
  } else {
    if (titleEl) titleEl.textContent = 'New Video Series';
    nameInput.value = 'Lecture Videos';
  }

  showModalEl('playlistModal', 'playlist', nameInput);
  setTimeout(() => nameInput.select(), 50);
}

export function closePlaylistModalDom() {
  state.editingPlaylistId = null;
  hideModalEl('playlistModal', 'playlist');
}

export function closePlaylistModal(preferReplace = false) {
  closeModalCleanly('playlist', closePlaylistModalDom, preferReplace);
}

/* ==================== 8. EPISODE MODAL ==================== */
export function openEpisodeModal(episodeId = null) {
  const playlist = state.items.find((i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST);
  if (!playlist) return;

  state.editingEpisodeId = episodeId;
  const titleEl = document.getElementById('episodeModalTitle');
  const numInput = document.getElementById('episodeNumberInput');
  const epTitleInput = document.getElementById('episodeTitleInput');
  const urlWrap = document.getElementById('episodeUrlFieldWrap');
  const urlInput = document.getElementById('episodeUrlInput');
  if (!numInput || !epTitleInput || !urlInput) return;

  if (episodeId) {
    const ep = (playlist.episodes || []).find((e) => e.id === episodeId);
    if (!ep) return;
    if (titleEl) titleEl.textContent = 'Edit Episode';
    numInput.value = String(ep.number || 1);
    epTitleInput.value = ep.title || '';
    const isLocalIdb = ep.storage === 'idb';
    urlWrap?.classList.toggle('hidden', isLocalIdb);
    urlInput.required = !isLocalIdb;
    urlInput.value = ep.url || '';
  } else {
    const sorted = getSortedEpisodes(playlist);
    const nextNum = sorted.length > 0 ? Math.max(...sorted.map((e) => Number(e.number) || 0)) + 1 : 1;
    if (titleEl) titleEl.textContent = 'Add Video URL';
    numInput.value = String(nextNum);
    epTitleInput.value = `Episode ${nextNum}`;
    urlWrap?.classList.remove('hidden');
    urlInput.required = true;
    urlInput.value = '';
  }

  showModalEl('episodeModal', 'episode', episodeId ? epTitleInput : urlInput);
}

export function closeEpisodeModalDom() {
  state.editingEpisodeId = null;
  hideModalEl('episodeModal', 'episode');
}

export function closeEpisodeModal(preferReplace = false) {
  closeModalCleanly('episode', closeEpisodeModalDom, preferReplace);
}

/**
 * Close all modals in DOM (used by popstate and global Escape).
 */
export function closeAllModalsDom() {
  closeFolderModalDom();
  closeFileModalDom();
  closeLinkModalDom();
  closeCloudModalDom();
  closeMoveModalDom();
  closePlaylistModalDom();
  closeEpisodeModalDom();
  closeUnlockModalDom();
}

export function closeActiveModal() {
  switch (state.activeModal) {
    case 'folder': return closeFolderModal();
    case 'file': return closeFileModal();
    case 'link': return closeLinkModal();
    case 'cloud': return closeCloudModal();
    case 'move': return closeMoveModal();
    case 'playlist': return closePlaylistModal();
    case 'episode': return closeEpisodeModal();
    case 'unlock': return closeUnlockModal();
    default: return undefined;
  }
}
