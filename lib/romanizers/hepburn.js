/**
 * Kana (Hiragana & Katakana) -> Modified Hepburn Romanization converter,
 * plus formatter for Kuromoji morphological tokens (Kanji + Kana -> spaced Hepburn).
 *
 * Song-lyric features:
 * - Contextual particle readings (は -> wa, へ -> e, を -> o) using Kuromoji POS tags.
 * - Handles sokuon (っ/ッ -> geminate consonant, c -> tch), n' before vowels/y,
 *   and Katakana long vowel mark (ー).
 * - Preserves Latin text, digits, and punctuation in mixed lines (J-Pop + English).
 */

const KANA_DIGRAPHS = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho',
  にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo',
  りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  じゃ: 'ja', じゅ: 'ju', じょ: 'jo',
  びゃ: 'bya', びゅ: 'byu', びょ: 'byo',
  ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
  ぢゃ: 'ja', ぢゅ: 'ju', ぢょ: 'jo',
  // Modern loanword combinations (common in J-Pop Katakana lyrics)
  ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo', ふゅ: 'fyu',
  てぃ: 'ti', でぃ: 'di', とぅ: 'tu', どぅ: 'du',
  ちぇ: 'che', しぇ: 'she', じぇ: 'je',
  うぃ: 'wi', うぇ: 'we', うぉ: 'wo',
  ゔぁ: 'va', ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo', ゔゅ: 'vyu',
  つぁ: 'tsa', つぃ: 'tsi', つぇ: 'tse', つぉ: 'tso',
  くぁ: 'kwa', くぃ: 'kwi', くぇ: 'kwe', くぉ: 'kwo',
  ぐぁ: 'gwa', てゅ: 'tyu', でゅ: 'dyu'
};

const KANA_MONOGRAPHS = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', ゐ: 'i', ゑ: 'e', を: 'o', ん: 'n',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ゔ: 'vu',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
  ゃ: 'ya', ゅ: 'yu', ょ: 'yo', ゎ: 'wa',
  '、': ', ', '。': '. ', '・': ' ', '「': '"', '」': '"', '『': '"', '』': '"',
  '！': '!', '？': '?', '（': '(', '）': ')', '　': ' ', '〜': '~', '～': '~'
};

const MACRON_MAP = {
  a: 'ā',
  i: 'ī',
  u: 'ū',
  e: 'ē',
  o: 'ō'
};

/**
 * Converts Katakana characters to Hiragana (preserving the long vowel mark ー).
 */
export function katakanaToHiragana(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    // Full-width Katakana: U+30A1..U+30F6 -> Hiragana U+3041..U+3096
    if (code >= 0x30a1 && code <= 0x30f6) {
      out += String.fromCharCode(code - 0x60);
    } else {
      out += str[i];
    }
  }
  return out;
}

/**
 * Converts Kana (Hiragana/Katakana) text to Modified Hepburn romanization.
 * @param {string} input
 * @param {{ useMacrons?: boolean }} [options]
 * @returns {string}
 */
