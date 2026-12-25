import { expect, test } from '@playwright/test';

import { KNOWN, mockRun, NEW, OLD, STEPS } from './redirect-fixture';

/**
 * `/workflows/{id}/steps/{path}` answers 308 to `/runs/{id}/steps/{path}` and the step view
 * opens in the left pane (orchestrator-ui-rebuild story 2-7, AC2; ARCHITECTURE.md UI-4).
 */

const DOT = 'epics.0.stories.0.build';
const BRACKET = 'epics[0].stories[0].build';
const ROW = STEPS.find((row) => row.path === BRACKET)!;

test('the step address answers 308 with the path kept, never cached', async ({ request }) => {
  const response = await request.get(`${OLD}/steps/${DOT}?x=1`, { maxRedirects: 0 });
  expect(response.status()).toBe(308);
  expect(response.headers()['location']).toBe(`${NEW}/steps/${DOT}?x=1`);
  expect(response.headers()['cache-control']).toBe('no-store');
});

test('the step view of that step opens in the left pane', async ({ page }) => {
  await mockRun(page);
  await page.route(`**/api/runs/${KNOWN}/steps/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        seq: ROW.seq,
        path: ROW.path,
        label: ROW.label,
        kind: ROW.kind,
        gate: ROW.gate,
        status: ROW.status,
        token: ROW.token,
        reason: null,
        with_resolved: {},
        attempts: [],
      }),
    }),
  );
  await page.goto(`${OLD}/steps/${DOT}`);
  await expect(page).toHaveURL(new RegExp(`/runs/${KNOWN}/steps/${DOT.replaceAll('.', '\\.')}$`));
  const view = page.getByTestId('rp-step-view');
  await expect(view).toBeVisible();
  await expect(view).toContainText(ROW.label);
});
