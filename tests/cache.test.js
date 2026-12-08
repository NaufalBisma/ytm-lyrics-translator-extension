import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CACHE_PREFIX,
  createTranslationCache,
  hashTranslationKey
} from '../lib/cache.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    store,
    async get(keys) {
      if (keys === null || keys === undefined) {
        return Object.fromEntries(store.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (store.has(k)) out[k] = store.get(k);
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) {
        store.set(k, v);
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    }
  };
}

describe('Translation Cache (chrome.storage.local adapter)', () => {
  it('generates deterministic keys based on normalized text hash and target language', async () => {
    const k1 = await hashTranslationKey('君のことが好きだよ', 'en');
    const k2 = await hashTranslationKey('  君のことが好きだよ  ', 'en');
    const k3 = await hashTranslationKey('君のことが好きだよ', 'id');

    assert.ok(k1.startsWith(`${CACHE_PREFIX}en:`));
    assert.equal(k1, k2);
    assert.notEqual(k1, k3);
  });

  it('stores and retrieves translation batches isolated by targetLang', async () => {
    const storage = createMemoryStorage();
    const cache = createTranslationCache({ storage });

    await cache.setMany(
      [
        { text: '사랑해', translation: 'I love you' },
        { text: '고마워', translation: 'Thank you' }
      ],
      'en'
    );

    const hitEn = await cache.getMany(['사랑해', '고마워', '안녕'], 'en');
    assert.equal(hitEn.get('사랑해'), 'I love you');
    assert.equal(hitEn.get('고마워'), 'Thank you');
    assert.equal(hitEn.has('안녕'), false);

    const missId = await cache.getMany(['사랑해'], 'id');
    assert.equal(missId.size, 0);
  });

  it('auto-prunes when exceeding maxEntries and preserves non-cache keys on clear', async () => {
    const storage = createMemoryStorage();
    await storage.set({ ytml_settings: { provider: 'google' } });

    const cache = createTranslationCache({ storage, maxEntries: 5 });
    for (let i = 0; i < 8; i++) {
      await cache.setMany([{ text: `line-${i}`, translation: `translated-${i}` }], 'en');
    }

    const statsBeforeClear = await cache.getStats();
    assert.ok(statsBeforeClear.count <= 5, `Expected pruned count <= 5, got ${statsBeforeClear.count}`);

    const cleared = await cache.clear();
    assert.equal(cleared.removed, statsBeforeClear.count);

    const statsAfterClear = await cache.getStats();
    assert.equal(statsAfterClear.count, 0);
    assert.deepEqual(storage.store.get('ytml_settings'), { provider: 'google' });
  });
});
