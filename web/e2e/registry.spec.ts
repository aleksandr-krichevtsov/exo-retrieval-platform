import { expect, test, type Page } from '@playwright/test';
import { mockApi, signIn } from './mock-api';
import { RegistryPage } from './pages/registry.page';
import { SignInPage } from './pages/sign-in.page';

test('UC-2 / S2: a curator sees what may leave the platform and exports the allowed results', async ({ page }) => {
  const api = await mockApi(page);
  const signInPage = new SignInPage(page);
  const registry = new RegistryPage(page);
  await signInPage.signInAs('anna.weber@example.org');
  await expect(page).toHaveURL(/\/registry$/);
  await expect(page.getByText('2 shared results · showing 1 to 2')).toBeVisible();

  const dialog = await registry.selectAllAndOpenExport();
  await expect(dialog).toHaveAccessibleName('Export 2 results');
  await expect(dialog.getByRole('alert')).toContainText('1 of 2 results cannot be exported');
  await expect(dialog.getByRole('row', { name: /bbbbbbbb|exo/ })).toContainText('Not allowed');
  await expect(dialog).toContainText('1 result becomes public'); // US-6.3, said before the export
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export 1 result' }).click();
  expect((await download).suggestedFilename()).toMatch(/^exo-export-.*\.(csv|json)$/);
  await expect(page.getByText('CSV and JSON files downloaded')).toBeVisible();
  expect(api.exportBodies).toHaveLength(2);
});

test('S2-A1: nothing found repeats the filters and offers Clear filters', async ({ page }) => {
  await mockApi(page);
  const signInPage = new SignInPage(page);
  const registry = new RegistryPage(page);
  await signInPage.signInAs('anna.weber@example.org');
  await registry.searchInput.fill('zzzz');
  await expect(page.getByRole('heading', { name: 'No shared results match these filters' })).toBeVisible();
  await expect(page.getByText('Nothing in the registry has an ID or checksum starting with zzzz.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).last().click();
  await expect(page.getByText('2 shared results · showing 1 to 2')).toBeVisible();
  // US-5.2: search by target
  await page.getByLabel('Target').fill('test planet');
  await expect(page).toHaveURL(/target=test\+planet/);
  await expect(page.getByText('2 shared results · showing 1 to 2')).toBeVisible();
  await page.getByLabel('Target').fill('WASP');
  await expect(page.getByText('Nothing in the registry has a target starting with WASP.')).toBeVisible();
});

test('Roles: a curator does not see researcher sections and gets an explanation on direct access', async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'anna.weber@example.org');
  await expect(page.getByRole('link', { name: 'New retrieval' })).toHaveCount(0);
  await page.goto('/retrieve');
  await expect(page.getByRole('heading', { name: 'This section needs the role researcher' })).toBeVisible();
});

/** On phones and tablets Sign out is in the user menu of the top bar; on desktops it is in the sidebar. */
async function openAccountMenuOnPhone(page: Page, name: string) {
  if (page.viewportSize()!.width < 1024)
    await page.getByRole('button', { name: `account and display for ${name}`, exact: false }).click();
}
async function signOutVisible(page: Page, name: string) {
  await openAccountMenuOnPhone(page, name);
  const button = page.getByRole('button', { name: `Sign out ${name}` }).filter({ visible: true });
  await expect(button).toBeVisible();
  await button.click();
}

test('Privacy: after sign-out the next user on the same tab sees nothing of the previous one', async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'tom.novak@example.org');
  await signOutVisible(page, 'Tom Novak');
  await expect(page).toHaveURL(/\/sign-in$/);
  await signIn(page, 'anna.weber@example.org');
  await expect(page).toHaveURL(/\/registry$/);
  await openAccountMenuOnPhone(page, 'Anna Weber');
  await expect(page.getByRole('button', { name: 'Sign out Anna Weber' }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText('Tom Novak')).toHaveCount(0);
});

test('BA 2.8: a user deletes the account after entering the password; a wrong password deletes nothing', async ({
  page,
}) => {
  const api = await mockApi(page);
  await signIn(page, 'tom.novak@example.org');
  if (page.viewportSize()!.width < 1024) await openAccountMenuOnPhone(page, 'Tom Novak');
  else await page.getByRole('button', { name: /^Tom Novak/ }).click();
  await page.getByRole('button', { name: 'Delete account…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete your account?' });
  await expect(dialog).toContainText('This cannot be undone.');
  await dialog.getByLabel('Your password').fill('Wrong-password-1');
  await dialog.getByRole('button', { name: 'Delete my account' }).click();
  await expect(dialog.getByText('The password is not correct.')).toBeVisible();
  expect(api.calls.filter((c) => c.startsWith('DELETE /assistant'))).toHaveLength(0);
  await dialog.getByLabel('Your password').fill('Test-password-1');
  await dialog.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(
    page.getByText('Your account and your conversations with the assistant have been deleted.'),
  ).toBeVisible();
  expect(api.calls.filter((c) => c.startsWith('DELETE /assistant/v1/profile'))).toHaveLength(1);
});
