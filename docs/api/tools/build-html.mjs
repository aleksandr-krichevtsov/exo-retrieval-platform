/**
 * Step 4: builds reference/index.html, the reference as a page to read (Redoc), so that it works offline.
 *
 *   node build-html.mjs
 *
 * `redocly build-docs` makes a page that loads the Redoc viewer from cdn.redocly.com. Without internet such a page
 * shows only the overview. This script puts the same viewer file (redoc 3.0.1, the version the page asks for; its
 * SHA-384 is checked against the page's integrity attribute) into the page as a data URL, so the file opens from
 * the disk with no network. The viewer's usage telemetry is switched off (`telemetry: off` in redocly.yaml).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const out = new URL('../reference/index.html', import.meta.url);
execFileSync('npx', ['redocly', 'build-docs', '../reference/openapi.yaml', '--config', 'redocly.yaml', '-o', '../reference/index.html'], {
  cwd: new URL('.', import.meta.url),
  stdio: 'inherit',
});
let html = readFileSync(out, 'utf8');
const cdn = html.match(/https:\/\/cdn\.redocly\.com\/redoc\/v([\d.]+)\/bundles\/redoc\.standalone\.js/);
if (!cdn) throw new Error('The page does not load Redoc from the CDN any more; check build-html.mjs');
const integrity = html.match(/integrity="sha384-([^"]+)"/)?.[1];
const viewer = readFileSync(new URL('node_modules/redoc/bundles/redoc.standalone.js', import.meta.url));
const version = JSON.parse(readFileSync(new URL('node_modules/redoc/package.json', import.meta.url), 'utf8')).version;
if (version !== cdn[1]) throw new Error(`The page asks for Redoc ${cdn[1]}, installed is ${version}`);
if (!integrity) throw new Error('The page has no integrity attribute for Redoc; the file cannot be checked');
if (createHash('sha384').update(viewer).digest('base64') !== integrity) {
  throw new Error('The installed Redoc file differs from the one the page expects (SHA-384)');
}
html = html
  .replace(/<link rel="modulepreload" href="https:\/\/cdn\.redocly\.com[^>]*\/>/, '')
  .replace(`from "${cdn[0]}"`, `from "data:text/javascript;base64,${viewer.toString('base64')}"`);
if (html.includes('cdn.redocly.com/redoc')) throw new Error('A link to the CDN is left in the page');
if (!html.includes('"disableTelemetry":true')) throw new Error('Telemetry of the viewer is not disabled (telemetry: off in redocly.yaml)');
writeFileSync(out, html);
console.log(`index.html: Redoc ${version} embedded, ${(html.length / 1048576).toFixed(1)} MB, no network needed`);
