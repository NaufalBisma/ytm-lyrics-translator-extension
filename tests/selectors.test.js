import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../config/selectors.js';

const config = globalThis.YTML_CONFIG;

describe('Centralized DOM Selectors Config', () => {
  it('provides non-empty selector arrays for all core categories', () => {
    const requiredKeys = [
      'appRoot',
      'playerPage',
      'lyricsTabRenderer',
      'noLyricsMessage',
      'syncedLyricsContainer',
      'syncedLyricsLine',
      'staticLyricsShelf',
      'staticLyricsText',
      'songTitle',
      'songByline'
    ];

    for (const key of requiredKeys) {
      assert.ok(Array.isArray(config.SELECTORS[key]), `Selector ${key} must be an array`);
      assert.ok(config.SELECTORS[key].length > 0, `Selector ${key} must not be empty`);
    }
  });

  it('provides queryFirst and queryAllFirstMatch helpers', () => {
    assert.equal(typeof config.queryFirst, 'function');
    assert.equal(typeof config.queryAllFirstMatch, 'function');

    const fakeScope = {
      querySelector(sel) {
        return sel === 'second' ? { id: 'found' } : null;
      },
      querySelectorAll(sel) {
        return sel === 'second' ? [{ id: 1 }, { id: 2 }] : [];
      }
    };

    assert.deepEqual(config.queryFirst(['first', 'second'], fakeScope), { id: 'found' });
    assert.equal(config.queryAllFirstMatch(['first', 'second'], fakeScope).length, 2);
  });
});
