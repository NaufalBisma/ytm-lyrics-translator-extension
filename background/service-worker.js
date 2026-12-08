/**
 * Background Service Worker (Manifest V3).
 *
 * Responsibilities:
 * - Handles messages from the YouTube Music content script and Settings menu.
 * - Runs per-line language detection (combining Unicode analysis & chrome.i18n.detectLanguage).
 * - Resolves synced/plain lyrics from multiple external providers and YouTube Music's internal API.
 * - Runs batched translation (1 request per song) via abstract providers (Google / DeepL / LibreTranslate)
 *   with exponential backoff and chrome.storage.local caching.
 * - Runs 100% offline local romanization (Japanese Hepburn, Korean RR, Chinese Pinyin, etc.).
 * - Manages left-click toolbar PiP toggling and right-click Extension Settings menus.
 */

import { detectLyricsLines } from '../lib/language-detector.js';
import { getSettings, saveSettings } from '../lib/settings.js';
import { createTranslationCache } from '../lib/cache.js';
import { translateSongBatch } from '../lib/translators/index.js';
import { romanizeSongLines } from '../lib/romanizers/index.js';
import { fetchLyricsFromExternalSources, clearLyricsCache } from '../lib/synced-lyrics.js';
import { fetchYtmLyricsByVideoId } from '../lib/ytm-internal-lyrics.js';

const translationCache = createTranslationCache();

/**
 * Runs the core pipeline (language detection + batch translation + local romanization)
 * on an array of lyric lines.
 */
async function enrichLyricsLines(lines, settings) {
  const detection = await detectLyricsLines(lines, {
    targetLang: settings.targetLanguage,
    skipLanguages: settings.skipLanguages
  });

  const translationPromise = (async () => {
    if (!settings.enableTranslation) {
      return { translations: new Map(), fromCache: 0, fromApi: 0, failed: false };
    }
    const linesToTranslate = detection.lines
      .filter((item) => item.needsTranslation)
      .map((item) => item.text);

    if (linesToTranslate.length === 0) {
      return { translations: new Map(), fromCache: 0, fromApi: 0, failed: false };
    }

    return translateSongBatch(linesToTranslate, {
      settings,
      cache: translationCache
    });
  })();

  const romanizationPromise = (async () => {
    if (!settings.enableRomanization) {
      return new Map();
    }
    const linesToRomanize = detection.lines.filter((item) => item.needsRomanization);
    if (linesToRomanize.length === 0) {
      return new Map();
    }
    return romanizeSongLines(linesToRomanize);
  })();

  const [batchResult, romanizationMap] = await Promise.all([
    translationPromise,
    romanizationPromise
  ]);

  const translationMap = batchResult.translations;
  const translationMeta = {
    fromCache: batchResult.fromCache,
    fromApi: batchResult.fromApi,
    failed: batchResult.failed
  };

  const results = detection.lines.map((item, index) => {
    const needsRom = settings.enableRomanization && item.needsRomanization;
    const needsTrans = settings.enableTranslation && item.needsTranslation;

    return {
      index,
      original: item.text,
      lang: item.lang,
      script: item.script,
      confidence: item.confidence,
      reason: item.reason,
      needsRomanization: needsRom,
      needsTranslation: needsTrans,
      romanization: needsRom ? romanizationMap.get(item.text) || null : null,
      translation: needsTrans ? translationMap.get(item.text) || null : null
    };
  });

  return {
    songContext: detection.songContext,
    translationMeta,
    results
  };
}

/**
 * Processes lyrics for a track requested by the content script.
 * In `static`, `fallback`, or `float-only` mode, fetches synced timestamps from external
 * sources and/or YouTube Music's internal API when enabled.
 *
 * @param {{
 *   songKey: string,
 *   mode?: 'static'|'synced'|'fallback'|'float-only',
 *   lines?: string[],
 *   songTitle?: string,
 *   songByline?: string,
 *   duration?: number,
 *   videoId?: string
 * }} payload
 */
