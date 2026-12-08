/**
 * Spotify-style Miniplayer Window module for YouTube Music.
 *
 * Replaces the in-page floating overlay with a separate Miniplayer window:
 * - Stay on Top = ON  -> Document Picture-in-Picture API (Always on Top above all windows).
 * - Stay on Top = OFF -> Standard Desktop Popup Window (`window.open(..., 'popup=yes')`)
 *                        without forcing always-on-top.
 *
 * Includes:
 * - Integrated Miniplayer toggle button in the YouTube Music player bar (`ytmusic-player-bar`).
 * - Stay on Top (`Pin`) toggle inside the Miniplayer & extension popup.
 * - Full-bleed Cover Art Mode with hover controls (Spotify Miniplayer style)
 *   + Live Synced Lyrics Mode + YouTube Music UI colors (#030303 & #ff0033).
 * - Volume slider wired to `#movie_player` (via player-bridge) & seek slider
 *   with a generous hit area that works smoothly even at the smallest window size.
 */
(function initMiniplayerModule(root) {
  'use strict';

  // === SVG ICONS ===
  const ICONS = {
    play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.5 5.25v13.5l11.25-6.75L7.5 5.25z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.5 5h4v14h-4V5zm7 0h4v14h-4V5z"/></svg>',
    prev: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 6h2v12H6V6zm3.5 6l8.5 6V6l-8.5 6z"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 6h2v12h-2V6zM6 18l8.5-6L6 6v12z"/></svg>',
    shuffle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>',
    repeat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
    repeatOne: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4" stroke-width="2.2"/></svg>',
    volHigh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    volLow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
    volMute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
    lyrics: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    pipIcon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="11" y="11" width="8" height="6" rx="1" fill="currentColor" stroke="none"/></svg>',
    musicNote: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>'
  };

  /**
   * Formats seconds into a `m:ss` or `h:mm:ss` string.
   */
  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const padSec = String(secs).padStart(2, '0');
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${padSec}`;
    }
    return `${mins}:${padSec}`;
  }

  /**
   * Parses a `m:ss` or `h:mm:ss` time string (e.g., "3:45", "1:02:05") into seconds.
   */
  function parseTimeString(str) {
    if (typeof str !== 'string') return NaN;
    const clean = str.trim();
    if (!clean) return NaN;
    const parts = clean.split(':').map((p) => Number(p.trim()));
    if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
      return NaN;
    }
    if (parts.length === 2) {
      return parts[0] * 60 + parts[1];
    }
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }

  /**
   * Parses YouTube Music `.time-info` text (e.g., "1:23 / 3:45") into `{ currentTime, duration }`.
   */
  function parseTimeInfoText(text) {
    if (typeof text !== 'string') return null;
    const match = text.match(/(\d+(?::\d{2}){1,2})\s*\/\s*(\d+(?::\d{2}){1,2})/);
    if (!match) return null;
    const currentTime = parseTimeString(match[1]);
    const duration = parseTimeString(match[2]);
    if (!Number.isFinite(currentTime) || !Number.isFinite(duration)) return null;
    return { currentTime, duration };
  }

  /**
   * Upgrades Google/YouTube Music thumbnail resolution (`=w60-h60` -> `=w544-h544`).
   */
  function upgradeArtworkUrl(url) {
    if (!url || typeof url !== 'string') return '';
    if (url.includes('googleusercontent.com') || url.includes('ggpht.com')) {
      return url.replace(/=w\d+-h\d+[^&\s]*/i, '=w544-h544-l90-rj');
    }
    return url;
  }

  /**
   * Picks the highest-resolution cover art URL from the MediaSession artwork array,
   * falling back to the player bar img element.
   */
  function pickBestArtwork(artworks, fallbackSrc = '') {
    if (Array.isArray(artworks) && artworks.length > 0) {
      let bestUrl = '';
      let bestArea = -1;
      for (const item of artworks) {
        if (!item?.src) continue;
        let area = 0;
        if (typeof item.sizes === 'string') {
          const m = item.sizes.match(/(\d+)\s*x\s*(\d+)/i);
          if (m) area = Number(m[1]) * Number(m[2]);
        }
        if (area >= bestArea) {
          bestArea = area;
          bestUrl = item.src;
        }
      }
      if (bestUrl) return upgradeArtworkUrl(bestUrl);
    }
    return upgradeArtworkUrl(fallbackSrc || '');
  }

  /**
   * Computes the target `scrollTop` to center the active line inside its container.
   */
  function computeCenteredScrollTop(containerHeight, itemOffsetTop, itemHeight, maxScrollTop) {
    const raw = itemOffsetTop - containerHeight / 2 + itemHeight / 2;
    const clampedMax = Math.max(0, maxScrollTop || 0);
    return Math.round(Math.min(clampedMax, Math.max(0, raw)));
  }

  /**
   * Detects whether a YouTube Music synced lyrics line element is currently active.
   */
  function isSyncedLineActive(el) {
    if (!el || el.nodeType !== 1) return false;
    if (
      el.hasAttribute('is-active') ||
      el.hasAttribute('active') ||
      el.getAttribute('aria-current') === 'true' ||
      el.getAttribute('data-active') === 'true'
    ) {
      return true;
    }
    const cls = typeof el.className === 'string' ? el.className : '';
    if (/(^|\s)(active|is-active|current|ytmusic-synced-lyrics-line-active)(\s|$)/i.test(cls)) {
      return true;
    }
    return false;
  }

  /**
   * Creates the Miniplayer controller (Document PiP / Standard Popup Window).
   */
  function createFloatingController(callbacks = {}) {
    const onSaveSettings = callbacks.onSaveSettings || (() => {});
    const onSeek = callbacks.onSeek || (() => {});
    const onExternalTick = callbacks.onExternalTick || (() => {});
    const onMediaControl = callbacks.onMediaControl || (() => {});
    const onOpenSettings = callbacks.onOpenSettings || (() => {});
    const getPlaybackState = callbacks.getPlaybackState || (() => null);

    const state = {
      stayOnTop: true,
      windowMode: 'none', // 'none' | 'pip' | 'popup'
      miniWindow: null,
      tickTimer: null,
      showLyrics: true,
      isSeeking: false,
      seekLockUntil: 0,
      isAdjustingVolume: false,
      volLockUntil: 0,
      refs: null,
      playerBarBtn: null,
      songKey: '',
      songTitle: '',
      songByline: '',
      artworkUrl: '',
      sourceLabel: '',
      mode: 'none', // 'none' | 'synced' | 'lrc-synced' | 'static'
      emptyReason: 'waiting', // 'waiting' | 'loading' | 'no-lyrics'
      results: [],
      sourceContainer: null,
      sourceLineElements: [],
      activeIndex: -1,
      syncObserver: null,
      userScrollUntil: 0,
      lastPlayback: {
        paused: true,
        currentTime: 0,
        duration: 0,
        volume: 1,
        muted: false,
        shuffle: false,
        repeat: 'off',
        artworkUrl: ''
      }
    };

    function supportsDocumentPiP() {
      return Boolean(
        typeof window !== 'undefined' &&
          window.documentPictureInPicture &&
          typeof window.documentPictureInPicture.requestWindow === 'function'
      );
    }

    function isWindowOpen() {
      return Boolean(state.miniWindow && !state.miniWindow.closed);
    }

    function isInteractiveSyncMode() {
      return state.mode === 'synced' || state.mode === 'lrc-synced';
    }

    function getEmptyMessage() {
      if (state.emptyReason === 'loading') {
        return 'Loading synced lyrics...';
      }
      if (state.emptyReason === 'no-lyrics') {
        return 'Lyrics are not available for this track.';
      }
      return 'Play a song on YouTube Music — lyrics will appear here automatically.';
    }

    function updatePlayerBarButtonState() {
      if (!state.playerBarBtn) return;
      const open = isWindowOpen();
      state.playerBarBtn.classList.toggle('is-open', open);
      state.playerBarBtn.title = open
        ? 'Close Miniplayer'
        : state.stayOnTop
          ? 'Open Miniplayer (Picture-in-Picture · Stay on Top)'
          : 'Open Miniplayer (Standard Window)';
    }

    /**
     * Mounts the integrated Miniplayer icon button in the YouTube Music player bar.
     */
    function ensurePlayerBarButton() {
      if (typeof document === 'undefined') return;
      if (state.playerBarBtn && state.playerBarBtn.isConnected) return;

      const rightControls =
        document.querySelector('ytmusic-player-bar .right-controls-buttons') ||
        document.querySelector('ytmusic-player-bar .right-controls');
      if (!rightControls) return;

      const existing = rightControls.querySelector('#ytml-playerbar-pip-btn');
      if (existing) {
        state.playerBarBtn = existing;
        updatePlayerBarButtonState();
        return;
      }

      const btn = document.createElement('button');
      btn.id = 'ytml-playerbar-pip-btn';
      btn.type = 'button';
      btn.className = 'ytml-playerbar-pip-btn';
      btn.setAttribute('aria-label', 'Toggle Miniplayer');
      btn.innerHTML = ICONS.pipIcon;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isWindowOpen()) {
          closeMiniplayer();
        } else {
          openMiniplayer({ stayOnTop: state.stayOnTop });
        }
      });
      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenSettings();
      });

      rightControls.insertBefore(btn, rightControls.firstChild);
      state.playerBarBtn = btn;
      updatePlayerBarButtonState();
    }

    function renderLyricsIntoBody(containerEl, doc) {
      if (!containerEl) return;
      containerEl.textContent = '';
      const renderedLineNodes = [];

      if (!state.results || state.results.length === 0) {
        const emptyEl = doc.createElement('div');
        emptyEl.className = 'ytml-float-empty';
        emptyEl.textContent = getEmptyMessage();
        containerEl.appendChild(emptyEl);
        if (state.refs) state.refs.lineNodes = renderedLineNodes;
        return;
      }

      const fragment = doc.createDocumentFragment();
      const interactive = isInteractiveSyncMode();

      state.results.forEach((item, idx) => {
        const text = (item?.original || '').trim();
        if (!text) {
          const spacer = doc.createElement('div');
          spacer.className = 'ytml-float-spacer';
          fragment.appendChild(spacer);
          return;
        }

        const lineEl = doc.createElement('div');
        lineEl.className = 'ytml-float-line';
        lineEl.setAttribute('data-ytml-float-idx', String(idx));

        if (interactive) {
          lineEl.classList.add('ytml-float-line-clickable');
          if (state.activeIndex >= 0) {
            if (idx === state.activeIndex) {
              lineEl.classList.add('ytml-float-line-active');
            } else if (idx < state.activeIndex) {
              lineEl.classList.add('ytml-float-line-past');
            }
          }

          lineEl.addEventListener('click', () => {
            if (state.mode === 'lrc-synced' && typeof item.time === 'number') {
              onSeek(item.time);
              return;
            }
            const sourceEl = state.sourceLineElements[idx];
            if (sourceEl && sourceEl.isConnected && typeof sourceEl.click === 'function') {
              sourceEl.click();
            }
          });
        }

        const origEl = doc.createElement('div');
        origEl.className = 'ytml-float-original';
        origEl.textContent = item.original;
        lineEl.appendChild(origEl);

        if (item.romanization) {
          const romEl = doc.createElement('div');
          romEl.className = 'ytml-float-romanization';
          romEl.textContent = item.romanization;
          lineEl.appendChild(romEl);
        }

        if (item.translation) {
          const transEl = doc.createElement('div');
          transEl.className = 'ytml-float-translation';
          transEl.textContent = item.translation;
          lineEl.appendChild(transEl);
        }

        renderedLineNodes.push({ idx, node: lineEl });
        fragment.appendChild(lineEl);
      });

      containerEl.appendChild(fragment);
      if (state.refs) state.refs.lineNodes = renderedLineNodes;
    }

    function updateArtworkElements(url) {
      const effectiveUrl = url || state.artworkUrl || state.lastPlayback.artworkUrl || '';
      if (!state.refs || !isWindowOpen()) return;

      const { coverImgs, ambientBg, coverFallbacks } = state.refs;
      if (effectiveUrl) {
        coverImgs.forEach((img) => {
          if (img.src !== effectiveUrl) img.src = effectiveUrl;
          img.style.display = 'block';
        });
        coverFallbacks.forEach((fb) => {
          fb.style.display = 'none';
        });
        if (ambientBg) {
          ambientBg.style.backgroundImage = `url("${effectiveUrl.replace(/"/g, '%22')}")`;
          ambientBg.style.opacity = '0.38';
        }
      } else {
        coverImgs.forEach((img) => {
          img.style.display = 'none';
        });
        coverFallbacks.forEach((fb) => {
          fb.style.display = 'flex';
        });
        if (ambientBg) {
          ambientBg.style.backgroundImage = 'none';
          ambientBg.style.opacity = '0';
        }
      }
    }

    function updateHeaderText() {
      const titleText = state.songTitle || 'YouTube Music';
      const bylineBase = state.songByline || '';
      const bylineText = state.sourceLabel
        ? (bylineBase ? `${bylineBase} · ${state.sourceLabel}` : `Source: ${state.sourceLabel}`)
        : bylineBase;
      const isLive = isInteractiveSyncMode() && state.results.length > 0;

      if (state.refs && isWindowOpen()) {
        state.miniWindow.document.title = state.songTitle
          ? `${state.songTitle} — YT Music`
          : 'YT Music Miniplayer';
        state.refs.titleEls.forEach((el) => {
          el.textContent = titleText;
        });
        state.refs.bylineEls.forEach((el) => {
          el.textContent = bylineText || 'Play a song on YouTube Music';
        });
        if (state.refs.syncBadge) {
          state.refs.syncBadge.style.display = isLive ? 'inline-flex' : 'none';
        }
        if (state.refs.pinBtn) {
          const isPinned = state.windowMode === 'pip';
          state.refs.pinBtn.classList.toggle('is-active', isPinned);
          state.refs.pinBtn.title = isPinned
            ? 'Stay on Top: ON (Click for standard window)'
            : 'Stay on Top: OFF (Click for Always-on-Top PiP)';
        }
      }

      updateArtworkElements(state.artworkUrl);
    }

    function updatePlaybackUI(pb) {
      if (!pb || typeof pb !== 'object') return;
      state.lastPlayback = { ...state.lastPlayback, ...pb };

      if (pb.artworkUrl && pb.artworkUrl !== state.artworkUrl) {
        state.artworkUrl = pb.artworkUrl;
        updateArtworkElements(pb.artworkUrl);
      }

      if (!state.refs || !isWindowOpen()) return;

      const refs = state.refs;
      const now = Date.now();
      const duration = Number.isFinite(pb.duration) && pb.duration > 0 ? pb.duration : 0;
      const currentTime =
        Number.isFinite(pb.currentTime) && pb.currentTime >= 0
          ? Math.min(pb.currentTime, duration || pb.currentTime)
          : 0;

      // 1. Play / Pause
      const isPaused = Boolean(pb.paused);
      if (refs.playBtn.dataset.paused !== String(isPaused)) {
        refs.playBtn.dataset.paused = String(isPaused);
        refs.playBtn.innerHTML = isPaused ? ICONS.play : ICONS.pause;
        refs.playBtn.title = isPaused ? 'Play' : 'Pause';
        refs.shell.classList.toggle('is-playing', !isPaused);
      }

      // 2. Progress / Seek Bar (respect lock right after user drag/click & avoid duplicate DOM writes)
      if (!state.isSeeking && now >= state.seekLockUntil) {
        const maxStr = String(duration || 100);
        const valStr = String(duration > 0 ? Math.round(currentTime * 4) / 4 : 0);
        const pct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
        const pctStr = `${pct.toFixed(2)}%`;
        const curText = formatTime(currentTime);
        const durText = formatTime(duration);

        if (refs.seekInput.max !== maxStr) refs.seekInput.max = maxStr;
        if (refs.seekInput.value !== valStr) {
          refs.seekInput.value = valStr;
          refs.seekInput.style.setProperty('--progress', pctStr);
        }
        if (refs.curTimeEl.textContent !== curText) refs.curTimeEl.textContent = curText;
        if (refs.durTimeEl.textContent !== durText) refs.durTimeEl.textContent = durText;
      }

      // 3. Audio Volume Slider & Mute Icon
      if (!state.isAdjustingVolume && now >= state.volLockUntil) {
        const vol = pb.muted ? 0 : Math.min(1, Math.max(0, Number(pb.volume ?? 1)));
        const volPct = Math.round(vol * 100);
        const volStr = String(volPct);
        if (refs.volInput.value !== volStr) {
          refs.volInput.value = volStr;
          refs.volInput.style.setProperty('--progress', `${volPct}%`);
          refs.volPctEl.textContent = `${volPct}%`;
        }

        const volState = volPct === 0 ? 'mute' : volPct < 50 ? 'low' : 'high';
        if (refs.muteBtn.dataset.volState !== volState) {
          refs.muteBtn.dataset.volState = volState;
          refs.muteBtn.innerHTML =
            volState === 'mute' ? ICONS.volMute : volState === 'low' ? ICONS.volLow : ICONS.volHigh;
          refs.muteBtn.title = volState === 'mute' ? 'Unmute' : 'Mute';
        }
      }

      // 4. Shuffle & Repeat
      const isShuffle = Boolean(pb.shuffle);
      if (refs.shuffleBtn.dataset.shuffle !== String(isShuffle)) {
        refs.shuffleBtn.dataset.shuffle = String(isShuffle);
        refs.shuffleBtn.classList.toggle('is-active', isShuffle);
      }

      const repeatMode = pb.repeat || 'off';
      if (refs.repeatBtn.dataset.repeat !== repeatMode) {
        refs.repeatBtn.dataset.repeat = repeatMode;
        refs.repeatBtn.classList.toggle('is-active', repeatMode !== 'off');
        refs.repeatBtn.innerHTML = repeatMode === 'one' ? ICONS.repeatOne : ICONS.repeat;
        refs.repeatBtn.title =
          repeatMode === 'one'
            ? 'Repeat one'
            : repeatMode === 'all'
              ? 'Repeat all'
              : 'Repeat: Off';
      }
    }

    function scrollActiveNodeToCenter(containerEl, activeNode) {
      if (!containerEl || !activeNode) return;
      try {
        const containerRect = containerEl.getBoundingClientRect();
        const itemRect = activeNode.getBoundingClientRect();
        const relativeTop = itemRect.top - containerRect.top + containerEl.scrollTop;
        const targetTop = computeCenteredScrollTop(
          containerEl.clientHeight,
          relativeTop,
          itemRect.height,
          containerEl.scrollHeight - containerEl.clientHeight
        );
        containerEl.scrollTo({ top: targetTop, behavior: 'smooth' });
      } catch (_err) {
        try {
          activeNode.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch (_err2) {
          // Ignore
        }
      }
    }

    function highlightActiveLineInContainer(containerEl, activeIdx) {
      if (!containerEl) return;

      const cachedNodes = state.refs?.lineNodes;
      let activeNode = null;

      if (Array.isArray(cachedNodes) && cachedNodes.length > 0) {
        for (const entry of cachedNodes) {
          const isActive = entry.idx === activeIdx;
          const isPast = activeIdx >= 0 && entry.idx < activeIdx;
          entry.node.classList.toggle('ytml-float-line-active', isActive);
          entry.node.classList.toggle('ytml-float-line-past', isPast);
          if (isActive) activeNode = entry.node;
        }
      } else {
        const allLines = containerEl.querySelectorAll('.ytml-float-line');
        allLines.forEach((node) => {
          const idx = Number(node.getAttribute('data-ytml-float-idx'));
          const isActive = idx === activeIdx;
          const isPast = activeIdx >= 0 && idx < activeIdx;
          node.classList.toggle('ytml-float-line-active', isActive);
          node.classList.toggle('ytml-float-line-past', isPast);
          if (isActive) activeNode = node;
        });
      }

      if (Date.now() > state.userScrollUntil) {
        if (activeNode) {
          scrollActiveNodeToCenter(containerEl, activeNode);
        } else if (activeIdx < 0 && typeof containerEl.scrollTo === 'function') {
          containerEl.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
    }

    function setActiveIndex(activeIdx) {
      if (activeIdx === state.activeIndex) return;
      state.activeIndex = activeIdx;

      if (state.refs?.lyricsBody && isWindowOpen()) {
        highlightActiveLineInContainer(state.refs.lyricsBody, activeIdx);
      }
    }

    function syncActiveLineFromSource() {
      if (state.mode !== 'synced' || state.sourceLineElements.length === 0) return;

      let foundIdx = -1;
      for (let i = 0; i < state.sourceLineElements.length; i++) {
        if (isSyncedLineActive(state.sourceLineElements[i])) {
          foundIdx = i;
          break;
        }
      }

      setActiveIndex(foundIdx);
    }

    function stopSyncObserver() {
      if (state.syncObserver) {
        state.syncObserver.disconnect();
        state.syncObserver = null;
      }
    }

    function startSyncObserver() {
      stopSyncObserver();
      if (state.mode !== 'synced' || !state.sourceContainer || !state.sourceContainer.isConnected) {
        return;
      }

      state.syncObserver = new MutationObserver(() => {
        syncActiveLineFromSource();
      });

      state.syncObserver.observe(state.sourceContainer, {
        attributes: true,
        subtree: true,
        attributeFilter: ['class', 'is-active', 'active', 'aria-current', 'data-active']
      });

      syncActiveLineFromSource();
    }

    function stopWindowTicker() {
      if (state.tickTimer && state.miniWindow && !state.miniWindow.closed) {
        try {
          state.miniWindow.clearInterval(state.tickTimer);
        } catch (_err) {
          // Ignore
        }
      }
      state.tickTimer = null;
    }

    /**
     * Spotify-style Miniplayer stylesheet with YouTube Music theming:
     * - Full-bleed Cover Art Mode with hover controls.
     * - Title & artist remain visible beside cover art at the smallest size.
     * - Seek slider has a generous hit area (16px) above the OS resize border
     *   so it stays 100% clickable/draggable even at the smallest window size.
     */
    function buildPiPStylesheet() {
      return `
        :root {
          --ytm-bg: #030303;
          --ytm-surface: rgba(20, 20, 24, 0.8);
          --ytm-surface-hover: rgba(255, 255, 255, 0.12);
          --ytm-accent: #ff0033;
          --ytm-accent-bright: #ff2a4b;
          --ytm-text: #ffffff;
          --ytm-text-muted: rgba(255, 255, 255, 0.7);
          --ytm-border: rgba(255, 255, 255, 0.1);
        }
        * { box-sizing: border-box; }
        html, body {
          margin: 0; padding: 0; width: 100%; height: 100%;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
          background: var(--ytm-bg);
          color: var(--ytm-text);
          overflow: hidden;
          user-select: none;
        }

        .ytml-pip-shell {
          position: relative;
          width: 100%; height: 100vh;
          container-type: size;
          container-name: pip;
          background: var(--ytm-bg);
          overflow: hidden;
        }

        .ytml-pip-ambient {
          position: absolute; inset: -32px;
          background-size: cover; background-position: center;
          filter: blur(44px) saturate(1.4);
          opacity: 0;
          transition: opacity 0.45s ease, background-image 0.45s ease;
          pointer-events: none;
          z-index: 0;
        }
        .ytml-pip-ambient-scrim {
          position: absolute; inset: 0;
          background: linear-gradient(
            180deg,
            rgba(3, 3, 3, 0.5) 0%,
            rgba(3, 3, 3, 0.76) 55%,
            rgba(3, 3, 3, 0.94) 100%
          );
          pointer-events: none;
          z-index: 1;
        }

        .ytml-pip-layout {
          position: relative; z-index: 2;
          width: 100%; height: 100%;
          min-height: 0;
          display: grid;
          grid-template-columns: 1fr;
          grid-template-rows: auto 1fr auto;
          grid-template-areas:
            "top"
            "lyrics"
            "dock";
        }

        .ytml-pip-top-strip { grid-area: top; }
        .ytml-pip-hero { grid-area: hero; }
        .ytml-pip-lyrics-pane { grid-area: lyrics; }
        .ytml-pip-dock { grid-area: dock; }

        .ytml-pip-top-strip {
          display: flex; align-items: center; gap: 11px;
          padding: 11px 14px 10px;
          border-bottom: 1px solid var(--ytm-border);
          background: rgba(10, 10, 14, 0.5);
          backdrop-filter: blur(12px);
          min-width: 0;
        }

        .ytml-pip-thumb-box {
          position: relative;
          width: 44px; height: 44px;
          aspect-ratio: 1 / 1;
          border-radius: 7px;
          overflow: hidden;
          flex-shrink: 0;
          background: #1c1c22;
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.55);
        }
        .ytml-pip-thumb-box img,
        .ytml-pip-hero-art img {
          width: 100%; height: 100%;
          object-fit: cover;
          display: none;
        }
        .ytml-pip-art-fallback {
          width: 100%; height: 100%;
          display: flex; align-items: center; justify-content: center;
          background: linear-gradient(135deg, #282830 0%, #141418 100%);
          color: rgba(255, 255, 255, 0.4);
        }
        .ytml-pip-art-fallback svg { width: 42%; height: 42%; }

        .ytml-pip-track-meta { min-width: 0; flex: 1; }
        .ytml-pip-title-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
        .ytml-pip-title {
          font-size: 13.5px; font-weight: 700; color: var(--ytm-text);
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
          letter-spacing: -0.01em;
        }
        .ytml-pip-badge {
          display: none; align-items: center;
          font-size: 9px; font-weight: 700; letter-spacing: 0.05em;
          padding: 2px 6px; border-radius: 4px;
          background: var(--ytm-accent); color: #ffffff;
          flex-shrink: 0;
        }
        .ytml-pip-byline {
          font-size: 11.5px; color: var(--ytm-text-muted);
          margin-top: 2px;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }

        /* Hero Album Art Area */
        .ytml-pip-hero {
          display: none;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          min-height: 0;
          padding: 16px 18px 8px;
          gap: 12px;
          position: relative;
        }
        .ytml-pip-hero-art {
          position: relative;
          width: min(76cqi, 44cqh, 230px);
          aspect-ratio: 1 / 1;
          border-radius: 12px;
          overflow: hidden;
          background: #1c1c22;
          box-shadow: 0 14px 36px rgba(0, 0, 0, 0.65);
          transition: transform 0.35s cubic-bezier(0.2, 0.8, 0.2, 1), border-radius 0.25s ease;
        }
        .ytml-pip-shell.is-playing .ytml-pip-hero-art {
          transform: scale(1.02);
        }
        .ytml-pip-hero-info {
          width: 100%;
          text-align: center;
          padding: 0 4px;
          min-width: 0;
        }
        .ytml-pip-hero-info .ytml-pip-title { font-size: clamp(14px, 3.8cqi, 16.5px); }
        .ytml-pip-hero-info .ytml-pip-byline { font-size: clamp(11px, 2.8cqi, 12.5px); }

        /* Lyrics Pane */
        .ytml-pip-lyrics-pane {
          min-height: 0;
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }
        .ytml-pip-body {
          flex: 1;
          overflow-y: auto;
          padding: 14px 16px 26px;
          display: flex;
          flex-direction: column;
          gap: 9px;
          scrollbar-width: thin;
          scrollbar-color: rgba(255, 255, 255, 0.22) transparent;
          user-select: text;
        }
        .ytml-pip-body::-webkit-scrollbar { width: 5px; }
        .ytml-pip-body::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.22);
          border-radius: 999px;
        }

        .ytml-float-line {
          padding: 7px 10px;
          border-radius: 9px;
          transition: background 0.2s ease, opacity 0.2s ease, transform 0.2s ease;
        }
        .ytml-float-line-clickable { cursor: pointer; opacity: 0.46; }
        .ytml-float-line-past { opacity: 0.32; }
        .ytml-float-line-clickable:hover {
          background: rgba(255, 255, 255, 0.08);
          opacity: 0.92;
        }
        .ytml-float-line-active {
          opacity: 1 !important;
          background: rgba(255, 0, 51, 0.16);
          border-left: 3px solid var(--ytm-accent-bright);
          transform: scale(1.015);
          transform-origin: left center;
        }
        .ytml-float-original {
          font-size: clamp(13.5px, 3.5cqi, 17px);
          font-weight: 600; line-height: 1.4; color: #ffffff;
        }
        .ytml-float-romanization {
          font-size: clamp(11px, 2.7cqi, 13px);
          font-style: italic; color: rgba(255, 255, 255, 0.74); margin-top: 2px;
        }
        .ytml-float-translation {
          font-size: clamp(11.5px, 2.9cqi, 13.5px);
          color: rgba(186, 214, 255, 0.92); margin-top: 2px;
        }
        .ytml-float-spacer { height: 8px; }
        .ytml-float-empty {
          margin: auto; text-align: center; font-size: 12.5px;
          color: var(--ytm-text-muted); line-height: 1.5; padding: 14px;
        }

        /* Bottom Playback & Audio Dock */
        .ytml-pip-dock {
          padding: 8px 14px 12px;
          background: rgba(10, 10, 12, 0.8);
          backdrop-filter: blur(18px);
          border-top: 1px solid var(--ytm-border);
          display: flex;
          flex-direction: column;
          gap: 6px;
          min-width: 0;
          transition: padding 0.2s ease, gap 0.2s ease, background 0.2s ease, border-color 0.2s ease;
        }
        .ytml-pip-dock-controls-wrap {
          display: flex;
          flex-direction: column;
          gap: 6px;
          min-width: 0;
          max-height: 120px;
          transition: opacity 0.2s ease, max-height 0.2s ease;
        }

        /* Seek / Progress Row */
        .ytml-pip-progress-row {
          display: flex; align-items: center; gap: 8px;
          min-width: 0;
        }
        .ytml-pip-time {
          font-size: 10.5px;
          font-variant-numeric: tabular-nums;
          color: var(--ytm-text-muted);
          min-width: 32px;
        }
        .ytml-pip-time.end { text-align: right; }

        /* Range slider with 16px hit area (4px visual track) for easy clicking & dragging at all sizes */
        .ytml-pip-slider {
          -webkit-appearance: none;
          appearance: none;
          flex: 1;
          min-width: 40px;
          height: 16px;
          margin: 0;
          padding: 6px 0;
          background: linear-gradient(
            to right,
            var(--ytm-accent) 0%,
            var(--ytm-accent) var(--progress, 0%),
            rgba(255, 255, 255, 0.24) var(--progress, 0%),
            rgba(255, 255, 255, 0.24) 100%
          );
          background-clip: content-box;
          border-radius: 999px;
          outline: none;
          cursor: pointer;
        }
        .ytml-pip-slider::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 12px; height: 12px;
          border-radius: 50%;
          background: #ffffff;
          box-shadow: 0 1px 4px rgba(0, 0, 0, 0.65);
          opacity: 0;
          transition: opacity 0.15s ease, transform 0.12s ease;
        }
        .ytml-pip-slider:hover::-webkit-slider-thumb,
        .ytml-pip-slider:active::-webkit-slider-thumb {
          opacity: 1;
          transform: scale(1.1);
        }

        /* Transport Controls Row */
        .ytml-pip-transport {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: clamp(6px, 3cqi, 16px);
        }
        .ytml-pip-ctrl {
          position: relative;
          width: 32px; height: 32px;
          border: none; border-radius: 50%;
          background: transparent;
          color: rgba(255, 255, 255, 0.8);
          display: inline-flex; align-items: center; justify-content: center;
          cursor: pointer;
          flex-shrink: 0;
          transition: color 0.15s ease, background 0.15s ease, transform 0.12s ease;
        }
        .ytml-pip-ctrl svg { width: 17px; height: 17px; }
        .ytml-pip-ctrl:hover {
          color: #ffffff;
          background: var(--ytm-surface-hover);
        }
        .ytml-pip-ctrl:active { transform: scale(0.92); }
        .ytml-pip-ctrl.is-active { color: var(--ytm-accent-bright); }
        .ytml-pip-ctrl.is-active::after {
          content: "";
          position: absolute;
          bottom: 2px;
          width: 4px; height: 4px;
          border-radius: 50%;
          background: var(--ytm-accent-bright);
        }

        .ytml-pip-play {
          width: 38px; height: 38px;
          border: none; border-radius: 50%;
          background: #ffffff;
          color: #030303;
          display: inline-flex; align-items: center; justify-content: center;
          cursor: pointer;
          flex-shrink: 0;
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
          transition: transform 0.12s ease, background 0.15s ease;
        }
        .ytml-pip-play svg { width: 20px; height: 20px; }
        .ytml-pip-play:hover { transform: scale(1.06); background: #f2f2f2; }
        .ytml-pip-play:active { transform: scale(0.95); }

        /* Audio Volume Slider & Right Utility Controls */
        .ytml-pip-audio-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          min-width: 0;
        }
        .ytml-pip-vol-group {
          display: flex;
          align-items: center;
          gap: 6px;
          flex: 1;
          max-width: 200px;
          min-width: 0;
        }
        .ytml-pip-vol-pct {
          font-size: 10px;
          font-variant-numeric: tabular-nums;
          color: var(--ytm-text-muted);
          min-width: 28px;
          text-align: right;
        }
        .ytml-pip-actions-right {
          display: flex;
          align-items: center;
          gap: 5px;
          flex-shrink: 0;
        }
        .ytml-pip-view-btn,
        .ytml-pip-pin-btn,
        .ytml-pip-menu-btn {
          height: 28px;
          padding: 0 9px;
          border-radius: 999px;
          border: 1px solid rgba(255, 255, 255, 0.14);
          background: rgba(255, 255, 255, 0.08);
          color: rgba(255, 255, 255, 0.85);
          font-size: 11px;
          font-weight: 500;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          cursor: pointer;
          flex-shrink: 0;
          transition: background 0.15s, border-color 0.15s, color 0.15s;
        }
        .ytml-pip-menu-btn { width: 28px; padding: 0; }
        .ytml-pip-view-btn svg,
        .ytml-pip-pin-btn svg,
        .ytml-pip-menu-btn svg { width: 13px; height: 13px; }
        .ytml-pip-view-btn:hover,
        .ytml-pip-pin-btn:hover,
        .ytml-pip-menu-btn:hover {
          background: rgba(255, 255, 255, 0.16);
          color: #ffffff;
        }
        .ytml-pip-view-btn.is-active,
        .ytml-pip-pin-btn.is-active {
          background: rgba(255, 0, 51, 0.22);
          border-color: var(--ytm-accent-bright);
          color: #ffffff;
        }
        .ytml-pip-toast {
          position: fixed;
          left: 12px;
          right: 12px;
          top: 10px;
          z-index: 40;
          padding: 7px 10px;
          border-radius: 8px;
          background: rgba(24, 24, 28, 0.94);
          border: 1px solid rgba(255, 0, 51, 0.55);
          color: #ffffff;
          font-size: 11px;
          line-height: 1.35;
          text-align: center;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
          opacity: 0;
          transform: translateY(-6px);
          pointer-events: none;
          transition: opacity 0.18s ease, transform 0.18s ease;
        }
        .ytml-pip-toast.is-visible {
          opacity: 1;
          transform: translateY(0);
        }

        /* ==============================================================
           SPOTIFY-STYLE FULL-BLEED COVER ART MODE (.mode-cover)
           Cover fills the entire window; overlay controls appear on hover/paused
           ============================================================== */
        .ytml-pip-shell.mode-cover .ytml-pip-top-strip,
        .ytml-pip-shell.mode-cover .ytml-pip-lyrics-pane {
          display: none;
        }
        .ytml-pip-shell.mode-cover .ytml-pip-layout {
          display: block;
          position: relative;
        }
        .ytml-pip-shell.mode-cover .ytml-pip-hero {
          display: flex;
          position: absolute;
          inset: 0;
          padding: 0;
          gap: 0;
          justify-content: flex-end;
        }
        .ytml-pip-shell.mode-cover .ytml-pip-hero-art {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          aspect-ratio: auto;
          border-radius: 0;
          box-shadow: none;
          transform: none !important;
        }
        .ytml-pip-shell.mode-cover .ytml-pip-hero-art::after {
          content: "";
          position: absolute;
          inset: 0;
          background: linear-gradient(
            180deg,
            rgba(3, 3, 3, 0.08) 0%,
            rgba(3, 3, 3, 0.25) 45%,
            rgba(3, 3, 3, 0.92) 100%
          );
          transition: background 0.22s ease;
          pointer-events: none;
        }
        .ytml-pip-shell.mode-cover:hover .ytml-pip-hero-art::after,
        .ytml-pip-shell.mode-cover:not(.is-playing) .ytml-pip-hero-art::after,
        .ytml-pip-shell.mode-cover.is-interacting .ytml-pip-hero-art::after {
          background: linear-gradient(
            180deg,
            rgba(3, 3, 3, 0.25) 0%,
            rgba(3, 3, 3, 0.52) 45%,
            rgba(3, 3, 3, 0.95) 100%
          );
        }
        .ytml-pip-shell.mode-cover .ytml-pip-hero-info {
          position: relative;
          z-index: 2;
          text-align: left;
          padding: 10px 14px 22px;
          transition: padding-bottom 0.22s ease;
        }
        .ytml-pip-shell.mode-cover:hover .ytml-pip-hero-info,
        .ytml-pip-shell.mode-cover:not(.is-playing) .ytml-pip-hero-info,
        .ytml-pip-shell.mode-cover.is-interacting .ytml-pip-hero-info {
          padding-bottom: 136px;
        }
        .ytml-pip-shell.mode-cover .ytml-pip-dock {
          position: absolute;
          left: 0; right: 0; bottom: 0;
          z-index: 3;
          background: transparent;
          backdrop-filter: none;
          border-top: none;
          padding: 8px 14px 12px;
        }
        /* Auto-collapse bottom dock while playing and cursor is outside the window
           (applies to both Lyrics mode and Cover Art mode) */
        .ytml-pip-shell.is-playing:not(:hover):not(.is-interacting) .ytml-pip-dock-controls-wrap,
        .ytml-pip-shell.is-playing:not(:hover):not(.is-interacting) .ytml-pip-transport,
        .ytml-pip-shell.is-playing:not(:hover):not(.is-interacting) .ytml-pip-audio-row,
        .ytml-pip-shell.is-playing:not(:hover):not(.is-interacting) .ytml-pip-time {
          opacity: 0;
          max-height: 0;
          margin: 0;
          padding: 0;
          overflow: hidden;
          pointer-events: none;
        }
        .ytml-pip-shell.is-playing:not(:hover):not(.is-interacting) .ytml-pip-dock {
          padding: 0 0 6px;
          gap: 0;
          border-top-color: transparent;
          background: rgba(10, 10, 12, 0.35);
        }
        .ytml-pip-shell.mode-cover.is-playing:not(:hover):not(.is-interacting) .ytml-pip-dock {
          background: transparent;
        }
        .ytml-pip-shell .ytml-pip-transport,
        .ytml-pip-shell .ytml-pip-audio-row {
          transition: opacity 0.2s ease, max-height 0.2s ease;
          max-height: 56px;
        }

        /* ==============================================================
           CONTAINER QUERIES: RESPONSIVE LAYOUT BY WINDOW SIZE
           ============================================================== */

        /* 1. Wide Landscape 2-Column Split (width >= 560px & height >= 246px, Lyrics mode) */
        @container pip (min-width: 560px) and (min-height: 246px) {
          .ytml-pip-shell:not(.mode-cover) .ytml-pip-layout {
            grid-template-columns: minmax(240px, 42%) 1fr;
            grid-template-rows: 1fr auto;
            grid-template-areas:
              "hero lyrics"
              "dock lyrics";
          }
          .ytml-pip-shell:not(.mode-cover) .ytml-pip-top-strip {
            display: none;
          }
          .ytml-pip-shell:not(.mode-cover) .ytml-pip-hero {
            display: flex;
            border-right: 1px solid var(--ytm-border);
          }
          .ytml-pip-shell:not(.mode-cover) .ytml-pip-dock {
            border-right: 1px solid var(--ytm-border);
          }
          .ytml-pip-shell:not(.mode-cover) .ytml-float-original {
            font-size: clamp(15px, 2.3cqi, 20px);
          }
          .ytml-pip-shell:not(.mode-cover) .ytml-float-romanization {
            font-size: clamp(12px, 1.7cqi, 14px);
          }
          .ytml-pip-shell:not(.mode-cover) .ytml-float-translation {
            font-size: clamp(12.5px, 1.8cqi, 15px);
          }
        }

        /* 2. Compact Rectangle Mode (height 136px..245px) */
        @container pip (min-height: 136px) and (max-height: 245px) {
          .ytml-pip-shell .ytml-pip-layout,
          .ytml-pip-shell.mode-cover .ytml-pip-layout {
            display: grid !important;
            grid-template-columns: 1fr !important;
            grid-template-rows: auto 1fr !important;
            grid-template-areas:
              "top"
              "dock" !important;
          }
          .ytml-pip-shell .ytml-pip-lyrics-pane,
          .ytml-pip-shell .ytml-pip-hero,
          .ytml-pip-shell.mode-cover .ytml-pip-hero {
            display: none !important;
          }
          .ytml-pip-shell .ytml-pip-top-strip,
          .ytml-pip-shell.mode-cover .ytml-pip-top-strip {
            display: flex !important;
            padding: 9px 12px 8px;
          }
          .ytml-pip-thumb-box { width: 44px; height: 44px; }
          .ytml-pip-shell .ytml-pip-dock,
          .ytml-pip-shell.mode-cover .ytml-pip-dock {
            position: static !important;
            justify-content: center;
            padding: 6px 12px 10px !important;
            gap: 5px !important;
            background: rgba(10, 10, 12, 0.8) !important;
            border-top: 1px solid var(--ytm-border) !important;
            border-right: none !important;
          }
          .ytml-pip-shell .ytml-pip-dock-controls-wrap,
          .ytml-pip-shell .ytml-pip-transport,
          .ytml-pip-shell .ytml-pip-audio-row,
          .ytml-pip-shell .ytml-pip-time {
            opacity: 1 !important;
            max-height: none !important;
            pointer-events: auto !important;
            overflow: visible !important;
          }
          .ytml-pip-play { width: 34px; height: 34px; }
        }

        /* 3. Micro / Slim Bar Mode (height <= 135px):
           Seek slider sits on a separate bottom row WITH safe padding-bottom (8px)
           above the Windows OS resize border so it stays smoothly clickable & draggable. */
        @container pip (max-height: 135px) {
          .ytml-pip-shell .ytml-pip-layout,
          .ytml-pip-shell.mode-cover .ytml-pip-layout {
            display: grid !important;
            grid-template-columns: minmax(0, 1fr) auto !important;
            grid-template-rows: 1fr auto !important;
            grid-template-areas:
              "top dock"
              "seek seek" !important;
            align-items: center;
          }
          .ytml-pip-shell .ytml-pip-lyrics-pane,
          .ytml-pip-shell .ytml-pip-hero,
          .ytml-pip-shell.mode-cover .ytml-pip-hero {
            display: none !important;
          }
          .ytml-pip-shell .ytml-pip-top-strip,
          .ytml-pip-shell.mode-cover .ytml-pip-top-strip {
            display: flex !important;
            border-bottom: none;
            background: transparent;
            backdrop-filter: none;
            padding: 6px 8px 2px 10px;
            gap: 9px;
          }
          .ytml-pip-thumb-box { width: 36px; height: 36px; }
          .ytml-pip-shell .ytml-pip-dock,
          .ytml-pip-shell.mode-cover .ytml-pip-dock {
            position: static !important;
            display: contents !important;
          }
          .ytml-pip-dock-controls-wrap {
            grid-area: dock;
            display: flex;
            flex-direction: row;
            align-items: center;
            gap: 6px;
            padding: 6px 10px 2px 4px;
          }
          .ytml-pip-progress-row {
            grid-area: seek;
            position: static !important;
            padding: 0 10px 8px;
            gap: 6px;
            z-index: 20;
          }
          .ytml-pip-progress-row .ytml-pip-time {
            font-size: 9.5px;
            min-width: 26px;
          }
          .ytml-pip-progress-row .ytml-pip-slider {
            height: 16px;
            padding: 6px 0;
          }
          .ytml-pip-shell .ytml-pip-dock-controls-wrap,
          .ytml-pip-shell .ytml-pip-transport,
          .ytml-pip-shell .ytml-pip-audio-row,
          .ytml-pip-shell .ytml-pip-time {
            opacity: 1 !important;
            max-height: none !important;
            pointer-events: auto !important;
            overflow: visible !important;
          }
          .ytml-pip-play { width: 30px; height: 30px; }
          .ytml-pip-play svg { width: 16px; height: 16px; }
          .ytml-pip-ctrl { width: 26px; height: 26px; }
          .ytml-pip-ctrl svg { width: 14px; height: 14px; }
          .ytml-pip-transport { gap: 3px; }
          .ytml-pip-vol-pct,
          .ytml-pip-pin-label,
          .ytml-pip-view-label { display: none; }
          .ytml-pip-pin-btn,
          .ytml-pip-view-btn,
          .ytml-pip-menu-btn {
            width: 26px;
            height: 26px;
            padding: 0;
            justify-content: center;
          }
          .ytml-pip-actions-right { gap: 4px; }
          .ytml-pip-vol-group { max-width: 105px; }
        }

        /* Micro Bar: hide volume slider when width < 480px,
           while keeping Stay on Top & Lyrics buttons visible */
        @container pip (max-height: 135px) and (max-width: 479px) {
          .ytml-pip-vol-group { display: none !important; }
          .ytml-pip-audio-row { gap: 4px; }
        }
        /* Micro Bar: hide Shuffle/Repeat when width < 410px */
        @container pip (max-height: 135px) and (max-width: 409px) {
          .ytml-pip-ctrl.secondary { display: none !important; }
        }

        /* Smallest & narrowest size (height <= 135px & width <= 320px):
           cover + title & artist + Play/Pause + Next Track + seek slider (without Stay on Top & Lyrics) */
        @container pip (max-height: 135px) and (max-width: 320px) {
          .ytml-pip-thumb-box { width: 32px; height: 32px; }
          .ytml-pip-title { font-size: 12px; }
          .ytml-pip-byline { font-size: 10px; }
          .ytml-pip-badge { display: none !important; }
          .ytml-pip-progress-row .ytml-pip-time { display: none !important; }
          .ytml-pip-audio-row { display: none !important; }
          .ytml-pip-transport .ytml-pip-ctrl:not(.next-btn) { display: none !important; }
          .ytml-pip-play { width: 30px; height: 30px; }
          .ytml-pip-play svg { width: 16px; height: 16px; }
          .ytml-pip-ctrl { width: 26px; height: 26px; }
          .ytml-pip-dock-controls-wrap { padding: 6px 8px 2px 2px; gap: 3px; }
          .ytml-pip-transport { gap: 3px; }
          .ytml-pip-top-strip { padding: 6px 6px 2px 8px; gap: 8px; }
        }

        /* 4. Narrow Width Adjustments (width <= 350px at any height) */
        @container pip (max-width: 350px) {
          .ytml-pip-vol-pct,
          .ytml-pip-pin-label,
          .ytml-pip-view-label { display: none; }
          .ytml-pip-pin-btn,
          .ytml-pip-view-btn { padding: 0 7px; }
        }
        @container pip (max-width: 305px) {
          .ytml-pip-ctrl.secondary { display: none; }
          .ytml-pip-transport { gap: 10px; }
        }
      `;
    }

    /**
     * Renders the entire Miniplayer UI into the target `Window` (Document PiP or Popup Window).
     */
    function mountMiniplayerUi(win, windowMode) {
      state.miniWindow = win;
      state.windowMode = windowMode;
      const doc = win.document;

      doc.head.textContent = '';
      doc.body.textContent = '';

      const style = doc.createElement('style');
      style.textContent = buildPiPStylesheet();
      doc.head.appendChild(style);
      doc.title = state.songTitle ? `${state.songTitle} — YT Music` : 'YT Music Miniplayer';

      const shell = doc.createElement('div');
      shell.className = `ytml-pip-shell${state.showLyrics ? '' : ' mode-cover'}`;

      const ambientBg = doc.createElement('div');
      ambientBg.className = 'ytml-pip-ambient';
      const ambientScrim = doc.createElement('div');
      ambientScrim.className = 'ytml-pip-ambient-scrim';

      const layout = doc.createElement('div');
      layout.className = 'ytml-pip-layout';

      const coverImgs = [];
      const coverFallbacks = [];
      const titleEls = [];
      const bylineEls = [];

      function createArtContainer(cls) {
        const box = doc.createElement('div');
        box.className = cls;
        const img = doc.createElement('img');
        img.alt = 'Album cover';
        img.addEventListener('error', () => {
          img.style.display = 'none';
          fb.style.display = 'flex';
        });
        const fb = doc.createElement('div');
        fb.className = 'ytml-pip-art-fallback';
        fb.innerHTML = ICONS.musicNote;
        box.appendChild(img);
        box.appendChild(fb);
        coverImgs.push(img);
        coverFallbacks.push(fb);
        return box;
      }

      // 1) Compact Top Strip
      const topStrip = doc.createElement('div');
      topStrip.className = 'ytml-pip-top-strip';
      topStrip.appendChild(createArtContainer('ytml-pip-thumb-box'));

      const topMeta = doc.createElement('div');
      topMeta.className = 'ytml-pip-track-meta';
      const topTitleRow = doc.createElement('div');
      topTitleRow.className = 'ytml-pip-title-row';
      const topTitle = doc.createElement('div');
      topTitle.className = 'ytml-pip-title';
      const syncBadge = doc.createElement('span');
      syncBadge.className = 'ytml-pip-badge';
      syncBadge.textContent = 'SYNC';
      topTitleRow.appendChild(topTitle);
      topTitleRow.appendChild(syncBadge);

      const topByline = doc.createElement('div');
      topByline.className = 'ytml-pip-byline';
      topMeta.appendChild(topTitleRow);
      topMeta.appendChild(topByline);
      topStrip.appendChild(topMeta);
      titleEls.push(topTitle);
      bylineEls.push(topByline);

      // 2) Hero Album Art
      const hero = doc.createElement('div');
      hero.className = 'ytml-pip-hero';
      hero.appendChild(createArtContainer('ytml-pip-hero-art'));

      const heroInfo = doc.createElement('div');
      heroInfo.className = 'ytml-pip-hero-info';
      const heroTitle = doc.createElement('div');
      heroTitle.className = 'ytml-pip-title';
      const heroByline = doc.createElement('div');
      heroByline.className = 'ytml-pip-byline';
      heroInfo.appendChild(heroTitle);
      heroInfo.appendChild(heroByline);
      hero.appendChild(heroInfo);
      titleEls.push(heroTitle);
      bylineEls.push(heroByline);

      // 3) Bottom Playback & Audio Control Dock
      const dock = doc.createElement('div');
      dock.className = 'ytml-pip-dock';

      // 3a. Progress / Seek Bar
      const progressRow = doc.createElement('div');
      progressRow.className = 'ytml-pip-progress-row';

      const curTimeEl = doc.createElement('span');
      curTimeEl.className = 'ytml-pip-time';
      curTimeEl.textContent = '0:00';

      const seekInput = doc.createElement('input');
      seekInput.type = 'range';
      seekInput.className = 'ytml-pip-slider';
      seekInput.min = '0';
      seekInput.max = '100';
      seekInput.step = '0.5';
      seekInput.value = '0';
      seekInput.setAttribute('aria-label', 'Track progress');

      const durTimeEl = doc.createElement('span');
      durTimeEl.className = 'ytml-pip-time end';
      durTimeEl.textContent = '0:00';

      const updateSeekVisual = (val) => {
        const max = Number(seekInput.max) || 100;
        const pct = max > 0 ? Math.min(100, Math.max(0, (val / max) * 100)) : 0;
        seekInput.style.setProperty('--progress', `${pct}%`);
        curTimeEl.textContent = formatTime(val);
      };

      seekInput.addEventListener('pointerdown', () => {
        state.isSeeking = true;
        shell.classList.add('is-interacting');
      });
      seekInput.addEventListener('input', () => {
        const val = Number(seekInput.value) || 0;
        updateSeekVisual(val);
      });
      const commitSeek = () => {
        const val = Number(seekInput.value);
        state.isSeeking = false;
        state.seekLockUntil = Date.now() + 500;
        if (!state.isAdjustingVolume) shell.classList.remove('is-interacting');
        if (Number.isFinite(val)) {
          updateSeekVisual(val);
          onSeek(val);
        }
      };
      seekInput.addEventListener('change', commitSeek);
      seekInput.addEventListener('pointerup', commitSeek);

      progressRow.appendChild(curTimeEl);
      progressRow.appendChild(seekInput);
      progressRow.appendChild(durTimeEl);

      // Wrapper for transport + audio so in Micro Bar (`display: contents` on dock)
      // progressRow occupies grid-area `seek` while transport+audio sit in `dock`.
      const controlsWrap = doc.createElement('div');
      controlsWrap.className = 'ytml-pip-dock-controls-wrap';

      // 3b. Transport Controls
      const transport = doc.createElement('div');
      transport.className = 'ytml-pip-transport';

      const makeCtrlBtn = (iconHtml, title, action, extraClass = '') => {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `ytml-pip-ctrl ${extraClass}`.trim();
        btn.title = title;
        btn.innerHTML = iconHtml;
        btn.addEventListener('click', () => onMediaControl(action));
        return btn;
      };

      const shuffleBtn = makeCtrlBtn(ICONS.shuffle, 'Shuffle', 'shuffle', 'secondary');
      const prevBtn = makeCtrlBtn(ICONS.prev, 'Previous track', 'prev', 'prev-btn');

      const playBtn = doc.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'ytml-pip-play';
      playBtn.title = 'Play / Pause';
      playBtn.innerHTML = ICONS.play;
      playBtn.addEventListener('click', () => onMediaControl('togglePlay'));

      const nextBtn = makeCtrlBtn(ICONS.next, 'Next track', 'next', 'next-btn');
      const repeatBtn = makeCtrlBtn(ICONS.repeat, 'Repeat', 'repeat', 'secondary');

      transport.appendChild(shuffleBtn);
      transport.appendChild(prevBtn);
      transport.appendChild(playBtn);
      transport.appendChild(nextBtn);
      transport.appendChild(repeatBtn);

      // 3c. Audio Volume Slider + Pin (Stay on Top) + Lyrics View Toggle
      const audioRow = doc.createElement('div');
      audioRow.className = 'ytml-pip-audio-row';

      const volGroup = doc.createElement('div');
      volGroup.className = 'ytml-pip-vol-group';

      const muteBtn = makeCtrlBtn(ICONS.volHigh, 'Mute / Unmute', 'toggleMute');

      const volInput = doc.createElement('input');
      volInput.type = 'range';
      volInput.className = 'ytml-pip-slider';
      volInput.min = '0';
      volInput.max = '100';
      volInput.step = '1';
      volInput.value = '100';
      volInput.setAttribute('aria-label', 'Audio volume');

      const volPctEl = doc.createElement('span');
      volPctEl.className = 'ytml-pip-vol-pct';
      volPctEl.textContent = '100%';

      const applyVolumeFromSlider = () => {
        const pct = Math.min(100, Math.max(0, Number(volInput.value) || 0));
        volInput.style.setProperty('--progress', `${pct}%`);
        volPctEl.textContent = `${pct}%`;
        const volState = pct === 0 ? 'mute' : pct < 50 ? 'low' : 'high';
        muteBtn.dataset.volState = volState;
        muteBtn.innerHTML =
          volState === 'mute' ? ICONS.volMute : volState === 'low' ? ICONS.volLow : ICONS.volHigh;
        state.volLockUntil = Date.now() + 450;
        onMediaControl('setVolume', pct / 100);
      };

      volInput.addEventListener('pointerdown', () => {
        state.isAdjustingVolume = true;
        shell.classList.add('is-interacting');
      });
      volInput.addEventListener('input', applyVolumeFromSlider);
      const finishVol = () => {
        applyVolumeFromSlider();
        state.isAdjustingVolume = false;
        if (!state.isSeeking) shell.classList.remove('is-interacting');
      };
      volInput.addEventListener('change', finishVol);
      volInput.addEventListener('pointerup', finishVol);

      volGroup.appendChild(muteBtn);
      volGroup.appendChild(volInput);
      volGroup.appendChild(volPctEl);

      const rightActions = doc.createElement('div');
      rightActions.className = 'ytml-pip-actions-right';

      // Stay on Top (Pin) toggle button inside the Miniplayer window
      const pinBtn = doc.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = `ytml-pip-pin-btn${windowMode === 'pip' ? ' is-active' : ''}`;
      pinBtn.innerHTML = `${ICONS.pin}<span class="ytml-pip-pin-label">On Top</span>`;
      pinBtn.addEventListener('click', async () => {
        const nextStayOnTop = state.windowMode !== 'pip';
        state.stayOnTop = nextStayOnTop;
        onSaveSettings({ pipStayOnTop: nextStayOnTop });
        const res = await openMiniplayer({ stayOnTop: nextStayOnTop });
        if (!res?.ok && res?.needsPageGesture) {
          showWindowToast('Click the Miniplayer icon on YouTube Music to re-enable Stay on Top.');
        }
      });

      const viewBtn = doc.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = `ytml-pip-view-btn${state.showLyrics ? ' is-active' : ''}`;
      viewBtn.title = 'Toggle lyrics / Cover Art view';
      viewBtn.innerHTML = `${ICONS.lyrics}<span class="ytml-pip-view-label">Lyrics</span>`;
      viewBtn.addEventListener('click', () => {
        state.showLyrics = !state.showLyrics;
        shell.classList.toggle('mode-cover', !state.showLyrics);
        viewBtn.classList.toggle('is-active', state.showLyrics);
        if (state.showLyrics && state.activeIndex >= 0) {
          highlightActiveLineInContainer(lyricsBody, state.activeIndex);
        }
      });

      const menuBtn = doc.createElement('button');
      menuBtn.type = 'button';
      menuBtn.className = 'ytml-pip-menu-btn';
      menuBtn.title = 'Extension Settings';
      menuBtn.setAttribute('aria-label', 'Extension Settings');
      menuBtn.innerHTML = ICONS.settings;
      menuBtn.addEventListener('click', () => {
        onOpenSettings();
      });

      rightActions.appendChild(pinBtn);
      rightActions.appendChild(viewBtn);
      rightActions.appendChild(menuBtn);

      audioRow.appendChild(volGroup);
      audioRow.appendChild(rightActions);

      controlsWrap.appendChild(transport);
      controlsWrap.appendChild(audioRow);

      dock.appendChild(progressRow);
      dock.appendChild(controlsWrap);

      // 4) Lyrics Pane
      const lyricsPane = doc.createElement('div');
      lyricsPane.className = 'ytml-pip-lyrics-pane';
      const lyricsBody = doc.createElement('div');
      lyricsBody.className = 'ytml-pip-body';
      lyricsBody.addEventListener('wheel', () => {
        state.userScrollUntil = Date.now() + 3000;
      });
      lyricsPane.appendChild(lyricsBody);

      layout.appendChild(topStrip);
      layout.appendChild(hero);
      layout.appendChild(lyricsPane);
      layout.appendChild(dock);

      const toastEl = doc.createElement('div');
      toastEl.className = 'ytml-pip-toast';
      toastEl.setAttribute('role', 'status');

      shell.appendChild(ambientBg);
      shell.appendChild(ambientScrim);
      shell.appendChild(layout);
      shell.appendChild(toastEl);
      doc.body.appendChild(shell);

      let toastTimer = null;
      function showWindowToast(msg) {
        if (!toastEl) return;
        toastEl.textContent = msg;
        toastEl.classList.add('is-visible');
        if (toastTimer) win.clearTimeout(toastTimer);
        toastTimer = win.setTimeout(() => {
          toastEl.classList.remove('is-visible');
        }, 3600);
      }

      state.refs = {
        shell,
        ambientBg,
        coverImgs,
        coverFallbacks,
        titleEls,
        bylineEls,
        syncBadge,
        lyricsBody,
        curTimeEl,
        durTimeEl,
        seekInput,
        shuffleBtn,
        prevBtn,
        playBtn,
        nextBtn,
        repeatBtn,
        muteBtn,
        volInput,
        volPctEl,
        pinBtn,
        viewBtn,
        toastEl
      };

      updateHeaderText();
      updatePlayerBarButtonState();
      renderLyricsIntoBody(lyricsBody, doc);

      const initialPb = getPlaybackState();
      if (initialPb) updatePlaybackUI(initialPb);
      if (state.activeIndex >= 0) {
        highlightActiveLineInContainer(lyricsBody, state.activeIndex);
      }

      // Foreground ticker inside the Miniplayer window (unthrottled by Chrome even when the YTM tab is in the background)
      stopWindowTicker();
      state.tickTimer = win.setInterval(() => {
        try {
          if (win.closed) {
            cleanupClosedWindow();
            return;
          }
          onExternalTick();
          const pb = getPlaybackState();
          if (pb) updatePlaybackUI(pb);
        } catch (_err) {
          // Ignore transient errors
        }
      }, 120);

      const handleClose = () => {
        if (state.miniWindow === win) {
          cleanupClosedWindow();
        }
      };
      win.addEventListener('pagehide', handleClose);
      win.addEventListener('beforeunload', handleClose);
    }

    function cleanupClosedWindow() {
      stopWindowTicker();
      state.miniWindow = null;
      state.windowMode = 'none';
      state.refs = null;
      stopSyncObserver();
      updatePlayerBarButtonState();
    }

    function closeMiniplayer() {
      stopWindowTicker();
      const win = state.miniWindow;
      state.miniWindow = null;
      state.windowMode = 'none';
      state.refs = null;
      stopSyncObserver();
      if (win && !win.closed) {
        try {
          win.close();
        } catch (_err) {
          // Ignore
        }
      }
      updatePlayerBarButtonState();
    }

    /**
     * Dismisses the one-click PiP launch prompt if currently displayed.
     */
    function dismissPiPGesturePrompt() {
      if (typeof document === 'undefined') return;
      const existing = document.getElementById('ytml-pip-launch-prompt');
      if (existing) existing.remove();
    }

    /**
     * Displays a 1-click quick launch button at the bottom-right of YouTube Music ONLY when
     * Chrome rejects opening Document PiP directly from an extension icon click (user activation).
     */
    function showPiPGesturePrompt() {
      if (typeof document === 'undefined' || !document.body) return;
      dismissPiPGesturePrompt();

      const prompt = document.createElement('div');
      prompt.id = 'ytml-pip-launch-prompt';
      prompt.className = 'ytml-pip-launch-prompt';

      const launchBtn = document.createElement('button');
      launchBtn.type = 'button';
      launchBtn.className = 'ytml-pip-launch-btn';
      launchBtn.innerHTML = `${ICONS.pipIcon}<span>Open Picture-in-Picture</span>`;
      launchBtn.addEventListener('click', () => {
        dismissPiPGesturePrompt();
        openMiniplayer({ stayOnTop: state.stayOnTop });
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ytml-pip-launch-close';
      closeBtn.title = 'Dismiss';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', dismissPiPGesturePrompt);

      prompt.appendChild(launchBtn);
      prompt.appendChild(closeBtn);
      document.body.appendChild(prompt);

      setTimeout(() => {
        if (prompt.isConnected) prompt.remove();
      }, 10000);
    }

    /**
     * Opens the Miniplayer window according to the `stayOnTop` mode:
     * - `stayOnTop: true`  -> Document Picture-in-Picture (Always on Top).
     * - `stayOnTop: false` -> Standard Popup Window (`window.open(..., 'popup=yes')`).
     *
     * @param {{ stayOnTop?: boolean }} [options]
     * @returns {Promise<{ ok: boolean, mode?: string, needsPageGesture?: boolean }>}
     */
    async function openMiniplayer(options = {}) {
      const wantStayOnTop =
        options.stayOnTop !== undefined ? Boolean(options.stayOnTop) : state.stayOnTop;
      state.stayOnTop = wantStayOnTop;
      dismissPiPGesturePrompt();

      // Keep old window reference & dimensions; close it ONLY after the new window opens successfully
      const prevWin = isWindowOpen() ? state.miniWindow : null;
      const targetWidth = prevWin
        ? Math.max(220, Math.min(760, prevWin.innerWidth || 400))
        : 400;
      const targetHeight = prevWin
        ? Math.max(100, Math.min(820, prevWin.innerHeight || 560))
        : 560;

      if (wantStayOnTop) {
        if (!supportsDocumentPiP()) {
          // Fall back to standard popup if the browser does not support Document PiP
          return openStandardPopup(targetWidth, targetHeight, prevWin);
        }
        // Check user activation upfront to avoid DOMException warnings in chrome://extensions
        const hasActivation =
          typeof navigator === 'undefined' ||
          !navigator.userActivation ||
          navigator.userActivation.isActive ||
          Boolean(prevWin?.navigator?.userActivation?.isActive);
        if (!hasActivation) {
          return { ok: false, needsPageGesture: true, error: 'User activation required' };
        }
        try {
          const pipWin = await window.documentPictureInPicture.requestWindow({
            width: targetWidth,
            height: targetHeight
          });
          if (prevWin && prevWin !== pipWin) {
            closeSpecificWindow(prevWin);
          }
          mountMiniplayerUi(pipWin, 'pip');
          startSyncObserver();
          return { ok: true, mode: 'pip' };
        } catch (err) {
          return { ok: false, needsPageGesture: true, error: err?.message || 'User activation required' };
        }
      }

      return openStandardPopup(targetWidth, targetHeight, prevWin);
    }

    function closeSpecificWindow(win) {
      if (!win) return;
      if (state.miniWindow === win) {
        stopWindowTicker();
        state.miniWindow = null;
        state.windowMode = 'none';
        state.refs = null;
        stopSyncObserver();
      }
      if (!win.closed) {
        try {
          win.close();
        } catch (_err) {
          // Ignore
        }
      }
    }

    function openStandardPopup(width, height, prevWin = null) {
      try {
        const left = Math.max(40, Math.round((window.screen?.availWidth || 1280) - width - 48));
        const top = 80;
        const features = `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes`;
        let popupWin = typeof window.open === 'function'
          ? window.open('', 'ytml_miniplayer_window', features)
          : null;
        if (!popupWin && prevWin && typeof prevWin.open === 'function') {
          popupWin = prevWin.open('', 'ytml_miniplayer_window', features);
        }
        if (!popupWin) {
          return { ok: false, needsPageGesture: true, error: 'Popup blocked by browser' };
        }
        if (prevWin && prevWin !== popupWin) {
          closeSpecificWindow(prevWin);
        }
        mountMiniplayerUi(popupWin, 'popup');
        startSyncObserver();
        return { ok: true, mode: 'popup' };
      } catch (err) {
        return { ok: false, error: err?.message || 'Failed to open popup window' };
      }
    }

    function applySettings(settings) {
      if (!settings || typeof settings !== 'object') return;
      if (settings.pipStayOnTop !== undefined) {
        const nextStay = Boolean(settings.pipStayOnTop);
        const changed = nextStay !== state.stayOnTop;
        state.stayOnTop = nextStay;
        updatePlayerBarButtonState();

        // If the window is open and the user turns off Stay on Top from the popup,
        // immediately switch from PiP to a Standard Popup Window.
        if (changed && isWindowOpen() && !nextStay && state.windowMode === 'pip') {
          openMiniplayer({ stayOnTop: false });
        }
      }
    }

    function rerenderView() {
      if (!isWindowOpen() || !state.refs?.lyricsBody) return;
      updateHeaderText();
      renderLyricsIntoBody(state.refs.lyricsBody, state.miniWindow.document);
      if (state.activeIndex >= 0) {
        highlightActiveLineInContainer(state.refs.lyricsBody, state.activeIndex);
      } else if (typeof state.refs.lyricsBody.scrollTo === 'function') {
        state.refs.lyricsBody.scrollTo({ top: 0 });
      }
    }

    function updateLyrics(payload) {
      const songChanged = Boolean(payload.songKey && payload.songKey !== state.songKey);
      if (songChanged) {
        state.userScrollUntil = 0;
      }
      state.songKey = payload.songKey || '';
      state.songTitle = payload.songTitle || '';
      state.songByline = payload.songByline || '';
      if (payload.artworkUrl) state.artworkUrl = payload.artworkUrl;
      state.sourceLabel = payload.sourceLabel || '';
      state.mode = payload.mode || 'none';
      state.emptyReason = 'waiting';
      state.results = Array.isArray(payload.results) ? payload.results : [];
      state.sourceContainer = payload.sourceContainer || null;
      state.sourceLineElements = Array.isArray(payload.sourceLineElements)
        ? payload.sourceLineElements
        : [];
      state.activeIndex = Number.isInteger(payload.activeIndex) ? payload.activeIndex : -1;

      rerenderView();
      if (isWindowOpen()) {
        startSyncObserver();
      }
    }

    function setLoadingState(songInfo = {}) {
      state.songKey = songInfo.songKey || '';
      state.songTitle = songInfo.songTitle || '';
      state.songByline = songInfo.songByline || '';
      if (songInfo.artworkUrl !== undefined) state.artworkUrl = songInfo.artworkUrl || '';
      state.sourceLabel = '';
      state.mode = 'none';
      state.emptyReason = 'loading';
      state.results = [];
      state.sourceContainer = null;
      state.sourceLineElements = [];
      state.activeIndex = -1;
      stopSyncObserver();
      rerenderView();
    }

    function setEmptyState(reason, songInfo = {}) {
      if (reason === 'waiting' && songInfo.songKey && songInfo.songKey === state.songKey && state.results.length > 0) {
        return;
      }

      state.songKey = songInfo.songKey || '';
      state.songTitle = songInfo.songTitle || '';
      state.songByline = songInfo.songByline || '';
      if (songInfo.artworkUrl !== undefined) state.artworkUrl = songInfo.artworkUrl || '';
      state.sourceLabel = '';
      state.mode = 'none';
      state.emptyReason = reason || 'waiting';
      state.results = [];
      state.sourceContainer = null;
      state.sourceLineElements = [];
      state.activeIndex = -1;
      stopSyncObserver();
      rerenderView();
    }

    return {
      ensurePlayerBarButton,
      openMiniplayer,
      closeMiniplayer,
      showPiPGesturePrompt,
      dismissPiPGesturePrompt,
      applySettings,
      updateLyrics,
      updatePlaybackUI,
      setLoadingState,
      setActiveIndex,
      setEmptyState,
      isEnabled: () => isWindowOpen(),
      getState: () => ({
        isOpen: isWindowOpen(),
        windowMode: state.windowMode,
        stayOnTop: state.stayOnTop
      }),
      scheduleUnthrottled(fn, delayMs) {
        if (isWindowOpen()) {
          const targetWin = state.miniWindow;
          const id = targetWin.setTimeout(fn, delayMs);
          return () => {
            try {
              if (!targetWin.closed) targetWin.clearTimeout(id);
            } catch (_err) {
              // Ignore
            }
          };
        }
        const id = setTimeout(fn, delayMs);
        return () => clearTimeout(id);
      }
    };
  }

  const exported = {
    formatTime,
    parseTimeString,
    parseTimeInfoText,
    upgradeArtworkUrl,
    pickBestArtwork,
    computeCenteredScrollTop,
    isSyncedLineActive,
    createFloatingController
  };

  if (root) {
    root.YTML_FLOATING = exported;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
