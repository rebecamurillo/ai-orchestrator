import { expect, test, type Page, type Route } from '@playwright/test';

import { cancelRun, openRunPage, requestForm } from './run-detail-page';

/**
 * Cancel button on a *running* or *queued* Run (CAP-5, story 2, 2026-09-25).
 *
 * Before story 2, `StopBody` returned null whenever `stopKind` was null (the Run was not
 * parked). The only Cancel control lived inside that early return, so a running Run offered
 * no Cancel at all. This spec covers the new path: when `admitted_signals` includes
 * `cancel` and the Run is not parked, the Cancel button renders without any stop body.
 *
 * Same mocking pattern as `run-detail-skip-story.spec.ts`: `GET /api/runs/{id}/detail` and
 * `POST /api/runs/{id}/signals` are mocked with `page.route()`.
 */

const RUN_ID = '01a06887-79ab-759b-97a0-71c32ad939d0';

function run(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: RUN_ID,
    status: 'running',
    admitted_signals: ['cancel'],
    branch: 'feat/step-handling-1',
    budget_usd: '40.00',
    compare_urls: [],
    created_at: '2026-09-07T09:00:00Z',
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
        project: 'Step Handling',
        repository: 'orchestrator',
        base_branch: 'main',
        folder: 'specs/step-handling',
        template: 'epic',
        version: 1,
        harness: 'local',
        started_at: '2026-09-07T09:00:05Z',
        worktree_path: '/work/orchestrator',
      },
    },
    alert: null,
    steps: [],
    stories: [],
    cost: {
      spent_usd: '1.00',
      budget_usd: '40.00',
      tokens_in: 5000,
      tokens_out: 1200,
      wall_clock_seconds: 120,
      active_seconds: 0,
      provisional: false,
      trace_url: null,
    },
    gate_record: [],
    admitted_signals: ['cancel'],
    reply_available: false,
    resume_unavailable_reason: null,
    summary: null,
    ...overrides,
    run: run((overrides.run as Record<string, unknown>) ?? {}),
  };
}

async function mockDetail(page: Page, body: Record<string, unknown>): Promise<void> {
  await page.route(`**/api/runs/${RUN_ID}/detail**`, (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function open(page: Page, body = detail()): Promise<void> {
  await mockDetail(page, body);
  await openRunPage(page, RUN_ID);
}

test.describe('Cancel while running (story 7, 2026-12-14)', () => {
  test('a running Run with cancel admitted shows the Cancel button and no stop body', async ({
    page,
  }) => {
    await open(page);

    // the header's "Cancel run…" replaced the old page's Cancel; the request replaced the stop body
    await expect(cancelRun(page)).toBeVisible();
    await expect(cancelRun(page)).toContainText('Cancel run');
    // No request — the Run is not parked
    await expect(requestForm(page)).toHaveCount(0);
  });

  test('a queued Run with cancel admitted shows the Cancel button and no stop body', async ({
    page,
  }) => {
    await open(page, detail({ run: { status: 'queued' } }));

    await expect(cancelRun(page)).toBeVisible();
    await expect(requestForm(page)).toHaveCount(0);
  });

  test('a running Run without cancel in admitted_signals shows nothing', async ({ page }) => {
    await open(
      page,
      detail({
        admitted_signals: [],
        run: { admitted_signals: [] },
      }),
    );

    await expect(cancelRun(page)).toHaveCount(0);
    await expect(requestForm(page)).toHaveCount(0);
  });

  test('confirming cancel posts the signal and re-fetches', async ({ page }) => {
    await open(page);

    const posted: Record<string, unknown>[] = [];
    await page.route(`**/api/runs/${RUN_ID}/signals`, (route: Route) => {
      posted.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(run({ status: 'cancelled', admitted_signals: [] })),
      });
    });
    await mockDetail(
      page,
      detail({
        alert: null,
        admitted_signals: [],
        run: { status: 'cancelled', admitted_signals: [] },
      }),
    );

    await cancelRun(page).click();
    // the confirmation is now typed: the run id, then the dialog's own "Cancel run"
    const dialog = page.getByRole('dialog', { name: 'Cancel run' });
    await dialog.getByRole('textbox').fill(RUN_ID);
    await dialog.getByRole('button', { name: 'Cancel run', exact: true }).click();

    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0].kind).toBe('cancel');
  });

  test('a parked stop still shows the stop body alongside Cancel', async ({ page }) => {
    await open(
      page,
      detail({
        alert: {
          token: 'BLK',
          reason: 'waiting for operator',
          park_kind: 'blocked',
          row_kind: 'agent',
        },
        admitted_signals: ['retry', 'skip_step', 'skip_story', 'skip_epic', 'cancel'],
        run: {
          status: 'needs_you',
          admitted_signals: ['retry', 'skip_step', 'skip_story', 'skip_epic', 'cancel'],
        },
      }),
    );

    await expect(requestForm(page)).toBeVisible();
    await expect(requestForm(page)).toContainText('waiting for operator');
    await expect(cancelRun(page)).toBeVisible();
  });
});
