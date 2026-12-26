# Study Notes — Cloud Study Workspace (PWA)

A zero-dependency, offline-first, end-to-end encrypted Progressive Web App for organizing university folders, interactive HTML study notes, video lecture series, and study links across desktop, tablet, and mobile devices.

---

## Key Capabilities

- **Zero-Build Native ES Modules & 100% Offline PWA**: No external CSS/icon runtime CDNs (`cdn.tailwindcss.com` and unpinned icon scripts removed). All styles, SVG icons, and application modules precache via `sw.js` for instant launch and full offline use.
- **Zero-Knowledge End-to-End Encryption (Optional AES-256-GCM)**: Client-side encryption using native Web Crypto API (`PBKDF2-SHA256`, 250,000 iterations + `AES-256-GCM` with per-snapshot random salt & 96-bit IV). Plaintext never leaves the browser when enabled.
- **Defense-in-Depth XSS & Sandbox Isolation**:
  - Card thumbnail previews strip `<script>` tags and run inside strictly locked `sandbox=""` iframes (`referrerpolicy="no-referrer"`).
  - Fullscreen HTML lesson viewer runs inside `sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"` (strictly without `allow-same-origin`) so interactive notes (KaTeX, MathJax, Canvas, quizzes) work smoothly while having zero access to parent storage, credentials, or DOM.
  - Strict `http:`/`https:` URL allowlisting, 6-digit hex CSS color validation, trusted `ntfy.sh` attachment origin verification, and cycle-safe remote schema sanitization.
- **Resilient Cross-Device Cloud Sync**:
  - Serialized push queue prevents concurrent `PUT` race conditions.
  - Real-time Server-Sent Events (SSE) with self-echo suppression and exponential backoff reconnection.
  - Multi-candidate `ntfy.sh` attachment fallback survives 3-hour attachment expiration.
  - Safe room switching preserves local data and never overwrites a destination room.
  - Optional Firebase Realtime Database and isolated Google Drive Apps Script 3× parallel video uploader.
- **Rich Study UX**:
  - Iconic color-coded folders with watermarks, manual drag-and-drop & `Before`/`After` ordering, recursive collapsible sidebar tree, Grid & List view toggle, type filter chips, and debounced full-text search (including video episode titles).
  - Drag-and-drop `.html` file import, built-in sandboxed HTML preview tab, and 1-click `.html` download.
  - Fullscreen Video Series player (YouTube, Google Drive, Vimeo, direct `.mp4`, and offline IndexedDB blobs) with playback speed selector (`0.75×`–`2×`), episode search, Add URL / Edit Episode, and strictly no autoplay.
  - 7-day Trash with automatic IndexedDB video blob garbage collection, plus full portable JSON Backup Export/Import.

---

## Project Architecture

```text
├── index.html            # Semantic accessible shell (zero inline scripts)
├── manifest.json         # PWA manifest
├── sw.js                 # Same-origin offline-first Service Worker
├── videos-catalog.json   # Optional permanent video series catalog
├── css/
│   ├── tokens.css        # Design system tokens
│   └── app.css           # Responsive OLED dark workspace stylesheet
├── js/
│   ├── config.js         # White-label & deployment configuration
│   ├── constants.js      # Palette, icons, item types, catalog aliases
│   ├── icons.js          # Self-contained SVG icon registry
│   ├── security.js       # Escaping, URL/color validators, cycle-safe schema sanitizer
│   ├── crypto.js         # Web Crypto AES-256-GCM + PBKDF2-SHA256 engine
│   ├── storage.js        # Singleton IndexedDB + safe storage + blob GC
│   ├── state.js          # Reactive state, scrubbed #sync= ingestion, sessionStorage nav
│   ├── items.js          # Pure domain logic, ordering, trash, backup import/export
│   ├── sync.js           # Push queue, ntfy/Firebase adapters, SSE, catalog sync
│   ├── uploader.js       # 3x parallel Google Drive Apps Script bridge
│   ├── main.js           # App bootstrap, keyboard shortcuts, delegated events
│   └── ui/               # Modular UI renderers (toast, sidebar, breadcrumbs, grid, modals, viewer, playlist)
└── tests/
    └── unit.test.mjs     # Built-in Node.js unit & security test suite
```

---

## White-Label / Commercial Deployment Checklist

Before shipping to external buyers or deploying as a multi-tenant public product:

1. Edit [`js/config.js`](js/config.js):
   - Set `defaultSyncKey: ''` so every new customer automatically generates a unique 128-bit CSPRNG private room key (`sn-<32-hex>`).
   - Set `catalogUrls: []` and `catalogSyncKeys: []` to disable personal lecture video auto-cataloging.
   - Update `appName` and `appSubtitle` for your brand.
2. Deploy the static directory to GitHub Pages, Cloudflare Pages, Netlify, Vercel, or any HTTPS static host (Web Crypto API and Service Workers require HTTPS or `localhost`).
3. Recommend users set an **End-to-End Encryption Passphrase** under **Cloud Sync, Security & Backup** for private zero-knowledge cloud sync.

---

## Verification & Testing

Run syntax checks and the automated Node.js unit/security test suite (Node.js 20+, zero `npm install` required):

```bash
for f in sw.js js/*.js js/ui/*.js; do node --check "$f"; done
node --test tests/unit.test.mjs
```

### Keyboard Shortcuts

- `/` or `Ctrl+K` (`Cmd+K`): Focus search bar
- `Esc`: Close active modal, menu, HTML viewer, video player, selection mode, or clear search
- `Alt+←` / `Alt+→`: Previous / Next episode in Video Series player
