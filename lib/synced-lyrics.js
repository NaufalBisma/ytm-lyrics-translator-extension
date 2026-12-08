/**
 * Multi-Source Synced & Plain Lyrics Resolver.
 *
 * Fetches lyrics across multiple public providers in waterfall order when
 * YouTube Music has no lyrics, only static lyrics, or the Lyrics tab is closed:
 *
 * === Synced Sources (Live Sync) ===
 * 1. LRCLIB (https://lrclib.net) — Tidal/Spotify/community (.lrc + plain).
 * 2. LyricsPlus Multi-Provider API — Apple Music -> Musixmatch -> Spotify -> LyricsPlus.
 * 3. Better Lyrics TTML API — Apple Music TTML/LRC (strong for CJK & global pop).
 * 4. NetEase Cloud Music — Asian & Indonesian pop catalog (.lrc).
 * 5. YouTube Video Captions (timedtext) — manual CC tracks from the YouTube Music video itself
 *    (effective for indie and local Indonesian tracks unavailable elsewhere).
 *
 * === Plain Lyrics Fallback Sources (when missing in YTM & no synced version found) ===
 * 6. LRCLIB / LyricsPlus Plain Lyrics.
 * 7. Genius (large global & indie lyrics community).
 * 8. KapanLagi Lirik (Indonesian lyrics archive: pop, classic bands, nostalgia, dangdut).
 * 9. Lyrics.ovh (classic last-resort fallback).
 *
 * All results are cached locally in chrome.storage.local (key: `ytml_lrc:<hash>`).
 */

const LYRICSPLUS_MIRRORS = [
  'https://lyricsplus.prjktla.workers.dev/v2/lyrics/get',
  'https://lyricsplus.binimum.org/v2/lyrics/get'
];
const LRCLIB_GET_URL = 'https://lrclib.net/api/get';
const LRCLIB_SEARCH_URL = 'https://lrclib.net/api/search';
const BETTER_LYRICS_URL = 'https://lyrics-api.boidu.dev/getLyrics';
const NETEASE_SEARCH_URL = 'https://music.163.com/api/search/get/web';
const NETEASE_LYRIC_URL = 'https://music.163.com/api/song/lyric';
const YOUTUBE_TIMEDTEXT_URL = 'https://www.youtube.com/api/timedtext';
const GENIUS_SEARCH_URL = 'https://genius.com/api/search/multi';
const KAPANLAGI_BASE_URL = 'https://lirik.kapanlagi.com/artis';
const LYRICS_OVH_URL = 'https://api.lyrics.ovh/v1';

export const LRC_CACHE_PREFIX = 'ytml_lrc:';
const LRC_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const NOT_FOUND_TTL_MS = 24 * 60 * 60 * 1000; // 1 day for negative cache entries
const MAX_LRC_CACHE_ENTRIES = 300;
const PROVIDER_TIMEOUT_MS = 4500;

const LRC_TIME_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

/**
 * Cleans YouTube Music track titles & bylines for higher lyrics API match rates.
 *
 * @param {string} rawTitle
 * @param {string} rawByline
 * @returns {{ title: string, artist: string, album: string }}
 */
export function cleanTrackMeta(rawTitle, rawByline) {
  let title = String(rawTitle || '').trim();
  title = title
    .replace(/\s*[\(\[](?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|lyrics?|mv|m\/v|hd|4k|audio|visualizer|live\s*performance|video\s*klip|lirik)[\)\]]/gi, '')
    .replace(/\s*[\(\[](?:feat\.?|ft\.?)\s+[^\)\]]+[\)\]]/gi, '')
    .replace(/\s+(?:feat\.?|ft\.?)\s+.+$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  const bylineParts = String(rawByline || '')
    .split(/[•·|]/)
    .map((p) => p.trim())
    .filter(Boolean);

  let artist = bylineParts[0] || '';
  artist = artist.replace(/\s*-\s*Topic$/i, '').trim();

  let album = '';
  if (bylineParts.length >= 2 && !/^\d{4}$/.test(bylineParts[1]) && !/views|plays|ditonton|kali/i.test(bylineParts[1])) {
    album = bylineParts[1];
  }

  // Handle "Artist - Song Title" format common on YouTube MV / label uploads
  const dashSplit = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashSplit) {
    const leftArtist = dashSplit[1].trim();
    const rightTitle = dashSplit[2].trim();
    const bylineLooksLikeChannel =
      !artist ||
      /views|ditonton|official|music|records|entertainment|musik|indo|vevo|channel|tv/i.test(artist) ||
      bylineParts.some((p) => /views|ditonton/i.test(p));
    if (leftArtist.length >= 2 && rightTitle.length >= 2 && bylineLooksLikeChannel) {
      artist = leftArtist;
      title = rightTitle;
    }
  }

  return { title, artist, album };
}

/**
 * Normalizes strings into tokens for fuzzy cross-provider track matching.
 */
