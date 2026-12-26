/**
 * Executive Modal Controllers:
 * - Folder Modal (architectural dossier preview, mineral swatches, vector discipline emblems, tags)
 * - Dual-Mode Note Studio (Markdown Study Note with split live preview & templates + Raw HTML Mode)
 * - Reference Link Modal
 * - Move Destination Picker
 * - 4-Tab Workspace Settings Center (Multi-Provider Sync & Health Log, Security & Posture Audit, Media & Storage, Backup & Shortcuts)
 * - Encrypted Backup Password Modal
 * - Full-Viewport Vault Lock / E2EE Unlock Screen
 * - Playlist & Episode Modals
 */
import {
  FOLDER_COLORS,
  FOLDER_ICONS,
  ITEM_TYPES,
  SYNC_PROVIDERS,
  resolveDisplayColor,
} from '../constants.js';
import { state, pushHistoryState, closeModalCleanly } from '../state.js';
import { icon, renderFolderEmblem } from '../icons.js';
import {
  escapeAttr,
  escapeHtml,
  sanitizeColor,
  stripScriptsForPreview,
  evaluateRoomKeyEntropy,
} from '../security.js';
import { evaluatePassphraseStrength } from '../crypto.js';
import { getStorageEstimate, formatBytes } from '../storage.js';
import {
  extractHtmlTitle,
  getDescendantsIds,
  getSortedEpisodes,
} from '../items.js';
import {
  compileMarkdownToDocument,
  extractMarkdownTitle,
  NOTE_TEMPLATES,
} from '../markdown.js';
import { getProviderDisplayName } from '../sync.js';
import { closePaletteModalDom, closePaletteModal } from './palette.js';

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
  const previewEmblem = document.getElementById('folderLiveEmblem');
  const previewTitle = document.getElementById('folderLiveTitle');
  const nameInput = document.getElementById('folderNameInput');

  if (colorGrid) {
    colorGrid.innerHTML = FOLDER_COLORS.map((c) => `
      <button
        type="button"
        title="${escapeAttr(c.name)}"
        aria-label="${escapeAttr(c.name)}"
        aria-pressed="${state.selectedColor.toLowerCase() === c.hex.toLowerCase() ? 'true' : 'false'}"
        data-pick-color="${escapeAttr(c.hex)}"
        class="swatch-btn ${state.selectedColor.toLowerCase() === c.hex.toLowerCase() ? 'selected' : ''}"
        style="background-color: ${escapeAttr(c.hex)}"
      ></button>
    `).join('');
  }

  if (iconGrid) {
    iconGrid.innerHTML = FOLDER_ICONS.map((sym) => {
      const isNone = sym === '';
      const isSvg = sym.startsWith('svg:');
      const label = isNone ? 'Default' : isSvg ? sym.slice(4) : sym;
      const content = isNone
        ? 'Default'
        : isSvg
          ? icon(sym.slice(4), 'icon icon--xs')
          : escapeHtml(sym);
      return `
        <button
          type="button"
          title="${escapeAttr(label)}"
          aria-pressed="${state.selectedIcon === sym ? 'true' : 'false'}"
          data-pick-icon="${escapeAttr(sym)}"
          class="icon-btn ${isNone ? 'icon-btn--none' : ''} ${state.selectedIcon === sym ? 'selected' : ''}"
        >${content}</button>
      `;
    }).join('');
  }

  const displayColor = resolveDisplayColor(state.selectedColor);
  if (previewCard) {
    previewCard.style.setProperty('--folder-accent', displayColor);
  }
  if (previewEmblem) {
    previewEmblem.innerHTML = renderFolderEmblem(state.selectedIcon, 'icon icon--md', escapeHtml);
  }
  if (previewTitle && nameInput) {
    previewTitle.textContent = nameInput.value.trim() || 'New Collection';
  }
}

