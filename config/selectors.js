/**
 * Centralized DOM selector configuration for YouTube Music.
 *
 * If YouTube Music updates its HTML/Web Components structure, update the selector
 * arrays in this file without modifying logic in content/content.js.
 * Each category uses a fallback array with the most specific selector first.
 */
(function initSelectors(root) {
  'use strict';

  const YTML_SELECTORS = {
    // YouTube Music SPA root
    appRoot: [
      'ytmusic-app',
      '#layout',
      'body'
    ],

    // Right-hand player panel hosting Up Next / Lyrics / Related tabs
    playerPage: [
      'ytmusic-player-page',
      '#player-page'
    ],

    sidePanel: [
      'ytmusic-player-page #side-panel',
      '#side-panel'
    ],

    // Lyrics tab renderer container (active or inactive)
    lyricsTabRenderer: [
      'ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"]',
      '#tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"]',
      'ytmusic-section-list-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"]'
    ],

    // Indicator when YouTube Music displays "Lyrics not available"
    noLyricsMessage: [
      'ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] ytmusic-message-renderer',
      'ytmusic-section-list-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] ytmusic-message-renderer'
    ],

    // === SYNCED / TIMED LYRICS ===
    // YouTube Music rolls out several component variants across A/B tests
    syncedLyricsContainer: [
      'ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] ytmusic-synced-lyrics-renderer',
      'ytmusic-synced-lyrics-renderer',
      'ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] .synced-lyrics-container',
      'ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] [class*="synced-lyrics"]'
    ],

    syncedLyricsLine: [
      'ytmusic-synced-lyrics-line-renderer',
      '.lyrics-line',
      '[class*="lyrics-line"]',
      'div[data-time]',
      'p[data-time]'
    ],

    // Text element inside a synced lyric line (optional fallback to the line element itself)
    syncedLyricsLineText: [
      'yt-formatted-string',
      '.lyrics-line-text',
      'span:not(.ytml-sub-container):not(.ytml-romanization):not(.ytml-translation)'
    ],

    // === STATIC LYRICS (UNSYNCED) ===
    staticLyricsShelf: [
      'ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] ytmusic-description-shelf-renderer',
      'ytmusic-section-list-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] ytmusic-description-shelf-renderer',
      'ytmusic-description-shelf-renderer.ytmusic-section-list-renderer'
    ],

    staticLyricsText: [
      'yt-formatted-string.non-expandable.description',
      'yt-formatted-string.description',
      '.description.ytmusic-description-shelf-renderer',
      '#description yt-formatted-string'
    ],

    // Lyrics source footer ("Source: LyricFind / Musixmatch") excluded from translation
    lyricsFooter: [
      '.footer.ytmusic-description-shelf-renderer',
      'yt-formatted-string.footer'
    ],

    // === TRACK METADATA (FOR SPA TRACK CHANGE DETECTION) ===
    playerBar: [
      'ytmusic-player-bar'
    ],

    songTitle: [
      'ytmusic-player-bar .title.ytmusic-player-bar',
      'ytmusic-player-bar yt-formatted-string.title',
      '.content-info-wrapper .title'
    ],

    songByline: [
      'ytmusic-player-bar .byline.ytmusic-player-bar',
      'ytmusic-player-bar yt-formatted-string.byline',
      '.content-info-wrapper .byline'
    ],

    songArtwork: [
      'ytmusic-player-bar img.image',
      'ytmusic-player-bar .thumbnail-image-wrapper img',
      '#song-image img'
    ],

    // Playback and audio controls on the YouTube Music player bar
    playPauseButton: [
      'ytmusic-player-bar #play-pause-button',
      '#play-pause-button'
    ],

    prevButton: [
      'ytmusic-player-bar .previous-button',
      '.previous-button'
    ],

    nextButton: [
      'ytmusic-player-bar .next-button',
      '.next-button'
    ],

    shuffleButton: [
      'ytmusic-player-bar .shuffle',
      'ytmusic-player-bar tp-yt-paper-icon-button.shuffle',
      'ytmusic-player-bar button[aria-label*="Shuffle" i]',
      'ytmusic-player-bar button[aria-label*="Acak" i]'
    ],

    repeatButton: [
      'ytmusic-player-bar .repeat',
      'ytmusic-player-bar tp-yt-paper-icon-button.repeat',
      'ytmusic-player-bar button[aria-label*="Repeat" i]',
      'ytmusic-player-bar button[aria-label*="Ulang" i]'
    ],

    muteButton: [
      'ytmusic-player-bar .volume',
      'ytmusic-player-bar tp-yt-paper-icon-button.volume',
      'ytmusic-player-bar button[aria-label*="Mute" i]',
      'ytmusic-player-bar button[aria-label*="Bisukan" i]'
    ],

    volumeSlider: [
      'ytmusic-player-bar #volume-slider',
      '#volume-slider'
    ],

    timeInfo: [
      'ytmusic-player-bar span.time-info',
      'ytmusic-player-bar .time-info',
      '.time-info.ytmusic-player-bar'
    ],

    progressBar: [
      'ytmusic-player-bar #progress-bar',
      '#progress-bar'
    ],

    // Internal extension attributes and CSS classes (for MutationObserver isolation)
    extension: {
      prefix: 'ytml-',
      processedAttr: 'data-ytml-processed',
      songKeyAttr: 'data-ytml-song-key',
      lineIndexAttr: 'data-ytml-line-index',
      langAttr: 'data-ytml-lang',
      originalTextAttr: 'data-ytml-original',
      wrapperClass: 'ytml-line-wrapper',
      originalLineClass: 'ytml-original-line',
      subContainerClass: 'ytml-sub-container',
      romanizationClass: 'ytml-romanization',
      translationClass: 'ytml-translation',
      syncedHostClass: 'ytml-synced-line-host'
    }
  };

  /**
   * Finds the first matching element from a prioritized selector array.
   * @param {string[]} selectors
   * @param {ParentNode} [context=document]
   * @returns {Element|null}
   */
  function queryFirst(selectors, context) {
    const scope = context || document;
    for (const sel of selectors) {
      try {
        const el = scope.querySelector(sel);
        if (el) return el;
      } catch (_err) {
        // Ignore invalid selector to preserve fallbacks
      }
    }
    return null;
  }

  /**
   * Returns all elements matched by the first selector that yields results.
   * @param {string[]} selectors
   * @param {ParentNode} [context=document]
   * @returns {Element[]}
   */
  function queryAllFirstMatch(selectors, context) {
    const scope = context || document;
    for (const sel of selectors) {
      try {
        const list = scope.querySelectorAll(sel);
        if (list && list.length > 0) {
          return Array.from(list);
        }
      } catch (_err) {
        // Ignore invalid selector
      }
    }
    return [];
  }

  const exported = {
    SELECTORS: YTML_SELECTORS,
    queryFirst,
    queryAllFirstMatch
  };

  if (root) {
    root.YTML_CONFIG = exported;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
