import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { csv, mockApi, R1, signIn } from './mock-api';

/** Automated WCAG 2.1 A/AA check (axe-core) of every main page in both themes (UX spec, Section 12; NFR-7). */
const PAGES: { name: string; user?: string; path: string; ready: string }[] = [
  { name: 'Sign in', path: '/sign-in', ready: 'Sign in' },
  { name: 'Reset password', path: '/reset-password', ready: 'Reset your password' },
  { name: 'Create account', path: '/register', ready: 'Create an account' },
  { name: 'Not found', path: '/no-such-page', ready: 'Page not found' },
  { name: 'My results', user: 'tom.novak@example.org', path: '/results', ready: 'My results' },
  { name: 'New retrieval', user: 'tom.novak@example.org', path: '/retrieve', ready: 'New retrieval' },
  { name: 'Result', user: 'tom.novak@example.org', path: `/results/${R1}`, ready: 'planet.csv' },
  { name: 'Batches', user: 'tom.novak@example.org', path: '/batches', ready: 'Batches' },
  { name: 'New batch', user: 'tom.novak@example.org', path: '/batches/new', ready: 'New batch' },
  {
    name: 'Batch',
    user: 'tom.novak@example.org',
    path: '/batches/b0b0b0b0-0000-4000-8000-000000000001',
    ready: 'Survey',
  },
  { name: 'Reports', user: 'tom.novak@example.org', path: '/reports', ready: 'Reports' },
  { name: 'Live analytics', user: 'tom.novak@example.org', path: '/analytics', ready: 'Live analytics' },
  { name: 'Registry', user: 'anna.weber@example.org', path: '/registry', ready: 'Registry' },
  { name: 'Models and data', user: 'admin@example.org', path: '/admin/models', ready: 'Models and data' },
  { name: 'Assistant', user: 'tom.novak@example.org', path: '/assistant', ready: 'Assistant' },
  { name: 'Public result', path: '/public/exo.test.result-0001', ready: 'Result exo.test.result-0001' },
  { name: 'Design system', path: '/design-system', ready: 'Design system' },
];

for (const p of PAGES) {
  for (const theme of ['dark', 'light'] as const) {
    test(`axe: ${p.name}, theme ${theme === 'dark' ? 'Space' : 'Science'}`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('exo-theme', t), theme);
      await mockApi(page);
      if (p.user) await signIn(page, p.user);
      await page.goto(p.path);
      await expect(page.getByRole('heading', { level: 1, name: new RegExp(p.ready) })).toBeVisible();
      await page.waitForLoadState('networkidle');
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([]);
    });
  }
}

test('keyboard: the main task can be reached and started without a mouse', async ({ page }) => {
  await mockApi(page);
  await signIn(page);
  await page.goto('/retrieve');
  await page.keyboard.press('Tab'); // skip link
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    if (await page.getByRole('button', { name: 'choose a file' }).evaluate((el) => el === document.activeElement))
      break;
  }
  await expect(page.getByRole('button', { name: 'choose a file' })).toBeFocused();
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  await (await chooser).setFiles(csv('planet.csv'));
  // The source and the reduction pipeline (BA US-5.1) are typed on the way to the button.
  for (const name of ['Source', 'Reduction pipeline']) {
    const field = page.getByLabel(name);
    for (let i = 0; i < 25 && !(await field.evaluate((el) => el === document.activeElement)); i++)
      await page.keyboard.press('Tab');
    await expect(field).toBeFocused();
    await page.keyboard.type('Simulation');
  }
  const run = page.getByRole('button', { name: 'Run retrieval' });
  await expect(run).toBeEnabled();
  for (let i = 0; i < 25 && !(await run.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press('Tab');
  await expect(run).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'planet.csv', level: 1 })).toBeFocused();
});
