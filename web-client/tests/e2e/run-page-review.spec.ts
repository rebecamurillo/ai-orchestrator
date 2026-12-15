import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { runDetail, RUN_ID, withSteps } from '../fixtures/run-detail';
import { twoEpicGraph, twoEpicSteps } from '../fixtures/run-graph';
import { agentDrawer, shellDrawer, type StepDrawerOut } from '../fixtures/step-drawer';
import type { components } from '../../src/api/schema';
import { mockStepView, openStepView, stepTab, stepViewUrl } from './step-view-group';

type LogPageOut = components['schemas']['LogPageOut'];
type StepDetailOut = components['schemas']['StepDetailOut'];
type AttemptDetailOut = components['schemas']['AttemptDetailOut'];

/**
 * Epic 2 (Run page review) across its stories, in a browser: the drawer's sections and its
 * close path (CAP-2), the log in words for every state (CAP-4), *download raw* on the step page,
 * and `no file yet` in the files tree (CAP-1). Every read is a `page.route` mock.
 *
 * Story 7 (2026-12-14): the drawer opened from the old page's Steps table is the step view in
 * the run page's left pane (`/runs/{id}/steps/{path}`): its head, Files read / written,
 * Result, Attempts and Log tabs carry what the drawer's sections showed; its run order is the
 * Attempts section, and closing returns focus to the opening row (Operator answer, park 7).
 */
const ATTEMPT_ID = 'att-2';

function logPage(overrides: Partial<LogPageOut> = {}): LogPageOut {
  return {
    eof: true,
    lines: [],
    next_cursor: 0,
    reason: null,
    removed_at: null,
    state: 'text',
    ...overrides,
  };
}

async function mockRun(
  page: Page,
  drawer: (seq: number, n: number) => StepDrawerOut,
  log: LogPageOut = logPage({ lines: ['> git fetch origin', 'fetched'] }),
): Promise<string[]> {
  const requested: string[] = [];
  await page.route(`**/api/runs/${RUN_ID}/detail**`, (route: Route) =>
    route.fulfill({ json: runDetail(withSteps(twoEpicSteps())) }),
  );
  await page.route(`**/api/runs/${RUN_ID}/graph`, (route: Route) =>
    route.fulfill({ json: twoEpicGraph() }),
  );
  await page.route(`**/api/runs/${RUN_ID}/steps/*/attempts/*/drawer`, (route: Route) => {
    const match = new URL(route.request().url()).pathname.match(/steps\/(\d+)\/attempts\/(\d+)/);
    const [seq, n] = [Number(match![1]), Number(match![2])];
    requested.push(`${seq}/${n}`);
    return route.fulfill({ json: drawer(seq, n) });
  });
  await page.route(`**/api/runs/${RUN_ID}/attempts/*/log**`, (route: Route) =>
    route.fulfill({ json: log }),
  );
  return requested;
}

const BUILD = 'epics[0].stories[0].build';

function attemptOut(n: number, overrides: Partial<AttemptDetailOut> = {}): AttemptDetailOut {
  return {
    id: `att-${n}`,
    n,
    status: 'done',
    token: 'DON',
    command: null,
    cost_provisional: false,
    cost_usd: null,
    dispatch_prompt: null,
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
    ...overrides,
  };
}

/** The step read behind the drawer's header: the same step and attempts, newest first. */
function stepOut(drawer: StepDrawerOut, attempts: AttemptDetailOut[]): StepDetailOut {
  const h = drawer.header;
  return {
    seq: h.seq,
    path: h.path,
    label: h.label,
    kind: h.kind,
    gate: h.gate,
    status: h.status,
    token: h.token,
    reason: drawer.log.state === 'not_run' ? drawer.log.reason : null,
    with_resolved: {},
    attempts,
  };
}

