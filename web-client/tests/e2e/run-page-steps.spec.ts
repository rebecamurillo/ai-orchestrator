import { expect, test, type Page, type Route } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { twoEpicGraph, twoEpicSteps } from '../fixtures/run-graph';
import { runDetail } from '../fixtures/run-detail';
import { PREVIEW_URL } from './config';

/**
 * The Steps and History tabs (orchestrator-ui-rebuild 2-5, AC4, AC5, AC2; EXPERIENCE § 4.6;
 * ARCHITECTURE.md UI-4): a `#step-{seq}` address opens Steps for that visit and marks the row
 * holding the step without storing the tab; a fragment that names no step marks nothing and
 * says so; History shows 50 newest first, then all. The SSR existence read reaches the stub
 * backend's known run; the island's reads are mocked with `page.route()`. Fixtures are owned
 * here — no shipped template is read (hard rule 6).
 */

type GateRecordOut = components['schemas']['GateRecordOut'];

const KNOWN = '0193a000-0000-7000-8000-0000000000c4';
const URL = `${PREVIEW_URL}/runs/${KNOWN}`;

const STEPS = twoEpicSteps();
/** The first step of the first story frame: the seq the address names. */
const TARGET = STEPS.find((row) => row.path === 'epics[0].stories[0].sync')!.seq;

const CELLS = [
  { epic_index: 0, story_id: '1-1', state: 'done', cost_usd: '2.50' },
  { epic_index: 0, story_id: '1-2', state: 'done' },
  { epic_index: 1, story_id: '2-1', state: 'current' },
  { epic_index: 1, story_id: '2-2', state: 'future' },
  { epic_index: 2, story_id: '3-1', state: 'future' },
];

const TITLES = {
  epics: [0, 1, 2].map((index) => ({
    index,
    title: `Epic title ${index + 1}`,
    folder: `epic-${index + 1}`,
    files: [],
    stories: [],
  })),
};

function gateLines(count: number): GateRecordOut[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `0193a000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    at: `2026-12-14T${String(8 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00Z`,
    path: i === 0 ? null : 'plan',
    event: i === 0 ? 'start' : 'redispatch',
    actor: 'machine',
    text: '',
    attempt_n: null,
  }));
}

const json = (body: unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function open(page: Page, hash: string, gate: GateRecordOut[] = gateLines(1)) {
  const detail = runDetail(STEPS, {
    run: { id: KNOWN, status: 'running', budget_usd: '1000.00' },
    admitted_signals: ['pause', 'cancel'],
    stories: CELLS,
    gate_record: gate,
  });
  await page.route(`**/api/runs/${KNOWN}/detail**`, json(detail));
  await page.route(`**/api/runs/${KNOWN}/graph`, json(twoEpicGraph()));
  await page.route(`**/api/runs/${KNOWN}/metrics/versions**`, json({ items: [] }));
  await page.route(`**/api/runs/${KNOWN}/metrics`, json({ items: [], latest: null }));
  await page.route(`**/api/runs/${KNOWN}/metrics?**`, json({ items: [], latest: null }));
  await page.route(`**/api/runs/${KNOWN}/files-by-epic`, json(TITLES));
  await page.route(`**/api/runs/${KNOWN}/log**`, (route) => route.fulfill({ status: 404 }));
  await page.route(`**/api/runs/${KNOWN}/steps/**`, (route) => route.fulfill({ status: 404 }));
  const response = await page.goto(`${URL}${hash}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId('run-page')).toBeVisible();
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

test.use({ viewport: { width: 1440, height: 860 } });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('orch.panel-tab', 'history');
      sessionStorage.setItem('seeded', '1');
    }
  });
});

test('#step-{seq} opens Steps and marks the row', async ({ page }) => {
  await open(page, `#step-${TARGET}`);
  await expect(tab(page, 'Steps')).toHaveAttribute('aria-selected', 'true');
  const marked = page.locator('[data-testid="wf-steps"] tr[data-marked="true"]');
  await expect(marked).toHaveCount(1);
  await expect(marked).toContainText('1-1');
  await expect(marked).toBeInViewport();
  await expect(page.getByText('Epic 1 · Epic title 1 · 2/2 stories')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('orch.panel-tab'))).toBe('history');
});

test('step fragment out of range or not numeric', async ({ page }) => {
  for (const raw of ['999', 'abc']) {
    // a hash-only change is a same-document navigation; each address needs its own load
    await page.goto('about:blank');
    await open(page, `#step-${raw}`);
    await expect(tab(page, 'Steps')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('wf-steps')).toBeVisible();
    await expect(page.locator('[data-marked="true"]')).toHaveCount(0);
    await expect(page.getByText(`Step ${raw} is not in this run`)).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('orch.panel-tab'))).toBe('history');
  }
});

test('History newest first with show all', async ({ page }) => {
  await open(page, '', gateLines(60));
  await expect(tab(page, 'History')).toHaveAttribute('aria-selected', 'true');
  const rows = page.locator('[data-testid="wf-gate-record"] tbody tr');
  await expect(rows).toHaveCount(50);
  await expect(rows.first()).toContainText('2026-12-14 08:59Z');
  await expect(page.getByText('newest first · 50 shown of 60')).toBeVisible();
  await page.getByRole('button', { name: 'show all' }).click();
  await expect(rows).toHaveCount(60);
  await expect(rows.last()).toContainText('run');
  await expect(rows.last()).toContainText('start');
});