export function openFolderModal(folderId = null) {
  state.editingFolderId = folderId;
  state.openMenuFileId = null;
  const title = document.getElementById('folderModalTitle');
  const nameInput = document.getElementById('folderNameInput');
  const tagsInput = document.getElementById('folderTagsInput');
  if (!nameInput) return;

  if (folderId) {
    const folder = state.items.find((i) => i.id === folderId && i.type === ITEM_TYPES.FOLDER);
    if (!folder) return;
    if (title) title.textContent = 'Edit Collection Folder';
    nameInput.value = folder.name;
    if (tagsInput) tagsInput.value = Array.isArray(folder.tags) ? folder.tags.join(', ') : '';
    state.selectedColor = sanitizeColor(folder.color, FOLDER_COLORS[0].hex);
    state.selectedIcon = folder.icon || '';
  } else {
    if (title) title.textContent = 'New Collection Folder';
    nameInput.value = '';
    if (tagsInput) tagsInput.value = '';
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

/* ==================== 2. DUAL-MODE NOTE STUDIO ==================== */
export function updateNoteStudioPreview() {
  const codeArea = document.getElementById('htmlCodeInput');
  const previewFrame = document.getElementById('fileLivePreviewIframe');
  const badge = document.getElementById('detectedTitleBadge');
  const overrideInput = document.getElementById('fileTitleOverrideInput');
  if (!codeArea) return;

  const raw = codeArea.value || '';
  const detected = state.fileEditorMode === 'markdown'
    ? extractMarkdownTitle(raw)
    : extractHtmlTitle(raw);
  if (badge) badge.textContent = detected;

  if (!previewFrame || state.fileEditorLayout === 'write') return;

  if (state.fileEditorMode === 'markdown') {
    const title = overrideInput?.value.trim() || detected;
    previewFrame.srcdoc = raw.trim()
      ? compileMarkdownToDocument(raw, title)
      : compileMarkdownToDocument('# Start Writing\n\nUse Markdown headings, checklists, callout blocks, tables, and formulas.', 'Preview');
  } else {
    previewFrame.srcdoc =
      stripScriptsForPreview(raw) ||
      '<p style="font-family:sans-serif;color:#777;padding:24px;">Paste or import HTML code to preview...</p>';
  }
}

export function setFileEditorMode(mode = 'markdown') {
  state.fileEditorMode = mode === 'html' ? 'html' : 'markdown';
  const mdBtn = document.getElementById('fileModeMarkdownBtn');
  const htmlBtn = document.getElementById('fileModeHtmlBtn');
  const formatBar = document.getElementById('mdFormatBar');
  const tplSelect = document.getElementById('noteTemplateSelect');
  const codeArea = document.getElementById('htmlCodeInput');

  const isMd = state.fileEditorMode === 'markdown';
  mdBtn?.classList.toggle('is-active', isMd);
  htmlBtn?.classList.toggle('is-active', !isMd);
  formatBar?.classList.toggle('hidden', !isMd);
  tplSelect?.classList.toggle('hidden', !isMd);

  if (codeArea) {
    codeArea.placeholder = isMd
      ? '# Lecture Title\n\n## Core Concepts\n\n- Key idea or definition\n- [ ] Practice problem set\n\n> [!NOTE]\n> Important exam insight...'
      : '<!DOCTYPE html>\n<html>\n<head><title>Lecture Notes</title></head>\n<body>\n  <h1>Interactive HTML Document</h1>\n</body>\n</html>';
  }
  updateNoteStudioPreview();
}

export function setFileModalTab(layout = 'split') {
  state.fileEditorLayout = ['write', 'split', 'preview'].includes(layout) ? layout : 'split';
  const writeBtn = document.getElementById('fileTabCodeBtn');
  const splitBtn = document.getElementById('fileTabSplitBtn');
  const prevBtn = document.getElementById('fileTabPreviewBtn');
  const ws = document.getElementById('studioWorkspace');
  const codeArea = document.getElementById('htmlCodeInput');
  const previewFrame = document.getElementById('fileLivePreviewIframe');
  if (!codeArea || !previewFrame || !ws) return;

  writeBtn?.classList.toggle('is-active', state.fileEditorLayout === 'write');
  splitBtn?.classList.toggle('is-active', state.fileEditorLayout === 'split');
  prevBtn?.classList.toggle('is-active', state.fileEditorLayout === 'preview');

  ws.classList.toggle('is-split', state.fileEditorLayout === 'split');
  codeArea.classList.toggle('hidden', state.fileEditorLayout === 'preview');
  previewFrame.classList.toggle('hidden', state.fileEditorLayout === 'write');

  if (state.fileEditorLayout !== 'write') {
    updateNoteStudioPreview();
  } else {
    previewFrame.srcdoc = '';
  }
}

export function insertMarkdownSnippet(kind) {
  const area = document.getElementById('htmlCodeInput');
  if (!area) return;
  const start = area.selectionStart || 0;
  const end = area.selectionEnd || 0;
  const selected = area.value.slice(start, end);

  const snippets = {
    h2: `\n## ${selected || 'Section Heading'}\n`,
    h3: `\n### ${selected || 'Subsection'}\n`,
    bold: `**${selected || 'bold text'}**`,
    italic: `*${selected || 'italic text'}*`,
    code: `\`${selected || 'code'}\``,
    check: `\n- [ ] ${selected || 'Review task'}\n`,
    callout: `\n> [!IMPORTANT]\n> ${selected || 'Key takeaway or theorem statement.'}\n`,
    math: `\n$$\n${selected || 'f(x) = \\sum_{k=0}^{\\infty} a_k x^k'}\n$$\n`,
    table: `\n| Concept | Definition | Example |\n| --- | --- | --- |\n| Term | Explanation | Value |\n`,
    codeblock: `\n\`\`\`js\n${selected || '// Code example'}\n\`\`\`\n`,
  };
  const insert = snippets[kind];
  if (!insert) return;

  area.value = area.value.slice(0, start) + insert + area.value.slice(end);
  area.focus();
  const nextCursor = start + insert.length;
  area.setSelectionRange(nextCursor, nextCursor);
  updateNoteStudioPreview();
}

export function applyNoteTemplate(templateId) {
  const tpl = NOTE_TEMPLATES.find((t) => t.id === templateId);
  const area = document.getElementById('htmlCodeInput');
  if (!tpl || !area) return;
  area.value = area.value.trim() ? `${area.value.trim()}\n\n${tpl.markdown}` : tpl.markdown;
  updateNoteStudioPreview();
}

export function openFileModal(fileId = null, initialMode = 'markdown') {
  state.editingFileId = fileId;
  state.openMenuFileId = null;

  const title = document.getElementById('fileModalTitle');
  const codeInput = document.getElementById('htmlCodeInput');
  const overrideInput = document.getElementById('fileTitleOverrideInput');
  const tagsInput = document.getElementById('fileTagsInput');
  const tplSelect = document.getElementById('noteTemplateSelect');
  if (!codeInput) return;

  if (tplSelect) tplSelect.value = '';

  if (fileId) {
    const file = state.items.find((i) => i.id === fileId && i.type === ITEM_TYPES.FILE);
    if (!file) return;
    const isMd = file.noteFormat === 'markdown' && typeof file.markdownContent === 'string';
    if (title) title.textContent = isMd ? 'Edit Study Note' : 'Edit HTML Document';
    codeInput.value = isMd ? file.markdownContent : (file.htmlContent || '');
    const autoName = isMd ? extractMarkdownTitle(codeInput.value) : extractHtmlTitle(codeInput.value);
    if (overrideInput) overrideInput.value = file.name !== autoName ? file.name : '';
    if (tagsInput) tagsInput.value = Array.isArray(file.tags) ? file.tags.join(', ') : '';
    setFileEditorMode(isMd ? 'markdown' : 'html');
    setFileModalTab(isMd ? 'split' : 'write');
  } else {
    const mode = initialMode === 'html' ? 'html' : 'markdown';
    if (title) title.textContent = mode === 'markdown' ? 'New Study Note' : 'New HTML Document';
    codeInput.value = '';
    if (overrideInput) overrideInput.value = '';
    if (tagsInput) tagsInput.value = '';
    setFileEditorMode(mode);
    setFileModalTab(mode === 'markdown' ? 'split' : 'write');
  }

  updateNoteStudioPreview();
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
  const tagsInput = document.getElementById('linkTagsInput');
  if (!urlInput || !nameInput) return;

  if (linkId) {
    const existing = state.items.find((i) => i.id === linkId && i.type === ITEM_TYPES.LINK);
    if (!existing) return;
    if (titleEl) titleEl.textContent = 'Edit Reference Link';
    urlInput.value = existing.url || '';
    nameInput.value = existing.name || '';
    if (tagsInput) tagsInput.value = Array.isArray(existing.tags) ? existing.tags.join(', ') : '';
  } else {
    if (titleEl) titleEl.textContent = 'Add Reference Link';
    urlInput.value = '';
    nameInput.value = '';
    if (tagsInput) tagsInput.value = '';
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
        const safeColor = resolveDisplayColor(sanitizeColor(f.color, '#c8a464'));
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
      <span class="bc-home-icon">${icon('home', 'icon icon--xs')}</span>
      <span class="move-dest-btn__name">Workspace Root</span>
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

/* ==================== 5. 4-TAB WORKSPACE SETTINGS CENTER ==================== */
let selectedProviderDraft = SYNC_PROVIDERS.NTFY;

export function getSelectedProviderDraft() {
  return selectedProviderDraft;
}

export function setSettingsTab(tab = 'sync') {
  state.activeSettingsTab = ['sync', 'security', 'storage', 'backup'].includes(tab) ? tab : 'sync';
  document.querySelectorAll('#settingsTabBar [data-settings-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-settings-tab') === state.activeSettingsTab);
  });
  document.getElementById('settingsPaneSync')?.classList.toggle('hidden', state.activeSettingsTab !== 'sync');
  document.getElementById('settingsPaneSecurity')?.classList.toggle('hidden', state.activeSettingsTab !== 'security');
  document.getElementById('settingsPaneStorage')?.classList.toggle('hidden', state.activeSettingsTab !== 'storage');
  document.getElementById('settingsPaneBackup')?.classList.toggle('hidden', state.activeSettingsTab !== 'backup');

  if (state.activeSettingsTab === 'sync') renderSyncHealthDiagnostics();
  if (state.activeSettingsTab === 'security') renderSecurityPosture();
}

export function setSyncProviderDraft(provider) {
  selectedProviderDraft = Object.values(SYNC_PROVIDERS).includes(provider)
    ? provider
    : SYNC_PROVIDERS.NTFY;

  document.querySelectorAll('#syncProviderGrid [data-pick-provider]').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.getAttribute('data-pick-provider') === selectedProviderDraft);
  });
  document.getElementById('providerFieldsGithub')?.classList.toggle('hidden', selectedProviderDraft !== SYNC_PROVIDERS.GITHUB);
  document.getElementById('providerFieldsFirebase')?.classList.toggle('hidden', selectedProviderDraft !== SYNC_PROVIDERS.FIREBASE);
  document.getElementById('providerFieldsCustom')?.classList.toggle('hidden', selectedProviderDraft !== SYNC_PROVIDERS.CUSTOM);
}