/** The agent step of `agentDrawer()`: attempt 2 running at $1.25 after attempt 1 failed. */
const agentAttempts = (): AttemptDetailOut[] => [
  attemptOut(2, { status: 'running', token: 'RUN', cost_usd: '1.25' }),
  attemptOut(1, { status: 'error', token: 'ERR' }),
];

/** The shell step of `shellDrawer()`: one attempt, 2m 5s, exit 0. */
const shellAttempts = (overrides: Partial<AttemptDetailOut> = {}): AttemptDetailOut[] => [
  attemptOut(1, {
    id: ATTEMPT_ID,
    command: 'make verify',
    harness: null,
    model: null,
    started_at: '2026-11-23T10:00:00Z',
    ended_at: '2026-11-23T10:02:05Z',
    seconds: 125,
    exit_code: 0,
    ...overrides,
  }),
];

/** Opens the step view of the drawer's step on `/runs/{id}` (story 7, 2026-12-14). */
async function openStep(
  page: Page,
  drawer: StepDrawerOut,
  attempts: AttemptDetailOut[],
  log: LogPageOut = logPage({ lines: ['> git fetch origin', 'fetched'] }),
) {
  const requested = await mockStepView(page, RUN_ID, twoEpicGraph(), {
    detail: runDetail(withSteps(twoEpicSteps())),
    step: (path) => (path === drawer.header.path ? stepOut(drawer, attempts) : null),
    drawer: () => drawer,
    log,
  });
  const view = await openStepView(page, RUN_ID, drawer.header.path);
  return { view, requested };
}

/** Opens the first Steps row's step in the step view; returns the row's opener. */
async function openFromStepsRow(page: Page): Promise<Locator> {
  await page.getByRole('tab', { name: 'Steps', exact: true }).click();
  const opener = page.locator('button.rp-steps-open').first();
  await opener.click();
  await expect(page.getByTestId('rp-step-view')).toBeVisible();
  return opener;
}

