import { expect, test } from '@playwright/test';

import { KNOWN, mockRun, OLD } from './redirect-fixture';

/**
 * `?tab=metrics` with `view`, `metrics`, `v` and `recalculate` reaches the run panel's Metrics
 * tab, which honours them until epic 5's metrics page (orchestrator-ui-rebuild story 2-7, AC3;
 * ARCHITECTURE.md UI-4, UI-9).
 */

test('tab=metrics&view=chart&metrics=all&v=2 opens Metrics in chart view, all metrics, v2', async ({
  page,
}) => {
  await mockRun(page, 'done', [1, 2, 3]);
  const asked = page.waitForRequest(
    (r) => /\/api\/runs\/[^/]+\/metrics\?/.test(r.url()) && r.url().includes('v=2'),
  );
  await page.goto(`${OLD}?tab=metrics&view=chart&metrics=all&v=2`);
  await expect(page).toHaveURL(
    new RegExp(`/runs/${KNOWN}\\?tab=metrics&view=chart&metrics=all&v=2$`),
  );
  await expect(page.getByRole('tab', { name: 'Metrics' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'CHART', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('button', { name: 'ALL METRICS', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await asked;
  await expect(page.getByRole('button', { name: 'v2', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('tab=metrics&recalculate=1 on an ended run opens the Recalculate confirmation', async ({
  page,
}) => {
  await mockRun(page, 'done', [1]);
  await page.goto(`${OLD}?tab=metrics&recalculate=1`);
  await expect(page.getByRole('tab', { name: 'Metrics' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('wf-confirm-recalculate-line')).toBeVisible();
});
