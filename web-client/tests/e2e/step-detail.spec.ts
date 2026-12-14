import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { runDetail } from '../fixtures/run-detail';
import { step } from '../fixtures/run-graph';
import { mockStepView, openStepView, stepTab } from './step-view-group';

/**
 * Step-run detail page — attempts table (CAP-6, story 5, 2026-09-25).
 *
 * Story 5 replaced the flex-wrap `<ul>` of dot-joined button labels with an HTML table
 * (`AttemptsTable`). The unit tests (`attempt-table.test.ts`) cover static rendering;
 * this spec covers what a browser shows: the header row, rows with correct columns,
 * selection by click, "prompt · result" and "reach agent" buttons, and the signal-coloured
 * token cell.
 *
 * The deferred note in story 5's review triage (medium severity, 2026-09-25) is what this
 * spec resolves: `onDrawer` routing was unverifiable from `renderToStaticMarkup`.
 *
 * `GET /api/runs/{runId}/steps/{stepPath}` is mocked with `page.route()` — there is no
 * engine here and every assertion is about what the screen does with a given response.
 *
 * Story 7 (2026-12-14): the step page is the step view in the run page's left pane at
 * `/runs/{id}/steps/{path}`; the attempts table is its Attempts tab, and the drawer the
 * "prompt · result" button opened is its Prompt and Result tabs. Tests whose element has no
 * counterpart on the step view (the table's column heads, "reach agent", the shell step's
 * missing buttons) still drive `/workflows/…` and are reported blocked, not rewritten.
 */

const RUN_ID = '01a06887-79ab-759b-97a0-71c32ad939d2';
// dot-index form for the URL; decode() → 'stories[0].build'
const DOT_PATH = 'stories.0.build';
const URL = `/workflows/${RUN_ID}/steps/${DOT_PATH}`;
const STEP_PATH = 'stories[0].build';

const ATTEMPT_ID_1 = 'aaaaaaaa-0000-7000-a000-000000000001';
const ATTEMPT_ID_2 = 'aaaaaaaa-0000-7000-a000-000000000002';

function attempt(
  n: number,
  overrides: Partial<{
    id: string;
    status: string;
    token: string;
    harness: string;
    model: string;
    seconds: number;
    cost_usd: string;
    exit_code: number;
    command: string | null;
    resume_command: string | null;
  }> = {},
) {
  return {
    id: n === 1 ? ATTEMPT_ID_1 : ATTEMPT_ID_2,
    n,
    status: 'done',
    token: 'DON',
    started_at: '2026-09-25T10:00:00Z',
    ended_at: '2026-09-25T10:00:45Z',
    seconds: 45,
    harness: 'local',
    model: 'claude-sonnet-4-6',
    session_id: 'ses_abc',
    exit_code: 0,
    cost_usd: '0.42',
    cost_provisional: false,
    tokens_in: 8000,
    tokens_out: 2000,
    dispatch_prompt: 'Build the feature.',
    retry_prompt: null,
    result: 'Done.',
    command: null,
    resume_command: null,
    ...overrides,
  };
}

function stepDetail(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    seq: 1,
    path: 'stories[0].build',
    label: 'build',
    kind: 'agent',
    gate: 'liveness',
    status: 'done',
    token: 'DON',
    reason: null,
    with_resolved: { model: 'claude-sonnet-4-6' },
    attempts: [attempt(2), attempt(1)], // newest first
    ...overrides,
  };
}

