/**
 * Screenshots of the built interface for the Adaptive UI specification (docs/adaptive/README.md).
 *
 *   node scripts/adaptive-screens.mjs http://localhost:8081 [outDir]
 *
 * Needs the whole stack running (docker compose) and the test users of db/test-data. Takes the key screens on phone,
 * tablet and desktop in both themes, the extra screens (landscape, 200 % zoom, 320 px, watch, QHD, 4K, ultrawide, display
 * settings, larger text) and the component states of the design system page. Default outDir: docs/adaptive/screens.
 */
import { chromium, devices } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const B = process.argv[2] ?? 'http://localhost:8081';
const OUT =
  process.argv[3] && !process.argv[3].startsWith('--')
    ? process.argv[3]
    : new URL('../../docs/adaptive/screens/', import.meta.url).pathname;
// --only=name1,name2 takes just these screenshots (names as in docs/adaptive/screens, without .jpg/.png).
const ONLY = process.argv
  .find((a) => a.startsWith('--only='))
  ?.slice(7)
  .split(',');
const wanted = (name) => !ONLY || ONLY.includes(name);
const PASSWORD = 'Test-password-1'; // documented password of the invented test users (README), not a secret
mkdirSync(OUT, { recursive: true });
const strip = (d) => {
  const o = { ...d };
  delete o.defaultBrowserType;
  return o;
};
const VP = {
  phone: strip(devices['Pixel 7']),
  'phone-landscape': strip(devices['Pixel 7 landscape']),
  tablet: strip(devices['iPad (gen 7)']),
  'tablet-landscape': strip(devices['iPad (gen 7) landscape']),
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  zoom200: { viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 },
  reflow320: { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2 },
  watch: { viewport: { width: 200, height: 240 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  qhd: { viewport: { width: 2560, height: 1440 }, deviceScaleFactor: 0.5 },
  '4k': { viewport: { width: 3840, height: 2160 }, deviceScaleFactor: 0.5 },
  ultrawide: { viewport: { width: 3440, height: 1440 }, deviceScaleFactor: 0.5 },
};
const USERS = { tom: 'tom.novak@example.org', anna: 'anna.weber@example.org' };
const browser = await chromium.launch();
async function ctxFor(vp, theme, extra = {}) {
  const ctx = await browser.newContext({ ...VP[vp], ...extra });
  await ctx.addInitScript(
    ([t, s]) => {
      localStorage.setItem('exo-theme', t);
      if (s) localStorage.setItem('exo-text-size', s);
    },
    [theme, extra.textSize],
  );
  return ctx;
}
async function signIn(page, who) {
  await page.goto(B + '/sign-in');
  await page.getByLabel('E-mail').fill(USERS[who]);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((x) => !x.pathname.startsWith('/sign-in'));
}
async function go(page, path) {
  if (path === 'RESULT') {
    await page.goto(B + '/results');
    await page.waitForLoadState('networkidle');
    path = await page.locator('a[href^="/results/"]').first().getAttribute('href');
  }
  await page.goto(B + path);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(400);
}
async function shot(page, name, full) {
  if (!wanted(name)) return;
  await page.screenshot({
    path: `${OUT}/${name}.jpg`,
    type: 'jpeg',
    quality: 82,
    fullPage: !!full,
    animations: 'disabled',
  });
  console.log(name);
}
const MAIN = [
  ['sign-in', null, '/sign-in'],
  ['results', 'tom', '/results'],
  ['result', 'tom', 'RESULT'],
  ['retrieve', 'tom', '/retrieve'],
  ['registry', 'anna', '/registry'],
];
for (const vp of ['phone', 'tablet', 'desktop']) {
  for (const theme of ['dark', 'light']) {
    for (const who of [null, 'tom', 'anna']) {
      const ctx = await ctxFor(vp, theme);
      const page = await ctx.newPage();
      if (who) await signIn(page, who);
      for (const [n, u, p] of MAIN.filter((m) => m[1] === who)) {
        await go(page, p);
        await shot(page, `${vp}-${theme === 'dark' ? 'space' : 'science'}-${n}`, false);
      }
      await ctx.close();
    }
  }
}
// Extras, Space theme.
const extra = [
  ['phone-landscape', 'tom', 'RESULT', 'phone-landscape-result'],
  ['tablet-landscape', 'anna', '/registry', 'tablet-landscape-registry'],
  ['zoom200', 'tom', 'RESULT', 'zoom200-result'],
  ['reflow320', 'tom', '/results', 'reflow320-results'],
  ['watch', 'tom', '/results', 'watch-results'],
  ['watch', 'tom', '/retrieve', 'watch-retrieve'],
  ['ultrawide', 'tom', 'RESULT', 'ultrawide-result'],
  ['qhd', 'tom', 'RESULT', 'qhd-result'],
  ['4k', 'tom', 'RESULT', '4k-result'],
];
for (const [vp, who, p, name] of extra) {
  if (!wanted(name)) continue;
  const ctx = await ctxFor(vp, 'dark');
  const page = await ctx.newPage();
  if (who) await signIn(page, who);
  await go(page, p);
  // Phone in landscape: show the tabs of the result, which start below the first screen.
  if (name === 'phone-landscape-result') {
    // Scroll the tab list to just under the sticky top bar.
    await page.evaluate(() => {
      const tabs = document.querySelector('[role=tablist]');
      if (tabs) window.scrollTo(0, tabs.getBoundingClientRect().top + window.scrollY - 70);
    });
    await page.waitForTimeout(200);
  }
  await shot(page, name, false);
  await ctx.close();
}
// Display settings: phone user menu and desktop dialog; text size Larger on the phone.
{
  const ctx = await ctxFor('phone', 'dark');
  const page = await ctx.newPage();
  await signIn(page, 'tom');
  await go(page, '/results');
  await page.getByRole('button', { name: /account and display for / }).click();
  await page.waitForTimeout(300);
  await shot(page, 'phone-account-menu', false);
  await ctx.close();
}
{
  const ctx = await ctxFor('desktop', 'light');
  const page = await ctx.newPage();
  await signIn(page, 'tom');
  await go(page, '/results');
  await page.getByRole('button', { name: 'Display settings' }).click();
  await page.waitForTimeout(300);
  await shot(page, 'desktop-display-settings', false);
  await ctx.close();
}
{
  const ctx = await ctxFor('phone', 'dark', { textSize: 'larger' });
  const page = await ctx.newPage();
  await signIn(page, 'tom');
  await go(page, 'RESULT');
  await shot(page, 'phone-text-larger-result', false);
  await ctx.close();
}

// Component states on the design system page (not part of an --only run).
if (ONLY) {
  await browser.close();
  process.exit(0);
}
for (const theme of ['dark', 'light']) {
  const t = theme === 'dark' ? 'space' : 'science';
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await c.addInitScript((x) => localStorage.setItem('exo-theme', x), theme);
  const p = await c.newPage();
  await p.goto(B + '/design-system');
  await p.waitForLoadState('networkidle');
  await p.waitForTimeout(300);
  const shot = async (loc, name) => {
    await loc.screenshot({ path: `${OUT}/state-${t}-${name}.png`, animations: 'disabled' });
    console.log(name);
  };
  const primary = p.getByRole('button', { name: 'Primary', exact: true });
  await shot(primary, 'button-default');
  await primary.hover();
  await p.waitForTimeout(150);
  await shot(primary, 'button-hover');
  await p.mouse.move(0, 0);
  // Keyboard focus: focus the element before, then Tab, so :focus-visible applies.
  await p.getByRole('link', { name: /start page/ }).focus();
  await p.keyboard.press('Tab');
  for (let i = 0; i < 40 && !(await primary.evaluate((el) => el === document.activeElement)); i++)
    await p.keyboard.press('Tab');
  const box = await primary.boundingBox();
  await p.screenshot({
    path: `${OUT}/state-${t}-button-focus.png`,
    clip: { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 },
  });
  console.log('focus');
  await shot(p.getByRole('button', { name: 'Disabled', exact: true }), 'button-disabled');
  await shot(p.getByRole('button', { name: 'Loading', exact: true }), 'button-loading');
  const fields = p.locator('section', { has: p.getByRole('heading', { name: 'Form controls' }) });
  await shot(fields, 'form-controls');
  await shot(p.locator('section', { has: p.getByRole('heading', { name: 'Status and messages' }) }), 'status');
  await shot(p.locator('section', { has: p.getByRole('heading', { name: 'Navigation and progress' }) }), 'navigation');
  await p.screenshot({ path: `${OUT}/ds-${t}-desktop-full.jpg`, type: 'jpeg', quality: 82, fullPage: true });
  await c.close();
}
const ph = await browser.newContext({ ...devices['Pixel 7'] });
await ph.addInitScript(() => localStorage.setItem('exo-theme', 'light'));
const pp = await ph.newPage();
await pp.goto(B + '/design-system');
await pp.waitForLoadState('networkidle');
await pp.screenshot({ path: `${OUT}/ds-science-phone.jpg`, type: 'jpeg', quality: 82 });
await browser.close();
