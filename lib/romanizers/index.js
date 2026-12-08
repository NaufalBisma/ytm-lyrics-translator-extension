/**
 * Local Offline Romanization Module (100% bundled in the extension).
 *
 * Romanization standards per language/script:
 * - Japanese (ja): Modified Hepburn (local Kuromoji morphology for Kanji + Kana).
 * - Korean (ko): Revised Romanization of Korean (`hangul-romanization`).
 * - Mandarin Chinese (zh): Hanyu Pinyin with tone marks (`pinyin-pro`).
 * - Arabic (ar), Russian/Cyrillic (ru, uk, ...), Thai (th), Hindi/Devanagari (hi),
 *   Greek (el), Hebrew (he), etc.: local transliteration (`devanagari.js` + `transliteration`).
 */

import { pinyin, convertHangul, transliterate } from '../vendor/romanizers-bundle.js';
import { kanaToHepburn, kuromojiTokensToHepburn } from './hepburn.js';
import { romanizeDevanagari } from './devanagari.js';
import { getJapaneseTokenizer } from './kuromoji-mv3-loader.js';

const HAS_KANJI_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/;
const HAS_NON_LATIN_RE = /[^\u0000-\u024F\u1E00-\u1EFF\s\d.,!?;:'"()\[\]{}\-—–…♪♫🎵🎶~～/\\@#$%^&*_+=<>|`]/;

/**
 * Normalizes spacing and punctuation in romanized output.
 */
function cleanRomanizedOutput(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:)])/g, '$1')
    .replace(/([(])\s+/g, '$1')
    .trim();
}

/**
 * Japanese -> Modified Hepburn romanization.
 * Uses local Kuromoji tokenizer for accurate Kanji readings, particles (は->wa, へ->e, を->o),
 * and natural word spacing.
 */
export async function romanizeJapanese(text) {
  try {
    const tokenizer = await getJapaneseTokenizer();
    const tokens = tokenizer.tokenize(text);
    const hepburn = kuromojiTokensToHepburn(tokens);
    if (hepburn) return cleanRomanizedOutput(hepburn);
  } catch (err) {
    console.debug('[YTML] Kuromoji load failed, falling back to Kana Hepburn:', err?.message || err);
  }

  // Fallback when dictionary is unavailable: direct kana conversion (+ transliterate for any remaining Kanji)
  const kanaConverted = kanaToHepburn(text);
  if (HAS_KANJI_RE.test(kanaConverted)) {
    return cleanRomanizedOutput(transliterate(kanaConverted));
  }
  return cleanRomanizedOutput(kanaConverted);
}

/**
 * Korean -> Revised Romanization of Korean.
 */
export function romanizeKorean(text) {
  const converted = convertHangul(text);
  return cleanRomanizedOutput(converted);
}

/**
 * Mandarin Chinese -> Hanyu Pinyin (with standard tone marks).
 */
export function romanizeChinese(text) {
  const converted = pinyin(text, {
    toneType: 'symbol',
    nonZh: 'consecutive',
    v: false
  });
  return cleanRomanizedOutput(converted);
}

const HAS_DEVANAGARI_RE = /[\u0900-\u097F]/;

/**
 * Local transliteration for other non-Latin scripts (Arabic, Cyrillic, Thai,
 * Devanagari/Hindi, Greek, Hebrew, Bengali, Tamil, etc.).
 */
export function romanizeGenericNonLatin(text) {
  if (HAS_DEVANAGARI_RE.test(text)) {
    return cleanRomanizedOutput(romanizeDevanagari(text));
  }
  const converted = transliterate(text);
  return cleanRomanizedOutput(converted);
}

/**
 * Romanizes a single lyric line based on its detected language and script.
 * Returns null if the line uses Latin script or the result is identical to the input.
 *
 * @param {string} text
 * @param {{ lang?: string, script?: string, needsRomanization?: boolean }} [meta]
 * @returns {Promise<string|null>}
 */
export async function romanizeLine(text, meta = {}) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;

  if (meta.needsRomanization === false) return null;
  if (!meta.needsRomanization && !HAS_NON_LATIN_RE.test(trimmed)) return null;

  const lang = (meta.lang || '').toLowerCase();
  const script = (meta.script || '').toLowerCase();

  let result = '';

  if (lang === 'ja' || script === 'japanese') {
    result = await romanizeJapanese(trimmed);
  } else if (lang === 'ko' || script === 'hangul') {
    result = romanizeKorean(trimmed);
  } else if (lang === 'zh' || script === 'cjk') {
    result = romanizeChinese(trimmed);
  } else {
    result = romanizeGenericNonLatin(trimmed);
  }

  if (!result || result.toLowerCase() === trimmed.toLowerCase()) {
    return null;
  }

  return result;
}

/**
 * Romanizes all detected lyric lines locally with deduplication for repeated chorus lines.
 *
 * @param {Array<{ text: string, lang: string, script: string, needsRomanization: boolean }>} detectedLines
 * @returns {Promise<Map<string, string>>} Map of original text -> romanized output
 */
export async function romanizeSongLines(detectedLines) {
  const map = new Map();
  if (!Array.isArray(detectedLines) || detectedLines.length === 0) return map;

  // Deduplicate by (text + lang) to avoid re-processing repeated chorus lines
  const seen = new Map();
  for (const item of detectedLines) {
    if (!item?.needsRomanization || !item.text) continue;
    const key = `${item.lang || 'und'}\u0000${item.text}`;
    if (!seen.has(key)) {
      seen.set(key, item);
    }
  }

  for (const item of seen.values()) {
    const rom = await romanizeLine(item.text, item);
    if (rom) {
      map.set(item.text, rom);
    }
  }

  return map;
}