export function kanaToHepburn(input, options = {}) {
  if (!input) return '';
  const useMacrons = options.useMacrons ?? true;
  const hira = katakanaToHiragana(input);
  let out = '';
  let i = 0;

  while (i < hira.length) {
    const ch = hira[i];

    // Sokuon (っ): doubles the following consonant
    if (ch === 'っ') {
      const nextPair = hira.slice(i + 1, i + 3);
      const nextRom = KANA_DIGRAPHS[nextPair] || KANA_MONOGRAPHS[hira[i + 1]] || '';
      if (nextRom && /^[bcdfghjklmnpqrstvwxyz]/.test(nextRom)) {
        out += nextRom.startsWith('ch') ? 't' : nextRom[0];
      }
      i += 1;
      continue;
    }

    // Katakana long vowel mark (ー)
    if (ch === 'ー') {
      if (out.length > 0) {
        const lastChar = out[out.length - 1];
        if (useMacrons && MACRON_MAP[lastChar]) {
          out = out.slice(0, -1) + MACRON_MAP[lastChar];
        } else if (/[aeiou]/.test(lastChar)) {
          out += lastChar;
        }
      }
      i += 1;
      continue;
    }

    // Check 2-character kana digraphs first
    if (i + 1 < hira.length) {
      const pair = hira[i] + hira[i + 1];
      if (KANA_DIGRAPHS[pair]) {
        out += KANA_DIGRAPHS[pair];
        i += 2;
        continue;
      }
    }

    // Syllabic ん before a vowel or y -> add apostrophe (n')
    if (ch === 'ん') {
      const nextPair = hira.slice(i + 1, i + 3);
      const nextRom = KANA_DIGRAPHS[nextPair] || KANA_MONOGRAPHS[hira[i + 1]] || '';
      if (nextRom && /^[aeiouy]/.test(nextRom)) {
        out += "n'";
      } else {
        out += 'n';
      }
      i += 1;
      continue;
    }

    if (KANA_MONOGRAPHS[ch] !== undefined) {
      out += KANA_MONOGRAPHS[ch];
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

const HAS_JP_CHAR_RE = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;
const PUNCT_NO_SPACE_BEFORE = /^[.,!?;:)'"\]}、。！？）」』…~～]+$/;
const PUNCT_NO_SPACE_AFTER = /^[('"\[{（「『]+$/;

/**
 * Converts Kuromoji token output into naturally spaced Modified Hepburn text.
 * @param {Array<{ surface_form: string, reading?: string, pos?: string, pos_detail_1?: string }>} tokens
 * @returns {string}
 */
export function kuromojiTokensToHepburn(tokens) {
  if (!Array.isArray(tokens) || tokens.length === 0) return '';

  const parts = [];
  let prevWasOpenPunct = false;
  let prevWasWord = false;
  let pendingSpace = false;

  for (const token of tokens) {
    const surface = token.surface_form || '';
    if (!surface || /^\s+$/.test(surface)) {
      if (parts.length > 0 && !prevWasOpenPunct) {
        pendingSpace = true;
      }
      prevWasWord = false;
      continue;
    }

    // Punctuation handling
    if (PUNCT_NO_SPACE_BEFORE.test(surface)) {
      const converted = kanaToHepburn(surface).trim();
      parts.push(converted || surface);
      prevWasWord = false;
      prevWasOpenPunct = false;
      pendingSpace = false;
      continue;
    }
    if (PUNCT_NO_SPACE_AFTER.test(surface)) {
      if (prevWasWord || pendingSpace) parts.push(' ');
      parts.push(kanaToHepburn(surface).trim() || surface);
      prevWasOpenPunct = true;
      prevWasWord = false;
      pendingSpace = false;
      continue;
    }

    let rom = '';
    if (!HAS_JP_CHAR_RE.test(surface)) {
      // Preserve Latin words and numbers as-is
      rom = surface;
    } else if (token.pos === '助詞' && surface === 'は') {
      rom = 'wa';
    } else if (token.pos === '助詞' && surface === 'へ') {
      rom = 'e';
    } else if (token.pos === '助詞' && surface === 'を') {
      rom = 'o';
    } else if (token.reading && token.reading !== '*') {
      rom = kanaToHepburn(token.reading);
    } else {
      rom = kanaToHepburn(surface);
    }

    rom = rom.trim();
    if (!rom) continue;

    // Attach common auxiliary/verb suffixes to the preceding word, otherwise add a space
    const isAuxOrSuffix =
      token.pos === '助動詞' ||
      token.pos_detail_1 === '接尾' ||
      token.pos_detail_1 === '非自立';

    if (parts.length > 0 && (prevWasWord || pendingSpace) && !prevWasOpenPunct) {
      if (!pendingSpace && isAuxOrSuffix && (surface === 'た' || surface === 'て' || surface === 'てる' || surface === 'ない' || surface === 'ます' || surface === 'ん')) {
        parts.push(rom);
      } else {
        parts.push(' ', rom);
      }
    } else {
      parts.push(rom);
    }

    prevWasWord = true;
    prevWasOpenPunct = false;
    pendingSpace = false;
  }

  return parts.join('').replace(/\s+/g, ' ').replace(/\s+([.,!?;:)])/g, '$1').trim();
}
