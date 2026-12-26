/**
 * Folio — Automated Unit, Security, Cryptography, Markdown & Sync Test Suite
 * Run with: `node --test tests/unit.test.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  escapeHtml,
  escapeAttr,
  stripScriptsForPreview,
  sanitizeColor,
  isSafeHttpUrl,
  normalizeUserUrl,
  isSafeNtfyAttachmentUrl,
  sanitizeFirebaseUrl,
  sanitizeCustomSyncUrl,
  sanitizeGistId,
  sanitizeGdriveUrl,
  generatePrivateSyncKey,
  sanitizeItemsList,
  sanitizePurgedIds,
  sanitizeTags,
  sanitizeBookmarks,
  readResponseTextWithLimit,
  evaluateRoomKeyEntropy,
} from '../js/security.js';
import {
  encryptPayload,
  decryptPayload,
  isEncryptedPayload,
  evaluatePassphraseStrength,
  generateNonExtractableDeviceKey,
  wrapSecretWithDeviceKey,
  unwrapSecretWithDeviceKey,
  compressTextGzipBase64,
  decompressGzipBase64,
} from '../js/crypto.js';
import {
  extractHtmlTitle,
  extractPlainTextFromHtml,
  findSearchSnippet,
  formatEpisodeDisplayTitle,
  computePlaylistProgress,
  compareByCustomOrder,
  sortItemsByMode,
  getNextFirstOrder,
  reorderSiblingItemsInList,
  stepSiblingOrderInList,
  getDescendantsIds,
  getBreadcrumbTrail,
  computePurgedTrash,
  filterVisibleItems,
  mergeItemLists,
  deduplicateCatalogArtifacts,
  getSortedEpisodes,
  getItemTypeMeta,
  createFolderItem,
  createPlaylistItem,
  duplicateWorkspaceItem,
  buildBackupExport,
  parseBackupImport,
} from '../js/items.js';
import {
  renderMarkdownBody,
  compileMarkdownToDocument,
  extractMarkdownTitle,
} from '../js/markdown.js';
import {
  isCatalogLessonMatch,
  normalizeCatalogName,
  normalizeCatalogLesson,
  getTopicName,
  getCloudSlotKey,
  extractCatalogDismissalTokens,
  applyVideoCatalogToItems,
} from '../js/sync.js';
import { resolveVideoEmbed } from '../js/ui/playlist.js';
import { CATALOG_SUBJECT_ALIASES, TRASH_VIEW_ID, SORT_MODES } from '../js/constants.js';

test('Security: escapeHtml & escapeAttr neutralize XSS payloads including quotes and backticks', () => {
  const payload = `"><img src=x onerror='alert(1)'>\`test\``;
  const html = escapeHtml(payload);
  assert.ok(!html.includes('<') && !html.includes('>') && !html.includes('"') && !html.includes("'"));
  const attr = escapeAttr(payload);
  assert.ok(!attr.includes('"') && !attr.includes("'") && !attr.includes('`') && !attr.includes('<'));
  const stripped = stripScriptsForPreview('<h1>Hello</h1><script>alert(1)</script><p>World</p>');
  assert.equal(stripped, '<h1>Hello</h1><p>World</p>');
});

test('Security: sanitizeColor rejects CSS injection and allows valid 6-digit hex only', () => {
  assert.equal(sanitizeColor('#ff5733'), '#ff5733');
  assert.equal(sanitizeColor('#AABBCC'), '#aabbcc');
  assert.equal(sanitizeColor('#fff;background:url(javascript:alert(1))'), '#ff5733');
  assert.equal(sanitizeColor('red'), '#ff5733');
  assert.equal(sanitizeColor('"><script>alert(1)</script>'), '#ff5733');
});

test('Security: URL, Gist ID & Custom Sync validators block dangerous schemes and rogue origins', () => {
  assert.equal(isSafeHttpUrl('https://example.com/notes'), true);
  assert.equal(isSafeHttpUrl('http://localhost:8080/test'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeHttpUrl('vbscript:msgbox(1)'), false);
  assert.equal(isSafeHttpUrl('file:///etc/passwd'), false);

  assert.equal(normalizeUserUrl('javascript:alert(1)'), null);
  assert.equal(normalizeUserUrl('data:text/html,hi'), null);
  assert.equal(normalizeUserUrl('example.com/path'), 'https://example.com/path');

  assert.equal(isSafeNtfyAttachmentUrl('https://ntfy.sh/file/abc123.json'), true);
  assert.equal(isSafeNtfyAttachmentUrl('https://evil.example/file/abc123.json'), false);
  assert.equal(isSafeNtfyAttachmentUrl('http://ntfy.sh/file/abc123.json'), false);

  assert.equal(sanitizeFirebaseUrl('https://demo.firebaseio.com///'), 'https://demo.firebaseio.com');
  assert.equal(sanitizeFirebaseUrl('http://demo.firebaseio.com'), null);

  assert.equal(sanitizeCustomSyncUrl('https://vault.example.com/api/state'), 'https://vault.example.com/api/state');
  assert.equal(sanitizeCustomSyncUrl('http://localhost:8787/state'), 'http://localhost:8787/state');
  assert.equal(sanitizeCustomSyncUrl('http://evil.example.com/state'), null);

  assert.equal(sanitizeGistId('a1b2c3d4e5f60718293a4b5c6d7e8f90'), 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
  assert.equal(sanitizeGistId('../../etc/passwd'), null);

  assert.equal(sanitizeGdriveUrl('https://script.google.com/macros/s/abc/exec'), 'https://script.google.com/macros/s/abc/exec');
  assert.equal(sanitizeGdriveUrl('https://evil.com/macros/s/abc/exec'), null);
});

test('Security: Payload size ceiling & prototype-pollution guard reject oversized/malicious inputs', async () => {
  const bigRes = new Response('x'.repeat(2048), { headers: { 'content-length': '2048' } });
  await assert.rejects(() => readResponseTextWithLimit(bigRes, 1024), /maximum allowed size/);

  const okRes = new Response('{"ok":true}');
  assert.equal(await readResponseTextWithLimit(okRes, 1024), '{"ok":true}');

  const polluted = JSON.parse('{"__proto__": 9999999999999, "constructor": 9999999999999, "fil-1": 1798260000000}');
  const cleaned = sanitizePurgedIds(polluted, 1798260000001);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'constructor'), false);
  assert.equal(cleaned['fil-1'], 1798260000000);

  assert.deepEqual(sanitizeTags([' Exam ', 'exam', '', 'Core']), ['Exam', 'Core']);
  assert.equal(sanitizeBookmarks([{ id: 'b1', timeSec: 45.8, note: 'Proof' }, { timeSec: -5, note: 'Bad' }]).length, 1);
  assert.equal(evaluateRoomKeyEntropy(generatePrivateSyncKey()).level, 'strong');
  assert.equal(evaluateRoomKeyEntropy('short').level, 'weak');
});

test('Security: sanitizeItemsList strips invalid links, sanitizes colors, preserves optional fields & breaks cycles', () => {
  const malicious = [
    { id: 'f1', parentId: 'f2', type: 'folder', name: 'A', color: 'red;xss', updatedAt: 100, pinned: true, tags: ['Math'] },
    { id: 'f2', parentId: 'f1', type: 'folder', name: 'B', color: '#0ea5e9', updatedAt: 100 },
    { id: 'l1', parentId: null, type: 'link', name: 'Evil', url: 'javascript:alert(1)', updatedAt: 100 },
    { id: 'l2', parentId: null, type: 'link', name: 'Good', url: 'https://openai.com', updatedAt: 100 },
    {
      id: 'p1',
      parentId: null,
      type: 'playlist',
      name: 'Vids',
      updatedAt: 100,
      episodes: [
        { id: 'e1', number: 1, title: 'Bad', url: 'javascript:alert(1)', storage: 'url' },
        { id: 'e2', number: 2, title: 'Good', url: 'https://example.com/v.mp4', storage: 'url', watchedSec: 120, durationSec: 200, completed: true, bookmarks: [{ id: 'bm1', timeSec: 30, note: 'Key' }] },
      ],
    },
    { id: 'bad', type: 'unknown', name: 'Nope' },
  ];

  const clean = sanitizeItemsList(malicious);
  assert.equal(clean.length, 4);

  const f1 = clean.find((i) => i.id === 'f1');
  const f2 = clean.find((i) => i.id === 'f2');
  assert.equal(f1.color, '#ff5733');
  assert.equal(f1.pinned, true);
  assert.deepEqual(f1.tags, ['Math']);
  assert.equal(f2.color, '#0ea5e9');
  assert.ok(f1.parentId === null || f2.parentId === null);

  const p1 = clean.find((i) => i.id === 'p1');
  assert.equal(p1.episodes.length, 1);
  assert.equal(p1.episodes[0].watchedSec, 120);
  assert.equal(p1.episodes[0].completed, true);
  assert.equal(p1.episodes[0].bookmarks.length, 1);

  const cyclic = [
    { id: 'a', parentId: 'b', type: 'folder', name: 'A' },
    { id: 'b', parentId: 'a', type: 'folder', name: 'B' },
  ];
  assert.deepEqual(getDescendantsIds(cyclic, 'a').sort(), ['a', 'b']);
  assert.equal(getBreadcrumbTrail(cyclic, 'a').length, 2);
});

test('Crypto: AES-256-GCM v2 AAD roundtrip, tampering rejection, room binding & non-extractable device wrap', async () => {
  const payload = {
    items: [{ id: 'fil-1', type: 'file', name: 'Secret Note', htmlContent: '<h1>Top Secret</h1>' }],
    updatedAt: 1700000000000,
    rev: 'rev-test-1',
  };

  const envelope = await encryptPayload(payload, 'Correct-Horse-Battery-99!', { roomId: 'room-alpha' });
  assert.equal(isEncryptedPayload(envelope), true);
  assert.equal(envelope.format, 'sn-e2ee-v2');
  assert.equal(JSON.stringify(envelope).includes('Top Secret'), false);

  const decrypted = await decryptPayload(envelope, 'Correct-Horse-Battery-99!', { roomId: 'room-alpha' });
  assert.deepEqual(decrypted, payload);

  // Wrong passphrase fails
  await assert.rejects(() => decryptPayload(envelope, 'wrong-passphrase', { roomId: 'room-alpha' }), /Incorrect passphrase/);

  // Cross-room replay fails AAD verification!
  await assert.rejects(() => decryptPayload(envelope, 'Correct-Horse-Battery-99!', { roomId: 'room-beta' }), /Incorrect passphrase/);

  // Header metadata tampering fails AAD verification!
  const headerTampered = { ...envelope, rev: 'rev-spoofed' };
  await assert.rejects(() => decryptPayload(headerTampered, 'Correct-Horse-Battery-99!', { roomId: 'room-alpha' }));

  // Non-extractable device key wrapping roundtrip
  const devKey = await generateNonExtractableDeviceKey();
  assert.equal(devKey.extractable, false);
  const wrapped = await wrapSecretWithDeviceKey('MyVaultSecret#1', devKey, 'room-alpha');
  assert.equal(JSON.stringify(wrapped).includes('MyVaultSecret'), false);
  assert.equal(await unwrapSecretWithDeviceKey(wrapped, devKey, 'room-alpha'), 'MyVaultSecret#1');
  await assert.rejects(() => unwrapSecretWithDeviceKey(wrapped, devKey, 'wrong-room'));

  assert.equal(evaluatePassphraseStrength('').level, 'none');
  assert.equal(evaluatePassphraseStrength('12345').level, 'weak');
  assert.equal(evaluatePassphraseStrength('Str0ng!Passphrase#2026').level, 'strong');
});

test('Markdown Studio: Compiles callouts, checklists, tables, math safely & neutralizes raw XSS', () => {
  const md = '# Linear Algebra\n\n<script>alert(1)</script>\n\n- [x] Eigenvectors\n- [ ] [Bad](javascript:alert(1))\n\n> [!IMPORTANT]\n> $\\forall x \\in \\mathbb{R}$';
  assert.equal(extractMarkdownTitle(md), 'Linear Algebra');
  const body = renderMarkdownBody(md);
  assert.equal(body.includes('<script>'), false);
  assert.equal(body.includes('javascript:'), false);
  assert.ok(body.includes('callout--important'));
  assert.ok(body.includes('task-item is-done'));
  assert.ok(body.includes('∀'));
  const doc = compileMarkdownToDocument(md);
  assert.ok(doc.includes('<title>Linear Algebra</title>'));
});

test('Sync 3-Way Merge: Tombstones & dirtyIds prevent deleted-item resurrection while merging episodes', () => {
  const local = [
    { id: 'keep-edited', type: 'file', name: 'Edited Offline', updatedAt: 200, htmlContent: '<p>new</p>' },
    { id: 'purged-on-other', type: 'file', name: 'Should Stay Deleted', updatedAt: 100, htmlContent: '<p>old</p>' },
    {
      id: 'pl-1',
      type: 'playlist',
      name: 'Lectures',
      updatedAt: 200,
      episodes: [{ id: 'ep1', number: 1, title: 'Ep 1', url: 'https://example.com/1.mp4', storage: 'url', watchedSec: 90 }],
    },
  ];
  const remote = [
    { id: 'keep-edited', type: 'file', name: 'Old Title', updatedAt: 150, htmlContent: '<p>old</p>' },
    { id: 'added-on-other', type: 'file', name: 'From Mobile', updatedAt: 180, htmlContent: '<p>mob</p>' },
    {
      id: 'pl-1',
      type: 'playlist',
      name: 'Lectures',
      updatedAt: 190,
      episodes: [
        { id: 'ep1', number: 1, title: 'Ep 1', url: 'https://example.com/1.mp4', storage: 'url', watchedSec: 30, bookmarks: [{ id: 'b1', timeSec: 12, note: 'Hi' }] },
        { id: 'ep2', number: 2, title: 'Ep 2', url: 'https://example.com/2.mp4', storage: 'url' },
      ],
    },
  ];

  const merged = mergeItemLists(local, remote, {
    dismissedIds: [],
    dirtyIds: new Set(['keep-edited', 'pl-1']),
    purgedIds: { 'purged-on-other': 195 },
  });

  assert.equal(merged.some((i) => i.id === 'purged-on-other'), false);
  assert.equal(merged.find((i) => i.id === 'keep-edited')?.name, 'Edited Offline');
  assert.equal(merged.some((i) => i.id === 'added-on-other'), true);

  const pl = merged.find((i) => i.id === 'pl-1');
  assert.equal(pl.episodes.length, 2);
  assert.equal(pl.episodes.find((e) => e.id === 'ep1')?.watchedSec, 90);
  assert.equal(pl.episodes.find((e) => e.id === 'ep1')?.bookmarks?.length, 1);
});

test('Domain: Custom ordering, sorting, duplication, watch progress, and humanized titles', () => {
  const items = [];
  const f1 = createFolderItem(items, { parentId: null, name: 'Beta', color: '#c8a464', icon: 'svg:sigma' });
  items.push(f1);
  assert.ok(typeof f1.createdAt === 'number' && f1.createdAt > 0);
  assert.equal(f1.order, 0);

  const p1 = createPlaylistItem(items, { parentId: null, name: 'Alpha Series' });
  items.push(p1);
  assert.equal(p1.order, -1);

  assert.equal(sortItemsByMode(items, SORT_MODES.MANUAL)[0].id, p1.id);
  assert.equal(sortItemsByMode(items, SORT_MODES.NAME)[0].id, p1.id);

  assert.equal(stepSiblingOrderInList(items, p1.id, 1), true);
  assert.equal([...items].sort(compareByCustomOrder)[0].id, f1.id);
  assert.equal(reorderSiblingItemsInList(items, p1.id, f1.id), true);
  assert.equal([...items].sort(compareByCustomOrder)[0].id, p1.id);

  const dup = duplicateWorkspaceItem(items, p1);
  assert.equal(dup.name, 'Alpha Series (Copy)');
  assert.notEqual(dup.id, p1.id);

  assert.equal(
    formatEpisodeDisplayTitle('video_01_monotonie_schranken_und_das_monotoniekriterium'),
    'Monotonie Schranken und das Monotoniekriterium'
  );
  assert.equal(formatEpisodeDisplayTitle('My Custom Title'), 'My Custom Title');

  const prog = computePlaylistProgress({
    episodes: [
      { id: '1', completed: true },
      { id: '2', watchedSec: 95, durationSec: 100 },
      { id: '3', watchedSec: 10, durationSec: 100 },
      { id: '4' },
    ],
  });
  assert.deepEqual(prog, { watchedCount: 2, totalCount: 4, percent: 50 });
});

test('Domain: Trash expiration reclaims IndexedDB video blobs & playlist labels are accurate', () => {
  const now = 10_000_000_000;
  const eightDaysAgo = now - 8 * 24 * 60 * 60 * 1000;
  const twoDaysAgo = now - 2 * 24 * 60 * 60 * 1000;

  const items = [
    {
      id: 'vid-old',
      type: 'playlist',
      name: 'Old Series',
      deletedAt: eightDaysAgo,
      episodes: [
        { id: 'ep-local-1', storage: 'idb', number: 1, title: 'Local' },
        { id: 'ep-remote-1', storage: 'url', url: 'https://example.com/a.mp4', number: 2, title: 'Remote' },
      ],
    },
    { id: 'vid-recent', type: 'playlist', name: 'Recent Trash', deletedAt: twoDaysAgo, episodes: [] },
    { id: 'fld-live', type: 'folder', name: 'Live' },
  ];

  const res = computePurgedTrash(items, now);
  assert.equal(res.changed, true);
  assert.equal(res.items.length, 2);
  assert.deepEqual(res.removedBlobIds, ['ep-local-1']);
  assert.equal(getItemTypeMeta('playlist').badge, 'VIDEOS');
  assert.equal(getItemTypeMeta('playlist').singular, 'video series');
});

test('Domain: Video embed resolver enforces autoplay=0 and blocks unsafe URLs', () => {
  const yt = resolveVideoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(yt.kind, 'youtube');
  assert.ok(yt.src.includes('autoplay=0'));

  const gd = resolveVideoEmbed('https://drive.google.com/file/d/1AbCdEfGhIjK/view?usp=sharing');
  assert.equal(gd.kind, 'gdrive');
  assert.equal(gd.src, 'https://drive.google.com/file/d/1AbCdEfGhIjK/preview');

  const vimeo = resolveVideoEmbed('https://vimeo.com/123456789');
  assert.equal(vimeo.kind, 'vimeo');
  assert.ok(vimeo.src.includes('autoplay=0'));

  assert.equal(resolveVideoEmbed('javascript:alert(1)').kind, 'invalid');
});

test('Catalog: Exact & Roman-numeral lesson matching prevents duplicates and lesson "1" matching "10"', () => {
  assert.equal(isCatalogLessonMatch('1-Reelle Zahlen', '1-Reelle Zahlen'), true);
  assert.equal(isCatalogLessonMatch('01-Reelle Zahlen', '1-Reelle Zahlen'), true);
  assert.equal(isCatalogLessonMatch('10-Differentialrechnung', '1-Reelle Zahlen'), false);
  assert.equal(isCatalogLessonMatch('10', '1'), false);
  assert.equal(isCatalogLessonMatch('3-Folgen und Reihen II', '03- Folgen und Reihen 2'), true);
  assert.equal(isCatalogLessonMatch('4-Folgen und Reihen III', '04-Folgen und Reihen 3'), true);

  assert.equal(CATALOG_SUBJECT_ALIASES[normalizeCatalogName('DBS2')], 'datenbaksysteme ii');
  assert.equal(normalizeCatalogLesson('03- Folgen und Reihen 2'), '3 folgen und reihen 2');
  assert.equal(getTopicName('sn-study-hub-itslatef-v1'), 'sn_study_cloud_sn-study-hub-itslatef-v1');
});

test('Domain: Full-text note search, episode search, HTML extraction & Backup roundtrip', () => {
  assert.equal(extractHtmlTitle('<html><head><title>Linear Algebra</title></head><body><h1>Ignored</h1></body></html>'), 'Linear Algebra');
  assert.equal(extractPlainTextFromHtml('<h1>Hi</h1><script>evil()</script><p>Eigenvalues rock</p>'), 'Hi Eigenvalues rock');

  const items = [
    { id: 'f1', parentId: null, type: 'folder', name: 'Mathe 3', color: '#3e8e8b', updatedAt: 10 },
    { id: 'n1', parentId: 'f1', type: 'file', name: 'Summary', htmlContent: '<h1>Proof</h1><p>Cauchy sequence convergence</p>', updatedAt: 15 },
    {
      id: 'p1',
      parentId: 'f1',
      type: 'playlist',
      name: 'Lecture Videos',
      updatedAt: 20,
      episodes: [
        { id: 'e2', number: 2, title: 'Bolzano Weierstrass', url: 'https://example.com/2.mp4', storage: 'url' },
        { id: 'e1', number: 1, title: 'Monotonie', url: 'https://example.com/1.mp4', storage: 'url' },
      ],
    },
  ];

  const sortedEps = getSortedEpisodes(items[2]);
  assert.equal(sortedEps[0].id, 'e1');

  const fullTextHits = filterVisibleItems(items, { currentFolderId: null, searchQuery: 'cauchy', typeFilter: 'all' });
  assert.equal(fullTextHits.length, 1);
  assert.equal(fullTextHits[0].id, 'n1');
  assert.ok(findSearchSnippet(items[1], 'cauchy').includes('Cauchy'));

  const epHits = filterVisibleItems(items, { currentFolderId: null, searchQuery: 'bolzano', typeFilter: 'all' });
  assert.equal(epHits.length, 1);
  assert.equal(epHits[0].id, 'p1');

  assert.equal(filterVisibleItems(items, { currentFolderId: TRASH_VIEW_ID, searchQuery: '', typeFilter: 'all' }).length, 0);

  const exported = buildBackupExport(items, ['vid-cat-old'], { 'del-1': Date.now() });
  const imported = parseBackupImport(JSON.stringify(exported));
  assert.equal(imported.items.length, 3);
  assert.deepEqual(imported.dismissedCatalogIds, ['vid-cat-old']);
  assert.ok(imported.purgedIds['del-1'] > 0);

  // Legacy array signature backward compatibility in mergeItemLists
  const merged = mergeItemLists([], items, ['p1']);
  assert.equal(merged.length, 2);
});

test('Cloud Sync: GZIP base64 roundtrip & cloud slot key normalization', async () => {
  const sample = JSON.stringify({ title: 'Übung äöüß ∑ 🎓', body: 'Hello Folio '.repeat(200) });
  const compressed = await compressTextGzipBase64(sample);
  assert.ok(compressed && compressed.length < sample.length);
  const inflated = await decompressGzipBase64(compressed);
  assert.equal(inflated, sample);
  assert.equal(getCloudSlotKey('sn-study-hub-itslatef-v1'), 'folio-v1-sn-study-hub-itslatef-v1');
});

test('Sync Regression v30: mergeItemLists NEVER drops unpushed local notes when dirtyIds is partial', () => {
  const local = [
    { id: 'fil-old-unpushed', type: 'file', name: 'Created Offline in v27', updatedAt: 120, htmlContent: '<p>safe</p>' },
    { id: 'fil-edited-now', type: 'file', name: 'Edited Just Now', updatedAt: 300, htmlContent: '<p>new</p>' },
    { id: 'fil-really-purged', type: 'file', name: 'Purged Remotely', updatedAt: 100, htmlContent: '<p>bye</p>' },
  ];
  const remote = [
    { id: 'fil-remote-only', type: 'file', name: 'On Other Device', updatedAt: 250, htmlContent: '<p>other</p>' },
  ];

  // dirtyIds ONLY contains 'fil-edited-now', NOT 'fil-old-unpushed' — v29 bug used to drop 'fil-old-unpushed'!
  const merged = mergeItemLists(local, remote, {
    dismissedIds: [],
    dirtyIds: new Set(['fil-edited-now']),
    purgedIds: { 'fil-really-purged': 200 },
  });

  assert.equal(merged.some((i) => i.id === 'fil-old-unpushed'), true);
  assert.equal(merged.some((i) => i.id === 'fil-edited-now'), true);
  assert.equal(merged.some((i) => i.id === 'fil-remote-only'), true);
  assert.equal(merged.some((i) => i.id === 'fil-really-purged'), false);
});

test('Catalog Regression v30: NEVER duplicates trashed or purged random-ID folders/playlists & collapses redundant cat clones', () => {
  const epUrl = 'https://github.com/itslatef/Study-notes-study-hub/releases/download/videos-gdi-02-1-daten-und-ganzzahlen/ep1.mp4';
  const catalog = {
    updatedAt: 500,
    series: [
      {
        tag: 'videos-gdi-02-1-daten-und-ganzzahlen',
        subject: 'GDI',
        lesson: '02.1-Daten und Ganzzahlen',
        playlistName: 'Lecture Videos',
        updatedAt: 500,
        episodes: [{ id: 'e1', number: 1, title: 'ep1', url: epUrl, storage: 'url' }],
      },
    ],
  };

  // Case 1: User trashed random-ID folder & playlist -> catalog sync MUST NOT respawn fld-cat-* duplicate!
  const trashedWorkspace = [
    { id: 'fld-gdi', parentId: null, type: 'folder', name: 'GDI', updatedAt: 100 },
    { id: 'fld-rand-1', parentId: 'fld-gdi', type: 'folder', name: '02.1-Daten und Ganzzahlen', updatedAt: 200, deletedAt: 200 },
    { id: 'vid-rand-1', parentId: 'fld-rand-1', type: 'playlist', name: 'Lecture Videos', updatedAt: 200, deletedAt: 200, episodes: [{ id: 'e1', number: 1, title: 'ep1', url: epUrl, storage: 'url' }] },
  ];
  const res1 = applyVideoCatalogToItems(trashedWorkspace, catalog, [], {}, 600);
  assert.equal(res1.changed, false);
  assert.equal(res1.items.length, 3);

  // Case 2: User permanently purged random-ID playlist -> dismissal tokens MUST block resurrection!
  const dismissed = extractCatalogDismissalTokens([trashedWorkspace[2]]);
  assert.ok(dismissed.includes('tag:videos-gdi-02-1-daten-und-ganzzahlen'));
  const purgedWorkspace = [
    { id: 'fld-gdi', parentId: null, type: 'folder', name: 'GDI', updatedAt: 100 },
  ];
  const res2 = applyVideoCatalogToItems(purgedWorkspace, catalog, dismissed, {}, 700);
  assert.equal(res2.changed, false);
  assert.equal(res2.items.length, 1);

  // Case 3: Redundant active vid-cat-* + empty fld-cat-* collapse when active random-ID covers 100% of episodes,
  //         while a fld-cat-* containing a user HTML note is NEVER dropped!
  const dupItems = [
    { id: 'fld-gdi', parentId: null, type: 'folder', name: 'GDI', updatedAt: 100 },
    { id: 'fld-rand-1', parentId: 'fld-gdi', type: 'folder', name: '02.1-Daten und Ganzzahlen', updatedAt: 100 },
    { id: 'vid-rand-1', parentId: 'fld-rand-1', type: 'playlist', name: 'Lecture Videos', updatedAt: 100, episodes: [{ id: 'e1', number: 1, title: 'ep1', url: epUrl, storage: 'url' }] },
    { id: 'fld-cat-videos-gdi-02-1-daten-und-ganzzahlen', parentId: 'fld-gdi', type: 'folder', name: '02.1-Daten und Ganzzahlen', updatedAt: 100 },
    { id: 'vid-cat-videos-gdi-02-1-daten-und-ganzzahlen', parentId: 'fld-cat-videos-gdi-02-1-daten-und-ganzzahlen', type: 'playlist', name: 'Lecture Videos', updatedAt: 100, episodes: [{ id: 'e1', number: 1, title: 'ep1', url: epUrl, storage: 'url' }] },
  ];
  const deduped = deduplicateCatalogArtifacts(dupItems);
  assert.equal(deduped.length, 3);
  assert.equal(deduped.some((i) => i.id.startsWith('fld-cat-') || i.id.startsWith('vid-cat-')), false);

  const dupWithUserNote = [
    ...dupItems,
    { id: 'fil-user-note', parentId: 'fld-cat-videos-gdi-02-1-daten-und-ganzzahlen', type: 'file', name: 'My Note', htmlContent: '<p>Keep me!</p>', updatedAt: 100 },
  ];
  const dedupedSafe = deduplicateCatalogArtifacts(dupWithUserNote);
  assert.equal(dedupedSafe.some((i) => i.id === 'fil-user-note'), true);
  assert.equal(dedupedSafe.some((i) => i.id === 'fld-cat-videos-gdi-02-1-daten-und-ganzzahlen'), true);
});

test('Catalog Regression v32: Purged duplicate fld-cat-<subject> NEVER blocks new lessons when active subject folder exists', () => {
  const epUrl = 'https://github.com/itslatef/Study-notes-study-hub/releases/download/videos-mathe3-7-differentialrechnung-i/ep1.mp4';
  const catalog = {
    updatedAt: 900,
    series: [
      {
        tag: 'videos-mathe3-7-differentialrechnung-i',
        subject: 'Mathe3',
        lesson: '7-Differentialrechnung I',
        playlistName: 'Lecture Videos',
        updatedAt: 900,
        episodes: [{ id: 'ep-1', number: 1, title: 'ep1', url: epUrl, storage: 'url' }],
      },
    ],
  };

  // Case 1: Active root folder '01-Mathe 3' exists, while duplicate 'fld-cat-mathe-3' was purged/dismissed -> MUST add new lesson into '01-Mathe 3'
  const itemsWithActiveSubject = [
    { id: 'fld-user-mathe3', parentId: null, type: 'folder', name: '01-Mathe 3', updatedAt: 100 },
  ];
  const res1 = applyVideoCatalogToItems(
    itemsWithActiveSubject,
    catalog,
    ['fld-cat-mathe-3'],
    { 'fld-cat-mathe-3': 500 },
    1000
  );
  assert.equal(res1.changed, true);
  const lessonFolder = res1.items.find((i) => i.id === 'fld-cat-videos-mathe3-7-differentialrechnung-i');
  const playlist = res1.items.find((i) => i.id === 'vid-cat-videos-mathe3-7-differentialrechnung-i');
  assert.ok(lessonFolder);
  assert.equal(lessonFolder.parentId, 'fld-user-mathe3');
  assert.ok(playlist);
  assert.equal(playlist.parentId, lessonFolder.id);
  assert.equal(res1.items.some((i) => i.id === 'fld-cat-mathe-3'), false);

  // Case 2: NO active subject folder exists and 'fld-cat-mathe-3' was purged -> MUST NOT resurrect 'fld-cat-mathe-3'
  const res2 = applyVideoCatalogToItems([], catalog, [], { 'fld-cat-mathe-3': 500 }, 1000);
  assert.equal(res2.changed, false);
  assert.equal(res2.items.length, 0);
});