async function handleProcessLyrics(payload) {
  const settings = await getSettings();
  const mode = payload?.mode || 'static';
  let lines = Array.isArray(payload?.lines) ? payload.lines : [];
  let timedLines = null;
  let syncSource = 'none';
  let externalSource = null;

  const isMissingInYtm = mode === 'fallback' || mode === 'float-only' || lines.length === 0;
  const shouldFetchExternal =
    (Boolean(payload?.songTitle) || Boolean(payload?.videoId)) &&
    mode !== 'synced' &&
    ((isMissingInYtm && settings.enableExternalLyrics !== false) ||
      (!isMissingInYtm && settings.enableLiveSync));

  // In float-only mode (Lyrics tab not open), query external sources and YTM internal API in parallel
  let ytmFallbackPromise = null;
  if (mode === 'float-only' && payload?.videoId) {
    ytmFallbackPromise = fetchYtmLyricsByVideoId(payload.videoId).catch(() => ({
      found: false,
      synced: false,
      source: 'YouTube Music',
      timedLines: [],
      plainLines: []
    }));
  }

  let extPlainFallback = null;
  if (shouldFetchExternal) {
    const ext = await fetchLyricsFromExternalSources(
      {
        title: payload.songTitle,
        byline: payload.songByline || '',
        duration: payload.duration,
        videoId: payload.videoId || ''
      },
      {
        allowPlain: isMissingInYtm
      }
    );

    if (ext.found) {
      if (ext.synced && ext.timedLines.length > 0 && settings.enableLiveSync !== false) {
        externalSource = ext.source;
        syncSource = ext.source;
        timedLines = ext.timedLines;
        lines = ext.timedLines.map((item) => item.text);
      } else if (isMissingInYtm && ext.plainLines.length > 0) {
        extPlainFallback = ext;
      }
    }
  }

  // If no synced lyrics yet, check YouTube Music's internal API result (float-only mode)
  if (!timedLines && ytmFallbackPromise) {
    const ytmRes = await ytmFallbackPromise;
    if (ytmRes?.found) {
      if (ytmRes.synced && ytmRes.timedLines.length > 0 && settings.enableLiveSync !== false) {
        externalSource = null; // Official YTM lyrics
        syncSource = 'YouTube Music';
        timedLines = ytmRes.timedLines;
        lines = ytmRes.timedLines.map((item) => item.text);
      } else if (ytmRes.plainLines.length > 0) {
        // Prefer official YouTube Music static lyrics over external plain fallback
        externalSource = null;
        syncSource = 'YouTube Music';
        lines = ytmRes.plainLines;
      }
    }
  }

  // If still empty (YTM has no lyrics), use external plain fallback (Genius, KapanLagi, LRCLIB plain, Lyrics.ovh)
  if (lines.length === 0 && extPlainFallback) {
    externalSource = extPlainFallback.source;
    syncSource = extPlainFallback.source;
    lines = extPlainFallback.plainLines;
  }

  if (lines.length === 0) {
    return {
      ok: true,
      songKey: payload?.songKey || '',
      isLiveSynced: false,
      externalSource: null,
      syncSource,
      songContext: null,
      results: []
    };
  }

  const enriched = await enrichLyricsLines(lines, settings);
  const results = enriched.results.map((item, idx) => ({
    ...item,
    time: timedLines ? timedLines[idx]?.time ?? null : null
  }));

  return {
    ok: true,
    songKey: payload?.songKey || '',
    isLiveSynced: Boolean(timedLines),
    externalSource,
    syncSource,
    songContext: enriched.songContext,
    translationMeta: enriched.translationMeta,
    settings: {
      enableTranslation: settings.enableTranslation,
      enableRomanization: settings.enableRomanization,
      enableLiveSync: settings.enableLiveSync,
      enableExternalLyrics: settings.enableExternalLyrics,
      targetLanguage: settings.targetLanguage,
      provider: settings.provider,
      pipStayOnTop: settings.pipStayOnTop !== false,
      debugMode: settings.debugMode
    },
    results
  };
}

/**
 * Broadcasts updated settings directly to all active music.youtube.com tabs
 * (in addition to chrome.storage.onChanged) and returns delivery counts.
 */
