import { expect, type Locator, type Page } from '@playwright/test';

/** Page Object for the Live Analytics dashboard (`/analytics`). */
export class AnalyticsPageObject {
  readonly heading: Locator;
  readonly windowSelect: Locator;
  readonly eventTypeSelect: Locator;
  readonly reliabilitySelect: Locator;
  readonly pauseButton: Locator;
  readonly reconnectButton: Locator;
  readonly unavailableAlert: Locator;

  constructor(private readonly page: Page) {
    this.heading = page.getByRole('heading', { level: 1, name: 'Live analytics' });
    this.windowSelect = page.getByLabel('Sliding window');
    this.eventTypeSelect = page.getByLabel('Event type');
    this.reliabilitySelect = page.getByLabel('Reliability');
    this.pauseButton = page.getByRole('button', { name: /^(Pause|Resume) UI$/ });
    this.reconnectButton = page.getByRole('button', { name: /^Reconnect$/ });
    this.unavailableAlert = page.getByRole('alert').filter({ hasText: 'Live data is currently unavailable' });
  }

  async goto(): Promise<void> {
    await this.page.goto('/analytics');
    await expect(this.heading).toBeVisible();
  }

  async selectWindow(value: '1m' | '5m' | '15m'): Promise<void> {
    await this.windowSelect.selectOption(value);
  }
}
