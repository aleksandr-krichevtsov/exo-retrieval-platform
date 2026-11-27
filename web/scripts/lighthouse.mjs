/**
 * Lighthouse audit of the main pages, desktop and mobile (Direction 3 of the Frontend criterion).
 *
 *   node scripts/lighthouse.mjs http://localhost:8081 [outDir]
 *
 * Needs the whole stack running (docker compose) and the test users of db/test-data. Signs in through the form in
 * the audited tab, so the pages behind sign-in are measured as a user sees them. Writes a summary of every page
 * (summary.json, summary.md) and the full HTML reports of the result page (about 1 MB each, so not of every page) to
 * outDir (default: ../docs/frontend/lighthouse).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { startFlow, desktopConfig } from 'lighthouse';
import puppeteer from 'puppeteer-core';

const base = process.argv[2] ?? 'http://localhost:8081';
const out = process.argv[3] ?? new URL('../../docs/frontend/lighthouse/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const PASSWORD = 'Test-password-1'; // documented password of the invented test users (README), not a secret

const PAGES = [
  { name: 'sign-in', user: null, path: '/sign-in' },
  { name: 'my-results', user: 'tom.novak@example.org', path: '/results' },
  { name: 'new-retrieval', user: 'tom.novak@example.org', path: '/retrieve' },
  { name: 'result', user: 'tom.novak@example.org', path: 'first-result' },
  { name: 'registry', user: 'anna.weber@example.org', path: '/registry' },
];
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];

const port = 9333;
const server = await chromium.launch({ args: [`--remote-debugging-port=${port}`] });
const summary = [];
for (const formFactor of ['desktop', 'mobile']) {
  for (const p of PAGES) {
    const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` });
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    let path = p.path;
    if (p.user) {
      await page.goto(base + '/sign-in', { waitUntil: 'networkidle0' });
      await page.type('input[type=email]', p.user);
      await page.type('input[autocomplete=current-password]', PASSWORD);
      await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('button[type=submit]')]);
      if (path === 'first-result') {
        await page.goto(base + '/results', { waitUntil: 'networkidle0' });
        path = await page.$eval('a[href^="/results/"]', (a) => a.getAttribute('href'));
      }
    }
    const config = formFactor === 'desktop' ? desktopConfig : undefined;
    const flow = await startFlow(page, { config, flags: { onlyCategories: CATEGORIES, disableStorageReset: true } });
    await flow.navigate(base + path, { name: `${p.name} (${formFactor})` });
    const result = (await flow.createFlowResult()).steps[0].lhr;
    if (p.name === 'result') writeFileSync(`${out}/${p.name}-${formFactor}.html`, await flow.generateReport());
    const scores = Object.fromEntries(CATEGORIES.map((c) => [c, Math.round(result.categories[c].score * 100)]));
    summary.push({
      page: p.name,
      formFactor,
      ...scores,
      lcpMs: Math.round(result.audits['largest-contentful-paint'].numericValue),
      cls: result.audits['cumulative-layout-shift'].numericValue,
    });
    console.log(formFactor, p.name, scores);
    await context.close();
    browser.disconnect();
  }
}
await server.close();
writeFileSync(
  `${out}/summary.json`,
  JSON.stringify(
    {
      date: new Date().toISOString(),
      base,
      lighthouse: (await import('lighthouse/package.json', { with: { type: 'json' } })).default.version,
      summary,
    },
    null,
    2,
  ),
);
const md = [
  '| Page | Form factor | Performance | Accessibility | Best practices | SEO | LCP, ms | CLS |',
  '|---|---|---|---|---|---|---|---|',
]
  .concat(
    summary.map(
      (s) =>
        `| ${s.page} | ${s.formFactor} | ${s.performance} | ${s.accessibility} | ${s['best-practices']} | ${s.seo} | ${s.lcpMs} | ${s.cls.toFixed(3)} |`,
    ),
  )
  .join('\n');
writeFileSync(`${out}/summary.md`, md + '\n');
console.log(md);
