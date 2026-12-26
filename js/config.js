/**
 * Folio — Central Application Configuration
 *
 * Commercial / White-Label Deployment:
 * - Set `defaultSyncKey` to `''` so every new user automatically generates
 *   a unique, cryptographically random 128-bit private sync room key.
 * - Set `catalogUrls` and `catalogSyncKeys` to `[]` to disable built-in
 *   permanent lecture video catalog synchronization.
 * - Update `appName` and `appSubtitle` for custom institutional branding.
 */
export const APP_CONFIG = Object.freeze({
  appName: 'Folio',
  appSubtitle: 'Knowledge & Lecture Vault',
  version: 'v30',
  cacheName: 'sn-study-hub-v30',

  // Preserves existing owner workspace seamlessly. Set to '' for multi-tenant commercial builds.
  defaultSyncKey: 'sn-study-hub-itslatef-v1',

  // Permanent video catalog only applies to matching sync keys (never leaks into private rooms).
  catalogSyncKeys: Object.freeze(['sn-study-hub-itslatef-v1']),
  catalogUrls: Object.freeze([
    './videos-catalog.json',
    'https://raw.githubusercontent.com/itslatef/Study-notes-study-hub/main/videos-catalog.json',
  ]),

  // Cloud transport & security limits
  cloudRelayOrigin: 'https://textdb.dev',
  ntfyOrigin: 'https://ntfy.sh', // Legacy read-only migration source (ntfy blocks browser CORS PUT/POST with 40399)
  githubApiOrigin: 'https://api.github.com',
  textdbChunkLimitBytes: 680 * 1024, // Safely under 1 MB proxy ceiling; auto-chunks larger vaults
  maxNtfyAttachmentBytes: 15 * 1024 * 1024, // 15 MB hard ceiling before JSON parse
  maxItemsLimit: 10000,
  maxHtmlNoteBytes: 4 * 1024 * 1024,

  // Local storage contract (MUST preserve dbName & existing stores for zero-data-loss upgrades)
  dbName: 'SamsungNotesStudyHubDB',
  dbVersion: 3,
  dbStateStore: 'workspace_state',
  dbVideoStore: 'video_blobs',
  dbVaultStore: 'vault_keys',

  // Retention & sync timing
  trashRetentionDays: 7,
  trashRetentionMs: 7 * 24 * 60 * 60 * 1000,
  tombstoneRetentionMs: 30 * 24 * 60 * 60 * 1000,
  fallbackPollMs: 10000, // 80-byte revision check poll (zero bandwidth waste)
  ssePollMs: 60000,
  ntfyRenewThresholdMs: 45 * 60 * 1000,
  sseBaseReconnectMs: 3000,
  sseMaxReconnectMs: 30000,
  gdriveMaxFileBytes: 35 * 1024 * 1024,
});
