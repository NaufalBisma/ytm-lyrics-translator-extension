/**
 * Translation provider factory and batch orchestrator with deduplication,
 * chrome.storage.local caching, and exponential backoff.
 */

import { GoogleTranslator } from './google-translator.js';
import { DeepLTranslator } from './deepl-translator.js';
import { LibreTranslator } from './libre-translator.js';
import { withExponentialBackoff } from './base-translator.js';

export { BaseTranslator, TranslationError, withExponentialBackoff } from './base-translator.js';
export { GoogleTranslator } from './google-translator.js';
export { DeepLTranslator } from './deepl-translator.js';
export { LibreTranslator } from './libre-translator.js';

/**
 * Instantiates a translation provider based on user settings.
 *
 * @param {Object} settings
 * @param {{ fetchImpl?: typeof fetch }} [deps]
 */
export function createTranslator(settings = {}, deps = {}) {
  const provider = (settings.provider || 'google').toLowerCase();
  const fetchImpl = deps.fetchImpl;

  switch (provider) {
    case 'deepl':
      return new DeepLTranslator({
        apiKey: settings.deeplApiKey || '',
        usePro: Boolean(settings.deeplUsePro),
        fetchImpl
      });

    case 'libretranslate':
      return new LibreTranslator({
        baseUrl: settings.libreTranslateUrl || 'https://libretranslate.com',
        apiKey: settings.libreTranslateApiKey || '',
        fetchImpl
      });

    case 'google':
    default:
      return new GoogleTranslator({ fetchImpl });
  }
}

/**
 * Translates all lines requiring translation in a single batch:
 * 1. Deduplicates identical lines (e.g. repeated chorus lines).
 * 2. Fetches already-cached results from local storage.
 * 3. Sends only cache-miss lines to the API in one batch with exponential backoff.
 * 4. Persists newly translated results to cache.
 * 5. Fails gracefully on API/rate-limit errors (returns cached results without throwing).
 *
 * @param {string[]} linesToTranslate
 * @param {Object} options
 * @param {Object} options.settings
 * @param {ReturnType<import('../cache.js').createTranslationCache>} options.cache
 * @param {import('./base-translator.js').BaseTranslator} [options.translator]
 * @param {Object} [options.retryOptions]
 * @returns {Promise<{ translations: Map<string, string>, fromCache: number, fromApi: number, failed: boolean, error?: string }>}
 */
export async function translateSongBatch(linesToTranslate, options = {}) {
  const settings = options.settings || {};
  const targetLang = settings.targetLanguage || 'en';
  const cache = options.cache;

  const uniqueLines = Array.from(
    new Set((linesToTranslate || []).map((l) => String(l || '').trim()).filter(Boolean))
  );

  if (uniqueLines.length === 0) {
    return {
      translations: new Map(),
      fromCache: 0,
      fromApi: 0,
      failed: false
    };
  }

  // 1. Check cache first
  const cachedMap = cache ? await cache.getMany(uniqueLines, targetLang) : new Map();
  const translations = new Map(cachedMap);
  const missingLines = uniqueLines.filter((line) => !translations.has(line));

  if (missingLines.length === 0) {
    return {
      translations,
      fromCache: cachedMap.size,
      fromApi: 0,
      failed: false
    };
  }

  // 2. Call translation provider in a single batch with exponential backoff
  const translator = options.translator || createTranslator(settings);

  try {
    const translatedMissing = await withExponentialBackoff(
      () => translator.translateBatch(missingLines, { targetLang, sourceLang: 'auto' }),
      options.retryOptions
    );

    const newCacheEntries = [];
    for (let i = 0; i < missingLines.length; i++) {
      const original = missingLines[i];
      const translated = (translatedMissing[i] || '').trim();
      // Ignore empty outputs or translations identical to the original line
      if (translated && translated.toLowerCase() !== original.toLowerCase()) {
        translations.set(original, translated);
        newCacheEntries.push({ text: original, translation: translated });
      }
    }

    // 3. Persist new results to cache (non-fatal if storage is full)
    if (cache && newCacheEntries.length > 0) {
      await cache.setMany(newCacheEntries, targetLang).catch(() => {});
    }

    return {
      translations,
      fromCache: cachedMap.size,
      fromApi: newCacheEntries.length,
      failed: false
    };
  } catch (err) {
    // Graceful failure: keep original lyrics visible without logging warnings to chrome://extensions
    console.debug(`[YTML] Translation (${translator.name}) fallback:`, err?.message || err);
    return {
      translations,
      fromCache: cachedMap.size,
      fromApi: 0,
      failed: true,
      error: err?.message || 'Translation failed'
    };
  }
}
