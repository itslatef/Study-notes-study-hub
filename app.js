const FOLDER_COLORS = [
  { name: 'Yellow', hex: '#eab308' },
  { name: 'Coral Red', hex: '#ff5733' },
  { name: 'Hot Pink', hex: '#ec4899' },
  { name: 'Amber', hex: '#f59e0b' },
  { name: 'Lime Green', hex: '#84cc16' },
  { name: 'Sky Blue', hex: '#0ea5e9' },
  { name: 'Purple', hex: '#a855f7' },
  { name: 'Mocha', hex: '#8d5b4c' },
  { name: 'Teal', hex: '#14b8a6' },
  { name: 'Indigo', hex: '#6366f1' }
];

const FOLDER_ICONS = ['','</>','{ }','[ ]','()','=>','!=','&&','||','01','10','∑','∫','∏','√','∞','≈','≠','≤','≥','±','×÷+','∂','∆','∇','λ','π','θ','Ω','μ','σ','α','β','γ','∈','∉','⊂','∪','∩','∀','∃','⊢','⊨','⊕','⊗','⊥','∠','💻','🖥️','⌨️','🖱️','🖧','🌐','📡','🔌','🔋','💾','💿','🗄️','📊','📈','📉','📋','📁','📂','🗂️','📄','📑','🔖','📐','📏','🧮','🔬','🔭','🧪','🧫','🧬','⚛️','⚡','🧲','⚙️','🔧','🔨','🛠️','🧱','⛓️','🔒','🔓','🔑','🛡️','🐛','🤖','🧠','💡','🎓','📚','📖','✏️','✒️','📝','🎯'];

const DEFAULT_SYNC_KEY = 'sn-study-hub-itslatef-v1';
const DB_NAME = 'SamsungNotesStudyHubDB';
const DB_STORE = 'workspace_state';
const DB_VIDEO_STORE = 'video_blobs';
const TRASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const TRASH_VIEW_ID = '__TRASH__';

const state = {
  items: [],
  updatedAt: 0,
  currentFolderId: null,
  expandedFolders: new Set(),
  searchQuery: '',
  editingFolderId: null,
  editingFileId: null,
  editingPlaylistId: null,
  editingEpisodeId: null,
  viewingFileId: null,
  viewingPlaylistId: null,
  activeEpisodeId: null,
  selectMode: false,
  selectedIds: new Set(),
  movingIds: [],
  selectedColor: FOLDER_COLORS[1].hex,
  selectedIcon: '',
  syncKey: new URLSearchParams(location.search).get('sync') || localStorage.getItem('sn_sync_key') || DEFAULT_SYNC_KEY,
  firebaseUrl: localStorage.getItem('sn_firebase_url') || '',
  gdriveUrl: localStorage.getItem('sn_gdrive_url') || '',
  gdriveSecret: localStorage.getItem('sn_gdrive_secret') || '',
  lastCloudKey: null,
  lastRev: null,
  hasPendingPush: false,
  isPulling: false,
  sse: null,
  sseReconnectTimer: null,
  pollTimer: null
};

// --- Starter Seed Data ---
function getInitialSeed() {
  const now = Date.now();
  return [
    {
      id: 'fld-math',
      parentId: null,
      type: 'folder',
      name: 'Mathematics',
      color: '#eab308',
      icon: '×÷+',
      htmlContent: '',
      updatedAt: now - 3600000
    },
    {
      id: 'fld-cs',
      parentId: null,
      type: 'folder',
      name: 'Computer Science',
      color: '#0ea5e9',
      icon: '</>',
      htmlContent: '',
      updatedAt: now - 3200000
    },
    {
      id: 'fld-db',
      parentId: 'fld-cs',
      type: 'folder',
      name: 'Databases & SQL',
      color: '#a855f7',
      icon: '🗄️',
      htmlContent: '',
      updatedAt: now - 2800000
    },
    {
      id: 'fil-calculus',
      parentId: 'fld-math',
      type: 'file',
      name: 'Calculus Derivatives & Integrals',
      color: '',
      icon: '',
      htmlContent: `<!DOCTYPE html>
<html>
<head>
  <title>Calculus Derivatives & Integrals</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; padding: 28px; line-height: 1.6; }
    h1 { color: #facc15; margin-top: 0; }
    .card { background: #1e293b; border-left: 4px solid #facc15; padding: 16px; border-radius: 12px; margin-bottom: 16px; }
    code { color: #38bdf8; font-weight: bold; }
  </style>
</head>
<body>
  <h1>Calculus Derivatives & Integrals</h1>
  <div class="card">
    <h3>Fundamental Theorem of Calculus</h3>
    <p><code>∫ [a to b] f'(x) dx = f(b) - f(a)</code></p>
  </div>
  <div class="card">
    <h3>Common Derivatives</h3>
    <p>• <code>d/dx [x^n] = n·x^(n-1)</code><br>• <code>d/dx [e^x] = e^x</code><br>• <code>d/dx [ln(x)] = 1/x</code></p>
  </div>
</body>
</html>`,
      updatedAt: now - 1800000
    },
    {
      id: 'fil-algo',
      parentId: 'fld-cs',
      type: 'file',
      name: 'Big-O Complexity Cheat Sheet',
      color: '',
      icon: '',
      htmlContent: `<!DOCTYPE html>
<html>
<head>
  <title>Big-O Complexity Cheat Sheet</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #090d16; color: #e2e8f0; padding: 28px; }
    h1 { color: #38bdf8; margin-top: 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; background: #111827; border-radius: 12px; overflow: hidden; }
    th, td { padding: 12px 16px; text-align: left; border-bottom: 1px solid #1f2937; }
    th { background: #1e293b; color: #7dd3fc; }
  </style>
</head>
<body>
  <h1>Big-O Complexity Cheat Sheet</h1>
  <table>
    <tr><th>Data Structure</th><th>Access</th><th>Search</th><th>Insert</th></tr>
    <tr><td>Array</td><td>O(1)</td><td>O(n)</td><td>O(n)</td></tr>
    <tr><td>Hash Table</td><td>N/A</td><td>O(1)</td><td>O(1)</td></tr>
    <tr><td>Binary Search Tree</td><td>O(log n)</td><td>O(log n)</td><td>O(log n)</td></tr>
  </table>
</body>
</html>`,
      updatedAt: now - 900000
    }
  ];
}

// --- IndexedDB Helper ---
function openLocalDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE);
      }
      if (!db.objectStoreNames.contains(DB_VIDEO_STORE)) {
        db.createObjectStore(DB_VIDEO_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function writeVideoBlob(epId, fileBlob) {
  const db = await openLocalDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(DB_VIDEO_STORE, 'readwrite');
    tx.objectStore(DB_VIDEO_STORE).put(fileBlob, epId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function readVideoBlob(epId) {
  try {
    const db = await openLocalDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_VIDEO_STORE, 'readonly');
      const req = tx.objectStore(DB_VIDEO_STORE).get(epId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function deleteVideoBlob(epId) {
  try {
    const db = await openLocalDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_VIDEO_STORE, 'readwrite');
      tx.objectStore(DB_VIDEO_STORE).delete(epId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors
  }
}

async function readLocalState() {
  try {
    const db = await openLocalDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).get(state.syncKey);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    const raw = localStorage.getItem(`sn_data_${state.syncKey}`);
    return raw ? JSON.parse(raw) : null;
  }
}

async function writeLocalState(payload) {
  try {
    const db = await openLocalDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(payload, state.syncKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    localStorage.setItem(`sn_data_${state.syncKey}`, JSON.stringify(payload));
  }
}

// --- Auto-Title Extraction via DOMParser ---
function extractHtmlTitle(htmlCode) {
  if (!htmlCode || !htmlCode.trim()) return 'Untitled HTML Note';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlCode, 'text/html');
    const titleEl = doc.querySelector('title');
    if (titleEl && titleEl.textContent.trim()) {
      return titleEl.textContent.trim();
    }
    const h1El = doc.querySelector('h1');
    if (h1El && h1El.textContent.trim()) {
      return h1El.textContent.trim();
    }
  } catch {
    // Fallback
  }
  return 'Untitled HTML Note';
}

// --- Zero-Config Cloud Sync (Firebase Realtime DB OR Bytebin + Ntfy Realtime) ---
function setSyncIndicator(status, label) {
  const dot = document.getElementById('syncDot');
  const text = document.getElementById('syncStatusText');
  const keyLbl = document.getElementById('syncKeyLabel');
  const displayKey = state.syncKey === DEFAULT_SYNC_KEY
    ? 'Cloud Workspace'
    : state.syncKey.replace(/^sn-study-hub-/i, '');
  keyLbl.textContent = displayKey;

  if (status === 'syncing') {
    dot.className = 'w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse shrink-0';
    text.textContent = label || 'Syncing Cloud...';
  } else if (status === 'online') {
    dot.className = 'w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0';
    text.textContent = label || 'Cloud Synced';
  } else {
    dot.className = 'w-2.5 h-2.5 rounded-full bg-sky-400 shrink-0';
    text.textContent = label || 'Saved Locally';
  }
}

function getTopicName() {
  const clean = state.syncKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  return `sn_study_cloud_${clean}`;
}

function generateRevId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function mergeItemLists(localItems, remoteItems) {
  const byId = new Map();
  for (const item of remoteItems) {
    byId.set(item.id, item);
  }
  for (const item of localItems) {
    const existing = byId.get(item.id);
    if (!existing || (item.updatedAt || 0) >= (existing.updatedAt || 0)) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values());
}

async function applyRemoteSnapshot(remoteItems, remoteUpdatedAt, remoteKey = null, remoteRev = null) {
  const isUnsyncedLocalData = !state.lastCloudKey && (state.updatedAt || 0) > 1 && state.items.length > 0;
  const shouldMerge = state.hasPendingPush || isUnsyncedLocalData;
  if (shouldMerge) {
    state.items = mergeItemLists(state.items, remoteItems);
    state.updatedAt = Math.max(Date.now(), state.updatedAt || 0, remoteUpdatedAt || 0);
  } else {
    state.items = remoteItems;
    state.updatedAt = remoteUpdatedAt || Date.now();
  }
  if (remoteKey) state.lastCloudKey = remoteKey;
  if (remoteRev) state.lastRev = remoteRev;

  await writeLocalState({
    items: state.items,
    updatedAt: state.updatedAt,
    lastCloudKey: state.lastCloudKey,
    lastRev: state.lastRev,
    hasPendingPush: state.hasPendingPush
  });
  renderAll();

  if (shouldMerge) {
    await pushToCloud();
  }
}

async function pushToCloud() {
  state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1);
  const rev = generateRevId();
  state.lastRev = rev;
  state.hasPendingPush = true;

  const payload = {
    items: state.items,
    updatedAt: state.updatedAt,
    rev
  };
  await writeLocalState({
    ...payload,
    lastCloudKey: state.lastCloudKey,
    lastRev: state.lastRev,
    hasPendingPush: true
  });
  setSyncIndicator('syncing');

  try {
    if (state.firebaseUrl) {
      const base = state.firebaseUrl.replace(/\/+$/, '');
      const res = await fetch(`${base}/study_hub/${encodeURIComponent(state.syncKey)}.json`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error('Firebase PUT failed');
      state.hasPendingPush = false;
      await writeLocalState({
        ...payload,
        lastCloudKey: state.lastCloudKey,
        lastRev: state.lastRev,
        hasPendingPush: false
      });
      setSyncIndicator('online', 'Synced (Firebase)');
      return;
    }

    // Zero-config Cloud Sync: upload JSON snapshot directly to Ntfy as an atomic attachment
    const topic = getTopicName();
    const ntfyRes = await fetch(`https://ntfy.sh/${topic}`, {
      method: 'PUT',
      headers: {
        'Filename': 'state.json'
      },
      body: JSON.stringify(payload)
    });
    if (!ntfyRes.ok) throw new Error('Ntfy PUT failed');
    const ntfyEvt = await ntfyRes.json();

    state.lastCloudKey = ntfyEvt.id || rev;
    state.hasPendingPush = false;
    await writeLocalState({
      ...payload,
      lastCloudKey: state.lastCloudKey,
      lastRev: state.lastRev,
      hasPendingPush: false
    });

    setSyncIndicator('online', 'Cloud Synced');
  } catch {
    setSyncIndicator('local', 'Local + Offline Ready');
  }
}

async function pullFromCloud(silent = false) {
  if (state.isPulling) return;
  state.isPulling = true;
  if (!silent) setSyncIndicator('syncing', 'Checking Cloud...');

  try {
    if (state.firebaseUrl) {
      const base = state.firebaseUrl.replace(/\/+$/, '');
      const res = await fetch(
        `${base}/study_hub/${encodeURIComponent(state.syncKey)}.json?_t=${Date.now()}`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        const remote = await res.json();
        if (remote && Array.isArray(remote.items)) {
          const isDifferent = remote.rev
            ? remote.rev !== state.lastRev
            : (remote.updatedAt || 0) !== state.updatedAt;
          if (isDifferent) {
            await applyRemoteSnapshot(remote.items, remote.updatedAt, null, remote.rev || null);
          } else if (state.hasPendingPush) {
            await pushToCloud();
          }
        } else if (state.items.length > 0) {
          await pushToCloud();
        }
      }
      await syncPermanentVideoCatalog();
      setSyncIndicator('online', 'Synced (Firebase)');
      return;
    }

    const topic = getTopicName();
    const res = await fetch(
      `https://ntfy.sh/${topic}/json?poll=1&since=all&_t=${Date.now()}`,
      { cache: 'no-store' }
    );
    if (!res.ok) throw new Error('Ntfy poll failed');
    const text = await res.text();
    const lines = text.trim().split('\n').filter(Boolean);

    // Pick the latest snapshot by server arrival order (evt.time), immune to device clock skew
    let latestEntry = null;
    let latestServerTime = -1;
    for (const line of lines) {
      try {
        const evt = JSON.parse(line);
        if (evt.event !== 'message') continue;
        const srvTime = typeof evt.time === 'number' ? evt.time : 0;
        if (evt.attachment && evt.attachment.url && srvTime >= latestServerTime) {
          latestServerTime = srvTime;
          latestEntry = { key: evt.id, url: evt.attachment.url };
        } else if (evt.message && srvTime >= latestServerTime) {
          const msg = JSON.parse(evt.message);
          if (msg.key) {
            latestServerTime = srvTime;
            latestEntry = {
              key: msg.key,
              url: `https://bytebin.lucko.me/${encodeURIComponent(msg.key)}`,
              updatedAt: msg.updatedAt,
              rev: msg.rev || null
            };
          }
        }
      } catch {
        // Ignore malformed event
      }
    }

    if (latestEntry && latestEntry.key !== state.lastCloudKey) {
      const sep = latestEntry.url.includes('?') ? '&' : '?';
      const blobRes = await fetch(`${latestEntry.url}${sep}_t=${Date.now()}`, { cache: 'no-store' });
      if (blobRes.ok) {
        const remoteData = await blobRes.json();
        if (remoteData && Array.isArray(remoteData.items)) {
          await applyRemoteSnapshot(
            remoteData.items,
            remoteData.updatedAt || latestEntry.updatedAt,
            latestEntry.key,
            remoteData.rev || latestEntry.rev || null
          );
        }
      }
    } else if ((!latestEntry && state.items.length > 0) || state.hasPendingPush) {
      await pushToCloud();
    }

    await syncPermanentVideoCatalog();
    setSyncIndicator('online', 'Cloud Synced');
  } catch {
    await syncPermanentVideoCatalog().catch(() => {});
    if (!silent) setSyncIndicator('local', 'Saved Locally');
  } finally {
    state.isPulling = false;
  }
}

const CATALOG_SUBJECT_ALIASES = {
  'dbs2': 'datenbaksysteme ii',
  'dbs 2': 'datenbaksysteme ii',
  'datenbanksysteme 2': 'datenbaksysteme ii',
  'datenbanksysteme ii': 'datenbaksysteme ii',
  'mathe3': 'mathe 3',
  'mathe 3': 'mathe 3',
  'mathematik 3': 'mathe 3',
  'gdi': 'gdi'
};

function normalizeCatalogName(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeCatalogLesson(text) {
  return normalizeCatalogName(text).replace(/^0+(\d+)\b/, '$1');
}

async function syncPermanentVideoCatalog() {
  let catalog = null;
  const bust = Date.now();
  const urls = [
    `./videos-catalog.json?_t=${bust}`,
    `https://raw.githubusercontent.com/itslatef/Study-notes-study-hub/main/videos-catalog.json?_t=${bust}`
  ];
  for (const u of urls) {
    try {
      const r = await fetch(u, { cache: 'no-store' });
      if (r.ok) {
        const parsed = await r.json();
        if (parsed && Array.isArray(parsed.series)) {
          catalog = parsed;
          break;
        }
      }
    } catch {
      // Try fallback URL
    }
  }
  if (!catalog || !catalog.series.length) return false;

  let changed = false;
  const now = Date.now();

  for (const entry of catalog.series) {
    if (!entry || !entry.subject || !entry.lesson || !Array.isArray(entry.episodes) || !entry.episodes.length) continue;
    const entryUpdated = Number(entry.updatedAt) || now;
    const plName = entry.playlistName || 'Lecture Videos';

    // 1. Find or create Subject root folder
    const subjNorm = normalizeCatalogName(entry.subject);
    const subjTarget = CATALOG_SUBJECT_ALIASES[subjNorm] || subjNorm;
    const roots = state.items.filter(i => i.type === 'folder' && !i.parentId && !i.deletedAt);
    let subjFolder = roots.find(f => {
      const fn = normalizeCatalogName(f.name);
      return fn === subjTarget || (CATALOG_SUBJECT_ALIASES[fn] || fn) === subjTarget;
    }) || roots.find(f => {
      const fn = normalizeCatalogName(f.name);
      return fn && subjTarget && (fn.includes(subjTarget) || subjTarget.includes(fn));
    });

    if (!subjFolder) {
      subjFolder = {
        id: `fld-cat-${subjTarget.replace(/\s+/g, '-')}`,
        parentId: null,
        type: 'folder',
        name: entry.subject,
        color: '#6366f1',
        icon: '',
        updatedAt: entryUpdated
      };
      state.items.push(subjFolder);
      changed = true;
    }

    // 2. Find or create Lesson subfolder
    const lesTarget = normalizeCatalogLesson(entry.lesson);
    const children = state.items.filter(i => i.type === 'folder' && i.parentId === subjFolder.id && !i.deletedAt);
    let lessonFolder = children.find(f => normalizeCatalogLesson(f.name) === lesTarget)
      || children.find(f => {
        const fn = normalizeCatalogLesson(f.name);
        return fn && lesTarget && (fn.includes(lesTarget) || lesTarget.includes(fn));
      });

    if (!lessonFolder) {
      lessonFolder = {
        id: `fld-cat-${(entry.tag || lesTarget).replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}`,
        parentId: subjFolder.id,
        type: 'folder',
        name: entry.lesson,
        color: '#14b8a6',
        icon: '',
        updatedAt: entryUpdated
      };
      state.items.push(lessonFolder);
      changed = true;
    }

    // 3. Find or create Lecture Videos playlist inside Lesson folder
    const existingPls = state.items.filter(i => i.type === 'playlist' && i.parentId === lessonFolder.id);
    let targetPl = existingPls.find(p => !p.deletedAt && (p.name || '').trim().toLowerCase() === plName.toLowerCase());
    if (!targetPl) {
      targetPl = existingPls.find(p => !p.deletedAt && (!Array.isArray(p.episodes) || p.episodes.length === 0));
    }

    const stablePlId = `vid-cat-${(entry.tag || lesTarget).replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}`;
    if (!targetPl) {
      const deletedMatch = existingPls.find(p => p.id === stablePlId && p.deletedAt && p.deletedAt >= entryUpdated);
      if (deletedMatch) continue;
      targetPl = {
        id: stablePlId,
        parentId: lessonFolder.id,
        type: 'playlist',
        name: plName,
        episodes: entry.episodes,
        order: 0,
        updatedAt: entryUpdated
      };
      state.items.push(targetPl);
      changed = true;
    } else {
      const curUrls = (targetPl.episodes || []).map(e => `${e.number}|${e.title}|${e.url || ''}`).join('\n');
      const newUrls = entry.episodes.map(e => `${e.number}|${e.title}|${e.url || ''}`).join('\n');
      if (curUrls !== newUrls || targetPl.name !== plName) {
        targetPl.name = plName;
        targetPl.episodes = entry.episodes;
        targetPl.updatedAt = Math.max(targetPl.updatedAt || 0, entryUpdated);
        changed = true;
      }
    }
  }

  if (changed) {
    state.updatedAt = Math.max(state.updatedAt || 0, Number(catalog.updatedAt) || now);
    await writeLocalState({
      items: state.items,
      updatedAt: state.updatedAt,
      lastCloudKey: state.lastCloudKey,
      lastRev: state.lastRev,
      hasPendingPush: state.hasPendingPush
    });
    renderAll();
    if (state.viewingPlaylistId) {
      renderPlaylistViewer();
    }
  }
  return changed;
}

function subscribeRealtimeCloud() {
  if (state.sseReconnectTimer) {
    clearTimeout(state.sseReconnectTimer);
    state.sseReconnectTimer = null;
  }
  if (state.sse) {
    state.sse.close();
    state.sse = null;
  }
  if (state.firebaseUrl) return;

  try {
    const topic = getTopicName();
    const es = new EventSource(`https://ntfy.sh/${topic}/sse`);
    es.onmessage = async (e) => {
      try {
        const evt = JSON.parse(e.data);
        let entry = null;
        if (evt.attachment && evt.attachment.url) {
          entry = { key: evt.id, url: evt.attachment.url };
        } else if (evt.message) {
          const pointer = JSON.parse(evt.message);
          if (pointer.key) {
            entry = {
              key: pointer.key,
              url: `https://bytebin.lucko.me/${encodeURIComponent(pointer.key)}`,
              updatedAt: pointer.updatedAt,
              rev: pointer.rev || null
            };
          }
        }
        if (entry && entry.key && entry.key !== state.lastCloudKey) {
          const sep = entry.url.includes('?') ? '&' : '?';
          const blobRes = await fetch(`${entry.url}${sep}_t=${Date.now()}`, { cache: 'no-store' });
          if (blobRes.ok) {
            const remoteData = await blobRes.json();
            if (remoteData && Array.isArray(remoteData.items)) {
              await applyRemoteSnapshot(
                remoteData.items,
                remoteData.updatedAt || entry.updatedAt,
                entry.key,
                remoteData.rev || entry.rev || null
              );
              setSyncIndicator('online', 'Live Synced');
            }
          }
        }
      } catch {
        // Ignore non-JSON messages
      }
    };
    es.onerror = () => {
      if (state.sse === es) {
        es.close();
        state.sse = null;
      }
      if (!state.sseReconnectTimer && document.visibilityState === 'visible') {
        state.sseReconnectTimer = setTimeout(() => {
          state.sseReconnectTimer = null;
          subscribeRealtimeCloud();
          pullFromCloud(true);
        }, 3000);
      }
    };
    state.sse = es;
  } catch {
    // Ignore SSE connection error
  }
}

function startAutoSyncListeners() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      pullFromCloud(true);
      if (!state.firebaseUrl && (!state.sse || state.sse.readyState === EventSource.CLOSED)) {
        subscribeRealtimeCloud();
      }
    }
  });

  window.addEventListener('focus', () => {
    pullFromCloud(true);
  });

  window.addEventListener('online', () => {
    pullFromCloud(true);
    subscribeRealtimeCloud();
  });

  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      pullFromCloud(true);
    }
  }, 15000);
}

