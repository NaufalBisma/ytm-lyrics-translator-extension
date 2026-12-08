/**
 * esbuild entry point that bundles all local romanization libraries into
 * a single ESM file (`lib/vendor/romanizers-bundle.js`) free of Node-specific I/O
 * and XMLHttpRequest (100% compatible with Chrome MV3 Service Workers).
 */

export { pinyin } from 'pinyin-pro';
export { convert as convertHangul } from 'hangul-romanization';
export { transliterate } from 'transliteration';
export { default as KuromojiTokenizer } from 'kuromoji/src/Tokenizer.js';
export { default as DynamicDictionaries } from 'kuromoji/src/dict/DynamicDictionaries.js';
