import { fileURLToPath } from 'node:url';
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { apiOrigin, appOrigin } from './origins';

export const corsHeaders = {
  'access-control-allow-origin': appOrigin,
  'access-control-allow-credentials': 'true',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
};

export async function routeLocalRequests(context: BrowserContext): Promise<void> {
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === appOrigin) return route.continue();
    if (url.origin === apiOrigin && url.pathname === '/health') {
      return route.fulfill({ status: 200, headers: corsHeaders });
    }
    if (url.origin === apiOrigin && url.pathname === '/auth/session') {
      return route.fulfill({ status: 401, headers: corsHeaders, json: { authenticated: false } });
    }
    return route.abort();
  });
}

export const test = base.extend({
  context: async ({ context }, use) => {
    await routeLocalRequests(context);
    await use(context);
  },
});

export const qaProject = fileURLToPath(new URL('../../case-tests/fixtures/qa-project.json', import.meta.url));

export async function importQaProject(page: Page): Promise<void> {
  await page.goto('/');
  // Wait for initial demo loading before replacing it through the normal project importer.
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles(qaProject);
  await expect(page.locator('[data-part-id="qa-short-1"]')).toBeVisible();
}

export function trackHeader(page: Page, name: string) {
  return page.locator('[data-track-id]').filter({ has: page.getByText(name, { exact: true }) });
}