export function renderSyncHealthDiagnostics() {
  const statusEl = document.getElementById('syncHealthStatusVal');
  const lastEl = document.getElementById('syncHealthLastVal');
  const expiryEl = document.getElementById('syncHealthExpiryVal');
  const pendingEl = document.getElementById('syncHealthPendingVal');
  const logEl = document.getElementById('syncTelemetryLog');

  if (statusEl) {
    const conn = state.syncProvider === SYNC_PROVIDERS.NTFY
      ? (state.sseConnected ? 'Live SSE' : 'Adaptive Poll')
      : getProviderDisplayName();
    statusEl.textContent = state.lastSyncError
      ? `Warning: ${state.lastSyncError.slice(0, 44)}`
      : `${state.syncLabel} · ${conn}`;
  }
  if (lastEl) {
    lastEl.textContent = state.lastSyncedAt
      ? new Date(state.lastSyncedAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      : 'Not yet synced';
  }
  if (expiryEl) {
    if (state.syncProvider !== SYNC_PROVIDERS.NTFY) {
      expiryEl.textContent = 'Permanent (Zero Expiry)';
    } else if (state.cloudAttachmentExpiresAt) {
      const minsLeft = Math.max(0, Math.round((state.cloudAttachmentExpiresAt - Date.now()) / 60000));
      expiryEl.textContent = minsLeft > 0
        ? `Renews automatically (${Math.floor(minsLeft / 60)}h ${minsLeft % 60}m left)`
        : 'Refreshing relay snapshot...';
    } else {
      expiryEl.textContent = 'Auto-renewal enabled (3h relay)';
    }
  }
  if (pendingEl) {
    pendingEl.textContent = state.hasPendingPush
      ? `${Math.max(1, state.dirtyIds.size)} pending edit(s)`
      : '0 (Up to date)';
  }
  if (logEl) {
    if (!state.syncLog.length) {
      logEl.innerHTML = '<div class="sync-log-entry">No sync events recorded yet.</div>';
    } else {
      logEl.innerHTML = state.syncLog
        .slice(0, 10)
        .map((e) => {
          const t = new Date(e.ts).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
          return `<div class="sync-log-entry sync-log-entry--${e.kind}"><span>${t}</span><span>${escapeHtml(e.message)}</span></div>`;
        })
        .join('');
    }
  }
}

export function renderSecurityPosture() {
  const listEl = document.getElementById('securityPostureList');
  if (!listEl) return;

  const passVal = document.getElementById('e2eePassphraseInput')?.value ?? state.e2eePassphrase;
  const roomVal = document.getElementById('syncKeyInput')?.value ?? state.syncKey;
  const entropy = evaluateRoomKeyEntropy(roomVal);
  const e2eeOn = Boolean(passVal);
  const isHttps = typeof location !== 'undefined' && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');

  const checks = [
    {
      label: 'End-to-End Encryption (AES-256-GCM + AAD)',
      ok: e2eeOn,
      text: e2eeOn ? 'Active (PBKDF2 310k)' : 'Disabled',
    },
    {
      label: 'Local Passphrase Protection',
      ok: true,
      text: e2eeOn ? 'Non-extractable IDB Key' : 'No secret stored',
    },
    {
      label: 'Room Key Entropy',
      ok: entropy.level === 'strong',
      text: entropy.level === 'strong' ? '128-bit High Entropy' : entropy.label,
    },
    {
      label: 'Document Sandbox & CSP Isolation',
      ok: true,
      text: 'Strict (No allow-same-origin)',
    },
    {
      label: 'Transport Layer Security',
      ok: isHttps,
      text: isHttps ? 'HTTPS / Secure Context' : 'Insecure HTTP',
    },
  ];

  listEl.innerHTML = checks
    .map(
      (c) => `
      <div class="posture-row">
        <span>${escapeHtml(c.label)}</span>
        <span class="${c.ok ? 'posture-status--ok' : 'posture-status--warn'}">${escapeHtml(c.text)}</span>
      </div>
    `
    )
    .join('');
}

export function updatePassphraseMeter(passphrase) {
  const meter = document.getElementById('e2eeStrengthMeter');
  const label = document.getElementById('e2eeStrengthLabel');
  if (!meter || !label) return;
  const res = evaluatePassphraseStrength(passphrase);
  meter.className = `strength-bar strength-bar--${res.level}`;
  label.textContent = res.label;
  renderSecurityPosture();
}

export async function openCloudModal(initialTab = 'sync') {
  const syncKeyInput = document.getElementById('syncKeyInput');
  const ghTokenInput = document.getElementById('githubTokenInput');
  const ghGistInput = document.getElementById('githubGistIdInput');
  const fbInput = document.getElementById('firebaseUrlInput');
  const fbAuthInput = document.getElementById('firebaseAuthInput');
  const customUrlInput = document.getElementById('customSyncUrlInput');
  const customTokenInput = document.getElementById('customSyncTokenInput');
  const gdUrlInput = document.getElementById('gdriveUrlInput');
  const gdSecInput = document.getElementById('gdriveSecretInput');
  const passInput = document.getElementById('e2eePassphraseInput');
  const remCheck = document.getElementById('e2eeRememberCheck');
  const autoLockSel = document.getElementById('autoLockSelect');
  const statsEl = document.getElementById('storageDiagnostics');
  const barEl = document.getElementById('storageQuotaBar');

  if (syncKeyInput) syncKeyInput.value = state.syncKey;
  if (ghTokenInput) ghTokenInput.value = state.githubToken;
  if (ghGistInput) ghGistInput.value = state.githubGistId;
  if (fbInput) fbInput.value = state.firebaseUrl;
  if (fbAuthInput) fbAuthInput.value = state.firebaseAuthToken;
  if (customUrlInput) customUrlInput.value = state.customSyncUrl;
  if (customTokenInput) customTokenInput.value = state.customSyncToken;
  if (gdUrlInput) gdUrlInput.value = state.gdriveUrl;
  if (gdSecInput) gdSecInput.value = state.gdriveSecret;
  if (passInput) passInput.value = state.e2eePassphrase || '';
  if (remCheck) remCheck.checked = Boolean(state.e2eeRemember);
  if (autoLockSel) autoLockSel.value = String(state.autoLockMinutes || 0);

  setSyncProviderDraft(state.syncProvider);
  updatePassphraseMeter(state.e2eePassphrase || '');
  setSettingsTab(initialTab);

  if (statsEl) {
    const activeCount = state.items.filter((i) => !i.deletedAt).length;
    const trashCount = state.items.filter((i) => Boolean(i.deletedAt)).length;
    statsEl.textContent = `${activeCount} active · ${trashCount} in Trash`;
    getStorageEstimate().then((est) => {
      if (!statsEl) return;
      if (est) {
        statsEl.textContent = `${formatBytes(est.usedBytes)} / ${formatBytes(est.quotaBytes)} (${est.percent.toFixed(1)}%)`;
        if (barEl) barEl.style.width = `${Math.max(2, Math.min(100, est.percent))}%`;
      }
    });
  }

  showModalEl('cloudModal', 'cloud');
}

export function closeCloudModalDom() {
  hideModalEl('cloudModal', 'cloud');
}

export function closeCloudModal(preferReplace = false) {
  closeModalCleanly('cloud', closeCloudModalDom, preferReplace);
}

/* ==================== 6. ENCRYPTED BACKUP PASSWORD MODAL ==================== */
let backupCryptoCallback = null;

export function openBackupCryptoModal({ title, subtitle, submitLabel, onSubmit }) {
  backupCryptoCallback = onSubmit;
  const titleEl = document.getElementById('backupCryptoTitle');
  const subEl = document.getElementById('backupCryptoSubtitle');
  const btnEl = document.getElementById('backupCryptoSubmitBtn');
  const input = document.getElementById('backupCryptoInput');
  const errEl = document.getElementById('backupCryptoError');
  if (titleEl) titleEl.textContent = title || 'Backup Password';
  if (subEl) subEl.textContent = subtitle || 'Enter password to continue.';
  if (btnEl) btnEl.textContent = submitLabel || 'Continue';
  if (input) input.value = '';
  if (errEl) {
    errEl.textContent = '';
    errEl.classList.add('hidden');
  }
  showModalEl('backupCryptoModal', 'backupCrypto', input);
}

export function getBackupCryptoCallback() {
  return backupCryptoCallback;
}

export function closeBackupCryptoModalDom() {
  backupCryptoCallback = null;
  hideModalEl('backupCryptoModal', 'backupCrypto');
}

export function closeBackupCryptoModal(preferReplace = false) {
  closeModalCleanly('backupCrypto', closeBackupCryptoModalDom, preferReplace);
}

/* ==================== 7. VAULT LOCK / E2EE UNLOCK SCREEN ==================== */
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

/* ==================== 8. PLAYLIST MODAL ==================== */
export function openPlaylistModal(playlistId = null) {
  state.editingPlaylistId = playlistId;
  state.openMenuFileId = null;

  const titleEl = document.getElementById('playlistModalTitle');
  const nameInput = document.getElementById('playlistNameInput');
  const tagsInput = document.getElementById('playlistTagsInput');
  if (!nameInput) return;

  if (playlistId) {
    const existing = state.items.find((i) => i.id === playlistId && i.type === ITEM_TYPES.PLAYLIST);
    if (!existing) return;
    if (titleEl) titleEl.textContent = 'Rename Video Series';
    nameInput.value = existing.name;
    if (tagsInput) tagsInput.value = Array.isArray(existing.tags) ? existing.tags.join(', ') : '';
  } else {
    if (titleEl) titleEl.textContent = 'New Video Series';
    nameInput.value = 'Lecture Videos';
    if (tagsInput) tagsInput.value = '';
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

/* ==================== 9. EPISODE MODAL ==================== */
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

/* ==================== GLOBAL MODAL COORDINATION ==================== */
export function closeAllModalsDom() {
  closeFolderModalDom();
  closeFileModalDom();
  closeLinkModalDom();
  closeCloudModalDom();
  closeMoveModalDom();
  closePlaylistModalDom();
  closeEpisodeModalDom();
  closeUnlockModalDom();
  closeBackupCryptoModalDom();
  closePaletteModalDom();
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
    case 'unlock': return state.manualVaultLocked ? undefined : closeUnlockModal();
    case 'backupCrypto': return closeBackupCryptoModal();
    case 'palette': return closePaletteModal();
    default: return undefined;
  }
}
