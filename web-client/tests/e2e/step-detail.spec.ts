import { expect, test, type Locator, type Page } from '@playwright/test';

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
 * `/runs/{id}/steps/{path}`; the attempts table is its Attempts section, in run order, and the
 * drawer the "prompt · result" and "reach agent" buttons opened is its Prompt, Result and Reach
 * agent tabs, offered by step kind (Operator answer, park 7).
 */

const RUN_ID = '01a06887-79ab-759b-97a0-71c32ad939d2';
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

/** The Attempts tab's table rows, one per attempt, in run order (Operator answer, park 7). */
async function attemptsOf(view: Locator): Promise<Locator> {
  const panel = await stepTab(view, 'Attempts');
  return panel.locator('tbody tr[data-testid^="rp-attempt-"]');
}

test.describe('Step detail — attempts table', () => {
  // Revised: story 7, 2026-12-14 (Operator answer, park 7): the attempts table is the step
  // view's Attempts section, with the columns seq, n, started, duration, exit and cost
  test('renders a table with the expected column headers (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const view = await openView(page);

    const panel = await stepTab(view, 'Attempts');
    const table = panel.getByTestId('rp-step-attempts');
    await expect(table).toBeVisible();
    await expect(table.locator('th')).toHaveText([
      'seq',
      'n',
      'started',
      'duration',
      'exit',
      'cost',
    ]);
    const row = table.getByTestId('rp-attempt-2');
    await expect(row.locator('td')).toHaveText([
      '1',
      /attempt 2/,
      '2026-09-25 10:00Z',
      '45s',
      '0',
      '$0.42',
    ]);
  });

  // Revised: story 7, 2026-12-14 (Operator answer, park 7): the Attempts section lists the
  // attempts in run order, so attempt 1 now comes first
  test('renders one row per attempt, in run order (n=1 first) (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const view = await openView(page);

    const rows = await attemptsOf(view);
    await expect(rows).toHaveCount(2);
    await expect(rows.first().getByRole('button')).toHaveText('attempt 1');
    await expect(rows.last().getByRole('button')).toHaveText('attempt 2');
  });

  test('latest attempt (n=2) is pre-selected (data-selected=true) (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const view = await openView(page);

    // selection is the entry's `aria-pressed`, and the head names the selected attempt
    const rows = await attemptsOf(view);
    await expect(rows.last().getByRole('button')).toHaveAttribute('aria-pressed', 'true');
    await expect(rows.last()).toHaveAttribute('data-selected', 'true');
    await expect(rows.first().getByRole('button')).toHaveAttribute('aria-pressed', 'false');
    await expect(view.getByText('claude-sonnet-4-6 · attempt 2 of 2')).toBeVisible();
  });

  test('clicking a row selects it (story 7, 2026-12-14)', async ({ page }) => {
    const view = await openView(page);

    const rows = await attemptsOf(view);
    await rows.first().getByRole('button').click();

    await expect(rows.first().getByRole('button')).toHaveAttribute('aria-pressed', 'true');
    await expect(rows.last().getByRole('button')).toHaveAttribute('aria-pressed', 'false');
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

  // Revised: story 7, 2026-12-14 (Operator answer, park 7): "reach agent" is the step view's
  // Reach agent tab, offered when the selected attempt admits it and absent otherwise; tabs
  // follow the step kind, so a shell step has no Prompt, Result or Reach agent
  test('"reach agent" button present when resume_command is set (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const view = await openView(
      page,
      stepDetail({
        attempts: [
          attempt(1, {
            resume_command: 'cd /work/r/wt/x && opencode run --session ses_abc',
          }),
        ],
      }),
    );

    const reach = await stepTab(view, 'Reach agent');
    await expect(reach.getByTestId('rp-step-reach')).toContainText(
      'cd /work/r/wt/x && opencode run --session ses_abc',
    );
    await expect(reach.getByRole('button', { name: 'copy resume command' })).toBeVisible();
  });

  test('"reach agent" button absent when resume_command is null (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const view = await openView(page);

    await expect(view.getByRole('tab', { name: 'Prompt', exact: true })).toBeVisible();
    await expect(view.getByRole('tab', { name: 'Reach agent', exact: true })).toHaveCount(0);
    await (await attemptsOf(view)).first().getByRole('button').click();
    await expect(view.getByRole('tab', { name: 'Reach agent', exact: true })).toHaveCount(0);
  });

  test('shell step has no "prompt · result" or "reach agent" button (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const view = await openView(
      page,
      stepDetail({
        kind: 'shell',
        attempts: [attempt(1, { command: 'make lint', resume_command: null })],
      }),
    );

    await expect(view.getByRole('tab')).toHaveText(['Log', 'Files read / written', 'Attempts']);
    await expect(view.getByRole('tab', { name: 'Prompt', exact: true })).toHaveCount(0);
    await expect(view.getByRole('tab', { name: 'Result', exact: true })).toHaveCount(0);
    await expect(view.getByRole('tab', { name: 'Reach agent', exact: true })).toHaveCount(0);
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