async function broadcastSettingsToYtmTabs(settings) {
  if (!chrome.tabs || typeof chrome.tabs.query !== 'function') {
    return { totalTabs: 0, notifiedTabs: 0 };
  }

  try {
    const tabs = await chrome.tabs.query({ url: 'https://music.youtube.com/*' });
    let notifiedTabs = 0;

    await Promise.all(
      tabs.map(
        (tab) =>
          new Promise((resolve) => {
            if (!tab.id) {
              resolve();
              return;
            }
            chrome.tabs.sendMessage(
              tab.id,
              { type: 'SETTINGS_UPDATED', payload: settings },
              (resp) => {
                if (!chrome.runtime.lastError && resp?.ok) {
                  notifiedTabs++;
                }
                resolve();
              }
            );
          })
      )
    );

    return { totalTabs: tabs.length, notifiedTabs };
  } catch (_err) {
    return { totalTabs: 0, notifiedTabs: 0 };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') {
    return false;
  }

  switch (message.type) {
    case 'PROCESS_LYRICS':
      handleProcessLyrics(message.payload)
        .then((res) => sendResponse(res))
        .catch((err) => {
          console.debug('[YTML SW] Failed to process lyrics:', err);
          sendResponse({ ok: false, error: err?.message || 'Unknown error' });
        });
      return true;

    case 'GET_SETTINGS':
      getSettings()
        .then((settings) => sendResponse({ ok: true, settings }))
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Unknown error' }));
      return true;

    case 'SAVE_SETTINGS':
      saveSettings(message.payload)
        .then(async (settings) => {
          const delivery = await broadcastSettingsToYtmTabs(settings);
          sendResponse({ ok: true, settings, delivery });
        })
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Unknown error' }));
      return true;

    case 'GET_CACHE_STATS':
      translationCache
        .getStats()
        .then((stats) => sendResponse({ ok: true, stats }))
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Unknown error' }));
      return true;

    case 'CLEAR_CACHE':
      Promise.all([translationCache.clear(), clearLyricsCache()])
        .then(([trRes, lrcRes]) =>
          sendResponse({ ok: true, removed: (trRes?.removed || 0) + (lrcRes?.removed || 0) })
        )
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Unknown error' }));
      return true;

    case 'OPEN_SETTINGS':
      openSettingsMenu({ preferNativePopup: false })
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Failed' }));
      return true;

    case 'PING':
      sendResponse({ ok: true, version: '1.2.0' });
      return false;

    default:
      return false;
  }
});

const SETTINGS_MENU_ACTION_ID = 'ytml-open-settings-action';
const SETTINGS_MENU_PAGE_ID = 'ytml-open-settings-page';
let settingsWindowId = null;

function setupContextMenus() {
  if (!chrome.contextMenus) return;
  const ignoreLastError = () => {
    void chrome.runtime.lastError;
  };
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create(
      {
        id: SETTINGS_MENU_ACTION_ID,
        title: 'Extension Settings',
        contexts: ['action']
      },
      ignoreLastError
    );
    chrome.contextMenus.create(
      {
        id: SETTINGS_MENU_PAGE_ID,
        title: 'YTM Lyrics · Extension Settings',
        contexts: ['page'],
        documentUrlPatterns: ['https://music.youtube.com/*']
      },
      ignoreLastError
    );
  });
}

/**
 * Opens the extension settings UI (`popup/popup.html`):
 * 1) When triggered from the toolbar action context menu, tries opening the native Chrome popup
 *    (`setPopup` -> `openPopup` -> reset `popup: ''` so left-click keeps opening PiP).
 * 2) Otherwise opens/focuses a compact popup window.
 * 3) Final fallback: opens in a new tab or chrome.runtime.openOptionsPage().
 */
async function openSettingsMenu({ preferNativePopup = false } = {}) {
  if (
    preferNativePopup &&
    chrome.action &&
    typeof chrome.action.setPopup === 'function' &&
    typeof chrome.action.openPopup === 'function'
  ) {
    try {
      await chrome.action.setPopup({ popup: 'popup/popup.html' });
      await chrome.action.openPopup();
      return;
    } catch (_err) {
      // Fall through to popup window fallback below
    } finally {
      try {
        await chrome.action.setPopup({ popup: '' });
      } catch (_err) {
        // Ignore
      }
    }
  }

  const url = chrome.runtime.getURL('popup/popup.html');
  if (chrome.windows && typeof chrome.windows.create === 'function') {
    if (settingsWindowId !== null) {
      try {
        await chrome.windows.update(settingsWindowId, { focused: true });
        return;
      } catch (_err) {
        settingsWindowId = null;
      }
    }
    try {
      const win = await chrome.windows.create({
        url,
        type: 'popup',
        width: 376,
        height: 610,
        focused: true
      });
      settingsWindowId = win?.id ?? null;
      return;
    } catch (_err) {
      // Fall through to tab / options page fallback
    }
  }

  if (chrome.tabs && typeof chrome.tabs.create === 'function') {
    try {
      await chrome.tabs.create({ url });
      return;
    } catch (_err) {
      // Final fallback
    }
  }

  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  }
}

