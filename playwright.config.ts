import { defineConfig, devices } from '@playwright/test';
import { apiOrigin, appOrigin } from './e2e/fixtures/origins';

export default defineConfig({
  testDir: 'e2e',
  outputDir: '.tmp/playwright/results',
  reporter: [['list'], ['html', { outputFolder: '.tmp/playwright/report', open: 'never' }]],
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 1000 },
    baseURL: appOrigin,
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
  },
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${new URL(appOrigin).port} --strictPort`,
    url: appOrigin,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      VITE_API_URL: apiOrigin,
      VITE_SITE_URL: appOrigin,
      VITE_NOTICE_APP_ID: '',
      VITE_LOGIN_HOSTS: '127.0.0.1',
      VITE_TURN_SERVER_URL: '',
    },
  },
});
