import { expect, test, type Page } from '@playwright/test';
import { csv, mockApi, R1, signIn } from './mock-api';
import { MARK, translatePage } from './translate';

/**
 * Usability test, problem UP-02: the browser of a participant translated the page, and the interface broke when the result
 * was to open. The same steps are done on the original and on the translated page; both must show the same texts.
 */
async function walk(page: Page, delay?: number) {
  const translated = delay !== undefined;
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => /render error|NotFoundError/.test(m.text()) && errors.push(m.text()));
  const shown: string[] = [];
  /** The texts of the page without the marks of the translator, after it had time to work. */
  const note = async () => {
    await page.waitForTimeout(350 + (delay ?? 0));
    const text = await page.locator('#root').innerText();
    if (translated) expect(text).toContain(MARK);
    shown.push(text.replaceAll(MARK, '').replace(/\s+/g, ''));
  };

  await mockApi(page);
  // Answers take as long as on a real network; otherwise a short text like "Running" is gone before it is translated.
  await page.route('**/api/retrieval/{spectra,jobs,jobs/*}', async (route) => {
    await new Promise((done) => setTimeout(done, 300));
    await route.fallback();
  });
  await signIn(page);
  await expect(page).toHaveURL(/\/results$/);
  if (translated) await translatePage(page, delay);
  await note();

  const menu = (path: string) => page.locator(`a[href="${path}"]`).filter({ visible: true }).first();
  await menu('/retrieve').click();
  await expect(page).toHaveURL(/\/retrieve$/);
  await note();

  // A refused file, then a correct one: the message and the steps change in place.
  const file = page.locator('input[type=file]').first();
  await file.setInputFiles(csv('broken.csv', ['1.0,0.0145,0.00004']));
  await note();
  await file.setInputFiles(csv('planet.csv'));
  await note();
  // By position, because the labels are translated: the source and the reduction pipeline.
  const details = page.locator('#main form input:not([type=file])');
  await details.nth(0).fill('Simulation');
  await details.nth(1).fill('none');
  await page.locator('button', { hasText: 'Run retrieval' }).click();
  await expect(page).toHaveURL(new RegExp(`/results/${R1}$`), { timeout: 15_000 });
  await expect(page.getByRole('heading', { level: 1 })).toContainText('planet.csv');
  await note();

  // Back to the list: filters change what is shown.
  await menu('/results').click();
  await expect(page).toHaveURL(/\/results$/);
  await note();
  for (const value of await page
    .locator('select')
    .first()
    .locator('option')
    .evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value))) {
    await page.locator('select').first().selectOption(value);
    await note();
  }
  return { shown, errors };
}

test('UP-02: a page translated by the browser works and shows the same texts as the original', async ({
  browser,
}, info) => {
  test.setTimeout(180_000);
  const run = async (delay?: number) => {
    const context = await browser.newContext(info.project.use);
    const result = await walk(await context.newPage(), delay);
    await context.close();
    return result;
  };
  const original = await run();
  // How fast a real translator follows a change is not known, so it is tried at once, soon and late.
  for (const delay of [0, 30, 300]) {
    const translated = await run(delay);
    expect(translated.errors, `translator after ${delay} ms`).toEqual([]);
    expect(translated.shown, `translator after ${delay} ms`).toEqual(original.shown);
  }
});
