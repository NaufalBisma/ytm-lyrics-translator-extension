/**
 * Internal YouTube Music lyrics fetcher & parser (/youtubei/v1/next -> /youtubei/v1/browse).
 *
 * Allows the extension to retrieve official YouTube Music lyrics directly by `videoId`
 * without requiring the user to open the Lyrics tab in the YouTube Music UI
 * (e.g., while using the Miniplayer on the Home page or from another browser tab).
 */

const YTM_NEXT_URL = 'https://music.youtube.com/youtubei/v1/next?prettyPrint=false';
const YTM_BROWSE_URL = 'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false';
const YTM_TIMEOUT_MS = 5000;

function buildYtmContext() {
  return {
    client: {
      clientName: 'WEB_REMIX',
      clientVersion: '1.20250101.01.00',
      hl: 'en',
      gl: 'US'
    }
  };
}

/**
 * Recursively finds the Lyrics tab `browseId` (`MUSIC_PAGE_TYPE_TRACK_LYRICS` or `MPLYt` prefix)
 * from a `/youtubei/v1/next` JSON response.
 *
 * @param {any} data
 * @returns {string|null}
 */
export function extractLyricsBrowseId(data) {
  if (!data || typeof data !== 'object') return null;

  const stack = [data];
  const visited = new Set();

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || visited.has(node)) continue;
    visited.add(node);

    const browseEndpoint = node.browseEndpoint;
    if (browseEndpoint && typeof browseEndpoint.browseId === 'string') {
      const pageType =
        browseEndpoint.browseEndpointContextSupportedConfigs
          ?.browseEndpointContextMusicConfig?.pageType || '';
      if (
        pageType === 'MUSIC_PAGE_TYPE_TRACK_LYRICS' ||
        browseEndpoint.browseId.startsWith('MPLYt')
      ) {
        return browseEndpoint.browseId;
      }
    }

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) stack.push(node[i]);
    } else {
      for (const val of Object.values(node)) {
        if (val && typeof val === 'object') stack.push(val);
      }
    }
  }

  return null;
}

/**
 * Extracts lyrics (both synced `timedLyricsData` and static `musicDescriptionShelfRenderer`)
 * from a `/youtubei/v1/browse` JSON response.
 *
 * @param {any} data
 * @returns {{ found: boolean, synced: boolean, source: string, timedLines: Array<{time:number,text:string}>, plainLines: string[] }}
 */
export function extractLyricsFromBrowseResponse(data) {
  const empty = {
    found: false,
    synced: false,
    source: 'YouTube Music',
    timedLines: [],
    plainLines: []
  };
  if (!data || typeof data !== 'object') return empty;

  const stack = [data];
  const visited = new Set();
  let plainCandidate = null;

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || visited.has(node)) continue;
    visited.add(node);

    // 1. Check official YouTube Music timed lyrics (synced)
    const timedArr =
      node.timedLyricsModel?.lyricsData?.timedLyricsData ||
      node.timedLyricsData;
    if (Array.isArray(timedArr) && timedArr.length > 0) {
      const timedLines = [];
      for (const item of timedArr) {
        const text = String(item?.lyricLine || item?.text || '').trim();
        const startMs = Number(
          item?.cueRange?.startTimeMilliseconds ?? item?.startTimeMilliseconds
        );
        if (text && Number.isFinite(startMs) && startMs >= 0) {
          timedLines.push({
            time: Math.round(startMs) / 1000,
            text
          });
        }
      }
      if (timedLines.length > 0) {
        timedLines.sort((a, b) => a.time - b.time);
        return {
          found: true,
          synced: true,
          source: 'YouTube Music',
          timedLines,
          plainLines: timedLines.map((l) => l.text)
        };
      }
    }

    // 2. Check static YTM lyrics (musicDescriptionShelfRenderer)
    if (!plainCandidate && node.musicDescriptionShelfRenderer?.description?.runs) {
      const runs = node.musicDescriptionShelfRenderer.description.runs;
      if (Array.isArray(runs)) {
        const fullText = runs.map((r) => (typeof r?.text === 'string' ? r.text : '')).join('');
        const lines = fullText.replace(/\r\n/g, '\n').split('\n');
        if (lines.some((l) => l.trim().length > 0)) {
          plainCandidate = lines;
        }
      }
    }

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) stack.push(node[i]);
    } else {
      for (const val of Object.values(node)) {
        if (val && typeof val === 'object') stack.push(val);
      }
    }
  }

  if (plainCandidate) {
    return {
      found: true,
      synced: false,
      source: 'YouTube Music',
      timedLines: [],
      plainLines: plainCandidate
    };
  }

  return empty;
}

async function postYtmJson(fetchImpl, url, bodyObj) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), YTM_TIMEOUT_MS) : null;
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-YouTube-Client-Name': '67',
        'X-YouTube-Client-Version': '1.20250101.01.00'
      },
      body: JSON.stringify(bodyObj),
      signal: controller ? controller.signal : undefined
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (_err) {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Fetches official YouTube Music lyrics in the background by `videoId`
 * without requiring the Lyrics tab to be open in the YouTube Music UI.
 *
 * @param {string} videoId
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
export async function fetchYtmLyricsByVideoId(videoId, options = {}) {
  const cleanId = String(videoId || '').trim();
  const empty = {
    found: false,
    synced: false,
    source: 'YouTube Music',
    timedLines: [],
    plainLines: []
  };
  if (!cleanId) return empty;

  const fetchImpl = options.fetchImpl || globalThis.fetch.bind(globalThis);
  const context = buildYtmContext();

  const nextJson = await postYtmJson(fetchImpl, YTM_NEXT_URL, {
    context,
    videoId: cleanId
  });
  const browseId = extractLyricsBrowseId(nextJson);
  if (!browseId) return empty;

  const browseJson = await postYtmJson(fetchImpl, YTM_BROWSE_URL, {
    context,
    browseId
  });
  return extractLyricsFromBrowseResponse(browseJson);
}
