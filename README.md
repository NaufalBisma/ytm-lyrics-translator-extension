# YT Music Lyrics Translator & Romanizer

A Chrome extension (**Manifest V3**, compatible with all Chromium-based browsers: Chrome, Edge, Brave, Opera, Vivaldi) for `https://music.youtube.com` that displays **offline local romanization**, **real-time lyrics translation**, and a **Spotify-style Picture-in-Picture Miniplayer** with YouTube Music's dark theme.

## Key Features

- **Per-Line Language Detection**: Each lyric line is detected independently (not per song), so multilingual tracks (e.g., J-Pop + English, K-Pop + English, Indonesian + English) are handled accurately.
- **Automatic Exclusion Rules**:
  - **English** and **Indonesian** lyrics are **never translated** (with lexical disambiguation to avoid confusion between Indonesian and Malay).
  - Empty lines, section headers (`[Chorus]`, `(Instrumental)`), universal ad-libs (`Oh`, `Yeah`, `La la la`), and short ambiguous lines are skipped cleanly.
- **100% Local (Offline) Romanization**:
  - **Japanese**: Modified Hepburn with Kanji morphological analysis + contextual particles (`は → wa`, `へ → e`, `を → o`) using a bundled Kuromoji dictionary.
  - **Korean**: Revised Romanization of Korean (`hangul-romanization`).
  - **Mandarin Chinese**: Hanyu Pinyin with tone marks (`pinyin-pro`).
  - **Arabic, Russian/Cyrillic, Thai, Hindi/Devanagari, Greek, Hebrew, etc.**: Local transliteration (`devanagari.js` + `transliteration`).
  - Zero external network calls are made for romanization.
- **Batched Translation + Local Cache + Exponential Backoff**:
  - All lines requiring translation in a song are sent in a **single batch request** from the background service worker (CORS-free).
  - Results are cached in `chrome.storage.local` using **text hash + target language** keys (`ytml_tr:<targetLang>:<hash>`) with automatic pruning.
  - Abstract provider support: **Free Google Translate** (default), **DeepL API (Free/Pro)**, and **LibreTranslate** (public or self-hosted).
  - Rate limits (HTTP 429) and transient network issues automatically retry with **exponential backoff** and fail gracefully (keeping original lyrics + local romanization visible without intrusive errors).
- **Full YouTube Music SPA Support & Mobile-Style Live Sync**:
  - Uses `MutationObserver` + `yt-navigate-finish` + gapless MSE-aware timing (`#movie_player` + `ytmusic-player-bar`) to track song changes and synced playback accurately.
  - **Multi-Source Lyrics Waterfall (8 External Providers + Internal YTM API)**: when lyrics are missing in YouTube Music (*"Lyrics not available"*), static-only, or when the Lyrics tab is not open, the extension resolves lyrics in order:
    1. **LRCLIB** (Tidal/Spotify/community `.lrc` + plain)
    2. **LyricsPlus** (**Apple Music, Musixmatch, Spotify**)
    3. **Better Lyrics** (**Apple Music TTML**)
    4. **NetEase Cloud Music** (Asian & Indonesian pop `.lrc`)
    5. **YouTube Video Captions** (manual subtitle/CC tracks directly from the YouTube Music video)
    6. **YouTube Music Internal API** (`/youtubei/v1/next` → `/browse`, no need to open the Lyrics tab)
    7. **Genius** (large global & indie lyrics archive)
    8. **KapanLagi Lirik** (Indonesian music archive)
    9. **Lyrics.ovh** (classic fallback)
    Results are cached locally in `chrome.storage.local`, with real-time active line highlight, auto-scroll, source badge, and **click-any-line to seek** — both in the YouTube Music Lyrics panel and inside the Miniplayer.
