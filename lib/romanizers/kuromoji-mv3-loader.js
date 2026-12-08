/**
 * Kuromoji dictionary loader 100% compatible with Chrome Manifest V3 Service Workers
 * (uses fetch + DecompressionStream('gzip'), without XMLHttpRequest)
 * and supports local unit testing in Node.js (via dynamic import of node:fs/promises).
 */

import { KuromojiTokenizer, DynamicDictionaries } from '../vendor/romanizers-bundle.js';

const DICT_BASE_RELATIVE = 'lib/vendor/kuromoji-dict';

const DICT_FILES = [
  'base.dat.gz',
  'check.dat.gz',
  'tid.dat.gz',
  'tid_pos.dat.gz',
  'tid_map.dat.gz',
  'cc.dat.gz',
  'unk.dat.gz',
  'unk_pos.dat.gz',
  'unk_map.dat.gz',
  'unk_char.dat.gz',
  'unk_compat.dat.gz',
  'unk_invoke.dat.gz'
];

let tokenizerPromise = null;

/**
 * Decompresses a gzipped ArrayBuffer using the Web Streams `DecompressionStream` API
 * (available natively in Chromium MV3 Service Workers and Node.js >= 18).
 * @param {ArrayBuffer|Uint8Array} gzBuffer
 * @returns {Promise<ArrayBuffer>}
 */
async function gunzipToArrayBuffer(gzBuffer) {
  const bytes = gzBuffer instanceof Uint8Array ? gzBuffer : new Uint8Array(gzBuffer);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

/**
 * Loads one `.dat.gz` dictionary file from local extension assets (`chrome.runtime.getURL`)
 * or from the local filesystem when running unit tests in Node.js.
 * @param {string} filename
 * @returns {Promise<ArrayBuffer>}
 */
async function loadDictFileBuffer(filename) {
  // Path 1: Chrome Extension (Service Worker / Extension Page)
  if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
    const url = chrome.runtime.getURL(`${DICT_BASE_RELATIVE}/${filename}`);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to load local dictionary ${filename}: HTTP ${response.status}`);
    }
    const compressed = await response.arrayBuffer();
    return gunzipToArrayBuffer(compressed);
  }

  // Path 2: Node.js environment (local unit testing)
  const [{ readFile }, { fileURLToPath }, pathMod] = await Promise.all([
    import('node:fs/promises'),
    import('node:url'),
    import('node:path')
  ]);
  const currentDir = pathMod.dirname(fileURLToPath(import.meta.url));
  const fullPath = pathMod.resolve(currentDir, '..', 'vendor', 'kuromoji-dict', filename);
  const compressed = await readFile(fullPath);
  return gunzipToArrayBuffer(compressed);
}

/**
 * Loads and caches the singleton KuromojiTokenizer from the bundled local dictionary.
 * @returns {Promise<any>}
 */
export function getJapaneseTokenizer() {
  if (tokenizerPromise) return tokenizerPromise;

  tokenizerPromise = (async () => {
    const buffers = await Promise.all(DICT_FILES.map((file) => loadDictFileBuffer(file)));

    const [
      baseBuf,
      checkBuf,
      tidBuf,
      tidPosBuf,
      tidMapBuf,
      ccBuf,
      unkBuf,
      unkPosBuf,
      unkMapBuf,
      unkCharBuf,
      unkCompatBuf,
      unkInvokeBuf
    ] = buffers;

    const dic = new DynamicDictionaries();
    dic.loadTrie(new Int32Array(baseBuf), new Int32Array(checkBuf));
    dic.loadTokenInfoDictionaries(
      new Uint8Array(tidBuf),
      new Uint8Array(tidPosBuf),
      new Uint8Array(tidMapBuf)
    );
    dic.loadConnectionCosts(new Int16Array(ccBuf));
    dic.loadUnknownDictionaries(
      new Uint8Array(unkBuf),
      new Uint8Array(unkPosBuf),
      new Uint8Array(unkMapBuf),
      new Uint8Array(unkCharBuf),
      new Uint32Array(unkCompatBuf),
      new Uint8Array(unkInvokeBuf)
    );

    return new KuromojiTokenizer(dic);
  })().catch((err) => {
    // Reset promise so subsequent attempts can retry
    tokenizerPromise = null;
    throw err;
  });

  return tokenizerPromise;
}