test.describe('step drawer sections (CAP-2)', () => {
  test('shows header, files read and files written of an agent step, and links the full page (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const drawer = agentDrawer();
    const { view, requested } = await openStep(page, drawer, agentAttempts());

    // the drawer's header: the step's name, its attempt count, and the selected attempt's cost
    await expect(view.locator('.rp-left-name')).toHaveText('build');
    await expect(view.getByText('sonnet · attempt 2 of 2')).toBeVisible();
    // the Attempts section lists them in run order (Operator answer, park 7)
    const attempts = (await stepTab(view, 'Attempts')).locator(
      'tbody tr[data-testid^="rp-attempt-"]',
    );
    await expect(attempts).toHaveCount(2);
    await expect(view.getByTestId('rp-attempt-2').getByRole('button')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(view.getByTestId('rp-attempt-2')).toContainText('$1.25');

    const files = await stepTab(view, 'Files read / written');
    await expect(files.getByRole('heading', { name: 'Files read' })).toBeVisible();
    await expect(files.getByText('src/b.ts', { exact: true })).toBeVisible();
    await expect(files.getByRole('heading', { name: 'Files written' })).toBeVisible();
    await expect(files.getByText('src/a.ts +3 −1')).toBeVisible();
    expect(requested).toContain(`${drawer.header.seq}/2`);

    // the full page is the step view's own address, shown with its copy link
    await expect(page).toHaveURL(
      new RegExp(`${stepViewUrl(RUN_ID, BUILD).replace(/[.%[\]]/g, '\\$&')}$`),
    );
    await expect(view.locator('.rp-left-addr code')).toHaveText(stepViewUrl(RUN_ID, BUILD));
    await expect(view.getByRole('button', { name: 'copy link' })).toBeVisible();

    // the drawer's focus rule, restored (Operator answer, park 7): the view opened from a row
    // gives focus back to that row when it closes
    await view.getByRole('button', { name: '‹ Diagram' }).click();
    const opener = await openFromStepsRow(page);
    await page.getByTestId('rp-step-view').getByRole('button', { name: '‹ Diagram' }).click();
    await expect(page.getByTestId('rp-step-view')).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test('says files read are not recorded and refs updated for a deterministic step (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const { view } = await openStep(
      page,
      shellDrawer({
        files_written: {
          state: 'refs',
          commit: null,
          files: [],
          refs: ['main aaa1111 → bbb2222'],
        },
      }),
      shellAttempts(),
    );

    const files = await stepTab(view, 'Files read / written');
    await expect(
      files.getByText(
        'deterministic step · files read are not recorded; the command is in the log',
      ),
    ).toBeVisible();
    await expect(files.getByText('no file · refs updated: main aaa1111 → bbb2222')).toBeVisible();
    // the header's `2m · exit 0`: the attempt's 125 s and exit in Attempts; a shell step has no
    // Result tab (Operator answer, park 7), its command and exit lead its Log
    const row = (await stepTab(view, 'Attempts')).getByTestId('rp-attempt-1');
    await expect(row).toContainText('125s');
    await expect(row.locator('td').nth(4)).toHaveText('0');
    await expect(view.getByRole('tab', { name: 'Result', exact: true })).toHaveCount(0);
    await expect((await stepTab(view, 'Log')).locator('.rp-step-line').first()).toHaveText(
      'make verify exit 0',
    );
  });

  test('shows the commit line before the files of a commit step (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const { view } = await openStep(
      page,
      shellDrawer({
        files_written: {
          state: 'commit',
          commit: { sha: 'abcdef1234567', message: 'story 1: ship it (orchestrator)' },
          refs: [],
          files: [{ path: 'src/a.ts', added: null, removed: null }],
        },
      }),
      shellAttempts(),
    );

    const files = await stepTab(view, 'Files read / written');
    await expect(files.locator('.rp-step-line')).toHaveText([
      'deterministic step · files read are not recorded; the command is in the log',
      'commit abcdef1 · story 1: ship it (orchestrator)',
      'src/a.ts binary',
    ]);
  });

  // Revised: story 7, 2026-12-14 (Operator answer, park 7): the drawer's run order is the step
  // view's Attempts section; selecting an attempt loads it, and the drawer read follows (seq, n)
  test('a run-order row reloads the drawer on its seq with n = 0 (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const drawer = agentDrawer();
    const { view, requested } = await openStep(page, drawer, agentAttempts());

    const panel = await stepTab(view, 'Attempts');
    await expect(panel.locator('tbody tr[data-testid^="rp-attempt-"]')).toHaveText([
      /attempt 1/,
      /attempt 2/,
    ]);
    await expect(panel.getByTestId('rp-attempt-2').getByRole('button')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await panel.getByTestId('rp-attempt-1').getByRole('button').click();

    await expect(view.getByText('sonnet · attempt 1 of 2')).toBeVisible();
    await expect.poll(() => requested).toContain(`${drawer.header.seq}/1`);
  });

  // Revised: story 7, 2026-12-14 (Operator answer, park 7): the step view opened from a Steps
  // row gives focus back to that row when it closes
  test('close returns focus to the row that opened the drawer (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const drawer = agentDrawer();
    await mockStepView(page, RUN_ID, twoEpicGraph(), {
      detail: runDetail(withSteps(twoEpicSteps())),
      step: () => stepOut(drawer, agentAttempts()),
      drawer: () => drawer,
      log: logPage({ lines: ['fetched'] }),
    });
    await page.goto(`/runs/${RUN_ID}`);
    const opener = await openFromStepsRow(page);

    await page.getByTestId('rp-step-view').getByRole('button', { name: '‹ Diagram' }).click();

    await expect(page.getByTestId('rp-step-view')).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
});

