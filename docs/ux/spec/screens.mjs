#!/usr/bin/env node
// Screenshots of the running application for the UX specification (ux-specification.html). They show real answers of the trained model
// for the files of docs/ux/research/materials, not mockups.
//
//   node docs/ux/spec/screens.mjs http://localhost:8081
// Needs: the stack with MODEL_BACKEND=surrogate, the seed db/scripts/load-abc-model.sh on a fresh database, npm ci in web/, and Chromium
// of Playwright (or PLAYWRIGHT_CHROMIUM_PATH). It signs in as the invented users of the seed and shares two results.
// With BATCH_DIR set to a folder of at least 240 spectrum files (ml/scripts/export_heldout_csv.py writes them), it also takes
// batch.jpg (a running batch) and analytics.jpg (Live analytics during a batch). The picture of the assistant is not made here:
// an answer needs a language model.
import { mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const { chromium } = createRequire(`${root}web/package.json`)('@playwright/test');
const BASE = process.argv[2] ?? 'http://localhost:8081';
const OUT = fileURLToPath(new URL('./screens/', import.meta.url));
const PASSWORD = 'Test-password-1'; // documented password of the invented test users, not a secret
const FILES = `${root}docs/ux/research/materials/`;
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH, args: ['--no-proxy-server'] });
const open = async (theme, height = 800) => {
  const context = await browser.newContext({ viewport: { width: 1440, height }, deviceScaleFactor: 1.5 });
  await context.addInitScript((t) => localStorage.setItem('exo-theme', t), theme);
  return context.newPage();
};
const shot = async (page, name, options = {}) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}${name}.jpg`, type: 'jpeg', quality: 84, animations: 'disabled', ...options });
  console.log(name);
};
const signIn = async (page, email) => {
  await page.goto(`${BASE}/sign-in`);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
  await page.waitForLoadState('networkidle');
};
// The origin of the spectra, the same words as in db/migrations/0013_known_spectra.sql.
const ABC = 'Simulation: ABC database, Zenodo 6770103 (CC BY 4.0)';
const describe = async (page, pipeline, target = '') => {
  await page.getByLabel('Source', { exact: true }).fill(ABC);
  await page.getByLabel('Reduction pipeline', { exact: true }).fill(pipeline);
  await page.getByLabel('Target (optional)').fill(target);
};
const NOISE = 'None: TauREx 3 forward model with Gaussian noise of one sigma added';
const TEST = 'None: TauREx 3 forward model, error bars multiplied by three and noise added for the usability test';
const run = async (page, file, pipeline, target) => {
  await page.goto(`${BASE}/retrieve`);
  await page.getByLabel('Spectrum file').setInputFiles(file);
  await describe(page, pipeline, target);
  await page.getByRole('button', { name: 'Run retrieval' }).click();
  await page.waitForURL(/results\/[0-9a-f-]{36}$/);
  await page.getByRole('heading', { name: 'Parameters' }).waitFor();
  await page.getByRole('button', { name: /Close|Dismiss/ }).click({ timeout: 1500 }).catch(() => undefined);
  return page.url();
};

// Researcher, theme Science: start page, format panel, refused file.
const day = await open('light');
await day.goto(`${BASE}/sign-in`);
await day.getByLabel('E-mail').fill('tom.novak@example.org');
await day.getByLabel('Password', { exact: true }).fill('not-the-password');
await day.getByRole('button', { name: 'Sign in' }).click();
await day.getByText('E-mail or password is not correct').waitFor();
await shot(day, 'sign-in-failed');
await signIn(day, 'tom.novak@example.org');
await day.getByText('No results yet').waitFor();
await shot(day, 'start-page');
await day.setViewportSize({ width: 1440, height: 1120 }); // the whole form with its button
await day.goto(`${BASE}/retrieve`);
await day.getByText('Example: the first rows').waitFor();
await shot(day, 'new-retrieval');
await day.getByLabel('Spectrum file').setInputFiles(`${FILES}planet_b.csv`);
await day.getByText('The column depth_err is missing').waitFor();
await shot(day, 'invalid-file');
await day.setViewportSize({ width: 1440, height: 800 });
const a = await run(day, `${FILES}planet_a.csv`, NOISE, 'ABC Planet_4');
await shot(day, 'result-science');
await run(day, `${FILES}planet_c.csv`, TEST);
await shot(day, 'result-unusual');

// A page file that cannot be loaded: the error stays inside the page (UP-02).
await day.goto(`${BASE}/results`);
await day.route('**/assets/reports-*.js', (r) => r.abort());
await day.getByRole('link', { name: 'Reports' }).first().click();
await day.getByText('This page could not be opened').waitFor();
await shot(day, 'page-error');

// The same result in theme Space, the share dialog, and two shared results for the registry.
const night = await open('dark');
await signIn(night, 'tom.novak@example.org');
await night.goto(a);
await night.getByRole('heading', { name: 'Parameters' }).waitFor();
await shot(night, 'result-space');
await night.getByRole('button', { name: 'Share with registry' }).click();
await shot(night, 'share-dialog');
await night.getByRole('button', { name: 'Cancel' }).click();
await night.goto(`${BASE}/results`);
await night.locator('table a[href^="/results/"]').first().waitFor();
const links = await night.locator('table a[href^="/results/"]').evaluateAll((l) => l.map((x) => x.href));
for (const url of links) {
  await night.goto(url);
  const share = night.getByRole('button', { name: 'Share with registry' });
  await night.getByRole('heading', { name: 'Parameters' }).waitFor();
  if (!(await share.isVisible())) continue;
  await share.click();
  await night.getByRole('dialog').getByRole('button', { name: 'Share with registry' }).click();
  await night.getByText('Result shared with the registry').waitFor();
}

// Curator: registry, export dialog, nothing found.
const curator = await open('dark');
await signIn(curator, 'anna.weber@example.org');
const boxes = curator.locator('tbody').getByRole('checkbox');
await boxes.nth(0).check();
await boxes.nth(1).check();
await shot(curator, 'registry');
await curator.getByRole('button', { name: 'Export selected' }).click();
await curator.getByRole('button', { name: /Export 2 results/ }).waitFor();
await shot(curator, 'export-dialog');
const light = await open('light');
await signIn(light, 'anna.weber@example.org');
await light.getByLabel(/ from$/).fill('5000');
await light.getByText('No shared results match these filters').waitFor();
await shot(light, 'registry-empty');

// A running batch and Live analytics while a batch runs (theme Science).
if (process.env.BATCH_DIR) {
  const files = readdirSync(process.env.BATCH_DIR)
    .filter((f) => f.endsWith('.csv'))
    .sort()
    .slice(0, 240)
    .map((f) => `${process.env.BATCH_DIR}/${f}`);
  if (files.length < 240) throw new Error('BATCH_DIR needs at least 240 .csv files');
  const page = await open('light');
  await signIn(page, 'tom.novak@example.org');
  const submit = async (part, label) => {
    await page.goto(`${BASE}/batches/new`);
    await page.getByLabel(/name|label/i).first().fill(label);
    await page.getByLabel('Spectrum files').setInputFiles(part);
    await page.getByText(`${part.length} files ready`).waitFor();
    await describe(page, NOISE);
    await page.getByRole('button', { name: /Run|Start|Submit/ }).click();
    await page.waitForURL(/batches\/[0-9a-f-]{36}$/);
  };
  // Waits until between a third and two thirds of the shown batch are done, so that the picture shows real progress.
  await submit(files.slice(0, 120), 'Survey batch 1');
  await page.waitForFunction(
    () => {
      const bar = document.querySelector('[role=progressbar]');
      const done = Number(bar?.getAttribute('aria-valuenow'));
      return done >= 40 && done < 110;
    },
    undefined,
    { timeout: 120_000, polling: 200 },
  );
  await shot(page, 'batch');
  await page.getByText('Batch finished').waitFor({ timeout: 180_000 });
  await submit(files.slice(120), 'Survey batch 2');
  await page.goto(`${BASE}/analytics`);
  await page.getByRole('heading', { name: 'Live analytics' }).waitFor();
  await page.waitForTimeout(8000);
  await shot(page, 'analytics');
}

// Component library: buttons, controls, messages and navigation on the page /design-system of the application.
for (const [theme, name] of [['dark', 'components-space'], ['light', 'components-science']]) {
  const page = await open(theme, 900);
  await page.goto(`${BASE}/design-system`);
  await page.waitForLoadState('networkidle');
  const part = (title) => page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) }).boundingBox();
  const [top, bottom] = [await part('Buttons: variants and states'), await part('Navigation and progress')];
  await shot(page, name, { fullPage: true, clip: { x: top.x - 16, y: top.y - 16, width: top.width + 32, height: bottom.y + bottom.height - top.y + 32 } });
}
await browser.close();
