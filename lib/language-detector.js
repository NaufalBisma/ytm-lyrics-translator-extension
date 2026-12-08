/**
 * Per-Line Lyric Language Detection Module.
 *
 * Multi-layer strategy:
 * 1. Unicode script range analysis for non-Latin scripts (Japanese, Korean, Chinese,
 *    Arabic, Cyrillic/Russian, Thai, Devanagari/Hindi, Greek, Hebrew, etc.).
 * 2. Japanese Kanji vs Chinese Hanzi disambiguation using context from other lines
 *    in the same song.
 * 3. Filtering of empty lines, punctuation, section labels ([Chorus]), and universal
 *    vocalizations/ad-libs (Oh, Yeah, La la la) to prevent false positives.
 * 4. chrome.i18n.detectLanguage integration (in the service worker) with lexical
 *    heuristic fallback to distinguish English (en), Indonesian (id), and Malay (ms)
 *    and protect short/ambiguous lines from misclassification.
 */

// === REGEX UNICODE SCRIPT RANGES ===
const SCRIPT_PATTERNS = {
  hiragana: /[\u3040-\u309F]/g,
  katakana: /[\u30A0-\u30FF\u31F0-\u31FF\uFF65-\uFF9F]/g,
  hangul: /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uD7B0-\uD7FF]/g,
  cjk: /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g,
  arabic: /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g,
  cyrillic: /[\u0400-\u04FF\u0500-\u052F\u2DE0-\u2DFF\uA640-\uA69F]/g,
  thai: /[\u0E00-\u0E7F]/g,
  devanagari: /[\u0900-\u097F\uA8E0-\uA8FF]/g,
  greek: /[\u0370-\u03FF\u1F00-\u1FFF]/g,
  hebrew: /[\u0590-\u05FF]/g,
  bengali: /[\u0980-\u09FF]/g,
  tamil: /[\u0B80-\u0BFF]/g,
  telugu: /[\u0C00-\u0C7F]/g,
  georgian: /[\u10A0-\u10FF]/g,
  armenian: /[\u0530-\u058F]/g,
  latin: /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/g
};

// Section labels or non-lyric text excluded from translation and romanization
const NON_LYRIC_PATTERN = /^(\[[^\]]+\]|\([^)]*(instrumental|music|intro|outro|chorus|verse|bridge|solo|break|interlude|pre-chorus|hook|refrain)[^)]*\)|♪+|♫+|🎵+|🎶+|\.+|…+|-+|—+|\s*)$/i;

// Universal vocalizations / ad-libs common across languages
const UNIVERSAL_VOCALIZATIONS = new Set([
  'o', 'oh', 'ooh', 'oooh', 'ooooh', 'woah', 'whoa', 'woah-oh',
  'a', 'ah', 'aah', 'aaah', 'ha', 'haa', 'haha', 'hahaha', 'huh',
  'eh', 'ey', 'hey', 'ay', 'ayy', 'ayyy', 'yo', 'yoo', 'ye', 'yea', 'yeah', 'yeh',
  'la', 'laa', 'na', 'naa', 'da', 'daa', 'ba', 'baa', 'ra', 'ma', 'pa', 'ta', 'wa', 'ya',
  'mm', 'mmm', 'mmmm', 'hm', 'hmm', 'hmmm', 'uh', 'uhh', 'um', 'umm', 'shh', 'woo', 'wooo',
  'baby', 'yeah-yeah', 'oh-oh', 'la-la', 'na-na', 'da-da', 'uh-huh', 'mhm', 'skrrt', 'brr'
]);

