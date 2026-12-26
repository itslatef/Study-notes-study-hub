/**
 * Persistent Local Storage Engine:
 * - Cached singleton IndexedDB connection (`SamsungNotesStudyHubDB` v3 — 100% additive migration!)
 * - Stores: `workspace_state`, `video_blobs`, and `vault_keys` (non-extractable device CryptoKey)
 * - Automatic recovery on connection close/versionchange
 * - Zero plaintext passphrases in localStorage (migrates & scrubs legacy keys automatically)
 * - Video blob CRUD + bulk purge & orphan garbage collection
 */
import { APP_CONFIG } from './config.js';
import { ITEM_TYPES } from './constants.js';
import {
  generateNonExtractableDeviceKey,
  wrapSecretWithDeviceKey,
  unwrapSecretWithDeviceKey,
} from './crypto.js';

let dbPromise = null;
const DEVICE_KEY_ID = '__folio_device_master_key__';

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
 * Open or reuse the singleton IndexedDB connection (additive v2 -> v3 upgrade preserves all data).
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
      if (!db.objectStoreNames.contains(APP_CONFIG.dbVaultStore)) {
        db.createObjectStore(APP_CONFIG.dbVaultStore);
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
 * Retrieve or generate the non-extractable device AES-GCM CryptoKey inside IndexedDB.
 * @returns {Promise<CryptoKey | null>}
 */
async function getOrCreateDeviceKey() {
  if (typeof globalThis.crypto?.subtle === 'undefined') return null;
  try {
    const db = await openLocalDB();
    const existing = await new Promise((resolve, reject) => {
      const tx = db.transaction(APP_CONFIG.dbVaultStore, 'readonly');
      const req = tx.objectStore(APP_CONFIG.dbVaultStore).get(DEVICE_KEY_ID);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (existing) return existing;

    const freshKey = await generateNonExtractableDeviceKey();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(APP_CONFIG.dbVaultStore, 'readwrite');
      tx.objectStore(APP_CONFIG.dbVaultStore).put(freshKey, DEVICE_KEY_ID);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return freshKey;
  } catch {
    return null;
  }
}

/**
 * Store a room's E2EE passphrase encrypted with the non-extractable device key in IndexedDB.
 * Also scrubs any legacy plaintext entry from localStorage.
 * @param {string} syncKey
 * @param {string} passphrase
 * @returns {Promise<boolean>}
 */
export async function saveVaultPassphrase(syncKey, passphrase) {
  safeLocalRemove(`sn_e2ee_persist_${syncKey}`);
  const storageId = `pass:${syncKey}`;
  try {
    const db = await openLocalDB();
    if (!passphrase) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(APP_CONFIG.dbVaultStore, 'readwrite');
        tx.objectStore(APP_CONFIG.dbVaultStore).delete(storageId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    }

    const deviceKey = await getOrCreateDeviceKey();
    if (!deviceKey) return false;
    const wrapped = await wrapSecretWithDeviceKey(passphrase, deviceKey, syncKey);
    await new Promise((resolve, reject) => {
      const tx = db.transaction(APP_CONFIG.dbVaultStore, 'readwrite');
      tx.objectStore(APP_CONFIG.dbVaultStore).put(wrapped, storageId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Load a room's locally wrapped E2EE passphrase from IndexedDB (auto-migrating any legacy localStorage key).
 * @param {string} syncKey
 * @returns {Promise<{ passphrase: string, remember: boolean, protectedByDeviceKey: boolean }>}
 */
export async function loadVaultPassphrase(syncKey) {
  // 1. Check session memory first (session-only passphrase)
  const fromSession = safeSessionGet(`sn_e2ee_${syncKey}`, '');

  // 2. Migrate any legacy plaintext passphrase from v27 localStorage into non-extractable IndexedDB vault
  const legacyPlain = safeLocalGet(`sn_e2ee_persist_${syncKey}`, '');
  if (legacyPlain) {
    const migrated = await saveVaultPassphrase(syncKey, legacyPlain);
    if (migrated) {
      return { passphrase: legacyPlain, remember: true, protectedByDeviceKey: true };
    }
    return { passphrase: legacyPlain, remember: true, protectedByDeviceKey: false };
  }

  // 3. Load from non-extractable device vault in IndexedDB
  try {
    const db = await openLocalDB();
    const wrapped = await new Promise((resolve, reject) => {
      const tx = db.transaction(APP_CONFIG.dbVaultStore, 'readonly');
      const req = tx.objectStore(APP_CONFIG.dbVaultStore).get(`pass:${syncKey}`);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (wrapped) {
      const deviceKey = await getOrCreateDeviceKey();
      if (deviceKey) {
        const plain = await unwrapSecretWithDeviceKey(wrapped, deviceKey, syncKey);
        if (plain) {
          return { passphrase: plain, remember: true, protectedByDeviceKey: true };
        }
      }
    }
  } catch {
    // Fall through to session value
  }

  if (fromSession) {
    return { passphrase: fromSession, remember: false, protectedByDeviceKey: true };
  }
  return { passphrase: '', remember: false, protectedByDeviceKey: false };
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
