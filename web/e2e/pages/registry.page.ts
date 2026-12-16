import { expect, type Locator, type Page } from '@playwright/test';

/** Page Object for the Curator Registry (`/registry`) and Export dialog. */
export class RegistryPage {
  readonly searchInput: Locator;
  readonly selectAllCheckbox: Locator;
  readonly exportSelectedButton: Locator;

  constructor(private readonly page: Page) {
    this.searchInput = page.getByLabel('Search', { exact: true });
    this.selectAllCheckbox = page.getByLabel('Select all results on this page').filter({ visible: true });
    this.exportSelectedButton = page.getByRole('button', { name: /Export selected/ });
  }

  async goto(): Promise<void> {
    await this.page.goto('/registry');
    await expect(this.page.getByRole('heading', { name: 'Registry', level: 1 })).toBeVisible();
  }

  async selectAllAndOpenExport(): Promise<Locator> {
    await this.selectAllCheckbox.check();
    await this.exportSelectedButton.click();
    const dialog = this.page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    return dialog;
  }
}
