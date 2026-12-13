import { expect, test, type Page, type Route } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { twoEpicGraph, twoEpicSteps } from '../fixtures/run-graph';
import { runDetail } from '../fixtures/run-detail';
import { PREVIEW_URL } from './config';

/**
 * No three-letter status token on the run page (orchestrator-ui-rebuild 2-2, AC7; root
 * § Conventions): every run status, and every step status in the steps and the graph, drawn
 * through the state component — on Now, then Steps, then History.
 */

type RunStatus = components['schemas']['RunSummaryOut']['status'];

const KNOWN = '0193a000-0000-7000-8000-0000000000c4';
const TOKENS = /\b(QUE|RUN|BLK|CHK|DON|ERR|CAN|SKP)\b/;

const RUN_STATUSES: RunStatus[] = ['queued', 'running', 'needs_you', 'done', 'failed', 'cancelled'];
const STEP_STATUSES: [string, string][] = [
  ['planned', 'QUE'],
  ['queued', 'QUE'],
  ['running', 'RUN'],
  ['done', 'DON'],
  ['blocked', 'BLK'],
  ['checkpoint', 'CHK'],
  ['error', 'ERR'],
  ['skipped', 'SKP'],
];

function steps() {
  return twoEpicSteps().map((row, i) => {
    const [status, token] = STEP_STATUSES[i % STEP_STATUSES.length]!;
    return { ...row, status, token, reason: status === 'skipped' ? 'not needed' : row.reason };
  });
}

function graph(runStatus: RunStatus) {
  const base = twoEpicGraph();
  let i = 0;
  return {
    ...base,
    nodes: base.nodes.map((node) => {
      if (node.id === 'root') return { ...node, status: runStatus, token: null };
      const [status, token] = STEP_STATUSES[i++ % STEP_STATUSES.length]!;
      return { ...node, status, token };
    }),
  };
}

const json = (body: unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function tokensOnPage(page: Page): Promise<string | null> {
  const text = await page.evaluate(() => document.body.textContent ?? '');
  return TOKENS.exec(text)?.[0] ?? null;
}

test.use({ viewport: { width: 1440, height: 860 } });

test('run page', async ({ page }) => {
  for (const status of RUN_STATUSES) {
    await page.unrouteAll();
    const detail = runDetail(steps(), {
      run: { id: KNOWN, status, park_seq: status === 'needs_you' ? 1 : undefined },
      alert:
        status === 'needs_you'
          ? { token: 'BLK', reason: 'which channel?', park_kind: 'blocked', attribution: null }
          : null,
      admitted_signals: status === 'needs_you' ? ['answer', 'cancel'] : ['cancel'],
    });
    await page.route(`**/api/runs/${KNOWN}/detail**`, json(detail));
    await page.route(`**/api/runs/${KNOWN}/graph`, json(graph(status)));
    await page.route(`**/api/runs/${KNOWN}/metrics/versions**`, json({ items: [] }));
    await page.route(`**/api/runs/${KNOWN}/metrics`, json({ items: [], latest: null }));
    await page.route(`**/api/runs/${KNOWN}/metrics?**`, json({ items: [], latest: null }));

    await page.goto(`${PREVIEW_URL}/runs/${KNOWN}`);
    await expect(page.locator('[data-testid="wf-diagram"] .wf-node').first()).toBeVisible();

    expect(await tokensOnPage(page), `${status} · Now`).toBeNull();
    await expect(page.locator('.wf-node-token')).toHaveCount(0);

    await page.getByRole('tab', { name: 'Steps' }).click();
    await expect(page.getByTestId('wf-steps')).toBeVisible();
    expect(await tokensOnPage(page), `${status} · Steps`).toBeNull();

    await page.getByRole('tab', { name: 'History' }).click();
    await expect(page.getByTestId('wf-gate-record')).toBeVisible();
    expect(await tokensOnPage(page), `${status} · History`).toBeNull();
    await expect(page.locator('.wf-node-token')).toHaveCount(0);

    await page.getByRole('tab', { name: 'Now' }).click();
  }
});
