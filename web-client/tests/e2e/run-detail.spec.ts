import { expect, test, type Page, type Route } from '@playwright/test';

import { quietRail } from './rail';
import {
  cancelRun,
  choice,
  choiceCard,
  openRunPage,
  requestForm,
  sendAnswer,
} from './run-detail-page';

/**
 * Run detail (4.15, SPEC CAP-15, FR-23).
 *
 * `GET /api/runs/{id}/detail` and `POST /api/runs/{id}/signals` are mocked with
 * `page.route()`, the same way `new-workflow.spec.ts` mocks `/runs/preflight` and `/runs`:
 * there is no engine here to walk a real plan, and the ACs are about rendering a given
 * response and posting a given signal, not about producing either.
 *
 * Waiting on `run-page` is this screen's own hydration gate (`new-workflow.spec.ts`'s
 * `openForm` precedent): the island renders nothing at all until its first fetch resolves,
 * so the page frame only ever appears once `client:load` has actually mounted (story 7).
 */

const RUN_ID = '01a06887-79ab-759b-97a0-71c32ad939aa';

const RED = 'rgb(224, 82, 82)';

function run(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: RUN_ID,
    status: 'running',
    admitted_signals: [],
    branch: 'epics/1',
    budget_usd: '15.00',
    compare_urls: [],
    created_at: '2026-09-07T09:00:00Z',
    inputs: {},
    manual_estimate_h: null,
    plan_ref: null,
    project: '11111111-1111-1111-1111-111111111111',
    repository: '22222222-2222-2222-2222-222222222222',
    spend_usd: '4.18',
    template: 'initiative',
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
        folder: 'docs/initiative',
        template: 'initiative',
        version: 1,
        harness: 'claude',
        started_at: '2026-09-07T09:00:05Z',
        worktree_path: '/work/orchestrator',
      },
    },
    alert: null,
    steps: [],
    stories: [],
    cost: {
      spent_usd: '4.18',
      budget_usd: '15.00',
      tokens_in: 1000,
      tokens_out: 2000,
      wall_clock_seconds: 90,
      active_seconds: 0,
      provisional: false,
      trace_url: null,
    },
    gate_record: [],
    admitted_signals: [],
    summary: null,
    // spread before `run` is resolved, so a caller's own `run` override — a *partial* run
    // object — never clobbers the full one `run()` merges it into below
    ...overrides,
    run: run((overrides.run as Record<string, unknown>) ?? {}),
  };
}

function stepRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    seq: 1,
    path: 'row',
    label: 'row',
    kind: 'shell',
    gate: 'deterministic',
    status: 'planned',
    token: 'QUE',
    reason: null,
    attempts: 1,
    latest: null,
    ...overrides,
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

/** The step read of the run's one step, `row`, with one attempt started by `retryPrompt`. */
async function mockStepRead(page: Page, retryPrompt: string | null): Promise<void> {
  await page.route(`**/api/runs/${RUN_ID}/steps/**`, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...stepRow({ seq: 1, status: 'done', token: 'DON' }),
        with_resolved: {},
        attempts: [
          {
            id: '01a06887-0000-7000-8000-0000000000a1',
            n: 1,
            status: 'done',
            token: 'DON',
            command: 'make row',
            cost_provisional: false,
            cost_usd: null,
            dispatch_prompt: null,
            retry_prompt: retryPrompt,
            ended_at: null,
            exit_code: 0,
            harness: null,
            model: null,
            result: null,
            seconds: 3,
            session_id: null,
            started_at: null,
            tokens_in: null,
            tokens_out: null,
          },
        ],
      }),
    }),
  );
}

async function openStepView(page: Page): Promise<void> {
  await page.goto(`/runs/${RUN_ID}/steps/row`);
  await expect(
    page.getByTestId('rp-step-view').getByRole('tablist', { name: 'Step' }),
  ).toBeVisible();
}