// Distinctive Indonesian words (especially differentiating Indonesian from Malay & English)
const INDONESIAN_STRONG_WORDS = new Set([
  'aku', 'kamu', 'nggak', 'enggak', 'gak', 'ga', 'bisa', 'banget', 'cuma', 'cuman',
  'doang', 'dong', 'sih', 'deh', 'kok', 'loh', 'nih', 'tuh', 'gue', 'gua', 'lu', 'elo',
  'bilang', 'gimana', 'sekarang', 'karena', 'tapi', 'sudah', 'udah', 'belum', 'ingin',
  'mau', 'punya', 'buat', 'kalau', 'kalo', 'saat', 'selalu', 'pernah', 'hanya',
  'tentang', 'bersama', 'dirimu', 'diriku', 'hatiku', 'hatimu', 'cintaku', 'cintamu',
  'jangan', 'biar', 'telah', 'masih', 'bukan', 'untuk', 'dengan', 'dalam', 'saja', 'aja',
  'rindu', 'kenapa', 'mengapa', 'bagaimana', 'sendiri', 'kembali', 'menunggu', 'mencintaimu',
  'merindukanmu', 'melupakanmu', 'bersamamu', 'tanpamu', 'padamu', 'untukmu', 'darimu',
  'terlalu', 'takkan', 'kuingin', 'kutahu', 'kurasa', 'kini', 'esok', 'lalu', 'namun',
  'walau', 'walaupun', 'meski', 'meskipun', 'seperti', 'bagai', 'bagaikan', 'sungguh',
  'benar', 'salah', 'semua', 'segalanya', 'selamanya', 'akhirnya', 'ternyata', 'mungkin',
  'pasti', 'percuma', 'kecewa', 'bahagia', 'terima', 'kasih', 'maaf', 'maafkan', 'tolong'
]);

// Common words shared by Indonesian & Malay (scored together with distinctive markers)
const INDONESIAN_COMMON_WORDS = new Set([
  'tidak', 'tak', 'yang', 'dan', 'atau', 'di', 'ke', 'dari', 'ini', 'itu', 'kita', 'kami',
  'dia', 'mereka', 'kau', 'ku', 'mu', 'nya', 'kan', 'akan', 'ada', 'tiada', 'jadi', 'lagi',
  'juga', 'sama', 'waktu', 'cinta', 'hati', 'pergi', 'datang', 'malam', 'hari', 'dunia',
  'hidup', 'mati', 'mata', 'jiwa', 'rasa', 'luka', 'air', 'langit', 'bintang', 'bulan',
  'hujan', 'angin', 'mimpi', 'senyum', 'tangis', 'janji', 'setia', 'sayang', 'kekasih',
  'teman', 'jalan', 'pulang', 'hilang', 'tinggal', 'diam', 'tahu', 'lihat', 'dengar',
  'ingat', 'lupa', 'jatuh', 'bangun', 'lari', 'berhenti', 'mulai', 'selesai', 'indah',
  'gelap', 'terang', 'jauh', 'dekat', 'lama', 'baru', 'satu', 'dua', 'tiga', 'bila', 'jika',
  'ketika', 'sampai', 'hingga', 'sebelum', 'sesudah', 'tanpa', 'hampir', 'lebih', 'paling',
  'sangat', 'sekali', 'memang', 'tetap', 'terus', 'perlu', 'harus', 'dapat', 'boleh', 'bawa'
]);

// Strong Malay markers (Malaysia/Brunei/Singapore) rarely used in Indonesian lyrics
const MALAY_DISTINCTIVE_WORDS = new Set([
  'awak', 'korang', 'kitorang', 'diorang', 'hang', 'cek', 'takde', 'takda', 'kerana',
  'sahaja', 'hendak', 'mahu', 'cakap', 'seronok', 'bising', 'elok', 'comel', 'baharu',
  'beritahu', 'syok', 'nak', 'kat', 'pasal', 'macam', 'pula', 'pun', 'jugak', 'saje',
  'je', 'jer', 'kot', 'tau', 'taknak', 'takleh', 'buleh', 'sejuk', 'penat', 'letih',
  'sakitnya', 'engkau', 'daku', 'diriku', 'hamba', 'patik', 'beta', 'baginda', 'tuanku',
  'mengapakah', 'bilakah', 'apakah', 'siapakah', 'tidakkah', 'bukankah', 'seandainya'
]);

