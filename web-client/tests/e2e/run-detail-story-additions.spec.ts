import { fileURLToPath, URL as NodeUrl } from 'node:url';

import { expect, test, type Page, type Route } from '@playwright/test';

import { choice, openRunPage, requestForm } from './run-detail-page';

/**
 * Run detail — story 5.10's own additions (SPEC CAP-10, FR-16, FR-23, FR-28): the `blocked`
 * Question block with agent attribution, the `misconfigured` body with no Answer box, the
 * Stories strip states, and the cost figures with `provisional` and the trace link.
 *
 * New file, the way `run-detail.spec.ts`'s own module doc explains: `GET /runs/{id}/detail`
 * is mocked with `page.route()` — there is no engine here to walk a real plan or block a
 * real Story, and every AC below is about rendering a given response, not producing one.
 * `web-client/tests/e2e/run-detail.spec.ts` is frozen and predates every `park_kind` this
 * story adds, so this lives beside it rather than inside it.
 *
 * Also this epic's own screenshot deliverable: `_bmad-output/implementation-artifacts/
 * epic-5-screens/` gets one PNG per state below, captured while this spec runs under
 * `make e2e-ui`.
 */

const RUN_ID = '01a06887-79ab-759b-97a0-71c32ad939bb';
// Resolved off this file's own URL, not `process.cwd()` — `page.screenshot({ path })` resolves
// a relative path against the runner's cwd, which is `web-client/` under `make e2e-ui` but not
// guaranteed to stay that way, and the repo-root screens directory is the actual deliverable.
const SCREENS = fileURLToPath(
  new NodeUrl('../../../_bmad-output/implementation-artifacts/epic-5-screens', import.meta.url),
);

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
    template: 'initiative',
    terminal_session: false,
    version: 1,
    worktree_path: null,
    worktrees: [],
    accepted_paths: [],
    ...overrides,
  };
}

