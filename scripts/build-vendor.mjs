/**
 * Build script to bundle local romanization libraries into `lib/vendor/`
 * so the Chrome MV3 extension runs 100% offline without requiring
 * `node_modules` when loaded via chrome://extensions (Load unpacked).
 *
 * Output:
 * - lib/vendor/romanizers-bundle.js (ESM bundle: pinyin-pro, hangul-romanization, transliteration, kuromoji-core)
 * - lib/vendor/kuromoji-dict/*.dat.gz (Japanese morphological dictionary for Kanji -> Hepburn readings)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const vendorDir = path.join(rootDir, 'lib', 'vendor');
const dictTargetDir = path.join(vendorDir, 'kuromoji-dict');
const dictSourceDir = path.join(rootDir, 'node_modules', 'kuromoji', 'dict');

fs.mkdirSync(vendorDir, { recursive: true });

// 1. Bundle romanization libraries into a single ESM file for MV3 Service Worker & Node.js
await esbuild.build({
  entryPoints: [path.join(rootDir, 'lib', 'romanizers', 'vendor-entry.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome110'],
  outfile: path.join(vendorDir, 'romanizers-bundle.js'),
  minify: true,
  define: {
    'process.env.NODE_ENV': '"production"'
  },
  banner: {
    js: '/* Bundled local romanization libraries (pinyin-pro, hangul-romanization, transliteration, kuromoji) */'
  }
});

// 2. Copy compressed Kuromoji dictionary files (.dat.gz) for local Japanese Kanji analysis
if (fs.existsSync(dictSourceDir)) {
  fs.mkdirSync(dictTargetDir, { recursive: true });
  const files = fs.readdirSync(dictSourceDir).filter((f) => f.endsWith('.dat.gz'));
  for (const file of files) {
    fs.copyFileSync(path.join(dictSourceDir, file), path.join(dictTargetDir, file));
  }
  console.log(`Copied ${files.length} kuromoji dictionary files to lib/vendor/kuromoji-dict/`);
} else {
  console.warn('Warning: node_modules/kuromoji/dict not found.');
}

const bundleSizeKb = (
  fs.statSync(path.join(vendorDir, 'romanizers-bundle.js')).size / 1024
).toFixed(1);
console.log(`Built lib/vendor/romanizers-bundle.js (${bundleSizeKb} KB)`);