async function mockStep(page: Page, body: Record<string, unknown>): Promise<void> {
  await page.route(`**/api/runs/${RUN_ID}/steps/**`, (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function open(page: Page, body = stepDetail()): Promise<void> {
  await mockStep(page, body);
  await page.goto(URL);
  await expect(page.getByTestId('step-detail')).toBeVisible();
}

/** The step view of the same step on `/runs/{id}` (story 7, 2026-12-14). */
async function openView(page: Page, body = stepDetail()): Promise<Locator> {
  await mockStepView(
    page,
    RUN_ID,
    { nodes: [], edges: [], groups: [] },
    {
      detail: runDetail([step(STEP_PATH, { kind: String(body.kind), status: 'done' })], {
        run: { id: RUN_ID, status: 'done' },
      }),
      step: (path) =>
        path === STEP_PATH ? (body as unknown as components['schemas']['StepDetailOut']) : null,
    },
  );
  return openStepView(page, RUN_ID, STEP_PATH);
}

/** The Attempts tab's entries, one button per attempt, in the order the API sent them. */
async function attemptsOf(view: Locator): Promise<Locator> {
  const panel = await stepTab(view, 'Attempts');
  return panel.locator('.rp-step-attempts li button');
}

test.describe('Step detail — attempts table', () => {
  test('renders a table with the expected column headers', async ({ page }) => {
    await open(page);

    const table = page.locator('table.wf-step-attempts');
    await expect(table).toBeVisible();

    const headers = table.locator('th');
    const headerTexts = await headers.allTextContents();
    expect(headerTexts).toContain('#');
    expect(headerTexts).toContain('status');
    expect(headerTexts).toContain('harness');
    expect(headerTexts).toContain('model');
    expect(headerTexts).toContain('duration');
    expect(headerTexts).toContain('cost');
    expect(headerTexts).toContain('exit');
    expect(headerTexts).toContain('actions');
  });

  test('renders one row per attempt, newest (n=2) first (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const view = await openView(page);

    // the table's rows are the Attempts tab's entries; each opens with its attempt number
    const rows = await attemptsOf(view);
    await expect(rows).toHaveCount(2);
    await expect(rows.first().locator('span').first()).toHaveText('attempt 2');
    await expect(rows.last().locator('span').first()).toHaveText('attempt 1');
  });

  test('latest attempt (n=2) is pre-selected (data-selected=true) (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const view = await openView(page);

    // selection is the entry's `aria-pressed`, and the head names the selected attempt
    const rows = await attemptsOf(view);
    await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(rows.last()).toHaveAttribute('aria-pressed', 'false');
    await expect(view.getByText('claude-sonnet-4-6 · attempt 2 of 2')).toBeVisible();
  });

  test('clicking a row selects it (story 7, 2026-12-14)', async ({ page }) => {
    const view = await openView(page);

    const rows = await attemptsOf(view);
    await rows.last().click();

    await expect(rows.last()).toHaveAttribute('aria-pressed', 'true');
    await expect(rows.first()).toHaveAttribute('aria-pressed', 'false');
    await expect(view.getByText('claude-sonnet-4-6 · attempt 1 of 2')).toBeVisible();
  });

  test('"prompt · result" button present for an agent step attempt (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const view = await openView(page);

    // the button's place is the step view's Prompt and Result tabs, for the selected n=2
    await expect(view.getByRole('tab', { name: 'Prompt', exact: true })).toBeVisible();
    await expect(view.getByRole('tab', { name: 'Result', exact: true })).toBeVisible();
  });

  test('"reach agent" button present when resume_command is set', async ({ page }) => {
    await open(
      page,
      stepDetail({
        attempts: [
          attempt(1, {
            resume_command: 'cd /work/r/wt/x && opencode run --session ses_abc',
          }),
        ],
      }),
    );

    await expect(page.getByTestId('step-reach-1')).toBeVisible();
  });

  test('"reach agent" button absent when resume_command is null', async ({ page }) => {
    await open(page);

    await expect(page.getByTestId('step-reach-2')).toHaveCount(0);
    await expect(page.getByTestId('step-reach-1')).toHaveCount(0);
  });

  test('shell step has no "prompt · result" or "reach agent" button', async ({ page }) => {
    await open(
      page,
      stepDetail({
        kind: 'shell',
        attempts: [attempt(1, { command: 'make lint', resume_command: null })],
      }),
    );

    await expect(page.getByTestId('step-prompt-1')).toHaveCount(0);
    await expect(page.getByTestId('step-reach-1')).toHaveCount(0);
  });

  test('status token cell carries signal colour via data-signal attribute (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const view = await openView(
      page,
      stepDetail({
        status: 'error',
        token: 'ERR',
        attempts: [attempt(1, { status: 'error', token: 'ERR' })],
      }),
    );

    // the token cell is the entry's state badge: its colour and mark come from `data-state`
    const rows = await attemptsOf(view);
    const badge = rows.first().locator('.state');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-state', 'failed');
    await expect(badge).toContainText('failed');
  });

  test('clicking "prompt · result" opens the drawer (story 7, 2026-12-14)', async ({ page }) => {
    const view = await openView(page);

    // the drawer's prompt and result are the Prompt and Result tabs of the selected attempt
    await expect(await stepTab(view, 'Prompt')).toContainText('Build the feature.');
    await expect(await stepTab(view, 'Result')).toContainText('Done.');
  });
});
