import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractLyricsBrowseId,
  extractLyricsFromBrowseResponse,
  fetchYtmLyricsByVideoId
} from '../lib/ytm-internal-lyrics.js';
import { cleanTrackMeta } from '../lib/synced-lyrics.js';

describe('YouTube Music Internal Lyrics Fetcher (Background / No Lyrics Tab Needed)', () => {
  it('extractLyricsBrowseId finds the Lyrics tab browseId from /youtubei/v1/next response', () => {
    const mockNext = {
      contents: {
        singleColumnMusicWatchNextResultsRenderer: {
          tabbedRenderer: {
            watchNextTabbedResultsRenderer: {
              tabs: [
                {
                  tabRenderer: {
                    title: 'Up next',
                    endpoint: { browseEndpoint: { browseId: 'UP_NEXT' } }
                  }
                },
                {
                  tabRenderer: {
                    title: 'Lyrics',
                    endpoint: {
                      browseEndpoint: {
                        browseId: 'MPLYt_abc123xyz',
                        browseEndpointContextSupportedConfigs: {
                          browseEndpointContextMusicConfig: {
                            pageType: 'MUSIC_PAGE_TYPE_TRACK_LYRICS'
                          }
                        }
                      }
                    }
                  }
                }
              ]
            }
          }
        }
      }
    };

    assert.equal(extractLyricsBrowseId(mockNext), 'MPLYt_abc123xyz');
    assert.equal(extractLyricsBrowseId({}), null);
  });

  it('extractLyricsFromBrowseResponse extracts both timed (synced) and static YTM lyrics', () => {
    const mockTimed = {
      contents: {
        elementRenderer: {
          timedLyricsModel: {
            lyricsData: {
              timedLyricsData: [
                { lyricLine: 'Second line', cueRange: { startTimeMilliseconds: '15000' } },
                { lyricLine: 'First line', cueRange: { startTimeMilliseconds: '5200' } }
              ]
            }
          }
        }
      }
    };

    const timedRes = extractLyricsFromBrowseResponse(mockTimed);
    assert.equal(timedRes.found, true);
    assert.equal(timedRes.synced, true);
    assert.deepEqual(timedRes.timedLines, [
      { time: 5.2, text: 'First line' },
      { time: 15, text: 'Second line' }
    ]);

    const mockStatic = {
      contents: {
        sectionListRenderer: {
          contents: [
            {
              musicDescriptionShelfRenderer: {
                description: {
                  runs: [{ text: 'Line one\nLine two\nLine three' }]
                }
              }
            }
          ]
        }
      }
    };

    const staticRes = extractLyricsFromBrowseResponse(mockStatic);
    assert.equal(staticRes.found, true);
    assert.equal(staticRes.synced, false);
    assert.deepEqual(staticRes.plainLines, ['Line one', 'Line two', 'Line three']);
  });

  it('fetchYtmLyricsByVideoId resolves browseId and extracts lyrics without opening the Lyrics tab', async () => {
    const calls = [];
    const fakeFetch = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      if (url.includes('/youtubei/v1/next')) {
        return {
          ok: true,
          async json() {
            return {
              tab: {
                browseEndpoint: {
                  browseId: 'MPLYt_test999',
                  browseEndpointContextSupportedConfigs: {
                    browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_TRACK_LYRICS' }
                  }
                }
              }
            };
          }
        };
      }
      if (url.includes('/youtubei/v1/browse')) {
        return {
          ok: true,
          async json() {
            return {
              musicDescriptionShelfRenderer: {
                description: { runs: [{ text: 'Good evening\nStars in the sky' }] }
              }
            };
          }
        };
      }
      return { ok: false, async json() { return {}; } };
    };

    const res = await fetchYtmLyricsByVideoId('dQw4w9WgXcQ', { fetchImpl: fakeFetch });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].body.videoId, 'dQw4w9WgXcQ');
    assert.equal(calls[1].body.browseId, 'MPLYt_test999');
    assert.equal(res.found, true);
    assert.deepEqual(res.plainLines, ['Good evening', 'Stars in the sky']);
  });

  it('cleanTrackMeta splits "Artist - Title" titles when the byline is a channel label or view count', () => {
    const parsed = cleanTrackMeta(
      'Sheila On 7 - Sephia (Official Music Video)',
      'Sony Music Entertainment Indonesia • 45M views • 2012'
    );
    assert.equal(parsed.artist, 'Sheila On 7');
    assert.equal(parsed.title, 'Sephia');
  });
});