test.describe('logs in words (CAP-4)', () => {
  const finished = (): StepDrawerOut =>
    shellDrawer({
      header: {
        exit_code: 1,
        started_at: '2026-11-23T10:00:00Z',
        ended_at: '2026-11-23T10:00:42Z',
      },
      log: { attempt_id: ATTEMPT_ID, reason: null, removed_at: null, state: 'text' },
    });

  // the attempt the drawer's `finished()` header describes: exit 1 after 42 s
  const finishedAttempts = (): AttemptDetailOut[] =>
    shellAttempts({ exit_code: 1, ended_at: '2026-11-23T10:00:42Z', seconds: 42 });

  /** The step view's Log tab: the drawer's `LOG · ATTEMPT n` section. */
  async function openLog(page: Page, log: LogPageOut) {
    const { view } = await openStep(page, finished(), finishedAttempts(), log);
    await expect(view.getByRole('tab', { name: 'Log', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    return { view, log: view.getByRole('tabpanel') };
  }

  // the proxy's own address (`/api/…`, AD-1) where the drawer named the backend's `/api/v1/…`
  const download = `/api/runs/${RUN_ID}/attempts/${ATTEMPT_ID}/log?download=true`;

  test('text: the lines and download raw (story 7, 2026-12-14)', async ({ page }) => {
    const { view, log } = await openLog(
      page,
      logPage({ lines: ['> git fetch origin', 'fetched'] }),
    );

    await expect(view.getByText('attempt 1 of 1')).toBeVisible();
    await expect(log.getByRole('log').getByText('> git fetch origin')).toBeVisible();
    await expect(log.getByRole('link', { name: 'download raw' })).toHaveAttribute('href', download);
  });

  test('no output with no reason: the words line and download raw (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const { log } = await openLog(page, logPage({ state: 'no_output' }));

    await expect(log.getByText('no output · the command ran and printed nothing')).toBeVisible();
    await expect(log.getByRole('link', { name: 'download raw' })).toHaveAttribute('href', download);
  });

  test('no output with a reason: the reason and no download raw (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const { log } = await openLog(
      page,
      logPage({ state: 'no_output', reason: 'no log was recorded for this attempt' }),
    );

    await expect(log.getByText('no output · no log was recorded for this attempt')).toBeVisible();
    await expect(log.getByRole('link', { name: 'download raw' })).toHaveCount(0);
  });

  test('removed by the sweep: the date, exit and duration that were recorded (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const { log } = await openLog(
      page,
      logPage({
        state: 'removed',
        removed_at: '2026-11-29T03:00:00Z',
        lines: ['log no longer on disk'],
      }),
    );

    await expect(
      log.getByText(
        'log removed by the retention sweep on 2026-11-29 · exit 1 · 42s were recorded',
      ),
    ).toBeVisible();
    await expect(log.getByRole('link', { name: 'download raw' })).toHaveCount(0);
  });

  test('a skipped row: not run and its reason, with no log viewer (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const { view } = await openStep(
      page,
      shellDrawer({
        attempts: [],
        header: {
          n: null,
          exit_code: null,
          started_at: null,
          ended_at: null,
          status: 'skipped',
          token: 'SKP',
        },
        log: {
          attempt_id: null,
          reason: 'skipped · no command',
          removed_at: null,
          state: 'not_run',
        },
      }),
      [],
    );

    // the step read carries the reason the drawer's log section gave
    const log = await stepTab(view, 'Log');
    await expect(log.getByText('not run · skipped · no command')).toBeVisible();
    await expect(view.getByRole('log')).toHaveCount(0);
  });

  test('the step page offers download raw when the log exists (story 7, 2026-12-14)', async ({
    page,
  }) => {
    const attemptId = 'aaaaaaaa-0000-7000-a000-000000000001';
    await mockRun(page, () => agentDrawer());
    await page.route(`**/api/runs/${RUN_ID}/steps/**`, (route: Route) =>
      route.fulfill({
        json: {
          seq: 1,
          path: 'stories[0].build',
          label: 'build',
          kind: 'agent',
          gate: 'liveness',
          status: 'done',
          token: 'DON',
          reason: null,
          with_resolved: {},
          attempts: [
            {
              id: attemptId,
              n: 1,
              status: 'done',
              token: 'DON',
              started_at: '2026-11-23T10:00:00Z',
              ended_at: '2026-11-23T10:00:45Z',
              seconds: 45,
              harness: 'local',
              model: 'claude-sonnet-4-6',
              session_id: null,
              exit_code: 0,
              cost_usd: '0.42',
              cost_provisional: false,
              tokens_in: 100,
              tokens_out: 50,
              dispatch_prompt: 'Build.',
              retry_prompt: null,
              result: 'Done.',
              command: null,
              resume_command: null,
            },
          ],
        },
      }),
    );
    await page.route(`**/api/runs/${RUN_ID}/attempts/*/log**`, (route: Route) =>
      route.fulfill({ json: logPage({ lines: ['built'] }) }),
    );
    // the step page is the step view at `/runs/{id}/steps/{path}`; its link is the proxy's
    await page.goto(stepViewUrl(RUN_ID, 'stories[0].build'));
    const view = page.getByTestId('rp-step-view');
    await expect(view).toBeVisible();

    await expect(view.getByText('built', { exact: true })).toBeVisible();
    await expect(view.getByRole('link', { name: 'download raw' })).toHaveAttribute(
      'href',
      `/api/runs/${RUN_ID}/attempts/${attemptId}/log?download=true`,
    );
  });
});