// Exclusive Malay markers (1-2 occurrences strongly indicate Malay rather than Indonesian)
const MALAY_EXCLUSIVE_WORDS = new Set([
  'awak', 'korang', 'kitorang', 'diorang', 'hang', 'takde', 'takda', 'kerana',
  'sahaja', 'hendak', 'mahu', 'cakap', 'seronok', 'bising', 'baharu', 'beritahu',
  'syok', 'taknak', 'takleh', 'saje', 'jugak'
]);

// English stopwords and common lyric words
const ENGLISH_COMMON_WORDS = new Set([
  'the', 'and', 'you', 'that', 'was', 'for', 'are', 'with', 'his', 'they', 'this', 'have',
  'from', 'one', 'had', 'word', 'but', 'not', 'what', 'all', 'were', 'when', 'your', 'can',
  'said', 'there', 'use', 'each', 'which', 'she', 'how', 'their', 'will', 'other', 'about',
  'out', 'many', 'then', 'them', 'these', 'some', 'her', 'would', 'make', 'like', 'him',
  'into', 'time', 'has', 'look', 'two', 'more', 'write', 'see', 'way', 'could', 'people',
  'than', 'first', 'been', 'call', 'who', 'its', 'now', 'find', 'long', 'down', 'day',
  'did', 'get', 'come', 'made', 'may', 'part', 'love', 'know', 'just', 'want', 'need',
  'feel', 'never', 'always', 'heart', 'night', 'away', 'back', 'here', 'where', 'why',
  'should', 'take', 'give', 'think', 'say', 'our', 'only', 'over', 'still', 'every',
  'through', 'around', 'again', 'keep', 'let', 'put', 'tell', 'stay', 'leave', 'hold',
  'fall', 'break', 'dream', 'eyes', 'mind', 'soul', 'life', 'world', 'light', 'dark',
  'tonight', 'forever', 'together', 'without', 'inside', 'outside', 'before', 'after',
  'because', 'everything', 'nothing', 'something', 'someone', 'nobody', 'everybody',
  'myself', 'yourself', 'waiting', 'falling', 'running', 'crying', 'trying', 'going',
  'coming', 'looking', 'feeling', 'living', 'dying', 'loving', 'missing', 'holding',
  'don', 'won', 'can', 'didn', 'doesn', 'isn', 'aren', 'wasn', 'weren', 'haven', 'hasn',
  'couldn', 'wouldn', 'shouldn', 'ain', 'gonna', 'wanna', 'gotta', 'kinda', 'sorta',
  'cause', 'til', 'em', 'ya', 'im', 'ive', 'ill', 'youre', 'youve', 'youll', 'weve',
  'well', 'theyre', 'thats', 'theres', 'whats', 'whos', 'cant', 'dont', 'wont', 'didnt',
  'isnt', 'arent', 'aint', 'yeah', 'yes', 'no', 'please', 'sorry', 'goodbye', 'hello',
  'my', 'me', 'we', 'us', 'he', 'it', 'be', 'to', 'of', 'in', 'is', 'on', 'at', 'by',
  'as', 'or', 'if', 'so', 'up', 'do', 'go', 'am', 'an'
]);

// Distinctive English apostrophe contractions
const ENGLISH_CONTRACTION_REGEX = /\b(i'm|i've|i'll|i'd|you're|you've|you'll|you'd|we're|we've|we'll|they're|they've|they'll|he's|she's|it's|that's|there's|what's|who's|where's|don't|doesn't|didn't|won't|wouldn't|can't|couldn't|shouldn't|isn't|aren't|wasn't|weren't|haven't|hasn't|ain't|let's)\b/i;

/**
 * Counts regex matches in a string.
 */
function countMatches(text, regex) {
  const matches = text.match(regex);
  return matches ? matches.length : 0;
}

/**
 * Tokenizes Latin-script words for lexical analysis.
 */
