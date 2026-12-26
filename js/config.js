/**
 * Study Notes — Central Application Configuration
 *
 * White-label / commercial distribution:
 * - Set `defaultSyncKey` to `''` so every new user automatically receives
 *   a unique, cryptographically random private sync room key.
 * - Set `catalogUrls` and `catalogSyncKeys` to `[]` to disable built-in
 *   permanent video catalog synchronization.
 */
export const APP_CONFIG = Object.freeze({
  appName: 'Study Notes',
  appSubtitle: 'Cloud Study Workspace',
  version: 'v27',
  cacheName: 'sn-study-hub-v27',

  // Preserves existing owner workspace seamlessly. Set to '' for multi-user commercial builds.
  defaultSyncKey: 'sn-study-hub-itslatef-v1',

  // Permanent video catalog only applies to matching sync keys (prevents leaking into other rooms).
  catalogSyncKeys: Object.freeze(['sn-study-hub-itslatef-v1']),
  catalogUrls: Object.freeze([
    './videos-catalog.json',
    'https://raw.githubusercontent.com/itslatef/Study-notes-study-hub/main/videos-catalog.json',
  ]),

  // Cloud transport defaults
  ntfyOrigin: 'https://ntfy.sh',
  maxNtfyAttachmentBytes: 15 * 1024 * 1024, // 15 MB safety guard

  // Local storage contract (MUST keep identical for zero-data-loss upgrade)
  dbName: 'SamsungNotesStudyHubDB',
  dbVersion: 2,
  dbStateStore: 'workspace_state',
  dbVideoStore: 'video_blobs',

  // Trash retention & sync timing
  trashRetentionDays: 7,
  trashRetentionMs: 7 * 24 * 60 * 60 * 1000,
  fallbackPollMs: 15000,
  sseBaseReconnectMs: 3000,
  sseMaxReconnectMs: 30000,
  gdriveMaxFileBytes: 35 * 1024 * 1024,
});