// --- Data Helpers ---
function compareByCustomOrder(a, b) {
  const aHas = typeof a.order === 'number';
  const bHas = typeof b.order === 'number';
  if (aHas && bHas && a.order !== b.order) return a.order - b.order;
  if (aHas !== bHas) return aHas ? -1 : 1;
  return (b.updatedAt || 0) - (a.updatedAt || 0);
}

function getNextFirstOrder(parentId) {
  const siblings = state.items.filter(i => !i.deletedAt && i.parentId === parentId);
  const orders = siblings.map(i => i.order).filter(o => typeof o === 'number');
  return orders.length > 0 ? Math.min(...orders) - 1 : 0;
}

async function reorderSiblingItems(draggedId, targetId) {
  if (!draggedId || !targetId || draggedId === targetId) return;
  const dragged = state.items.find(i => i.id === draggedId && !i.deletedAt);
  const target = state.items.find(i => i.id === targetId && !i.deletedAt);
  if (!dragged || !target || dragged.parentId !== target.parentId) return;

  const siblings = state.items
    .filter(i => !i.deletedAt && i.parentId === dragged.parentId)
    .sort(compareByCustomOrder);

  const fromIdx = siblings.findIndex(i => i.id === draggedId);
  const toIdx = siblings.findIndex(i => i.id === targetId);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;

  const [moved] = siblings.splice(fromIdx, 1);
  siblings.splice(toIdx, 0, moved);
  siblings.forEach((item, idx) => { item.order = idx; });

  state.updatedAt = Date.now();
  renderAll();
  await pushToCloud();
}

async function stepSiblingOrder(itemId, delta) {
  const item = state.items.find(i => i.id === itemId && !i.deletedAt);
  if (!item) return;
  const siblings = state.items
    .filter(i => !i.deletedAt && i.parentId === item.parentId)
    .sort(compareByCustomOrder);

  const idx = siblings.findIndex(i => i.id === itemId);
  const newIdx = idx + delta;
  if (idx === -1 || newIdx < 0 || newIdx >= siblings.length) return;

  const [moved] = siblings.splice(idx, 1);
  siblings.splice(newIdx, 0, moved);
  siblings.forEach((it, i) => { it.order = i; });

  state.updatedAt = Date.now();
  state.openMenuFileId = null;
  renderAll();
  await pushToCloud();
}

function purgeExpiredTrash() {
  const now = Date.now();
  const prevLen = state.items.length;
  state.items = state.items.filter(item => !item.deletedAt || (now - item.deletedAt) < TRASH_RETENTION_MS);
  return state.items.length !== prevLen;
}

function countDirectChildren(folderId) {
  return state.items.filter(item => !item.deletedAt && item.parentId === folderId).length;
}

function getDescendantsIds(folderId) {
  const ids = [folderId];
  const children = state.items.filter(i => i.parentId === folderId);
  for (const child of children) {
    if (child.type === 'folder') {
      ids.push(...getDescendantsIds(child.id));
    } else {
      ids.push(child.id);
    }
  }
  return ids;
}

function getVisibleGridItems() {
  const isTrash = state.currentFolderId === TRASH_VIEW_ID;
  const query = state.searchQuery.trim().toLowerCase();
  return state.items.filter(item => {
    if (isTrash) {
      if (!item.deletedAt) return false;
      if (query) {
        return (
          item.name.toLowerCase().includes(query) ||
          (item.icon && item.icon.toLowerCase().includes(query)) ||
          (item.url && item.url.toLowerCase().includes(query))
        );
      }
      return true;
    }
    if (item.deletedAt) return false;
    if (query) {
      return (
        item.name.toLowerCase().includes(query) ||
        (item.icon && item.icon.toLowerCase().includes(query)) ||
        (item.url && item.url.toLowerCase().includes(query))
      );
    }
    return item.parentId === state.currentFolderId;
  });
}

function getBreadcrumbTrail(folderId) {
  const trail = [];
  let currId = folderId;
  const visited = new Set();
  while (currId && !visited.has(currId)) {
    visited.add(currId);
    const folder = state.items.find(i => i.id === currId && i.type === 'folder');
    if (!folder) break;
    trail.unshift(folder);
    currId = folder.parentId;
  }
  return trail;
}

function expandAncestors(folderId) {
  const trail = getBreadcrumbTrail(folderId);
  for (const f of trail) {
    state.expandedFolders.add(f.id);
  }
}

function formatShortDate(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric'
  });
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
}

