/**
 * Persistent Local Storage Engine:
 * - Cached singleton IndexedDB connection (`SamsungNotesStudyHubDB` v2)
 * - Automatic recovery on connection close/versionchange
 * - Safe JSON localStorage/sessionStorage wrappers (quota & private-mode resilient)
 * - Video blob CRUD + bulk purge & orphan garbage collection
 */
import { APP_CONFIG } from './config.js';
import { ITEM_TYPES } from './constants.js';

let dbPromise = null;

export function safeLocalGet(key, fallback = '') {
  try {
    const val = localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

export function safeLocalSet(key, value) {
  try {
    if (value === null || value === undefined) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, String(value));
    }
    return true;
  } catch {
    return false;
  }
}

export function safeLocalRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage access errors
  }
}

export function safeSessionGet(key, fallback = '') {
  try {
    const val = sessionStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

export function safeSessionSet(key, value) {
  try {
    if (value === null || value === undefined) {
      sessionStorage.removeItem(key);
    } else {
      sessionStorage.setItem(key, String(value));
    }
    return true;
  } catch {
    return false;
  }
}

export function safeSessionRemove(key) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Open or reuse the singleton IndexedDB connection.
 * @returns {Promise<IDBDatabase>}
 */
export function openLocalDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(APP_CONFIG.dbName, APP_CONFIG.dbVersion);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(APP_CONFIG.dbStateStore)) {
        db.createObjectStore(APP_CONFIG.dbStateStore);
      }
      if (!db.objectStoreNames.contains(APP_CONFIG.dbVideoStore)) {
        db.createObjectStore(APP_CONFIG.dbVideoStore);
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };

    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB'));
    };

    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB upgrade blocked by another tab'));
    };
  });

  return dbPromise;
}

/**
 * Read local workspace snapshot for a given syncKey.
 * @param {string} syncKey
 * @returns {Promise<object | null>}
 */
export async function readLocalState(syncKey) {
  try {
    const db = await openLocalDB();
    const result = await new Promise((resolve, reject) => {
      const tx = db.transaction(APP_CONFIG.dbStateStore, 'readonly');
      const req = tx.objectStore(APP_CONFIG.dbStateStore).get(syncKey);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (result) return result;
  } catch {
    // Fall through to localStorage fallback
  }

  try {
    const raw = safeLocalGet(`sn_data_${syncKey}`, '');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Persist workspace snapshot to IndexedDB with safe localStorage fallback.
 * @param {string} syncKey
 * @param {object} payload
 * @returns {Promise<boolean>}
 */
export async function writeLocalState(syncKey, payload) {
  try {
    const db = await openLocalDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(APP_CONFIG.dbStateStore, 'readwrite');
      tx.objectStore(APP_CONFIG.dbStateStore).put(payload, syncKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });
    return true;
  } catch {
    try {
      return safeLocalSet(`sn_data_${syncKey}`, JSON.stringify(payload));
    } catch {
      return false;
    }
  }
}

/**
 * Store a local video File/Blob under an episode ID.
 * @param {string} epId
 * @param {Blob} fileBlob
 */
export async function writeVideoBlob(epId, fileBlob) {
  const db = await openLocalDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(APP_CONFIG.dbVideoStore, 'readwrite');
    tx.objectStore(APP_CONFIG.dbVideoStore).put(fileBlob, epId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Video blob write aborted'));
  });
}

/**
 * Retrieve a stored video Blob by episode ID.
 * @param {string} epId
 * @returns {Promise<Blob | null>}
 */
export async function readVideoBlob(epId) {
  if (!epId) return null;
  try {
    const db = await openLocalDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(APP_CONFIG.dbVideoStore, 'readonly');
      const req = tx.objectStore(APP_CONFIG.dbVideoStore).get(epId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

/**
 * Delete one or multiple video blobs in a single IndexedDB transaction.
 * @param {string | string[]} epIds
 */
export async function deleteVideoBlobs(epIds) {
  const list = (Array.isArray(epIds) ? epIds : [epIds]).filter(Boolean);
  if (list.length === 0) return;
  try {
    const db = await openLocalDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(APP_CONFIG.dbVideoStore, 'readwrite');
      const store = tx.objectStore(APP_CONFIG.dbVideoStore);
      for (const id of list) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Garbage-collect orphaned video blobs not referenced by any current/trashed playlist.
 * Only call once the full workspace items list is loaded.
 * @param {object[]} items
 * @returns {Promise<number>} Number of reclaimed blobs
 */
export async function cleanupOrphanedVideoBlobs(items) {
  try {
    const referenced = new Set();
    for (const item of items || []) {
      if (item.type === ITEM_TYPES.PLAYLIST && Array.isArray(item.episodes)) {
        for (const ep of item.episodes) {
          if (ep && ep.id && ep.storage === 'idb') {
            referenced.add(ep.id);
          }
        }
      }
    }

    const db = await openLocalDB();
    const keys = await new Promise((resolve, reject) => {
      const tx = db.transaction(APP_CONFIG.dbVideoStore, 'readonly');
      const req = tx.objectStore(APP_CONFIG.dbVideoStore).getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    const stale = keys.filter((k) => !referenced.has(String(k)));
    if (stale.length > 0) {
      await deleteVideoBlobs(stale.map(String));
    }
    return stale.length;
  } catch {
    return 0;
  }
}

/**
 * Query browser storage usage estimate for the Settings diagnostic panel.
 * @returns {Promise<{ usedBytes: number, quotaBytes: number, percent: number } | null>}
 */
export async function getStorageEstimate() {
  try {
    if (!navigator.storage || typeof navigator.storage.estimate !== 'function') return null;
    const est = await navigator.storage.estimate();
    const usedBytes = Number(est.usage) || 0;
    const quotaBytes = Number(est.quota) || 0;
    const percent = quotaBytes > 0 ? Math.min(100, (usedBytes / quotaBytes) * 100) : 0;
    return { usedBytes, quotaBytes, percent };
  } catch {
    return null;
  }
}

/**
 * Format byte count into human-readable units.
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 10 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

/**
 * Clean up deprecated AI Copilot keys from earlier versions.
 */
export function purgeLegacyAiStorage() {
  safeLocalRemove('study_notes_openrouter_key');
  safeLocalRemove('study_notes_gemini_key');
}
