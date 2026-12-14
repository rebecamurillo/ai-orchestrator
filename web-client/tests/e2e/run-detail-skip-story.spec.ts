import { expect, test, type Page, type Route } from '@playwright/test';

import {
  cancelRun,
  choice,
  choiceCard,
  openRunPage,
  requestForm,
  sendAnswer,
} from './run-detail-page';

/**
 * *Skip story* and its inline confirm in a real browser (6.4, FR-20, NFR-8, UX-DR10).
 *
 * The confirm is the half no unit test can reach: `vitest.config.ts` runs in
 * `environment: 'node'` with no DOM-mounting library, so `run-confirm-action.test.ts` asserts
 * only the closed render. Everything below is about what a click does — the line appearing,
 * *Skip story* posting exactly one signal, *Keep* posting none — plus the compare line on a
 * `done` Run, which is markup a click never touches but which belongs with the same feature.
 *
 * New file, for the reason `run-detail-answer.spec.ts` gives: the specs before it are frozen
 * and predate this control. `GET /api/runs/{id}/detail` and `POST /api/runs/{id}/signals`
 * are mocked with `page.route()` — there is no engine here to park a real Story, and every
 * assertion is about what the screen does with a given response.
 */

const RUN_ID = '01a06887-79ab-759b-97a0-71c32ad939cd';

const STORY_ID = '4-3';
const VERIFY = 'epics[0].stories[2].verify';
const COMPARE = 'https://github.com/o/r/compare/main...epics/1';

const CONFIRM_LINE =
  'skip story 4-3: its remaining steps are marked skipped, the quality gate re-runs, ' +
  'leftovers are committed as "story 4-3: skipped by operator"';

function run(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: RUN_ID,
    status: 'needs_you',
    admitted_signals: ['retry', 'skip_story', 'skip_epic', 'cancel'],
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
        harness: 'fake',
        started_at: '2026-09-07T09:00:05Z',
        worktree_path: '/work/orchestrator',
      },
    },
    alert: {
      token: 'BLK',
      reason: 'verify failed 2/2',
      park_kind: 'verify_failed',
      row_kind: 'shell',
    },
    steps: [
      {
        seq: 1,
        path: VERIFY,
        label: 'verify',
        kind: 'shell',
        gate: 'deterministic',
        status: 'error',
        token: 'ERR',
        reason: 'exit 1',
        attempts: 2,
        latest: null,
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
    admitted_signals: ['retry', 'skip_story', 'skip_epic', 'cancel'],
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

async function openRun(page: Page, body = detail()): Promise<void> {
  await mockDetail(page, body);
  await openRunPage(page, RUN_ID);
}

test.describe('Skip story', () => {
  test('a verify_failed stop offers it, and clicking states what it will do (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await openRun(page);

    // the inline confirm became the request's card: choosing it states what it will do, and
    // Send answer is the confirming button
    await expect(choice(page, 'skip_story')).not.toBeChecked();
    await expect(sendAnswer(page)).toBeDisabled();
    await choice(page, 'skip_story').check();

    await expect(choiceCard(page, 'skip_story').locator('.rp-choice-causes')).toHaveText(
      CONFIRM_LINE,
    );
    await expect(requestForm(page)).toContainText('After your answer:');
    await expect(sendAnswer(page)).toBeEnabled();
  });

  test('confirming posts the signal once and re-fetches (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await openRun(page);

    const posted: Record<string, unknown>[] = [];
    await page.route(`**/api/runs/${RUN_ID}/signals`, (route: Route) => {
      posted.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(run({ status: 'running' })),
      });
    });
    await mockDetail(page, detail({ run: { status: 'running' }, alert: null }));

    await choice(page, 'skip_story').check();
    await sendAnswer(page).click();

    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0].kind).toBe('skip_story');
    // the request replaced the stop body; it goes once the run moved on
    await expect(requestForm(page)).toHaveCount(0);
  });

  test('Keep posts nothing and puts the button back (story 7, 2026-12-14)', async ({ page }) => {
    await openRun(page);

    let calls = 0;
    await page.route(`**/api/runs/${RUN_ID}/signals`, (route: Route) => {
      calls += 1;
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    // backing out of a chosen card is choosing another one; nothing posts before Send answer
    await choice(page, 'skip_story').check();
    await choice(page, 'retry').check();

    await expect(choice(page, 'skip_story')).toBeVisible();
    await expect(choice(page, 'skip_story')).not.toBeChecked();
    expect(calls).toBe(0);
  });

  test('the re-baseline park withdraws it and keeps Retry (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await openRun(
      page,
      detail({
        alert: {
          token: 'BLK',
          reason: 're-baseline failed after skip',
          park_kind: 'verify_failed',
          row_kind: 'shell',
        },
        admitted_signals: ['retry', 'skip_epic', 'cancel'],
        run: { admitted_signals: ['retry', 'skip_epic', 'cancel'] },
      }),
    );

    // the signal buttons became the request's cards; Cancel run… sits in the header
    await expect(choice(page, 'skip_story')).toHaveCount(0);
    await expect(choice(page, 'retry')).toBeVisible();
    await expect(cancelRun(page)).toBeVisible();
  });

  // Revised: story 7, 2026-12-14 (Operator answer, park 7): a done run's summary and compare
  // links are in the state block
  test('a done Run names the skipped story beside the compare link (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await openRun(
      page,
      detail({
        alert: null,
        admitted_signals: [],
        summary: {
          progress: {
            epics_done: 1,
            epics_total: 1,
            stories_done: 3,
            stories_total: 3,
            links: 1,
          },
          links: [COMPARE],
          skipped: [STORY_ID],
        },
        run: { status: 'done', admitted_signals: [], compare_urls: [COMPARE] },
      }),
    );

    const state = page.getByRole('region', { name: 'State' });
    await expect(
      state.getByRole('link', { name: `${COMPARE} · skipped: ${STORY_ID}` }),
    ).toHaveAttribute('href', COMPARE);
    await expect(state.getByTestId('wf-summary')).toContainText(`skipped: ${STORY_ID}`);
  });
});
