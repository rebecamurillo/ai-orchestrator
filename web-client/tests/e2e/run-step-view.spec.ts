import { expect, test, type Page, type Route } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { encode } from '../../src/lib/step-path';
import { twoEpicGraph, twoEpicSteps } from '../fixtures/run-graph';
import { runDetail } from '../fixtures/run-detail';
import { agentDrawer } from '../fixtures/step-drawer';
import { PREVIEW_URL } from './config';

/**
 * The step view and the file view in the run page's left pane (orchestrator-ui-rebuild 2-6;
 * EXPERIENCE § 4.7; ARCHITECTURE.md UI-3, § 3 T-3 and T-12): every way into a step or a file
 * replaces the diagram and pushes the view's address, without a reload and without the step
 * drawer; reloading the address opens the same view; Esc or "‹ Diagram" brings the diagram
 * back. The SSR existence read reaches the stub backend's known run; the island's reads are
 * mocked with `page.route()` on fixtures this spec owns (hard rule 6).
 */

type RunDetailOut = components['schemas']['RunDetailOut'];
type StepDetailOut = components['schemas']['StepDetailOut'];

const KNOWN = '0193a000-0000-7000-8000-0000000000c4';
const URL = `${PREVIEW_URL}/runs/${KNOWN}`;
const HIT = 'tests/a.test.ts';

// the root row stands for the whole run; without it Now shows the running agent row
const STEPS = twoEpicSteps().filter((row) => row.path !== 'root');
/** The running agent row of the fixture: the step Now shows and the diagram opens. */
const CURRENT = STEPS.find((row) => row.status === 'running' && row.latest !== null)!;

function stepDetail(): StepDetailOut {
  return {
    seq: CURRENT.seq,
    path: CURRENT.path,
    label: CURRENT.label,
    kind: CURRENT.kind,
    gate: CURRENT.gate,
    status: CURRENT.status,
    token: CURRENT.token,
    reason: null,
    with_resolved: {},
    attempts: [
      {
        id: '0193a000-0000-7000-8000-0000000000e1',
        n: 1,
        status: 'running',
        token: 'RUN',
        command: null,
        cost_provisional: false,
        cost_usd: null,
        dispatch_prompt: 'Build the story.',
        retry_prompt: null,
        ended_at: null,
        exit_code: null,
        harness: 'claude',
        model: 'sonnet',
        result: null,
        seconds: null,
        session_id: null,
        started_at: null,
        tokens_in: null,
        tokens_out: null,
      },
    ],
  };
}

function running(): RunDetailOut {
  return runDetail(STEPS, {
    run: { id: KNOWN, status: 'running', budget_usd: '1000.00' },
    admitted_signals: ['pause', 'cancel'],
  });
}

function protectedStop(): RunDetailOut {
  const at = '2026-12-14T08:30:00Z';
  return runDetail(STEPS, {
    run: { id: KNOWN, status: 'needs_you', park_seq: 4, budget_usd: '1000.00' },
    alert: {
      token: 'BLK',
      reason: `protected: ${HIT}`,
      park_kind: 'protected_path',
      attribution: null,
      payload: { hits: [{ path: HIT, kind: 'modified' }] },
    },
    gate_record: [
      {
        id: 'g-protected',
        at,
        path: CURRENT.path,
        event: 'protected_path',
        actor: 'machine',
        text: '',
        attempt_n: 1,
      },
    ],
    admitted_signals: ['continue', 'cancel'],
  });
}

const json =
  (body: unknown, status = 200) =>
  (route: Route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Answers the step read for the current step only; every other step path is a 404. */
async function stepRoutes(page: Page): Promise<void> {
  await page.route(`**/api/runs/${KNOWN}/steps/**`, (route) => {
    const path = new globalThis.URL(route.request().url()).pathname;
    if (path.endsWith('/drawer')) return json(agentDrawer())(route);
    const rest = decodeURIComponent(decodeURIComponent(path.split('/steps/')[1] ?? ''));
    return rest === CURRENT.path
      ? json(stepDetail())(route)
      : json({ title: 'no step' }, 404)(route);
  });
  await page.route(`**/api/runs/${KNOWN}/attempts/**`, (route) =>
    json({ lines: ['compiling', 'tests green'], next_cursor: 2, eof: true, state: 'text' })(route),
  );
}

async function routes(page: Page, detail: RunDetailOut): Promise<string[]> {
  const fileQueries: string[] = [];
  await page.route(`**/api/runs/${KNOWN}/detail**`, json(detail));
  await page.route(
    `**/api/runs/${KNOWN}/graph`,
    json(twoEpicGraph({ seq: CURRENT.seq, attempt_n: 1 })),
  );
  await page.route(`**/api/runs/${KNOWN}/metrics/versions**`, json({ items: [] }));
  await page.route(`**/api/runs/${KNOWN}/metrics`, json({ items: [], latest: null }));
  await page.route(`**/api/runs/${KNOWN}/metrics?**`, json({ items: [], latest: null }));
  await page.route(`**/api/runs/${KNOWN}/files-by-epic`, json({ epics: [] }));
  await page.route(`**/api/runs/${KNOWN}/session`, json({ title: 'not found' }, 404));
  await page.route(`**/api/runs/${KNOWN}/files?**`, (route) => {
    const query = new globalThis.URL(route.request().url()).searchParams;
    fileQueries.push(query.toString());
    return json({
      path: query.get('path'),
      diff: '--- a\n+++ b\n+protected change',
      from_sha: 'abc',
    })(route);
  });
  await stepRoutes(page);
  return fileQueries;
}

async function open(page: Page, address: string): Promise<void> {
  const response = await page.goto(address);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId('run-page')).toBeVisible();
}