function normalizeMatchTokens(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af\u0600-\u06ff\u0400-\u04ff\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Verifies that a community search candidate matches the currently playing track
 * and artist (preventing wrong-song lyrics).
 */
export function isReasonableTrackMatch(queryTitle, queryArtist, candTitle, candArtist) {
  const qTitleTokens = normalizeMatchTokens(queryTitle);
  const cTitleTokens = new Set(normalizeMatchTokens(candTitle));
  if (qTitleTokens.length === 0 || cTitleTokens.size === 0) return false;

  const titleOverlap = qTitleTokens.filter((t) => cTitleTokens.has(t)).length;
  const titleRatio = titleOverlap / qTitleTokens.length;
  if (titleRatio < 0.6) return false;

  if (queryArtist) {
    const qArtistTokens = normalizeMatchTokens(queryArtist);
    const cArtistTokens = new Set(normalizeMatchTokens(candArtist));
    if (qArtistTokens.length > 0 && cArtistTokens.size > 0) {
      const artistOverlap = qArtistTokens.some((t) => cArtistTokens.has(t));
      if (!artistOverlap) return false;
    }
  }

  return true;
}

/**
 * Generates a URL slug (used for KapanLagi Lirik lookups).
 */
export function toUrlSlug(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, 'dan')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Parses LRC text into a sorted `{ time: number, text: string }[]` array.
 */
export function parseLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];

  const entries = [];
  const rawLines = lrcText.replace(/\r\n/g, '\n').split('\n');

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const times = [];
    LRC_TIME_TAG_RE.lastIndex = 0;
    let match;
    while ((match = LRC_TIME_TAG_RE.exec(trimmed)) !== null) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseInt(match[2], 10);
      const fracRaw = match[3] || '0';
      const fracSeconds =
        fracRaw.length === 1
          ? parseInt(fracRaw, 10) / 10
          : fracRaw.length === 2
            ? parseInt(fracRaw, 10) / 100
            : parseInt(fracRaw.slice(0, 3), 10) / 1000;

      const totalSec = minutes * 60 + seconds + fracSeconds;
      if (Number.isFinite(totalSec)) {
        times.push(Math.round(totalSec * 1000) / 1000);
      }
    }

    if (times.length === 0) continue;

    const text = trimmed
      .replace(LRC_TIME_TAG_RE, '')
      .replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '')
      .trim();

    if (!text) continue;

    // Skip NetEase composer/credit header lines (e.g. "作词 : ...", "作曲 : ...")
    if (/^(作词|作曲|编曲|制作人|混音|词|曲)\s*[:：]/.test(text)) continue;

    for (const time of times) {
      entries.push({ time, text });
    }
  }

  entries.sort((a, b) => a.time - b.time);
  return entries;
}

/**
 * Converts TTML timestamps (`HH:MM:SS.mmm`, `MM:SS.mmm`, or `12.34s`) to seconds.
 */
