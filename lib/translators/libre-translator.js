/**
 * LibreTranslate Provider (public or self-hosted).
 *
 * Uses batch array `q: string[]` in a single JSON POST request.
 * If an older LibreTranslate server rejects array `q` (HTTP 400),
 * automatically falls back to a newline-joined batch in one request.
 */

import {
  BaseTranslator,
  TranslationError,
  isRetryableHttpStatus,
  parseRetryAfterMs
} from './base-translator.js';

const DEFAULT_LIBRE_URL = 'https://libretranslate.com';

export class LibreTranslator extends BaseTranslator {
  get name() {
    return 'libretranslate';
  }

  validateConfig() {
    const baseUrl = (this.config.baseUrl || DEFAULT_LIBRE_URL).trim();
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Protocol must be http or https');
      }
    } catch (_err) {
      throw new TranslationError('Invalid LibreTranslate server URL.', {
        provider: this.name,
        retryable: false
      });
    }
  }

  #getTranslateUrl() {
    const base = (this.config.baseUrl || DEFAULT_LIBRE_URL).trim().replace(/\/+$/, '');
    return base.endsWith('/translate') ? base : `${base}/translate`;
  }

  /**
   * @param {string[]} lines
   * @param {{ targetLang: string, sourceLang?: string }} options
   * @returns {Promise<string[]>}
   */
  async translateBatch(lines, options = {}) {
    this.validateConfig();
    if (!Array.isArray(lines) || lines.length === 0) return [];

    const url = this.#getTranslateUrl();
    const target = String(options.targetLang || 'en').toLowerCase().split(/[-_]/)[0];
    const source = (options.sourceLang || 'auto').toLowerCase();
    const apiKey = (this.config.apiKey || '').trim();

    const bodyObj = {
      q: lines,
      source,
      target,
      format: 'text'
    };
    if (apiKey) bodyObj.api_key = apiKey;

    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(bodyObj)
    });

    // Some older LibreTranslate servers do not accept an array in `q` (HTTP 400)
    if (response.status === 400 && lines.length > 1) {
      return this.#fallbackNewlineBatch(url, lines, source, target, apiKey);
    }

    if (!response.ok) {
      throw new TranslationError(`LibreTranslate HTTP ${response.status}`, {
        status: response.status,
        retryable: isRetryableHttpStatus(response.status),
        retryAfterMs: parseRetryAfterMs(response.headers),
        provider: this.name
      });
    }

    const data = await response.json();
    if (Array.isArray(data?.translatedText)) {
      return lines.map((_, idx) => String(data.translatedText[idx] || '').trim());
    }
    if (typeof data?.translatedText === 'string') {
      const split = data.translatedText.replace(/\r\n/g, '\n').split('\n');
      return lines.map((_, idx) => (split[idx] || '').trim());
    }

    throw new TranslationError('Unrecognized LibreTranslate response format.', {
      provider: this.name,
      retryable: false
    });
  }

  async #fallbackNewlineBatch(url, lines, source, target, apiKey) {
    const cleanLines = lines.map((l) => String(l || '').replace(/\r?\n/g, ' ').trim());
    const bodyObj = {
      q: cleanLines.join('\n'),
      source,
      target,
      format: 'text'
    };
    if (apiKey) bodyObj.api_key = apiKey;

    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(bodyObj)
    });

    if (!response.ok) {
      throw new TranslationError(`LibreTranslate HTTP ${response.status}`, {
        status: response.status,
        retryable: isRetryableHttpStatus(response.status),
        retryAfterMs: parseRetryAfterMs(response.headers),
        provider: this.name
      });
    }

    const data = await response.json();
    if (typeof data?.translatedText !== 'string') {
      throw new TranslationError('Invalid LibreTranslate fallback response format.', {
        provider: this.name,
        retryable: false
      });
    }

    const split = data.translatedText.replace(/\r\n/g, '\n').split('\n');
    return lines.map((_, idx) => (split[idx] || '').trim());
  }
}
