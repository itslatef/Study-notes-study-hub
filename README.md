# Folio — Knowledge & Lecture Vault

An offline-first, zero-dependency, end-to-end encrypted Progressive Web App built for organizing academic collections, writing structured Markdown & interactive HTML study notes, and mastering recorded lecture series across desktop, tablet, and mobile devices.

---

## Core Capabilities

- **Executive Swiss-Editorial Design System (Dual Theme)**: Handcrafted Obsidian Dark and Alabaster Paper Light themes with zero external runtime CDNs, crisp inline vector iconography, bespoke geometric branding, and disciplined responsive ergonomics.
- **Zero-Knowledge Security & Vault Architecture**:
  - **AES-256-GCM + AAD (`sn-e2ee-v2`)**: Client-side encryption using the native Web Crypto API (`PBKDF2-SHA256`, 310,000 iterations) with Additional Authenticated Data binding envelope headers and room identity to prevent metadata tampering and cross-room replay.
  - **Non-Extractable Device Key Protection**: Remembered vault passphrases are wrapped by a non-extractable `CryptoKey` (`extractable: false`) inside IndexedDB `vault_keys` — zero plaintext passphrases ever sit in `localStorage`.
  - **Vault Lock & Idle Auto-Lock**: One-click screen lock plus configurable idle timeout (5 / 15 / 30 min) behind a full-viewport lock screen.
  - **Defense-in-Depth Isolation**: Strict Content Security Policy (`CSP`), `sandbox=""` + script-stripped note thumbnails, isolated fullscreen lesson viewer without `allow-same-origin`, 15 MB payload size ceiling before parsing, prototype-pollution guards, and cycle-safe remote schema sanitization.
- **Multi-Provider, Conflict-Safe Cloud Sync Engine**:
  - **4 Native Sync Backends**: **Folio Cloud** (zero-setup, permanent, CORS-native `POST` with native GZIP compression, auto-chunking, and 80-byte live revision polling), **Permanent GitHub Private Gist** (zero expiry, versioned), **Authenticated Firebase Realtime DB**, and **Custom HTTPS Bearer REST** (includes ready-to-deploy [`cloudflare-worker/sync-worker.js`](cloudflare-worker/sync-worker.js)).
  - **True 3-Way Merge**: Strict async operation mutex, local `dirtyIds` tracking, and 30-day `purgedIds` tombstones prevent concurrent races and deleted-item resurrection.
  - **Sync Telemetry & Recovery**: Live Sync Health diagnostics, attachment expiry countdown, event log, rate-limit exponential backoff, and manual snapshot push recovery.
- **Complete Study & Knowledge Productivity Suite**:
  - **Dual-Mode Note Studio**: Built-in 100% offline Markdown compiler (headings, checklists, tables, fenced code blocks, callouts, math typography, 4 starter templates, and live split preview) alongside raw interactive HTML authoring, Print/PDF export, and drag-and-drop `.html` / `.md` / `.txt` import.
  - **Pro Video Learning Studio**: Ordered multi-source lecture player (YouTube, Vimeo, Google Drive, direct `.mp4`, offline IndexedDB blobs) with watch progress tracking, automatic pause-safe resume (never autoplays), timestamped Study Bookmarks, Picture-in-Picture, playback speed (`0.75×`–`2×`), and full keyboard controls.
  - **Command Palette (`⌘K`) & Full-Text Search**: Instant search across folders, note titles, note body text (with excerpts), tags, links, video series, and individual episodes.
  - **Organization & Focus**: Starred/Pinned items, Recent Activity, custom tags, manual drag-and-drop + sort modes, duplication, 7-day Trash with automatic video blob garbage collection, integrated Focus Pomodoro Timer, and Standard + AES-256-GCM Encrypted JSON Backups.

---

## Project Architecture

```text
├── index.html            # Strict-CSP semantic shell (zero inline scripts)
├── manifest.json         # PWA manifest
├── favicon.svg           # Bespoke geometric Folio emblem
├── icon-192.png / 512    # Supersampled PWA application icons
├── sw.js                 # Same-origin offline-first Service Worker
├── videos-catalog.json   # Optional permanent video series catalog
├── css/
│   ├── tokens.css        # Obsidian Dark & Alabaster Light design tokens
│   └── app.css           # Architectural responsive workspace stylesheet
├── js/
│   ├── config.js         # White-label & deployment configuration
│   ├── constants.js      # Archival mineral palette, emblems, views, providers
│   ├── icons.js          # Self-contained vector SVG icon registry
│   ├── security.js       # Escaping, URL/payload/prototype guards, schema sanitizer
│   ├── crypto.js         # Web Crypto AES-256-GCM + AAD (v2) & device key wrapper
│   ├── storage.js        # Singleton IndexedDB v3 (state, video blobs, vault keys)
│   ├── state.js          # Reactive state, scrubbed #sync= ingestion, dirty/tombstones
│   ├── markdown.js       # Offline XSS-safe Markdown compiler & academic templates
│   ├── items.js          # 3-way merge, full-text search, sorting, progress, backup
│   ├── sync.js           # Mutex sync engine (ntfy, GitHub Gist, Firebase, Custom HTTPS)
│   ├── uploader.js       # 3× parallel Google Drive Apps Script bridge
│   ├── main.js           # App bootstrap, auto-lock, shortcuts, delegated events
│   └── ui/               # Modular UI (toast, sidebar, breadcrumbs, grid, viewer, playlist, palette, timer, modals)
└── tests/
    └── unit.test.mjs     # Automated Node.js unit, security, crypto & sync tests
```

---

## White-Label / Commercial Deployment Checklist

Before shipping to external buyers or deploying as a multi-tenant commercial product:

1. Edit [`js/config.js`](js/config.js):
   - Set `defaultSyncKey: ''` so every new customer automatically generates a unique 128-bit CSPRNG private room key (`sn-<32-hex>`).
   - Set `catalogUrls: []` and `catalogSyncKeys: []` to disable personal lecture video auto-cataloging.
   - Customize `appName` and `appSubtitle` if rebranding.
2. Deploy the static files to GitHub Pages, Cloudflare Pages, Netlify, Vercel, or any HTTPS static host (Web Crypto API and Service Workers require HTTPS or `localhost`).
3. Advise customers to configure either **GitHub Private Gist**, **Authenticated Firebase RTDB**, or **Custom HTTPS REST** paired with an **AES-256-GCM Vault Passphrase** under **Workspace Settings & Vault** for permanent zero-knowledge cloud persistence.

---

## Verification & Testing

Run syntax checks and the automated Node.js unit/security/crypto test suite (Node.js 20+, zero `npm install` required):

```bash
for f in sw.js js/*.js js/ui/*.js; do node --check "$f"; done
node --test tests/unit.test.mjs
```

### Keyboard Shortcuts

- `⌘K` / `Ctrl+K`: Open Command Palette (full-text search, episode jump & quick actions)
- `/`: Focus toolbar search bar
- `Esc`: Close active modal, menu, viewer, video player, selection mode, or clear search
- Video Learning Studio: `Space` play/pause · `←`/`→` (`J`/`L`) seek ±10s · `B` add timestamp bookmark · `M` mute · `Alt+←`/`Alt+→` prev/next episode
