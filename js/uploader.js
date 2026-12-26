/**
 * Isolated Google Drive Apps Script Video Uploader
 * - Validates HTTPS Google Apps Script origin before sending gdriveSecret
 * - Runs up to 3x parallel uploads with resilient partial-success preservation
 * - Warns clearly if a video exceeds Apps Script's ~35 MB base64 practical limit
 */
import { APP_CONFIG } from './config.js';
import { sanitizeGdriveUrl, generateSecureId } from './security.js';
import { extractEpisodeNumber } from './items.js';

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read video file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Upload a single video file to the configured Google Apps Script bridge.
 * @param {File} file
 * @param {{ gdriveUrl: string, gdriveSecret: string }} config
 * @returns {Promise<{ fileId: string, url: string }>}
 */
export async function uploadSingleVideoToGoogleDrive(file, { gdriveUrl, gdriveSecret }) {
  const safeEndpoint = sanitizeGdriveUrl(gdriveUrl);
  if (!safeEndpoint) {
    throw new Error('Invalid Google Apps Script URL. Must use https://script.google.com/...');
  }
  if (file.size > APP_CONFIG.gdriveMaxFileBytes) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(`"${file.name}" (${mb} MB) exceeds the 35 MB Apps Script upload limit.`);
  }

  const base64 = await fileToBase64(file);
  const res = await fetch(safeEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      secret: gdriveSecret || '',
      fileName: file.name,
      mimeType: file.type || 'video/mp4',
      data: base64,
    }),
  });

  if (!res.ok) {
    throw new Error(`Google Drive upload failed (HTTP ${res.status})`);
  }

  const json = await res.json();
  if (!json || !json.ok || !json.fileId) {
    throw new Error(json?.error || 'Google Drive upload rejected by Apps Script');
  }

  return {
    fileId: String(json.fileId),
    url: `https://drive.google.com/file/d/${encodeURIComponent(String(json.fileId))}/preview`,
  };
}

/**
 * Upload multiple video files with 3x parallel concurrency.
 * Preserves successfully uploaded episodes even if one file fails.
 * @param {File[]} files
 * @param {{ gdriveUrl: string, gdriveSecret: string, existingCount: number, onProgress?: (done: number, total: number) => void }} options
 * @returns {Promise<{ uploaded: object[], errors: string[] }>}
 */
export async function uploadVideosBatchToGoogleDrive(
  files,
  { gdriveUrl, gdriveSecret, existingCount = 0, onProgress }
) {
  const CONCURRENCY = 3;
  let completed = 0;
  let nextIndex = 0;
  const results = new Array(files.length).fill(null);
  const errors = [];

  if (onProgress) onProgress(0, files.length);

  const worker = async () => {
    while (nextIndex < files.length) {
      const idx = nextIndex++;
      const file = files[idx];
      const cleanTitle = file.name.replace(/\.[^/.]+$/, '');
      const epNum = extractEpisodeNumber(cleanTitle, existingCount + idx + 1);
      const epId = generateSecureId('ep');

      try {
        const up = await uploadSingleVideoToGoogleDrive(file, { gdriveUrl, gdriveSecret });
        results[idx] = {
          id: epId,
          number: epNum,
          title: cleanTitle,
          fileName: file.name,
          url: up.url,
          driveFileId: up.fileId,
          storage: 'gdrive',
        };
      } catch (err) {
        errors.push(`${file.name}: ${err?.message || 'Upload failed'}`);
      } finally {
        completed++;
        if (onProgress) onProgress(completed, files.length);
      }
    }
  };

  const workers = Array.from({ length: Math.min(CONCURRENCY, files.length) }, () => worker());
  await Promise.all(workers);

  return {
    uploaded: results.filter(Boolean),
    errors,
  };
}
