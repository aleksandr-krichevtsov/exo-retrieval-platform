import { expect, test } from '@playwright/test';
import { mockApi } from './mock-api';
import { AssistantPageObject } from './pages/assistant.page';
import { SignInPage } from './pages/sign-in.page';

test('Assistant: streams an answer with source citation, opens settings and starts a new conversation', async ({
  page,
}) => {
  await mockApi(page);
  const signIn = new SignInPage(page);
  const assistant = new AssistantPageObject(page);

  await signIn.signInAs('tom.novak@example.org');
  await expect(page).toHaveURL(/\/results$/);

  await assistant.goto();
  await expect(assistant.addDocumentButton).toHaveCount(0); // researcher is not staff

  await assistant.ask('What is the OOD threshold?');
  await expect(page.getByText(/Mahalanobis OOD threshold 11\.65/)).toBeVisible();
  await page.getByText('Sources (1)').click();
  await expect(page.getByText(/Model card \(docs\/ml\/model-card\.md\)/)).toBeVisible();
  await expect(page.getByText(/licence: MIT/)).toBeVisible();
  await expect(page.getByText(/Model: gemini-3-flash-preview/)).toBeVisible();

  const dialog = await assistant.openSettings();
  await expect(dialog).toContainText("Google's Gemini API");
  await expect(dialog).toContainText('Hot Jupiters');
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(dialog).toBeHidden();

  await assistant.startNewConversation();
  await expect(page.getByText(/Mahalanobis OOD threshold 11\.65/)).toHaveCount(0);
  await expect(assistant.questionInput).toHaveValue('');
});

test('Assistant: curator sees Add document while rate-limit 429 displays Retry-After', async ({ page }) => {
  await mockApi(page, { assistantRateLimit: true });
  const signIn = new SignInPage(page);
  const assistant = new AssistantPageObject(page);

  await signIn.signInAs('anna.weber@example.org');
  await expect(page).toHaveURL(/\/registry$/);

  await assistant.goto();
  await expect(assistant.addDocumentButton).toBeVisible();

  await assistant.ask('Summarise calibration metrics');
  await expect(page.getByText(/Too many questions\./)).toBeVisible();
  await expect(page.getByText(/Try again in 9 s/)).toBeVisible();
});

test('Assistant: researcher attaches a PNG plot and receives a cited multimodal answer', async ({ page }) => {
  await mockApi(page);
  const signIn = new SignInPage(page);
  const assistant = new AssistantPageObject(page);

  await signIn.signInAs('tom.novak@example.org');
  await expect(page).toHaveURL(/\/results$/);
  await assistant.goto();

  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
    'base64',
  );
  await page.locator('#assistant-image-upload').setInputFiles({
    name: 'spectrum_plot.png',
    mimeType: 'image/png',
    buffer: tinyPng,
  });
  await expect(page.getByText('spectrum_plot.png')).toBeVisible();
  await expect(page.getByText(/not stored/i).first()).toBeVisible();

  await assistant.ask('What does this spectrum plot show?');
  await expect(page.getByText(/attached spectrum plot shows transit depth/i)).toBeVisible();
  await expect(page.getByText(/Attached image \[I1\]:/)).toBeVisible();
  await expect(page.getByText('I1', { exact: true })).toBeVisible();
});