- **Spotify-Style Miniplayer (Document PiP / Popout Window + Stay on Top Toggle)**:
  - **Left-click the extension toolbar icon** (or the integrated **Miniplayer icon** in the YouTube Music player bar) to open or close the Miniplayer window styled with YouTube Music's dark palette (`#030303` & `#ff0033` accent).
  - **Settings Access**: Click the **Settings (`⚙`) button** inside the PiP/Popout window, **right-click the extension icon → `Extension Settings` / `Options`**, or **right-click the player-bar Miniplayer icon**.
  - **Stay on Top (`On Top` / Pin) Toggle** inside the Miniplayer:
    - **ON**: uses the *Document Picture-in-Picture API* (always floats on top of all desktop windows).
    - **OFF**: opens a *Standard Popout Window* (behaves like a normal desktop window).
  - Supports **Full-bleed HD Album Cover Mode** and **Live Synced Lyrics Mode**, both with smooth auto-collapsing bottom controls while playing and hovering to reveal controls, plus an ambient blurred backdrop.
  - Full playback controls (**Shuffle, Previous, Play/Pause, Next, Repeat**), responsive **Timestamp / Seek Slider** (works reliably down to the smallest window size), and **Audio Volume Slider + Mute/Unmute** synced 1:1 with `#movie_player` via `content/player-bridge.js` (`world: "MAIN"`).
  - **Fully Responsive Container Query Layouts**: adapts seamlessly from *Micro Bar* (cover + title/artist + Play/Pause + Next + seek slider), *Compact Rectangle*, *Vertical Mode*, up to *Wide 2-Column Landscape* (`width ≥ 560px`), and updates in real time even when the YouTube Music tab is in the background.

---

## Project Structure

```text
.
├── manifest.json                         # Manifest V3 extension configuration (minimal permissions)
├── package.json                          # Test & vendor bundle build scripts
├── config/
│   └── selectors.js                      # Centralized YouTube Music DOM selectors
├── background/
│   └── service-worker.js                 # MV3 service worker: detection, batch translation, romanization, cache, menus
├── content/
│   ├── player-bridge.js                  # Main-world bridge to #movie_player (volume, mute, seekTo, timing)
│   ├── floating-window.js                # Spotify-style Miniplayer (Document PiP / Popout Window + Stay on Top)
│   ├── content.js                        # SPA MutationObserver, synced/static lyrics detection, DOM renderer
│   └── styles.css                        # Lyrics, romanization, translation, and player-bar button styles
├── popup/
│   ├── popup.html                        # Extension settings menu UI
│   ├── popup.css                         # Dark theme styles for settings menu
│   └── popup.js                          # Settings logic, optional host permissions, & cache management
├── lib/
│   ├── settings.js                       # Default settings & chrome.storage.local helpers
│   ├── language-detector.js              # Per-line language detection (Unicode + chrome.i18n + ID/MS/EN disambiguation)
│   ├── synced-lyrics.js                  # Multi-source lyrics fetcher & LRC/TTML/XML/HTML parsers
│   ├── ytm-internal-lyrics.js            # YouTube Music internal lyrics fetcher (/youtubei/v1/next -> /browse)
│   ├── cache.js                          # chrome.storage.local translation cache (hash keys + auto-pruning)
│   ├── translators/
│   │   ├── base-translator.js            # Abstract BaseTranslator interface & withExponentialBackoff
│   │   ├── google-translator.js          # Free Google Translate provider (default)
│   │   ├── deepl-translator.js           # DeepL API provider (Free & Pro)
│   │   ├── libre-translator.js           # LibreTranslate provider (public & self-hosted)
│   │   └── index.js                      # Provider factory & translateSongBatch orchestrator
│   ├── romanizers/
│   │   ├── vendor-entry.js               # esbuild entry point for local romanization libraries
│   │   ├── kuromoji-mv3-loader.js        # MV3 Kuromoji dictionary loader (fetch + DecompressionStream)
│   │   ├── hepburn.js                    # Kana/Kuromoji -> Modified Hepburn converter
│   │   ├── devanagari.js                 # Devanagari/Hindi transliteration (schwa + matra + halant)
│   │   └── index.js                      # Local romanization orchestrator for all non-Latin scripts
│   └── vendor/
│       ├── romanizers-bundle.js          # Pre-built ESM bundle of local romanization libraries
│       └── kuromoji-dict/*.dat.gz        # Bundled Japanese morphological dictionary (12 gzipped files)
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── scripts/
│   ├── build-vendor.mjs                  # Rebuilds lib/vendor/romanizers-bundle.js & copies Kuromoji dict
│   └── generate-icons.mjs                # PNG extension icon generator
├── tests/
│   ├── cache.test.js
│   ├── floating-window.test.js
│   ├── language-detector.test.js
│   ├── romanizers.test.js
│   ├── selectors.test.js
│   ├── synced-lyrics.test.js
│   ├── translators.test.js
│   └── ytm-internal-lyrics.test.js
└── README.md
```