// Revised: orchestrator-ui-rebuild 4-4, 2026-12-15 — the old tab's `no file yet` row is gone
// with it; F1 lists the started story's file under its epic and nothing for a story with none.
test.describe('files by epic and story (CAP-1)', () => {
  test('F1 lists the started story’s file and no entry for the not-started story (orchestrator-ui-rebuild 4-4, 2026-12-15)', async ({
    page,
  }) => {
    const folder = 'specs/epic-1-models';
    await mockRun(page, () => agentDrawer());
    await page.route(`**/api/runs/${RUN_ID}/detail**`, (route: Route) =>
      route.fulfill({
        json: runDetail(withSteps(twoEpicSteps()), {
          initiative: {
            id: '0193a000-0000-7000-8000-0000000000f1',
            slug: 'models',
            position: 1,
            step: null,
            workflow_count: 1,
          },
        }),
      }),
    );
    await page.route(`**/api/runs/${RUN_ID}/files-by-epic`, (route: Route) =>
      route.fulfill({
        json: {
          epics: [
            {
              index: 0,
              title: 'models',
              folder,
              files: [`${folder}/SPEC.md`],
              stories: [
                {
                  id: '1',
                  title: 'model list',
                  started: true,
                  story_file: `${folder}/stories/1-model-list.md`,
                  changed: [],
                },
                { id: '2', title: 'model form', started: false, story_file: null, changed: [] },
              ],
            },
          ],
        },
      }),
    );
    await page.route(`**/api/runs/${RUN_ID}/files`, (route: Route) =>
      route.fulfill({
        json: {
          root: 'specs',
          entries: [`${folder}/SPEC.md`, `${folder}/stories/1-model-list.md`].map((path) => ({
            path,
            kind: 'file',
            size: 1,
            mtime: 0,
            changed: false,
          })),
        },
      }),
    );
    await page.goto(`/runs/${RUN_ID}`);
    await page.getByRole('tab', { name: 'Files', exact: true }).click();

    const epic = page
      .getByRole('tree', { name: 'Files' })
      .getByRole('group', { name: 'Epic 1 · models' });
    await expect(epic.getByRole('link')).toHaveText(['SPEC', '1 model list']);
    await expect(epic.getByText('model form')).toHaveCount(0);
    await expect(epic.getByRole('button', { name: /2 files$/ })).toBeVisible();
  });
});