const STORIES = [
  { epic_index: 1, story_id: '1-1', state: 'done', cost_usd: '4.10' },
  { epic_index: 1, story_id: '1-2', state: 'current', cost_usd: '3.20' },
  { epic_index: 1, story_id: '1-3', state: 'future', cost_usd: '0.00' },
  { epic_index: 1, story_id: '1-4', state: 'skipped', cost_usd: '0.00' },
];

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
    stories: STORIES,
    cost: {
      spent_usd: '12.30',
      budget_usd: '40.00',
      tokens_in: 15000,
      tokens_out: 4200,
      wall_clock_seconds: 930,
      active_seconds: 0,
      provisional: true,
      trace_url: 'https://langfuse.example/trace/1',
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

test.describe('/runs/[id] — 5.10 additions (story 7, 2026-12-14)', () => {
  // Revised: story 7, 2026-12-14 (Operator answer, park 7): the question and the admitted
  // choices are the request in Now, the strip states are the Steps tab's rows, and the trace
  // link is in the step view. The per-step provisional cost is a declared removal from the run
  // page (the metrics page's Breakdowns carry per-step cost), so it is no longer asserted.
  test('a blocked story shows the whole question, attribution, admitted skips, the strip states, and provisional cost with a trace link', async ({
    page,
  }) => {
    await mockDetail(
      page,
      detail({
        alert: {
          token: 'BLK',
          reason:
            '## Auto Run Result\n\nWhich database migration tool should this story use?\n\n' +
            '- alembic\n- raw SQL\n\nEither is fine; alembic matches the rest of the codebase.',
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
            path: 'stories[0].build',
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
              log_tail: ['reading stories/1-2-*.md', 'status: blocked'],
              cost_provisional: true,
            },
            cost_usd: '3.20',
          },
        ],
        gate_record: [
          {
            id: 'g1',
            at: '2026-09-07T09:12:00Z',
            path: 'stories[0].build',
            event: 'blocked',
            actor: 'machine',
            text: '## Auto Run Result',
            attempt_n: 1,
          },
        ],
      }),
    );
    await page.route(`**/api/runs/${RUN_ID}/steps/**`, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          seq: 1,
          path: 'stories[0].build',
          label: 'build',
          kind: 'agent',
          gate: 'liveness',
          status: 'blocked',
          token: 'BLK',
          reason: null,
          with_resolved: {},
          attempts: [],
        }),
      }),
    );
    await openRunPage(page, RUN_ID);

    // the whole question, shown with its agent attribution eyebrow, in the request
    await expect(requestForm(page).getByTestId('wf-question')).toContainText(
      'Which database migration tool should this story use?',
    );
    await expect(requestForm(page).getByTestId('wf-question-eyebrow')).toContainText(
      'Agent · claude · claude-opus-4 · 2026-09-07T09:12:00Z',
    );

    // exactly the admitted signals a blocked stop renders: one choice each, and one note field
    await expect(choice(page, 'skip_story')).toBeVisible();
    await expect(choice(page, 'skip_epic')).toBeVisible();
    await expect(choice(page, 'cancel')).toBeVisible();
    await expect(choice(page, 'answer')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel run…' })).toBeVisible();
    await expect(page.locator('textarea')).toHaveCount(1);

    // The screenshot is taken before the tab is changed: what it is a screenshot *of* is the
    // blocked question, which Now shows on a run waiting on you.
    await page.screenshot({
      path: `${SCREENS}/01-run-detail-blocked-question.png`,
      fullPage: true,
    });

    // the Stories strip states are the Steps tab's story rows
    await page.getByRole('tab', { name: 'Steps' }).click();
    const steps = page.getByTestId('wf-steps');
    const stateOf = (id: string) => steps.locator(`tr[data-row="cell--${id}"] .state`);
    await expect(stateOf('1-1')).toHaveAttribute('data-state', 'done');
    await expect(stateOf('1-2')).toHaveAttribute('data-state', 'waiting');
    await expect(stateOf('1-3')).toHaveAttribute('data-state', 'to-come');
    await expect(stateOf('1-4')).toHaveAttribute('data-state', 'skipped');

    // the trace link is in the step view of the blocked step
    await steps.getByRole('button', { name: 'stories[0]' }).click();
    const view = page.getByTestId('rp-step-view');
    await expect(view).toBeVisible();
    await expect(view.getByTestId('wf-trace')).toHaveAttribute(
      'href',
      'https://langfuse.example/trace/1',
    );
    await expect(view.getByTestId('wf-trace')).toContainText('open in Langfuse');
  });

  test('a misconfigured park shows the condition, the file list, the log tail, and no Answer box (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await mockDetail(
      page,
      detail({
        alert: {
          token: 'BLK',
          reason: 'ambiguous story file: 1-2-a.md, 1-2-b.md',
          park_kind: 'misconfigured',
        },
        steps: [
          {
            seq: 1,
            path: 'stories[1].build',
            label: 'build',
            kind: 'agent',
            gate: 'liveness',
            status: 'error',
            token: 'ERR',
            reason: 'ambiguous story file: 1-2-a.md, 1-2-b.md',
            attempts: 1,
            latest: {
              n: 1,
              started_at: '2026-09-07T09:10:00Z',
              ended_at: '2026-09-07T09:11:00Z',
              seconds: 60,
              harness: 'claude',
              model: 'claude-opus-4',
              exit_code: 0,
              cost_usd: '0.40',
              log_tail: ['reading stories/1-2-*.md', 'two matches, refusing to guess'],
            },
          },
        ],
        gate_record: [
          {
            id: 'g1',
            at: '2026-09-07T09:11:00Z',
            path: 'stories[1].build',
            event: 'misconfigured',
            actor: 'machine',
            text: 'ambiguous story file: 1-2-a.md, 1-2-b.md',
            attempt_n: 1,
          },
        ],
        admitted_signals: ['retry', 'skip_story', 'skip_epic', 'cancel'],
      }),
    );
    await openRunPage(page, RUN_ID);

    // the stop body moved into the request: the condition under "Why the run stopped", the
    // file list as its reference line, the log tail under Now's "Last lines of"
    const why = page.getByRole('region', { name: 'Why the run stopped' });
    await expect(why).toContainText('ambiguous story file: 1-2-a.md, 1-2-b.md');
    await expect(why.locator('.rp-request-ref')).toContainText('1-2-a.md');
    await expect(why.locator('.rp-request-ref')).toContainText('1-2-b.md');
    await page.getByText('Last lines of stories[1].build').click();
    await expect(page.locator('#now .rp-now-tail')).toContainText('two matches, refusing to guess');
    await expect(choice(page, 'retry')).toBeVisible();
    // no Answer box: no Answer card, no delivery choice, and the one textarea is the note sent
    // with Retry (the old retry instruction)
    await expect(choice(page, 'answer')).toHaveCount(0);
    await expect(page.getByRole('radiogroup', { name: 'Delivery' })).toHaveCount(0);
    await expect(
      requestForm(page).getByRole('textbox', {
        name: 'Note (optional — sent with Answer and Retry)',
      }),
    ).toHaveCount(1);
    await expect(page.locator('textarea')).toHaveCount(1);
    // orchestrator-ui-rebuild epic 2 story 4 declared the question block for a misconfigured
    // stop's "Why the run stopped" (was: absent); it carries the condition
    await expect(why.getByTestId('wf-question')).toContainText(
      'ambiguous story file: 1-2-a.md, 1-2-b.md',
    );

    await page.screenshot({
      path: `${SCREENS}/02-run-detail-misconfigured.png`,
      fullPage: true,
    });
  });
});
