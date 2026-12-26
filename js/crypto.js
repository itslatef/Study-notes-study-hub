/**
 * Zero-Knowledge Client-Side End-to-End Encryption (E2EE)
 * Uses native Web Crypto API: AES-256-GCM + PBKDF2-SHA256 (250,000 iterations).
 * Zero external crypto libraries; works in all modern browsers and Node.js 20+.
 */

const E2EE_FORMAT = 'sn-e2ee-v1';
const PBKDF2_ITERATIONS = 250000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase, salt, iterations = PBKDF2_ITERATIONS) {
  const enc = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Detect whether a cloud snapshot is an E2EE encrypted envelope.
 * @param {unknown} payload
 * @returns {boolean}
 */
export function isEncryptedPayload(payload) {
  return Boolean(
    payload &&
    typeof payload === 'object' &&
    payload.format === E2EE_FORMAT &&
    typeof payload.salt === 'string' &&
    typeof payload.iv === 'string' &&
    typeof payload.ct === 'string'
  );
}

/**
 * Encrypt a workspace payload with AES-256-GCM.
 * Outer envelope only exposes non-sensitive sync metadata (`updatedAt`, `rev`).
 * @param {object} plainPayload
 * @param {string} passphrase
 * @returns {Promise<object>}
 */
export async function encryptPayload(plainPayload, passphrase) {
  if (!passphrase || typeof passphrase !== 'string') {
    throw new Error('Encryption passphrase is required');
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);

  const encoded = new TextEncoder().encode(JSON.stringify(plainPayload));
  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  return {
    format: E2EE_FORMAT,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iter: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
    updatedAt: plainPayload.updatedAt || Date.now(),
    rev: plainPayload.rev || null,
  };
}

/**
 * Decrypt an E2EE envelope back into the plaintext workspace payload.
 * Throws a clean error if the passphrase is wrong or ciphertext was tampered with.
 * @param {object} envelope
 * @param {string} passphrase
 * @returns {Promise<object>}
 */
export async function decryptPayload(envelope, passphrase) {
  if (!isEncryptedPayload(envelope)) {
    throw new Error('Invalid encrypted payload format');
  }
  if (!passphrase || typeof passphrase !== 'string') {
    throw new Error('Decryption passphrase is required');
  }

  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  const iterations = Number.isInteger(envelope.iter) && envelope.iter >= 100000 && envelope.iter <= 2000000
    ? envelope.iter
    : PBKDF2_ITERATIONS;

  const key = await deriveAesKey(passphrase, salt, iterations);
  try {
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ct
    );
    const decoded = new TextDecoder().decode(plainBuf);
    return JSON.parse(decoded);
  } catch {
    throw new Error('Incorrect passphrase or corrupted encrypted snapshot');
  }
}

/**
 * Evaluate passphrase strength for UI feedback.
 * @param {string} passphrase
 * @returns {{ score: number, label: string, level: 'none'|'weak'|'fair'|'strong' }}
 */
export function evaluatePassphraseStrength(passphrase) {
  const s = String(passphrase || '');
  if (!s) return { score: 0, label: 'Disabled (Standard Sync)', level: 'none' };
  let score = 0;
  if (s.length >= 8) score++;
  if (s.length >= 12) score++;
  if (/[a-z]/.test(s) && /[A-Z]/.test(s)) score++;
  if (/\d/.test(s) && /[^a-zA-Z0-9]/.test(s)) score++;

  if (score <= 1) return { score, label: 'Weak — use 12+ characters', level: 'weak' };
  if (score <= 2) return { score, label: 'Fair — add symbols or length', level: 'fair' };
  return { score, label: 'Strong — AES-256-GCM Ready', level: 'strong' };
}