function escapeAttr(str) {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// --- Rendering Functions ---
function renderSidebarTree() {
  const treeEl = document.getElementById('folderTree');
  const rootNav = document.getElementById('navAllRoot');
  const trashNav = document.getElementById('navTrash');
  const totalBadge = document.getElementById('totalItemsBadge');
  const trashBadge = document.getElementById('trashItemsBadge');

  const activeItems = state.items.filter(i => !i.deletedAt);
  const trashedItems = state.items.filter(i => Boolean(i.deletedAt));

  totalBadge.textContent = activeItems.length;
  if (trashBadge) trashBadge.textContent = trashedItems.length;

  rootNav.classList.toggle('active', state.currentFolderId === null && !state.viewingFileId);
  if (trashNav) trashNav.classList.toggle('active', state.currentFolderId === TRASH_VIEW_ID && !state.viewingFileId);

  const folders = activeItems
    .filter(i => i.type === 'folder')
    .sort(compareByCustomOrder);

  const leaves = activeItems
    .filter(i => i.type === 'file' || i.type === 'link' || i.type === 'playlist')
    .sort(compareByCustomOrder);

  function buildSubtree(parentId, depth = 0) {
    const childFolders = folders.filter(f => f.parentId === parentId);
    const childLeaves = leaves.filter(f => f.parentId === parentId);
    if (childFolders.length === 0 && childLeaves.length === 0) return '';

    const padLeft = 10 + depth * 14;

    const foldersHtml = childFolders
      .map(folder => {
        const hasChildren = folders.some(f => f.parentId === folder.id) || leaves.some(f => f.parentId === folder.id);
        const isExpanded = state.expandedFolders.has(folder.id);
        const isActive = state.currentFolderId === folder.id && !state.viewingFileId;
        const count = countDirectChildren(folder.id);

        return `
          <div>
            <div class="tree-row ${isActive ? 'active' : ''}" style="padding-left: ${padLeft}px" data-folder-id="${folder.id}">
              <button
                type="button"
                class="tree-toggle w-5 h-5 flex items-center justify-center rounded hover:bg-white/10 text-gray-400 shrink-0 ${hasChildren ? '' : 'invisible'}"
                data-toggle-id="${folder.id}"
              >
                <i data-lucide="${isExpanded ? 'chevron-down' : 'chevron-right'}" class="w-3.5 h-3.5"></i>
              </button>
              <span class="w-3 h-3 rounded-sm shrink-0" style="background-color: ${folder.color || '#ff6b4a'}"></span>
              <span class="flex-1 truncate">${escapeHtml(folder.name)}</span>
              <span class="text-[11px] text-gray-400">${count}</span>
            </div>
            ${hasChildren && isExpanded ? `<div class="space-y-0.5">${buildSubtree(folder.id, depth + 1)}</div>` : ''}
          </div>
        `;
      })
      .join('');

    const leavesHtml = childLeaves
      .map(item => {
        if (item.type === 'playlist') {
          const isViewing = state.viewingPlaylistId === item.id;
          return `
            <div class="tree-row ${isViewing ? 'active' : ''}" style="padding-left: ${padLeft + 22}px" data-tree-playlist="${item.id}">
              <i data-lucide="play-circle" class="w-3.5 h-3.5 text-purple-400 shrink-0"></i>
              <span class="flex-1 truncate text-xs text-gray-300">${escapeHtml(item.name)}</span>
            </div>
          `;
        }
        if (item.type === 'link') {
          return `
            <div class="tree-row" style="padding-left: ${padLeft + 22}px" data-tree-link-url="${escapeAttr(item.url)}">
              <i data-lucide="external-link" class="w-3.5 h-3.5 text-emerald-400 shrink-0"></i>
              <span class="flex-1 truncate text-xs text-gray-300">${escapeHtml(item.name)}</span>
            </div>
          `;
        }
        const isViewing = state.viewingFileId === item.id;
        return `
          <div class="tree-row ${isViewing ? 'active' : ''}" style="padding-left: ${padLeft + 22}px" data-tree-file-id="${item.id}">
            <i data-lucide="file-code" class="w-3.5 h-3.5 text-sky-400 shrink-0"></i>
            <span class="flex-1 truncate text-xs text-gray-300">${escapeHtml(item.name)}</span>
          </div>
        `;
      })
      .join('');

    return foldersHtml + leavesHtml;
  }

  treeEl.innerHTML = buildSubtree(null, 0);
}

function renderBreadcrumbs() {
  const bar = document.getElementById('breadcrumbBar');
  if (state.currentFolderId === TRASH_VIEW_ID) {
    const trashedCount = state.items.filter(i => Boolean(i.deletedAt)).length;
    bar.innerHTML = `
      <button type="button" data-bc-id="" class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg hover:bg-white/5 text-gray-400 shrink-0 transition">
        <i data-lucide="home" class="w-4 h-4 text-[#ff6b4a]"></i>
        <span>All Notes</span>
      </button>
      <i data-lucide="chevron-right" class="w-4 h-4 text-gray-600 shrink-0"></i>
      <span class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-rose-300 font-semibold bg-rose-500/10 border border-rose-500/20 shrink-0">
        <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
        <span>Trash (Auto-purges after 7 days)</span>
      </span>
      ${trashedCount > 0 ? `
        <button type="button" data-empty-trash="1" class="ml-2 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/30 text-xs font-semibold text-rose-300 shrink-0 transition">
          Empty Trash
        </button>
      ` : ''}
    `;
    return;
  }

  const trail = getBreadcrumbTrail(state.currentFolderId);

  let html = `
    <button type="button" data-bc-id="" class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg hover:bg-white/5 ${
      state.currentFolderId === null ? 'text-white font-semibold' : 'text-gray-400'
    } shrink-0 transition">
      <i data-lucide="home" class="w-4 h-4 text-[#ff6b4a]"></i>
      <span>All Notes</span>
    </button>
  `;

  trail.forEach((folder, idx) => {
    const isLast = idx === trail.length - 1;
    html += `
      <i data-lucide="chevron-right" class="w-4 h-4 text-gray-600 shrink-0"></i>
      <button
        type="button"
        data-bc-id="${folder.id}"
        class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg hover:bg-white/5 ${
          isLast ? 'text-white font-semibold bg-white/[0.04]' : 'text-gray-400'
        } shrink-0 max-w-[180px] truncate transition"
      >
        <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${folder.color}"></span>
        <span class="truncate">${escapeHtml(folder.name)}</span>
      </button>
    `;
  });

  bar.innerHTML = html;
}

function renderBulkBar() {
  const bar = document.getElementById('bulkActionBar');
  const selectBtn = document.getElementById('selectModeBtn');
  const countBadge = document.getElementById('selectedCountBadge');
  if (!bar) return;

  if (state.selectMode && state.currentFolderId !== TRASH_VIEW_ID) {
    bar.classList.remove('hidden');
    bar.classList.add('flex');
    if (countBadge) countBadge.textContent = `${state.selectedIds.size} selected`;
    if (selectBtn) selectBtn.classList.add('border-[#ff6b4a]', 'text-white', 'bg-[#ff6b4a]/15');
  } else {
    bar.classList.add('hidden');
    bar.classList.remove('flex');
    if (selectBtn) selectBtn.classList.remove('border-[#ff6b4a]', 'text-white', 'bg-[#ff6b4a]/15');
  }
}

function renderGrid() {
  const grid = document.getElementById('itemsGrid');
  const emptyState = document.getElementById('emptyState');
  const isTrash = state.currentFolderId === TRASH_VIEW_ID;

  let visibleItems = getVisibleGridItems();

  // Sort by user's custom order (newest items default to first)
  visibleItems.sort((a, b) => {
    if (isTrash) return (b.deletedAt || 0) - (a.deletedAt || 0);
    return compareByCustomOrder(a, b);
  });

  if (visibleItems.length === 0) {
    grid.innerHTML = '';
    emptyState.classList.remove('hidden');
    const emptyTitle = emptyState.querySelector('h2');
    const emptyDesc = emptyState.querySelector('p');
    if (emptyTitle && emptyDesc) {
      if (isTrash) {
        emptyTitle.textContent = 'Trash is empty';
        emptyDesc.textContent = 'Deleted items stay here for 7 days before being permanently removed.';
      } else {
        emptyTitle.textContent = 'This folder is empty';
        emptyDesc.innerHTML = 'Tap the <span class="text-[#ff6b4a] font-bold">+</span> button at the bottom right to create a custom study folder or paste an HTML file.';
      }
    }
    return;
  }

  emptyState.classList.add('hidden');

  if (isTrash) {
    const now = Date.now();
    grid.innerHTML = visibleItems
      .map(item => {
        const msLeft = Math.max(0, TRASH_RETENTION_MS - (now - (item.deletedAt || now)));
        const daysLeft = Math.max(1, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
        const badgeLabel = item.type === 'folder' ? 'FOLDER' : item.type === 'link' ? 'LINK' : 'HTML';
        const iconName = item.type === 'folder' ? 'folder' : item.type === 'link' ? 'external-link' : 'file-code-2';
        return `
          <div class="sn-file-card group border-rose-500/20">
            <div class="sn-file-preview-wrap flex flex-col items-center justify-center bg-gradient-to-br from-[#25181a] via-[#1b181c] to-[#161616] p-4">
              <div class="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-400/25 text-rose-300 flex items-center justify-center mb-2">
                <i data-lucide="${iconName}" class="w-5 h-5"></i>
              </div>
              <span class="text-[11px] text-rose-300/90 font-medium">${daysLeft}d left before purge</span>
              <span class="absolute top-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md bg-black/65 text-[10px] font-semibold text-gray-300 uppercase tracking-wider">
                ${badgeLabel}
              </span>
            </div>
            <div class="p-3.5 bg-[#1b1b1b] flex flex-col gap-2">
              <h3 class="font-semibold text-sm text-gray-100 truncate">${escapeHtml(item.name)}</h3>
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  data-restore-item="${item.id}"
                  class="flex-1 flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-[11px] font-semibold text-emerald-300 transition"
                >
                  <i data-lucide="rotate-ccw" class="w-3 h-3"></i>
                  <span>Restore</span>
                </button>
                <button
                  type="button"
                  data-purge-item="${item.id}"
                  class="flex-1 flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-[11px] font-semibold text-rose-300 transition"
                >
                  <i data-lucide="trash-2" class="w-3 h-3"></i>
                  <span>Delete Forever</span>
                </button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
    return;
  }

  grid.innerHTML = visibleItems
    .map(item => {
      const isSelected = state.selectedIds.has(item.id);
      const selectBadge = state.selectMode
        ? `
          <button
            type="button"
            data-toggle-select="${item.id}"
            class="absolute top-2.5 left-2.5 z-30 w-7 h-7 rounded-lg flex items-center justify-center border transition ${
              isSelected
                ? 'bg-[#ff6b4a] border-white text-white shadow-lg'
                : 'bg-black/65 border-white/30 text-transparent hover:border-white'
            }"
          >
            <i data-lucide="check" class="w-4 h-4"></i>
          </button>
        `
        : '';

      if (item.type === 'folder') {
        const count = countDirectChildren(item.id);
        const bg = item.color || '#ff5733';
        const icon = item.icon ?? '';
        const menuOpen = state.openMenuFileId === item.id;

        return `
          <div class="sn-folder-card ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}" draggable="${!state.searchQuery}" data-drag-id="${item.id}" style="background: linear-gradient(145deg, ${bg}, ${bg}dd);" data-open-folder="${item.id}">
            ${selectBadge}
            <!-- Top Row: Item Count at Top-Left + 3-Dots / Quick Actions -->
            <div class="relative z-20 flex items-center justify-between">
              <span class="${state.selectMode ? 'ml-8' : ''} inline-flex items-center justify-center min-w-[28px] h-7 px-2.5 rounded-full bg-black/25 backdrop-blur-xs text-white font-bold text-xs shadow-xs">
                ${count}
              </span>
              <div class="relative mr-14">
                <button
                  type="button"
                  title="Folder Actions"
                  data-file-menu="${item.id}"
                  class="w-7 h-7 rounded-full bg-black/35 hover:bg-black/60 text-white flex items-center justify-center transition"
                >
                  <i data-lucide="more-vertical" class="w-3.5 h-3.5"></i>
                </button>
                <div class="${menuOpen ? 'flex' : 'hidden'} flex-col w-36 mt-1.5 right-0 absolute rounded-xl bg-[#222222] border border-white/15 shadow-2xl overflow-hidden z-30">
                  <button
                    type="button"
                    data-edit-folder="${item.id}"
                    class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-amber-300 hover:bg-white/10 text-left transition"
                  >
                    <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                    <span>Edit Folder</span>
                  </button>
                  <button
                    type="button"
                    data-move-item="${item.id}"
                    class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-sky-300 hover:bg-white/10 text-left border-t border-white/5 transition"
                  >
                    <i data-lucide="folder-input" class="w-3.5 h-3.5"></i>
                    <span>Move</span>
                  </button>
                  <div class="flex items-center border-t border-white/5">
                    <button
                      type="button"
                      data-order-earlier="${item.id}"
                      title="Move Earlier"
                      class="flex-1 flex items-center justify-center gap-1 py-2 text-xs font-medium text-gray-300 hover:bg-white/10 transition"
                    >
                      <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>
                      <span>Before</span>
                    </button>
                    <button
                      type="button"
                      data-order-later="${item.id}"
                      title="Move Later"
                      class="flex-1 flex items-center justify-center gap-1 py-2 text-xs font-medium text-gray-300 hover:bg-white/10 border-l border-white/5 transition"
                    >
                      <span>After</span>
                      <i data-lucide="arrow-right" class="w-3.5 h-3.5"></i>
                    </button>
                  </div>
                  <button
                    type="button"
                    data-delete-item="${item.id}"
                    class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-rose-400 hover:bg-rose-500/20 text-left border-t border-white/5 transition"
                  >
                    <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                    <span>Move to Trash</span>
                  </button>
                </div>
              </div>
            </div>

            <!-- Optional Center Watermark Icon/Symbol -->
            ${icon ? `<div class="sn-folder-watermark">${escapeHtml(icon)}</div>` : ''}

            <!-- Bottom-Left Folder Title -->
            <div class="relative z-10 mt-auto pt-6">
              <h3 class="font-bold text-white text-base sm:text-lg leading-snug line-clamp-2 drop-shadow-xs">
                ${escapeHtml(item.name)}
              </h3>
            </div>
          </div>
        `;
      }

      if (item.type === 'playlist') {
        const menuOpen = state.openMenuFileId === item.id;
        const eps = Array.isArray(item.episodes) ? item.episodes : [];
        return `
          <div class="sn-file-card group ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}" draggable="${!state.searchQuery}" data-drag-id="${item.id}" data-open-playlist="${item.id}" data-card-id="${item.id}">
            ${selectBadge}
            <div class="absolute top-2.5 right-2.5 z-30">
              <button
                type="button"
                title="More Actions"
                data-file-menu="${item.id}"
                class="w-8 h-8 rounded-full bg-black/70 hover:bg-black/90 text-white flex items-center justify-center backdrop-blur-xs border border-white/15 transition"
              >
                <i data-lucide="more-vertical" class="w-4 h-4"></i>
              </button>
              <div class="${menuOpen ? 'flex' : 'hidden'} flex-col w-36 mt-1.5 right-0 absolute rounded-xl bg-[#222222] border border-white/15 shadow-2xl overflow-hidden z-40">
                <button
                  type="button"
                  data-edit-playlist="${item.id}"
                  class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-purple-300 hover:bg-white/10 text-left transition"
                >
                  <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                  <span>Rename Series</span>
                </button>
                <button
                  type="button"
                  data-move-item="${item.id}"
                  class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-sky-300 hover:bg-white/10 text-left border-t border-white/5 transition"
                >
                  <i data-lucide="folder-input" class="w-3.5 h-3.5"></i>
                  <span>Move</span>
                </button>
                <div class="flex items-center border-t border-white/5">
                  <button
                    type="button"
                    data-order-earlier="${item.id}"
                    title="Move Earlier"
                    class="flex-1 flex items-center justify-center gap-1 py-2 text-xs font-medium text-gray-300 hover:bg-white/10 transition"
                  >
                    <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>
                    <span>Before</span>
                  </button>
                  <button
                    type="button"
                    data-order-later="${item.id}"
                    title="Move Later"
                    class="flex-1 flex items-center justify-center gap-1 py-2 text-xs font-medium text-gray-300 hover:bg-white/10 border-l border-white/5 transition"
                  >
                    <span>After</span>
                    <i data-lucide="arrow-right" class="w-3.5 h-3.5"></i>
                  </button>
                </div>
                <button
                  type="button"
                  data-delete-item="${item.id}"
                  class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-rose-400 hover:bg-rose-500/20 text-left border-t border-white/5 transition"
                >
                  <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                  <span>Move to Trash</span>
                </button>
              </div>
            </div>
            <div class="sn-file-preview-wrap flex flex-col items-center justify-center bg-gradient-to-br from-[#231833] via-[#1c1629] to-[#1a1a1a] p-4 rounded-t-[21px]">
              <div class="w-12 h-12 rounded-2xl bg-purple-500/20 border border-purple-400/30 text-purple-300 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
                <i data-lucide="play-circle" class="w-6 h-6"></i>
              </div>
              <span class="text-xs font-semibold text-purple-200">${eps.length} ${eps.length === 1 ? 'Episode' : 'Episodes'}</span>
              <span class="${state.selectMode ? 'left-11' : 'left-2.5'} absolute top-2.5 z-10 px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-xs text-[10px] font-semibold text-purple-300 uppercase tracking-wider">
                VIDEOS
              </span>
            </div>
            <div class="p-3.5 bg-[#1b1b1b] rounded-b-[21px] flex flex-col gap-1">
              <h3 class="font-semibold text-sm text-gray-100 truncate">${escapeHtml(item.name)}</h3>
              <div class="flex items-center justify-between text-[11px] text-gray-400">
                <span>${formatShortDate(item.updatedAt)}</span>
                <span class="text-purple-400 font-medium group-hover:underline">Watch →</span>
              </div>
            </div>
          </div>
        `;
      }

      if (item.type === 'link') {
        const menuOpen = state.openMenuFileId === item.id;
        let hostLabel = '';
        try {
          hostLabel = new URL(item.url).hostname.replace(/^www\./, '');
        } catch {
          hostLabel = item.url || '';
        }
        return `
          <div class="sn-file-card group ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}" draggable="${!state.searchQuery}" data-drag-id="${item.id}" data-open-link="${escapeAttr(item.url)}" data-card-id="${item.id}">
            ${selectBadge}
            <div class="absolute top-2.5 right-2.5 z-30">
              <button
                type="button"
                title="More Actions"
                data-file-menu="${item.id}"
                class="w-8 h-8 rounded-full bg-black/70 hover:bg-black/90 text-white flex items-center justify-center backdrop-blur-xs border border-white/15 transition"
              >
                <i data-lucide="more-vertical" class="w-4 h-4"></i>
              </button>
              <div class="${menuOpen ? 'flex' : 'hidden'} flex-col w-36 mt-1.5 right-0 absolute rounded-xl bg-[#222222] border border-white/15 shadow-2xl overflow-hidden z-40">
                <button
                  type="button"
                  data-edit-link="${item.id}"
                  class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-white/10 text-left transition"
                >
                  <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                  <span>Edit Link</span>
                </button>
                <button
                  type="button"
                  data-move-item="${item.id}"
                  class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-sky-300 hover:bg-white/10 text-left border-t border-white/5 transition"
                >
                  <i data-lucide="folder-input" class="w-3.5 h-3.5"></i>
                  <span>Move</span>
                </button>
                <div class="flex items-center border-t border-white/5">
                  <button
                    type="button"
                    data-order-earlier="${item.id}"
                    title="Move Earlier"
                    class="flex-1 flex items-center justify-center gap-1 py-2 text-xs font-medium text-gray-300 hover:bg-white/10 transition"
                  >
                    <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>
                    <span>Before</span>
                  </button>
                  <button
                    type="button"
                    data-order-later="${item.id}"
                    title="Move Later"
                    class="flex-1 flex items-center justify-center gap-1 py-2 text-xs font-medium text-gray-300 hover:bg-white/10 border-l border-white/5 transition"
                  >
                    <span>After</span>
                    <i data-lucide="arrow-right" class="w-3.5 h-3.5"></i>
                  </button>
                </div>
                <button
                  type="button"
                  data-delete-item="${item.id}"
                  class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-rose-400 hover:bg-rose-500/20 text-left border-t border-white/5 transition"
                >
                  <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                  <span>Move to Trash</span>
                </button>
              </div>
            </div>
            <div class="sn-file-preview-wrap flex flex-col items-center justify-center bg-gradient-to-br from-[#182620] via-[#161c24] to-[#1a1a1a] p-4 rounded-t-[21px]">
              <div class="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/25 text-emerald-400 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
                <i data-lucide="external-link" class="w-6 h-6"></i>
              </div>
              <span class="text-[11px] text-gray-400 truncate max-w-full px-2">${escapeHtml(hostLabel)}</span>
              <span class="${state.selectMode ? 'left-11' : 'left-2.5'} absolute top-2.5 z-10 px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-xs text-[10px] font-semibold text-emerald-300 uppercase tracking-wider">
                LINK
              </span>
            </div>
            <div class="p-3.5 bg-[#1b1b1b] rounded-b-[21px] flex flex-col gap-1">
              <h3 class="font-semibold text-sm text-gray-100 truncate">${escapeHtml(item.name)}</h3>
              <div class="flex items-center justify-between text-[11px] text-gray-400">
                <span>${formatShortDate(item.updatedAt)}</span>
                <span class="text-emerald-400 font-medium group-hover:underline">Open Link ↗</span>
              </div>
            </div>
          </div>
        `;
      }

      // File Card with 3-dots (...) menu for Edit Code, Move & Delete
      const menuOpen = state.openMenuFileId === item.id;
      return `
        <div class="sn-file-card group ${isSelected ? 'sn-selected-card' : ''} ${menuOpen ? 'sn-menu-open' : ''}" draggable="${!state.searchQuery}" data-drag-id="${item.id}" data-open-file="${item.id}">
          ${selectBadge}
          <div class="absolute top-2.5 right-2.5 z-30">
            <button
              type="button"
              title="More Actions"
              data-file-menu="${item.id}"
              class="w-8 h-8 rounded-full bg-black/70 hover:bg-black/90 text-white flex items-center justify-center backdrop-blur-xs border border-white/15 transition"
            >
              <i data-lucide="more-vertical" class="w-4 h-4"></i>
            </button>
            <div class="${menuOpen ? 'flex' : 'hidden'} flex-col w-36 mt-1.5 right-0 absolute rounded-xl bg-[#222222] border border-white/15 shadow-2xl overflow-hidden z-40">
              <button
                type="button"
                data-edit-file="${item.id}"
                class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-sky-300 hover:bg-white/10 text-left transition"
              >
                <i data-lucide="code-2" class="w-3.5 h-3.5"></i>
                <span>Edit Code</span>
              </button>
              <button
                type="button"
                data-move-item="${item.id}"
                class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-amber-300 hover:bg-white/10 text-left border-t border-white/5 transition"
              >
                <i data-lucide="folder-input" class="w-3.5 h-3.5"></i>
                <span>Move</span>
              </button>
              <div class="flex items-center border-t border-white/5">
                <button
                  type="button"
                  data-order-earlier="${item.id}"
                  title="Move Earlier"
                  class="flex-1 flex items-center justify-center gap-1 py-2 text-xs font-medium text-gray-300 hover:bg-white/10 transition"
                >
                  <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>
                  <span>Before</span>
                </button>
                <button
                  type="button"
                  data-order-later="${item.id}"
                  title="Move Later"
                  class="flex-1 flex items-center justify-center gap-1 py-2 text-xs font-medium text-gray-300 hover:bg-white/10 border-l border-white/5 transition"
                >
                  <span>After</span>
                  <i data-lucide="arrow-right" class="w-3.5 h-3.5"></i>
                </button>
              </div>
              <button
                type="button"
                data-delete-item="${item.id}"
                class="flex items-center gap-2 px-3 py-2 text-xs font-medium text-rose-400 hover:bg-rose-500/20 text-left border-t border-white/5 transition"
              >
                <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                <span>Move to Trash</span>
              </button>
            </div>
          </div>
          <div class="sn-file-preview-wrap rounded-t-[21px]">
            <iframe
              class="sn-file-preview-iframe"
              loading="lazy"
              tabindex="-1"
              srcdoc="${escapeAttr(item.htmlContent)}"
            ></iframe>
            <span class="${state.selectMode ? 'left-11' : 'left-2.5'} absolute top-2.5 z-10 px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-xs text-[10px] font-semibold text-amber-300 uppercase tracking-wider">
              HTML
            </span>
          </div>
          <div class="p-3.5 bg-[#1b1b1b] rounded-b-[21px] flex flex-col gap-1">
            <h3 class="font-semibold text-sm text-gray-100 truncate">${escapeHtml(item.name)}</h3>
            <div class="flex items-center justify-between text-[11px] text-gray-400">
              <span>${formatShortDate(item.updatedAt)}</span>
              <span class="text-[#ff6b4a] font-medium group-hover:underline">Open Note →</span>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderAll() {
  purgeExpiredTrash();
  renderSidebarTree();
  renderBreadcrumbs();
  renderBulkBar();
  renderGrid();
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

// --- Embedded AI Copilot Sidebar (OpenRouter) ---
const DEFAULT_KEY = 'sk-or-v1-' + '044d11b4ce4b342f8bdd8aee59a493a40cf0bd0341ed037b82d01cf8c235c874';
state.chatHistory = {};
state.modelsLoaded = false;

['study_notes_openrouter_key', 'study_notes_gemini_key'].forEach(k => {
  const val = localStorage.getItem(k);
  if (val && !val.trim().toLowerCase().startsWith('sk-or-')) {
    localStorage.removeItem(k);
  }
});

async function loadFreeOpenRouterModels() {
  if (state.modelsLoaded) return;
  const select = document.getElementById('aiModelSelect');
  if (!select) return;
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models');
    if (!res.ok) return;
    const json = await res.json();
    const list = Array.isArray(json?.data) ? json.data : [];
    const freeModels = list.filter(m => typeof m.id === 'string' && m.id.endsWith(':free'));

    const priorityRank = (id) => {
      const lower = id.toLowerCase();
      if (lower.includes('deepseek')) return 1;
      if (lower.includes('qwen')) return 2;
      if (lower.includes('gemini')) return 3;
      if (lower.includes('llama')) return 4;
      return 5;
    };

    freeModels.sort((a, b) => {
      const pa = priorityRank(a.id);
      const pb = priorityRank(b.id);
      if (pa !== pb) return pa - pb;
      return (a.name || a.id).localeCompare(b.name || b.id);
    });

    const currentVal = select.value || 'openrouter/free';
    select.innerHTML = `<option value="openrouter/free">✨ Auto Best Free (Smart Router)</option>` +
      freeModels.map(m => {
        const cleanName = (m.name || m.id).replace(/\s*\(free\)\s*/ig, '').trim();
        return `<option value="${escapeAttr(m.id)}">${escapeHtml(cleanName)}</option>`;
      }).join('');
    if ([...select.options].some(o => o.value === currentVal)) {
      select.value = currentVal;
    }
    state.modelsLoaded = true;
  } catch {
    // Keep default Smart Router option
  }
}

async function ensureMathAndMarkdownLoaded() {
  if (!document.querySelector('link[href*="katex"]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css';
    document.head.appendChild(link);
  }
  const loadScript = (src) => new Promise((res) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = res;
    s.onerror = res;
    document.head.appendChild(s);
  });
  if (!window.marked) await loadScript('https://cdn.jsdelivr.net/npm/marked/marked.min.js');
  if (!window.katex) await loadScript('https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js');
  renderAiMessages();
}
ensureMathAndMarkdownLoaded();

if ('caches' in window) {
  caches.keys().then(keys => keys.filter(k => k !== 'sn-study-hub-v24').forEach(k => caches.delete(k))).catch(() => {});
}

function formatAIChatResponse(raw) {
  if (!raw) return '';
  let mathBlocks = [];
  // 1. Extract and render block math \[...\] and $$...$$
  let text = raw.replace(/(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])/g, (match) => {
    let tex = match.slice(2, -2).trim();
    let html = window.katex ? window.katex.renderToString(tex, { displayMode: true, throwOnError: false }) : match;
    mathBlocks.push(html);
    return `@@MATHBLOCK${mathBlocks.length - 1}@@`;
  });
  // 2. Extract and render inline math \(...\) and $...$
  text = text.replace(/(\\\([\s\S]*?\\\)|\$[^\$\n]+?\$)/g, (match) => {
    let tex = match.startsWith('\\(') ? match.slice(2, -2) : match.slice(1, -1);
    let html = window.katex ? window.katex.renderToString(tex.trim(), { displayMode: false, throwOnError: false }) : match;
    mathBlocks.push(html);
    return `@@MATHBLOCK${mathBlocks.length - 1}@@`;
  });
  // 3. Parse Markdown (headers ###, bold, tables, lists)
  let parsed = window.marked
    ? window.marked.parse(text)
    : text
        .replace(/^###\s+(.*)$/gm, '<h3>$1</h3>')
        .replace(/^##\s+(.*)$/gm, '<h2>$1</h2>')
        .replace(/^#\s+(.*)$/gm, '<h1>$1</h1>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\n/g, '<br>');
  // 4. Restore rendered KaTeX HTML
  return parsed.replace(/@@MATH(?:_?BLOCK_?)(\d+)@@/g, (_, idx) => mathBlocks[Number(idx)]);
}

function renderAiMessages() {
  const container = document.getElementById('aiMessages');
  if (!container) return;
  const fileId = state.viewingFileId || 'global';
  const historyList = state.chatHistory[fileId] || [];

  if (historyList.length === 0) {
    container.innerHTML = `
      <div dir="auto" class="p-3 rounded-2xl bg-white/[0.04] border border-white/10 text-xs text-gray-400 leading-relaxed">
        ✨ <strong class="text-gray-200">AI Study Tutor Ready.</strong><br>
        Ask any question about this lesson or highlight text inside the document before sending.
      </div>
    `;
    return;
  }

  container.innerHTML = historyList
    .map(msg => `
      <div dir="auto" class="ai-msg-bubble p-3 rounded-2xl text-xs sm:text-sm leading-relaxed overflow-x-auto ${
        msg.role === 'user'
          ? 'bg-[#ff6b4a]/20 border border-[#ff6b4a]/30 text-white ml-6'
          : 'bg-white/[0.06] border border-white/10 text-gray-100 mr-4'
      }">
        ${formatAIChatResponse(msg.text)}
      </div>
    `)
    .join('');
  container.scrollTop = container.scrollHeight;
}

function toggleAiCopilot(forceOpen) {
  const panel = document.getElementById('aiCopilotPanel');
  if (!panel) return;
  const isClosed = panel.classList.contains('translate-x-full');
  const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : isClosed;
  if (shouldOpen) {
    panel.classList.remove('translate-x-full');
    loadFreeOpenRouterModels();
    renderAiMessages();
  } else {
    panel.classList.add('translate-x-full');
  }
}

// --- Browser History & Persistent Navigation ---
function saveNavPosition() {
  try {
    localStorage.setItem(`sn_nav_${state.syncKey}`, JSON.stringify({
      folderId: state.currentFolderId || null,
      fileId: state.viewingFileId || null,
      playlistId: state.viewingPlaylistId || null,
      episodeId: state.activeEpisodeId || null
    }));
  } catch {
    // Ignore storage quota errors
  }
}

function loadNavPosition() {
  try {
    const raw = localStorage.getItem(`sn_nav_${state.syncKey}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function pushHistoryState() {
  saveNavPosition();
  history.pushState({
    folderId: state.currentFolderId,
    fileId: state.viewingFileId,
    playlistId: state.viewingPlaylistId,
    modal: state.activeModal || null
  }, '');
}

function navigateToFolder(folderId) {
  if (state.currentFolderId === folderId) return;
  state.currentFolderId = folderId;
  state.selectedIds.clear();
  if (folderId === TRASH_VIEW_ID) state.selectMode = false;
  if (folderId && folderId !== TRASH_VIEW_ID) expandAncestors(folderId);
  pushHistoryState();
  renderAll();
}

// --- Folder Customization Pickers ---
function renderFolderPickers() {
  const colorGrid = document.getElementById('colorPickerGrid');
  const iconGrid = document.getElementById('iconPickerGrid');

  colorGrid.innerHTML = FOLDER_COLORS.map(c => `
    <button
      type="button"
      title="${c.name}"
      data-pick-color="${c.hex}"
      class="swatch-btn ${state.selectedColor === c.hex ? 'selected' : ''}"
      style="background-color: ${c.hex}"
    ></button>
  `).join('');

  iconGrid.innerHTML = FOLDER_ICONS.map(sym => {
    const isNone = sym === '';
    return `
      <button
        type="button"
        title="${isNone ? 'No Icon' : escapeHtml(sym)}"
        data-pick-icon="${escapeHtml(sym)}"
        class="icon-btn ${isNone ? 'col-span-2 text-xs' : 'text-xs'} ${state.selectedIcon === sym ? 'selected' : ''}"
      >${isNone ? '🚫 None' : escapeHtml(sym)}</button>
    `;
  }).join('');
}

// --- Modals & Viewers ---
function openFolderModal(folderId = null) {
  state.editingFolderId = folderId;
  state.openMenuFileId = null;
  const modal = document.getElementById('folderModal');
  const title = document.getElementById('folderModalTitle');
  const nameInput = document.getElementById('folderNameInput');

  if (folderId) {
    const folder = state.items.find(i => i.id === folderId);
    if (!folder) return;
    title.textContent = 'Edit Folder';
    nameInput.value = folder.name;
    state.selectedColor = folder.color || FOLDER_COLORS[0].hex;
    state.selectedIcon = folder.icon ?? '';
  } else {
    title.textContent = 'New Study Folder';
    nameInput.value = '';
    state.selectedColor = FOLDER_COLORS[Math.floor(Math.random() * FOLDER_COLORS.length)].hex;
    state.selectedIcon = '';
  }

  renderFolderPickers();
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  state.activeModal = 'folder';
  pushHistoryState();
  setTimeout(() => nameInput.focus(), 50);
}

function closeFolderModalDom() {
  const modal = document.getElementById('folderModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  state.editingFolderId = null;
  if (state.activeModal === 'folder') state.activeModal = null;
}

function closeFolderModal() {
  if (state.activeModal === 'folder') {
    history.back();
  } else {
    closeFolderModalDom();
  }
}

function openFileModal(fileId = null) {
  state.editingFileId = fileId;
  state.openMenuFileId = null;
  const modal = document.getElementById('fileModal');
  const title = document.getElementById('fileModalTitle');
  const codeInput = document.getElementById('htmlCodeInput');
  const overrideInput = document.getElementById('fileTitleOverrideInput');
  const badge = document.getElementById('detectedTitleBadge');

  if (fileId) {
    const file = state.items.find(i => i.id === fileId);
    if (!file) return;
    title.textContent = 'Edit HTML Study File';
    codeInput.value = file.htmlContent;
    const autoName = extractHtmlTitle(file.htmlContent);
    badge.textContent = autoName;
    overrideInput.value = file.name !== autoName ? file.name : '';
  } else {
    title.textContent = 'New HTML Study File';
    codeInput.value = '';
    overrideInput.value = '';
    badge.textContent = 'Untitled HTML Note';
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');
  state.activeModal = 'file';
  pushHistoryState();
  setTimeout(() => codeInput.focus(), 50);
}

function closeFileModalDom() {
  const modal = document.getElementById('fileModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  state.editingFileId = null;
  if (state.activeModal === 'file') state.activeModal = null;
}

function closeFileModal() {
  if (state.activeModal === 'file') {
    history.back();
  } else {
    closeFileModalDom();
  }
}

function closeCloudModalDom() {
  const cloudModal = document.getElementById('cloudModal');
  cloudModal.classList.add('hidden');
  cloudModal.classList.remove('flex');
  if (state.activeModal === 'cloud') state.activeModal = null;
}

function closeMoveModalDom() {
  const moveModal = document.getElementById('moveModal');
  if (!moveModal) return;
  moveModal.classList.add('hidden');
  moveModal.classList.remove('flex');
  state.movingIds = [];
  if (state.activeModal === 'move') state.activeModal = null;
}

function closeMoveModal() {
  if (state.activeModal === 'move') {
    history.back();
  } else {
    closeMoveModalDom();
  }
}

function openMoveModal(itemIds) {
  const validIds = (Array.isArray(itemIds) ? itemIds : [itemIds]).filter(Boolean);
  if (validIds.length === 0) return;
  state.openMenuFileId = null;
  state.movingIds = validIds;

  const moveModal = document.getElementById('moveModal');
  const titleEl = document.getElementById('moveModalTitle');
  const subtitleEl = document.getElementById('moveModalSubtitle');
  const listEl = document.getElementById('moveFolderList');
  if (!moveModal || !listEl) return;

  if (validIds.length === 1) {
    const single = state.items.find(i => i.id === validIds[0]);
    titleEl.textContent = 'Move Item';
    subtitleEl.textContent = single ? `Choose destination for "${single.name}":` : 'Choose destination folder:';
  } else {
    titleEl.textContent = `Move ${validIds.length} Items`;
    subtitleEl.textContent = `Choose destination folder for ${validIds.length} selected items:`;
  }

  // Exclude any folder being moved and its descendants
  const excludedIds = new Set();
  for (const id of validIds) {
    const item = state.items.find(i => i.id === id);
    if (item && item.type === 'folder') {
      getDescendantsIds(item.id).forEach(d => excludedIds.add(d));
    }
  }

  const activeFolders = state.items
    .filter(i => !i.deletedAt && i.type === 'folder' && !excludedIds.has(i.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  function buildFolderOptions(parentId, depth = 0) {
    const children = activeFolders.filter(f => f.parentId === parentId);
    return children
      .map(f => {
        const pad = 12 + depth * 16;
        return `
          <button
            type="button"
            data-move-dest="${f.id}"
            style="padding-left: ${pad}px"
            class="w-full flex items-center gap-2.5 pr-3 py-2.5 rounded-xl hover:bg-white/10 text-left text-sm text-gray-200 transition"
          >
            <span class="w-3 h-3 rounded-sm shrink-0" style="background-color: ${f.color || '#ff6b4a'}"></span>
            <span class="flex-1 truncate font-medium">${escapeHtml(f.name)}</span>
            <i data-lucide="chevron-right" class="w-4 h-4 text-gray-500"></i>
          </button>
          ${buildFolderOptions(f.id, depth + 1)}
        `;
      })
      .join('');
  }

  listEl.innerHTML = `
    <button
      type="button"
      data-move-dest="__ROOT__"
      class="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-white/10 text-left text-sm text-white font-semibold transition"
    >
      <i data-lucide="home" class="w-4 h-4 text-[#ff6b4a] shrink-0"></i>
      <span class="flex-1 truncate">All Notes (Root Workspace)</span>
      <i data-lucide="chevron-right" class="w-4 h-4 text-gray-500"></i>
    </button>
    ${buildFolderOptions(null, 0)}
  `;

  moveModal.classList.remove('hidden');
  moveModal.classList.add('flex');
  state.activeModal = 'move';
  pushHistoryState();
  if (window.lucide) window.lucide.createIcons();
}

async function applyMoveToFolder(destFolderId) {
  const targetParent = destFolderId === '__ROOT__' ? null : destFolderId;
  const movingSet = new Set(state.movingIds);
  if (movingSet.size === 0) return;

  const now = Date.now();
  state.items.forEach(item => {
    if (movingSet.has(item.id)) {
      item.parentId = targetParent;
      item.updatedAt = now;
    }
  });

  if (targetParent) state.expandedFolders.add(targetParent);
  state.selectedIds.clear();
  state.selectMode = false;
  state.updatedAt = now;
  closeMoveModal();
  renderAll();
  await pushToCloud();
}

async function moveItemsToTrash(itemIds) {
  const ids = (Array.isArray(itemIds) ? itemIds : [itemIds]).filter(Boolean);
  if (ids.length === 0) return;

  const allToTrash = new Set();
  for (const id of ids) {
    const item = state.items.find(i => i.id === id);
    if (!item) continue;
    if (item.type === 'folder') {
      getDescendantsIds(id).forEach(d => allToTrash.add(d));
    } else {
      allToTrash.add(id);
    }
  }

  const now = Date.now();
  state.items.forEach(item => {
    if (allToTrash.has(item.id) && !item.deletedAt) {
      item.deletedAt = now;
      item.updatedAt = now;
    }
  });

  ids.forEach(id => state.selectedIds.delete(id));
  if (state.selectedIds.size === 0) state.selectMode = false;
  state.updatedAt = now;
  renderAll();
  await pushToCloud();
}

async function restoreItemFromTrash(itemId) {
  const target = state.items.find(i => i.id === itemId);
  if (!target) return;

  const idsToRestore = new Set(target.type === 'folder' ? getDescendantsIds(itemId) : [itemId]);
  const now = Date.now();

  // If the restored item's parent doesn't exist or is still in Trash, restore it to Root
  const parentItem = target.parentId ? state.items.find(i => i.id === target.parentId) : null;
  if (!parentItem || (parentItem.deletedAt && !idsToRestore.has(parentItem.id))) {
    target.parentId = null;
  }

  state.items.forEach(item => {
    if (idsToRestore.has(item.id)) {
      delete item.deletedAt;
      item.updatedAt = now;
    }
  });

  state.updatedAt = now;
  renderAll();
  await pushToCloud();
}

async function purgeItemForever(itemId) {
  const target = state.items.find(i => i.id === itemId);
  if (!target) return;
  const typeLabel = target.type === 'folder' ? 'folder (and all items inside it)' : target.type === 'link' ? 'link' : 'HTML file';
  if (!window.confirm(`Permanently delete the ${typeLabel} "${target.name}" forever? This cannot be undone.`)) {
    return;
  }

  const idsToRemove = target.type === 'folder' ? getDescendantsIds(itemId) : [itemId];
  state.items = state.items.filter(i => !idsToRemove.includes(i.id));
  state.updatedAt = Date.now();
  renderAll();
  await pushToCloud();
}

function openViewer(fileId, fromHistory = false) {
  const file = state.items.find(i => i.id === fileId && i.type === 'file');
  if (!file) return;
  state.viewingFileId = fileId;
  state.openMenuFileId = null;

  const overlay = document.getElementById('viewerOverlay');
  const iframe = document.getElementById('viewerIframe');

  iframe.srcdoc = file.htmlContent;
  overlay.classList.remove('hidden');
  renderAiMessages();
  if (window.lucide) window.lucide.createIcons();

  if (!fromHistory) {
    pushHistoryState();
  }
}

function closeViewerDom() {
  const overlay = document.getElementById('viewerOverlay');
  const iframe = document.getElementById('viewerIframe');
  iframe.srcdoc = '';
  overlay.classList.add('hidden');
  toggleAiCopilot(false);
  state.viewingFileId = null;
  saveNavPosition();
}

function closeViewer() {
  if (state.viewingFileId) {
    history.back();
  } else {
    closeViewerDom();
  }
}

// --- Video Series (Playlist) & Ordered Episodes ---
let activeVideoObjectUrl = null;

function revokeActiveVideoUrl() {
  if (activeVideoObjectUrl) {
    URL.revokeObjectURL(activeVideoObjectUrl);
    activeVideoObjectUrl = null;
  }
}

function extractEpisodeNumber(fileName, fallbackNum) {
  const m = String(fileName || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : fallbackNum;
}

function getSortedEpisodes(playlist) {
  const eps = Array.isArray(playlist?.episodes) ? [...playlist.episodes] : [];
  return eps.sort((a, b) => {
    const na = typeof a.number === 'number' ? a.number : extractEpisodeNumber(a.title, 0);
    const nb = typeof b.number === 'number' ? b.number : extractEpisodeNumber(b.title, 0);
    if (na !== nb) return na - nb;
    return String(a.title || '').localeCompare(String(b.title || ''), undefined, { numeric: true, sensitivity: 'base' });
  });
}

function buildVideoPlayerHtml(url) {
  if (!url) return '<p class="text-sm text-gray-400">No video URL provided.</p>';
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();

    // YouTube (no autoplay)
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
      let videoId = '';
      if (host === 'youtu.be') {
        videoId = u.pathname.slice(1).split('/')[0];
      } else if (u.pathname.startsWith('/shorts/')) {
        videoId = u.pathname.split('/')[2] || '';
      } else if (u.pathname.startsWith('/embed/')) {
        videoId = u.pathname.split('/')[2] || '';
      } else {
        videoId = u.searchParams.get('v') || '';
      }
      if (videoId) {
        return `<iframe class="w-full h-full max-w-5xl aspect-video rounded-xl border border-white/10 bg-black" src="https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=0&rel=0" allowfullscreen allow="encrypted-media; picture-in-picture"></iframe>`;
      }
    }

    // Google Drive (preview iframe, no autoplay)
    if (host === 'drive.google.com') {
      const m = u.pathname.match(/\/file\/d\/([^/]+)/);
      const fileId = m ? m[1] : u.searchParams.get('id');
      if (fileId) {
        return `<iframe class="w-full h-full max-w-5xl aspect-video rounded-xl border border-white/10 bg-black" src="https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview" allowfullscreen allow="encrypted-media"></iframe>`;
      }
    }

    // Vimeo (no autoplay)
    if (host === 'vimeo.com') {
      const vidId = u.pathname.split('/').filter(Boolean)[0];
      if (vidId && /^\d+$/.test(vidId)) {
        return `<iframe class="w-full h-full max-w-5xl aspect-video rounded-xl border border-white/10 bg-black" src="https://player.vimeo.com/video/${encodeURIComponent(vidId)}?autoplay=0" allowfullscreen></iframe>`;
      }
    }
  } catch {
    // Fallback to native <video>
  }

  // Direct video file (.mp4, .webm, .ogg, etc.) - NEVER autoplay
  return `<video controls preload="metadata" playsinline class="w-full h-full max-w-5xl max-h-[72vh] rounded-xl bg-black border border-white/10" src="${escapeAttr(url)}"></video>`;
}

function openPlaylistModal(playlistId = null) {
  state.editingPlaylistId = playlistId;
  const modal = document.getElementById('playlistModal');
  const titleEl = document.getElementById('playlistModalTitle');
  const nameInput = document.getElementById('playlistNameInput');

  if (playlistId) {
    const existing = state.items.find(i => i.id === playlistId && i.type === 'playlist');
    if (!existing) return;
    titleEl.textContent = 'Rename Video Series';
    nameInput.value = existing.name;
  } else {
    titleEl.textContent = 'New Video Series';
    nameInput.value = 'Lecture Videos';
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');
  state.activeModal = 'playlist';
  pushHistoryState();
  setTimeout(() => { nameInput.focus(); nameInput.select(); }, 50);
  if (window.lucide) window.lucide.createIcons();
}

function closePlaylistModalDom() {
  const modal = document.getElementById('playlistModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  if (state.activeModal === 'playlist') state.activeModal = null;
}

function openEpisodeModal(episodeId = null) {
  const playlist = state.items.find(i => i.id === state.viewingPlaylistId && i.type === 'playlist');
  if (!playlist) return;

  state.editingEpisodeId = episodeId;
  const modal = document.getElementById('episodeModal');
  const titleEl = document.getElementById('episodeModalTitle');
  const numInput = document.getElementById('episodeNumberInput');
  const epTitleInput = document.getElementById('episodeTitleInput');
  const urlInput = document.getElementById('episodeUrlInput');

  if (episodeId) {
    const ep = (playlist.episodes || []).find(e => e.id === episodeId);
    if (!ep) return;
    titleEl.textContent = 'Edit Episode';
    numInput.value = ep.number;
    epTitleInput.value = ep.title;
    urlInput.value = ep.url;
  } else {
    const sorted = getSortedEpisodes(playlist);
    const nextNum = sorted.length > 0 ? Math.max(...sorted.map(e => Number(e.number) || 0)) + 1 : 1;
    titleEl.textContent = 'Add Episode';
    numInput.value = nextNum;
    epTitleInput.value = `Episode ${nextNum}`;
    urlInput.value = '';
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');
  setTimeout(() => urlInput.focus(), 50);
  if (window.lucide) window.lucide.createIcons();
}

function closeEpisodeModalDom() {
  const modal = document.getElementById('episodeModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  state.editingEpisodeId = null;
}

async function renderPlaylistViewer() {
  const playlist = state.items.find(i => i.id === state.viewingPlaylistId && i.type === 'playlist');
  if (!playlist) return;

  const sorted = getSortedEpisodes(playlist);
  document.getElementById('playlistViewerTitle').textContent = playlist.name;
  document.getElementById('playlistViewerCount').textContent = `${sorted.length} ${sorted.length === 1 ? 'Episode' : 'Episodes'}`;

  let activeIdx = sorted.findIndex(e => e.id === state.activeEpisodeId);
  if (activeIdx === -1 && sorted.length > 0) {
    activeIdx = 0;
    state.activeEpisodeId = sorted[0].id;
  }
  const activeEp = activeIdx >= 0 ? sorted[activeIdx] : null;

  const playerContainer = document.getElementById('playlistPlayerContainer');
  const badgeEl = document.getElementById('playlistActiveEpBadge');
  const titleEl = document.getElementById('playlistActiveEpTitle');
  const extBtn = document.getElementById('playlistOpenExternalBtn');
  const prevBtn = document.getElementById('playlistPrevBtn');
  const nextBtn = document.getElementById('playlistNextBtn');

  revokeActiveVideoUrl();

  if (activeEp) {
    badgeEl.textContent = `Episode ${activeIdx + 1}`;
    titleEl.textContent = activeEp.title;
    prevBtn.disabled = activeIdx <= 0;
    nextBtn.disabled = activeIdx >= sorted.length - 1;

    if (activeEp.storage === 'idb') {
      extBtn.classList.add('hidden');
      const blob = await readVideoBlob(activeEp.id);
      if (blob) {
        activeVideoObjectUrl = URL.createObjectURL(blob);
        playerContainer.innerHTML = `<video controls preload="metadata" playsinline class="w-full h-full max-w-5xl max-h-[72vh] rounded-xl bg-black border border-white/10" src="${activeVideoObjectUrl}"></video>`;
      } else {
        playerContainer.innerHTML = `
          <div class="text-center p-6 max-w-md">
            <p class="text-sm text-amber-300 font-semibold mb-1">Video file stored on the device where it was uploaded</p>
            <p class="text-xs text-gray-400">Re-upload this video on this device to play it offline here.</p>
          </div>
        `;
      }
    } else {
      playerContainer.innerHTML = buildVideoPlayerHtml(activeEp.url);
      extBtn.href = activeEp.url;
      extBtn.classList.remove('hidden');
    }
  } else {
    playerContainer.innerHTML = `
      <div class="text-center p-6">
        <p class="text-sm text-gray-400 mb-3">No videos yet in this series.</p>
        <button type="button" onclick="document.getElementById('episodeFileInput').click()" class="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-xs font-semibold text-white">
          + Upload Video Episodes
        </button>
      </div>
    `;
    badgeEl.textContent = 'Empty';
    titleEl.textContent = 'Select video files from your device';
    extBtn.classList.add('hidden');
    prevBtn.disabled = true;
    nextBtn.disabled = true;
  }

  const listEl = document.getElementById('playlistEpisodesList');
  if (sorted.length === 0) {
    listEl.innerHTML = '<p class="text-xs text-gray-500 text-center py-6">Click "+ Add Videos" to select one or more episodes from your device.</p>';
  } else {
    listEl.innerHTML = sorted.map((ep, idx) => {
      const isActive = activeEp && ep.id === activeEp.id;
      return `
        <div
          data-select-episode="${ep.id}"
          class="group flex items-center gap-2.5 p-2.5 rounded-xl cursor-pointer border transition ${
            isActive
              ? 'bg-purple-500/20 border-purple-400/50 text-white'
              : 'bg-white/[0.03] hover:bg-white/[0.08] border-transparent text-gray-300'
          }"
        >
          <span class="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center text-xs font-bold ${
            isActive ? 'bg-purple-500 text-white' : 'bg-white/10 text-gray-300'
          }">
            ${idx + 1}
          </span>
          <div class="flex-1 min-w-0">
            <div class="text-xs font-semibold truncate">${escapeHtml(ep.title)}</div>
          </div>
          <div class="flex items-center gap-1 opacity-75 group-hover:opacity-100 shrink-0">
            <button type="button" data-delete-episode="${ep.id}" title="Delete Episode" class="p-1 rounded-lg hover:bg-rose-500/25 text-rose-400">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  saveNavPosition();
  if (window.lucide) window.lucide.createIcons();
}

function openPlaylistViewer(playlistId, fromHistory = false, initialEpisodeId = null) {
  const playlist = state.items.find(i => i.id === playlistId && i.type === 'playlist');
  if (!playlist) return;

  state.viewingPlaylistId = playlistId;
  state.activeEpisodeId = initialEpisodeId || null;
  state.openMenuFileId = null;

  const overlay = document.getElementById('playlistOverlay');
  overlay.classList.remove('hidden');
  overlay.classList.add('flex');

  renderPlaylistViewer();
  if (!fromHistory) {
    pushHistoryState();
  }
}

function closePlaylistViewerDom() {
  revokeActiveVideoUrl();
  const overlay = document.getElementById('playlistOverlay');
  const playerContainer = document.getElementById('playlistPlayerContainer');
  if (playerContainer) playerContainer.innerHTML = '';
  if (overlay) {
    overlay.classList.add('hidden');
    overlay.classList.remove('flex');
  }
  state.viewingPlaylistId = null;
  state.activeEpisodeId = null;
  saveNavPosition();
}

function closePlaylistViewer() {
  if (state.viewingPlaylistId) {
    history.back();
  } else {
    closePlaylistViewerDom();
  }
}

function toggleFabMenu(forceState) {
  const menu = document.getElementById('fabMenu');
  const icon = document.getElementById('fabIcon');
  const isHidden = menu.classList.contains('hidden');
  const shouldOpen = typeof forceState === 'boolean' ? forceState : isHidden;

  if (shouldOpen) {
    menu.classList.remove('hidden');
    menu.classList.add('flex');
    icon.style.transform = 'rotate(45deg)';
  } else {
    menu.classList.add('hidden');
    menu.classList.remove('flex');
    icon.style.transform = 'rotate(0deg)';
  }
}

function toggleMobileSidebar(show) {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  if (show) {
    sidebar.classList.remove('-translate-x-full');
    backdrop.classList.remove('hidden');
  } else {
    sidebar.classList.add('-translate-x-full');
    backdrop.classList.add('hidden');
  }
}

async function openLinkPrompt(linkId = null) {
  state.openMenuFileId = null;

  const existing = linkId ? state.items.find(i => i.id === linkId && i.type === 'link') : null;
  const rawUrl = window.prompt('Enter Target URL (e.g. Gemini share link or website):', existing ? existing.url : 'https://');
  if (!rawUrl || !rawUrl.trim()) return;

  let finalUrl = rawUrl.trim();
  if (!/^https?:\/\//i.test(finalUrl)) {
    finalUrl = 'https://' + finalUrl;
  }

  let defaultTitle = existing ? existing.name : '';
  const rawTitle = window.prompt('Enter Link Title (leave empty to auto-derive from URL):', defaultTitle);
  if (rawTitle === null) return;

  let finalTitle = rawTitle.trim();
  if (!finalTitle) {
    try {
      const u = new URL(finalUrl);
      const host = u.hostname.replace(/^www\./, '');
      const seg = u.pathname.split('/').filter(Boolean).pop();
      finalTitle = seg ? `${host} — ${decodeURIComponent(seg)}` : host;
    } catch {
      finalTitle = finalUrl;
    }
  }

  const now = Date.now();
  if (existing) {
    existing.name = finalTitle;
    existing.url = finalUrl;
    existing.updatedAt = now;
  } else {
    const targetParent = state.currentFolderId === TRASH_VIEW_ID ? null : state.currentFolderId;
    state.items.push({
      id: 'lnk-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      parentId: targetParent,
      type: 'link',
      name: finalTitle,
      url: finalUrl,
      order: getNextFirstOrder(targetParent),
      updatedAt: now
    });
    if (targetParent) state.expandedFolders.add(targetParent);
  }

  state.updatedAt = now;
  renderAll();
  await pushToCloud();
}

// --- Event Listeners & Initialization ---
async function initApp() {
  localStorage.setItem('sn_sync_key', state.syncKey);

  const localData = await readLocalState();
  if (localData && Array.isArray(localData.items) && localData.items.length > 0) {
    state.items = localData.items;
    state.updatedAt = localData.updatedAt || Date.now();
    state.lastCloudKey = localData.lastCloudKey || null;
    state.lastRev = localData.lastRev || null;
    state.hasPendingPush = Boolean(localData.hasPendingPush);
  } else {
    state.items = getInitialSeed();
    state.updatedAt = 1;
    state.lastCloudKey = null;
    state.lastRev = null;
    state.hasPendingPush = false;
    await writeLocalState({ items: state.items, updatedAt: state.updatedAt });
  }

  state.items.filter(i => i.type === 'folder' && i.parentId === null).forEach(f => {
    state.expandedFolders.add(f.id);
  });

  // Restore last folder / open file across page refreshes
  const savedNav = loadNavPosition();
  if (savedNav && savedNav.folderId) {
    if (savedNav.folderId === TRASH_VIEW_ID) {
      state.currentFolderId = TRASH_VIEW_ID;
    } else if (state.items.some(i => i.id === savedNav.folderId && i.type === 'folder' && !i.deletedAt)) {
      state.currentFolderId = savedNav.folderId;
      expandAncestors(savedNav.folderId);
    }
  }

  history.replaceState({ folderId: state.currentFolderId, fileId: null, playlistId: null, modal: null }, '');

  window.addEventListener('popstate', (e) => {
    const target = e.state || { folderId: null, fileId: null, playlistId: null, modal: null };

    // 1. Close any open modal if target state has no modal
    if (state.activeModal && target.modal !== state.activeModal) {
      closeFolderModalDom();
      closeFileModalDom();
      closeCloudModalDom();
      closeMoveModalDom();
      closePlaylistModalDom();
    }

    // 2. Close or open file viewer / playlist viewer based on history state
    if (state.viewingFileId && target.fileId !== state.viewingFileId) {
      closeViewerDom();
    } else if (!state.viewingFileId && target.fileId) {
      openViewer(target.fileId, true);
    }

    if (state.viewingPlaylistId && target.playlistId !== state.viewingPlaylistId) {
      closePlaylistViewerDom();
    } else if (!state.viewingPlaylistId && target.playlistId) {
      openPlaylistViewer(target.playlistId, true);
    }

    // 3. Step to target folder
    const nextFolderId = target.folderId || null;
    if (state.currentFolderId !== nextFolderId) {
      state.currentFolderId = nextFolderId;
      if (nextFolderId && nextFolderId !== TRASH_VIEW_ID) expandAncestors(nextFolderId);
    }

    state.openMenuFileId = null;
    saveNavPosition();
    renderAll();
  });

  renderAll();
  if (savedNav && savedNav.fileId && state.items.some(i => i.id === savedNav.fileId && i.type === 'file' && !i.deletedAt)) {
    openViewer(savedNav.fileId, false);
  } else if (savedNav && savedNav.playlistId && state.items.some(i => i.id === savedNav.playlistId && i.type === 'playlist' && !i.deletedAt)) {
    openPlaylistViewer(savedNav.playlistId, false, savedNav.episodeId || null);
  }
  await pullFromCloud();
  subscribeRealtimeCloud();
  startAutoSyncListeners();

  // Sidebar navigation events
  document.getElementById('navAllRoot').addEventListener('click', () => {
    navigateToFolder(null);
    toggleMobileSidebar(false);
  });

  const navTrashEl = document.getElementById('navTrash');
  if (navTrashEl) {
    navTrashEl.addEventListener('click', () => {
      navigateToFolder(TRASH_VIEW_ID);
      toggleMobileSidebar(false);
    });
  }

  document.getElementById('folderTree').addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('[data-toggle-id]');
    if (toggleBtn) {
      e.stopPropagation();
      const id = toggleBtn.getAttribute('data-toggle-id');
      if (state.expandedFolders.has(id)) {
        state.expandedFolders.delete(id);
      } else {
        state.expandedFolders.add(id);
      }
      renderSidebarTree();
      if (window.lucide) window.lucide.createIcons();
      return;
    }

    const playlistRow = e.target.closest('[data-tree-playlist]');
    if (playlistRow) {
      openPlaylistViewer(playlistRow.getAttribute('data-tree-playlist'));
      toggleMobileSidebar(false);
      return;
    }

    const linkRow = e.target.closest('[data-tree-link-url]');
    if (linkRow) {
      const url = linkRow.getAttribute('data-tree-link-url');
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      toggleMobileSidebar(false);
      return;
    }

    const fileRow = e.target.closest('[data-tree-file-id]');
    if (fileRow) {
      const fileId = fileRow.getAttribute('data-tree-file-id');
      openViewer(fileId);
      renderSidebarTree();
      if (window.lucide) window.lucide.createIcons();
      toggleMobileSidebar(false);
      return;
    }

    const row = e.target.closest('[data-folder-id]');
    if (row) {
      const id = row.getAttribute('data-folder-id');
      state.expandedFolders.add(id);
      navigateToFolder(id);
      toggleMobileSidebar(false);
    }
  });

  // Breadcrumb navigation & Empty Trash
  document.getElementById('breadcrumbBar').addEventListener('click', async (e) => {
    const emptyTrashBtn = e.target.closest('[data-empty-trash]');
    if (emptyTrashBtn) {
      const trashedCount = state.items.filter(i => Boolean(i.deletedAt)).length;
      if (trashedCount > 0 && window.confirm(`Permanently delete all ${trashedCount} item(s) in Trash forever?`)) {
        state.items = state.items.filter(i => !i.deletedAt);
        state.updatedAt = Date.now();
        renderAll();
        await pushToCloud();
      }
      return;
    }
    const btn = e.target.closest('[data-bc-id]');
    if (!btn) return;
    const id = btn.getAttribute('data-bc-id') || null;
    navigateToFolder(id);
  });

  // Multi-Select Mode & Bulk Actions
  const toggleItemSelection = (id) => {
    if (!id) return;
    if (state.selectedIds.has(id)) {
      state.selectedIds.delete(id);
    } else {
      state.selectedIds.add(id);
    }
    renderBulkBar();
    renderGrid();
    if (window.lucide) window.lucide.createIcons();
  };

  document.getElementById('selectModeBtn').addEventListener('click', () => {
    if (state.currentFolderId === TRASH_VIEW_ID) return;
    state.selectMode = !state.selectMode;
    if (!state.selectMode) state.selectedIds.clear();
    renderAll();
  });

  document.getElementById('cancelSelectBtn').addEventListener('click', () => {
    state.selectMode = false;
    state.selectedIds.clear();
    renderAll();
  });

  document.getElementById('selectAllBtn').addEventListener('click', () => {
    const visible = getVisibleGridItems();
    const allSelected = visible.length > 0 && visible.every(i => state.selectedIds.has(i.id));
    if (allSelected) {
      visible.forEach(i => state.selectedIds.delete(i.id));
    } else {
      visible.forEach(i => state.selectedIds.add(i.id));
    }
    renderAll();
  });

  document.getElementById('bulkMoveBtn').addEventListener('click', () => {
    if (state.selectedIds.size === 0) return;
    openMoveModal([...state.selectedIds]);
  });

  document.getElementById('bulkDeleteBtn').addEventListener('click', async () => {
    const count = state.selectedIds.size;
    if (count === 0) return;
    if (!window.confirm(`Move ${count} selected item(s) to Trash? (Items in Trash auto-purge after 7 days)`)) {
      return;
    }
    await moveItemsToTrash([...state.selectedIds]);
  });

  document.getElementById('closeMoveModalBtn').addEventListener('click', closeMoveModal);
  document.getElementById('cancelMoveBtn').addEventListener('click', closeMoveModal);
  document.getElementById('moveFolderList').addEventListener('click', async (e) => {
    const destBtn = e.target.closest('[data-move-dest]');
    if (!destBtn) return;
    const destId = destBtn.getAttribute('data-move-dest');
    await applyMoveToFolder(destId);
  });

  // Main Grid interactions (open folder, open file, open link, 3-dots menu, edit, move, trash, restore)
  document.getElementById('itemsGrid').addEventListener('click', async (e) => {
    const selectToggleBtn = e.target.closest('[data-toggle-select]');
    if (selectToggleBtn) {
      e.stopPropagation();
      toggleItemSelection(selectToggleBtn.getAttribute('data-toggle-select'));
      return;
    }

    const restoreBtn = e.target.closest('[data-restore-item]');
    if (restoreBtn) {
      e.stopPropagation();
      await restoreItemFromTrash(restoreBtn.getAttribute('data-restore-item'));
      return;
    }

    const purgeBtn = e.target.closest('[data-purge-item]');
    if (purgeBtn) {
      e.stopPropagation();
      await purgeItemForever(purgeBtn.getAttribute('data-purge-item'));
      return;
    }

    const menuBtn = e.target.closest('[data-file-menu]');
    if (menuBtn) {
      e.stopPropagation();
      const fileId = menuBtn.getAttribute('data-file-menu');
      state.openMenuFileId = state.openMenuFileId === fileId ? null : fileId;
      renderGrid();
      if (window.lucide) window.lucide.createIcons();
      return;
    }

    const editFolderBtn = e.target.closest('[data-edit-folder]');
    if (editFolderBtn) {
      e.stopPropagation();
      openFolderModal(editFolderBtn.getAttribute('data-edit-folder'));
      return;
    }

    const editFileBtn = e.target.closest('[data-edit-file]');
    if (editFileBtn) {
      e.stopPropagation();
      openFileModal(editFileBtn.getAttribute('data-edit-file'));
      return;
    }

    const earlierBtn = e.target.closest('[data-order-earlier]');
    if (earlierBtn) {
      e.stopPropagation();
      await stepSiblingOrder(earlierBtn.getAttribute('data-order-earlier'), -1);
      return;
    }

    const laterBtn = e.target.closest('[data-order-later]');
    if (laterBtn) {
      e.stopPropagation();
      await stepSiblingOrder(laterBtn.getAttribute('data-order-later'), 1);
      return;
    }

    const editPlaylistBtn = e.target.closest('[data-edit-playlist]');
    if (editPlaylistBtn) {
      e.stopPropagation();
      state.openMenuFileId = null;
      openPlaylistModal(editPlaylistBtn.getAttribute('data-edit-playlist'));
      return;
    }

    const editLinkBtn = e.target.closest('[data-edit-link]');
    if (editLinkBtn) {
      e.stopPropagation();
      await openLinkPrompt(editLinkBtn.getAttribute('data-edit-link'));
      return;
    }

    const moveBtn = e.target.closest('[data-move-item]');
    if (moveBtn) {
      e.stopPropagation();
      openMoveModal([moveBtn.getAttribute('data-move-item')]);
      return;
    }

    const deleteBtn = e.target.closest('[data-delete-item]');
    if (deleteBtn) {
      e.stopPropagation();
      state.openMenuFileId = null;
      const targetId = deleteBtn.getAttribute('data-delete-item');
      const targetItem = state.items.find(i => i.id === targetId);
      if (!targetItem) return;

      const typeLabel = targetItem.type === 'folder' ? 'folder (and all items inside it)' : targetItem.type === 'link' ? 'link' : 'HTML file';
      if (!window.confirm(`Move the ${typeLabel} "${targetItem.name}" to Trash?`)) {
        renderGrid();
        if (window.lucide) window.lucide.createIcons();
        return;
      }

      await moveItemsToTrash([targetId]);
      return;
    }

    if (state.selectMode) {
      const cardEl = e.target.closest('[data-open-folder], [data-open-file], [data-card-id]');
      if (cardEl) {
        const cardId =
          cardEl.getAttribute('data-open-folder') ||
          cardEl.getAttribute('data-open-file') ||
          cardEl.getAttribute('data-card-id');
        toggleItemSelection(cardId);
      }
      return;
    }

    const folderCard = e.target.closest('[data-open-folder]');
    if (folderCard) {
      const folderId = folderCard.getAttribute('data-open-folder');
      navigateToFolder(folderId);
      return;
    }

    const playlistCard = e.target.closest('[data-open-playlist]');
    if (playlistCard) {
      const pid = playlistCard.getAttribute('data-open-playlist');
      if (state.selectMode) {
        if (state.selectedIds.has(pid)) state.selectedIds.delete(pid);
        else state.selectedIds.add(pid);
        renderAll();
      } else {
        openPlaylistViewer(pid);
      }
      return;
    }

    const linkCard = e.target.closest('[data-open-link]');
    if (linkCard) {
      const url = linkCard.getAttribute('data-open-link');
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }

    const fileCard = e.target.closest('[data-open-file]');
    if (fileCard) {
      openViewer(fileCard.getAttribute('data-open-file'));
    }
  });

  // Search Input
  document.getElementById('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderGrid();
    if (window.lucide) window.lucide.createIcons();
  });

  // Manual Cloud Sync Button
  document.getElementById('manualSyncBtn').addEventListener('click', async () => {
    await pullFromCloud();
  });

  // Mobile Sidebar Toggles
  document.getElementById('openSidebarBtn').addEventListener('click', () => toggleMobileSidebar(true));
  document.getElementById('closeSidebarBtn').addEventListener('click', () => toggleMobileSidebar(false));
  document.getElementById('sidebarBackdrop').addEventListener('click', () => toggleMobileSidebar(false));

  // Floating Action Button (+)
  document.getElementById('fabMainBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleFabMenu();
  });

  document.getElementById('fabNewFolderBtn').addEventListener('click', () => {
    toggleFabMenu(false);
    openFolderModal(null);
  });

  document.getElementById('fabNewFileBtn').addEventListener('click', () => {
    toggleFabMenu(false);
    openFileModal(null);
  });

  // Drag-and-Drop custom ordering on #itemsGrid
  const gridEl = document.getElementById('itemsGrid');
  let draggedItemId = null;
  gridEl.addEventListener('dragstart', (e) => {
    const card = e.target.closest('[data-drag-id]');
    if (!card || state.searchQuery || state.currentFolderId === TRASH_VIEW_ID) return;
    draggedItemId = card.getAttribute('data-drag-id');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', draggedItemId);
    card.classList.add('opacity-50');
  });
  gridEl.addEventListener('dragover', (e) => {
    const card = e.target.closest('[data-drag-id]');
    if (!card || !draggedItemId) return;
    const targetId = card.getAttribute('data-drag-id');
    if (targetId && targetId !== draggedItemId) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      card.classList.add('ring-2', 'ring-[#ff6b4a]');
    }
  });
  gridEl.addEventListener('dragleave', (e) => {
    const card = e.target.closest('[data-drag-id]');
    if (card) card.classList.remove('ring-2', 'ring-[#ff6b4a]');
  });
  gridEl.addEventListener('drop', async (e) => {
    const card = e.target.closest('[data-drag-id]');
    if (!card || !draggedItemId) return;
    e.preventDefault();
    card.classList.remove('ring-2', 'ring-[#ff6b4a]');
    const targetId = card.getAttribute('data-drag-id');
    const srcId = draggedItemId;
    draggedItemId = null;
    if (srcId && targetId && srcId !== targetId) {
      await reorderSiblingItems(srcId, targetId);
    }
  });
  gridEl.addEventListener('dragend', () => {
    draggedItemId = null;
    gridEl.querySelectorAll('[data-drag-id]').forEach(el => {
      el.classList.remove('opacity-50', 'ring-2', 'ring-[#ff6b4a]');
    });
  });

  const fabNewPlaylistBtn = document.getElementById('fabNewPlaylistBtn');
  if (fabNewPlaylistBtn) {
    fabNewPlaylistBtn.addEventListener('click', () => {
      toggleFabMenu(false);
      openPlaylistModal(null);
    });
  }

  // Playlist Modal & Episode Modal & Video Series Player listeners
  const closePlaylistBtn = document.getElementById('closePlaylistModalBtn');
  const cancelPlaylistBtn = document.getElementById('cancelPlaylistBtn');
  if (closePlaylistBtn) closePlaylistBtn.addEventListener('click', () => closeModalViaHistory(closePlaylistModalDom));
  if (cancelPlaylistBtn) cancelPlaylistBtn.addEventListener('click', () => closeModalViaHistory(closePlaylistModalDom));

  const playlistForm = document.getElementById('playlistForm');
  if (playlistForm) {
    playlistForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('playlistNameInput').value.trim();
      if (!name) return;

      const now = Date.now();
      let createdId = null;
      if (state.editingPlaylistId) {
        const existing = state.items.find(i => i.id === state.editingPlaylistId && i.type === 'playlist');
        if (existing) {
          existing.name = name;
          existing.updatedAt = now;
        }
      } else {
        const targetParent = state.currentFolderId === TRASH_VIEW_ID ? null : state.currentFolderId;
        createdId = 'vid-' + now.toString(36) + Math.random().toString(36).slice(2, 6);
        state.items.push({
          id: createdId,
          parentId: targetParent,
          type: 'playlist',
          name,
          episodes: [],
          order: getNextFirstOrder(targetParent),
          updatedAt: now
        });
      }

      state.updatedAt = now;
      closePlaylistModalDom();
      renderAll();
      await pushToCloud();

      if (createdId) {
        openPlaylistViewer(createdId);
      } else if (state.viewingPlaylistId) {
        renderPlaylistViewer();
      }
    });
  }

  const closeEpBtn = document.getElementById('closeEpisodeModalBtn');
  const cancelEpBtn = document.getElementById('cancelEpisodeBtn');
  if (closeEpBtn) closeEpBtn.addEventListener('click', closeEpisodeModalDom);
  if (cancelEpBtn) cancelEpBtn.addEventListener('click', closeEpisodeModalDom);

  const episodeForm = document.getElementById('episodeForm');
  if (episodeForm) {
    episodeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const playlist = state.items.find(i => i.id === state.viewingPlaylistId && i.type === 'playlist');
      if (!playlist) return;

      const num = parseInt(document.getElementById('episodeNumberInput').value, 10) || 1;
      const title = document.getElementById('episodeTitleInput').value.trim() || `Episode ${num}`;
      const url = document.getElementById('episodeUrlInput').value.trim();
      if (!url) return;

      if (!Array.isArray(playlist.episodes)) playlist.episodes = [];
      const now = Date.now();

      if (state.editingEpisodeId) {
        const ep = playlist.episodes.find(x => x.id === state.editingEpisodeId);
        if (ep) {
          ep.number = num;
          ep.title = title;
          ep.url = url;
        }
      } else {
        const epId = 'ep-' + now.toString(36) + Math.random().toString(36).slice(2, 6);
        playlist.episodes.push({ id: epId, number: num, title, url });
        if (!state.activeEpisodeId) state.activeEpisodeId = epId;
      }

      playlist.updatedAt = now;
      state.updatedAt = now;
      closeEpisodeModalDom();
      renderPlaylistViewer();
      renderAll();
      await pushToCloud();
    });
  }

  const playlistBackBtn = document.getElementById('playlistBackBtn');
  if (playlistBackBtn) playlistBackBtn.addEventListener('click', closePlaylistViewer);

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

