#!/usr/bin/env node
// Builds docs/ux/ux-specification.pdf from ux-specification.html, diagrams/*.dot, screens/*.jpg, ../design-tokens.json and the tables of
// the usability test (../research/results, through scripts/ux-summary.mjs), so numbers in the PDF cannot differ from the tables.
//
//   node docs/ux/spec/build.mjs           needs: npm ci in web/, Graphviz (dot), Chromium of Playwright or PLAYWRIGHT_CHROMIUM_PATH
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseCsv, summarise } from '../../../scripts/ux-summary.mjs';

const here = fileURLToPath(new URL('./', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));
const { chromium } = createRequire(`${root}web/package.json`)('@playwright/test');
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const tokens = JSON.parse(readFileSync(`${here}../design-tokens.json`, 'utf8'));
const { dark, light } = tokens;

for (const f of readdirSync(`${here}diagrams`).filter((n) => n.endsWith('.dot')))
  execFileSync('dot', ['-Tsvg', `${here}diagrams/${f}`, '-o', `${here}diagrams/${f.replace('.dot', '.svg')}`]);

// WCAG 2.1 relative luminance and contrast ratio.
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const PAIRS = [['text', 'bg', 4.5, 'Body text on the page'], ['text', 'surface', 4.5, 'Body text on panels'], ['text', 'surface2', 4.5, 'Table header, hover row'], ['muted', 'bg', 4.5, 'Secondary text on the page'],
  ['muted', 'surface', 4.5, 'Secondary text on panels'], ['primary', 'bg', 4.5, 'Links, active navigation'], ['primary', 'surface', 4.5, 'Links on panels'], ['on-primary', 'primary-solid', 4.5, 'Primary button'],
  ['info', 'info-bg', 4.5, 'Info message, chip'], ['success', 'success-bg', 4.5, 'Success, In distribution'], ['warning', 'warning-bg', 4.5, 'Warning, Unusual input'], ['danger', 'danger-bg', 4.5, 'Error message, chip'],
  ['danger', 'surface', 4.5, 'Field error text'], ['control-border', 'surface', 3, 'Border of inputs'], ['focus', 'bg', 3, 'Focus ring'], ['plot-line', 'surface', 3, 'Plot line and points']];
const contrast = PAIRS.map(([f, b, min, use]) => {
  const r = [dark, light].map((t) => ratio(t[f], t[b]));
  if (r.some((x) => x < min)) throw new Error(`contrast of ${f} on ${b} is under ${min}:1`);
  return `<tr><td><code>${f}</code> on <code>${b}</code></td><td>${use}</td><td>${min.toFixed(1)}:1</td>${r.map((x) => `<td>${(Math.floor(x * 10) / 10).toFixed(1)}:1</td>`).join('')}</tr>`;
}).join('');
const ROLES = { bg: 'Page background', surface: 'Panels, sidebar, dialogs', surface2: 'Table header, selected item', border: 'Dividers, panel outlines', 'control-border': 'Outline of inputs', text: 'Main text', muted: 'Secondary text',
  primary: 'Links, active navigation', 'primary-solid': 'Primary button', focus: 'Focus ring', success: 'Success, In distribution', warning: 'Warning, Unusual input', danger: 'Errors', info: 'Neutral information, running', 'plot-line': 'Points and lines in plots' };
const swatch = (c) => `<td><i style="background:${c}"></i><code>${c}</code></td>`;
const colours = Object.entries(ROLES).map(([k, use]) => `<tr><td><code>${k}</code></td><td>${use}</td>${swatch(dark[k])}${swatch(light[k])}</tr>`).join('');

const table = (n) => parseCsv(readFileSync(`${here}../research/results/${n}.csv`, 'utf8'), n);
const s = summarise({ tasks: table('tasks'), sus: table('sus'), problems: table('problems') });
const clock = (x) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
const NAMES = { T1a: 'T1a First result page (UC-1)', T1b: 'T1b Read the temperature and its interval', T2: 'T2 Refused file and flagged result' };
const results = s.perTask.filter((t) => NAMES[t.task]).map((t) =>
  `<tr><td>${NAMES[t.task]}</td><td>${t.tried}</td><td>${t.success} of ${t.tried} (${Math.round((100 * t.success) / t.tried)} %)</td><td>${t.time ? `${clock(t.time.min)} and ${clock(t.time.max)}` : 'not measured'}</td><td>not observed</td><td>${t.ease ? t.ease.toFixed(1) : 'see T1b'}</td></tr>`).join('');
const DECISION = { fix: 'Changed', later: 'Later', no: 'No change' };
const problems = s.problems.map((p) =>
  `<tr><td class="nw">${p.id}</td><td>${p.severity}</td><td>${p.participants.replaceAll(' ', ', ')}</td><td>${esc(p.problem)}</td><td><b>${DECISION[p.decision]}.</b> ${esc(p.decision === 'fix' ? p.change.replace(/; commit .*$/, '') : p.reason)}</td></tr>`).join('');
const STATEMENTS = {
  'H-U1': ['A first-time user completes UC-1 quickly and alone', 'every participant completes T1a within 3:00 (NFR-6)'],
  'H-U2': ['A user understands what is wrong with a file and does not take a flagged result at face value', 'at least 2 of 3 complete T2'],
  'H-U3': ['A user shares a result knowing that it cannot be undone', 'at least 2 of 3 complete T3'],
  'H-U4': ['A user finds and exports exactly the results that were asked for', 'at least 2 of 3 complete T4'],
  'H-U5': ['The platform is perceived as at least averagely usable', 'mean SUS at least 68'],
};
const hypotheses = Object.entries(s.hypotheses).map(([k, v]) => `<tr><td class="nw">${k}</td><td>${STATEMENTS[k][0]}</td><td>${STATEMENTS[k][1]}</td><td>${v}</td></tr>`).join('');

const TITLES = { s1: 'Flow of scenario S1', s2: 'Flow of scenario S2', s3: 'Flow of scenario S3', navigation: 'Navigation scheme' };
// Inline, so that the diagrams use the fonts of the page. The IDs of Graphviz repeat in every file and are not needed.
const diagrams = Object.fromEntries(Object.entries(TITLES).map(([k, t]) => [k, readFileSync(`${here}diagrams/${k}.svg`, 'utf8')
  .replace(/^[\s\S]*?<svg/, `<svg role="img" aria-label="${t}"`).replace(/<!--[\s\S]*?-->|<title>[\s\S]*?<\/title>| id="[^"]*"/g, '')]));
let html = readFileSync(`${here}ux-specification.html`, 'utf8');
for (const [k, v] of Object.entries({ contrast, colours, results, problems, hypotheses, ...diagrams })) {
  if (!html.includes(`{{${k}}}`)) throw new Error(`{{${k}}} is not in the HTML`);
  html = html.replace(`{{${k}}}`, () => v);
}
const tmp = `${here}.build.html`;
writeFileSync(tmp, html);
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(tmp).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const broken = await page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src));
  if (broken.length) throw new Error(`images not found: ${broken.join(', ')}`);
  await page.pdf({ path: `${here}../ux-specification.pdf`, preferCSSPageSize: true, printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', tagged: true, outline: true,
    footerTemplate: '<div style="width:100%;font:7px sans-serif;color:#4A5470;padding:0 12mm;display:flex;justify-content:space-between"><span>UX Design Specification · Exo Retrieval platform · v0.2</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>' });
} finally {
  await browser.close();
  rmSync(tmp);
}
console.log('docs/ux/ux-specification.pdf written');
