import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { kanaToHepburn } from '../lib/romanizers/hepburn.js';
import {
  romanizeJapanese,
  romanizeKorean,
  romanizeChinese,
  romanizeGenericNonLatin,
  romanizeLine,
  romanizeSongLines
} from '../lib/romanizers/index.js';
import { detectLyricsLines } from '../lib/language-detector.js';

describe('Local Romanizers (100% Offline Bundle)', () => {
  it('kanaToHepburn converts Hiragana and Katakana to Modified Hepburn', () => {
    assert.equal(kanaToHepburn('ありがとう'), 'arigatou');
    assert.equal(kanaToHepburn('マッチ'), 'matchi');
    assert.equal(kanaToHepburn('こんや'), "kon'ya");
    assert.equal(kanaToHepburn('コーヒー'), 'kōhī');
  });

  it('romanizeJapanese reads Kanji, Kana, and particles (は->wa, を->o) locally via Kuromoji', async () => {
    const rom1 = await romanizeJapanese('君のことが好きだよ');
    assert.ok(rom1.includes('kimi'), `Expected 'kimi', got: ${rom1}`);
    assert.ok(rom1.includes('suki'), `Expected 'suki', got: ${rom1}`);

    const rom2 = await romanizeJapanese('私は夜に駆ける');
    assert.ok(rom2.includes('watashi wa'), `Particle は should read as 'wa', got: ${rom2}`);
    assert.ok(rom2.includes('yoru'), `Expected 'yoru', got: ${rom2}`);

    // Mixed J-Pop + English line preserves Latin words
    const rom3 = await romanizeJapanese('Baby 君が好き');
    assert.ok(rom3.startsWith('Baby '), `Expected to preserve 'Baby ', got: ${rom3}`);
  });

  it('romanizeKorean uses Revised Romanization of Korean', () => {
    const rom = romanizeKorean('사랑해 너를 기억해');
    assert.equal(rom.toLowerCase(), 'saranghae neoreul gieokhae');
  });

  it('romanizeChinese uses Hanyu Pinyin with tone marks', () => {
    const rom = romanizeChinese('月亮代表我的心');
    assert.ok(rom.includes('yuè'), `Expected Pinyin 'yuè', got: ${rom}`);
    assert.ok(rom.includes('xīn'), `Expected Pinyin 'xīn', got: ${rom}`);
  });

  it('romanizeGenericNonLatin transliterates Russian, Arabic, Thai, and Hindi locally', () => {
    const ru = romanizeGenericNonLatin('Привет мир');
    assert.ok(/privet/i.test(ru), `Russian failed: ${ru}`);

    const ar = romanizeGenericNonLatin('مرحبا بالعالم');
    assert.ok(/^[A-Za-z0-9\s\u00C0-\u024F'".,!?-]+$/.test(ar) && ar.length > 3, `Arabic failed: ${ar}`);

    const th = romanizeGenericNonLatin('สวัสดีครับ');
    assert.ok(/^[A-Za-z0-9\s\u00C0-\u024F'".,!?-]+$/.test(th) && th.length > 3, `Thai failed: ${th}`);

    const hi = romanizeGenericNonLatin('नमस्ते दुनिया');
    assert.ok(/namaste/i.test(hi), `Hindi failed: ${hi}`);
  });

  it('romanizeLine returns null for Latin-script lyrics (English/Indonesian)', async () => {
    assert.equal(await romanizeLine('I love you forever', { lang: 'en', needsRomanization: false }), null);
    assert.equal(await romanizeLine('Aku selalu rindu padamu', { lang: 'id', needsRomanization: false }), null);
  });

  it('romanizeSongLines processes mixed-language tracks and deduplicates repeated lines', async () => {
    const detected = await detectLyricsLines([
      'Baby I love you',
      '君のことが好きだよ',
      'Aku selalu menunggumu',
      '사랑해',
      '君のことが好きだよ'
    ]);

    const romMap = await romanizeSongLines(detected.lines);
    assert.equal(romMap.has('Baby I love you'), false);
    assert.equal(romMap.has('Aku selalu menunggumu'), false);
    assert.ok(romMap.get('君のことが好きだよ')?.includes('kimi'));
    assert.equal(romMap.get('사랑해')?.toLowerCase(), 'saranghae');
  });
});
