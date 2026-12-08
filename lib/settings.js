/**
 * Default settings and chrome.storage.local helpers for the extension.
 */

export const SETTINGS_STORAGE_KEY = 'ytml_settings';

export const DEFAULT_SETTINGS = {
  enableTranslation: true,
  enableRomanization: true,
  enableLiveSync: true,
  enableExternalLyrics: true,
  targetLanguage: 'en',
  skipLanguages: ['en', 'id'],
  provider: 'google', // 'google' | 'deepl' | 'libretranslate'
  deeplApiKey: '',
  deeplUsePro: false,
  libreTranslateUrl: 'https://libretranslate.com',
  libreTranslateApiKey: '',
  pipStayOnTop: true,
  debugMode: false
};

/**
 * Reads settings from chrome.storage.local with fallback to DEFAULT_SETTINGS.
 * @returns {Promise<typeof DEFAULT_SETTINGS>}
 */
export async function getSettings() {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
    return { ...DEFAULT_SETTINGS };
  }

  return new Promise((resolve) => {
    chrome.storage.local.get([SETTINGS_STORAGE_KEY], (result) => {
      if (chrome.runtime && chrome.runtime.lastError) {
        resolve({ ...DEFAULT_SETTINGS });
        return;
      }
      const saved = result && result[SETTINGS_STORAGE_KEY];
      resolve({
        ...DEFAULT_SETTINGS,
        ...(saved && typeof saved === 'object' ? saved : {})
      });
    });
  });
}

/**
 * Saves partial or full settings updates to chrome.storage.local.
 * @param {Partial<typeof DEFAULT_SETTINGS>} partial
 * @returns {Promise<typeof DEFAULT_SETTINGS>}
 */
export async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...current, ...(partial || {}) };

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    await new Promise((resolve) => {
      chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: next }, () => resolve());
    });
  }

  return next;
}