async function uploadVideoToGoogleDrive(file) {
  const base64 = await fileToBase64(file);
  const res = await fetch(state.gdriveUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      secret: state.gdriveSecret || '',
      fileName: file.name,
      mimeType: file.type || 'video/mp4',
      data: base64
    })
  });
  if (!res.ok) throw new Error(`Google Drive upload failed (${res.status})`);
  const json = await res.json();
  if (!json || !json.ok || !json.fileId) {
    throw new Error(json?.error || 'Google Drive upload rejected');
  }
  return {
    fileId: json.fileId,
    url: `https://drive.google.com/file/d/${encodeURIComponent(json.fileId)}/preview`
  };
}

  const playlistAddEpBtn = document.getElementById('playlistAddEpBtn');
  const episodeFileInput = document.getElementById('episodeFileInput');
  if (playlistAddEpBtn && episodeFileInput) {
    playlistAddEpBtn.addEventListener('click', () => {
      episodeFileInput.value = '';
      episodeFileInput.click();
    });

    episodeFileInput.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length === 0) return;

      const playlist = state.items.find(i => i.id === state.viewingPlaylistId && i.type === 'playlist');
      if (!playlist) return;
      if (!Array.isArray(playlist.episodes)) playlist.episodes = [];

      // Sort newly selected files naturally by filename (e.g. 1, 2, 10)
      files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

      const origBtnHtml = playlistAddEpBtn.innerHTML;
      playlistAddEpBtn.disabled = true;

      const now = Date.now();
      let firstAddedId = null;
      const useGdrive = Boolean(state.gdriveUrl);

      try {
        if (useGdrive) {
          const CONCURRENCY = 3;
          let completed = 0;
          let nextIndex = 0;
          const results = new Array(files.length);

          playlistAddEpBtn.textContent = `Uploading 0/${files.length}...`;

          const worker = async () => {
            while (nextIndex < files.length) {
              const idx = nextIndex++;
              const file = files[idx];
              const epId = 'ep-' + now.toString(36) + '-' + idx + '-' + Math.random().toString(36).slice(2, 6);
              const cleanTitle = file.name.replace(/\.[^/.]+$/, '');
              const epNum = extractEpisodeNumber(cleanTitle, playlist.episodes.length + idx + 1);

              const uploaded = await uploadVideoToGoogleDrive(file);
              results[idx] = {
                id: epId,
                number: epNum,
                title: cleanTitle,
                fileName: file.name,
                url: uploaded.url,
                driveFileId: uploaded.fileId,
                storage: 'gdrive'
              };
              completed++;
              playlistAddEpBtn.textContent = `Uploading ${completed}/${files.length}...`;
            }
          };

          const workers = Array.from({ length: Math.min(CONCURRENCY, files.length) }, () => worker());
          await Promise.all(workers);

          for (const ep of results) {
            if (ep) {
              playlist.episodes.push(ep);
              if (!firstAddedId) firstAddedId = ep.id;
            }
          }
        } else {
          for (let idx = 0; idx < files.length; idx++) {
            const file = files[idx];
            const epId = 'ep-' + now.toString(36) + '-' + idx + '-' + Math.random().toString(36).slice(2, 6);
            const cleanTitle = file.name.replace(/\.[^/.]+$/, '');
            const epNum = extractEpisodeNumber(cleanTitle, playlist.episodes.length + 1);

            await writeVideoBlob(epId, file);
            playlist.episodes.push({
              id: epId,
              number: epNum,
              title: cleanTitle,
              fileName: file.name,
              storage: 'idb'
            });
            if (!firstAddedId) firstAddedId = epId;
          }
        }
      } catch (err) {
        alert(`Upload error: ${err.message || err}`);
      } finally {
        playlistAddEpBtn.disabled = false;
        playlistAddEpBtn.innerHTML = origBtnHtml;
        if (window.lucide) window.lucide.createIcons();
      }

      if (!state.activeEpisodeId && firstAddedId) {
        state.activeEpisodeId = firstAddedId;
      }

      playlist.updatedAt = Date.now();
      state.updatedAt = playlist.updatedAt;
      await renderPlaylistViewer();
      renderAll();
      await pushToCloud();
    });
  }

  const playlistPrevBtn = document.getElementById('playlistPrevBtn');
  if (playlistPrevBtn) {
    playlistPrevBtn.addEventListener('click', () => {
      const playlist = state.items.find(i => i.id === state.viewingPlaylistId && i.type === 'playlist');
      if (!playlist) return;
      const sorted = getSortedEpisodes(playlist);
      const idx = sorted.findIndex(e => e.id === state.activeEpisodeId);
      if (idx > 0) {
        state.activeEpisodeId = sorted[idx - 1].id;
        renderPlaylistViewer();
      }
    });
  }

  const playlistNextBtn = document.getElementById('playlistNextBtn');
  if (playlistNextBtn) {
    playlistNextBtn.addEventListener('click', () => {
      const playlist = state.items.find(i => i.id === state.viewingPlaylistId && i.type === 'playlist');
      if (!playlist) return;
      const sorted = getSortedEpisodes(playlist);
      const idx = sorted.findIndex(e => e.id === state.activeEpisodeId);
      if (idx >= 0 && idx < sorted.length - 1) {
        state.activeEpisodeId = sorted[idx + 1].id;
        renderPlaylistViewer();
      }
    });
  }

  const playlistEpisodesList = document.getElementById('playlistEpisodesList');
  if (playlistEpisodesList) {
    playlistEpisodesList.addEventListener('click', async (e) => {
      const editBtn = e.target.closest('[data-edit-episode]');
      if (editBtn) {
        e.stopPropagation();
        openEpisodeModal(editBtn.getAttribute('data-edit-episode'));
        return;
      }

      const delBtn = e.target.closest('[data-delete-episode]');
      if (delBtn) {
        e.stopPropagation();
        const epId = delBtn.getAttribute('data-delete-episode');
        const playlist = state.items.find(i => i.id === state.viewingPlaylistId && i.type === 'playlist');
        if (!playlist || !confirm('Delete this episode?')) return;
        await deleteVideoBlob(epId);
        playlist.episodes = (playlist.episodes || []).filter(ep => ep.id !== epId);
        if (state.activeEpisodeId === epId) state.activeEpisodeId = null;
        playlist.updatedAt = Date.now();
        state.updatedAt = Date.now();
        renderPlaylistViewer();
        renderAll();
        await pushToCloud();
        return;
      }

      const row = e.target.closest('[data-select-episode]');
      if (row) {
        const epId = row.getAttribute('data-select-episode');
        if (state.activeEpisodeId !== epId) {
          state.activeEpisodeId = epId;
          renderPlaylistViewer();
        }
      }
    });
  }

  const fabNewLinkBtn = document.getElementById('fabNewLinkBtn');
  if (fabNewLinkBtn) {
    fabNewLinkBtn.addEventListener('click', () => {
      toggleFabMenu(false);
      openLinkPrompt(null);
    });
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#fabMenu') && !e.target.closest('#fabMainBtn')) {
      toggleFabMenu(false);
    }
    if (state.openMenuFileId && !e.target.closest('[data-file-menu]')) {
      state.openMenuFileId = null;
      renderGrid();
      if (window.lucide) window.lucide.createIcons();
    }
  });

  // Folder Modal Pickers & Submit
  document.getElementById('colorPickerGrid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-color]');
    if (!btn) return;
    state.selectedColor = btn.getAttribute('data-pick-color');
    renderFolderPickers();
  });

  document.getElementById('iconPickerGrid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-icon]');
    if (!btn) return;
    state.selectedIcon = btn.getAttribute('data-pick-icon');
    renderFolderPickers();
  });

  document.getElementById('closeFolderModalBtn').addEventListener('click', closeFolderModal);
  document.getElementById('cancelFolderBtn').addEventListener('click', closeFolderModal);

  document.getElementById('folderForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('folderNameInput').value.trim();
    if (!name) return;

    if (state.editingFolderId) {
      const folder = state.items.find(i => i.id === state.editingFolderId);
      if (folder) {
        folder.name = name;
        folder.color = state.selectedColor;
        folder.icon = state.selectedIcon;
        folder.updatedAt = Date.now();
      }
    } else {
      const targetParent = state.currentFolderId === TRASH_VIEW_ID ? null : state.currentFolderId;
      const newFolder = {
        id: 'fld-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        parentId: targetParent,
        type: 'folder',
        name,
        color: state.selectedColor,
        icon: state.selectedIcon,
        htmlContent: '',
        order: getNextFirstOrder(targetParent),
        updatedAt: Date.now()
      };
      state.items.push(newFolder);
      if (targetParent) state.expandedFolders.add(targetParent);
    }

    state.updatedAt = Date.now();
    closeFolderModal();
    renderAll();
    await pushToCloud();
  });

  // HTML File Modal Auto-Title & Submit
  document.getElementById('htmlCodeInput').addEventListener('input', (e) => {
    const detected = extractHtmlTitle(e.target.value);
    document.getElementById('detectedTitleBadge').textContent = detected;
  });

  document.getElementById('closeFileModalBtn').addEventListener('click', closeFileModal);
  document.getElementById('cancelFileBtn').addEventListener('click', closeFileModal);

  document.getElementById('fileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const htmlContent = document.getElementById('htmlCodeInput').value;
    if (!htmlContent.trim()) return;

    const overrideName = document.getElementById('fileTitleOverrideInput').value.trim();
    const finalName = overrideName || extractHtmlTitle(htmlContent);

    if (state.editingFileId) {
      const file = state.items.find(i => i.id === state.editingFileId);
      if (file) {
        file.name = finalName;
        file.htmlContent = htmlContent;
        file.updatedAt = Date.now();
      }
      if (state.viewingFileId === state.editingFileId) {
        document.getElementById('viewerIframe').srcdoc = htmlContent;
      }
    } else {
      const targetParent = state.currentFolderId === TRASH_VIEW_ID ? null : state.currentFolderId;
      const newFile = {
        id: 'fil-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        parentId: targetParent,
        type: 'file',
        name: finalName,
        color: '',
        icon: '',
        htmlContent,
        order: getNextFirstOrder(targetParent),
        updatedAt: Date.now()
      };
      state.items.push(newFile);
      if (targetParent) state.expandedFolders.add(targetParent);
    }

    state.updatedAt = Date.now();
    closeFileModal();
    renderAll();
    await pushToCloud();
  });

  // Single Circular Exit Button in Lesson Viewer (via history.back())
  document.getElementById('viewerBackBtn').addEventListener('click', () => {
    closeViewer();
  });

  // Embedded Gemini Copilot Sidebar Controls
  document.getElementById('aiToggleBtn').addEventListener('click', () => {
    toggleAiCopilot();
  });

  document.getElementById('aiCloseBtn').addEventListener('click', () => {
    toggleAiCopilot(false);
  });

  document.getElementById('aiKeyBtn').addEventListener('click', () => {
    const current = localStorage.getItem('study_notes_openrouter_key') || '';
    const entered = prompt('Enter Custom OpenRouter API Key (leave empty to use built-in key):', current);
    if (entered !== null) {
      if (entered.trim()) {
        localStorage.setItem('study_notes_openrouter_key', entered.trim());
      } else {
        localStorage.removeItem('study_notes_openrouter_key');
      }
    }
  });

  document.getElementById('aiClearBtn').addEventListener('click', () => {
    const fileId = state.viewingFileId || 'global';
    state.chatHistory[fileId] = [];
    renderAiMessages();
  });

  document.getElementById('aiChatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('aiPromptInput');
    const userMessage = input.value.trim();
    if (!userMessage) return;
    input.value = '';

    const fileId = state.viewingFileId || 'global';
    if (!state.chatHistory[fileId]) state.chatHistory[fileId] = [];

    const iframe = document.getElementById('viewerIframe');
    let pageContext = '';
    let selectedText = '';
    try {
      pageContext = (iframe.contentDocument?.body?.innerText || '').slice(0, 25000);
      selectedText = (iframe.contentWindow?.getSelection()?.toString() || '').trim();
    } catch {
      const currentFile = state.items.find(i => i.id === fileId);
      if (currentFile) pageContext = currentFile.htmlContent.slice(0, 25000);
    }

    state.chatHistory[fileId].push({ role: 'user', text: userMessage });
    renderAiMessages();

    const selectedModel = document.getElementById('aiModelSelect').value || 'openrouter/free';
    const rawKey = localStorage.getItem('study_notes_openrouter_key') || DEFAULT_KEY;
    const activeKey = rawKey.trim().replace(/^Sk-or-v1-/, 'sk-or-v1-');

    const lessonContext = [
      pageContext ? `[Lesson Content]:\n${pageContext}` : '',
      selectedText ? `[Highlighted Text]:\n${selectedText}` : ''
    ].filter(Boolean).join('\n\n');

    const messagesPayload = [
      { role: 'system', content: 'You are an expert University Tutor for Applied CS & Math. Answer in Arabic/German.' },
      { role: 'user', content: `Context:\n${lessonContext}\n\nQuestion:\n${userMessage}` }
    ];

    const callOpenRouter = async (modelId) => {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + activeKey,
          'HTTP-Referer': 'https://itslatef.github.io',
          'X-Title': 'Study Notes',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: modelId,
          messages: messagesPayload
        })
      });
      return await response.json();
    };

    const sendBtn = document.getElementById('aiSendBtn');
    sendBtn.disabled = true;
    sendBtn.textContent = '...';

    const extractReply = (d) => {
      const m = d?.choices?.[0]?.message;
      return (m?.content && m.content.trim()) || (m?.reasoning && m.reasoning.trim()) || '';
    };

    try {
      let data = await callOpenRouter(selectedModel);
      let aiText = extractReply(data);
      if (!aiText && selectedModel !== 'openrouter/free') {
        data = await callOpenRouter('openrouter/free');
        aiText = extractReply(data);
      }
      if (!aiText) {
        aiText = data?.error?.message ? `API Error: ${data.error.message}` : 'No response.';
      }
      state.chatHistory[fileId].push({ role: 'model', text: aiText });
    } catch (err) {
      state.chatHistory[fileId].push({ role: 'model', text: `Connection Error: ${err.message}` });
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = 'Send';
      renderAiMessages();
    }
  });

  loadFreeOpenRouterModels();

  // Cloud Config Modal
  const cloudModal = document.getElementById('cloudModal');
  document.getElementById('cloudConfigBtn').addEventListener('click', () => {
    document.getElementById('syncKeyInput').value = state.syncKey;
    document.getElementById('firebaseUrlInput').value = state.firebaseUrl;
    const gdUrl = document.getElementById('gdriveUrlInput');
    const gdSec = document.getElementById('gdriveSecretInput');
    if (gdUrl) gdUrl.value = state.gdriveUrl;
    if (gdSec) gdSec.value = state.gdriveSecret;
    cloudModal.classList.remove('hidden');
    cloudModal.classList.add('flex');
    state.activeModal = 'cloud';
    pushHistoryState();
  });

  const closeCloudModal = () => {
    if (state.activeModal === 'cloud') {
      history.back();
    } else {
      closeCloudModalDom();
    }
  };

  document.getElementById('closeCloudModalBtn').addEventListener('click', closeCloudModal);
  document.getElementById('cancelCloudBtn').addEventListener('click', closeCloudModal);

  document.getElementById('copyShareUrlBtn').addEventListener('click', async () => {
    const key = document.getElementById('syncKeyInput').value.trim() || state.syncKey;
    const shareUrl = `${location.origin}${location.pathname}?sync=${encodeURIComponent(key)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      const btn = document.getElementById('copyShareUrlBtn');
      const prev = btn.innerHTML;
      btn.textContent = 'Copied Sync URL!';
      setTimeout(() => {
        btn.innerHTML = prev;
        if (window.lucide) window.lucide.createIcons();
      }, 1500);
    } catch {
      // Fallback
    }
  });

  document.getElementById('cloudForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const newKey = document.getElementById('syncKeyInput').value.trim() || DEFAULT_SYNC_KEY;
    const newFb = document.getElementById('firebaseUrlInput').value.trim();
    const newGdUrl = (document.getElementById('gdriveUrlInput')?.value || '').trim();
    const newGdSec = (document.getElementById('gdriveSecretInput')?.value || '').trim();

    state.syncKey = newKey;
    state.firebaseUrl = newFb;
    state.gdriveUrl = newGdUrl;
    state.gdriveSecret = newGdSec;
    localStorage.setItem('sn_sync_key', newKey);
    localStorage.setItem('sn_firebase_url', newFb);
    localStorage.setItem('sn_gdrive_url', newGdUrl);
    localStorage.setItem('sn_gdrive_secret', newGdSec);

    closeCloudModal();
    await pullFromCloud();
    await pushToCloud();
    subscribeRealtimeCloud();
  });
}

document.addEventListener('DOMContentLoaded', initApp);
