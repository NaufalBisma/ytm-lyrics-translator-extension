/**
 * Translation cache backed by chrome.storage.local.
 *
 * Each entry key is derived from a text hash (truncated SHA-256 / 64-bit FNV-1a fallback)
 * combined with the target language code: `ytml_tr:<targetLang>:<hash>`.
 * Stores a timestamp (`t`) for automatic LRU-style pruning when exceeding max capacity.
 */

export const CACHE_PREFIX = 'ytml_tr:';
const DEFAULT_MAX_ENTRIES = 3000;
const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Normalizes lyric text before hashing so minor whitespace differences share cache entries.
 * @param {string} text
 * @returns {string}
 */
export function normalizeCacheText(text) {
  return String(text || '').trim().replace(/\s+/g, ' ');
}

/**
 * Deterministic 64-bit fallback hash (dual-pass 32-bit FNV-1a) when Web Crypto is unavailable.
 * @param {string} str
 * @returns {string}
 */
function fnv1a64Hex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

/**
 * Produces a stable cache key for a lyric text + target language.
 * @param {string} text
 * @param {string} targetLang
 * @returns {Promise<string>}
 */
export async function hashTranslationKey(text, targetLang) {
  const normalizedText = normalizeCacheText(text);
  const lang = String(targetLang || 'en').toLowerCase().trim();
  const payload = `${lang}\u0000${normalizedText}`;

  if (globalThis.crypto && globalThis.crypto.subtle && typeof TextEncoder !== 'undefined') {
    try {
      const bytes = new TextEncoder().encode(payload);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
      const hex = Array.from(new Uint8Array(digest))
        .slice(0, 12) // 96-bit hex (24 chars) — negligible collision risk & compact storage key
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return `${CACHE_PREFIX}${lang}:${hex}`;
    } catch (_err) {
      // Fallback to FNV-1a
    }
  }

  return `${CACHE_PREFIX}${lang}:${fnv1a64Hex(payload)}`;
}

/**
 * Storage adapter: uses chrome.storage.local by default, or an in-memory map for unit tests.
 */
function resolveStorage(customStorage) {
  if (customStorage) return customStorage;
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    return {
      get: (keys) =>
        new Promise((resolve) => {
          chrome.storage.local.get(keys, (res) => {
            if (chrome.runtime && chrome.runtime.lastError) {
              resolve({});
              return;
            }
            resolve(res || {});
          });
        }),
      set: (items) =>
        new Promise((resolve) => {
          chrome.storage.local.set(items, () => resolve());
        }),
      remove: (keys) =>
        new Promise((resolve) => {
          chrome.storage.local.remove(keys, () => resolve());
        })
    };
  }

  // In-memory fallback for non-extension environments
  const mem = new Map();
  return {
    async get(keys) {
      if (keys === null || keys === undefined) {
        return Object.fromEntries(mem.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (mem.has(k)) out[k] = mem.get(k);
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) {
        mem.set(k, v);
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) mem.delete(k);
    }
  };
}

/**
 * Creates a TranslationCache instance.
 */
export function createTranslationCache(options = {}) {
  const storage = resolveStorage(options.storage);
  const maxEntries = options.maxEntries || DEFAULT_MAX_ENTRIES;
  const ttlMs = options.ttlMs || DEFAULT_TTL_MS;

  /**
   * Fetches multiple cached translations in a single storage.get call.
   * @param {string[]} texts
   * @param {string} targetLang
   * @returns {Promise<Map<string, string>>} Map of original text -> translated text
   */
  async function getMany(texts, targetLang) {
    const result = new Map();
    if (!Array.isArray(texts) || texts.length === 0) return result;

    const uniqueTexts = Array.from(new Set(texts.filter(Boolean)));
    const keyPairs = await Promise.all(
      uniqueTexts.map(async (text) => ({
        text,
        key: await hashTranslationKey(text, targetLang)
      }))
    );

    const keys = keyPairs.map((p) => p.key);
    const stored = await storage.get(keys);
    const now = Date.now();
    const expiredKeys = [];

    for (const { text, key } of keyPairs) {
      const entry = stored[key];
      if (!entry || typeof entry.v !== 'string') continue;

      if (entry.t && now - entry.t > ttlMs) {
        expiredKeys.push(key);
        continue;
      }

      result.set(text, entry.v);
    }

    if (expiredKeys.length > 0) {
      storage.remove(expiredKeys).catch(() => {});
    }

    return result;
  }

  /**
   * Stores multiple translations in a single storage.set call.
   * @param {Array<{ text: string, translation: string }>} entries
   * @param {string} targetLang
   */
  async function setMany(entries, targetLang) {
    if (!Array.isArray(entries) || entries.length === 0) return;

    const validEntries = entries.filter(
      (item) => item?.text && typeof item.translation === 'string' && item.translation.trim()
    );
    if (validEntries.length === 0) return;

    const now = Date.now();
    const keyed = await Promise.all(
      validEntries.map(async (item) => ({
        key: await hashTranslationKey(item.text, targetLang),
        translation: item.translation
      }))
    );

    const toWrite = {};
    for (const { key, translation } of keyed) {
      toWrite[key] = { v: translation, t: now };
    }

    await storage.set(toWrite);
    await pruneIfNeeded();
  }

  /**
   * Removes the oldest cache entries when total count exceeds maxEntries.
   */
  async function pruneIfNeeded() {
    const all = await storage.get(null);
    const cacheEntries = Object.entries(all).filter(([k]) => k.startsWith(CACHE_PREFIX));
    if (cacheEntries.length <= maxEntries) return;

    // Sort oldest first -> evict overflow plus a 10% buffer
    cacheEntries.sort((a, b) => (a[1]?.t || 0) - (b[1]?.t || 0));
    const removeCount = cacheEntries.length - Math.floor(maxEntries * 0.9);
    const keysToRemove = cacheEntries.slice(0, removeCount).map(([k]) => k);
    if (keysToRemove.length > 0) {
      await storage.remove(keysToRemove);
    }
  }

  /**
   * Returns cache statistics (entry count and approximate size in bytes).
   */
  async function getStats() {
    const all = await storage.get(null);
    let count = 0;
    let approxBytes = 0;
    for (const [k, v] of Object.entries(all)) {
      if (k.startsWith(CACHE_PREFIX)) {
        count++;
        approxBytes += k.length + JSON.stringify(v).length;
      }
    }
    return { count, approxBytes };
  }

  /**
   * Clears all cached translation entries without touching user settings.
   */
  async function clear() {
    const all = await storage.get(null);
    const cacheKeys = Object.keys(all).filter((k) => k.startsWith(CACHE_PREFIX));
    if (cacheKeys.length > 0) {
      await storage.remove(cacheKeys);
    }
    return { removed: cacheKeys.length };
  }

  return {
    getMany,
    setMany,
    getStats,
    clear,
    pruneIfNeeded
  };
}
