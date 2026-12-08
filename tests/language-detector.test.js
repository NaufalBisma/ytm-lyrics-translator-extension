import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectLineLanguage,
  detectLyricsLines,
  isNonTranslatableNoise,
  shouldTranslateLanguage
} from '../lib/language-detector.js';

describe('Language Detector — Non-Latin Scripts', () => {
  it('detects Japanese (Hiragana/Katakana/Kanji) as requiring romanization and translation', async () => {
    const res = await detectLineLanguage('君のことが好きだよ');
    assert.equal(res.lang, 'ja');
    assert.equal(res.needsRomanization, true);
    assert.equal(res.needsTranslation, true);
  });

  it('distinguishes Kanji-only lines in Japanese vs Chinese songs using song context', async () => {
    const jpSong = await detectLyricsLines([
      '夜に駆ける',
      '最終電車',
      '君と二人で'
    ]);
    assert.equal(jpSong.lines[1].lang, 'ja');
    assert.equal(jpSong.lines[1].needsRomanization, true);

    const zhSong = await detectLyricsLines([
      '月亮代表我的心',
      '你问我爱你有多深',
      '我爱你有几分'
    ]);
    assert.equal(zhSong.lines[0].lang, 'zh');
    assert.equal(zhSong.lines[0].needsRomanization, true);
  });

  it('detects Korean (Hangul), Arabic, Russian (Cyrillic), Thai, and Hindi (Devanagari)', async () => {
    const cases = [
      ['사랑해 너를 기억해', 'ko'],
      ['أحبك يا عمري', 'ar'],
      ['Привет, как дела сегодня', 'ru'],
      ['ฉันรักเธอตลอดไป', 'th'],
      ['तुम ही हो मेरी ज़िंदगी', 'hi']
    ];

    for (const [text, expectedLang] of cases) {
      const res = await detectLineLanguage(text);
      assert.equal(res.lang, expectedLang, `Failed to detect ${text}`);
      assert.equal(res.needsRomanization, true);
      assert.equal(res.needsTranslation, true);
    }
  });
});

describe('Language Detector — English, Indonesian, Malay, and Mixed Songs', () => {
  it('does not translate or romanize English lyrics', async () => {
    const res = await detectLineLanguage("I don't wanna lose you tonight");
    assert.equal(res.lang, 'en');
    assert.equal(res.needsRomanization, false);
    assert.equal(res.needsTranslation, false);
  });

  it('does not translate Indonesian lyrics', async () => {
    const res = await detectLineLanguage('Aku masih merindukanmu setiap malam');
    assert.equal(res.lang, 'id');
    assert.equal(res.needsRomanization, false);
    assert.equal(res.needsTranslation, false);
  });

  it('disambiguates Indonesian vs Malay even when chrome.i18n predicts ms', async () => {
    // Mock chrome.i18n misclassifying an Indonesian line as Malay ('ms')
    const mockWrongMs = async () => ({
      isReliable: true,
      languages: [{ language: 'ms', percentage: 90 }]
    });

    const idLine = await detectLineLanguage('Aku nggak bisa melupakanmu sekarang', {
      chromeDetector: mockWrongMs
    });
    assert.equal(idLine.lang, 'id');
    assert.equal(idLine.needsTranslation, false);

    // Distinctively Malay lines (awak, kerana, sahaja, takde) remain detected as Malay
    const msLine = await detectLineLanguage('Awak takde di sini kerana saya sahaja menunggu', {
      chromeDetector: mockWrongMs
    });
    assert.equal(msLine.lang, 'ms');
    assert.equal(msLine.needsTranslation, true);
  });

  it('handles multilingual songs per line (Japanese + English + Indonesian + Korean)', async () => {
    const mixed = await detectLyricsLines([
      'Baby I love you so much',
      '君とずっと一緒にいたい',
      'Aku selalu menunggu dirimu di sini',
      'Oh yeah, la la la',
      '사랑해요 forever'
    ]);

    assert.equal(mixed.lines[0].lang, 'en');
    assert.equal(mixed.lines[0].needsTranslation, false);
    assert.equal(mixed.lines[0].needsRomanization, false);

    assert.equal(mixed.lines[1].lang, 'ja');
    assert.equal(mixed.lines[1].needsTranslation, true);
    assert.equal(mixed.lines[1].needsRomanization, true);

    assert.equal(mixed.lines[2].lang, 'id');
    assert.equal(mixed.lines[2].needsTranslation, false);
    assert.equal(mixed.lines[2].needsRomanization, false);

    assert.equal(mixed.lines[3].needsTranslation, false);
    assert.equal(mixed.lines[3].needsRomanization, false);

    assert.equal(mixed.lines[4].lang, 'ko');
    assert.equal(mixed.lines[4].needsTranslation, true);
    assert.equal(mixed.lines[4].needsRomanization, true);
  });

  it('skips noise lines, ad-libs, and protects short ambiguous lines', async () => {
    assert.equal(isNonTranslatableNoise('[Chorus]'), true);
    assert.equal(isNonTranslatableNoise('(Instrumental)'), true);
    assert.equal(isNonTranslatableNoise('Oh ooooh yeah, la la la'), true);

    // Mock chrome.i18n returning an unreliable guess on a short word
    const mockUnreliable = async () => ({
      isReliable: false,
      languages: [{ language: 'fr', percentage: 60 }]
    });

    const shortAmbiguous = await detectLineLanguage('Rina', {
      chromeDetector: mockUnreliable,
      songContext: { dominantLatinLang: 'id' }
    });
    assert.equal(shortAmbiguous.needsTranslation, false);
  });

  it('translates foreign Latin-script languages (e.g. Spanish) when chrome.i18n is reliable', async () => {
    const mockEs = async () => ({
      isReliable: true,
      languages: [{ language: 'es', percentage: 96 }]
    });

    const esLine = await detectLineLanguage('Te quiero mucho mi amor para siempre', {
      chromeDetector: mockEs
    });
    assert.equal(esLine.lang, 'es');
    assert.equal(esLine.needsRomanization, false);
    assert.equal(esLine.needsTranslation, true);
  });

  it('shouldTranslateLanguage excludes targetLang and skipLanguages', () => {
    assert.equal(shouldTranslateLanguage('en', { targetLang: 'en', skipLanguages: ['en', 'id'] }), false);
    assert.equal(shouldTranslateLanguage('id', { targetLang: 'en', skipLanguages: ['en', 'id'] }), false);
    assert.equal(shouldTranslateLanguage('ja', { targetLang: 'en', skipLanguages: ['en', 'id'] }), true);
    assert.equal(shouldTranslateLanguage('ja', { targetLang: 'ja', skipLanguages: ['en', 'id'] }), false);
  });
});
