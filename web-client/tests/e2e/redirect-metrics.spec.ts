import { expect, test, type Page } from '@playwright/test';

import { KNOWN, mockRun, NEW, OLD } from './redirect-fixture';

/**
 * `?tab=metrics` with `view`, `metrics`, `v` and `recalculate` reaches the run metrics page
 * (orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page, AC-2.2, AC-5.1;
 * ARCHITECTURE.md UI-4). Rewritten from epic 2's version, whose target was the run panel's
 * Metrics tab: `/workflows/{id}?tab=metrics` lands in one 308 hop, `/runs/{id}?tab=metrics`
 * answers its own 308, both drop `tab` and keep every other parameter.
 */

const PAGE = `/runs/${KNOWN}/metrics`;

async function mockPage(page: Page, versions: number[]): Promise<void> {
  await mockRun(page, 'done', versions);
  await page.route(`**/api/runs/${KNOWN}/analysis**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ run_id: KNOWN, version: 1, items: [], step_entries: [] }),
    }),
  );
}

const landed = (page: Page) => expect.poll(() => new URL(page.url()).pathname).toBe(PAGE);

test('tab=metrics&view=chart&metrics=all&v=2 opens the page in chart view, all metrics, v2', async ({
  page,
}) => {
  await mockPage(page, [1, 2, 3]);
  const asked = page.waitForRequest(
    (r) => /\/api\/runs\/[^/]+\/metrics\?/.test(r.url()) && r.url().includes('v=2'),
  );
  await page.goto(`${OLD}?tab=metrics&view=chart&metrics=all&v=2`);
  await expect(page).toHaveURL(new RegExp(`${PAGE}\\?view=chart&metrics=all&v=2$`));
  await landed(page);
  await expect(page.getByRole('heading', { level: 1, name: /^Metrics · / })).toBeVisible();
  await asked;
  await expect(page.getByRole('button', { name: 'CHART', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('button', { name: 'ALL METRICS', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'more' }).click();
  const menu = page.getByTestId('mp-menu');
  await expect(menu.getByText('Earlier calculations')).toBeVisible();
  await expect(menu.getByRole('button', { name: 'v2', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('/runs/{id}?tab=metrics&recalculate=1 answers 308 no-store and opens the Recalculate confirmation', async ({
  page,
  request,
}) => {
  const response = await request.get(`${NEW}?tab=metrics&recalculate=1`, { maxRedirects: 0 });
  expect(response.status()).toBe(308);
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(response.headers()['location']).toBe(`${PAGE}?recalculate=1`);

  await mockPage(page, [1]);
  await page.goto(`${NEW}?tab=metrics&recalculate=1`);
  await landed(page);
  await expect(page.getByTestId('wf-confirm-recalculate-line')).toBeVisible();
});

test('extra params kept, unknown v', async ({ page }) => {
  await mockPage(page, [1, 2, 3]);
  for (const from of [OLD, NEW]) {
    await page.goto(`${from}?tab=metrics&x=1&v=9`);
    await expect(page).toHaveURL(new RegExp(`${PAGE}\\?x=1&v=9$`));
    await landed(page);
    await expect(page.getByTestId('mp-missing-version')).toHaveText('calculation 9 does not exist');
    await expect(page.getByTestId('mp-head')).toContainText('calculation 3 ·');
  }
});