export function parseTtmlTimestamp(raw) {
  if (!raw || typeof raw !== 'string') return NaN;
  const s = raw.trim();
  if (/^\d+(?:\.\d+)?s$/i.test(s)) {
    return parseFloat(s.slice(0, -1));
  }
  const parts = s.split(':').map((p) => parseFloat(p));
  if (parts.some((n) => !Number.isFinite(n))) return NaN;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return NaN;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Parses Apple Music / Better Lyrics XML TTML into `{ time: number, text: string }[]`.
 */
export function parseTtml(ttmlXml) {
  if (!ttmlXml || typeof ttmlXml !== 'string') return [];

  const entries = [];
  const pTagRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  let match;

  while ((match = pTagRe.exec(ttmlXml)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';
    const beginMatch = attrs.match(/\bbegin\s*=\s*["']([^"']+)["']/i);
    if (!beginMatch) continue;

    const time = parseTtmlTimestamp(beginMatch[1]);
    if (!Number.isFinite(time)) continue;

    const cleanedInner = inner
      .replace(/<span\b[^>]*ttm:role\s*=\s*["'](?:x-translation|x-roman)["'][^>]*>[\s\S]*?<\/span>/gi, '')
      .replace(/<[^>]+>/g, ' ');
    const text = decodeHtmlEntities(cleanedInner).replace(/\s+/g, ' ').trim();

    if (text) {
      entries.push({ time: Math.round(time * 1000) / 1000, text });
    }
  }

  entries.sort((a, b) => a.time - b.time);
  return entries;
}

/**
 * Parses YouTube `timedtext` XML (`<text start="..." dur="...">`) into timed lines.
 */
export function parseYouTubeTimedTextXml(xml) {
  if (!xml || typeof xml !== 'string') return [];

  const entries = [];
  const textTagRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let match;

  while ((match = textTagRe.exec(xml)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';
    const startMatch = attrs.match(/\bstart\s*=\s*["']([^"']+)["']/i);
    if (!startMatch) continue;

    const time = parseFloat(startMatch[1]);
    if (!Number.isFinite(time) || time < 0) continue;

    const text = decodeHtmlEntities(inner)
      .replace(/<[^>]+>/g, ' ')
      .replace(/\r?\n/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (text) {
      entries.push({ time: Math.round(time * 1000) / 1000, text });
    }
  }

  entries.sort((a, b) => a.time - b.time);
  return entries;
}

/**
 * Extracts clean lyrics from Genius page HTML (`data-lyrics-container="true"`).
 */
export function parseGeniusHtmlLyrics(html) {
  if (!html || typeof html !== 'string') return [];

  const blocks = [];
  const markerRe = /<div\b[^>]*data-lyrics-container\s*=\s*["']true["'][^>]*>/gi;
  let match;

  while ((match = markerRe.exec(html)) !== null) {
    // Find balanced closing </div> from container start
    let pos = match.index + match[0].length;
    let depth = 1;
    const tagRe = /<\/?div\b[^>]*>/gi;
    tagRe.lastIndex = pos;

    let endIdx = -1;
    let tagMatch;
    while ((tagMatch = tagRe.exec(html)) !== null) {
      if (tagMatch[0].startsWith('</')) {
        depth--;
        if (depth === 0) {
          endIdx = tagMatch.index;
          break;
        }
      } else if (!tagMatch[0].endsWith('/>')) {
        depth++;
      }
    }

    if (endIdx > pos) {
      blocks.push(html.slice(pos, endIdx));
    }
  }

  if (blocks.length === 0) return [];

  const rawText = blocks
    .map((block) =>
      block
        // Strip Genius contributor headers embedded inside the container
        .replace(/<div\b[^>]*data-exclude-from-selection\s*=\s*["']true["'][^>]*>[\s\S]*?<\/div>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(?:p|div)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
    )
    .join('\n');

  const lines = decodeHtmlEntities(rawText)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim());

  // Trim leading and trailing empty lines
  while (lines.length > 0 && !lines[0]) lines.shift();
  while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();

  return lines;
}

/**
 * Extracts clean lyrics from KapanLagi Lirik HTML (`lirik.kapanlagi.com`).
 */
export function parseKapanLagiHtmlLyrics(html) {
  if (!html || typeof html !== 'string') return [];

  // Format 1: <span class="lirik_line">...</span>
  const spanMatches = [];
  const spanRe = /<span\b[^>]*class\s*=\s*["'][^"']*lirik_line[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi;
  let m;
  while ((m = spanRe.exec(html)) !== null) {
    const cleaned = decodeHtmlEntities(m[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) spanMatches.push(cleaned);
  }
  if (spanMatches.length >= 4) {
    return spanMatches;
  }

  // Format 2: <div class="col-lirik"> or <div id="lirik">
  const divMatch = html.match(
    /<div\b[^>]*(?:class\s*=\s*["'][^"']*(?:col-lirik|lirik-body|lyrics-body)[^"']*["']|id\s*=\s*["']lirik["'])[^>]*>([\s\S]*?)<\/div>/i
  );
  if (divMatch) {
    const text = decodeHtmlEntities(
      divMatch[1]
        .replace(/<script\b[\s\S]*?<\/script>/gi, '')
        .replace(/<style\b[\s\S]*?<\/style>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n\n')
        .replace(/<[^>]+>/g, '')
    );
    const lines = text
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter((l) => !/^lirik lagu /i.test(l));

    while (lines.length > 0 && !lines[0]) lines.shift();
    while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();
    if (lines.filter(Boolean).length >= 4) {
      return lines;
    }
  }

  return [];
}

/**
 * Parses LyricsPlus API JSON responses (Apple Music / Musixmatch / Spotify).
 */
export function parseLyricsPlusResponse(data) {
  if (!data || data.error || !Array.isArray(data.lyrics) || data.lyrics.length === 0) {
    return null;
  }

  const rawProvider =
    data.metadata?.source || data.provider || data.source || 'LyricsPlus';
  const sourceLabel = formatSourceLabel(rawProvider);

  const timedLines = [];
  const plainLines = [];

  for (const item of data.lyrics) {
    const text = String(item?.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;

    plainLines.push(text);

    const rawTime =
      typeof item.time === 'number'
        ? item.time
        : typeof item.startTime === 'number'
          ? item.startTime
          : NaN;

    if (Number.isFinite(rawTime) && rawTime >= 0) {
      const sec = rawTime > 1000 || data.type === 'WORD' || data.type === 'LINE' || data.syncType
        ? rawTime / 1000
        : rawTime;
      timedLines.push({ time: Math.round(sec * 1000) / 1000, text });
    }
  }

  const hasRealTimestamps =
    timedLines.length > 0 && timedLines.some((l) => l.time > 0);

  if (hasRealTimestamps) {
    timedLines.sort((a, b) => a.time - b.time);
    return {
      found: true,
      synced: true,
      source: sourceLabel,
      timedLines,
      plainLines: timedLines.map((l) => l.text)
    };
  }

  if (plainLines.length > 0) {
    return {
      found: true,
      synced: false,
      source: sourceLabel,
      timedLines: [],
      plainLines
    };
  }

  return null;
}

/**
 * Formats provider identifiers into user-friendly labels.
 */
export function formatSourceLabel(raw) {
  const lower = String(raw || '').toLowerCase();
  if (lower.includes('apple')) return 'Apple Music';
  if (lower.includes('spotify')) return 'Spotify';
  if (lower.includes('musixmatch')) return 'Musixmatch';
  if (lower.includes('tidal')) return 'Tidal';
  if (lower.includes('lrclib')) return 'LRCLIB';
  if (lower.includes('netease')) return 'NetEase Music';
  if (lower.includes('genius')) return 'Genius';
  if (lower.includes('kapanlagi')) return 'KapanLagi Lirik';
  if (lower.includes('youtube')) return 'YouTube Captions';
  if (lower.includes('better')) return 'Better Lyrics';
  if (lower.includes('lyrics.ovh') || lower === 'ovh') return 'Lyrics.ovh';
  if (lower.includes('lyricsplus')) return 'LyricsPlus';
  return raw ? String(raw) : 'External';
}

/**
 * Finds the active lyric line index for `currentTimeSec` using binary search.
 */
export function findActiveLineIndex(timedLines, currentTimeSec, leadTimeSec = 0.25) {
  if (!Array.isArray(timedLines) || timedLines.length === 0) return -1;
  if (!Number.isFinite(currentTimeSec)) return -1;

  const target = currentTimeSec + leadTimeSec;
  if (target < timedLines[0].time) return -1;

  let lo = 0;
  let hi = timedLines.length - 1;
  let ans = 0;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (timedLines[mid].time <= target) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return ans;
}

function makeLrcCacheKey(title, artist, duration, videoId = '') {
  const bucket = Number.isFinite(duration) && duration > 0 ? Math.round(duration / 5) * 5 : 0;
  const raw = `v3|${title.toLowerCase()}|${artist.toLowerCase()}|${bucket}|${videoId}`;
  let h = 5381;
  for (let i = 0; i < raw.length; i++) {
    h = ((h << 5) + h) ^ raw.charCodeAt(i);
  }
  return `${LRC_CACHE_PREFIX}${(h >>> 0).toString(36)}`;
}

async function readLrcCache(key) {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return null;
  return new Promise((resolve) => {
    chrome.storage.local.get([key], (res) => {
      if (chrome.runtime && chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      const entry = res && res[key];
      if (!entry) {
        resolve(null);
        return;
      }
      const maxAge = entry.notFound ? NOT_FOUND_TTL_MS : LRC_CACHE_TTL_MS;
      if (entry.t && Date.now() - entry.t > maxAge) {
        chrome.storage.local.remove([key], () => { void chrome.runtime?.lastError; });
        resolve(null);
        return;
      }
      resolve(entry);
    });
  });
}

let lrcWritesSincePrune = 0;

async function pruneLrcCacheIfNeeded() {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
  const all = await new Promise((resolve) => {
    chrome.storage.local.get(null, (res) => {
      resolve(chrome.runtime?.lastError ? {} : res || {});
    });
  });
  const entries = Object.entries(all).filter(([k]) => k.startsWith(LRC_CACHE_PREFIX));
  if (entries.length <= MAX_LRC_CACHE_ENTRIES) return;
  entries.sort((a, b) => (a[1]?.t || 0) - (b[1]?.t || 0));
  const removeCount = entries.length - Math.floor(MAX_LRC_CACHE_ENTRIES * 0.85);
  const keysToRemove = entries.slice(0, removeCount).map(([k]) => k);
  if (keysToRemove.length > 0) {
    await new Promise((resolve) => chrome.storage.local.remove(keysToRemove, () => resolve()));
  }
}

async function writeLrcCache(key, entry) {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
  await new Promise((resolve) => {
    chrome.storage.local.set({ [key]: { ...entry, t: Date.now() } }, () => resolve());
  });
  lrcWritesSincePrune++;
  if (lrcWritesSincePrune >= 20) {
    lrcWritesSincePrune = 0;
    pruneLrcCacheIfNeeded().catch(() => {});
  }
}

/**
 * Clears all cached lyrics entries (`ytml_lrc:*`) without touching user settings.
 */
export async function clearLyricsCache() {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
    return { removed: 0 };
  }
  const all = await new Promise((resolve) => {
    chrome.storage.local.get(null, (res) => {
      resolve(chrome.runtime?.lastError ? {} : res || {});
    });
  });
  const lrcKeys = Object.keys(all).filter((k) => k.startsWith(LRC_CACHE_PREFIX));
  if (lrcKeys.length > 0) {
    await new Promise((resolve) => chrome.storage.local.remove(lrcKeys, () => resolve()));
  }
  return { removed: lrcKeys.length };
}

async function fetchWithTimeout(fetchImpl, url, init = {}, timeoutMs = PROVIDER_TIMEOUT_MS) {
  if (typeof AbortController === 'undefined') {
    return fetchImpl(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function pickBestLrcCandidate(candidates, durationSec, allowPlainFallback = false) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  const chooseClosest = (list, maxAllowedDiff = 12) => {
    if (!Number.isFinite(durationSec) || durationSec <= 0) return list[0];
    let best = null;
    let bestDiff = Infinity;
    for (const item of list) {
      const itemDur = Number(item.duration);
      const diff = Number.isFinite(itemDur) ? Math.abs(itemDur - durationSec) : 999;
      if (diff < bestDiff) {
        bestDiff = diff;
        best = item;
      }
    }
    return bestDiff <= maxAllowedDiff ? best : null;
  };

  const withSynced = candidates.filter(
    (c) => c && typeof c.syncedLyrics === 'string' && c.syncedLyrics.trim().length > 0
  );
  if (withSynced.length > 0) {
    const matched = chooseClosest(withSynced, 12);
    if (matched) return matched;
  }

  if (allowPlainFallback) {
    const withPlain = candidates.filter(
      (c) => c && typeof c.plainLyrics === 'string' && c.plainLyrics.trim().length > 0
    );
    if (withPlain.length > 0) {
      return chooseClosest(withPlain, 45) || withPlain[0];
    }
  }

  return null;
}

// === PROVIDER 1: LRCLIB ===
async function tryFetchFromLrcLib(cleaned, durationSec, fetchImpl, allowPlain) {
  const headers = { Accept: 'application/json' };
  let plainFallback = null;

  try {
    if (cleaned.artist) {
      const params = new URLSearchParams({
        track_name: cleaned.title,
        artist_name: cleaned.artist
      });
      if (cleaned.album) params.set('album_name', cleaned.album);
      if (Number.isFinite(durationSec) && durationSec > 10) {
        params.set('duration', String(Math.round(durationSec)));
      }

      const res = await fetchWithTimeout(fetchImpl, `${LRCLIB_GET_URL}?${params.toString()}`, {
        headers
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.syncedLyrics && data.syncedLyrics.trim()) {
          const timedLines = parseLrc(data.syncedLyrics);
          if (timedLines.length > 0) {
            return {
              found: true,
              synced: true,
              source: 'LRCLIB',
              timedLines,
              plainLines: timedLines.map((l) => l.text)
            };
          }
        }
        if (allowPlain && data?.plainLyrics && data.plainLyrics.trim()) {
          plainFallback = {
            found: true,
            synced: false,
            source: 'LRCLIB',
            timedLines: [],
            plainLines: data.plainLyrics.replace(/\r\n/g, '\n').split('\n')
          };
        }
      }
    }

    const primaryArtist = cleaned.artist.split(/[,&]/)[0].trim();
    const q = primaryArtist ? `${cleaned.title} ${primaryArtist}` : cleaned.title;
    const searchRes = await fetchWithTimeout(
      fetchImpl,
      `${LRCLIB_SEARCH_URL}?q=${encodeURIComponent(q)}`,
      { headers }
    );

    if (searchRes.ok) {
      const list = await searchRes.json();
      const best = pickBestLrcCandidate(list, durationSec, allowPlain);
      if (best?.syncedLyrics && best.syncedLyrics.trim()) {
        const timedLines = parseLrc(best.syncedLyrics);
        if (timedLines.length > 0) {
          return {
            found: true,
            synced: true,
            source: 'LRCLIB',
            timedLines,
            plainLines: timedLines.map((l) => l.text)
          };
        }
      }
      if (!plainFallback && allowPlain && best?.plainLyrics && best.plainLyrics.trim()) {
        plainFallback = {
          found: true,
          synced: false,
          source: 'LRCLIB',
          timedLines: [],
          plainLines: best.plainLyrics.replace(/\r\n/g, '\n').split('\n')
        };
      }
    }
  } catch (_err) {
    // Continue to next provider
  }

  return plainFallback;
}

// === PROVIDER 2: LYRICSPLUS (APPLE MUSIC / MUSIXMATCH / SPOTIFY) ===
async function tryFetchFromLyricsPlus(cleaned, durationSec, fetchImpl) {
  if (!cleaned.title || !cleaned.artist) return null;

  const params = new URLSearchParams({
    title: cleaned.title,
    artist: cleaned.artist,
    source: 'apple,musixmatch,spotify,lyricsplus'
  });
  if (cleaned.album) params.set('album', cleaned.album);
  if (Number.isFinite(durationSec) && durationSec > 10) {
    params.set('duration', String(Math.round(durationSec)));
  }

  for (const baseUrl of LYRICSPLUS_MIRRORS) {
    try {
      const res = await fetchWithTimeout(fetchImpl, `${baseUrl}?${params.toString()}`, {
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) continue;
      const data = await res.json();
      const parsed = parseLyricsPlusResponse(data);
      if (parsed && parsed.found) {
        return parsed;
      }
    } catch (_err) {
      // Continue to next mirror
    }
  }

  return null;
}

// === PROVIDER 3: BETTER LYRICS (APPLE MUSIC TTML) ===
async function tryFetchFromBetterLyrics(cleaned, durationSec, fetchImpl) {
  if (!cleaned.title || !cleaned.artist) return null;

  const params = new URLSearchParams({
    s: cleaned.title,
    a: cleaned.artist
  });
  if (Number.isFinite(durationSec) && durationSec > 10) {
    params.set('d', String(Math.round(durationSec)));
  }

  try {
    const res = await fetchWithTimeout(fetchImpl, `${BETTER_LYRICS_URL}?${params.toString()}`, {
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return null;
    const data = await res.json();
    const raw = data?.ttml || data?.lyrics;
    if (!raw || typeof raw !== 'string') return null;

    if (raw.includes('<p') && raw.includes('begin=')) {
      const timedLines = parseTtml(raw);
      if (timedLines.length > 0) {
        return {
          found: true,
          synced: true,
          source: 'Apple Music (TTML)',
          timedLines,
          plainLines: timedLines.map((l) => l.text)
        };
      }
    }

    const lrcLines = parseLrc(raw);
    if (lrcLines.length > 0) {
      return {
        found: true,
        synced: true,
        source: 'Better Lyrics',
        timedLines: lrcLines,
        plainLines: lrcLines.map((l) => l.text)
      };
    }
  } catch (_err) {
    // Continue
  }

  return null;
}

// === PROVIDER 4: NETEASE CLOUD MUSIC (ASIAN & INDONESIAN POP, SYNCED LRC) ===
async function tryFetchFromNetEase(cleaned, durationSec, fetchImpl) {
  if (!cleaned.title) return null;
  const primaryArtist = cleaned.artist.split(/[,&]/)[0].trim();
  const query = primaryArtist ? `${cleaned.title} ${primaryArtist}` : cleaned.title;

  try {
    const searchUrl = `${NETEASE_SEARCH_URL}?s=${encodeURIComponent(query)}&type=1&limit=5`;
    const searchRes = await fetchWithTimeout(fetchImpl, searchUrl, {
      headers: { Accept: 'application/json' }
    });
    if (!searchRes.ok) return null;

    const searchData = await searchRes.json();
    const songs = searchData?.result?.songs;
    if (!Array.isArray(songs) || songs.length === 0) return null;

    // Pick the candidate with matching title/artist and closest duration
    let bestSong = null;
    let bestDiff = Infinity;
    for (const song of songs) {
      const candArtist = Array.isArray(song.artists)
        ? song.artists.map((a) => a.name).join(' ')
        : '';
      if (!isReasonableTrackMatch(cleaned.title, primaryArtist, song.name, candArtist)) {
        continue;
      }
      const durSec = Number(song.duration) / 1000;
      const diff =
        Number.isFinite(durationSec) && durationSec > 0 && Number.isFinite(durSec)
          ? Math.abs(durSec - durationSec)
          : 0;
      if (diff < bestDiff) {
        bestDiff = diff;
        bestSong = song;
      }
    }

    if (!bestSong || !bestSong.id) return null;

    const lyricRes = await fetchWithTimeout(
      fetchImpl,
      `${NETEASE_LYRIC_URL}?os=pc&id=${encodeURIComponent(String(bestSong.id))}&lv=-1&tv=-1`,
      { headers: { Accept: 'application/json' } }
    );
    if (!lyricRes.ok) return null;

    const lyricData = await lyricRes.json();
    const rawLrc = lyricData?.lrc?.lyric;
    if (typeof rawLrc === 'string' && rawLrc.trim()) {
      const timedLines = parseLrc(rawLrc);
      if (timedLines.length >= 3) {
        return {
          found: true,
          synced: true,
          source: 'NetEase Music',
          timedLines,
          plainLines: timedLines.map((l) => l.text)
        };
      }
    }
  } catch (_err) {
    // Continue
  }

  return null;
}

// === PROVIDER 5: YOUTUBE VIDEO CAPTIONS / SUBTITLES (SYNCED CC) ===
async function tryFetchFromYouTubeCaptions(videoId, fetchImpl) {
  if (!videoId || typeof videoId !== 'string') return null;

  try {
    const listRes = await fetchWithTimeout(
      fetchImpl,
      `${YOUTUBE_TIMEDTEXT_URL}?type=list&v=${encodeURIComponent(videoId)}`
    );
    if (!listRes.ok) return null;

    const listXml = await listRes.text();
    const trackRe = /<track\b([^>]*)\/?>/gi;
    const tracks = [];
    let m;
    while ((m = trackRe.exec(listXml)) !== null) {
      const attrs = m[1] || '';
      const langCode = (attrs.match(/\blang_code\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
      const name = (attrs.match(/\bname\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
      const kind = (attrs.match(/\bkind\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
      if (langCode && kind !== 'asr') {
        tracks.push({ langCode, name });
      }
    }

    if (tracks.length === 0) return null;

    // Prioritize native/Indonesian tracks (id, ja, ko, zh, en) or the first manual track
    const priorityLangs = ['id', 'in', 'ja', 'ko', 'zh', 'en'];
    tracks.sort((a, b) => {
      const pa = priorityLangs.indexOf(a.langCode.toLowerCase().split('-')[0]);
      const pb = priorityLangs.indexOf(b.langCode.toLowerCase().split('-')[0]);
      const sa = pa === -1 ? 99 : pa;
      const sb = pb === -1 ? 99 : pb;
      return sa - sb;
    });

    const chosen = tracks[0];
    const params = new URLSearchParams({
      v: videoId,
      lang: chosen.langCode
    });
    if (chosen.name) params.set('name', chosen.name);

    const capRes = await fetchWithTimeout(
      fetchImpl,
      `${YOUTUBE_TIMEDTEXT_URL}?${params.toString()}`
    );
    if (!capRes.ok) return null;

    const capXml = await capRes.text();
    const timedLines = parseYouTubeTimedTextXml(capXml);
    if (timedLines.length >= 3) {
      return {
        found: true,
        synced: true,
        source: 'YouTube Captions',
        timedLines,
        plainLines: timedLines.map((l) => l.text)
      };
    }
  } catch (_err) {
    // Continue
  }

  return null;
}

// === PROVIDER 6: GENIUS (GLOBAL & INDIE LYRICS COMMUNITY) ===
async function tryFetchFromGenius(cleaned, fetchImpl) {
  if (!cleaned.title) return null;
  const primaryArtist = cleaned.artist.split(/[,&]/)[0].trim();
  const q = primaryArtist ? `${cleaned.title} ${primaryArtist}` : cleaned.title;

  try {
    const searchRes = await fetchWithTimeout(
      fetchImpl,
      `${GENIUS_SEARCH_URL}?q=${encodeURIComponent(q)}`,
      { headers: { Accept: 'application/json' } }
    );
    if (!searchRes.ok) return null;

    const data = await searchRes.json();
    const sections = data?.response?.sections;
    if (!Array.isArray(sections)) return null;

    const songSection = sections.find((s) => s.type === 'song') || sections[0];
    const hits = Array.isArray(songSection?.hits) ? songSection.hits : [];

    let matchedUrl = null;
    for (const hit of hits) {
      const r = hit?.result;
      if (!r?.url) continue;
      if (isReasonableTrackMatch(cleaned.title, primaryArtist, r.title, r.artist_names || r.primary_artist?.name)) {
        matchedUrl = r.url;
        break;
      }
    }

    if (!matchedUrl) return null;

    const pageRes = await fetchWithTimeout(fetchImpl, matchedUrl, {
      headers: { Accept: 'text/html' }
    });
    if (!pageRes.ok) return null;

    const html = await pageRes.text();
    const lines = parseGeniusHtmlLyrics(html);
    if (lines.filter(Boolean).length >= 3) {
      return {
        found: true,
        synced: false,
        source: 'Genius',
        timedLines: [],
        plainLines: lines
      };
    }
  } catch (_err) {
    // Continue
  }

  return null;
}

// === PROVIDER 7: KAPANLAGI LIRIK (INDONESIAN LYRICS ARCHIVE) ===
async function tryFetchFromKapanLagi(cleaned, fetchImpl) {
  if (!cleaned.title || !cleaned.artist) return null;
  const primaryArtist = cleaned.artist.split(/[,&]/)[0].trim();
  const artistSlug = toUrlSlug(primaryArtist);
  const titleSlug = toUrlSlug(cleaned.title);
  if (!artistSlug || !titleSlug) return null;

  // Try standard KapanLagi URL slug patterns (underscore & hyphen)
  const candidates = [
    `${KAPANLAGI_BASE_URL}/${artistSlug}/${titleSlug}/`,
    `${KAPANLAGI_BASE_URL}/${artistSlug.replace(/_/g, '-')}/${titleSlug.replace(/_/g, '-')}/`
  ];

  const uniqueUrls = Array.from(new Set(candidates));

  for (const url of uniqueUrls) {
    try {
      const res = await fetchWithTimeout(fetchImpl, url, {
        headers: { Accept: 'text/html' }
      });
      if (!res.ok) continue;

      const html = await res.text();
      const lines = parseKapanLagiHtmlLyrics(html);
      if (lines.filter(Boolean).length >= 4) {
        return {
          found: true,
          synced: false,
          source: 'KapanLagi Lirik',
          timedLines: [],
          plainLines: lines
        };
      }
    } catch (_err) {
      // Continue
    }
  }

  return null;
}

// === PROVIDER 8: LYRICS.OVH (CLASSIC FALLBACK) ===
async function tryFetchFromLyricsOvh(cleaned, fetchImpl) {
  if (!cleaned.title || !cleaned.artist) return null;
  const primaryArtist = cleaned.artist.split(/[,&]/)[0].trim();
  const url = `${LYRICS_OVH_URL}/${encodeURIComponent(primaryArtist)}/${encodeURIComponent(cleaned.title)}`;

  try {
    const res = await fetchWithTimeout(fetchImpl, url, {
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (typeof data?.lyrics === 'string' && data.lyrics.trim().length > 0) {
      const plainLines = data.lyrics
        .replace(/\r\n/g, '\n')
        .replace(/^Paroles de la chanson[^\n]*\n+/i, '')
        .split('\n');
      if (plainLines.some((l) => l.trim().length > 0)) {
        return {
          found: true,
          synced: false,
          source: 'Lyrics.ovh',
          timedLines: [],
          plainLines
        };
      }
    }
  } catch (_err) {
    // Fail silently
  }

  return null;
}

/**
 * Resolves lyrics across 8 external sources in waterfall order:
 * - Priority 1 (Synced): LRCLIB -> LyricsPlus (Apple/Musixmatch/Spotify)
 *   -> Better Lyrics (TTML) -> NetEase Music -> YouTube Video Captions.
 * - Priority 2 (Plain Lyrics when `allowPlain = true`): LRCLIB/LyricsPlus Plain
 *   -> Genius -> KapanLagi Lirik -> Lyrics.ovh.
 *
 * @param {{ title: string, byline?: string, artist?: string, duration?: number, videoId?: string }} track
 * @param {{ fetchImpl?: typeof fetch, useCache?: boolean, allowPlain?: boolean }} [options]
 */
export async function fetchLyricsFromExternalSources(track, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch.bind(globalThis);
  const useCache = options.useCache !== false;
  const allowPlain = options.allowPlain !== false;

  const cleaned = cleanTrackMeta(track?.title || '', track?.artist || track?.byline || '');
  const videoId = String(track?.videoId || '').trim();
  if (!cleaned.title && !videoId) {
    return { found: false, synced: false, source: 'none', timedLines: [], plainLines: [] };
  }

  const durationSec = Number(track?.duration);
  const cacheKey = makeLrcCacheKey(cleaned.title, cleaned.artist, durationSec, videoId);

  if (useCache) {
    const cached = await readLrcCache(cacheKey);
    if (cached) {
      if (cached.notFound) {
        return { found: false, synced: false, source: 'cache-miss', timedLines: [], plainLines: [] };
      }
      if (Array.isArray(cached.timedLines) && cached.timedLines.length > 0) {
        return {
          found: true,
          synced: true,
          source: cached.source || 'Cache',
          timedLines: cached.timedLines,
          plainLines: cached.timedLines.map((l) => l.text)
        };
      }
      if (allowPlain && Array.isArray(cached.plainLines) && cached.plainLines.length > 0) {
        return {
          found: true,
          synced: false,
          source: cached.source || 'Cache',
          timedLines: [],
          plainLines: cached.plainLines
        };
      }
    }
  }

  let bestPlainFallback = null;

  if (cleaned.title) {
    // 1. LRCLIB (Tidal/Spotify/community)
    const lrcRes = await tryFetchFromLrcLib(cleaned, durationSec, fetchImpl, allowPlain);
    if (lrcRes?.found && lrcRes.synced) {
      if (useCache) await writeLrcCache(cacheKey, lrcRes);
      return lrcRes;
    }
    if (lrcRes?.found && !lrcRes.synced) {
      bestPlainFallback = lrcRes;
    }

    // 2. LyricsPlus (Apple Music -> Musixmatch -> Spotify -> LyricsPlus)
    const lpRes = await tryFetchFromLyricsPlus(cleaned, durationSec, fetchImpl);
    if (lpRes?.found && lpRes.synced) {
      if (useCache) await writeLrcCache(cacheKey, lpRes);
      return lpRes;
    }
    if (lpRes?.found && !lpRes.synced && !bestPlainFallback) {
      bestPlainFallback = lpRes;
    }

    // 3. Better Lyrics (Apple Music TTML)
    const blRes = await tryFetchFromBetterLyrics(cleaned, durationSec, fetchImpl);
    if (blRes?.found && blRes.synced) {
      if (useCache) await writeLrcCache(cacheKey, blRes);
      return blRes;
    }

    // 4. NetEase Cloud Music (Asian & Indonesian pop, synced LRC)
    const neRes = await tryFetchFromNetEase(cleaned, durationSec, fetchImpl);
    if (neRes?.found && neRes.synced) {
      if (useCache) await writeLrcCache(cacheKey, neRes);
      return neRes;
    }
  }

  // 5. YouTube Video Captions / manual CC tracks
  if (videoId) {
    const ytRes = await tryFetchFromYouTubeCaptions(videoId, fetchImpl);
    if (ytRes?.found && ytRes.synced) {
      if (useCache) await writeLrcCache(cacheKey, ytRes);
      return ytRes;
    }
  }

  // 6-9. Plain lyrics fallbacks (when missing in YouTube Music)
  if (allowPlain) {
    if (bestPlainFallback) {
      if (useCache) await writeLrcCache(cacheKey, bestPlainFallback);
      return bestPlainFallback;
    }

    if (cleaned.title) {
      const geniusRes = await tryFetchFromGenius(cleaned, fetchImpl);
      if (geniusRes?.found) {
        if (useCache) await writeLrcCache(cacheKey, geniusRes);
        return geniusRes;
      }

      const klRes = await tryFetchFromKapanLagi(cleaned, fetchImpl);
      if (klRes?.found) {
        if (useCache) await writeLrcCache(cacheKey, klRes);
        return klRes;
      }

      const ovhRes = await tryFetchFromLyricsOvh(cleaned, fetchImpl);
      if (ovhRes?.found) {
        if (useCache) await writeLrcCache(cacheKey, ovhRes);
        return ovhRes;
      }
    }
  }

  if (useCache && allowPlain) {
    await writeLrcCache(cacheKey, { notFound: true });
  }

  return { found: false, synced: false, source: 'not-found', timedLines: [], plainLines: [] };
}

/**
 * Backward-compatible alias for `fetchSyncedLyrics` callers.
 */
export async function fetchSyncedLyrics(track, options = {}) {
  return fetchLyricsFromExternalSources(track, { ...options, allowPlain: false });
}
