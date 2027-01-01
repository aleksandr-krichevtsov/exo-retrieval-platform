import { expect, test, type Page } from '@playwright/test';
import { csv, fillDetails, GRID, mockApi, R1, signIn } from './mock-api';
import { RetrievePage } from './pages/retrieve.page';
import { SignInPage } from './pages/sign-in.page';

test('UC-1 / S1: an invalid file is caught at once, a valid one is retrieved and the result page opens', async ({
  page,
}) => {
  const api = await mockApi(page);
  const signInPage = new SignInPage(page);
  const retrieve = new RetrievePage(page);
  await signInPage.signInAs('tom.novak@example.org');
  await expect(page).toHaveURL(/\/results$/); // S3 step 1: researchers start on My results
  await page.getByRole('link', { name: 'New retrieval' }).first().click();
  await expect(page.getByRole('heading', { name: 'New retrieval' })).toBeVisible();

  // The format panel says that it is a rule, not a form, and shows an example (UP-03).
  await expect(page.getByText('Nothing to fill in here')).toBeVisible();
  await expect(page.getByRole('figure')).toContainText('wavelength_um,depth,depth_err');

  // A1: checked when chosen, before any upload; nothing is sent and Run retrieval stays disabled.
  await retrieve.chooseSpectrum(
    csv(
      'short.csv',
      GRID.slice(0, 6).map((w) => `${w},0.0145,0.00004`),
    ),
  );
  await expect(retrieve.dropzone.getByRole('alert')).toHaveText(
    'This file has 6 wavelength bins. The model needs 8 bins on the demo-8 grid, from 1 to 7.3 µm.',
  );
  await expect(retrieve.stepper).toContainText('Validate (failed)');
  await expect(retrieve.runButton).toBeDisabled();
  await expect(page.getByText('Nothing was stored. Fix the file to continue.')).toBeVisible();
  expect(api.calls.filter((c) => c.startsWith('POST /retrieval/spectra'))).toHaveLength(0);

  // A valid file: Run retrieval → running → result page with values, spectrum plot and reliability.
  await retrieve.chooseSpectrum(csv('planet.csv'));
  await expect(page.getByText('8 wavelength bins on the demo-8 grid. The file is ready.')).toBeVisible();
  await expect(retrieve.runButton).toBeDisabled(); // US-5.1: the source and the pipeline are still missing
  await expect(page.getByText('Enter the source and the reduction pipeline to continue.')).toBeVisible();
  await retrieve.submit();
  await expect(page).toHaveURL(new RegExp(`/results/${R1}$`));
  await expect(page.getByRole('heading', { name: 'planet.csv', level: 1 })).toBeVisible();
  await expect(page.getByText('Retrieval finished')).toBeVisible();
  await expect(page.getByText('1040 to 1400').filter({ visible: true })).toBeVisible();
  // Phones and small tablets show the result in tabs (Parameters / Spectrum / Provenance).
  const spectrumTab = page.getByRole('tab', { name: 'Spectrum' });
  if (await spectrumTab.isVisible()) await spectrumTab.click();
  await expect(page.getByRole('img', { name: /Input spectrum planet.csv/ })).toBeVisible();
  if (await spectrumTab.isVisible()) await page.getByRole('tab', { name: 'Parameters' }).click();
  await expect(page.getByText(/Distance score 0.8, threshold 3.0/).filter({ visible: true })).toBeVisible();

  // S3 steps 3–4: sharing states the consequence before the confirmation; Cancel changes nothing (A2).
  await page.getByRole('button', { name: 'Share with registry' }).click();
  await expect(page.getByRole('dialog')).toContainText('A shared result cannot be changed or deleted.');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('UP-02: one lost request does not stop the result page; if the file stays lost, the menu and the session remain', async ({
  page,
}) => {
  // Five page loads, each with its waits; about 20 s in a browser that keeps a failed import.
  test.slow();
  await mockApi(page);
  await signIn(page);
  const retrieve = new RetrievePage(page);
  const file = '**/assets/result-detail-*.js';
  let lost = 1;
  let requests = 0;
  await page.route(file, (r) => (requests++ < lost ? r.abort('connectionreset') : r.continue()));

  await retrieve.goto();
  await retrieve.chooseSpectrum(csv('planet.csv'));
  await retrieve.submit();
  // Job, waits between the tries and, in a browser that keeps a failed import (Chromium 153), a reload.
  await expect(page.getByRole('heading', { name: 'planet.csv', level: 1 })).toBeVisible({ timeout: 15_000 });
  // Asked for again: by the same document, or after its reload.
  expect(requests).toBeGreaterThanOrEqual(2);

  // The connection stays down: the error is inside the page, the other sections work, and a reload needs no sign-in.
  lost = Infinity;
  await page.reload();
  await expect(page.getByRole('heading', { name: 'This page could not be opened' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'My results' }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This page could not be opened' })).toBeFocused();
  lost = 0;
  await page.getByRole('button', { name: 'Reload the page' }).click();
  await expect(page.getByRole('heading', { name: 'planet.csv', level: 1 })).toBeVisible();

  // The way named in the message: lost again, then over My results to the same result.
  lost = Infinity;
  await page.reload();
  await expect(page.getByRole('heading', { name: 'This page could not be opened' })).toBeVisible();
  lost = 0;
  await page.getByRole('link', { name: 'My results' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { name: 'My results', level: 1 })).toBeFocused();
  await page
    .getByRole('link', { name: new RegExp(R1.slice(0, 8)) })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'planet.csv', level: 1 })).toBeVisible();
});

/** Opens /reports inside the application, without a new document, while its page file cannot be loaded. */
async function openLostReports(page: Page, lostForDocuments = Infinity) {
  await mockApi(page);
  await signIn(page);
  const documents = { loaded: 0 };
  await page.route('**/assets/reports-*.js', (r) =>
    documents.loaded < lostForDocuments ? r.abort('connectionreset') : r.continue(),
  );
  await page.goto('/results');
  await expect(page.getByRole('heading', { name: 'My results', level: 1 })).toBeVisible();
  // A new document is counted when it is requested, so before any file that it asks for.
  page.on('request', (r) => {
    if (r.isNavigationRequest()) documents.loaded++;
  });
  await page.evaluate(() => {
    history.pushState({}, '', '/reports');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  return documents;
}

test('UP-02: a page file lost for a whole visit comes with one reload, in every browser', async ({ page }) => {
  const documents = await openLostReports(page, 1);
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
  expect(documents.loaded).toBe(1);
});

test('UP-02: a page file that stays lost reloads the document once, then the error is shown', async ({ page }) => {
  const documents = await openLostReports(page);
  await expect(page.getByRole('heading', { name: 'This page could not be opened' })).toBeFocused();
  await page.waitForTimeout(2500); // longer than all waits: nothing may follow
  expect(documents.loaded).toBe(1);
  await expect(page.getByRole('heading', { name: 'This page could not be opened' })).toBeVisible();
});

test('UP-02: without a connection the document is not reloaded, so the application stays', async ({ page }) => {
  await page.route(
    (url) => url.pathname === '/',
    (r) => (r.request().method() === 'HEAD' ? r.abort('internetdisconnected') : r.continue()),
  );
  const documents = await openLostReports(page);
  await expect(page.getByRole('heading', { name: 'This page could not be opened' })).toBeFocused();
  await page.waitForTimeout(2500);
  expect(documents.loaded).toBe(0);
});

test('UP-02: who has left before a page file was given up keeps what he was doing', async ({ page }) => {
  await mockApi(page);
  await signIn(page);
  const retrieve = new RetrievePage(page);
  await retrieve.goto();
  await retrieve.chooseSpectrum(csv('planet.csv'));
  let documents = 0;
  page.on('request', (r) => {
    if (r.isNavigationRequest()) documents++;
  });
  const file = '**/assets/reports-*.js';
  await page.route(file, (r) => r.abort('connectionreset'));
  await page.evaluate(() => {
    history.pushState({}, '', '/reports');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.waitForTimeout(100);
  await page.evaluate(() => history.back());
  await page.waitForTimeout(2500); // longer than all waits
  expect(documents).toBe(0);
  await expect(retrieve.dropzone).toContainText('planet.csv');
  // The next visit asks again.
  await page.unroute(file);
  await page.getByRole('link', { name: 'Reports' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
});

test('S1-E2: an expired session opens a sign-in dialog over the page; the chosen file stays', async ({ page }) => {
  await mockApi(page, { expireAfter: 5 });
  await signIn(page);
  const retrieve = new RetrievePage(page);
  await retrieve.goto();
  await retrieve.chooseSpectrum(csv('planet.csv'));
  await retrieve.submit();
  const dialog = page.getByRole('dialog', { name: 'Your session has expired' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('E-mail')).toHaveValue('tom.novak@example.org');
  await expect(retrieve.dropzone).toContainText('planet.csv');
  await expect(page).toHaveURL(/\/retrieve$/);
});

test('Validation: the sign-in form explains empty fields without calling the API', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/**', (r) => {
    calls += 1;
    return r.abort();
  });
  await page.goto('/sign-in');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Enter your e-mail address.')).toBeVisible();
  await expect(page.getByLabel('E-mail')).toHaveAttribute('aria-invalid', 'true');
  expect(calls).toBe(0);
});

test('Network failure: a clear message instead of a blank page', async ({ page }) => {
  await page.route('**/api/**', (r) => r.abort('connectionrefused'));
  await page.goto('/sign-in');
  await page.getByLabel('E-mail').fill('tom.novak@example.org');
  await page.getByLabel('Password', { exact: true }).fill('Test-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The server cannot be reached' })).toBeVisible();
});

test('404: an unknown result and an unknown address explain what happened', async ({ page }) => {
  await mockApi(page);
  await signIn(page);
  await page.goto('/results/cccccccc-0000-4000-8000-000000000009');
  await expect(page.getByRole('heading', { name: 'Result not found' })).toBeVisible();
  await page.goto('/results/not-an-id');
  await expect(page.getByRole('heading', { name: 'Result not found' })).toBeVisible();
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('Batches: every file is checked (in a Web Worker), files with errors are left out, the batch runs', async ({
  page,
}) => {
  const api = await mockApi(page);
  await signIn(page);
  await page.goto('/batches/new');
  await page.getByLabel('Spectrum files').setInputFiles([
    csv('a.csv'),
    csv(
      'short.csv',
      GRID.slice(0, 3).map((w) => `${w},0.0145,0.00004`),
    ),
  ]);
  await expect(page.getByText('1 file ready, 1 with errors (left out).')).toBeVisible();
  await expect(page.getByRole('row', { name: /short.csv/ })).toContainText('This file has 3 wavelength bins');
  await fillDetails(page);
  await page.getByLabel('Batch name').fill('Survey');
  await page.getByRole('button', { name: 'Run batch of 1' }).click();
  await expect(page).toHaveURL(/\/batches\/b0b0b0b0-/);
  await expect(page.getByRole('heading', { name: 'Survey', level: 1 })).toBeVisible();
  await expect(page.getByText('Batch finished')).toBeVisible();
  expect(api.batchBody).toEqual({
    label: 'Survey',
    spectrumIds: ['sp-1'],
    modelVersionId: '00000000-0000-4000-8000-000000000211',
  });
});

test('S1-E1: the service does not answer; Retry keeps the file and the model and runs again', async ({ page }) => {
  const api = await mockApi(page, { failFirstJob: true });
  await signIn(page);
  await page.goto('/retrieve');
  await page.getByLabel('Spectrum file').setInputFiles(csv('planet.csv'));
  await fillDetails(page);
  await page.getByRole('button', { name: 'Run retrieval' }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'The retrieval could not start' });
  await expect(alert).toContainText('The service did not answer. Try again in a minute.');
  await expect(page.getByTestId('dropzone')).toContainText('planet.csv');
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(page).toHaveURL(new RegExp(`/results/${R1}$`));
  // The file was uploaded once; Retry only created the job again.
  expect(api.calls.filter((c) => c.startsWith('POST /retrieval/spectra'))).toHaveLength(1);
  expect(api.calls.filter((c) => c.startsWith('POST /retrieval/jobs'))).toHaveLength(2);
});

test('Dialogs return the focus to the button that opened them', async ({ page }) => {
  await mockApi(page);
  await signIn(page);
  await page.goto(`/results/${R1}`);
  const share = page.getByRole('button', { name: 'Share with registry' });
  await share.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(share).toBeFocused();
});

test('S1-E1: the job fails while it runs (inference down); Retry queues it again and the result opens', async ({
  page,
}) => {
  const api = await mockApi(page, { failFirstRun: true });
  await signIn(page);
  await page.goto('/retrieve');
  await page.getByLabel('Spectrum file').setInputFiles(csv('planet.csv'));
  await fillDetails(page);
  await page.getByRole('button', { name: 'Run retrieval' }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'The retrieval could not start' });
  await expect(alert).toContainText('The service did not answer. Try again in a minute.');
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(page).toHaveURL(new RegExp(`/results/${R1}$`));
  expect(api.jobPosts).toBe(2);
  expect(api.calls.filter((c) => c.startsWith('POST /retrieval/spectra'))).toHaveLength(1);
});
