import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * AD-24 in a real browser: the Run page names the stop it is answering, a draft never
 * outlives its stop, and a refusal shows the stop the Run has moved to.
 */

const RUN_ID = '01a06887-79ab-759b-97a0-71c32ad939cc';
const URL = `/runs/${RUN_ID}`;

const STORY_ID = '4-1';
const BUILD = 'epics[0].stories[0].build';
const ANSWER = "Post to the project's channel only";

function run(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: RUN_ID,
    status: 'needs_you',
    admitted_signals: ['answer', 'skip_story', 'skip_epic', 'cancel'],
    branch: 'epics/1',
    budget_usd: '40.00',
    compare_urls: [],
    created_at: '2026-09-07T09:00:00Z',
    inputs: {},
    manual_estimate_h: null,
    plan_ref: null,
    project: '11111111-1111-1111-1111-111111111111',
    repository: '22222222-2222-2222-2222-222222222222',
    spend_usd: '12.30',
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
        harness: 'claude',
        started_at: '2026-09-07T09:00:05Z',
        worktree_path: '/work/orchestrator',
      },
    },
    alert: {
      token: 'BLK',
      reason: '## Auto Run Result\n\nWhich channel should the notification post to?',
      park_kind: 'blocked',
      attribution: {
        harness: 'claude',
        model: 'claude-opus-4',
        ended_at: '2026-09-07T09:12:00Z',
      },
    },
    steps: [
      {
        seq: 1,
        path: BUILD,
        label: 'build',
        kind: 'agent',
        gate: 'liveness',
        status: 'blocked',
        token: 'BLK',
        reason: null,
        attempts: 1,
        latest: {
          n: 1,
          started_at: '2026-09-07T09:10:00Z',
          ended_at: '2026-09-07T09:12:00Z',
          seconds: 120,
          harness: 'claude',
          model: 'claude-opus-4',
          exit_code: 0,
          cost_usd: '3.20',
          log_tail: [],
        },
      },
    ],
    stories: [{ epic_index: 1, story_id: STORY_ID, state: 'current', cost_usd: '3.20' }],
    cost: {
      spent_usd: '12.30',
      budget_usd: '40.00',
      tokens_in: 15000,
      tokens_out: 4200,
      wall_clock_seconds: 930,
      active_seconds: 0,
      provisional: false,
      trace_url: null,
    },
    gate_record: [],
    admitted_signals: ['answer', 'skip_story', 'skip_epic', 'cancel'],
    summary: null,
    ...overrides,
    run: run((overrides.run as Record<string, unknown>) ?? {}),
  };
}

async function mockDetail(page: Page, body: Record<string, unknown>): Promise<void> {
  // operator revision 2026-09-18: story 8-3 put `?opened=true` on the first detail fetch; the
  // trailing `**` admits the query string a bare glob never matches. `run-detail-last-opened.
  // spec.ts` AC1/AC3 assert the new behaviour.
  await page.route(`**/api/runs/${RUN_ID}/detail**`, (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function open(page: Page, body = detail()): Promise<void> {
  await mockDetail(page, body);
  await page.goto(URL);
  await expect(page.getByTestId('run-page')).toBeVisible();
}

const STOP = 7;

function atStop(parkSeq: number, reason: string): Record<string, unknown> {
  const base = detail() as { run: Record<string, unknown>; alert: Record<string, unknown> };
  return detail({
    run: { ...base.run, park_seq: parkSeq },
    alert: { ...base.alert, reason },
  });
}

async function capture(page: Page): Promise<() => Record<string, unknown> | null> {
  let posted: Record<string, unknown> | null = null;
  await page.route(`**/api/runs/${RUN_ID}/signals`, (route: Route) => {
    posted = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(run({ status: 'running' })),
    });
  });
  return () => posted;
}

// story 7, 2026-12-14: the stop zone's Answer box is the request in Now (`#request`); its
// Answer card and "Send answer" post the same body.
const request = (page: Page) => page.locator('#request');

async function answer(page: Page, text: string): Promise<void> {
  await request(page)
    .getByRole('radio', { name: /^Answer/ })
    .check();
  await request(page).getByRole('textbox', { name: 'Your answer' }).fill(text);
}

test.describe('the stop a signal answers (story 7, 2026-12-14)', () => {
  test('an Answer names the stop it was written for', async ({ page }) => {
    await mockDetail(page, atStop(STOP, 'first question'));
    await page.goto(URL);
    await answer(page, ANSWER);
    const posted = await capture(page);

    await request(page).getByRole('button', { name: 'Send answer' }).click();

    await expect.poll(posted).not.toBeNull();
    expect(posted()!.kind).toBe('answer');
    expect(posted()!.stop).toBe(STOP);
  });

  test('a Run that has not stopped sends no number', async ({ page }) => {
    // story 7, 2026-12-14: a parked run always shows the request, whose bodies carry the
    // rendered `park_seq` (story 4); a run that has not stopped is one with no stop to answer —
    // a failed run, whose state block offers Retry step.
    await open(
      page,
      detail({
        run: { status: 'failed', admitted_signals: ['retry', 'cancel'] },
        alert: null,
        steps: [
          {
            ...(detail() as { steps: Record<string, unknown>[] }).steps[0],
            status: 'error',
            token: 'ERR',
            reason: 'exit 1',
          },
        ],
        admitted_signals: ['retry', 'cancel'],
      }),
    );
    await expect(request(page)).toHaveCount(0);
    const posted = await capture(page);

    await page
      .getByRole('region', { name: 'State' })
      .getByRole('button', { name: 'Retry step' })
      .click();

    await expect.poll(posted).not.toBeNull();
    expect(posted()!.kind).toBe('retry');
    expect(posted()).not.toHaveProperty('stop');
  });

  test('a refusal shows the stop the Run has moved to, and the old draft is gone', async ({
    page,
  }) => {
    // the request does not re-read on a refusal (story 4); the next poll brings the new stop
    await page.clock.install();
    await mockDetail(page, atStop(STOP, 'first question'));
    await page.goto(URL);
    await answer(page, ANSWER);

    await page.route(`**/api/runs/${RUN_ID}/signals`, (route: Route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          type: 'about:blank',
          title: 'conflict',
          status: 409,
          detail: `this signal names stop ${STOP}, and the Run is at stop ${STOP + 1}`,
        }),
      }),
    );
    await page.unroute(`**/api/runs/${RUN_ID}/detail**`);
    await mockDetail(page, atStop(STOP + 1, 'second question'));

    await request(page).getByRole('button', { name: 'Send answer' }).click();

    await expect(request(page).getByRole('alert')).toContainText(`stop ${STOP + 1}`);
    await page.clock.fastForward(31_000);

    await expect(page.getByTestId('wf-question').getByText('second question')).toBeVisible();
    // story 7, 2026-12-14: the draft that dies with its stop is the chosen card; the note is
    // kept and the run's move is said (story 4 AC6)
    for (const radio of await request(page).getByRole('radio').all()) {
      await expect(radio).not.toBeChecked();
    }
    await expect(request(page).getByRole('status')).toHaveText(
      'The run moved to another stop while you were choosing. Choose again; your note is kept.',
    );
    await expect(request(page).getByRole('textbox')).toHaveValue(ANSWER);
    await expect(request(page).getByRole('button', { name: 'Send answer' })).toBeDisabled();
  });
});
