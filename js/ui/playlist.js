/**
 * Pro Fullscreen Video Series (Playlist) Player:
 * - Sequence-guarded async renderer (eliminates rapid-switch race & ObjectURL memory leaks)
 * - Strict URL protocol allowlist (YouTube, Google Drive /preview, Vimeo, direct .mp4 — NEVER autoplay!)
 * - Supports BOTH multi-file upload (local IndexedDB or 3x parallel Google Drive) AND Add/Edit Episode URLs
 * - Playback speed selector (0.75x - 2x), episode filter, Prev/Next + keyboard navigation
 */
import { ITEM_TYPES, PLAYBACK_SPEEDS } from '../constants.js';
import { state, pushHistoryState, saveNavPosition } from '../state.js';
import { icon } from '../icons.js';
import { escapeAttr, escapeHtml, isSafeHttpUrl, sanitizeHttpUrl } from '../security.js';
import { readVideoBlob, safeLocalSet } from '../storage.js';
import { getSortedEpisodes } from '../items.js';

let activeVideoObjectUrl = null;
let renderSeq = 0;

export function revokeActiveVideoUrl() {
  if (activeVideoObjectUrl) {
    URL.revokeObjectURL(activeVideoObjectUrl);
    activeVideoObjectUrl = null;
  }
}

/**
 * Safely parse a video URL into a concrete embed descriptor (never allows javascript: or autoplay).
 * @param {string} rawUrl
 * @returns {{ kind: 'youtube'|'gdrive'|'vimeo'|'video'|'invalid', src: string }}
 */
export function resolveVideoEmbed(rawUrl) {
  const safeUrl = sanitizeHttpUrl(rawUrl);
  if (!safeUrl) return { kind: 'invalid', src: '' };

  try {
    const u = new URL(safeUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();

    // YouTube (strictly autoplay=0)
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
      let videoId = '';
      if (host === 'youtu.be') {
        videoId = u.pathname.slice(1).split('/')[0];
      } else if (u.pathname.startsWith('/shorts/')) {
        videoId = u.pathname.split('/')[2] || '';
      } else if (u.pathname.startsWith('/embed/')) {
        videoId = u.pathname.split('/')[2] || '';
      } else {
        videoId = u.searchParams.get('v') || '';
      }
      if (videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
        return {
          kind: 'youtube',
          src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=0&rel=0`,
        };
      }
    }

    // Google Drive preview (no autoplay)
    if (host === 'drive.google.com') {
      const m = u.pathname.match(/\/file\/d\/([^/]+)/);
      const fileId = m ? m[1] : u.searchParams.get('id');
      if (fileId && /^[a-zA-Z0-9_-]+$/.test(fileId)) {
        return {
          kind: 'gdrive',
          src: `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`,
        };
      }
    }

    // Vimeo (strictly autoplay=0)
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const segments = u.pathname.split('/').filter(Boolean);
      const vidId = segments[segments[0] === 'video' ? 1 : 0];
      if (vidId && /^\d+$/.test(vidId)) {
        return {
          kind: 'vimeo',
          src: `https://player.vimeo.com/video/${encodeURIComponent(vidId)}?autoplay=0`,
        };
      }
    }
  } catch {
    return { kind: 'invalid', src: '' };
  }

  return { kind: 'video', src: safeUrl };
}

function createVideoElement(src) {
  const video = document.createElement('video');
  video.controls = true;
  video.preload = 'metadata';
  video.playsInline = true;
  // Rule 8: NEVER autoplay
  video.autoplay = false;
  video.className = 'player-video';
  video.src = src;
  video.playbackRate = state.playbackRate || 1;
  video.addEventListener('loadedmetadata', () => {
    video.playbackRate = state.playbackRate || 1;
  });
  video.addEventListener('ratechange', () => {
    if (video.playbackRate && PLAYBACK_SPEEDS.includes(video.playbackRate)) {
      state.playbackRate = video.playbackRate;
      safeLocalSet('sn_playback_rate', String(video.playbackRate));
      updateSpeedSelectorDom();
    }
  });
  return video;
}

function createEmbedIframe(src, title) {
  const iframe = document.createElement('iframe');
  iframe.className = 'player-embed';
  iframe.src = src;
  iframe.title = title || 'Video Player';
  iframe.allowFullscreen = true;
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  iframe.setAttribute('allow', 'encrypted-media; picture-in-picture; fullscreen');
  return iframe;
}

export function updateSpeedSelectorDom() {
  const sel = document.getElementById('playlistSpeedSelect');
  if (!sel) return;
  const activeVideo = document.querySelector('#playlistPlayerContainer video');
  sel.classList.toggle('hidden', !activeVideo);
  sel.value = String(state.playbackRate || 1);
}

