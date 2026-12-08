/**
 * Main-world bridge script providing safe access to YouTube Music's `#movie_player` API
 * from the isolated content script world.
 *
 * Ensures:
 * - Miniplayer volume slider directly controls YouTube Music audio (`moviePlayer.setVolume(0..100)`)
 *   and stays 1:1 synced with the native player-bar volume slider.
 * - Mute/Unmute and Seek (`moviePlayer.seekTo`) respect gapless MSE track offsets accurately.
 */
(function initYtmPlayerBridge() {
  'use strict';

  if (window.__ytmlPlayerBridgeInstalled) return;
  window.__ytmlPlayerBridgeInstalled = true;
  if (document.documentElement) {
    document.documentElement.dataset.ytmlBridgeReady = '1';
  }

  function getMoviePlayer() {
    return document.getElementById('movie_player') || document.querySelector('#movie_player');
  }

  function syncPlayerBarVolumeSlider(pct) {
    const sliders = document.querySelectorAll('ytmusic-player-bar #volume-slider, ytmusic-player-bar #expand-volume-slider');
    sliders.forEach((slider) => {
      try {
        slider.value = pct;
        slider.setAttribute('value', String(pct));
      } catch (_err) {
        // Ignore if Polymer component is not ready
      }
    });
  }

  function setDatasetIfChanged(root, key, val) {
    if (root.dataset[key] !== val) {
      root.dataset[key] = val;
    }
  }

  function publishPlayerState() {
    const player = getMoviePlayer();
    const root = document.documentElement;
    if (!player || !root) return;
    try {
      const vol = typeof player.getVolume === 'function' ? Number(player.getVolume()) : NaN;
      const muted = typeof player.isMuted === 'function' ? Boolean(player.isMuted()) : false;
      const cur = typeof player.getCurrentTime === 'function' ? Number(player.getCurrentTime()) : NaN;
      const dur = typeof player.getDuration === 'function' ? Number(player.getDuration()) : NaN;
      if (Number.isFinite(vol)) setDatasetIfChanged(root, 'ytmlVolume', String(Math.round(vol)));
      setDatasetIfChanged(root, 'ytmlMuted', muted ? '1' : '0');
      if (Number.isFinite(cur)) setDatasetIfChanged(root, 'ytmlCurrentTime', cur.toFixed(2));
      if (Number.isFinite(dur)) setDatasetIfChanged(root, 'ytmlDuration', dur.toFixed(2));
    } catch (_err) {
      // Ignore while player is transitioning
    }
  }

  window.addEventListener('ytml-player-cmd', (event) => {
    const detail = event && event.detail;
    if (!detail || typeof detail.action !== 'string') return;

    const player = getMoviePlayer();
    const video = document.querySelector('video.html5-main-video') || document.querySelector('video');

    try {
      switch (detail.action) {
        case 'setVolume': {
          const pct = Math.min(100, Math.max(0, Math.round(Number(detail.value) * 100)));
          if (!Number.isFinite(pct)) return;
          if (player && typeof player.setVolume === 'function') {
            player.setVolume(pct);
            if (pct === 0 && typeof player.mute === 'function') {
              player.mute();
            } else if (pct > 0 && typeof player.unMute === 'function') {
              player.unMute();
            }
          } else if (video) {
            video.volume = pct / 100;
            video.muted = pct === 0;
          }
          syncPlayerBarVolumeSlider(pct);
          publishPlayerState();
          break;
        }

        case 'toggleMute': {
          if (player && typeof player.isMuted === 'function') {
            if (player.isMuted()) {
              if (typeof player.unMute === 'function') player.unMute();
              if (typeof player.getVolume === 'function' && player.getVolume() === 0 && typeof player.setVolume === 'function') {
                player.setVolume(50);
              }
            } else if (typeof player.mute === 'function') {
              player.mute();
            }
          } else if (video) {
            video.muted = !video.muted;
          }
          publishPlayerState();
          break;
        }

        case 'seek': {
          const sec = Number(detail.value);
          if (!Number.isFinite(sec) || sec < 0) return;
          if (player && typeof player.seekTo === 'function') {
            player.seekTo(sec, true);
            if (
              typeof player.getPlayerState === 'function' &&
              player.getPlayerState() === 2 &&
              typeof player.playVideo === 'function'
            ) {
              player.playVideo();
            }
          } else if (video) {
            video.currentTime = sec;
          }
          if (document.documentElement) {
            document.documentElement.dataset.ytmlCurrentTime = String(sec);
          }
          setTimeout(publishPlayerState, 60);
          break;
        }

        case 'syncState': {
          publishPlayerState();
          break;
        }

        default:
          break;
      }
    } catch (_err) {
      // Ignore transient errors during track switching
    }
  });

  // Lightweight periodic state sync and track-navigation listener
  window.addEventListener('yt-navigate-finish', publishPlayerState);
  setInterval(publishPlayerState, 100);
  publishPlayerState();
})();