const encodedStep = encodeURIComponent(CURRENT.path);
const stepAddressRe = new RegExp(
  `/runs/${KNOWN}/steps/(${encodedStep.replace(/[.%]/g, '\\$&')}|${CURRENT.path.replace(/[.[\]]/g, '\\$&')})$`,
);

test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('Open step opens the step view at its address', async ({ page }) => {
    await routes(page, running());
    await open(page, URL);
    await page.evaluate(() => ((window as unknown as { marker: string }).marker = 'same page'));
    await page.getByTestId(`wf-diagram-open-${encode(CURRENT.path)}`).click();

    await expect(page).toHaveURL(stepAddressRe);
    const view = page.getByTestId('rp-step-view');
    await expect(view).toBeVisible();
    await expect(view.getByRole('button', { name: '‹ Diagram' })).toBeVisible();
    await expect(view.getByText(CURRENT.label, { exact: true })).toBeVisible();
    await expect(view.locator('.rp-left-head [data-state="running"]')).toBeVisible();
    await expect(view.getByText('sonnet · attempt 1 of 1')).toBeVisible();
    await expect(view.getByRole('button', { name: 'copy link' })).toBeVisible();
    const tabs = view.getByRole('tablist', { name: 'Step' }).getByRole('tab');
    await expect(tabs).toHaveText(['Log', 'Prompt', 'Files read / written', 'Result', 'Attempts']);
    await expect(view.getByRole('tab', { name: 'Log' })).toHaveAttribute('aria-selected', 'true');
    await expect(view.getByRole('log')).toContainText('tests green');
    await expect(page.getByTestId('wf-step-drawer')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { marker?: string }).marker)).toBe(
      'same page',
    );

    await page.reload();
    await expect(page.getByTestId('rp-step-view')).toBeVisible();
    await expect(
      page.getByTestId('rp-step-view').getByText(CURRENT.label, { exact: true }),
    ).toBeVisible();
  });

  test('Esc returns to the diagram', async ({ page }) => {
    await routes(page, running());
    await open(page, `${URL}/steps/${encodedStep}`);
    await expect(page.getByTestId('rp-step-view')).toBeVisible();
    await page.locator('body').press('Escape');
    await expect(page.getByTestId('rp-step-view')).toHaveCount(0);
    await expect(page.getByTestId(`wf-diagram-open-${encode(CURRENT.path)}`)).toBeVisible();
    await expect(page).toHaveURL(`${URL}`);

    await page.goBack();
    await expect(page.getByTestId('rp-step-view')).toBeVisible();
    await expect(page).toHaveURL(stepAddressRe);
    await page.getByRole('button', { name: '‹ Diagram' }).click();
    await expect(page.getByTestId('rp-step-view')).toHaveCount(0);
    await expect(page).toHaveURL(`${URL}`);
  });

  test('material link opens the file view beside the request', async ({ page }) => {
    const queries = await routes(page, protectedStop());
    await open(page, URL);
    await expect(page.locator('#request')).toBeVisible();
    await page.locator('#request').getByRole('link', { name: HIT }).click();

    await expect(page).toHaveURL(`${URL}/files/${HIT}?diff=1`);
    const view = page.getByTestId('rp-file-view');
    await expect(view).toBeVisible();
    await expect(view.locator('pre')).toContainText('+protected change');
    await expect(page.locator('#request')).toBeVisible();
    expect(queries.length).toBeGreaterThan(0);
    const query = new URLSearchParams(queries.at(-1));
    expect(query.get('path')).toBe(HIT);
    expect(['1', 'true']).toContain(query.get('diff'));
  });

  test('bracketed step path opens', async ({ page }) => {
    await routes(page, running());
    for (const rest of [CURRENT.path, encodedStep]) {
      await page.goto('about:blank');
      await open(page, `${URL}/steps/${rest}`);
      const view = page.getByTestId('rp-step-view');
      await expect(view.getByText(CURRENT.label, { exact: true })).toBeVisible();
      await expect(view.getByText('This address does not name one file.')).toHaveCount(0);
    }
  });

  test('unknown step and step fragment', async ({ page }) => {
    await routes(page, running());
    const unknown = 'epics[9].stories[9].build';
    await open(page, `${URL}/steps/${encodeURIComponent(unknown)}`);
    const view = page.getByTestId('rp-step-view');
    await expect(view.getByText(`This run has no step ${unknown}.`)).toBeVisible();
    await expect(view.getByRole('button', { name: '‹ Diagram' })).toBeVisible();

    await page.goto('about:blank');
    await open(page, `${URL}#step-999`);
    await expect(page.getByRole('tab', { name: 'Steps', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.locator('[data-marked="true"]')).toHaveCount(0);
    await expect(page.getByText('Step 999 is not in this run')).toBeVisible();
  });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('phone: opening a step shows the left pane', async ({ page }) => {
    await routes(page, running());
    await open(page, URL);
    const now = page.locator('#now');
    await expect(now).toBeVisible();
    await now.getByRole('button', { name: 'open step' }).click();

    await expect(page.getByTestId('rp-step-view')).toBeVisible();
    await expect(page).toHaveURL(stepAddressRe);
    const first = page.getByRole('group', { name: 'Show' }).getByRole('button').first();
    await expect(first).toHaveText(`Step ${CURRENT.label}`);
    await expect(first).toHaveAttribute('aria-pressed', 'true');
  });
});
