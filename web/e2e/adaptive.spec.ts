import { expect, test, type Page } from '@playwright/test';
import { mockApi, signIn } from './mock-api';

/** Display settings are in the sidebar on desktops and in the user menu of the top bar on phones and tablets. */
async function openDisplaySettings(page: Page) {
  if (page.viewportSize()!.width < 1024) await page.getByRole('button', { name: /account and display for / }).click();
  else await page.getByRole('button', { name: 'Display settings' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

const rootFontPx = (page: Page) => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));

test('Display settings: text size and theme are applied at once and kept after a reload', async ({ page }) => {
  await mockApi(page);
  await signIn(page);
  await expect(page).toHaveURL(/\/results$/);
  expect(await rootFontPx(page)).toBe(16);
  await openDisplaySettings(page);
  await page.getByLabel(/Larger/).check();
  expect(await rootFontPx(page)).toBe(20);
  await page.getByLabel('Science (light)').check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'My results' })).toBeVisible();
  expect(await rootFontPx(page)).toBe(20);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('Display settings: "Same as device" follows the colour scheme of the system', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await mockApi(page);
  await signIn(page);
  await openDisplaySettings(page);
  await page.getByLabel('Space (dark)').check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('Same as device').check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('Device detection: type of screen, orientation, pointer and density are written to every page', async ({
  page,
  isMobile,
}) => {
  await mockApi(page);
  const html = page.locator('html');
  const size = page.viewportSize()!;
  // Same rule as use-device.ts: a phone has a short side under 480 px; then the width decides.
  const device = Math.min(size.width, size.height) < 480 ? 'phone' : size.width < 1024 ? 'tablet' : 'desktop';
  for (const path of ['/sign-in', '/design-system']) {
    await page.goto(path);
    await expect(html).toHaveAttribute('data-device', device);
    await expect(html).toHaveAttribute('data-orientation', size.height >= size.width ? 'portrait' : 'landscape');
    await expect(html).toHaveAttribute('data-pointer', isMobile ? 'coarse' : 'fine');
    await expect(html).toHaveAttribute('data-dpr', /^\d/);
    await expect(html).toHaveAttribute('data-folded', 'false');
  }
  // Rotating the phone (or resizing the window) updates the attributes without a reload.
  await page.setViewportSize({ width: size.height, height: size.width });
  await expect(html).toHaveAttribute('data-orientation', size.width >= size.height ? 'portrait' : 'landscape');
});

test('Design system page: every token pair of both themes passes its contrast minimum', async ({ page }) => {
  for (const theme of ['dark', 'light']) {
    await page.addInitScript((t) => localStorage.setItem('exo-theme', t), theme);
    await page.goto('/design-system');
    await expect(page.getByRole('heading', { level: 1, name: 'Design system' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.getByText(/:1, passes/)).toHaveCount(16);
    await expect(page.getByText(/:1, fails/)).toHaveCount(0);
  }
});

test.describe('touch screens', () => {
  test.skip(({ isMobile }) => !isMobile, 'phone only');

  test('every visible link and button is at least 44 by 44 px', async ({ page }) => {
    await mockApi(page);
    for (const path of ['/sign-in', '/results', '/batches', '/retrieve', '/reports']) {
      if (path === '/results') {
        await signIn(page);
        await expect(page).toHaveURL(/\/results$/);
      } else await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('a, button, input[type=checkbox], select')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            const box = el.closest('label')?.getBoundingClientRect() ?? r;
            return r.width > 2 && r.height > 2 && (box.width < 43.5 || box.height < 43.5);
          })
          .map((el) => `${el.tagName} "${el.textContent?.trim().slice(0, 30)}"`),
      );
      expect(small, path).toEqual([]);
    }
  });

  test('the bottom tab bar hides while the on-screen keyboard is open', async ({ page }) => {
    await mockApi(page);
    await signIn(page);
    const tabs = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(tabs).toBeVisible();
    // Playwright has no on-screen keyboard: set what the visualViewport hook sets when one opens.
    await page.evaluate(() => (document.documentElement.dataset.keyboard = 'open'));
    await expect(tabs).toBeHidden();
    await page.evaluate(() => (document.documentElement.dataset.keyboard = 'closed'));
    await expect(tabs).toBeVisible();
  });
});

test('desktop /sign-in and /register fit within a desktop viewport without vertical scroll (DEF-036)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'Desktop viewport check');
  await mockApi(page);
  for (const path of ['/sign-in', '/register']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const { scrollHeight, innerHeight } = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    }));
    expect(scrollHeight, `${path} should fit inside ${innerHeight}px`).toBeLessThanOrEqual(innerHeight);
  }
});
