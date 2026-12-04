/**
 * Adaptive UI audit of the running application (docs/adaptive/README.md).
 *
 *   node scripts/adaptive-audit.mjs http://localhost:8081 [viewports] [--text=larger]
 *
 * Needs the whole stack running (docker compose) and the test users of db/test-data. For every page and viewport it
 * reports: horizontal overflow of the page, content cut off in fixed or sticky bars, links and buttons smaller than
 * 44 x 44 px on touch screens, and pages without exactly one h1. Prints NO ISSUES when everything passes. `--text=larger` repeats the audit with the text
 * size Larger (125 %) of the Display settings.
 */
import { chromium, devices } from '@playwright/test';
const B = process.argv[2] ?? 'http://localhost:8081';
const textSize = (process.argv.find((a) => a.startsWith('--text=')) ?? '').slice(7) || null;
const PASSWORD = 'Test-password-1'; // documented password of the invented test users (README), not a secret
const VP = {
  'phone-portrait': { ...devices['Pixel 7'] },
  'phone-landscape': { ...devices['Pixel 7 landscape'] },
  'tablet-portrait': { ...devices['iPad (gen 7)'], defaultBrowserType: undefined },
  'tablet-landscape': { ...devices['iPad (gen 7) landscape'], defaultBrowserType: undefined },
  desktop: { viewport: { width: 1440, height: 900 } },
  zoom200: { viewport: { width: 720, height: 450 } },
  reflow320: { viewport: { width: 320, height: 256 } },
  watch: { viewport: { width: 200, height: 240 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  qhd: { viewport: { width: 2560, height: 1440 } },
  '4k': { viewport: { width: 3840, height: 2160 } },
  ultrawide: { viewport: { width: 3440, height: 1440 } },
};
const only = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3].split(',') : Object.keys(VP);
const PAGES = [
  [null, '/sign-in'],
  [null, '/register'],
  [null, '/reset-password'],
  [null, '/nope'],
  ['tom.novak@example.org', '/results'],
  ['tom.novak@example.org', '/retrieve'],
  ['tom.novak@example.org', 'RESULT'],
  ['tom.novak@example.org', '/batches'],
  ['tom.novak@example.org', '/batches/new'],
  ['tom.novak@example.org', '/reports'],
  ['anna.weber@example.org', '/registry'],
  ['admin@example.org', '/admin/models'],
  [null, 'PUBLIC'],
  [null, '/design-system'],
  // A user with two roles has five sections in the tab bar (the most of any user in the test data). She also owns
  // the batches of the test data, so the batch pages are opened as her.
  ['Lea.Martin@Example.org', '/results'],
  ['Lea.Martin@Example.org', '/batches'],
  ['Lea.Martin@Example.org', 'BATCH'],
  ['Lea.Martin@Example.org', '/registry'],
];
const browser = await chromium.launch();
const out = [];
for (const name of only) {
  const opts = { ...VP[name] };
  delete opts.defaultBrowserType;
  let ctx = null,
    user = undefined,
    page;
  for (const [u, p0] of PAGES) {
    if (u !== user) {
      if (ctx) await ctx.close();
      ctx = await browser.newContext(opts);
      if (textSize) await ctx.addInitScript((s) => localStorage.setItem('exo-text-size', s), textSize);
      page = await ctx.newPage();
      user = u;
      page.on('pageerror', (e) => out.push(`${name} PAGEERROR ${e.message}`));
      if (u) {
        await page.goto(B + '/sign-in');
        await page.getByLabel('E-mail').fill(u);
        await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
        await page.getByRole('button', { name: 'Sign in' }).click();
        await page.waitForURL((x) => !x.pathname.startsWith('/sign-in'));
      }
    }
    let p = p0;
    if (p === 'RESULT') {
      await page.goto(B + '/results');
      await page.waitForLoadState('networkidle');
      p = await page.locator('a[href^="/results/"]').first().getAttribute('href');
    }
    if (p === 'BATCH') {
      await page.goto(B + '/batches');
      await page.waitForLoadState('networkidle');
      p = await page.locator('a[href^="/batches/"]:not([href="/batches/new"])').first().getAttribute('href');
    }
    if (p === 'PUBLIC') p = '/public/exo.test.result-0001';
    await page.goto(B + p);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(250);
    const r = await page.evaluate((coarse) => {
      const W = document.documentElement.clientWidth;
      const overflow = document.documentElement.scrollWidth - W;
      const wide = [];
      const small = [];
      const vis = (el) => {
        const s = getComputedStyle(el);
        const b = el.getBoundingClientRect();
        return (
          s.visibility !== 'hidden' && s.display !== 'none' && b.width > 1 && b.height > 1 && !el.closest('.sr-only')
        );
      };
      for (const el of document.querySelectorAll('body *')) {
        if (!vis(el)) continue;
        const b = el.getBoundingClientRect();
        if (b.right > W + 1 && !el.closest('[class*=overflow-x-auto],[class*=overflow-y-auto]'))
          wide.push(el.tagName + '.' + String(el.className).slice(0, 40) + ' r=' + Math.round(b.right));
      }
      // Fixed and sticky bars (top bar, bottom tab bar) do not widen the page, so their overflow is checked apart:
      // content wider than the bar is cut off unless the bar scrolls.
      const cut = [];
      for (const el of document.querySelectorAll('body *')) {
        const st = getComputedStyle(el);
        if (!['fixed', 'sticky'].includes(st.position) || !vis(el)) continue;
        if (el.scrollWidth > el.clientWidth + 1 && !['auto', 'scroll'].includes(st.overflowX))
          cut.push(el.tagName + '.' + String(el.className).slice(0, 40));
      }
      if (coarse)
        for (const el of document.querySelectorAll(
          'a,button,input,select,[role=tab],label:has(input[type=checkbox])',
        )) {
          if (!vis(el) || el.matches('input[type=checkbox],input[type=file]')) continue;
          const b = el.getBoundingClientRect();
          const inlineText = el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.closest('p');
          if ((b.height < 43.5 || b.width < 43.5) && !inlineText)
            small.push(
              `${el.tagName} "${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 30)}" ${Math.round(b.width)}x${Math.round(b.height)}`,
            );
        }
      return {
        overflow,
        wide: wide.slice(0, 5),
        cut,
        small: [...new Set(small)].slice(0, 12),
        h1: document.querySelectorAll('h1').length,
      };
    }, !!opts.hasTouch);
    const issues = [];
    if (r.overflow > 1) issues.push('OVERFLOW ' + r.overflow + ' ' + r.wide.join(' | '));
    if (r.cut.length) issues.push('CUT ' + r.cut.join(' | '));
    if (r.small.length) issues.push('SMALL ' + r.small.join(' ; '));
    if (r.h1 !== 1) issues.push('H1=' + r.h1);
    if (issues.length) out.push(`${name} ${p0}: ${issues.join(' || ')}`);
  }
  await ctx.close();
}
await browser.close();
console.log(out.join('\n') || 'NO ISSUES');