---

## Installation (Chrome / Chromium Browsers)

The extension is ready to load immediately (**the offline romanization bundle is pre-built in `lib/vendor/`** — no build step required):

1. Open your Chromium browser (Chrome, Edge, Brave, etc.) and navigate to:
   ```text
   chrome://extensions
   ```
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked**.
4. Select this extension folder (the directory containing `manifest.json`).
5. Open [https://music.youtube.com](https://music.youtube.com) and play any track.
6. **Left-click** the extension icon (or the Miniplayer icon in the YouTube Music player bar) to launch the Miniplayer, or click the **Settings (`⚙`)** button inside the Miniplayer / **right-click the extension icon → `Extension Settings`** to configure preferences.

### Local Development & Testing (Optional)

```bash
# Run all unit tests (Node.js >= 20)
npm test

# Rebuild the offline romanization vendor bundle after updating dependencies
npm run build:vendor
```

---

## Known Limitations

1. **Free Google Translate Rate Limits**: `translate.googleapis.com/translate_a/single` is an unofficial public endpoint without an API key. Although the extension uses **batching (1 request per song)** and **local caching**, playing many uncached songs rapidly may still trigger temporary HTTP 429 responses. When that happens, the extension retries with exponential backoff and falls back gracefully (showing original lyrics + local romanization). For heavy usage, switch to **DeepL API (Free)** or **LibreTranslate** in Extension Settings.
2. **Poetic Japanese Kanji Readings (*Ateji*)**: Kuromoji (IPADIC) is highly accurate for standard Japanese and most J-Pop lyrics, but some songs use non-standard poetic readings (*gikun/ateji*, e.g. writing `運命` while singing `sadame` instead of `unmei`). Offline romanization uses standard dictionary readings.
3. **Kuromoji Dictionary Cold Start**: On the first Japanese track after the service worker wakes from idle, loading and decompressing the local dictionary takes ~0.3–0.6 seconds in the background. Subsequent lines and tracks run in milliseconds while the service worker stays active.
4. **Arabic & Thai Short-Vowel Omission**: Modern Arabic text typically omits vowel marks (*tashkeel*) and Thai does not use spaces between words, so local transliteration produces consonant/syllable-based approximations without relying on external servers.
5. **Optional Host Permissions for DeepL & LibreTranslate**: To keep default permissions minimal, `manifest.json` only requests default access for YouTube Music and built-in lyrics/translation hosts. When you select **DeepL** or **LibreTranslate** in Extension Settings and click **Save Settings**, the browser will prompt you to grant host permission for that specific provider domain.
6. **Chrome Document PiP Activation Rules**: Switching from a Standard Popout Window back to an Always-on-Top PiP window requires a direct user click on the YouTube Music tab (via the player-bar Miniplayer icon) due to Chrome's Document Picture-in-Picture security model.

---

## Updating Selectors When YouTube Music UI Changes

All DOM selectors are centralized in **`config/selectors.js`** so you don't need to rewrite logic in `content/content.js`:

1. Open `https://music.youtube.com`, play a song with lyrics, and open the **Lyrics** tab.
2. Right-click a lyric line → **Inspect** to open Chrome DevTools.
3. Identify the updated tag/class selectors for:
   - **Lyrics tab**: typically `ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"]`.
   - **Synced lyrics**: container (`syncedLyricsContainer`) and each line (`syncedLyricsLine`).
   - **Static lyrics**: shelf container (`staticLyricsShelf`) and description text (`staticLyricsText`).
   - **Player bar metadata**: title (`songTitle`), artist (`songByline`), time display (`timeInfo`), and progress bar (`progressBar`).
4. Prepend the new selector to the top of the matching array in `config/selectors.js` (keeping older selectors below as fallbacks):
   ```js
   syncedLyricsContainer: [
     'new-selector-from-devtools', // <-- add at the top
     'ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] ytmusic-synced-lyrics-renderer',
     ...
   ],
   ```
5. Save the file, click **Reload (↻)** in `chrome://extensions`, and refresh YouTube Music.