function tokenizeLatinWords(text) {
  return text
    .toLowerCase()
    .replace(/['’`]/g, "'")
    .replace(/[^a-z'\u00C0-\u024F\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ''))
    .filter(Boolean);
}

// Fast single-pass check for whether a string contains any non-Latin script characters
const HAS_NON_LATIN_CHAR_RE = /[\u3040-\u30FF\u31F0-\u31FF\uFF65-\uFF9F\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uD7B0-\uD7FF\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\u0400-\u052F\u2DE0-\u2DFF\uA640-\uA69F\u0E00-\u0E7F\u0900-\u097F\uA8E0-\uA8FF\u0370-\u03FF\u1F00-\u1FFF\u0590-\u05FF\u0980-\u09FF\u0B80-\u0BFF\u0C00-\u0C7F\u10A0-\u10FF\u0530-\u058F]/;

/**
 * Checks whether a line contains only universal vocalizations/ad-libs or non-lyric markers.
 */
export function isNonTranslatableNoise(line) {
  const trimmed = (line || '').trim();
  if (!trimmed) return true;
  if (NON_LYRIC_PATTERN.test(trimmed)) return true;

  // Fast exit without running 16 script regexes if non-Latin characters are present
  if (HAS_NON_LATIN_CHAR_RE.test(trimmed)) return false;

  // Check if all tokens are universal vocalizations (e.g. "Oh yeah, la la la")
  const tokens = tokenizeLatinWords(trimmed);
  if (tokens.length > 0) {
    const allUniversal = tokens.every((tok) => {
      if (UNIVERSAL_VOCALIZATIONS.has(tok)) return true;
      // Handle elongated letters such as "ooooh", "aaaah", "laaaa", "naaaa", "yeeeah"
      const collapsed = tok.replace(/(.)\1+/g, '$1');
      if (UNIVERSAL_VOCALIZATIONS.has(collapsed)) return true;
      // Handle hyphenated ad-libs such as "oh-oh-oh" or "la-la-la"
      if (tok.includes('-')) {
        return tok.split('-').every((part) => {
          const c = part.replace(/(.)\1+/g, '$1');
          return !part || UNIVERSAL_VOCALIZATIONS.has(part) || UNIVERSAL_VOCALIZATIONS.has(c);
        });
      }
      return false;
    });
    if (allUniversal) return true;
  }

  return false;
}

/**
 * Analyzes Unicode script composition for a lyric line.
 */
export function analyzeScripts(text) {
  const counts = {
    hiragana: countMatches(text, SCRIPT_PATTERNS.hiragana),
    katakana: countMatches(text, SCRIPT_PATTERNS.katakana),
    hangul: countMatches(text, SCRIPT_PATTERNS.hangul),
    cjk: countMatches(text, SCRIPT_PATTERNS.cjk),
    arabic: countMatches(text, SCRIPT_PATTERNS.arabic),
    cyrillic: countMatches(text, SCRIPT_PATTERNS.cyrillic),
    thai: countMatches(text, SCRIPT_PATTERNS.thai),
    devanagari: countMatches(text, SCRIPT_PATTERNS.devanagari),
    greek: countMatches(text, SCRIPT_PATTERNS.greek),
    hebrew: countMatches(text, SCRIPT_PATTERNS.hebrew),
    bengali: countMatches(text, SCRIPT_PATTERNS.bengali),
    tamil: countMatches(text, SCRIPT_PATTERNS.tamil),
    telugu: countMatches(text, SCRIPT_PATTERNS.telugu),
    georgian: countMatches(text, SCRIPT_PATTERNS.georgian),
    armenian: countMatches(text, SCRIPT_PATTERNS.armenian),
    latin: countMatches(text, SCRIPT_PATTERNS.latin)
  };

  const nonLatinTotal =
    counts.hiragana +
    counts.katakana +
    counts.hangul +
    counts.cjk +
    counts.arabic +
    counts.cyrillic +
    counts.thai +
    counts.devanagari +
    counts.greek +
    counts.hebrew +
    counts.bengali +
    counts.tamil +
    counts.telugu +
    counts.georgian +
    counts.armenian;

  const totalLetters = nonLatinTotal + counts.latin;
  const hasNonLatin = nonLatinTotal > 0;

  return { counts, nonLatinTotal, totalLetters, hasNonLatin };
}

/**
 * Detects language based on non-Latin script ranges.
 * Returns null if the line uses Latin script only.
 */
function detectByNonLatinScript(scriptInfo, songContext = {}) {
  const { counts, hasNonLatin } = scriptInfo;
  if (!hasNonLatin) return null;

  // Japanese: contains Hiragana or Katakana
  if (counts.hiragana > 0 || counts.katakana > 0) {
    return { lang: 'ja', script: 'japanese', confidence: 0.99, reason: 'unicode-kana' };
  }

  // Korean: contains Hangul
  if (counts.hangul > 0) {
    return { lang: 'ko', script: 'hangul', confidence: 0.99, reason: 'unicode-hangul' };
  }

  // Pure CJK (Kanji vs Hanzi): disambiguate using song context when available
  if (counts.cjk > 0) {
    if (songContext.hasJapaneseKana) {
      return { lang: 'ja', script: 'japanese', confidence: 0.92, reason: 'unicode-kanji-song-context' };
    }
    return { lang: 'zh', script: 'cjk', confidence: 0.95, reason: 'unicode-cjk' };
  }

  // Other non-Latin scripts ranked by highest character count
  const otherScripts = [
    { key: 'arabic', lang: 'ar', script: 'arabic' },
    { key: 'cyrillic', lang: 'ru', script: 'cyrillic' },
    { key: 'thai', lang: 'th', script: 'thai' },
    { key: 'devanagari', lang: 'hi', script: 'devanagari' },
    { key: 'greek', lang: 'el', script: 'greek' },
    { key: 'hebrew', lang: 'he', script: 'hebrew' },
    { key: 'bengali', lang: 'bn', script: 'bengali' },
    { key: 'tamil', lang: 'ta', script: 'tamil' },
    { key: 'telugu', lang: 'te', script: 'telugu' },
    { key: 'georgian', lang: 'ka', script: 'georgian' },
    { key: 'armenian', lang: 'hy', script: 'armenian' }
  ];

  let best = null;
  for (const item of otherScripts) {
    if (counts[item.key] > 0 && (!best || counts[item.key] > best.count)) {
      best = { ...item, count: counts[item.key] };
    }
  }

  if (best) {
    return {
      lang: best.lang,
      script: best.script,
      confidence: 0.95,
      reason: `unicode-${best.script}`
    };
  }

  return null;
}

/**
 * Lexical heuristics for Latin-script lyric lines (en / id / ms).
 */
export function detectLatinHeuristics(text) {
  const words = tokenizeLatinWords(text);
  if (words.length === 0) {
    return { lang: 'und', confidence: 0, scores: { en: 0, id: 0, ms: 0 } };
  }

  let enScore = 0;
  let idStrongScore = 0;
  let idCommonScore = 0;
  let msExclusiveScore = 0;
  let msDistinctiveScore = 0;

  if (ENGLISH_CONTRACTION_REGEX.test(text)) {
    enScore += 2.5;
  }

  for (const rawWord of words) {
    const word = rawWord.replace(/'/g, '');
    if (ENGLISH_COMMON_WORDS.has(word) || ENGLISH_COMMON_WORDS.has(rawWord)) {
      enScore += 1;
    }
    if (INDONESIAN_STRONG_WORDS.has(word)) {
      idStrongScore += 1.6;
    } else if (INDONESIAN_COMMON_WORDS.has(word)) {
      idCommonScore += 1;
    }
    if (MALAY_EXCLUSIVE_WORDS.has(word)) {
      msExclusiveScore += 2.2;
    } else if (MALAY_DISTINCTIVE_WORDS.has(word)) {
      msDistinctiveScore += 1.2;
    }
  }

  const idTotal = idStrongScore + idCommonScore;
  const msTotal = msExclusiveScore + msDistinctiveScore + idCommonScore * 0.7;
  const totalWords = words.length;

  const enRatio = enScore / totalWords;
  const idRatio = idTotal / totalWords;

  // Check exclusive Malay markers first (to avoid confusion with Indonesian)
  if (msExclusiveScore >= 2.2 && msTotal > idTotal && msTotal > enScore) {
    return {
      lang: 'ms',
      confidence: Math.min(0.95, 0.65 + msExclusiveScore * 0.1),
      reason: 'heuristic-malay-exclusive',
      scores: { en: enScore, id: idTotal, ms: msTotal }
    };
  }

  // Check strong Indonesian markers
  if ((idStrongScore >= 1.6 || idTotal >= 2) && idTotal > enScore && msExclusiveScore === 0) {
    return {
      lang: 'id',
      confidence: Math.min(0.95, 0.6 + idRatio * 0.35),
      reason: 'heuristic-indonesian',
      scores: { en: enScore, id: idTotal, ms: msTotal }
    };
  }

  // Check English markers
  if (enScore >= 1 && enScore > idTotal && enScore > msTotal && (enRatio >= 0.45 || enScore >= 2)) {
    return {
      lang: 'en',
      confidence: Math.min(0.95, 0.55 + enRatio * 0.4),
      reason: 'heuristic-english',
      scores: { en: enScore, id: idTotal, ms: msTotal }
    };
  }

  // Short 1-3 word common Indonesian lines without Malay/English markers
  if (idTotal >= 1 && idTotal > enScore && msExclusiveScore === 0 && totalWords <= 3) {
    return {
      lang: 'id',
      confidence: 0.7,
      reason: 'heuristic-indonesian-short',
      scores: { en: enScore, id: idTotal, ms: msTotal }
    };
  }

  return {
    lang: 'und',
    confidence: 0,
    reason: 'heuristic-undetermined',
    scores: { en: enScore, id: idTotal, ms: msTotal }
  };
}

/**
 * Safe wrapper around chrome.i18n.detectLanguage for service workers and Node.js unit tests.
 */
async function callChromeDetectLanguage(text, customDetector) {
  if (typeof customDetector === 'function') {
    return customDetector(text);
  }
  if (typeof chrome !== 'undefined' && chrome.i18n && typeof chrome.i18n.detectLanguage === 'function') {
    return new Promise((resolve) => {
      try {
        chrome.i18n.detectLanguage(text, (result) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(result || null);
        });
      } catch (_err) {
        resolve(null);
      }
    });
  }
  return null;
}

/**
 * Normalizes language codes (e.g. "zh-CN" -> "zh", "en-US" -> "en", "in" -> "id").
 */
export function normalizeLangCode(code) {
  if (!code || typeof code !== 'string') return 'und';
  const base = code.toLowerCase().split(/[-_]/)[0];
  if (base === 'in') return 'id'; // Legacy ISO 639-1 code for Indonesian
  if (base === 'iw') return 'he'; // Legacy ISO 639-1 code for Hebrew
  return base;
}

/**
 * Builds global song-level language context across all lyric lines to help
 * disambiguate Kanji-only lines in Japanese songs and short/ambiguous Latin lines.
 */
export function buildSongLanguageContext(lines) {
  let japaneseKanaLines = 0;
  let hangulLines = 0;
  let cjkOnlyLines = 0;
  let idHeuristicLines = 0;
  let msHeuristicLines = 0;
  let enHeuristicLines = 0;

  for (const rawLine of lines) {
    const line = (rawLine || '').trim();
    if (!line || isNonTranslatableNoise(line)) continue;

    const scriptInfo = analyzeScripts(line);
    if (scriptInfo.counts.hiragana > 0 || scriptInfo.counts.katakana > 0) {
      japaneseKanaLines++;
    } else if (scriptInfo.counts.hangul > 0) {
      hangulLines++;
    } else if (scriptInfo.counts.cjk > 0) {
      cjkOnlyLines++;
    } else if (!scriptInfo.hasNonLatin) {
      const h = detectLatinHeuristics(line);
      if (h.lang === 'id') idHeuristicLines++;
      else if (h.lang === 'ms') msHeuristicLines++;
      else if (h.lang === 'en') enHeuristicLines++;
    }
  }

  let dominantLatinLang = 'und';
  if (idHeuristicLines >= 2 && idHeuristicLines > enHeuristicLines && idHeuristicLines > msHeuristicLines) {
    dominantLatinLang = 'id';
  } else if (enHeuristicLines >= 2 && enHeuristicLines > idHeuristicLines) {
    dominantLatinLang = 'en';
  } else if (msHeuristicLines >= 2 && msHeuristicLines > idHeuristicLines) {
    dominantLatinLang = 'ms';
  }

  return {
    hasJapaneseKana: japaneseKanaLines > 0,
    hasHangul: hangulLines > 0,
    hasCjkOnly: cjkOnlyLines > 0,
    dominantLatinLang
  };
}

/**
 * Determines whether a detected language should be translated based on targetLang
 * and exclusion rules (default: English & Indonesian are skipped).
 */
export function shouldTranslateLanguage(lang, options = {}) {
  const targetLang = normalizeLangCode(options.targetLang || 'en');
  const skipLanguages = new Set(
    (options.skipLanguages || ['en', 'id']).map(normalizeLangCode)
  );
  // Skip translating the target language into itself
  skipLanguages.add(targetLang);

  const normalized = normalizeLangCode(lang);
  if (!normalized || normalized === 'und') return false;
  return !skipLanguages.has(normalized);
}

/**
 * Detects language, romanization need, and translation need for a single lyric line.
 *
 * @param {string} line
 * @param {Object} [options]
 * @param {Object} [options.songContext]
 * @param {string} [options.targetLang='en']
 * @param {string[]} [options.skipLanguages=['en', 'id']]
 * @param {Function} [options.chromeDetector] - optional mock for testing
 * @returns {Promise<{
 *   text: string,
 *   lang: string,
 *   script: string,
 *   needsRomanization: boolean,
 *   needsTranslation: boolean,
 *   confidence: number,
 *   reason: string
 * }>}
 */
export async function detectLineLanguage(line, options = {}) {
  const text = (line || '').trim();
  const songContext = options.songContext || {};

  // 1. Skip empty lines, punctuation, section labels, and universal vocalizations
  if (isNonTranslatableNoise(text)) {
    return {
      text,
      lang: 'und',
      script: 'none',
      needsRomanization: false,
      needsTranslation: false,
      confidence: 1,
      reason: 'non-translatable-noise'
    };
  }

  // 2. Check non-Latin scripts (always require romanization)
  const scriptInfo = analyzeScripts(text);
  const nonLatinResult = detectByNonLatinScript(scriptInfo, songContext);

  if (nonLatinResult) {
    // Refine Cyrillic/Arabic sub-languages (e.g. Russian vs Ukrainian) via chrome.i18n when available
    let finalLang = nonLatinResult.lang;
    let finalReason = nonLatinResult.reason;
    if (nonLatinResult.script === 'cyrillic' || nonLatinResult.script === 'arabic') {
      const chromeRes = await callChromeDetectLanguage(text, options.chromeDetector);
      const top = chromeRes && chromeRes.languages && chromeRes.languages[0];
      if (top && chromeRes.isReliable && top.percentage >= 70) {
        finalLang = normalizeLangCode(top.language);
        finalReason = `${nonLatinResult.reason}+chrome-i18n`;
      }
    }

    return {
      text,
      lang: finalLang,
      script: nonLatinResult.script,
      needsRomanization: true,
      needsTranslation: shouldTranslateLanguage(finalLang, options),
      confidence: nonLatinResult.confidence,
      reason: finalReason
    };
  }

  // 3. Latin-script lines (no romanization needed)
  const words = tokenizeLatinWords(text);
  const heuristic = detectLatinHeuristics(text);

  // Return early when lexical heuristics are confident (en / id / ms)
  if (heuristic.lang !== 'und' && heuristic.confidence >= 0.7) {
    return {
      text,
      lang: heuristic.lang,
      script: 'latin',
      needsRomanization: false,
      needsTranslation: shouldTranslateLanguage(heuristic.lang, options),
      confidence: heuristic.confidence,
      reason: heuristic.reason
    };
  }

  // Call chrome.i18n.detectLanguage for other Latin-script languages (es, fr, de, it, pt, tl, vi, tr, etc.)
  const chromeRes = await callChromeDetectLanguage(text, options.chromeDetector);
  const topLang = chromeRes && chromeRes.languages && chromeRes.languages[0];
  const isShortOrAmbiguous = words.length <= 2 || text.length < 14;

  if (topLang) {
    let detected = normalizeLangCode(topLang.language);
    const pct = topLang.percentage || 0;
    const isReliable = Boolean(chromeRes.isReliable);

    // Disambiguate Indonesian vs Malay when chrome.i18n predicts 'ms' or 'id'
    if (detected === 'ms') {
      const hasMalayExclusive = words.some((w) => MALAY_EXCLUSIVE_WORDS.has(w.replace(/'/g, '')));
      if (!hasMalayExclusive && (heuristic.scores.id >= heuristic.scores.ms || songContext.dominantLatinLang === 'id')) {
        detected = 'id';
      }
    } else if (detected === 'id') {
      const hasMalayExclusive = words.some((w) => MALAY_EXCLUSIVE_WORDS.has(w.replace(/'/g, '')));
      if (hasMalayExclusive && heuristic.scores.ms > heuristic.scores.id) {
        detected = 'ms';
      }
    }

    // Protect short/ambiguous lines from unreliable foreign-language guesses
    if (isShortOrAmbiguous) {
      if (!isReliable || pct < 85) {
        const fallbackLang =
          heuristic.lang !== 'und'
            ? heuristic.lang
            : songContext.dominantLatinLang !== 'und'
              ? songContext.dominantLatinLang
              : 'und';
        return {
          text,
          lang: fallbackLang,
          script: 'latin',
          needsRomanization: false,
          needsTranslation: shouldTranslateLanguage(fallbackLang, options),
          confidence: 0.4,
          reason: 'short-ambiguous-protected'
        };
      }
    }

    // Accept longer lines when reliable or high confidence
    if (isReliable || pct >= 75) {
      return {
        text,
        lang: detected,
        script: 'latin',
        needsRomanization: false,
        needsTranslation: shouldTranslateLanguage(detected, options),
        confidence: pct / 100,
        reason: 'chrome-i18n'
      };
    }
  }

  // Fallback when chrome.i18n is unavailable or low confidence
  const fallbackLang =
    heuristic.lang !== 'und'
      ? heuristic.lang
      : isShortOrAmbiguous && songContext.dominantLatinLang !== 'und'
        ? songContext.dominantLatinLang
        : 'und';

  return {
    text,
    lang: fallbackLang,
    script: 'latin',
    needsRomanization: false,
    needsTranslation: shouldTranslateLanguage(fallbackLang, options),
    confidence: heuristic.confidence || 0.3,
    reason: fallbackLang !== 'und' ? 'fallback-context' : 'undetermined-skip'
  };
}

/**
 * Detects language collectively for all lyric lines in a song
 * (builds song-level context first, then detects per unique line).
 *
 * @param {string[]} lines
 * @param {Object} [options]
 */
export async function detectLyricsLines(lines, options = {}) {
  const songContext = buildSongLanguageContext(lines);
  const detectOpts = { ...options, songContext };
  // Deduplicate identical lines (e.g. repeated chorus lines) to minimize regex and chrome.i18n work
  const memo = new Map();
  const results = await Promise.all(
    lines.map((line) => {
      const key = (line || '').trim();
      let promise = memo.get(key);
      if (!promise) {
        promise = detectLineLanguage(line, detectOpts);
        memo.set(key, promise);
      }
      return promise;
    })
  );
  return {
    songContext,
    lines: results
  };
}