test.describe('/workflows/[id] (Run detail)', () => {
  test('lists all 12 planned rows by path, row 5 promoted, no colour but the tokens (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const steps = Array.from({ length: 12 }, (_, i) =>
      stepRow({
        seq: i + 1,
        path: `row-${i + 1}`,
        token: i + 1 === 5 ? 'RUN' : 'QUE',
        status: i + 1 === 5 ? 'running' : 'planned',
      }),
    );
    await mockDetail(page, detail({ steps }));
    await openRunPage(page, RUN_ID);

    // the Steps table is the panel's Steps tab; a step outside any story is its own row, keyed
    // and numbered by its seq (EXPERIENCE § 4.6 shows no path column)
    await page.getByRole('tab', { name: 'Steps' }).click();
    const table = page.getByTestId('wf-steps');
    await expect(table.locator('tbody tr[data-row]')).toHaveCount(12);
    for (let i = 1; i <= 12; i += 1) {
      const row = table.locator(`tr[data-row="step-${i}"]`);
      await expect(row.locator('.rp-steps-id')).toHaveText(String(i));
      await expect(row).toHaveAttribute('data-current', i === 5 ? 'true' : 'false');
    }
    await expect(table.locator('tr[data-row="step-5"]')).toHaveAttribute('aria-current', 'step');
  });

  test('a plan_stale park shows the reason and exactly Continue/Cancel run; Continue posts and the banner clears (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await mockDetail(
      page,
      detail({
        run: { status: 'needs_you' },
        alert: { token: 'BLK', reason: 'plan stale: stories.yaml', park_kind: 'plan_stale' },
        steps: [stepRow({ path: 'plan', kind: 'plan.check', status: 'error', token: 'ERR' })],
        gate_record: [
          {
            id: 'g1',
            at: '2026-09-07T09:05:00Z',
            path: 'plan',
            event: 'plan_stale',
            actor: 'machine',
            text: 'plan stale: stories.yaml',
            attempt_n: null,
          },
        ],
        admitted_signals: ['continue', 'cancel'],
      }),
    );
    await openRunPage(page, RUN_ID);

    // the banner is the state block; the signal buttons are the request's cards
    await expect(page.getByTestId('state-reason')).toContainText('plan stale: stories.yaml');
    await expect(requestForm(page).getByRole('radio')).toHaveCount(2);
    await expect(choice(page, 'continue')).toBeVisible();
    await expect(choice(page, 'cancel')).toBeVisible();
    await expect(cancelRun(page)).toBeVisible();
    await expect(choice(page, 'retry')).toHaveCount(0);

    let posted: Record<string, unknown> | null = null;
    await page.route(`**/api/runs/${RUN_ID}/signals`, (route: Route) => {
      posted = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(run()),
      });
    });
    await mockDetail(
      page,
      detail({
        run: { status: 'running' },
        steps: [stepRow({ path: 'plan', status: 'done', token: 'DON' })],
      }),
    );

    await choice(page, 'continue').check();
    await sendAnswer(page).click();

    await expect.poll(() => posted).not.toBeNull();
    expect(posted!.kind).toBe('continue');
    await expect(requestForm(page)).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'State' })).toHaveAttribute(
      'data-state',
      'running',
    );
  });

  test('a push_rejected park shows the log tail and the resolve line; Retry posts {kind: retry} (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await mockDetail(
      page,
      detail({
        run: { status: 'needs_you' },
        alert: {
          token: 'BLK',
          reason: 'push rejected: non-fast-forward',
          park_kind: 'push_rejected',
        },
        steps: [
          stepRow({
            path: 'push',
            kind: 'git.push',
            status: 'error',
            token: 'ERR',
            latest: {
              n: 1,
              started_at: null,
              ended_at: null,
              seconds: null,
              harness: null,
              model: null,
              exit_code: 1,
              cost_usd: null,
              log_tail: ['! [rejected]  main -> main'],
            },
          }),
        ],
        gate_record: [
          {
            id: 'g1',
            at: '2026-09-07T09:05:00Z',
            path: 'push',
            event: 'push_rejected',
            actor: 'machine',
            text: 'push rejected',
            attempt_n: null,
          },
        ],
        admitted_signals: ['retry', 'cancel'],
      }),
    );
    await openRunPage(page, RUN_ID);

    // the resolve line is the Retry card's; the log tail is Now's "Last lines of" the step
    await expect(choiceCard(page, 'retry')).toContainText(
      'Resolve on the remote, then retry: retry fetches first.',
    );
    await page.getByText('Last lines of push').click();
    await expect(page.locator('#now .rp-now-tail')).toContainText('[rejected]');

    let posted: Record<string, unknown> | null = null;
    await page.route(`**/api/runs/${RUN_ID}/signals`, (route: Route) => {
      posted = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(run()),
      });
    });

    await choice(page, 'retry').check();
    await sendAnswer(page).click();

    await expect.poll(() => posted).not.toBeNull();
    expect(posted!.kind).toBe('retry');
  });

  test('Cancel run: confirming posts confirm: true; dismissing posts nothing (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await mockDetail(
      page,
      detail({
        run: { status: 'needs_you' },
        alert: { token: 'BLK', reason: 'timeout', park_kind: 'timeout' },
        admitted_signals: ['retry', 'cancel'],
      }),
    );
    await openRunPage(page, RUN_ID);
    await expect(cancelRun(page)).toBeVisible();

    let calls = 0;
    await page.route(`**/api/runs/${RUN_ID}/signals`, (route: Route) => {
      calls += 1;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(run()),
      });
    });

    // the header's "Cancel run…" opens a typed confirmation (story 1's dialog copy)
    const dialog = page.getByRole('dialog', { name: 'Cancel run' });
    await cancelRun(page).click();
    await expect(dialog).toContainText(
      `Stops run ${RUN_ID}: running processes are stopped and its working copies removed.`,
    );
    await expect(dialog).toContainText(
      'A branch it created and never pushed is deleted; a pushed branch stays. It cannot be resumed.',
    );

    await dialog.getByRole('button', { name: 'Keep it' }).click();
    await expect(dialog).toHaveCount(0);
    expect(calls).toBe(0);

    await cancelRun(page).click();
    let posted: Record<string, unknown> | null = null;
    await page.route(`**/api/runs/${RUN_ID}/signals`, (route: Route) => {
      posted = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(run()),
      });
    });
    await mockDetail(
      page,
      detail({
        run: { status: 'cancelled' },
        gate_record: [
          {
            id: 'g1',
            at: '2026-09-07T10:00:00Z',
            path: null,
            event: 'cancel',
            actor: 'operator',
            text: 'cancelled by the operator',
            attempt_n: null,
          },
        ],
      }),
    );
    await dialog.getByRole('textbox').fill(RUN_ID);
    await dialog.getByRole('button', { name: 'Cancel run', exact: true }).click();

    await expect.poll(() => posted).not.toBeNull();
    expect((posted!.payload as Record<string, unknown>).confirm).toBe(true);
  });

  // Revised: story 7, 2026-12-14 (Operator answer, park 7): the red banner is the failed state
  // block's rule; its log tail and the "start a new run" link sit in the state block
  test('a failed Run shows the red banner, the log tail, and only the start-a-new-run link (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await mockDetail(
      page,
      detail({
        run: { status: 'failed' },
        steps: [
          stepRow({
            path: 'build',
            status: 'error',
            token: 'ERR',
            latest: {
              n: 1,
              started_at: null,
              ended_at: null,
              seconds: null,
              harness: null,
              model: null,
              exit_code: 1,
              cost_usd: null,
              log_tail: ['npm ERR! build failed'],
            },
          }),
        ],
        gate_record: [
          {
            id: 'g1',
            at: '2026-09-07T09:10:00Z',
            path: 'build',
            event: 'failed',
            actor: 'machine',
            text: 'exit 1',
            attempt_n: null,
          },
        ],
        admitted_signals: [],
      }),
    );
    await openRunPage(page, RUN_ID);

    const state = page.getByRole('region', { name: 'State' });
    await expect(state).toHaveAttribute('data-state', 'failed');
    await expect(state.locator('.state-rule')).toHaveCSS('border-left-color', RED);
    await expect(state.getByTestId('state-log-tail')).toContainText('npm ERR! build failed');
    const link = state.getByRole('link', { name: 'start a new run' });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', /^\/workflows\/new\?template=initiative&/);
    await expect(cancelRun(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Retry step' })).toHaveCount(0);
  });

  // Revised: story 7, 2026-12-14 (Operator answer, park 7): the summary line is in the done
  // run's state block
  test('a done Run with one skipped story and two links reads the summary line, no amber or red pixel (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await mockDetail(
      page,
      detail({
        run: { status: 'done' },
        summary: {
          progress: { epics_done: 1, epics_total: 1, stories_done: 3, stories_total: 4, links: 2 },
          links: ['https://github.com/o/r/pull/1', 'https://github.com/o/r/pull/2'],
          skipped: ['4-9'],
        },
        admitted_signals: [],
      }),
    );
    // orchestrator-ui-rebuild 1-4, 2026-12-13: the rail reads live counts on every page
    await quietRail(page);
    await openRunPage(page, RUN_ID);

    const state = page.getByRole('region', { name: 'State' });
    await expect(state).toHaveAttribute('data-state', 'done');
    await expect(state.getByTestId('wf-summary')).toContainText('1/1 epics');
    await expect(state.getByTestId('wf-summary')).toContainText('2 links');
    await expect(state.getByTestId('wf-summary')).toContainText('skipped: 4-9');

    const signals = await page.evaluate(() => {
      const AMBER = 'rgb(228, 179, 60)';
      const RED_RGB = 'rgb(224, 82, 82)';
      const found: string[] = [];
      for (const element of document.querySelectorAll('*')) {
        const style = getComputedStyle(element);
        for (const property of ['color', 'background-color', 'border-left-color']) {
          const value = style.getPropertyValue(property);
          if (value.includes(AMBER) || value.includes(RED_RGB)) found.push(property);
        }
      }
      return found;
    });
    expect(signals).toEqual([]);
  });

  // Revised: story 7, 2026-12-14 (Operator answer, park 7): the Steps tab row reads the
  // skipped state word and "skipped — {reason}"; the state stays grey (idle)
  test('a skipped row reads SKP · skipped — {reason}, grey (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await mockDetail(
      page,
      detail({
        steps: [
          stepRow({
            path: 'verify',
            status: 'skipped',
            token: 'SKP',
            reason: 'no quality_gate_command',
          }),
        ],
      }),
    );
    await openRunPage(page, RUN_ID);

    await page.getByRole('tab', { name: 'Steps' }).click();
    const row = page.getByTestId('wf-steps').locator('tr[data-row="step-1"]');
    await expect(row.locator('.state')).toHaveAttribute('data-state', 'skipped');
    await expect(row.locator('.state-word')).toHaveText('skipped');
    await expect(row.getByTestId('rp-steps-note')).toHaveText('skipped — no quality_gate_command');
  });

  test('a failed fetch renders the full-surface readout; Retry restores the screen (story 7, 2026-12-14)', async ({
    page,
  }) => {
    let fail = true;
    // operator revision 2026-09-18: story 8-3 put `?opened=true` on the first detail fetch; the
    // trailing `**` admits the query string a bare glob never matches. `run-detail-last-opened.
    // spec.ts` AC1/AC3 assert the new behaviour.
    await page.route(`**/api/runs/${RUN_ID}/detail**`, (route: Route) => {
      if (fail) {
        return route.fulfill({
          status: 500,
          contentType: 'application/problem+json',
          body: JSON.stringify({ type: 'about:blank', title: 'error', status: 500 }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(detail()),
      });
    });
    await page.goto(`/runs/${RUN_ID}`);

    await expect(page.getByTestId('fetch-failed')).toBeVisible();
    await expect(page.getByTestId('fetch-failed')).toContainText(`GET /api/runs/${RUN_ID}/detail`);

    fail = false;
    await page.getByTestId('fetch-retry').click();

    await expect(page.getByTestId('run-page')).toBeVisible();
  });

  // Revised: story 7, 2026-12-14 (Operator answer, park 7): the retry prompt is shown in the
  // step view, under the attempt it started
  test('shows retry-prompt sub-row when step has retry_prompt (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await mockDetail(page, detail({ steps: [stepRow({ seq: 1, status: 'done', token: 'DON' })] }));
    await mockStepRead(page, 'some-prompt');
    await openStepView(page);

    await page.getByRole('tab', { name: 'Attempts' }).click();
    await expect(page.getByTestId('rp-attempt-1')).toBeVisible();
    await expect(page.getByTestId('rp-attempt-1-retry-prompt')).toContainText('some-prompt');
  });

  test('does not show retry-prompt sub-row when step has no retry_prompt (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await mockDetail(page, detail({ steps: [stepRow({ seq: 1, status: 'done', token: 'DON' })] }));
    await mockStepRead(page, null);
    await openStepView(page);

    // open Attempts so the absence is asserted against a rendered list, not an empty tab
    await page.getByRole('tab', { name: 'Attempts' }).click();
    await expect(page.getByTestId('rp-attempt-1')).toBeVisible();
    await expect(page.getByTestId('rp-attempt-1-retry-prompt')).toHaveCount(0);
  });
});
