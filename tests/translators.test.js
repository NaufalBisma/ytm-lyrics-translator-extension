import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GoogleTranslator,
  DeepLTranslator,
  LibreTranslator,
  TranslationError,
  withExponentialBackoff,
  translateSongBatch
} from '../lib/translators/index.js';
import { createTranslationCache } from '../lib/cache.js';

function makeJsonResponse(body, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        return headers[name.toLowerCase()] || null;
      }
    },
    async json() {
      return body;
    }
  };
}

describe('Translation Providers', () => {
  it('GoogleTranslator sends all lines in a single batch request and maps 1:1', async () => {
    let callCount = 0;
    const fakeFetch = async (url, init) => {
      callCount++;
      assert.ok(url.includes('translate.googleapis.com/translate_a/single'));
      assert.equal(init.method, 'POST');
      assert.ok(init.body.includes(encodeURIComponent('夜に駆ける\n愛してる')));
      return makeJsonResponse([
        [
          ['Racing into the night\n', '夜に駆ける\n'],
          ['I love you', '愛してる']
        ]
      ]);
    };

    const google = new GoogleTranslator({ fetchImpl: fakeFetch });
    const out = await google.translateBatch(['夜に駆ける', '愛してる'], { targetLang: 'en' });

    assert.equal(callCount, 1);
    assert.deepEqual(out, ['Racing into the night', 'I love you']);
  });

  it('DeepLTranslator validates API key and sends native JSON batch array', async () => {
    const noKey = new DeepLTranslator({ apiKey: '' });
    await assert.rejects(() => noKey.translateBatch(['사랑해'], { targetLang: 'en' }), TranslationError);

    let capturedInit = null;
    let capturedUrl = '';
    const fakeFetch = async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return makeJsonResponse({
        translations: [{ text: 'I love you' }, { text: 'I miss you' }]
      });
    };

    const deepl = new DeepLTranslator({ apiKey: 'test-key:fx', fetchImpl: fakeFetch });
    const out = await deepl.translateBatch(['사랑해', '보고 싶어'], { targetLang: 'en' });

    assert.equal(capturedUrl, 'https://api-free.deepl.com/v2/translate');
    assert.equal(capturedInit.headers.Authorization, 'DeepL-Auth-Key test-key:fx');
    assert.deepEqual(JSON.parse(capturedInit.body), {
      text: ['사랑해', '보고 싶어'],
      target_lang: 'EN'
    });
    assert.deepEqual(out, ['I love you', 'I miss you']);
  });

  it('LibreTranslator supports batch arrays and falls back to newline batch on HTTP 400', async () => {
    let calls = 0;
    const fakeFetch = async (_url, init) => {
      calls++;
      const parsed = JSON.parse(init.body);
      if (Array.isArray(parsed.q)) {
        return makeJsonResponse({ error: 'Array not supported' }, 400);
      }
      return makeJsonResponse({
        translatedText: 'Hello world\nGood night'
      });
    };

    const libre = new LibreTranslator({
      baseUrl: 'https://libretranslate.com',
      fetchImpl: fakeFetch
    });
    const out = await libre.translateBatch(['Привет мир', 'Спокойной ночи'], { targetLang: 'en' });

    assert.equal(calls, 2);
    assert.deepEqual(out, ['Hello world', 'Good night']);
  });
});

describe('Exponential Backoff & Song Batch Orchestrator', () => {
  it('retries with exponential backoff on HTTP 429 rate limit and succeeds', async () => {
    const delays = [];
    let attempts = 0;

    const result = await withExponentialBackoff(
      async () => {
        attempts++;
        if (attempts < 3) {
          throw new TranslationError('Rate limit', { status: 429, retryable: true });
        }
        return 'ok';
      },
      {
        maxRetries: 3,
        baseDelayMs: 100,
        sleepFn: async (ms) => delays.push(ms)
      }
    );

    assert.equal(result, 'ok');
    assert.equal(attempts, 3);
    assert.equal(delays.length, 2);
    assert.ok(delays[1] >= delays[0], 'Second backoff delay should be >= first delay');
  });

  it('does not retry non-retryable errors (e.g. HTTP 401/403 invalid API key)', async () => {
    let attempts = 0;
    await assert.rejects(
      () =>
        withExponentialBackoff(
          async () => {
            attempts++;
            throw new TranslationError('Unauthorized', { status: 403, retryable: false });
          },
          { maxRetries: 3, baseDelayMs: 50, sleepFn: async () => {} }
        ),
      TranslationError
    );
    assert.equal(attempts, 1);
  });

  it('translateSongBatch deduplicates lines, uses cache, and only sends cache-misses in 1 batch', async () => {
    const cache = createTranslationCache();
    await cache.setMany([{ text: '愛してる', translation: 'I love you' }], 'en');

    const sentBatches = [];
    const fakeTranslator = {
      name: 'mock',
      async translateBatch(lines) {
        sentBatches.push(lines);
        return lines.map((l) => (l === '夜に駆ける' ? 'Racing into the night' : 'Tomorrow'));
      }
    };

    const res = await translateSongBatch(
      ['愛してる', '夜に駆ける', '愛してる', '夜に駆ける', '明日'],
      {
        settings: { targetLanguage: 'en' },
        cache,
        translator: fakeTranslator,
        retryOptions: { sleepFn: async () => {} }
      }
    );

    assert.equal(res.failed, false);
    assert.equal(res.fromCache, 1);
    assert.equal(res.fromApi, 2);
    assert.equal(sentBatches.length, 1);
    assert.deepEqual(sentBatches[0], ['夜に駆ける', '明日']);
    assert.equal(res.translations.get('愛してる'), 'I love you');
    assert.equal(res.translations.get('夜に駆ける'), 'Racing into the night');

    // Second call for the same song -> 0 API requests, 100% cache hit
    const res2 = await translateSongBatch(['愛してる', '夜に駆ける', '明日'], {
      settings: { targetLanguage: 'en' },
      cache,
      translator: fakeTranslator
    });
    assert.equal(sentBatches.length, 1);
    assert.equal(res2.fromCache, 3);
    assert.equal(res2.fromApi, 0);
  });

  it('fails gracefully on API/rate-limit error and preserves cached translations', async () => {
    const cache = createTranslationCache();
    await cache.setMany([{ text: '愛してる', translation: 'I love you' }], 'en');

    const failingTranslator = {
      name: 'google',
      async translateBatch() {
        throw new TranslationError('Too Many Requests', { status: 429, retryable: true });
      }
    };

    const res = await translateSongBatch(['愛してる', '新しい歌詞'], {
      settings: { targetLanguage: 'en' },
      cache,
      translator: failingTranslator,
      retryOptions: { maxRetries: 2, baseDelayMs: 1, sleepFn: async () => {} }
    });

    assert.equal(res.failed, true);
    assert.equal(res.translations.get('愛してる'), 'I love you');
    assert.equal(res.translations.has('新しい歌詞'), false);
  });
});
