// Builds the single, self-contained story page: viewer HTML/CSS/JS, fonts as
// data: URLs, and the stats JSON inline. A strict Content-Security-Policy means
// the page cannot make network requests, so nothing in it can leave the machine.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VIEWER = fileURLToPath(new URL('../../viewer/', import.meta.url));

// Load order matters: later files use helpers from earlier ones.
export const VIEWER_SCRIPTS = ['js/util.js', 'js/shapes.js', 'js/slides.js', 'js/share.js', 'js/engine.js'];

const FONTS = [
  ['Fraunces', 'fraunces.woff2', '100 900'],
  ['Bricolage', 'bricolage.woff2', '200 800'],
  ['JetBrains Mono', 'jetbrains-mono.woff2', '100 800'],
];

function read(rel) {
  return fs.readFileSync(path.join(VIEWER, rel), 'utf8');
}

function fontFaces() {
  return FONTS.map(([family, file, weight]) => {
    const b64 = fs.readFileSync(path.join(VIEWER, 'fonts', file)).toString('base64');
    return `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${b64}) format("woff2");font-weight:${weight};font-style:normal;font-display:block;}`;
  }).join('\n');
}

/** JSON that is safe to embed inside a <script> element. */
export function embedJson(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function renderHtml(data) {
  const tpl = read('index.html');
  const css = fontFaces() + '\n' + read('styles.css');
  const js = '(function(){"use strict";\n' + VIEWER_SCRIPTS.map(read).join('\n;\n') + '\n})();';
  const title = `Claude Wrapped ${data.label || ''}`.trim();
  // Use function replacers so `$` sequences in the payload are never treated as patterns.
  return tpl
    .replace('{{TITLE}}', () => title)
    .replace('/*{{CSS}}*/', () => css)
    .replace('{{DATA}}', () => embedJson(data))
    .replace('/*{{JS}}*/', () => js.replace(/<\/script/gi, '<\\/script'));
}

export function writeHtml(data, outFile) {
  const html = renderHtml(data);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, html, { mode: 0o600 });
  try {
    fs.chmodSync(outFile, 0o600); // also when overwriting an older story
  } catch {
    /* not supported on this file system */
  }
  return outFile;
}
