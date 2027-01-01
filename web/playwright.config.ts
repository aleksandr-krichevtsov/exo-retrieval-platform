import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests of the interface. The API is mocked in the browser (e2e/mock-api.ts), so the tests
 * need no backend; the full stack is checked separately by scripts/e2e.sh.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  // The GitHub runner is slower than a workstation: under parallel load a few page loads took longer than the 5 s default
  // (CI run #21, 18.12.2026: 16 different tests failed in two attempts, none in a third local run on one worker). In CI a
  // failed test is retried up to twice and the report marks it "flaky"; locally a failure still fails at once.
  retries: process.env.CI ? 2 : 0,
  expect: { timeout: process.env.CI ? 10_000 : 5_000 },
  reporter: [
    ['list'],
    ['junit', { outputFile: 'test-results/junit.xml' }],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    // On GitHub the failed and flaky tests are also annotations of the run, readable on the run page itself.
    ...(process.env.GITHUB_ACTIONS ? ([['github']] as const) : []),
  ],
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure-and-retries',
    ...(process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } }
      : {}),
  },
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
});