export function applyPlaybackSpeed(rate) {
  const num = Number(rate);
  if (!Number.isFinite(num) || num < 0.5 || num > 3) return;
  state.playbackRate = num;
  safeLocalSet('sn_playback_rate', String(num));
  const activeVideo = document.querySelector('#playlistPlayerContainer video');
  if (activeVideo) {
    activeVideo.playbackRate = num;
  }
}

export async function renderPlaylistViewer() {
  const seq = ++renderSeq;
  const playlist = state.items.find(
    (i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST && !i.deletedAt
  );
  if (!playlist) return;

  const sorted = getSortedEpisodes(playlist);
  const titleEl = document.getElementById('playlistViewerTitle');
  const countEl = document.getElementById('playlistViewerCount');
  if (titleEl) titleEl.textContent = playlist.name;
  if (countEl) countEl.textContent = `${sorted.length} ${sorted.length === 1 ? 'Episode' : 'Episodes'}`;

  let activeIdx = sorted.findIndex((e) => e.id === state.activeEpisodeId);
  if (activeIdx === -1 && sorted.length > 0) {
    activeIdx = 0;
    state.activeEpisodeId = sorted[0].id;
  }
  const activeEp = activeIdx >= 0 ? sorted[activeIdx] : null;

  const playerContainer = document.getElementById('playlistPlayerContainer');
  const badgeEl = document.getElementById('playlistActiveEpBadge');
  const epTitleEl = document.getElementById('playlistActiveEpTitle');
  const extBtn = document.getElementById('playlistOpenExternalBtn');
  const prevBtn = document.getElementById('playlistPrevBtn');
  const nextBtn = document.getElementById('playlistNextBtn');
  const filterWrap = document.getElementById('episodeFilterWrap');
  if (!playerContainer) return;

  // Render sidebar episode list immediately so switching feels instantaneous
  if (filterWrap) {
    filterWrap.classList.toggle('hidden', sorted.length < 5);
  }
  renderEpisodeSidebarList(sorted, activeEp);

  revokeActiveVideoUrl();

  if (activeEp) {
    if (badgeEl) badgeEl.textContent = `Episode ${activeIdx + 1} / ${sorted.length}`;
    if (epTitleEl) epTitleEl.textContent = activeEp.title;
    if (prevBtn) prevBtn.disabled = activeIdx <= 0;
    if (nextBtn) nextBtn.disabled = activeIdx >= sorted.length - 1;

    if (activeEp.storage === 'idb') {
      if (extBtn) extBtn.classList.add('hidden');
      playerContainer.innerHTML = '<div class="player-loading">Loading offline video...</div>';

      const blob = await readVideoBlob(activeEp.id);
      // Guard against rapid episode switching while IndexedDB read was in flight
      if (seq !== renderSeq || state.viewingPlaylistId !== playlist.id) return;

      playerContainer.innerHTML = '';
      if (blob) {
        const objUrl = URL.createObjectURL(blob);
        activeVideoObjectUrl = objUrl;
        playerContainer.appendChild(createVideoElement(objUrl));
      } else {
        playerContainer.innerHTML = `
          <div class="player-empty">
            <div class="preview-orb preview-orb--amber">${icon('database', 'icon icon--md')}</div>
            <h4>Stored on original upload device</h4>
            <p>This episode was saved locally in IndexedDB on another device. Upload it here or configure Google Drive sync in Settings to play across devices.</p>
          </div>
        `;
      }
    } else {
      const embed = resolveVideoEmbed(activeEp.url);
      playerContainer.innerHTML = '';

      if (embed.kind === 'invalid') {
        if (extBtn) extBtn.classList.add('hidden');
        playerContainer.innerHTML = `
          <div class="player-empty">
            <div class="preview-orb preview-orb--rose">${icon('alert-triangle', 'icon icon--md')}</div>
            <h4>Invalid or unsafe video URL</h4>
            <p>Only standard <code>https://</code> or <code>http://</code> video URLs are permitted.</p>
          </div>
        `;
      } else if (embed.kind === 'video') {
        playerContainer.appendChild(createVideoElement(embed.src));
        if (extBtn && isSafeHttpUrl(activeEp.url)) {
          extBtn.href = activeEp.url;
          extBtn.classList.remove('hidden');
        }
      } else {
        playerContainer.appendChild(createEmbedIframe(embed.src, activeEp.title));
        if (extBtn && isSafeHttpUrl(activeEp.url)) {
          extBtn.href = activeEp.url;
          extBtn.classList.remove('hidden');
        }
      }
    }
  } else {
    playerContainer.innerHTML = `
      <div class="player-empty">
        <div class="preview-orb preview-orb--purple">${icon('film', 'icon icon--lg')}</div>
        <h4>No videos yet in this series</h4>
        <p>Upload video files directly from your device or link YouTube, Vimeo, Google Drive, or direct .mp4 URLs.</p>
        <div class="player-empty__actions">
          <button type="button" data-trigger-video-upload="1" class="btn btn--purple">
            ${icon('upload', 'icon icon--sm')}
            <span>Upload Videos</span>
          </button>
          <button type="button" data-trigger-add-ep-url="1" class="btn btn--ghost">
            ${icon('link', 'icon icon--sm')}
            <span>Add Video URL</span>
          </button>
        </div>
      </div>
    `;
    if (badgeEl) badgeEl.textContent = 'Empty';
    if (epTitleEl) epTitleEl.textContent = 'Add videos to start watching';
    if (extBtn) extBtn.classList.add('hidden');
    if (prevBtn) prevBtn.disabled = true;
    if (nextBtn) nextBtn.disabled = true;
  }

  updateSpeedSelectorDom();
  saveNavPosition();
}

export function renderEpisodeSidebarList(sortedEpisodes, activeEp) {
  const listEl = document.getElementById('playlistEpisodesList');
  if (!listEl) return;

  if (!sortedEpisodes || sortedEpisodes.length === 0) {
    listEl.innerHTML = '<p class="episode-list-empty">Click "Upload" or "Add URL" above to add episodes.</p>';
    return;
  }

  const query = (state.episodeSearchQuery || '').trim().toLowerCase();
  const filtered = query
    ? sortedEpisodes.filter((ep, i) =>
        String(ep.title || '').toLowerCase().includes(query) ||
        String(i + 1).includes(query)
      )
    : sortedEpisodes;

  if (filtered.length === 0) {
    listEl.innerHTML = '<p class="episode-list-empty">No matching episodes.</p>';
    return;
  }

  listEl.innerHTML = filtered
    .map((ep) => {
      const trueIndex = sortedEpisodes.indexOf(ep);
      const isActive = Boolean(activeEp && ep.id === activeEp.id);
      const safeId = escapeAttr(ep.id);
      const storageTag = ep.storage === 'idb' ? 'Local' : ep.storage === 'gdrive' ? 'Drive' : '';
      return `
        <div
          data-select-episode="${safeId}"
          role="button"
          tabindex="0"
          class="episode-row ${isActive ? 'is-active' : ''}"
        >
          <span class="episode-row__num">${trueIndex + 1}</span>
          <div class="episode-row__info">
            <div class="episode-row__title" title="${escapeAttr(ep.title)}">${escapeHtml(ep.title)}</div>
            ${storageTag ? `<span class="episode-row__storage">${storageTag}</span>` : ''}
          </div>
          <div class="episode-row__actions">
            <button type="button" data-edit-episode="${safeId}" title="Edit Episode" aria-label="Edit Episode" class="icon-btn-sm">
              ${icon('pencil', 'icon icon--xs')}
            </button>
            <button type="button" data-delete-episode="${safeId}" title="Delete Episode" aria-label="Delete Episode" class="icon-btn-sm icon-btn-sm--danger">
              ${icon('trash-2', 'icon icon--xs')}
            </button>
          </div>
        </div>
      `;
    })
    .join('');
}

export function openPlaylistViewer(playlistId, fromHistory = false, initialEpisodeId = null) {
  const playlist = state.items.find(
    (i) => i.id === playlistId && i.type === ITEM_TYPES.PLAYLIST && !i.deletedAt
  );
  if (!playlist) return;

  state.viewingPlaylistId = playlistId;
  state.activeEpisodeId = initialEpisodeId || null;
  state.episodeSearchQuery = '';
  state.openMenuFileId = null;

  const filterInput = document.getElementById('episodeSearchInput');
  if (filterInput) filterInput.value = '';

  const overlay = document.getElementById('playlistOverlay');
  if (!overlay) return;
  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden', 'false');

  renderPlaylistViewer();
  if (!fromHistory) {
    pushHistoryState();
  }
}

export function closePlaylistViewerDom() {
  ++renderSeq; // Cancel any pending async IDB read
  revokeActiveVideoUrl();
  const overlay = document.getElementById('playlistOverlay');
  const playerContainer = document.getElementById('playlistPlayerContainer');
  if (playerContainer) playerContainer.innerHTML = '';
  if (overlay) {
    overlay.classList.add('hidden');
    overlay.setAttribute('aria-hidden', 'true');
  }
  state.viewingPlaylistId = null;
  state.activeEpisodeId = null;
  state.episodeSearchQuery = '';
  saveNavPosition();
}

export function closePlaylistViewer() {
  if (state.viewingPlaylistId) {
    if (history.state && history.state.playlistId === state.viewingPlaylistId) {
      history.back();
    } else {
      closePlaylistViewerDom();
    }
  } else {
    closePlaylistViewerDom();
  }
}
