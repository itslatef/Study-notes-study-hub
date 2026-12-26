/**
 * Study Notes — Automated Unit & Security Test Suite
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
  sanitizeGdriveUrl,
  generatePrivateSyncKey,
  sanitizeItemsList,
} from '../js/security.js';
import {
  encryptPayload,
  decryptPayload,
  isEncryptedPayload,
  evaluatePassphraseStrength,
} from '../js/crypto.js';
import {
  extractHtmlTitle,
  compareByCustomOrder,
  getNextFirstOrder,
  reorderSiblingItemsInList,
  stepSiblingOrderInList,
  getDescendantsIds,
  getBreadcrumbTrail,
  computePurgedTrash,
  filterVisibleItems,
  mergeItemLists,
  getSortedEpisodes,
  getItemTypeMeta,
  createFolderItem,
  createPlaylistItem,
  buildBackupExport,
  parseBackupImport,
} from '../js/items.js';
import {
  isCatalogLessonMatch,
  normalizeCatalogName,
  normalizeCatalogLesson,
  getTopicName,
} from '../js/sync.js';
import { resolveVideoEmbed } from '../js/ui/playlist.js';
import { CATALOG_SUBJECT_ALIASES, TRASH_VIEW_ID } from '../js/constants.js';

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

test('Security: URL validators block javascript:, data:, vbscript:, file:, and rogue origins', () => {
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

  assert.equal(sanitizeGdriveUrl('https://script.google.com/macros/s/abc/exec'), 'https://script.google.com/macros/s/abc/exec');
  assert.equal(sanitizeGdriveUrl('https://evil.com/macros/s/abc/exec'), null);
});

test('Security: sanitizeItemsList strips invalid links, sanitizes colors, and breaks folder cycles', () => {
  const malicious = [
    { id: 'f1', parentId: 'f2', type: 'folder', name: 'A', color: 'red;xss', updatedAt: 100 },
    { id: 'f2', parentId: 'f1', type: 'folder', name: 'B', color: '#0ea5e9', updatedAt: 100 },
    { id: 'l1', parentId: null, type: 'link', name: 'Evil', url: 'javascript:alert(1)', updatedAt: 100 },
    { id: 'l2', parentId: null, type: 'link', name: 'Good', url: 'https://openai.com', updatedAt: 100 },
    { id: 'p1', parentId: null, type: 'playlist', name: 'Vids', updatedAt: 100, episodes: [
      { id: 'e1', number: 1, title: 'Bad', url: 'javascript:alert(1)', storage: 'url' },
      { id: 'e2', number: 2, title: 'Good', url: 'https://example.com/v.mp4', storage: 'url' },
    ] },
    { id: 'bad', type: 'unknown', name: 'Nope' },
  ];

  const clean = sanitizeItemsList(malicious);
  assert.equal(clean.length, 4); // f1, f2, l2, p1 (l1 & bad dropped)

  const f1 = clean.find((i) => i.id === 'f1');
  const f2 = clean.find((i) => i.id === 'f2');
  assert.equal(f1.color, '#ff5733');
  assert.equal(f2.color, '#0ea5e9');
  // Cycle must be broken: at least one parentId reset to null
  assert.ok(f1.parentId === null || f2.parentId === null);

  const p1 = clean.find((i) => i.id === 'p1');
  assert.equal(p1.episodes.length, 1);
  assert.equal(p1.episodes[0].id, 'e2');

  // Descendant & breadcrumb traversal must never infinite-loop even on raw cyclic arrays
  const cyclic = [
    { id: 'a', parentId: 'b', type: 'folder', name: 'A' },
    { id: 'b', parentId: 'a', type: 'folder', name: 'B' },
  ];
  assert.deepEqual(getDescendantsIds(cyclic, 'a').sort(), ['a', 'b']);
  assert.equal(getBreadcrumbTrail(cyclic, 'a').length, 2);
});

test('Security: CSPRNG private sync key generation has high entropy', () => {
  const k1 = generatePrivateSyncKey();
  const k2 = generatePrivateSyncKey();
  assert.match(k1, /^sn-[a-f0-9]{32}$/);
  assert.notEqual(k1, k2);
});

test('Crypto: AES-256-GCM E2EE roundtrip encrypts, decrypts, and rejects wrong passphrase or tampering', async () => {
  const payload = {
    items: [{ id: 'fil-1', type: 'file', name: 'Secret Note', htmlContent: '<h1>Top Secret</h1>' }],
    updatedAt: 1700000000000,
    rev: 'rev-test-1',
  };

  const envelope = await encryptPayload(payload, 'Correct-Horse-Battery-99!');
  assert.equal(isEncryptedPayload(envelope), true);
  assert.equal(JSON.stringify(envelope).includes('Top Secret'), false);

  const decrypted = await decryptPayload(envelope, 'Correct-Horse-Battery-99!');
  assert.deepEqual(decrypted, payload);

  await assert.rejects(() => decryptPayload(envelope, 'wrong-passphrase'), /Incorrect passphrase/);

  // Tamper ciphertext byte
  const tampered = { ...envelope, ct: envelope.ct.slice(0, -2) + 'AA' };
  await assert.rejects(() => decryptPayload(tampered, 'Correct-Horse-Battery-99!'));

  assert.equal(evaluatePassphraseStrength('').level, 'none');
  assert.equal(evaluatePassphraseStrength('12345').level, 'weak');
  assert.equal(evaluatePassphraseStrength('Str0ng!Passphrase#2026').level, 'strong');
});

test('Domain: Custom ordering, createdAt preservation, and drag/step reordering', () => {
  const items = [];
  const f1 = createFolderItem(items, { parentId: null, name: 'First', color: '#eab308', icon: '∑' });
  items.push(f1);
  assert.ok(typeof f1.createdAt === 'number' && f1.createdAt > 0);
  assert.equal(f1.order, 0);

  const p1 = createPlaylistItem(items, { parentId: null, name: 'Lectures' });
  items.push(p1);
  assert.ok(typeof p1.createdAt === 'number' && p1.createdAt > 0);
  // New items appear FIRST
  assert.equal(p1.order, -1);

  const sorted1 = [...items].sort(compareByCustomOrder);
  assert.equal(sorted1[0].id, p1.id);
  assert.equal(sorted1[1].id, f1.id);

  assert.equal(stepSiblingOrderInList(items, p1.id, 1), true);
  const sorted2 = [...items].sort(compareByCustomOrder);
  assert.equal(sorted2[0].id, f1.id);
  assert.equal(sorted2[1].id, p1.id);

  assert.equal(reorderSiblingItemsInList(items, p1.id, f1.id), true);
  const sorted3 = [...items].sort(compareByCustomOrder);
  assert.equal(sorted3[0].id, p1.id);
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

  const mp4 = resolveVideoEmbed('https://github.com/itslatef/Study-notes-study-hub/releases/download/tag/ep1.mp4');
  assert.equal(mp4.kind, 'video');

  assert.equal(resolveVideoEmbed('javascript:alert(1)').kind, 'invalid');
});

test('Catalog: Exact lesson matching prevents lesson "1" falsely matching "10" and preserves aliases', () => {
  assert.equal(isCatalogLessonMatch('1-Reelle Zahlen', '1-Reelle Zahlen'), true);
  assert.equal(isCatalogLessonMatch('01-Reelle Zahlen', '1-Reelle Zahlen'), true);
  assert.equal(isCatalogLessonMatch('10-Differentialrechnung', '1-Reelle Zahlen'), false);
  assert.equal(isCatalogLessonMatch('10', '1'), false);
  assert.equal(isCatalogLessonMatch('3-Folgen und Reihen II', '03-Folgen und Reihen II'), true);

  assert.equal(CATALOG_SUBJECT_ALIASES[normalizeCatalogName('DBS2')], 'datenbaksysteme ii');
  assert.equal(CATALOG_SUBJECT_ALIASES[normalizeCatalogName('Datenbanksysteme II')], 'datenbaksysteme ii');
  assert.equal(CATALOG_SUBJECT_ALIASES[normalizeCatalogName('Datenbaksysteme II')], 'datenbaksysteme ii');
  assert.equal(normalizeCatalogLesson('03- Folgen und Reihen 2'), '3 folgen und reihen 2');
  assert.equal(getTopicName('sn-study-hub-itslatef-v1'), 'sn_study_cloud_sn-study-hub-itslatef-v1');
});

test('Domain: Search matches episode titles, HTML title extraction works, and Backup roundtrip sanitizes', () => {
  assert.equal(extractHtmlTitle('<html><head><title>Linear Algebra</title></head><body><h1>Ignored</h1></body></html>'), 'Linear Algebra');
  assert.equal(extractHtmlTitle('<div><h1>Matrix Rank</h1></div>'), 'Matrix Rank');
  assert.equal(extractHtmlTitle(''), 'Untitled HTML Note');

  const items = [
    { id: 'f1', parentId: null, type: 'folder', name: 'Mathe 3', color: '#eab308', updatedAt: 10 },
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

  const sortedEps = getSortedEpisodes(items[1]);
  assert.equal(sortedEps[0].id, 'e1');
  assert.equal(sortedEps[1].id, 'e2');

  const hits = filterVisibleItems(items, { currentFolderId: null, searchQuery: 'bolzano', typeFilter: 'all' });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'p1');

  const trashHits = filterVisibleItems(items, { currentFolderId: TRASH_VIEW_ID, searchQuery: '', typeFilter: 'all' });
  assert.equal(trashHits.length, 0);

  const exported = buildBackupExport(items, ['vid-cat-old']);
  const imported = parseBackupImport(JSON.stringify(exported));
  assert.equal(imported.items.length, 2);
  assert.deepEqual(imported.dismissedCatalogIds, ['vid-cat-old']);

  // Merge respects permanent dismissals
  const merged = mergeItemLists([], items, ['p1']);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'f1');
});
