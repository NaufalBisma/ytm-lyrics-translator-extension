/**
 * Local Devanagari transliterator (Hindi, Marathi, Nepali, Sanskrit)
 * handling inherent vowels (schwa), matras, halant (virama), nukta, and anusvara
 * for natural lyric readability (e.g. "नमस्ते दुनिया" -> "namaste duniya").
 */

const VOWELS = {
  अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo',
  ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', अॅ: 'a'
};

const MATRAS = {
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u',
  'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au',
  'ॉ': 'o', 'ॅ': 'e'
};

const CONSONANTS = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'ng',
  च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'ny',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm',
  य: 'y', र: 'r', ल: 'l', व: 'v',
  श: 'sh', ष: 'sh', स: 's', ह: 'h', ळ: 'l',
  क़: 'q', ख़: 'kh', ग़: 'gh', ज़: 'z', ड़: 'r', ढ़: 'rh', फ़: 'f'
};

const NUKTA_MAP = {
  क: 'q', ख: 'kh', ग: 'gh', ज: 'z', ड: 'r', ढ: 'rh', फ: 'f'
};

const HALANT = '्';
const NUKTA = '़';
const MODIFIERS = {
  'ं': 'n',
  'ँ': 'n',
  'ः': 'h',
  '।': '.',
  '॥': '.'
};

function isWordBoundary(ch) {
  return !ch || /[\s.,!?;:'"()\[\]{}\-—–…।॥]/.test(ch);
}

/**
 * Converts Devanagari text into natural Latin transliteration for song lyrics.
 * @param {string} text
 * @returns {string}
 */
export function romanizeDevanagari(text) {
  if (!text) return '';
  let out = '';
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    if (VOWELS[ch]) {
      out += VOWELS[ch];
      i += 1;
      continue;
    }

    if (CONSONANTS[ch]) {
      let base = CONSONANTS[ch];
      let nextIdx = i + 1;

      // Handle nukta (e.g. ज + ़ = z, फ + ़ = f)
      if (text[nextIdx] === NUKTA && NUKTA_MAP[ch]) {
        base = NUKTA_MAP[ch];
        nextIdx += 1;
      }

      const next = text[nextIdx];
      if (next === HALANT) {
        // Virama / dead consonant (conjunct or word-final consonant)
        out += base;
        i = nextIdx + 1;
      } else if (MATRAS[next]) {
        // Consonant + vowel sign (matra)
        out += base + MATRAS[next];
        i = nextIdx + 1;
      } else if (isWordBoundary(next)) {
        // Word-final schwa deletion in Hindi (e.g. तुम -> tum, प्यार -> pyar)
        out += base;
        i = nextIdx;
      } else {
        // Inherent 'a' vowel
        out += base + 'a';
        i = nextIdx;
      }
      continue;
    }

    if (MODIFIERS[ch]) {
      out += MODIFIERS[ch];
      i += 1;
      continue;
    }

    if (MATRAS[ch]) {
      out += MATRAS[ch];
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out.replace(/\s+/g, ' ').trim();
}
