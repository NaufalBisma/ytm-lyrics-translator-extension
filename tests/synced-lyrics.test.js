import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanTrackMeta,
  isReasonableTrackMatch,
  parseLrc,
  parseTtml,
  parseYouTubeTimedTextXml,
  parseGeniusHtmlLyrics,
  parseKapanLagiHtmlLyrics,
  parseLyricsPlusResponse,
  findActiveLineIndex,
  pickBestLrcCandidate,
  fetchSyncedLyrics,
  fetchLyricsFromExternalSources
} from '../lib/synced-lyrics.js';

describe('Synced Lyrics (Multi-Source & Parsers)', () => {
  it('cleanTrackMeta strips video/MV suffixes and separates artist & album from YTM bylines', () => {
    const m1 = cleanTrackMeta('夜に駆ける (Official Music Video)', 'YOASOBI • THE BOOK • 2021');
    assert.equal(m1.title, '夜に駆ける');
    assert.equal(m1.artist, 'YOASOBI');
    assert.equal(m1.album, 'THE BOOK');

    const m2 = cleanTrackMeta('Hati-Hati di Jalan (Official Audio) feat. Guest', 'Tulus - Topic • 2022');
    assert.equal(m2.title, 'Hati-Hati di Jalan');
    assert.equal(m2.artist, 'Tulus');
    assert.equal(m2.album, '');
  });

  it('parseLrc parses standard timestamps, milliseconds, and multi-timestamps in sorted order', () => {
    const sample = [
      '[ti:Sample Song]',
      '[00:12.50] First line',
      '[00:16.000][01:02.25] Repeated chorus line',
      '[00:20.10] <00:20.10>Line with <00:21.00>inline tags',
      '[00:25.00]   '
    ].join('\n');

    const parsed = parseLrc(sample);
    assert.equal(parsed.length, 4);
    assert.deepEqual(parsed[0], { time: 12.5, text: 'First line' });
    assert.deepEqual(parsed[1], { time: 16, text: 'Repeated chorus line' });
    assert.deepEqual(parsed[2], { time: 20.1, text: 'Line with inline tags' });
    assert.deepEqual(parsed[3], { time: 62.25, text: 'Repeated chorus line' });
  });

  it('findActiveLineIndex finds the active line using binary search and leadTime', () => {
    const lines = [
      { time: 10, text: 'A' },
      { time: 20, text: 'B' },
      { time: 30, text: 'C' }
    ];

    assert.equal(findActiveLineIndex(lines, 5, 0.25), -1);
    assert.equal(findActiveLineIndex(lines, 9.8, 0.25), 0);
    assert.equal(findActiveLineIndex(lines, 15, 0.25), 0);
    assert.equal(findActiveLineIndex(lines, 20, 0.25), 1);
    assert.equal(findActiveLineIndex(lines, 35, 0.25), 2);
  });

  it('pickBestLrcCandidate picks the closest syncedLyrics duration and rejects large mismatches', () => {
    const candidates = [
      { id: 1, duration: 240, syncedLyrics: '' },
      { id: 2, duration: 310, syncedLyrics: '[00:05.00] Live version' },
      { id: 3, duration: 242, syncedLyrics: '[00:05.00] Album version' }
    ];

    const best = pickBestLrcCandidate(candidates, 240);
    assert.equal(best?.id, 3);

    // Reject a 310s live version when the playing track is 240s (70s > 12s tolerance)
    const mismatchOnly = [{ id: 2, duration: 310, syncedLyrics: '[00:05.00] Live version' }];
    assert.equal(pickBestLrcCandidate(mismatchOnly, 240, false), null);
  });

  it('fetchSyncedLyrics queries /api/get and falls back to /api/search on 404', async () => {
    const calls = [];
    const fakeFetch = async (url) => {
      calls.push(url);
      if (url.includes('/api/get')) {
        return { ok: false, status: 404, async json() { return {}; } };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return [
            {
              duration: 215,
              syncedLyrics: '[00:08.00] 君のことが好きだよ\n[00:14.50] ずっと前から'
            }
          ];
        }
      };
    };

    const res = await fetchSyncedLyrics(
      { title: 'Sample (Official MV)', byline: 'Artist • Album • 2024', duration: 214 },
      { fetchImpl: fakeFetch, useCache: false }
    );

    assert.equal(calls.length, 2);
    assert.equal(res.found, true);
    assert.equal(res.source, 'LRCLIB');
    assert.equal(res.timedLines.length, 2);
    assert.equal(res.timedLines[0].text, '君のことが好きだよ');
  });

  it('parseTtml parses Apple Music / Better Lyrics XML TTML format accurately', () => {
    const ttml = `
      <tt xmlns="http://www.w3.org/ns/ttml">
        <body><div>
          <p begin="00:12.500" end="00:16.000"><span>Hello</span> <span>world</span></p>
          <p begin="1:05.200">Second line &amp; more</p>
        </div></body>
      </tt>
    `;
    const parsed = parseTtml(ttml);
    assert.equal(parsed.length, 2);
    assert.deepEqual(parsed[0], { time: 12.5, text: 'Hello world' });
    assert.deepEqual(parsed[1], { time: 65.2, text: 'Second line & more' });
  });

  it('parseLyricsPlusResponse parses Apple Music / Spotify / Musixmatch JSON payloads', () => {
    const parsed = parseLyricsPlusResponse({
      error: false,
      provider: 'apple',
      type: 'LINE',
      lyrics: [
        { startTime: 12300, text: '사랑해' },
        { startTime: 16800, text: '영원히' }
      ]
    });

    assert.equal(parsed.found, true);
    assert.equal(parsed.synced, true);
    assert.equal(parsed.source, 'Apple Music');
    assert.deepEqual(parsed.timedLines[0], { time: 12.3, text: '사랑해' });
  });

  it('fetchLyricsFromExternalSources waterfall falls back from LRCLIB -> Apple Music -> Lyrics.ovh', async () => {
    // Case 1: LRCLIB 404 -> LyricsPlus returns Apple Music synced lyrics
    const resApple = await fetchLyricsFromExternalSources(
      { title: 'Idol', byline: 'YOASOBI', duration: 213 },
      {
        useCache: false,
        allowPlain: true,
        fetchImpl: async (url) => {
          if (url.includes('lrclib.net')) {
            return { ok: false, status: 404, async json() { return []; } };
          }
          if (url.includes('lyricsplus')) {
            return {
              ok: true,
              status: 200,
              async json() {
                return {
                  provider: 'apple',
                  type: 'LINE',
                  lyrics: [{ startTime: 5000, text: '無敵の笑顔で荒らすメディア' }]
                };
              }
            };
          }
          return { ok: false, status: 404, async json() { return {}; } };
        }
      }
    );

    assert.equal(resApple.found, true);
    assert.equal(resApple.synced, true);
    assert.equal(resApple.source, 'Apple Music');
    assert.equal(resApple.timedLines[0].text, '無敵の笑顔で荒らすメディア');

    // Case 2: All synced providers return 404 -> plain fallback from Lyrics.ovh
    const resOvh = await fetchLyricsFromExternalSources(
      { title: 'Rare Song', byline: 'Indie Artist', duration: 200 },
      {
        useCache: false,
        allowPlain: true,
        fetchImpl: async (url) => {
          if (url.includes('api.lyrics.ovh')) {
            return {
              ok: true,
              status: 200,
              async json() {
                return { lyrics: 'Line one\nLine two' };
              }
            };
          }
          return { ok: false, status: 404, async json() { return {}; } };
        }
      }
    );

    assert.equal(resOvh.found, true);
    assert.equal(resOvh.synced, false);
    assert.equal(resOvh.source, 'Lyrics.ovh');
    assert.deepEqual(resOvh.plainLines, ['Line one', 'Line two']);
  });

  it('parseYouTubeTimedTextXml, parseGeniusHtmlLyrics, and parseKapanLagiHtmlLyrics extract clean lyrics', () => {
    const ytXml = `<transcript><text start="4.2" dur="3.1">Hey Sephia</text><text start="8.5" dur="4.0">Malam ini ku takkan datang</text></transcript>`;
    const ytLines = parseYouTubeTimedTextXml(ytXml);
    assert.equal(ytLines.length, 2);
    assert.deepEqual(ytLines[0], { time: 4.2, text: 'Hey Sephia' });

    const geniusHtml = `
      <div data-lyrics-container="true">
        <div data-exclude-from-selection="true">10 Contributors</div>
        [Verse 1]<br/>Selamat tidur kekasih gelapku<br/>Semoga cepat kau lupakan aku
      </div>
    `;
    const geniusLines = parseGeniusHtmlLyrics(geniusHtml);
    assert.deepEqual(geniusLines, [
      '[Verse 1]',
      'Selamat tidur kekasih gelapku',
      'Semoga cepat kau lupakan aku'
    ]);

    const klHtml = `
      <div class="col-lirik">
        <span class="lirik_line">Hey Sephia</span>
        <span class="lirik_line">Malam ini ku takkan datang</span>
        <span class="lirik_line">Mencoba tuk berpaling sayang</span>
        <span class="lirik_line">Dari cintamu</span>
      </div>
    `;
    const klLines = parseKapanLagiHtmlLyrics(klHtml);
    assert.equal(klLines.length, 4);
    assert.equal(klLines[1], 'Malam ini ku takkan datang');

    assert.equal(isReasonableTrackMatch('Sephia', 'Sheila On 7', 'Sephia', 'Sheila on 7'), true);
    assert.equal(isReasonableTrackMatch('Sephia', 'Sheila On 7', 'Dan', 'Sheila on 7'), false);
  });

  it('waterfall reaches YouTube Captions and KapanLagi Lirik when global platforms miss a track', async () => {
    // Case A: Missing on LRCLIB/Apple/BetterLyrics -> resolved via YouTube Captions (synced)
    const resYt = await fetchLyricsFromExternalSources(
      { title: 'Local Indie Track', byline: 'Local Band', videoId: 'abc123XYZ', duration: 200 },
      {
        useCache: false,
        allowPlain: true,
        fetchImpl: async (url) => {
          if (url.includes('youtube.com/api/timedtext?type=list')) {
            return {
              ok: true,
              status: 200,
              async text() {
                return '<transcript_list><track lang_code="id" name=""/></transcript_list>';
              }
            };
          }
          if (url.includes('youtube.com/api/timedtext?v=abc123XYZ')) {
            return {
              ok: true,
              status: 200,
              async text() {
                return '<transcript><text start="1.0">Line one</text><text start="5.0">Line two</text><text start="9.0">Line three</text></transcript>';
              }
            };
          }
          return { ok: false, status: 404, async json() { return {}; }, async text() { return ''; } };
        }
      }
    );
    assert.equal(resYt.found, true);
    assert.equal(resYt.synced, true);
    assert.equal(resYt.source, 'YouTube Captions');
    assert.equal(resYt.timedLines.length, 3);

    // Case B: Missing on all global/synced/Genius providers -> resolved via KapanLagi Lirik
    const resKl = await fetchLyricsFromExternalSources(
      { title: 'Sephia', byline: 'Sheila On 7 • Kisah Klasik • 2000', duration: 290 },
      {
        useCache: false,
        allowPlain: true,
        fetchImpl: async (url) => {
          if (url.includes('lirik.kapanlagi.com/artis/sheila_on_7/sephia/')) {
            return {
              ok: true,
              status: 200,
              async text() {
                return `
                  <span class="lirik_line">Hey Sephia</span>
                  <span class="lirik_line">Malam ini ku takkan datang</span>
                  <span class="lirik_line">Mencoba tuk berpaling sayang</span>
                  <span class="lirik_line">Dari cintamu</span>
                `;
              }
            };
          }
          return { ok: false, status: 404, async json() { return {}; }, async text() { return ''; } };
        }
      }
    );
    assert.equal(resKl.found, true);
    assert.equal(resKl.synced, false);
    assert.equal(resKl.source, 'KapanLagi Lirik');
    assert.equal(resKl.plainLines.length, 4);
  });
});
