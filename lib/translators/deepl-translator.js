/**
 * DeepL API Translation Provider (Free & Pro).
 *
 * Uses native batching by sending the full `text` array in a single JSON POST request.
 */

import {
  BaseTranslator,
  TranslationError,
  isRetryableHttpStatus,
  parseRetryAfterMs
} from './base-translator.js';

const DEEPL_FREE_URL = 'https://api-free.deepl.com/v2/translate';
const DEEPL_PRO_URL = 'https://api.deepl.com/v2/translate';
const MAX_TEXTS_PER_REQUEST = 50; // Official DeepL per-request limit

/**
 * Converts standard ISO language codes to DeepL `target_lang` format.
 */
function normalizeDeepLTargetLang(lang) {
  const lower = String(lang || 'en').toLowerCase().trim();
  const map = {
    en: 'EN',
    'en-us': 'EN-US',
    'en-gb': 'EN-GB',
    id: 'ID',
    ja: 'JA',
    ko: 'KO',
    zh: 'ZH',
    'zh-cn': 'ZH-HANS',
    'zh-tw': 'ZH-HANT',
    es: 'ES',
    fr: 'FR',
    de: 'DE',
    pt: 'PT-BR',
    ru: 'RU',
    ar: 'AR'
  };
  return map[lower] || lower.toUpperCase();
}

export class DeepLTranslator extends BaseTranslator {
  get name() {
    return 'deepl';
  }

  validateConfig() {
    const key = (this.config.apiKey || '').trim();
    if (!key) {
      throw new TranslationError('DeepL API key is not configured in settings.', {
        provider: this.name,
        retryable: false
      });
    }
  }

  #resolveEndpoint() {
    const key = (this.config.apiKey || '').trim();
    // DeepL Free keys always end with ':fx'
    return this.config.usePro && !key.endsWith(':fx') ? DEEPL_PRO_URL : DEEPL_FREE_URL;
  }

  /**
   * @param {string[]} lines
   * @param {{ targetLang: string, sourceLang?: string }} options
   * @returns {Promise<string[]>}
   */
  async translateBatch(lines, options = {}) {
    this.validateConfig();
    if (!Array.isArray(lines) || lines.length === 0) return [];

    const apiKey = this.config.apiKey.trim();
    const endpoint = this.#resolveEndpoint();
    const targetLang = normalizeDeepLTargetLang(options.targetLang || 'en');
    const results = [];

    for (let i = 0; i < lines.length; i += MAX_TEXTS_PER_REQUEST) {
      const batch = lines.slice(i, i + MAX_TEXTS_PER_REQUEST);
      const payload = {
        text: batch,
        target_lang: targetLang
      };

      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `DeepL-Auth-Key ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        const retryable = isRetryableHttpStatus(response.status);
        throw new TranslationError(`DeepL API HTTP ${response.status}`, {
          status: response.status,
          retryable: response.status === 456 ? false : retryable, // 456 = quota exceeded
          retryAfterMs: parseRetryAfterMs(response.headers),
          provider: this.name
        });
      }

      const data = await response.json();
      if (!data || !Array.isArray(data.translations)) {
        throw new TranslationError('Invalid DeepL API response format.', {
          provider: this.name,
          retryable: false
        });
      }

      for (let j = 0; j < batch.length; j++) {
        results.push((data.translations[j]?.text || '').trim());
      }
    }

    return results;
  }
}
