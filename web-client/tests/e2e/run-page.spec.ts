import { expect, test, type Route } from '@playwright/test';

import { runDetail } from '../fixtures/run-detail';
import { PREVIEW_URL } from './config';

/**
 * The run page at `/runs/{id}` (orchestrator-ui-rebuild 2-1, AC5, AC8): a real 404 for an
 * address that names no run, and the frame — header, state block, four figures — for one
 * that does. The SSR existence read reaches the stub backend, which knows one run; the
 * island's two reads are mocked with `page.route()`.
 */

const KNOWN = '0193a000-0000-7000-8000-0000000000c4';
const UNKNOWN = '0193a000-0000-7000-8000-0000000000ff';

const DETAIL = runDetail([], {
  run: { id: KNOWN, status: 'running', budget_usd: '1000.00' },
  admitted_signals: ['pause', 'cancel'],
});

const METRICS = {
  items: [
    {
      attempt_n: null,
      carried_from: null,
      method_id: 'cost.gateway@1',
      metric_id: 'cost.gateway',
      missing: null,
      model: null,
      origin: null,
      partial_m: null,
      partial_n: null,
      repository: null,
      role: null,
      scope_key: KNOWN,
      scope_label: null,
      scope_type: 'run',
      source: null,
      unit: 'USD',
      value_num: '1234.560000',
    },
  ],
  latest: 1,
  run_id: KNOWN,
  values_so_far: true,
  version: 1,
};

const json = (body: unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

test('a run page address that is not a UUID answers 404', async ({ page }) => {
  const response = await page.goto(`${PREVIEW_URL}/runs/not-a-uuid`);
  expect(response?.status()).toBe(404);
});

test('unknown run id', async ({ page }) => {
  const response = await page.goto(`${PREVIEW_URL}/runs/${UNKNOWN}`);
  expect(response?.status()).toBe(404);
  await expect(page.getByText(`No run ${UNKNOWN} on this instance.`)).toBeVisible();
});

test('a known run renders the frame: header, state block and four figures', async ({ page }) => {
  await page.route(`**/api/runs/${KNOWN}/detail**`, json(DETAIL));
  await page.route(`**/api/runs/${KNOWN}/metrics/versions**`, json({ items: [] }));
  await page.route(`**/api/runs/${KNOWN}/metrics`, json(METRICS));
  await page.route(`**/api/runs/${KNOWN}/metrics?**`, json(METRICS));

  const response = await page.goto(`${PREVIEW_URL}/runs/${KNOWN}`);
  expect(response?.status()).toBe(200);

  const frame = page.getByTestId('run-page');
  await expect(frame.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('run 0193a000');
  await expect(frame.getByRole('button', { name: 'Cancel run…' })).toBeVisible();
  await expect(frame.getByRole('region', { name: 'State' })).toContainText('running');
  await expect(frame.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(frame.getByRole('listitem')).toHaveCount(4);
  await expect(frame.getByTestId('figure-cost')).toContainText('$1,234.56');
  await expect(frame.getByTestId('figure-cost')).toContainText('of $1,000.00 budget');
  // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
  await expect(frame.getByRole('link', { name: 'All metrics ›' })).toHaveAttribute(
    'href',
    `/runs/${KNOWN}/metrics`,
  );
});
