import { expect, test, type Page, type Route } from '@playwright/test';

import { twoEpicGraph, twoEpicSteps } from '../fixtures/run-graph';
import { runDetail } from '../fixtures/run-detail';
import { PREVIEW_URL } from './config';

/**
 * The run page's two panes (orchestrator-ui-rebuild 2-2, AC1-AC3; EXPERIENCE § 4.2, § 10):
 * both · left · right each one click away and restored from `orch.panes` after a reload, no
 * page scroll at 1440 × 860, the diagram folded to its strip under 1100 px, one pane at a
 * time at 390 px with no sideways scroll. The SSR existence read reaches the stub backend's
 * known run; the island's reads are mocked with `page.route()`.
 */

const KNOWN = '0193a000-0000-7000-8000-0000000000c4';
const URL = `${PREVIEW_URL}/runs/${KNOWN}`;

const DETAIL = runDetail(twoEpicSteps(), {
  run: { id: KNOWN, status: 'running', budget_usd: '1000.00' },
  admitted_signals: ['pause', 'cancel'],
});

const json = (body: unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function open(page: Page): Promise<void> {
  await page.route(`**/api/runs/${KNOWN}/detail**`, json(DETAIL));
  await page.route(`**/api/runs/${KNOWN}/graph`, json(twoEpicGraph()));
  await page.route(`**/api/runs/${KNOWN}/metrics/versions**`, json({ items: [] }));
  await page.route(`**/api/runs/${KNOWN}/metrics`, json({ items: [], latest: null }));
  await page.route(`**/api/runs/${KNOWN}/metrics?**`, json({ items: [], latest: null }));
  const response = await page.goto(URL);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId('run-page')).toBeVisible();
}

const panes = (page: Page) => page.locator('.rp-panes');
const left = (page: Page) => page.getByRole('region', { name: 'Diagram' });
const right = (page: Page) => page.getByRole('region', { name: 'Run panel' });
const stored = (page: Page) => page.evaluate(() => localStorage.getItem('orch.panes'));

test.describe('at 1440 × 860', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('each pane state is one click away and the last one survives a reload', async ({ page }) => {
    await open(page);
    await expect(page.getByTestId('wf-diagram')).toBeVisible();
    await expect(panes(page)).toHaveAttribute('data-panes', 'both');

    await page.getByRole('button', { name: 'left pane full width' }).click();
    await expect(panes(page)).toHaveAttribute('data-panes', 'left');
    await expect(page.getByRole('tablist', { name: 'Run panel' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'show the run panel' })).toBeVisible();
    expect(await stored(page)).toBe('left');

    await page.getByRole('button', { name: 'show both panes' }).click();
    await expect(panes(page)).toHaveAttribute('data-panes', 'both');
    expect(await stored(page)).toBe('both');

    await page.getByRole('button', { name: 'hide the left pane' }).click();
    await expect(panes(page)).toHaveAttribute('data-panes', 'right');
    await expect(page.getByTestId('wf-diagram')).toBeHidden();
    const strip = page.getByRole('button', { name: 'show the Diagram pane' });
    await expect(strip).toBeVisible();
    expect(Math.round((await strip.boundingBox())!.width)).toBeLessThanOrEqual(30);
    expect(await stored(page)).toBe('right');

    await page.reload();
    await expect(page.getByTestId('run-page')).toBeVisible();
    await expect(panes(page)).toHaveAttribute('data-panes', 'right');
    await expect(page.getByRole('button', { name: 'show the Diagram pane' })).toBeVisible();

    await page.getByRole('button', { name: 'show the Diagram pane' }).click();
    await expect(panes(page)).toHaveAttribute('data-panes', 'both');
    await expect(page.getByTestId('wf-diagram')).toBeVisible();
    expect(await stored(page)).toBe('both');
  });

  test('the page does not scroll, and the frame and both panes are on screen', async ({ page }) => {
    await open(page);
    await expect(page.getByTestId('wf-diagram')).toBeVisible();

    const height = await page.evaluate(() => document.scrollingElement!.scrollHeight);
    expect(height).toBe(860);

    const frame = page.getByTestId('run-page');
    for (const part of [
      frame.getByRole('navigation', { name: 'Breadcrumb' }),
      frame.getByRole('region', { name: 'State' }),
      frame.getByTestId('figure-cost'),
      left(page),
      right(page),
    ]) {
      await expect(part).toBeInViewport();
    }
    const panel = (await right(page).boundingBox())!;
    expect(panel.y + panel.height).toBeLessThanOrEqual(860);
  });
});

test.describe('at 1000 px', () => {
  test.use({ viewport: { width: 1000, height: 860 } });

  test('"both" shows the panel and folds the diagram to its strip', async ({ page }) => {
    await open(page);
    await expect(panes(page)).toHaveAttribute('data-panes', 'both');
    await expect(page.getByRole('tablist', { name: 'Run panel' })).toBeVisible();
    await expect(page.getByTestId('wf-diagram')).toBeHidden();
    const strip = page.getByRole('button', { name: 'show the Diagram pane' });
    await expect(strip).toBeVisible();
    expect(Math.round((await strip.boundingBox())!.width)).toBeLessThanOrEqual(30);
  });
});

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('one pane at a time, the panel first, with no strips, no pane controls, no sideways scroll', async ({
    page,
  }) => {
    await open(page);
    const show = page.getByRole('group', { name: 'Show' });
    await expect(show).toBeVisible();
    await expect(right(page)).toBeVisible();
    await expect(left(page)).toBeHidden();
    await expect(page.locator('.rp-strip:visible')).toHaveCount(0);
    await expect(page.locator('.rp-pane-ctl:visible')).toHaveCount(0);

    await show.getByRole('button', { name: 'Diagram' }).click();
    await expect(left(page)).toBeVisible();
    await expect(right(page)).toBeHidden();
    await expect(page.locator('.rp-strip:visible')).toHaveCount(0);
    await expect(page.locator('.rp-pane-ctl:visible')).toHaveCount(0);

    await show.getByRole('button', { name: 'Now · Steps · History · Files' }).click();
    await expect(right(page)).toBeVisible();

    const width = await page.evaluate(() => document.scrollingElement!.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
    expect(await stored(page)).toBeNull();
  });
});

// orchestrator-ui-rebuild 5-3, 2026-12-15 (AC4): metrics on their own page, AC-2.2
test('the run panel has exactly Now · Steps · History · Files', async ({ page }) => {
  await open(page);
  const tabs = page.getByRole('tablist', { name: 'Run panel' }).getByRole('tab');
  await expect(tabs).toHaveText(['Now', 'Steps', 'History', 'Files']);
});
