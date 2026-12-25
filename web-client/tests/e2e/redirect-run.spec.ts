import { expect, test } from '@playwright/test';

import { KNOWN, mockRun, NEW, OLD } from './redirect-fixture';

/**
 * `/workflows/{id}` answers 308 to `/runs/{id}` with the query kept and `no-store`
 * (orchestrator-ui-rebuild story 2-7, AC1; ARCHITECTURE.md UI-4). `/workflows/new` stays.
 */

test('the run address answers 308 to /runs/{id}, query kept, never cached', async ({ request }) => {
  const response = await request.get(`${OLD}?x=1`, { maxRedirects: 0 });
  expect(response.status()).toBe(308);
  expect(response.headers()['location']).toBe(`${NEW}?x=1`);
  expect(response.headers()['cache-control']).toBe('no-store');
});

test('a browser lands on the run page at /runs/{id}', async ({ page }) => {
  await mockRun(page);
  await page.goto(`${OLD}?x=1`);
  await expect(page).toHaveURL(new RegExp(`/runs/${KNOWN}\\?x=1$`));
  await expect(page.getByTestId('run-page')).toBeVisible();
});

test('/workflows/new is not redirected', async ({ request }) => {
  const response = await request.get('/workflows/new', { maxRedirects: 0 });
  expect(response.status()).toBe(200);
});
