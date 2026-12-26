/**
 * Pro Fullscreen Video Learning Studio:
 * - Sequence-guarded async renderer (zero rapid-switch races or ObjectURL leaks)
 * - Strict URL protocol allowlist (YouTube, Google Drive /preview, Vimeo, direct .mp4 — NEVER autoplay!)
 * - Automatic watch progress & resume position (seeks cleanly on metadata load without autoplay)
 * - Timestamped Study Bookmarks (click to jump directly to exact second, synced across devices)
 * - Humanized render-time episode titles (never mutates stored episode.title — Rule 8)
 * - Playback speed (0.75x–2x), Picture-in-Picture, Mark Watched toggle, episode filter & shortcuts
 */
import { ITEM_TYPES, PLAYBACK_SPEEDS } from '../constants.js';
import { state, pushHistoryState, saveNavPosition, markItemsDirty } from '../state.js';
import { icon } from '../icons.js';
import { escapeAttr, escapeHtml, isSafeHttpUrl, sanitizeHttpUrl, generateSecureId } from '../security.js';
import { readVideoBlob, safeLocalSet } from '../storage.js';
import {
  computePlaylistProgress,
  formatDurationSeconds,
  formatEpisodeDisplayTitle,
  getSortedEpisodes,
} from '../items.js';
import { persistLocalSnapshot, pushToCloud } from '../sync.js';

let activeVideoObjectUrl = null;
let renderSeq = 0;
let lastProgressPersistAt = 0;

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

