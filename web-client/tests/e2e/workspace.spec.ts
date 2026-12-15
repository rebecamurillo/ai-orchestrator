import { expect, test, type Page } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { twoEpicSteps } from '../fixtures/run-graph';
import { runDetail } from '../fixtures/run-detail';
import { KNOWN, SPEC_STOP, json, rewriteDetail, routeRun } from './workspace-fixtures';

/**
 * The workspace main area is the run body (orchestrator-ui-rebuild 3-4, AC1 AC2 AC5; EXPERIENCE
 * § 5 Main area, Phone; ARCHITECTURE.md § 5 "Run page body is one island tree used twice"): the
 * two panes and the panel's tabs under the run bar, with no run header, state block or headline
 * figures of its own; the one remembered pane state; at 390 px the map folds to one line and the
 * body shows one pane at a time.
 */

type RunDetailOut = components['schemas']['RunDetailOut'];
type StepRowOut = components['schemas']['StepRowOut'];

const PARKED_AT = '2026-12-14T08:30:00Z';

function running(): RunDetailOut {
  return runDetail(twoEpicSteps(), {
    run: { id: KNOWN, status: 'running', budget_usd: '1000.00' },
    admitted_signals: ['pause', 'cancel'],
  });
}

function parked(): RunDetailOut {
  const build: StepRowOut = {
    seq: 1,
    path: 'epics[0].stories[0].build',
    label: 'build',
    kind: 'agent',
    gate: 'liveness',
    status: 'blocked',
    token: 'BLK',
    reason: null,
    attempts: 1,
    latest: {
      n: 1,
      started_at: PARKED_AT,
      ended_at: null,
      seconds: null,
      harness: 'claude',
      model: 'sonnet',
      exit_code: null,
      cost_usd: null,
      log_tail: [],
    },
  };
  return runDetail([build], {
    run: { id: KNOWN, status: 'needs_you', park_seq: 7, budget_usd: '1000.00' },
    alert: {
      token: 'BLK',
      reason: 'Which channel should the release note post to?',
      park_kind: 'blocked',
      attribution: null,
    },
    gate_record: [
      {
        id: 'g-blocked',
        at: PARKED_AT,
        path: build.path,
        event: 'blocked',
        actor: 'machine',
        text: '',
        attempt_n: 1,
      },
    ],
    stories: [{ epic_index: 0, story_id: '1-1', state: 'current' }],
    admitted_signals: ['answer', 'retry', 'skip_story', 'cancel'],
  });
}

async function open(page: Page, detail: () => RunDetailOut): Promise<void> {
  const status = detail().run.status;
  await rewriteDetail(page, SPEC_STOP, (d) => {
    if (status === 'needs_you')
      Object.assign(d, { status: 'waiting for her', attention: 'blocked' });
    Object.assign(d.workflows[0]!, { run_id: KNOWN, status });
  });
  await routeRun(page, KNOWN, detail);
  await page.goto(`/initiatives/${SPEC_STOP}`);
  await expect(page.getByTestId('ws-main').getByTestId('run-page')).toBeVisible();
}

const main = (page: Page) => page.getByTestId('ws-main');

test.describe('at 1440 × 860', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('the main area is the run body and shares the pane state', async ({ page }) => {
    await open(page, running);
    await expect(main(page)).toHaveAttribute('data-run-id', KNOWN);
    const body = main(page).getByTestId('run-page');
    await expect(body).toHaveAttribute('data-host', 'workspace');
    await expect(main(page).getByRole('region', { name: 'Diagram' })).toBeVisible();
    await expect(main(page).getByRole('region', { name: 'Run panel' })).toBeVisible();
    for (const tab of ['Now', 'Steps', 'History', 'Files']) {
      await expect(main(page).getByRole('tab', { name: tab })).toBeVisible();
    }
    await expect(main(page).getByRole('button', { name: 'Cancel run…' })).toHaveCount(0);
    await expect(main(page).getByRole('navigation', { name: 'Breadcrumb' })).toHaveCount(0);
    await expect(main(page).getByTestId('state-reason')).toHaveCount(0);
    await expect(main(page).getByTestId('figure-cost')).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(`/initiatives/${SPEC_STOP}`);

    await main(page).getByRole('button', { name: 'hide the left pane' }).click();
    await expect(main(page).locator('.rp-panes')).toHaveAttribute('data-panes', 'right');
    await page.goto(`/runs/${KNOWN}`);
    await expect(page.getByTestId('run-page')).toHaveAttribute('data-host', 'page');
    await expect(page.locator('.rp-panes')).toHaveAttribute('data-panes', 'right');
  });

  test('Open run page opens the run at its own address', async ({ page }) => {
    await open(page, running);
    await expect(page.getByTestId('ws-open-run')).toHaveAttribute('href', `/runs/${KNOWN}`);
    await page.getByTestId('ws-open-run').click();
    await expect(page).toHaveURL(new RegExp(`/runs/${KNOWN}$`));
    await expect(page.getByTestId('run-page')).toHaveAttribute('data-host', 'page');
  });
});

test.describe('at 390 × 844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('at 390 px one pane at a time and a request answerable', async ({ page }) => {
    const signals: unknown[] = [];
    await page.route(`**/api/runs/${KNOWN}/signals`, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      signals.push(route.request().postDataJSON());
      await json({}, 202)(route);
    });
    await open(page, parked);

    const toggle = page.getByTestId('ws-map-toggle');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveText('workflow 1 · spec ▾');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('ini-workflow-spec')).toBeHidden();
    const toggleBox = (await toggle.boundingBox())!;
    const barBox = (await page.getByTestId('ws-open-run').boundingBox())!;
    expect(toggleBox.y).toBeLessThan(barBox.y);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('ini-workflow-spec')).toBeVisible();
    await toggle.click();
    await expect(page.getByTestId('ini-workflow-spec')).toBeHidden();

    await expect(main(page).getByRole('group', { name: 'Show' })).toBeVisible();
    await expect(main(page).getByRole('region', { name: 'Run panel' })).toBeVisible();
    await expect(main(page).getByRole('region', { name: 'Diagram' })).toBeHidden();
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(fits).toBe(true);

    const request = page.locator('#request');
    await expect(request).toBeVisible();
    const send = request.getByRole('button', { name: 'Send answer' });
    await expect(send).toBeDisabled();
    await request.getByRole('radio', { name: /^Retry build/ }).check();
    await expect(send).toBeEnabled();
    await send.click();
    await expect.poll(() => signals.length).toBe(1);
    expect(signals[0]).toMatchObject({ kind: 'retry', stop: 7 });
    expect(new URL(page.url()).pathname).toBe(`/initiatives/${SPEC_STOP}`);
  });
});
