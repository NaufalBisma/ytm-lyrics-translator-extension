/**
 * Abstract base interface and error class for all translation providers.
 */

export class TranslationError extends Error {
  /**
   * @param {string} message
   * @param {Object} [options]
   * @param {number} [options.status]
   * @param {boolean} [options.retryable=false]
   * @param {number} [options.retryAfterMs]
   * @param {string} [options.provider]
   */
  constructor(message, options = {}) {
    super(message);
    this.name = 'TranslationError';
    this.status = options.status || 0;
    this.retryable = Boolean(options.retryable);
    this.retryAfterMs = options.retryAfterMs || 0;
    this.provider = options.provider || 'unknown';
  }
}

/**
 * Abstract base class for translation providers.
 * New providers extend this class and implement `translateBatch(lines, options)`.
 */
export class BaseTranslator {
  /**
   * @param {Object} [config]
   * @param {typeof fetch} [config.fetchImpl]
   */
  constructor(config = {}) {
    if (new.target === BaseTranslator) {
      throw new Error('BaseTranslator is abstract and cannot be instantiated directly.');
    }
    this.config = config;
    this.fetchImpl = config.fetchImpl || globalThis.fetch.bind(globalThis);
  }

  /** @returns {string} */
  get name() {
    throw new Error('Getter `name` must be implemented by subclasses.');
  }

  /**
   * Validates provider configuration (e.g. required API key for DeepL).
   * Throws TranslationError (retryable: false) if invalid.
   */
  validateConfig() {
    // Default: no additional configuration required
  }

  /**
   * Translates an array of lyric lines in a single batch request (or minimal chunks).
   * Must return an array with the exact same length and order as `lines`.
   *
   * @param {string[]} lines
   * @param {{ targetLang: string, sourceLang?: string }} options
   * @returns {Promise<string[]>}
   */
  async translateBatch(_lines, _options) {
    throw new Error('Method `translateBatch` must be implemented by subclasses.');
  }
}

/**
 * Parses an HTTP Retry-After header into milliseconds.
 */
export function parseRetryAfterMs(headers) {
  if (!headers || typeof headers.get !== 'function') return 0;
  const raw = headers.get('retry-after');
  if (!raw) return 0;

  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 30000);
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.min(dateMs - Date.now(), 30000));
  }
  return 0;
}

/**
 * Determines whether an HTTP status code is eligible for exponential backoff retries.
 */
export function isRetryableHttpStatus(status) {
  return status === 429 || status === 408 || (status >= 500 && status <= 599);
}

/**
 * Executes an async operation with exponential backoff and jitter.
 *
 * @template T
 * @param {() => Promise<T>} fn
 * @param {Object} [options]
 * @param {number} [options.maxRetries=3]
 * @param {number} [options.baseDelayMs=600]
 * @param {number} [options.maxDelayMs=10000]
 * @param {(ms: number) => Promise<void>} [options.sleepFn]
 * @returns {Promise<T>}
 */
export async function withExponentialBackoff(fn, options = {}) {
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 600;
  const maxDelayMs = options.maxDelayMs ?? 10000;
  const sleepFn =
    options.sleepFn || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;

      const isNetworkError =
        err instanceof TypeError || err?.name === 'AbortError' || err?.code === 'ECONNRESET';
      const retryable = err instanceof TranslationError ? err.retryable : isNetworkError;

      if (!retryable || attempt >= maxRetries) {
        throw err;
      }

      const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
      const jitter = Math.floor(Math.random() * Math.min(250, expDelay * 0.25));
      const retryAfter = err instanceof TranslationError ? err.retryAfterMs : 0;
      const waitMs = Math.min(maxDelayMs, Math.max(expDelay + jitter, retryAfter));

      await sleepFn(waitMs);
    }
  }

  throw lastError;
}