function getActivePlaylistAndEpisode() {
  const playlist = state.items.find(
    (i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST && !i.deletedAt
  );
  if (!playlist) return { playlist: null, ep: null };
  const ep = (playlist.episodes || []).find((e) => e.id === state.activeEpisodeId) || null;
  return { playlist, ep };
}

function createVideoElement(src, playlist, ep) {
  const video = document.createElement('video');
  video.controls = true;
  video.preload = 'metadata';
  video.playsInline = true;
  // Rule 9: NEVER autoplay
  video.autoplay = false;
  video.className = 'player-video';
  video.src = src;
  video.playbackRate = state.playbackRate || 1;

  video.addEventListener('loadedmetadata', () => {
    video.playbackRate = state.playbackRate || 1;
    if (ep && Number.isFinite(video.duration) && video.duration > 0) {
      ep.durationSec = Math.floor(video.duration);
      // Resume saved watch position quietly (strictly paused, NEVER autoplay!)
      if (ep.watchedSec > 5 && ep.watchedSec < video.duration - 8) {
        try {
          video.currentTime = ep.watchedSec;
        } catch {
          // Ignore seek errors on streaming sources
        }
      }
    }
  });

  video.addEventListener('timeupdate', () => {
    if (!ep || !playlist) return;
    const now = Date.now();
    if (now - lastProgressPersistAt < 4000) return;
    lastProgressPersistAt = now;

    const curr = Math.floor(video.currentTime || 0);
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? Math.floor(video.duration) : ep.durationSec || 0;
    if (curr === ep.watchedSec) return;

    ep.watchedSec = curr;
    if (dur > 0) ep.durationSec = dur;
    if (dur > 0 && curr >= dur * 0.9 && !ep.completed) {
      ep.completed = true;
      updateMarkDoneButtonDom(ep);
      const sorted = getSortedEpisodes(playlist);
      renderEpisodeSidebarList(sorted, ep);
    }
    persistLocalSnapshot().catch(() => {});
  });

  video.addEventListener('ended', () => {
    if (!ep || !playlist) return;
    ep.completed = true;
    if (Number.isFinite(video.duration) && video.duration > 0) {
      ep.watchedSec = Math.floor(video.duration);
      ep.durationSec = Math.floor(video.duration);
    }
    playlist.updatedAt = Date.now();
    markItemsDirty(playlist.id);
    updateMarkDoneButtonDom(ep);
    const sorted = getSortedEpisodes(playlist);
    renderEpisodeSidebarList(sorted, ep);
    pushToCloud();
  });

  video.addEventListener('ratechange', () => {
    if (video.playbackRate && PLAYBACK_SPEEDS.includes(video.playbackRate)) {
      state.playbackRate = video.playbackRate;
      safeLocalSet('sn_playback_rate', String(video.playbackRate));
      updateVideoToolButtonsDom();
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

function updateMarkDoneButtonDom(ep) {
  const btn = document.getElementById('playlistMarkDoneBtn');
  const txt = document.getElementById('playlistMarkDoneText');
  if (!btn || !txt) return;
  if (!ep) {
    btn.classList.add('hidden');
    return;
  }
  btn.classList.remove('hidden');
  const isDone = Boolean(ep.completed);
  btn.classList.toggle('btn--sage-soft', isDone);
  btn.classList.toggle('btn--ghost', !isDone);
  txt.textContent = isDone ? 'Watched' : 'Mark Watched';
}

export function updateVideoToolButtonsDom() {
  const sel = document.getElementById('playlistSpeedSelect');
  const pipBtn = document.getElementById('playlistPipBtn');
  const bmBtn = document.getElementById('playlistAddBookmarkBtn');
  const activeVideo = document.querySelector('#playlistPlayerContainer video');
  const hasNativeVideo = Boolean(activeVideo);

  if (sel) {
    sel.classList.toggle('hidden', !hasNativeVideo);
    sel.value = String(state.playbackRate || 1);
  }
  if (pipBtn) {
    const canPip = hasNativeVideo && Boolean(document.pictureInPictureEnabled);
    pipBtn.classList.toggle('hidden', !canPip);
  }
  if (bmBtn) {
    bmBtn.classList.toggle('hidden', !hasNativeVideo);
  }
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

export async function togglePictureInPicture() {
  const video = document.querySelector('#playlistPlayerContainer video');
  if (!video || !document.pictureInPictureEnabled) return false;
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else {
      await video.requestPictureInPicture();
    }
    return true;
  } catch {
    return false;
  }
}

export function setPlaylistSidebarTab(tab = 'episodes') {
  state.playlistSidebarTab = tab === 'bookmarks' ? 'bookmarks' : 'episodes';
  const epTabBtn = document.getElementById('epTabListBtn');
  const bmTabBtn = document.getElementById('epTabBookmarksBtn');
  const epList = document.getElementById('playlistEpisodesList');
  const filterWrap = document.getElementById('episodeFilterWrap');
  const bmPane = document.getElementById('playlistBookmarksPane');

  const isBm = state.playlistSidebarTab === 'bookmarks';
  epTabBtn?.classList.toggle('is-active', !isBm);
  bmTabBtn?.classList.toggle('is-active', isBm);
  epList?.classList.toggle('hidden', isBm);
  if (filterWrap && isBm) filterWrap.classList.add('hidden');
  bmPane?.classList.toggle('hidden', !isBm);

  if (!isBm) {
    const { playlist, ep } = getActivePlaylistAndEpisode();
    if (playlist) {
      const sorted = getSortedEpisodes(playlist);
      if (filterWrap) filterWrap.classList.toggle('hidden', sorted.length < 5);
      renderEpisodeSidebarList(sorted, ep);
    }
  } else {
    renderBookmarksList();
  }
}

export function renderBookmarksList() {
  const listEl = document.getElementById('playlistBookmarksList');
  const countEl = document.getElementById('epBookmarksCount');
  const { ep } = getActivePlaylistAndEpisode();
  const bookmarks = Array.isArray(ep?.bookmarks) ? [...ep.bookmarks].sort((a, b) => a.timeSec - b.timeSec) : [];

  if (countEl) countEl.textContent = String(bookmarks.length);
  if (!listEl) return;

  if (!ep) {
    listEl.innerHTML = '<p class="episode-list-empty">Select an episode to add timestamped notes.</p>';
    return;
  }
  if (bookmarks.length === 0) {
    listEl.innerHTML = '<p class="episode-list-empty">No study bookmarks yet. Type a note above or press B while watching to save a timestamp.</p>';
    return;
  }

  listEl.innerHTML = bookmarks
    .map(
      (bm) => `
      <div class="bookmark-row" data-seek-bookmark="${bm.timeSec}" role="button" tabindex="0">
        <span class="bookmark-time">${formatDurationSeconds(bm.timeSec)}</span>
        <span class="bookmark-note" title="${escapeAttr(bm.note)}">${escapeHtml(bm.note)}</span>
        <button type="button" data-delete-bookmark="${escapeAttr(bm.id)}" class="icon-btn-sm icon-btn-sm--danger" aria-label="Delete bookmark">
          ${icon('trash-2', 'icon icon--xs')}
        </button>
      </div>
    `
    )
    .join('');
}

export async function addBookmarkAtCurrentTime(noteText = '') {
  const { playlist, ep } = getActivePlaylistAndEpisode();
  if (!playlist || !ep) return false;
  const video = document.querySelector('#playlistPlayerContainer video');
  const timeSec = video ? Math.floor(video.currentTime || 0) : (ep.watchedSec || 0);
  const note = String(noteText || '').trim() || `Key moment (${formatDurationSeconds(timeSec)})`;

  if (!Array.isArray(ep.bookmarks)) ep.bookmarks = [];
  ep.bookmarks.push({ id: generateSecureId('bm'), timeSec, note });
  ep.bookmarks.sort((a, b) => a.timeSec - b.timeSec);
  playlist.updatedAt = Date.now();
  markItemsDirty(playlist.id);

  renderBookmarksList();
  await pushToCloud();
  return true;
}

export async function deleteBookmarkById(bmId) {
  const { playlist, ep } = getActivePlaylistAndEpisode();
  if (!playlist || !ep || !Array.isArray(ep.bookmarks)) return false;
  ep.bookmarks = ep.bookmarks.filter((b) => b.id !== bmId);
  playlist.updatedAt = Date.now();
  markItemsDirty(playlist.id);
  renderBookmarksList();
  await pushToCloud();
  return true;
}

export async function toggleActiveEpisodeWatched() {
  const { playlist, ep } = getActivePlaylistAndEpisode();
  if (!playlist || !ep) return false;
  ep.completed = !ep.completed;
  playlist.updatedAt = Date.now();
  markItemsDirty(playlist.id);
  updateMarkDoneButtonDom(ep);
  const sorted = getSortedEpisodes(playlist);
  renderEpisodeSidebarList(sorted, ep);
  const countEl = document.getElementById('playlistViewerCount');
  const prog = computePlaylistProgress(playlist);
  if (countEl) {
    countEl.textContent = `${prog.totalCount} ${prog.totalCount === 1 ? 'Episode' : 'Episodes'} · ${prog.watchedCount} watched (${prog.percent}%)`;
  }
  await pushToCloud();
  return ep.completed;
}

export function seekActiveVideoTo(seconds) {
  const video = document.querySelector('#playlistPlayerContainer video');
  if (!video || !Number.isFinite(Number(seconds))) return false;
  try {
    video.currentTime = Math.max(0, Number(seconds));
    return true;
  } catch {
    return false;
  }
}

export async function renderPlaylistViewer() {
  const seq = ++renderSeq;
  const playlist = state.items.find(
    (i) => i.id === state.viewingPlaylistId && i.type === ITEM_TYPES.PLAYLIST && !i.deletedAt
  );
  if (!playlist) return;

  const sorted = getSortedEpisodes(playlist);
  const prog = computePlaylistProgress(playlist);
  const titleEl = document.getElementById('playlistViewerTitle');
  const countEl = document.getElementById('playlistViewerCount');
  if (titleEl) titleEl.textContent = playlist.name;
  if (countEl) {
    countEl.textContent =
      prog.watchedCount > 0
        ? `${prog.totalCount} ${prog.totalCount === 1 ? 'Episode' : 'Episodes'} · ${prog.watchedCount} watched (${prog.percent}%)`
        : `${prog.totalCount} ${prog.totalCount === 1 ? 'Episode' : 'Episodes'}`;
  }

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

  if (filterWrap) {
    filterWrap.classList.toggle('hidden', sorted.length < 5 || state.playlistSidebarTab === 'bookmarks');
  }
  renderEpisodeSidebarList(sorted, activeEp);
  renderBookmarksList();
  updateMarkDoneButtonDom(activeEp);

  revokeActiveVideoUrl();

  if (activeEp) {
    if (badgeEl) badgeEl.textContent = `Episode ${activeIdx + 1} / ${sorted.length}`;
    if (epTitleEl) epTitleEl.textContent = formatEpisodeDisplayTitle(activeEp.title);
    if (prevBtn) prevBtn.disabled = activeIdx <= 0;
    if (nextBtn) nextBtn.disabled = activeIdx >= sorted.length - 1;

    if (activeEp.storage === 'idb') {
      if (extBtn) extBtn.classList.add('hidden');
      playerContainer.innerHTML = '<div class="player-loading">Loading offline video...</div>';

      const blob = await readVideoBlob(activeEp.id);
      if (seq !== renderSeq || state.viewingPlaylistId !== playlist.id) return;

      playerContainer.innerHTML = '';
      if (blob) {
        const objUrl = URL.createObjectURL(blob);
        activeVideoObjectUrl = objUrl;
        playerContainer.appendChild(createVideoElement(objUrl, playlist, activeEp));
      } else {
        playerContainer.innerHTML = `
          <div class="player-empty">
            <div class="preview-orb preview-orb--accent">${icon('database', 'icon icon--md')}</div>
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
            <div class="preview-orb preview-orb--crimson">${icon('alert-triangle', 'icon icon--md')}</div>
            <h4>Invalid or unsafe video URL</h4>
            <p>Only standard <code>https://</code> or <code>http://</code> video URLs are permitted.</p>
          </div>
        `;
      } else if (embed.kind === 'video') {
        playerContainer.appendChild(createVideoElement(embed.src, playlist, activeEp));
        if (extBtn && isSafeHttpUrl(activeEp.url)) {
          extBtn.href = activeEp.url;
          extBtn.classList.remove('hidden');
        }
      } else {
        playerContainer.appendChild(createEmbedIframe(embed.src, formatEpisodeDisplayTitle(activeEp.title)));
        if (extBtn && isSafeHttpUrl(activeEp.url)) {
          extBtn.href = activeEp.url;
          extBtn.classList.remove('hidden');
        }
      }
    }
  } else {
    playerContainer.innerHTML = `
      <div class="player-empty">
        <div class="preview-orb preview-orb--amethyst">${icon('film', 'icon icon--lg')}</div>
        <h4>No episodes in this series yet</h4>
        <p>Upload video files directly from your device or link YouTube, Vimeo, Google Drive, or direct .mp4 URLs.</p>
        <div class="player-empty__actions">
          <button type="button" data-trigger-video-upload="1" class="btn btn--amethyst">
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

  updateVideoToolButtonsDom();
  saveNavPosition();
}

export function renderEpisodeSidebarList(sortedEpisodes, activeEp) {
  const listEl = document.getElementById('playlistEpisodesList');
  if (!listEl) return;

  if (!sortedEpisodes || sortedEpisodes.length === 0) {
    listEl.innerHTML = '<p class="episode-list-empty">Use "Upload Videos" or "Add URL" above to populate this series.</p>';
    return;
  }

  const query = (state.episodeSearchQuery || '').trim().toLowerCase();
  const filtered = query
    ? sortedEpisodes.filter((ep, i) =>
        String(ep.title || '').toLowerCase().includes(query) ||
        formatEpisodeDisplayTitle(ep.title).toLowerCase().includes(query) ||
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
      const isDone = Boolean(ep.completed || (ep.durationSec > 0 && ep.watchedSec >= ep.durationSec * 0.9));
      const pct = isDone
        ? 100
        : ep.durationSec > 0 && ep.watchedSec > 0
          ? Math.min(99, Math.round((ep.watchedSec / ep.durationSec) * 100))
          : 0;
      const safeId = escapeAttr(ep.id);
      const displayTitle = formatEpisodeDisplayTitle(ep.title);
      const storageTag = ep.storage === 'idb' ? 'Local' : ep.storage === 'gdrive' ? 'Drive' : '';
      const bmCount = Array.isArray(ep.bookmarks) ? ep.bookmarks.length : 0;

      return `
        <div
          data-select-episode="${safeId}"
          role="button"
          tabindex="0"
          class="episode-row ${isActive ? 'is-active' : ''} ${isDone ? 'is-done' : ''}"
        >
          <span class="episode-row__num">${isDone ? icon('check', 'icon icon--xs') : trueIndex + 1}</span>
          <div class="episode-row__info">
            <div class="episode-row__title" title="${escapeAttr(displayTitle)}">${escapeHtml(displayTitle)}</div>
            <div class="episode-row__meta">
              ${pct > 0 ? `<div class="episode-row__bar"><div class="episode-row__bar-fill" style="width:${pct}%"></div></div>` : ''}
              ${storageTag ? `<span class="episode-row__storage">${storageTag}</span>` : ''}
              ${bmCount > 0 ? `<span class="episode-row__storage">${bmCount} note${bmCount > 1 ? 's' : ''}</span>` : ''}
            </div>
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

  playlist.lastOpenedAt = Date.now();
  persistLocalSnapshot().catch(() => {});

  state.viewingPlaylistId = playlistId;
  state.activeEpisodeId = initialEpisodeId || null;
  state.episodeSearchQuery = '';
  state.playlistSidebarTab = 'episodes';
  state.openMenuFileId = null;

  const filterInput = document.getElementById('episodeSearchInput');
  if (filterInput) filterInput.value = '';

  const overlay = document.getElementById('playlistOverlay');
  if (!overlay) return;
  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden', 'false');

  setPlaylistSidebarTab('episodes');
  renderPlaylistViewer();
  if (!fromHistory) {
    pushHistoryState();
  }
}

export function closePlaylistViewerDom() {
  ++renderSeq;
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
