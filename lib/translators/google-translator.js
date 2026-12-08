/**
 * Default Translation Provider: Free Google Translate Endpoint
 * (https://translate.googleapis.com/translate_a/single).
 *
 * Sends all lyric lines for a song in a single POST request (or minimal chunks
 * if total length exceeds 4500 characters) joined by newlines.
 */

import {
  BaseTranslator,
  TranslationError,
  isRetryableHttpStatus,
  parseRetryAfterMs
} from './base-translator.js';

const GOOGLE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const MAX_CHARS_PER_CHUNK = 4500;

/**
 * Splits lines into chunks with total character length <= MAX_CHARS_PER_CHUNK.
 * For nearly all songs, this produces a single chunk (1 request).
 */
function chunkLines(lines, maxChars = MAX_CHARS_PER_CHUNK) {
  const chunks = [];
  let current = [];
  let currentLen = 0;

  for (const line of lines) {
    const clean = String(line || '').replace(/\r?\n/g, ' ').trim();
    const addedLen = clean.length + 1;
    if (current.length > 0 && currentLen + addedLen > maxChars) {
      chunks.push(current);
      current = [];
      currentLen = 0;
    }
    current.push(clean);
    currentLen += addedLen;
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

/**
 * Parses the nested array format returned by `translate_a/single`.
 */
function parseGoogleResponseText(data) {
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new TranslationError('Unrecognized Google Translate response format.', {
      provider: 'google',
      retryable: false
    });
  }
  return data[0]
    .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
    .join('');
}

export class GoogleTranslator extends BaseTranslator {
  get name() {
    return 'google';
  }

  /**
   * @param {string[]} lines
   * @param {{ targetLang: string, sourceLang?: string }} options
   * @returns {Promise<string[]>}
   */
  async translateBatch(lines, options = {}) {
    if (!Array.isArray(lines) || lines.length === 0) return [];

    const targetLang = (options.targetLang || 'en').trim();
    const sourceLang = (options.sourceLang || 'auto').trim();
    const chunks = chunkLines(lines);
    const allTranslated = [];

    for (const chunk of chunks) {
      const joined = chunk.join('\n');
      const translatedLines = await this.#requestChunk(joined, chunk.length, sourceLang, targetLang);
      allTranslated.push(...translatedLines);
    }

    return allTranslated;
  }

  async #requestChunk(joinedText, expectedCount, sourceLang, targetLang) {
    const url = `${GOOGLE_ENDPOINT}?client=gtx&sl=${encodeURIComponent(sourceLang)}&tl=${encodeURIComponent(targetLang)}&dt=t`;
    const body = new URLSearchParams({ q: joinedText });

    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
      },
      body: body.toString()
    });

    if (!response.ok) {
      throw new TranslationError(`Google Translate HTTP ${response.status}`, {
        status: response.status,
        retryable: isRetryableHttpStatus(response.status),
        retryAfterMs: parseRetryAfterMs(response.headers),
        provider: this.name
      });
    }

    const data = await response.json();
    const fullText = parseGoogleResponseText(data);
    const splitLines = fullText.replace(/\r\n/g, '\n').split('\n');

    // Exact line count match (normal case ~99.9%)
    if (splitLines.length === expectedCount) {
      return splitLines.map((s) => s.trim());
    }

    // Safely trim trailing empty lines if there is a minor newline difference
    const trimmedLines = splitLines.map((s) => s.trim());
    if (trimmedLines.length > expectedCount) {
      while (trimmedLines.length > expectedCount && trimmedLines[trimmedLines.length - 1] === '') {
        trimmedLines.pop();
      }
    }

    if (trimmedLines.length === expectedCount) {
      return trimmedLines;
    }

    // Always return an array of length expectedCount so line alignment never shifts
    const aligned = new Array(expectedCount).fill('');
    for (let i = 0; i < expectedCount; i++) {
      aligned[i] = trimmedLines[i] || '';
    }
    return aligned;
  }
}
