/**
 * Zero-Knowledge Client-Side End-to-End Encryption (E2EE)
 * - Native Web Crypto API: AES-256-GCM + PBKDF2-SHA256 (310,000 iterations, OWASP standard)
 * - `sn-e2ee-v2`: Binds envelope header & room metadata via AES-GCM Additional Authenticated Data (AAD)
 *   preventing metadata tampering and cross-room replay attacks.
 * - Backward-compatible decryption for `sn-e2ee-v1` snapshots.
 * - Non-extractable device CryptoKey wrapping so passphrases NEVER sit in plaintext localStorage.
 */

const E2EE_FORMAT_V1 = 'sn-e2ee-v1';
const E2EE_FORMAT_V2 = 'sn-e2ee-v2';
const PBKDF2_ITERATIONS = 310000;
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

function buildEnvelopeAad({ format, alg, kdf, iter, room, updatedAt, rev }) {
  const canonical = JSON.stringify({
    format,
    alg,
    kdf,
    iter,
    room: String(room || ''),
    updatedAt: Number(updatedAt) || 0,
    rev: rev || null,
  });
  return new TextEncoder().encode(canonical);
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
 * Detect whether a cloud snapshot or backup file is an E2EE encrypted envelope (`v1` or `v2`).
 * @param {unknown} payload
 * @returns {boolean}
 */
export function isEncryptedPayload(payload) {
  return Boolean(
    payload &&
    typeof payload === 'object' &&
    (payload.format === E2EE_FORMAT_V2 || payload.format === E2EE_FORMAT_V1) &&
    typeof payload.salt === 'string' &&
    typeof payload.iv === 'string' &&
    typeof payload.ct === 'string'
  );
}

/**
 * Encrypt a workspace or backup payload with AES-256-GCM + AAD (`sn-e2ee-v2`).
 * Outer envelope exposes only non-sensitive sync routing metadata, all cryptographically bound via AAD.
 * @param {object} plainPayload
 * @param {string} passphrase
 * @param {{ roomId?: string }} [options]
 * @returns {Promise<object>}
 */
export async function encryptPayload(plainPayload, passphrase, options = {}) {
  if (!passphrase || typeof passphrase !== 'string') {
    throw new Error('Encryption passphrase is required');
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);

  const updatedAt = plainPayload.updatedAt || Date.now();
  const rev = plainPayload.rev || null;
  const room = String(options.roomId || '');

  const aad = buildEnvelopeAad({
    format: E2EE_FORMAT_V2,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iter: PBKDF2_ITERATIONS,
    room,
    updatedAt,
    rev,
  });

  const encoded = new TextEncoder().encode(JSON.stringify(plainPayload));
  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    key,
    encoded
  );

  return {
    format: E2EE_FORMAT_V2,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iter: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
    updatedAt,
    rev,
  };
}

/**
 * Decrypt an `sn-e2ee-v2` (AAD-verified) or legacy `sn-e2ee-v1` envelope back into plaintext JSON.
 * Throws a clean error if the passphrase is wrong, room mismatches, or ciphertext/header was tampered with.
 * @param {object} envelope
 * @param {string} passphrase
 * @param {{ roomId?: string }} [options]
 * @returns {Promise<object>}
 */
export async function decryptPayload(envelope, passphrase, options = {}) {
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
    : 250000;

  const key = await deriveAesKey(passphrase, salt, iterations);

  const decryptParams = { name: 'AES-GCM', iv };
  if (envelope.format === E2EE_FORMAT_V2) {
    decryptParams.additionalData = buildEnvelopeAad({
      format: envelope.format,
      alg: envelope.alg || 'AES-GCM',
      kdf: envelope.kdf || 'PBKDF2-SHA256',
      iter: iterations,
      room: String(options.roomId || ''),
      updatedAt: envelope.updatedAt || 0,
      rev: envelope.rev || null,
    });
  }

  try {
    const plainBuf = await globalThis.crypto.subtle.decrypt(decryptParams, key, ct);
    const decoded = new TextDecoder().decode(plainBuf);
    return JSON.parse(decoded);
  } catch {
    throw new Error('Incorrect passphrase or corrupted encrypted snapshot');
  }
}

/**
 * Generate a NON-EXTRACTABLE AES-256-GCM device key for IndexedDB vault storage.
 * Raw key bytes can never be exported by JavaScript once created.
 * @returns {Promise<CryptoKey>}
 */
export async function generateNonExtractableDeviceKey() {
  return globalThis.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // extractable = false!
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypt a passphrase with the local non-extractable device CryptoKey.
 * @param {string} passphrase
 * @param {CryptoKey} deviceKey
 * @param {string} [context='']
 * @returns {Promise<{ iv: string, ct: string }>}
 */
export async function wrapSecretWithDeviceKey(passphrase, deviceKey, context = '') {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encoded = new TextEncoder().encode(passphrase);
  const aad = new TextEncoder().encode(`folio-device-wrap:${context}`);
  const ctBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    deviceKey,
    encoded
  );
  return {
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ctBuf)),
  };
}

/**
 * Decrypt a locally wrapped passphrase using the non-extractable device CryptoKey.
 * @param {{ iv: string, ct: string }} wrapped
 * @param {CryptoKey} deviceKey
 * @param {string} [context='']
 * @returns {Promise<string>}
 */
export async function unwrapSecretWithDeviceKey(wrapped, deviceKey, context = '') {
  if (!wrapped || typeof wrapped.iv !== 'string' || typeof wrapped.ct !== 'string') {
    throw new Error('Invalid wrapped secret');
  }
  const iv = base64ToBytes(wrapped.iv);
  const ct = base64ToBytes(wrapped.ct);
  const aad = new TextEncoder().encode(`folio-device-wrap:${context}`);
  const plainBuf = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    deviceKey,
    ct
  );
  return new TextDecoder().decode(plainBuf);
}

/**
 * Compress a UTF-8 string using native Web Streams GZIP into a base64 string.
 * Returns null if CompressionStream is unavailable in the runtime.
 * @param {string} text
 * @returns {Promise<string | null>}
 */
export async function compressTextGzipBase64(text) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    return bytesToBase64(new Uint8Array(buf));
  } catch {
    return null;
  }
}

/**
 * Decompress a GZIP base64 string back into UTF-8 text.
 * @param {string} b64
 * @returns {Promise<string>}
 */
export async function decompressGzipBase64(b64) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser does not support GZIP decompression');
  }
  const bytes = base64ToBytes(b64);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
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

  if (score <= 1) return { score, label: 'Weak — use at least 12 characters', level: 'weak' };
  if (score <= 2) return { score, label: 'Fair — add symbols, digits, or length', level: 'fair' };
  return { score, label: 'Strong — AES-256-GCM + AAD Ready', level: 'strong' };
}
