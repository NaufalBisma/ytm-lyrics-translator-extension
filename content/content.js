/**
 * Content Script for music.youtube.com.
 *
 * Core responsibilities:
 * - Detects track changes and lyrics panel updates on the YouTube Music SPA
 *   using MutationObserver (without relying on full page loads).
 * - Supports 3 lyrics display modes:
 *   1) Native YTM synced lyrics -> preserves native active highlight and click-to-seek.
 *   2) LRC/TTML live-synced lyrics (mobile-style) -> real-time active line highlight
 *      following track-relative time + auto-scroll + click-to-seek.
 *   3) Static (unsynced) lyrics -> fallback when no timestamps exist, still translated & romanized.
 * - Syncs lyrics, playback state, and active line highlight to the Miniplayer
 *   (Document PiP / Popout Window) even when the Lyrics tab is closed.
 */
(function initContentScript() {
  'use strict';

  const config = globalThis.YTML_CONFIG;
  if (!config) {
    console.warn('[YTML] YTML_CONFIG not found. Make sure config/selectors.js is loaded first.');
    return;
  }

  const { SELECTORS, queryFirst, queryAllFirstMatch } = config;
  const EXT = SELECTORS.extension;
  const floatingModule = globalThis.YTML_FLOATING || null;

  const state = {
    currentSongKey: '',
    currentLyricsSignature: '',
    lastFetchedDuration: 0,
    pendingTrackTransitionKey: '',
    cancelPendingTrackTimer: null,
    pendingTimer: null,
    observer: null,
    requestSeq: 0,
    lastSettings: null,
    lastTickAt: 0,
    // Live-sync state driven by track-relative playback time
    liveSync: {
      active: false,
      songKey: '',
      timedResults: [],
      panelContainer: null,
      scrollHost: null,
      pauseScrollHandler: null,
      activeIndex: -1,
      userPanelScrollUntil: 0,
      videoEl: null,
      tickTimer: null
    }
  };

  function isAdPlaying() {
    const moviePlayer = document.querySelector('#movie_player');
    if (
      moviePlayer &&
      (moviePlayer.classList.contains('ad-showing') ||
        moviePlayer.classList.contains('ad-interrupting'))
    ) {
      return true;
    }
    return Boolean(document.querySelector('.ytp-ad-player-overlay, .ad-showing'));
  }

  function getPlayerVideoElement() {
    const main = document.querySelector('video.html5-main-video');
    if (main) return main;
    const all = Array.from(document.querySelectorAll('video'));
    return all.find((v) => v.currentSrc || v.src || v.readyState > 0) || all[0] || null;
  }

  function isPlayerBridgeReady() {
    return document.documentElement?.dataset?.ytmlBridgeReady === '1';
  }

  function dispatchPlayerBridgeCmd(action, value) {
    try {
      window.dispatchEvent(new CustomEvent('ytml-player-cmd', { detail: { action, value } }));
    } catch (_err) {
      // Ignore
    }
  }

  function seekVideoTo(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return;
    // Prefer `#movie_player.seekTo(seconds, true)` via player-bridge to respect
    // YouTube Music's gapless MSE offset and never jump back to the previous song
    if (isPlayerBridgeReady()) {
      dispatchPlayerBridgeCmd('seek', seconds);
      updateLiveSyncHighlight(true, seconds);
      return;
    }

    // Fallback when bridge is unavailable: preserve gapless MSE offset to stay on current track
    const video = getPlayerVideoElement();
    if (video) {
      const timing = getExactPlayerTiming(video);
      const mseOffset =
        Number.isFinite(video.currentTime) && timing.currentTime >= 0
          ? Math.max(0, video.currentTime - timing.currentTime)
          : 0;
      const targetVideoTime = mseOffset > 2 ? mseOffset + seconds : seconds;
      video.currentTime = targetVideoTime;
      if (video.paused && typeof video.play === 'function') {
        video.play().catch(() => { });
      }
      updateLiveSyncHighlight(true, seconds);
    }
  }

  function getArtworkUrl() {
    const mediaMeta =
      typeof navigator !== 'undefined' && navigator.mediaSession
        ? navigator.mediaSession.metadata
        : null;
    const imgEl = queryFirst(SELECTORS.songArtwork);
    const domSrc = imgEl ? imgEl.currentSrc || imgEl.getAttribute('src') || '' : '';
    if (floatingModule && typeof floatingModule.pickBestArtwork === 'function') {
      return floatingModule.pickBestArtwork(mediaMeta?.artwork, domSrc);
    }
    return domSrc;
  }

  function detectShuffleState() {
    const btn = queryFirst(SELECTORS.shuffleButton);
    if (!btn) return false;
    if (btn.getAttribute('aria-pressed') === 'true') return true;
    const title = (btn.getAttribute('title') || btn.getAttribute('aria-label') || '').toLowerCase();
    if (title.includes('turn off shuffle') || title.includes('matikan acak')) return true;
    return false;
  }

  function detectRepeatState() {
    const btn = queryFirst(SELECTORS.repeatButton);
    if (!btn) return 'off';
    const raw = (
      btn.getAttribute('title') ||
      btn.getAttribute('aria-label') ||
      btn.getAttribute('icon') ||
      ''
    ).toLowerCase();
    if (raw.includes('repeat one') || raw.includes('ulangi satu') || raw.includes('repeat_one')) {
      return 'one';
    }
    if (raw.includes('repeat all') || raw.includes('ulangi semua') || btn.getAttribute('aria-pressed') === 'true') {
      return 'all';
    }
    return 'off';
  }

  /**
   * Reads track duration and current playback time 1:1 synced with YouTube Music's player bar.
   * Duration priority:
   * 1. `ytmusic-player-bar span.time-info` (exact formatted string displayed by YTM, e.g. "1:23 / 3:45")
   * 2. `ytmusic-player-bar #progress-bar` (`aria-valuemax` / `max`)
   * 3. `#movie_player.getDuration()` via player-bridge
   * 4. `<video>.duration` as last fallback (often skewed by MSE/stream switches).
   */
  function getExactPlayerTiming(video) {
    const ds = document.documentElement ? document.documentElement.dataset : {};

    let timeInfo = null;
    const timeInfoEl = queryFirst(SELECTORS.timeInfo || ['ytmusic-player-bar span.time-info']);
    if (timeInfoEl && timeInfoEl.textContent && floatingModule?.parseTimeInfoText) {
      timeInfo = floatingModule.parseTimeInfoText(timeInfoEl.textContent);
    }

    let barMax = NaN;
    let barVal = NaN;
    const progressBarEl = queryFirst(SELECTORS.progressBar || ['ytmusic-player-bar #progress-bar']);
    if (progressBarEl) {
      const attrMax = Number(progressBarEl.getAttribute('aria-valuemax'));
      const propMax = Number(progressBarEl.max);
      if (Number.isFinite(attrMax) && attrMax > 0) barMax = attrMax;
      else if (Number.isFinite(propMax) && propMax > 0) barMax = propMax;

      const attrVal = Number(progressBarEl.getAttribute('aria-valuenow'));
      const propVal = Number(progressBarEl.value);
      if (Number.isFinite(attrVal) && attrVal >= 0) barVal = attrVal;
      else if (Number.isFinite(propVal) && propVal >= 0) barVal = propVal;
    }

    const bridgeDur = ds.ytmlDuration !== undefined ? Number(ds.ytmlDuration) : NaN;
    const bridgeCur = ds.ytmlCurrentTime !== undefined ? Number(ds.ytmlCurrentTime) : NaN;
    const videoDur = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : NaN;
    const videoCur = video && Number.isFinite(video.currentTime) && video.currentTime >= 0 ? video.currentTime : NaN;

    let duration = 0;
    if (timeInfo && timeInfo.duration > 0) {
      duration = timeInfo.duration;
    } else if (Number.isFinite(barMax) && barMax > 0) {
      duration = barMax;
    } else if (Number.isFinite(bridgeDur) && bridgeDur > 0) {
      duration = bridgeDur;
    } else if (Number.isFinite(videoDur) && videoDur > 0) {
      duration = videoDur;
    }

    // Prefer smooth sub-second currentTime while staying consistent with YTM player bar display
    const uiCur =
      timeInfo && Number.isFinite(timeInfo.currentTime)
        ? timeInfo.currentTime
        : Number.isFinite(barVal)
          ? barVal
          : NaN;

    let currentTime = 0;
    if (Number.isFinite(bridgeCur) && bridgeCur >= 0 && (!Number.isFinite(uiCur) || Math.abs(bridgeCur - uiCur) <= 2.5)) {
      currentTime = bridgeCur;
    } else if (Number.isFinite(videoCur) && videoCur >= 0 && (!Number.isFinite(uiCur) || Math.abs(videoCur - uiCur) <= 2.5)) {
      currentTime = videoCur;
    } else if (Number.isFinite(barVal) && barVal >= 0) {
      currentTime = barVal;
    } else if (timeInfo && Number.isFinite(timeInfo.currentTime)) {
      currentTime = timeInfo.currentTime;
    } else if (Number.isFinite(videoCur)) {
      currentTime = videoCur;
    }

    if (duration > 0) {
      currentTime = Math.min(duration, Math.max(0, currentTime));
    }

    return { currentTime, duration };
  }

  function getPlaybackState() {
    const video = getPlayerVideoElement();
    const ds = document.documentElement ? document.documentElement.dataset : {};
    const bridgeVol = ds.ytmlVolume !== undefined ? Number(ds.ytmlVolume) : NaN;
    const bridgeMuted = ds.ytmlMuted !== undefined ? ds.ytmlMuted === '1' : null;

    const volume = Number.isFinite(bridgeVol)
      ? Math.min(1, Math.max(0, bridgeVol / 100))
      : video && Number.isFinite(video.volume)
        ? video.volume
        : 1;
    const muted = bridgeMuted !== null ? bridgeMuted : video ? Boolean(video.muted) : false;
    const timing = getExactPlayerTiming(video);

    return {
      paused: video ? Boolean(video.paused) : true,
      currentTime: timing.currentTime,
      duration: timing.duration,
      volume,
      muted,
      shuffle: detectShuffleState(),
      repeat: detectRepeatState(),
      artworkUrl: getArtworkUrl()
    };
  }

  function triggerYtmMediaControl(action, value) {
    const video = getPlayerVideoElement();

    if (action === 'togglePlay') {
      const btn = queryFirst(SELECTORS.playPauseButton);
      if (btn && typeof btn.click === 'function') {
        btn.click();
        return;
      }
      if (video) {
        if (video.paused) video.play().catch(() => { });
        else video.pause();
      }
      return;
    }

    if (action === 'prev') {
      const btn = queryFirst(SELECTORS.prevButton);
      if (btn && typeof btn.click === 'function') btn.click();
      return;
    }

    if (action === 'next') {
      const btn = queryFirst(SELECTORS.nextButton);
      if (btn && typeof btn.click === 'function') btn.click();
      return;
    }

    if (action === 'shuffle') {
      const btn = queryFirst(SELECTORS.shuffleButton);
      if (btn && typeof btn.click === 'function') btn.click();
      return;
    }

    if (action === 'repeat') {
      const btn = queryFirst(SELECTORS.repeatButton);
      if (btn && typeof btn.click === 'function') btn.click();
      return;
    }

    if (action === 'toggleMute') {
      dispatchPlayerBridgeCmd('toggleMute');
      const btn = queryFirst(SELECTORS.muteButton);
      if (!isPlayerBridgeReady()) {
        if (btn && typeof btn.click === 'function') btn.click();
        else if (video) video.muted = !video.muted;
      }
      return;
    }

    if (action === 'setVolume') {
      const vol = Math.min(1, Math.max(0, Number(value)));
      if (!Number.isFinite(vol)) return;
      // Prefer player-bridge (#movie_player.setVolume) for 1:1 sync with YTM audio & slider
      dispatchPlayerBridgeCmd('setVolume', vol);
      if (video && !isPlayerBridgeReady()) {
        video.volume = vol;
        video.muted = vol === 0;
      }
    }
  }

  function cancelPendingTrackTransition() {
    state.pendingTrackTransitionKey = '';
    if (typeof state.cancelPendingTrackTimer === 'function') {
      state.cancelPendingTrackTimer();
      state.cancelPendingTrackTimer = null;
    }
  }

  /**
   * Schedules a scan after track transition settles (~350ms) so `videoId`,
   * `songTitle`, and duration belong to the new track.
   */
  function scheduleTrackTransitionScan(info) {
    // Stop previous track's highlight immediately so it never runs over the new title
    if (state.liveSync.active && state.liveSync.songKey !== info.songKey) {
      stopLiveSyncLoop();
    }
    if (floatingController && floatingController.isEnabled() && state.pendingTrackTransitionKey !== info.songKey) {
      floatingController.setLoadingState(info);
    }

    if (state.pendingTrackTransitionKey === info.songKey && state.cancelPendingTrackTimer) {
      return;
    }

    cancelPendingTrackTransition();
    state.pendingTrackTransitionKey = info.songKey;

    const trigger = () => {
      state.cancelPendingTrackTimer = null;
      state.pendingTrackTransitionKey = '';
      scanAndProcessLyrics(false);
    };

    if (floatingController && typeof floatingController.scheduleUnthrottled === 'function') {
      state.cancelPendingTrackTimer = floatingController.scheduleUnthrottled(trigger, 350);
    } else {
      const id = setTimeout(trigger, 350);
      state.cancelPendingTrackTimer = () => clearTimeout(id);
    }
  }

  /**
   * Invoked from <video> events and the Miniplayer's unthrottled foreground ticker.
   * Lightly throttled (75ms) to avoid redundant work when events overlap.
   */
  function handleBackgroundRealtimeTick() {
    if (isAdPlaying()) return;
    const now = Date.now();
    if (now - state.lastTickAt < 75) return;
    state.lastTickAt = now;

    const info = getCurrentSongInfo();
    if (info.songTitle && info.songKey !== state.currentSongKey) {
      scheduleTrackTransitionScan(info);
      return;
    }
    updateLiveSyncHighlight(false);
  }

  function isExtensionContextValid() {
    try {
      return typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);
    } catch (_err) {
      return false;
    }
  }

  const floatingController = floatingModule
    ? floatingModule.createFloatingController({
      onSaveSettings(partial) {
        if (state.lastSettings) {
          state.lastSettings = { ...state.lastSettings, ...partial };
        }
        sendToServiceWorker({ type: 'SAVE_SETTINGS', payload: partial }).then((res) => {
          if (res?.ok || !isExtensionContextValid() || !chrome.storage?.local) return;
          // Single fallback if service worker did not respond
          try {
            chrome.storage.local.get(['ytml_settings'], (stored) => {
              if (!isExtensionContextValid() || chrome.runtime.lastError) return;
              chrome.storage.local.set({ ytml_settings: { ...(stored?.ytml_settings || {}), ...partial } });
            });
          } catch (_err) {
            // Ignore
          }
        });
      },
      onSeek(seconds) {
        seekVideoTo(seconds);
      },
      onExternalTick() {
        handleBackgroundRealtimeTick();
      },
      onMediaControl(action, value) {
        triggerYtmMediaControl(action, value);
      },
      onOpenSettings() {
        sendToServiceWorker({ type: 'OPEN_SETTINGS' });
      },
      getPlaybackState() {
        return getPlaybackState();
      }
    })
    : null;

  /**
   * Extracts the currently playing videoId from multiple YouTube Music DOM/URL locations
   * so it remains available even on Home/Library/Playlist views without `?v=` in the URL.
   */
  function extractCurrentVideoId() {
    // 1. URL ?v= query parameter
    const urlParams = new URLSearchParams(window.location.search);
    const fromUrl = urlParams.get('v');
    if (fromUrl) return fromUrl;

    // 2. Track title links inside the video player or player bar
    const linkSelectors = [
      'a.ytp-title-link[href*="v="]',
      'ytmusic-player-bar a[href*="watch?v="]',
      'ytmusic-player a[href*="watch?v="]'
    ];
    for (const sel of linkSelectors) {
      const a = document.querySelector(sel);
      if (a && a.href) {
        try {
          const v = new URL(a.href, window.location.origin).searchParams.get('v');
          if (v) return v;
        } catch (_err) {
          // Ignore invalid URL
        }
      }
    }

    // 3. video-id attribute on YTM player components
    const playerEl = document.querySelector('ytmusic-player[video-id], ytmusic-player-page[video-id]');
    if (playerEl) {
      const attrId = playerEl.getAttribute('video-id');
      if (attrId) return attrId;
    }

    // 4. Extract from YouTube thumbnail URL (`i.ytimg.com/vi/<VIDEO_ID>/...`)
    const artUrl = getArtworkUrl();
    const ytImgMatch = artUrl.match(/\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//);
    if (ytImgMatch) return ytImgMatch[1];

    return '';
  }

  /**
   * Collects current track metadata (combining player-bar DOM with navigator.mediaSession fallback).
   */
  function getCurrentSongInfo() {
    const titleEl = queryFirst(SELECTORS.songTitle);
    const bylineEl = queryFirst(SELECTORS.songByline);
    const mediaMeta =
      typeof navigator !== 'undefined' && navigator.mediaSession
        ? navigator.mediaSession.metadata
        : null;

    const songTitle =
      (titleEl ? titleEl.textContent.trim() : '') || (mediaMeta?.title || '').trim();
    const songByline =
      (bylineEl ? bylineEl.textContent.trim() : '') || (mediaMeta?.artist || '').trim();

    const videoId = extractCurrentVideoId();
    const video = getPlayerVideoElement();
    const duration = getExactPlayerTiming(video).duration;

    return {
      songKey: `${videoId}|${songTitle}|${songByline}`,
      videoId,
      songTitle,
      songByline,
      artworkUrl: getArtworkUrl(),
      duration
    };
  }

  /**
   * Checks whether a lyrics panel element is actually visible on screen
   * (rather than a hidden leftover element from a previous SPA route).
   */
  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.hasAttribute('hidden') || el.closest('[hidden]')) return false;
    const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    if (rect && rect.width === 0 && rect.height === 0) return false;
    return true;
  }

  /**
   * Attaches persistent media listeners to YouTube Music's <video> element so lyrics
   * and Miniplayer state keep updating in real time even in background tabs.
   */
  function ensureVideoListeners() {
    const video = getPlayerVideoElement();
    if (!video || state.liveSync.videoEl === video) return;

    state.liveSync.videoEl = video;
    video.addEventListener('timeupdate', () => handleBackgroundRealtimeTick());
    video.addEventListener('seeked', () => updateLiveSyncHighlight(true));
    video.addEventListener('play', () => {
      handleBackgroundRealtimeTick();
      if (floatingController) floatingController.updatePlaybackUI(getPlaybackState());
    });
    video.addEventListener('pause', () => {
      if (floatingController) floatingController.updatePlaybackUI(getPlaybackState());
    });
    video.addEventListener('volumechange', () => {
      if (floatingController) floatingController.updatePlaybackUI(getPlaybackState());
    });
    video.addEventListener('playing', () => handleBackgroundRealtimeTick());
    video.addEventListener('loadedmetadata', () => {
      if (isAdPlaying()) return;
      const info = getCurrentSongInfo();
      const dur = info.duration;
      const durationChangedSignificantly =
        dur > 10 &&
        (state.lastFetchedDuration === 0 || Math.abs(dur - state.lastFetchedDuration) >= 4);

      if (info.songTitle && (info.songKey !== state.currentSongKey || durationChangedSignificantly)) {
        cancelPendingTrackTransition();
        scanAndProcessLyrics(durationChangedSignificantly);
      } else {
        updateLiveSyncHighlight(true);
      }
    });
    video.addEventListener('durationchange', () => {
      if (isAdPlaying()) return;
      const info = getCurrentSongInfo();
      const dur = info.duration;
      const durationChangedSignificantly =
        dur > 10 &&
        state.currentSongKey === info.songKey &&
        (state.lastFetchedDuration === 0 || Math.abs(dur - state.lastFetchedDuration) >= 4);

      if (info.songTitle && (info.songKey !== state.currentSongKey || durationChangedSignificantly)) {
        scheduleScan(150, durationChangedSignificantly);
      }
    });
    video.addEventListener('ended', () => {
      stopLiveSyncLoop();
      scheduleScan(350, false);
    });
  }

  function hashText(str) {
    let hash = 5381;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
    }
    return (hash >>> 0).toString(36);
  }

  /**
   * Binary search for the active lyric line index given the current playback time in seconds.
   */
  function findActiveTimeIndex(timedResults, currentTimeSec, leadTimeSec = 0.25) {
    if (!Array.isArray(timedResults) || timedResults.length === 0) return -1;
    if (!Number.isFinite(currentTimeSec)) return -1;

    const target = currentTimeSec + leadTimeSec;
    if (typeof timedResults[0]?.time !== 'number' || target < timedResults[0].time) {
      return -1;
    }

    let lo = 0;
    let hi = timedResults.length - 1;
    let ans = 0;

    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const t = timedResults[mid]?.time;
      if (typeof t === 'number' && t <= target) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    return ans;
  }

  /**
   * Updates active line highlight in both the YouTube Music lyrics panel
   * and the Miniplayer (PiP / Popout Window).
   */
  function updateLiveSyncHighlight(forceScroll = false, overrideTime = null) {
    if (!state.liveSync.active || state.liveSync.timedResults.length === 0) return;
    if (isAdPlaying()) return;

    // Ensure liveSync belongs to the currently playing track
    const curInfo = getCurrentSongInfo();
    if (curInfo.songKey && state.liveSync.songKey && curInfo.songKey !== state.liveSync.songKey) {
      return;
    }

    const video = getPlayerVideoElement();
    if (!video || video.readyState < 1) return;

    // Use track-relative currentTime (never raw video.currentTime which includes gapless MSE offsets)
    const currentTime =
      typeof overrideTime === 'number' && Number.isFinite(overrideTime)
        ? overrideTime
        : getExactPlayerTiming(video).currentTime;
    const nextIdx = findActiveTimeIndex(state.liveSync.timedResults, currentTime, 0.25);
    if (!forceScroll && nextIdx === state.liveSync.activeIndex) return;

    state.liveSync.activeIndex = nextIdx;

    // 1. Update highlight in the YouTube Music lyrics panel (if visible & connected)
    const panel = state.liveSync.panelContainer;
    if (panel && panel.isConnected) {
      const lineNodes = panel.querySelectorAll('.ytml-live-line');
      let activeNode = null;

      lineNodes.forEach((node) => {
        const idx = Number(node.getAttribute(EXT.lineIndexAttr));
        const isActive = idx === nextIdx;
        const isPast = nextIdx >= 0 && idx < nextIdx;
        node.classList.toggle('ytml-live-active', isActive);
        node.classList.toggle('ytml-live-past', isPast);
        if (isActive) activeNode = node;
      });

      if (forceScroll || Date.now() > state.liveSync.userPanelScrollUntil) {
        if (activeNode) {
          try {
            activeNode.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } catch (_err) {
            // Ignore if browser blocks smooth scrolling
          }
        } else if (nextIdx < 0) {
          const scrollHost = panel.closest('#contents, ytmusic-tab-renderer, #side-panel');
          if (scrollHost && typeof scrollHost.scrollTo === 'function') {
            scrollHost.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }
      }
    }

    // 2. Update highlight in the Miniplayer window
    if (floatingController) {
      floatingController.setActiveIndex(nextIdx);
    }
  }

  function stopLiveSyncLoop() {
    state.liveSync.active = false;
    state.liveSync.timedResults = [];
    state.liveSync.panelContainer = null;
    state.liveSync.activeIndex = -1;

    if (state.liveSync.scrollHost && state.liveSync.pauseScrollHandler) {
      state.liveSync.scrollHost.removeEventListener('wheel', state.liveSync.pauseScrollHandler);
      state.liveSync.scrollHost.removeEventListener('touchstart', state.liveSync.pauseScrollHandler);
      state.liveSync.scrollHost = null;
      state.liveSync.pauseScrollHandler = null;
    }

    if (state.liveSync.tickTimer) {
      clearInterval(state.liveSync.tickTimer);
      state.liveSync.tickTimer = null;
    }
  }

  function startLiveSyncLoop(songKey, timedResults, panelContainer) {
    stopLiveSyncLoop();

    state.liveSync.active = true;
    state.liveSync.songKey = songKey;
    state.liveSync.timedResults = timedResults;
    state.liveSync.panelContainer = panelContainer || null;
    state.liveSync.activeIndex = -1;

    // Bind wheel/touch on scroll host with automatic cleanup in stopLiveSyncLoop()
    if (panelContainer && panelContainer.isConnected) {
      const scrollHost = panelContainer.closest('#contents, ytmusic-tab-renderer, #side-panel') || panelContainer;
      const pauseAutoScroll = () => {
        state.liveSync.userPanelScrollUntil = Date.now() + 3500;
      };
      scrollHost.addEventListener('wheel', pauseAutoScroll, { passive: true });
      scrollHost.addEventListener('touchstart', pauseAutoScroll, { passive: true });
      state.liveSync.scrollHost = scrollHost;
      state.liveSync.pauseScrollHandler = pauseAutoScroll;
    }

    // Lightweight 150ms main-page polling (skipped while Miniplayer ticker is active)
    state.liveSync.tickTimer = setInterval(() => {
      if (!state.liveSync.active || (floatingController && floatingController.isEnabled())) return;
      handleBackgroundRealtimeTick();
    }, 150);

    ensureVideoListeners();
    updateLiveSyncHighlight(true);
  }

  function isExtensionNode(node) {
    if (!node) return false;
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = /** @type {Element} */ (node);
      if (typeof el.id === 'string' && el.id.startsWith(EXT.prefix)) {
        return true;
      }
      if (typeof el.className === 'string' && el.className.includes(EXT.prefix)) {
        return true;
      }
      if (el.hasAttribute && (el.hasAttribute(EXT.processedAttr) || el.hasAttribute(EXT.lineIndexAttr))) {
        return true;
      }
      if (el.closest && el.closest(`.${EXT.subContainerClass}, .${EXT.wrapperClass}, .ytml-live-lyrics-list`)) {
        return true;
      }
    }
    if (node.parentElement) {
      const parent = node.parentElement;
      if (typeof parent.className === 'string' && parent.className.includes(EXT.prefix)) {
        return true;
      }
    }
    return false;
  }

  function extractOriginalSyncedLineText(lineEl) {
    const saved = lineEl.getAttribute(EXT.originalTextAttr);
    if (saved !== null) return saved;

    const clone = lineEl.cloneNode(true);
    const extNodes = clone.querySelectorAll(`.${EXT.subContainerClass}, .${EXT.romanizationClass}, .${EXT.translationClass}`);
    extNodes.forEach((n) => n.remove());

    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function cleanupFallbackHost() {
    document.querySelectorAll('.ytml-fallback-lyrics-host').forEach((el) => el.remove());
    document.querySelectorAll('.ytml-hidden-by-fallback').forEach((el) => {
      el.classList.remove('ytml-hidden-by-fallback');
    });
  }

  /**
   * Detects which lyrics mode is currently visible in the YouTube Music lyrics panel.
   */
  function detectLyricsInDom() {
    const lyricsTab = queryFirst(SELECTORS.lyricsTabRenderer);

    // 1. Check native YouTube Music synced lyrics (only when visible)
    const syncedContainer = queryFirst(SELECTORS.syncedLyricsContainer, lyricsTab || document);
    if (syncedContainer && isElementVisible(syncedContainer)) {
      const lineElements = queryAllFirstMatch(SELECTORS.syncedLyricsLine, syncedContainer);
      if (lineElements.length > 0) {
        const lines = lineElements.map((el) => extractOriginalSyncedLineText(el));
        if (lines.some((l) => l.length > 0)) {
          return {
            mode: 'synced',
            container: syncedContainer,
            lineElements,
            lines
          };
        }
      }
    }

    // 2. Check static (unsynced) lyrics when the Lyrics tab is visible
    const staticShelf = queryFirst(SELECTORS.staticLyricsShelf, lyricsTab || document);
    if (staticShelf && isElementVisible(staticShelf)) {
      const textEl = queryFirst(SELECTORS.staticLyricsText, staticShelf);
      if (textEl) {
        const hasOurNodes = Boolean(
          textEl.querySelector(`.${EXT.wrapperClass}, .ytml-live-lyrics-list`)
        );
        let rawText = hasOurNodes ? textEl.getAttribute(EXT.originalTextAttr) : null;
        if (rawText === null) {
          textEl.removeAttribute(EXT.originalTextAttr);
          textEl.removeAttribute(EXT.processedAttr);
          rawText = (textEl.innerText || textEl.textContent || '').replace(/\r\n/g, '\n');
        }
        const trimmed = rawText.trim();
        if (trimmed.length > 0) {
          const lines = rawText.split('\n');
          return {
            mode: 'static',
            container: textEl,
            lines,
            rawText
          };
        }
      }
    }

    // 3. Check "Lyrics not available" message -> candidate for external lyrics fallback
    const noLyricsEl = queryFirst(SELECTORS.noLyricsMessage);
    if (noLyricsEl && (isElementVisible(noLyricsEl) || noLyricsEl.classList.contains('ytml-hidden-by-fallback'))) {
      const hostContainer = (lyricsTab && isElementVisible(lyricsTab)) ? lyricsTab : noLyricsEl.parentElement;
      if (hostContainer && isElementVisible(hostContainer)) {
        return {
          mode: 'fallback',
          container: hostContainer,
          noLyricsEl,
          noLyrics: true
        };
      }
    }

    return { mode: 'none', container: null };
  }

  function buildSubContainer(resultItem, debugMode) {
    const hasRom = Boolean(resultItem.romanization);
    const hasTrans = Boolean(resultItem.translation);

    if (!hasRom && !hasTrans && !debugMode) {
      return null;
    }

    const sub = document.createElement('div');
    sub.className = EXT.subContainerClass;
    sub.setAttribute(EXT.langAttr, resultItem.lang || 'und');

    if (hasRom) {
      const romEl = document.createElement('div');
      romEl.className = EXT.romanizationClass;
      romEl.textContent = resultItem.romanization;
      sub.appendChild(romEl);
    }

    if (hasTrans) {
      const transEl = document.createElement('div');
      transEl.className = EXT.translationClass;
      transEl.textContent = resultItem.translation;
      sub.appendChild(transEl);
    }

    if (debugMode && !hasRom && !hasTrans && resultItem.original) {
      const badge = document.createElement('div');
      badge.className = 'ytml-debug-meta';
      const flags = [
        resultItem.lang,
        resultItem.needsRomanization ? 'rom' : null,
        resultItem.needsTranslation ? 'tr' : null
      ].filter(Boolean).join(' · ');
      badge.textContent = `[${flags}]`;
      sub.appendChild(badge);
    }

    return sub;
  }

  function renderSyncedLyrics(detected, results, debugMode) {
    const { lineElements } = detected;

    lineElements.forEach((lineEl, idx) => {
      const item = results[idx];
      if (!item) return;

      if (lineEl.getAttribute(EXT.originalTextAttr) === null) {
        lineEl.setAttribute(EXT.originalTextAttr, item.original);
      }

      lineEl.classList.add(EXT.syncedHostClass);
      lineEl.setAttribute(EXT.processedAttr, 'true');
      lineEl.setAttribute(EXT.lineIndexAttr, String(idx));
      lineEl.setAttribute(EXT.langAttr, item.lang || 'und');

      const existing = lineEl.querySelector(`:scope > .${EXT.subContainerClass}`);
      if (existing) existing.remove();

      const sub = buildSubContainer(item, debugMode);
      if (sub) {
        lineEl.appendChild(sub);
      }
    });
  }

  function buildSourceBanner(sourceName, isSynced) {
    if (!sourceName) return null;
    const banner = document.createElement('div');
    banner.className = 'ytml-source-banner';
    const label = isSynced
      ? `Lyrics from ${sourceName} · Live Sync`
      : `Lyrics from ${sourceName}`;
    banner.textContent = label;
    return banner;
  }

  /**
   * Renders mobile-style live-synced lyrics inside the YouTube Music lyrics panel.
   * Clicking any line seeks playback directly to that timestamp.
   */
  function renderLiveSyncedPanel(container, rawText, results, songKey, debugMode, sourceName = null) {
    if (container.getAttribute(EXT.originalTextAttr) === null && rawText) {
      container.setAttribute(EXT.originalTextAttr, rawText);
    }

    const listEl = document.createElement('div');
    listEl.className = 'ytml-live-lyrics-list';

    const banner = buildSourceBanner(sourceName, true);
    if (banner) listEl.appendChild(banner);

    results.forEach((item, idx) => {
      const lineEl = document.createElement('div');
      lineEl.className = 'ytml-live-line';
      lineEl.setAttribute(EXT.lineIndexAttr, String(idx));
      lineEl.setAttribute(EXT.langAttr, item.lang || 'und');
      if (typeof item.time === 'number') {
        lineEl.setAttribute('data-ytml-time', String(item.time));
        lineEl.addEventListener('click', () => seekVideoTo(item.time));
      }

      const origEl = document.createElement('div');
      origEl.className = 'ytml-live-original';
      origEl.textContent = item.original;
      lineEl.appendChild(origEl);

      const sub = buildSubContainer(item, debugMode);
      if (sub) {
        lineEl.appendChild(sub);
      }

      listEl.appendChild(lineEl);
    });

    container.textContent = '';
    container.appendChild(listEl);
    container.setAttribute(EXT.processedAttr, 'true');
    container.setAttribute(EXT.songKeyAttr, songKey);
  }

  /**
   * Renders external fallback lyrics inside the YouTube Music Lyrics tab
   * when YouTube Music shows "Lyrics not available".
   */
  function renderFallbackPanel(detected, response, songKey, debugMode) {
    cleanupFallbackHost();

    if (detected.noLyricsEl) {
      detected.noLyricsEl.classList.add('ytml-hidden-by-fallback');
    }

    const host = document.createElement('div');
    host.className = 'ytml-fallback-lyrics-host';
    host.setAttribute(EXT.processedAttr, 'true');
    host.setAttribute(EXT.songKeyAttr, songKey);

    if (response.isLiveSynced) {
      renderLiveSyncedPanel(host, null, response.results, songKey, debugMode, response.externalSource);
    } else {
      const banner = buildSourceBanner(response.externalSource, false);
      if (banner) host.appendChild(banner);

      const fragment = document.createDocumentFragment();
      response.results.forEach((item, idx) => {
        const text = (item?.original || '').trim();
        if (!text) {
          const spacer = document.createElement('div');
          spacer.className = 'ytml-stanza-spacer';
          fragment.appendChild(spacer);
          return;
        }
        const wrapper = document.createElement('div');
        wrapper.className = EXT.wrapperClass;
        wrapper.setAttribute(EXT.lineIndexAttr, String(idx));
        wrapper.setAttribute(EXT.langAttr, item.lang || 'und');

        const origEl = document.createElement('div');
        origEl.className = EXT.originalLineClass;
        origEl.textContent = item.original;
        wrapper.appendChild(origEl);

        const sub = buildSubContainer(item, debugMode);
        if (sub) wrapper.appendChild(sub);

        fragment.appendChild(wrapper);
      });
      host.appendChild(fragment);
    }

    detected.container.appendChild(host);
    return host;
  }

  function renderStaticLyrics(detected, results, songKey, debugMode) {
    const { container, rawText, lines } = detected;

    if (container.getAttribute(EXT.originalTextAttr) === null) {
      container.setAttribute(EXT.originalTextAttr, rawText);
    }

    const fragment = document.createDocumentFragment();

    lines.forEach((rawLine, idx) => {
      const item = results[idx];
      const trimmed = rawLine.trim();

      if (!trimmed) {
        const spacer = document.createElement('div');
        spacer.className = 'ytml-stanza-spacer';
        spacer.setAttribute('aria-hidden', 'true');
        fragment.appendChild(spacer);
        return;
      }

      const wrapper = document.createElement('div');
      wrapper.className = EXT.wrapperClass;
      wrapper.setAttribute(EXT.lineIndexAttr, String(idx));
      wrapper.setAttribute(EXT.langAttr, item?.lang || 'und');

      const origEl = document.createElement('div');
      origEl.className = EXT.originalLineClass;
      origEl.textContent = rawLine;
      wrapper.appendChild(origEl);

      if (item) {
        const sub = buildSubContainer(item, debugMode);
        if (sub) {
          wrapper.appendChild(sub);
        }
      }

      fragment.appendChild(wrapper);
    });

    container.textContent = '';
    container.appendChild(fragment);
    container.setAttribute(EXT.processedAttr, 'true');
    container.setAttribute(EXT.songKeyAttr, songKey);
  }

  /**
   * Same-origin fallback directly to YouTube Music's internal API (/youtubei/v1/next -> /browse)
   * from the music.youtube.com page context (preserving origin & session cookies) if background
   * lookup in the service worker did not find lyrics.
   */
  async function fetchYtmLyricsSameOrigin(videoId) {
    if (!videoId) return null;
    const context = {
      client: {
        clientName: 'WEB_REMIX',
        clientVersion: '1.20250101.01.00',
        hl: 'en'
      }
    };

    const postJson = async (path, bodyObj) => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
      try {
        const res = await fetch(path, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-YouTube-Client-Name': '67',
            'X-YouTube-Client-Version': '1.20250101.01.00'
          },
          body: JSON.stringify(bodyObj),
          signal: controller ? controller.signal : undefined
        });
        if (!res.ok) return null;
        return await res.json();
      } catch (_err) {
        return null;
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const nextJson = await postJson('/youtubei/v1/next?prettyPrint=false', { context, videoId });
    if (!nextJson) return null;

    // Find lyrics browseId (MUSIC_PAGE_TYPE_TRACK_LYRICS / MPLYt)
    let browseId = null;
    const stack = [nextJson];
    const visited = new Set();
    while (stack.length > 0 && !browseId) {
      const node = stack.pop();
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);
      const ep = node.browseEndpoint;
      if (ep && typeof ep.browseId === 'string') {
        const pt =
          ep.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';
        if (pt === 'MUSIC_PAGE_TYPE_TRACK_LYRICS' || ep.browseId.startsWith('MPLYt')) {
          browseId = ep.browseId;
          break;
        }
      }
      if (Array.isArray(node)) {
        for (const item of node) stack.push(item);
      } else {
        for (const v of Object.values(node)) {
          if (v && typeof v === 'object') stack.push(v);
        }
      }
    }

    if (!browseId) return null;

    const browseJson = await postJson('/youtubei/v1/browse?prettyPrint=false', { context, browseId });
    if (!browseJson) return null;

    const stack2 = [browseJson];
    const visited2 = new Set();
    let plainLines = null;

    while (stack2.length > 0) {
      const node = stack2.pop();
      if (!node || typeof node !== 'object' || visited2.has(node)) continue;
      visited2.add(node);

      const timedArr = node.timedLyricsModel?.lyricsData?.timedLyricsData || node.timedLyricsData;
      if (Array.isArray(timedArr) && timedArr.length > 0) {
        const timedLines = [];
        for (const item of timedArr) {
          const text = String(item?.lyricLine || item?.text || '').trim();
          const startMs = Number(item?.cueRange?.startTimeMilliseconds ?? item?.startTimeMilliseconds);
          if (text && Number.isFinite(startMs) && startMs >= 0) {
            timedLines.push({ time: Math.round(startMs) / 1000, text });
          }
        }
        if (timedLines.length > 0) {
          timedLines.sort((a, b) => a.time - b.time);
          return { synced: true, timedLines, plainLines: timedLines.map((l) => l.text) };
        }
      }

      if (!plainLines && Array.isArray(node.musicDescriptionShelfRenderer?.description?.runs)) {
        const full = node.musicDescriptionShelfRenderer.description.runs
          .map((r) => (typeof r?.text === 'string' ? r.text : ''))
          .join('');
        const split = full.replace(/\r\n/g, '\n').split('\n');
        if (split.some((l) => l.trim().length > 0)) {
          plainLines = split;
        }
      }

      if (Array.isArray(node)) {
        for (const item of node) stack2.push(item);
      } else {
        for (const v of Object.values(node)) {
          if (v && typeof v === 'object') stack2.push(v);
        }
      }
    }

    if (plainLines) {
      return { synced: false, timedLines: [], plainLines };
    }
    return null;
  }

  function sendToServiceWorker(message) {
    return new Promise((resolve) => {
      if (!isExtensionContextValid() || !chrome.runtime.sendMessage) {
        resolve(null);
        return;
      }
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (!isExtensionContextValid() || chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(response || null);
        });
      } catch (_err) {
        resolve(null);
      }
    });
  }

  /**
   * Main orchestration:
   * - If the lyrics panel is open -> process lyrics (native synced, mobile-style live LRC, or static).
   * - If the lyrics panel is NOT open while the Miniplayer is active -> still fetch live-synced LRC
   *   for the currently playing track so the Miniplayer stays populated automatically.
   */
  async function scanAndProcessLyrics(forceReprocess = false) {
    ensureVideoListeners();
    if (floatingController) floatingController.ensurePlayerBarButton();
    if (isAdPlaying()) return;

    const songInfo = getCurrentSongInfo();
    const { songKey, videoId, songTitle, songByline, duration } = songInfo;
    const detected = detectLyricsInDom();
    const isFloatActive = Boolean(floatingController && floatingController.isEnabled());

    // When the track changes, immediately stop the previous track's live-sync loop
    if (songKey && state.liveSync.active && state.liveSync.songKey !== songKey) {
      stopLiveSyncLoop();
    }

    // Case A: Lyrics panel shows "Lyrics not available" -> fetch from external sources (Apple Music, Spotify, LRCLIB, etc.)
    if (detected.mode === 'fallback') {
      if (state.lastSettings?.enableExternalLyrics === false || !songTitle) {
        cleanupFallbackHost();
        stopLiveSyncLoop();
        if (floatingController) floatingController.setEmptyState('no-lyrics', songInfo);
        return;
      }

      const fallbackSig = `fallback:${songKey}`;
      if (!forceReprocess && fallbackSig === state.currentLyricsSignature) {
        return;
      }

      state.currentSongKey = songKey;
      state.currentLyricsSignature = fallbackSig;
      state.lastFetchedDuration = duration > 10 ? duration : 0;
      const myRequestSeq = ++state.requestSeq;

      if (floatingController && isFloatActive) {
        floatingController.setLoadingState(songInfo);
      }

      const response = await sendToServiceWorker({
        type: 'PROCESS_LYRICS',
        payload: {
          songKey,
          videoId,
          mode: 'fallback',
          songTitle,
          songByline,
          duration,
          lines: []
        }
      });

      if (myRequestSeq !== state.requestSeq) return;
      if (!response || !response.ok || !Array.isArray(response.results) || response.results.length === 0) {
        cleanupFallbackHost();
        stopLiveSyncLoop();
        if (floatingController) floatingController.setEmptyState('no-lyrics', songInfo);
        return;
      }

      if (!detected.container.isConnected) return;
      const debugMode = Boolean(response.settings?.debugMode);
      const hostEl = renderFallbackPanel(detected, response, songKey, debugMode);

      if (response.isLiveSynced) {
        const video = getPlayerVideoElement();
        const curTime = video ? getExactPlayerTiming(video).currentTime : 0;
        const initialIdx = video ? findActiveTimeIndex(response.results, curTime, 0.25) : -1;
        if (floatingController) {
          floatingController.updateLyrics({
            songKey,
            songTitle,
            songByline,
            artworkUrl: getArtworkUrl(),
            mode: 'lrc-synced',
            sourceLabel: response.externalSource,
            results: response.results,
            activeIndex: initialIdx
          });
        }
        startLiveSyncLoop(songKey, response.results, hostEl);
      } else {
        stopLiveSyncLoop();
        if (floatingController) {
          floatingController.updateLyrics({
            songKey,
            songTitle,
            songByline,
            artworkUrl: getArtworkUrl(),
            mode: 'static',
            sourceLabel: response.externalSource,
            results: response.results
          });
        }
      }
      return;
    }

    // Case B: Lyrics panel is not visible in DOM (e.g. Home page / other tab / Miniplayer active)
    if (detected.mode === 'none' || !detected.container || !detected.lines) {
      if (isFloatActive && songTitle) {
        const floatSig = `float-only:${songKey}`;
        if (!forceReprocess && (floatSig === state.currentLyricsSignature || (state.liveSync.active && state.liveSync.songKey === songKey))) {
          return;
        }

        const songChanged = songKey !== state.currentSongKey;
        state.currentSongKey = songKey;
        state.currentLyricsSignature = floatSig;
        state.lastFetchedDuration = duration > 10 ? duration : 0;
        const myRequestSeq = ++state.requestSeq;

        if (songChanged && floatingController) {
          floatingController.setLoadingState(songInfo);
        }

        const response = await sendToServiceWorker({
          type: 'PROCESS_LYRICS',
          payload: {
            songKey,
            videoId,
            mode: 'float-only',
            songTitle,
            songByline,
            duration,
            lines: []
          }
        });

        if (myRequestSeq !== state.requestSeq) return;
        if (!response || !response.ok) return;

        if (Array.isArray(response.results) && response.results.length > 0) {
          if (response.isLiveSynced) {
            const video = getPlayerVideoElement();
            const curTime = video ? getExactPlayerTiming(video).currentTime : 0;
            const initialIdx = video ? findActiveTimeIndex(response.results, curTime, 0.25) : -1;
            floatingController.updateLyrics({
              songKey,
              songTitle,
              songByline,
              artworkUrl: getArtworkUrl(),
              mode: 'lrc-synced',
              sourceLabel: response.externalSource,
              results: response.results,
              activeIndex: initialIdx
            });
            startLiveSyncLoop(songKey, response.results, null);
          } else {
            stopLiveSyncLoop();
            floatingController.updateLyrics({
              songKey,
              songTitle,
              songByline,
              artworkUrl: getArtworkUrl(),
              mode: 'static',
              sourceLabel: response.externalSource,
              results: response.results
            });
          }
        } else if (videoId) {
          // Same-origin fallback directly to YouTube Music internal API (with session cookies)
          const ytmSameOrigin = await fetchYtmLyricsSameOrigin(videoId);
          if (myRequestSeq !== state.requestSeq) return;

          if (ytmSameOrigin && ytmSameOrigin.plainLines.length > 0) {
            const enrichedResp = await sendToServiceWorker({
              type: 'PROCESS_LYRICS',
              payload: {
                songKey,
                videoId,
                mode: 'synced', // Skip redundant external lookup; run detection + translation + romanization only
                songTitle,
                songByline,
                duration,
                lines: ytmSameOrigin.plainLines
              }
            });

            if (myRequestSeq !== state.requestSeq) return;
            if (enrichedResp?.ok && Array.isArray(enrichedResp.results) && enrichedResp.results.length > 0) {
              if (ytmSameOrigin.synced && ytmSameOrigin.timedLines.length === enrichedResp.results.length) {
                const mergedTimed = enrichedResp.results.map((r, i) => ({
                  ...r,
                  time: ytmSameOrigin.timedLines[i].time
                }));
                const video = getPlayerVideoElement();
                const curTime = video ? getExactPlayerTiming(video).currentTime : 0;
                const initialIdx = video ? findActiveTimeIndex(mergedTimed, curTime, 0.25) : -1;
                floatingController.updateLyrics({
                  songKey,
                  songTitle,
                  songByline,
                  artworkUrl: getArtworkUrl(),
                  mode: 'lrc-synced',
                  results: mergedTimed,
                  activeIndex: initialIdx
                });
                startLiveSyncLoop(songKey, mergedTimed, null);
              } else {
                stopLiveSyncLoop();
                floatingController.updateLyrics({
                  songKey,
                  songTitle,
                  songByline,
                  artworkUrl: getArtworkUrl(),
                  mode: 'static',
                  results: enrichedResp.results
                });
              }
              return;
            }
          }

          stopLiveSyncLoop();
          floatingController.setEmptyState('no-lyrics', songInfo);
        } else {
          stopLiveSyncLoop();
          floatingController.setEmptyState('no-lyrics', songInfo);
        }
        return;
      }

      if (songKey && songKey !== state.currentSongKey) {
        state.currentSongKey = songKey;
        state.currentLyricsSignature = '';
        cleanupFallbackHost();
        stopLiveSyncLoop();
        if (floatingController) {
          floatingController.setEmptyState('waiting', songInfo);
        }
      }
      return;
    }

    // Case C: Lyrics panel is visible in DOM (native synced or static YTM lyrics)
    cleanupFallbackHost();
    const signature = `${detected.mode}:${songKey}:${hashText(detected.lines.join('\n'))}`;
    if (!forceReprocess && signature === state.currentLyricsSignature) {
      return;
    }

    state.currentSongKey = songKey;
    state.currentLyricsSignature = signature;
    state.lastFetchedDuration = duration > 10 ? duration : 0;

    const myRequestSeq = ++state.requestSeq;

    const response = await sendToServiceWorker({
      type: 'PROCESS_LYRICS',
      payload: {
        songKey,
        videoId,
        mode: detected.mode,
        songTitle,
        songByline,
        duration,
        lines: detected.lines
      }
    });

    if (myRequestSeq !== state.requestSeq) return;
    if (!response || !response.ok || !Array.isArray(response.results)) return;

    const debugMode = Boolean(response.settings?.debugMode);
    if (!detected.container.isConnected) return;

    if (detected.mode === 'synced') {
      stopLiveSyncLoop();
      renderSyncedLyrics(detected, response.results, debugMode);
      if (floatingController) {
        floatingController.updateLyrics({
          songKey,
          songTitle,
          songByline,
          artworkUrl: getArtworkUrl(),
          mode: 'synced',
          results: response.results,
          sourceContainer: detected.container,
          sourceLineElements: detected.lineElements || []
        });
      }
    } else if (response.isLiveSynced && response.results.length > 0) {
      // Upgrade static lyrics to mobile-style live-synced lyrics
      renderLiveSyncedPanel(
        detected.container,
        detected.rawText,
        response.results,
        songKey,
        debugMode,
        response.externalSource
      );
      const video = getPlayerVideoElement();
      const curTime = video ? getExactPlayerTiming(video).currentTime : 0;
      const initialIdx = video ? findActiveTimeIndex(response.results, curTime, 0.25) : -1;

      if (floatingController) {
        floatingController.updateLyrics({
          songKey,
          songTitle,
          songByline,
          artworkUrl: getArtworkUrl(),
          mode: 'lrc-synced',
          sourceLabel: response.externalSource,
          results: response.results,
          activeIndex: initialIdx
        });
      }
      startLiveSyncLoop(songKey, response.results, detected.container);
    } else {
      stopLiveSyncLoop();
      renderStaticLyrics(detected, response.results, songKey, debugMode);
      if (floatingController) {
        floatingController.updateLyrics({
          songKey,
          songTitle,
          songByline,
          artworkUrl: getArtworkUrl(),
          mode: 'static',
          results: response.results
        });
      }
    }
  }

  function scheduleScan(delayMs = 250, forceReprocess = false) {
    if (state.pendingTimer) {
      clearTimeout(state.pendingTimer);
    }
    state.pendingTimer = setTimeout(() => {
      state.pendingTimer = null;
      scanAndProcessLyrics(forceReprocess);
    }, delayMs);
  }

  function startObserver() {
    if (state.observer) {
      state.observer.disconnect();
    }

    const rootTarget = queryFirst(SELECTORS.appRoot) || document.body;
    if (!rootTarget) return;

    state.observer = new MutationObserver((mutations) => {
      let relevantMutation = false;

      for (const mutation of mutations) {
        if (isExtensionNode(mutation.target)) continue;
        if (mutation.type === 'childList') {
          const allAddedAreExt =
            mutation.addedNodes.length > 0 &&
            Array.from(mutation.addedNodes).every((n) => isExtensionNode(n));
          const allRemovedAreExt =
            mutation.removedNodes.length > 0 &&
            Array.from(mutation.removedNodes).every((n) => isExtensionNode(n));

          if (allAddedAreExt && mutation.removedNodes.length === 0) continue;
          if (allRemovedAreExt && mutation.addedNodes.length === 0) continue;
        }
        relevantMutation = true;
        break;
      }

      if (relevantMutation) {
        scheduleScan(250, false);
      }
    });

    state.observer.observe(rootTarget, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  function needsLyricsReprocess(prev, next) {
    if (!prev || !next) return true;
    const lyricsKeys = [
      'enableTranslation',
      'enableRomanization',
      'enableLiveSync',
      'enableExternalLyrics',
      'targetLanguage',
      'provider',
      'deeplApiKey',
      'deeplUsePro',
      'libreTranslateUrl',
      'libreTranslateApiKey',
      'debugMode'
    ];
    return lyricsKeys.some((k) => prev[k] !== next[k]);
  }

  function applyIncomingSettings(nextSettings) {
    if (!nextSettings || typeof nextSettings !== 'object') return;
    const prevSettings = state.lastSettings;
    state.lastSettings = nextSettings;

    if (floatingController) {
      floatingController.applySettings(nextSettings);
    }

    if (needsLyricsReprocess(prevSettings, nextSettings)) {
      scheduleScan(80, true);
    }
  }

  /**
   * Loads initial settings directly from chrome.storage.local (instant without waiting for SW)
   * and falls back to GET_SETTINGS if empty.
   */
  async function loadInitialSettings() {
    if (!isExtensionContextValid() || !chrome.storage || !chrome.storage.local) return;
    try {
      chrome.storage.local.get(['ytml_settings'], async (stored) => {
        if (!isExtensionContextValid()) return;
        if (!chrome.runtime.lastError && stored && stored.ytml_settings) {
          applyIncomingSettings(stored.ytml_settings);
          return;
        }
        const res = await sendToServiceWorker({ type: 'GET_SETTINGS' });
        if (res?.ok && res.settings) {
          applyIncomingSettings(res.settings);
        }
      });
    } catch (_err) {
      // Ignore if extension context was just reloaded
    }
  }

  // Channel 1: Listen directly for chrome.storage changes
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes.ytml_settings) {
        applyIncomingSettings(changes.ytml_settings.newValue);
      }
    });
  }

  // Channel 2: Listen for SETTINGS_UPDATED broadcasts and MINIPLAYER_ACTION commands
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === 'SETTINGS_UPDATED' && message.payload) {
        applyIncomingSettings(message.payload);
        sendResponse({ ok: true });
        return false;
      }

      if (message?.type === 'MINIPLAYER_ACTION' && floatingController) {
        const action = message.payload?.action;
        if (action === 'status') {
          sendResponse({ ok: true, ...floatingController.getState() });
          return false;
        }
        if (action === 'close') {
          floatingController.closeMiniplayer();
          sendResponse({ ok: true, ...floatingController.getState() });
          return false;
        }
        if (action === 'toggle') {
          handleActionToggleMiniplayer()
            .then((res) => sendResponse(res))
            .catch((err) => sendResponse({ ok: false, error: err?.message || 'Failed' }));
          return true;
        }
        if (action === 'open') {
          const stayOnTop = message.payload?.stayOnTop;
          floatingController
            .openMiniplayer({ stayOnTop })
            .then((res) => {
              if (res?.ok) {
                scheduleScan(80, false);
              }
              sendResponse({ ...res, ...floatingController.getState() });
            })
            .catch((err) => sendResponse({ ok: false, error: err?.message || 'Failed' }));
          return true;
        }
      }

      return false;
    });
  }

  /**
   * Synchronous entry point for toolbar left-click (`chrome.action.onClicked` -> `executeScript`).
   * Calls `openMiniplayer()` immediately before any `await` to preserve user activation.
   */
  function handleActionToggleMiniplayer() {
    if (!floatingController) {
      return Promise.resolve({ ok: false, reason: 'not-ready' });
    }
    if (floatingController.isEnabled()) {
      floatingController.closeMiniplayer();
      return Promise.resolve({ ok: true, ...floatingController.getState() });
    }
    const openPromise = floatingController.openMiniplayer();
    return openPromise.then((res) => {
      if (res?.ok) {
        scheduleScan(80, false);
      } else if (res?.needsPageGesture) {
        floatingController.showPiPGesturePrompt();
      }
      return { ...res, ...floatingController.getState() };
    });
  }

  window.__ytmlActionToggleMiniplayer = handleActionToggleMiniplayer;

  window.addEventListener('yt-navigate-finish', () => scheduleScan(300, false));
  window.addEventListener('popstate', () => scheduleScan(300, false));

  startObserver();
  ensureVideoListeners();
  if (floatingController) floatingController.ensurePlayerBarButton();
  loadInitialSettings();
  scheduleScan(500, false);
})();
