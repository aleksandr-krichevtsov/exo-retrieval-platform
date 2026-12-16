import { expect, type Locator, type Page } from '@playwright/test';

/** Page Object for the AI Assistant screen (`/assistant`). */
export class AssistantPageObject {
  readonly heading: Locator;
  readonly questionInput: Locator;
  readonly sendButton: Locator;
  readonly newConversationButton: Locator;
  readonly settingsButton: Locator;
  readonly addDocumentButton: Locator;

  constructor(private readonly page: Page) {
    this.heading = page.getByRole('heading', { level: 1, name: 'Assistant' });
    this.questionInput = page.getByLabel('Your question');
    this.sendButton = page.getByRole('button', { name: /^Send$/i });
    this.newConversationButton = page.getByRole('button', { name: 'New conversation', exact: true });
    this.settingsButton = page.getByRole('button', { name: 'Settings', exact: true });
    this.addDocumentButton = page.getByRole('button', { name: 'Add document', exact: true });
  }

  async goto(): Promise<void> {
    await this.page.goto('/assistant');
    await expect(this.heading).toBeVisible();
  }

  async ask(question: string): Promise<void> {
    await this.questionInput.fill(question);
    await this.sendButton.click();
  }

  async openSettings(): Promise<Locator> {
    await this.settingsButton.click();
    const dialog = this.page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    return dialog;
  }

  async startNewConversation(): Promise<void> {
    await this.newConversationButton.click();
  }
}
