import { expect, test } from '@playwright/test';
import { mockApi } from './mock-api';
import { AnalyticsPageObject } from './pages/analytics.page';
import { SignInPage } from './pages/sign-in.page';

test('Live analytics: renders dynamic SSE stream updates, PII-anonymized actors, charts, and window filter switches', async ({
  page,
}) => {
  const state = await mockApi(page);
  const signIn = new SignInPage(page);
  const analytics = new AnalyticsPageObject(page);

  await signIn.signInAs('tom.novak@example.org');
  await expect(page).toHaveURL(/\/results$/);

  await analytics.goto();

  // Live SSE frames populate KPIs, charts, training progress, and anonymized event feed without page reload.
  await expect(page.getByText('anon_a1b2c3d4e5f6')).toBeVisible();
  await expect(page.getByText('240 ms').first()).toBeVisible();
  await expect(page.getByText(/M4-flow0/)).toBeVisible();
  await expect(page.getByRole('img', { name: /Pipeline events and completed jobs/ })).toBeVisible();
  await expect(page.getByRole('img', { name: /Inference latency average and p95/ })).toBeVisible();
  // Researcher must not see staff-only operational diagnostics.
  await expect(page.getByRole('heading', { name: 'Operational stream diagnostics' })).toHaveCount(0);

  // Switching sliding window opens a new filtered SSE stream cleanly.
  await analytics.selectWindow('1m');
  await expect.poll(() => state.calls.some((c) => c.includes('/analytics/v1/stream?window=1m'))).toBe(true);
});

test('Live analytics: shows unavailable banner on disconnect and recovers on reconnect; curator sees staff diagnostics', async ({
  page,
}) => {
  await mockApi(page, { analyticsFailFirst: true });
  const signIn = new SignInPage(page);
  const analytics = new AnalyticsPageObject(page);

  await signIn.signInAs('anna.weber@example.org');
  await expect(page).toHaveURL(/\/registry$/);

  await analytics.goto();

  // First 503 response triggers the prominent unavailable banner (Minimum FE #2).
  await expect(analytics.unavailableAlert).toBeVisible();

  // Reconnect button (or automatic backoff) fetches the stream and restores live data + staff diagnostics.
  await analytics.reconnectButton.click();
  await expect(page.getByText('anon_a1b2c3d4e5f6')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Operational stream diagnostics' })).toBeVisible();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await expect(page.getByText('connected', { exact: true })).toBeVisible();
});
