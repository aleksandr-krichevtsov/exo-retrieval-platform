import { expect, type Locator, type Page } from '@playwright/test';
import { fillDetails } from '../mock-api';

/** Page Object for New retrieval (`/retrieve`) and its dropzone / stepper controls. */
export class RetrievePage {
  readonly fileInput: Locator;
  readonly dropzone: Locator;
  readonly runButton: Locator;
  readonly stepper: Locator;

  constructor(private readonly page: Page) {
    this.fileInput = page.getByLabel('Spectrum file');
    this.dropzone = page.getByTestId('dropzone');
    this.runButton = page.getByRole('button', { name: 'Run retrieval' });
    this.stepper = page.getByRole('list', { name: 'Progress' });
  }

  async goto(): Promise<void> {
    await this.page.goto('/retrieve');
    await expect(this.page.getByRole('heading', { name: 'New retrieval' })).toBeVisible();
  }

  async chooseSpectrum(file: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
    await this.fileInput.setInputFiles(file);
  }

  /** Fills in the source, the reduction pipeline and the target, then runs the retrieval. */
  async submit(): Promise<void> {
    await fillDetails(this.page);
    await this.runButton.click();
  }
}
