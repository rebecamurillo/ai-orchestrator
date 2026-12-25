import { expect, test, type Page, type Route } from '@playwright/test';

import {
  cancelRun,
  choice,
  choiceCard,
  openRunPage,
  pauseButton,
  sendAnswer,
} from './run-detail-page';

/**
 * *Pause* beside *Cancel run* on a running Run, and the `paused` stop it lands as (CAP-8,
 * story 2-1). `GET /api/runs/{id}/detail` and `POST /api/runs/{id}/signals` are mocked with
 * `page.route()`: there is no engine here to park a real step, and every assertion is about
 * what the screen does with a given response.
 */

const RUN_ID = '01a06887-79ab-759b-97a0-71c32ad939cf';
const VERIFY = 'stories[0].verify';
const PARK_SEQ = 3;

function run(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: RUN_ID,
    status: 'running',
    admitted_signals: ['pause', 'cancel'],
    branch: 'epics/1',
    budget_usd: '40.00',
    compare_urls: [],
    created_at: '2026-11-02T09:00:00Z',
    inputs: {},
    manual_estimate_h: null,
    plan_ref: null,
    project: '11111111-1111-1111-1111-111111111111',
    repository: '22222222-2222-2222-2222-222222222222',
    spend_usd: '1.00',
    template: 'epic',
    terminal_session: false,
    version: 1,
    worktree_path: null,
    worktrees: [],
    accepted_paths: [],
    ...overrides,
  };
}

function detail(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    header: {
      meta: {
        project: 'Mixed Signals',
        repository: 'orchestrator',
        base_branch: 'main',
        folder: 'specs/gates',
        template: 'epic',
        version: 1,
        harness: 'fake',
        started_at: '2026-11-02T09:00:05Z',
        worktree_path: '/work/orchestrator',
      },
    },
    alert: null,
    steps: [
      {
        seq: 1,
        path: VERIFY,
        label: 'verify',
        kind: 'shell',
        gate: 'deterministic',
        status: 'running',
        token: 'RUN',
        reason: null,
        attempts: 1,
        latest: null,
      },
    ],
    stories: [{ epic_index: 1, story_id: '2-1', state: 'current', cost_usd: '1.00' }],
    cost: {
      spent_usd: '1.00',
      budget_usd: '40.00',
      tokens_in: 1000,
      tokens_out: 200,
      wall_clock_seconds: 60,
      active_seconds: 0,
      provisional: false,
      trace_url: null,
    },
    gate_record: [],
    admitted_signals: ['pause', 'cancel'],
    reply_available: false,
    resume_unavailable_reason: null,
    summary: null,
    ...overrides,
    run: run((overrides.run as Record<string, unknown>) ?? {}),
  };
}

function paused(): Record<string, unknown> {
  const admitted = ['continue', 'cancel'];
  return detail({
    alert: {
      token: 'CHK',
      reason: `paused at the Operator's request; next: ${VERIFY}`,
      park_kind: 'paused',
      row_kind: 'shell',
    },
    gate_record: [
      {
        id: 'g1',
        at: '2026-11-02T09:11:00Z',
        path: VERIFY,
        event: 'paused',
        actor: 'machine',
        text: `paused at the Operator's request; next: ${VERIFY}`,
        attempt_n: null,
      },
    ],
    admitted_signals: admitted,
    run: { status: 'needs_you', admitted_signals: admitted, park_seq: PARK_SEQ },
  });
}

/** Answers the pause post and, from then on, the detail of a run with a pause requested. */
async function pauseRoutes(page: Page): Promise<Record<string, unknown>[]> {
  const posted: Record<string, unknown>[] = [];
  await page.route(`**/api/runs/${RUN_ID}/signals`, async (route: Route) => {
    posted.push(route.request().postDataJSON() as Record<string, unknown>);
    await page.unroute(`**/api/runs/${RUN_ID}/detail**`);
    await page.route(`**/api/runs/${RUN_ID}/detail**`, (r: Route) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          detail({ admitted_signals: ['cancel'], run: { pause_requested: true } }),
        ),
      }),
    );
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(run({ pause_requested: true, admitted_signals: ['cancel'] })),
    });
  });
  return posted;
}

async function openRun(page: Page, body: Record<string, unknown>): Promise<void> {
  await page.route(`**/api/runs/${RUN_ID}/detail**`, (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
  await openRunPage(page, RUN_ID);
}

test.describe('Pause', () => {
  // Revised: story 7, 2026-12-14 (Operator answer, park 7): Pause is one click with no
  // confirmation, because a pause can be undone; the "Pause requested" line replaces the
  // button until the run pauses. The three tests below assert that in place of the old
  // confirm / Keep flow.
  test('a running Run offers Pause beside Cancel run, and clicking states what it will do (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const posted = await pauseRoutes(page);
    await openRun(page, detail());

    await expect(cancelRun(page)).toBeVisible();
    await expect(pauseButton(page)).toBeVisible();
    await expect(page.getByTestId('wf-confirm-pause')).toHaveCount(0);
    await pauseButton(page).click();

    await expect(page.getByTestId('wf-pause-requested')).toHaveText(
      'Pause requested: the run stops before the next row when the current step ends',
    );
    await expect.poll(() => posted.length).toBe(1);
  });

  test('confirming posts pause once, with no stop, and the request line replaces the button (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const posted = await pauseRoutes(page);
    await openRun(page, detail());

    await pauseButton(page).click();

    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toEqual({ kind: 'pause' });
    await expect(page.getByTestId('wf-pause-requested')).toBeVisible();
    await expect(pauseButton(page)).toHaveCount(0);
  });

  test('Keep posts nothing and puts the button back (story 7, 2026-12-14)', async ({ page }) => {
    const posted = await pauseRoutes(page);
    await openRun(page, detail());

    // there is no confirmation to keep: nothing is posted until Pause is clicked, then once
    await expect(page.getByTestId('wf-confirm-pause-keep')).toHaveCount(0);
    await expect(page.getByTestId('wf-pause-requested')).toHaveCount(0);
    expect(posted).toHaveLength(0);
    await pauseButton(page).click();
    await expect(page.getByTestId('wf-pause-requested')).toBeVisible();
    expect(posted).toEqual([{ kind: 'pause' }]);
  });

  test('a paused stop offers Continue and Cancel run, and Continue names the stop (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await openRun(page, paused());

    // the stop body moved: the state block names the stop, the request offers its cards
    await expect(page.getByTestId('state-reason')).toContainText(VERIFY);
    await expect(choiceCard(page, 'continue')).toContainText('The run resumes at verify');
    await expect(pauseButton(page)).toHaveCount(0);
    await expect(cancelRun(page)).toBeVisible();
    await expect(choice(page, 'cancel')).toBeVisible();

    const posted: Record<string, unknown>[] = [];
    await page.route(`**/api/runs/${RUN_ID}/signals`, (route: Route) => {
      posted.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(run()),
      });
    });
    await choice(page, 'continue').check();
    await sendAnswer(page).click();

    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toEqual({ kind: 'continue', stop: PARK_SEQ });
  });
});