if (chrome.windows && chrome.windows.onRemoved) {
  chrome.windows.onRemoved.addListener((winId) => {
    if (winId === settingsWindowId) {
      settingsWindowId = null;
    }
  });
}

if (chrome.contextMenus && chrome.contextMenus.onClicked) {
  chrome.contextMenus.onClicked.addListener((info) => {
    if (info.menuItemId === SETTINGS_MENU_ACTION_ID) {
      openSettingsMenu({ preferNativePopup: true });
    } else if (info.menuItemId === SETTINGS_MENU_PAGE_ID) {
      openSettingsMenu({ preferNativePopup: false });
    }
  });
}

/**
 * Triggers Miniplayer toggle on a YouTube Music tab via `chrome.scripting.executeScript`
 * immediately without prior awaits to preserve user gesture propagation when possible.
 */
async function triggerMiniplayerOnTab(tabId) {
  if (chrome.scripting && typeof chrome.scripting.executeScript === 'function') {
    try {
      const injectionResults = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          if (typeof window.__ytmlActionToggleMiniplayer === 'function') {
            return window.__ytmlActionToggleMiniplayer();
          }
          return { ok: false, reason: 'not-initialized' };
        }
      });
      return injectionResults?.[0]?.result || { ok: false, reason: 'no-result' };
    } catch (_err) {
      // Fallback to tabs.sendMessage below
    }
  }

  return new Promise((resolve) => {
    chrome.tabs.sendMessage(
      tabId,
      { type: 'MINIPLAYER_ACTION', payload: { action: 'toggle' } },
      (resp) => {
        if (chrome.runtime.lastError || !resp) {
          resolve({ ok: false, reason: 'tab-needs-refresh' });
          return;
        }
        resolve(resp);
      }
    );
  });
}

if (chrome.action && chrome.action.onClicked) {
  chrome.action.onClicked.addListener((activeTab) => {
    const isYtmActive =
      Boolean(activeTab?.id) &&
      typeof activeTab.url === 'string' &&
      activeTab.url.startsWith('https://music.youtube.com/');

    // Fast path: already on YouTube Music -> invoke immediately without prior await
    if (isYtmActive) {
      triggerMiniplayerOnTab(activeTab.id).then((res) => {
        if (res?.reason === 'not-initialized' || res?.reason === 'tab-needs-refresh') {
          chrome.tabs.reload(activeTab.id);
        }
      });
      return;
    }

    // Clicked from another tab -> locate an open YouTube Music tab or open a new one
    (async () => {
      if (!chrome.tabs || typeof chrome.tabs.query !== 'function') return;
      const tabs = await chrome.tabs.query({ url: 'https://music.youtube.com/*' });
      if (tabs.length === 0) {
        await chrome.tabs.create({ url: 'https://music.youtube.com/' });
        return;
      }
      const targetTab = tabs.find((t) => t.audible) || tabs.find((t) => t.active) || tabs[0];
      const res = await triggerMiniplayerOnTab(targetTab.id);

      // Focus the YouTube Music tab if PiP requires a direct page click or the tab needs reload
      if (!res?.ok && (res?.needsPageGesture || res?.reason === 'not-initialized' || res?.reason === 'tab-needs-refresh')) {
        await chrome.tabs.update(targetTab.id, { active: true }).catch(() => {});
        if (targetTab.windowId != null && chrome.windows?.update) {
          await chrome.windows.update(targetTab.windowId, { focused: true }).catch(() => {});
        }
      }
    })();
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  setupContextMenus();
  const current = await getSettings();
  await saveSettings(current);
});

if (chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    setupContextMenus();
  });
}
