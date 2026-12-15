import { expect, test, type Page, type Route } from '@playwright/test';

import { runDetail } from '../fixtures/run-detail';
import { PREVIEW_URL } from './config';

/**
 * The run metrics page in a real browser (orchestrator-ui-rebuild epic 5, SPEC CAP-1 and CAP-2):
 * the first screen of an ended, a running and a failed run, ⋯ › Recalculate, the change by
 * question with its finding links, hints, the origin drawer, missing words and a failed read.
 * Every read is mocked here; the catalogue is this file's own fixture (hard rule 6).
 */

// the stub backend knows this id, so the page's SSR existence read answers 200
const RUN = '0193a000-0000-7000-8000-0000000000c4';
const REPO_A = 'repos/web';
const REPO_B = 'repos/api';

const json =
  (body: unknown, status = 200) =>
  (route: Route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const entry = (id: string, group: string, unit = 'count', level = 'H') => ({
  additive: true,
  component_of: null,
  fingerprint_group: false,
  group,
  id,
  label: `label of ${id}`,
  level,
  limits: null,
  methods: [{ description: `how ${id} is counted`, n: 1, parameters: {} }],
  missing_words: ['not recorded'],
  scopes: ['run', 'repository'],
  source: `source of ${id}`,
  unit,
});

const CATALOGUE = [
  entry('cost.gateway', 'cost', 'USD'),
  entry('cost.harness', 'cost', 'USD'),
  entry('tokens.output', 'tokens'),
  entry('cost.figure_gap', 'cost', 'USD', 'D'),
  entry('time.wall', 'time', 'seconds'),
  entry('process.attempts', 'process'),
  entry('activity.tool_calls', 'activity', 'count', 'D'),
  entry('code.test_files', 'code'),
  entry('code.findings_security', 'code'),
  entry('code.deps_changed', 'code'),
];

const ORIGIN = {
  base_commit: 'b'.repeat(40),
  base_commit_na: null,
  branch: 'feat/x',
  branch_na: null,
  commit: 'c'.repeat(40),
  commit_na: null,
  harness: 'claude',
  harness_na: null,
  origin_model: null,
  origin_model_na: 'spans_models',
  origin_repository: 'acme/app',
  origin_repository_na: null,
  project_id: '0193a000-0000-7000-8000-0000000005c3',
  run_id: RUN,
  template_name: 'story',
  template_version: 3,
};

const value = (
  metric_id: string,
  unit: string,
  value_num: string | null,
  scope_type = 'run',
  scope_key = 'run',
  extra: Record<string, unknown> = {},
) => ({
  attempt_n: null,
  carried_from: null,
  method_id: `${metric_id}@1`,
  metric_id,
  missing: null,
  model: null,
  origin: ORIGIN,
  partial_m: null,
  partial_n: null,
  repository: null,
  role: null,
  scope_key,
  scope_label: null,
  scope_type,
  source: null,
  unit,
  value_num,
  ...extra,
});

const analysis = (analysis_id: string, repository_path: string) => ({
  analysis_id,
  base: 'b'.repeat(40),
  base_branch: 'main',
  commits_outside_run: 0,
  declaration_hash: 'abcdef123456',
  head: 'h'.repeat(40),
  languages: ['TypeScript'],
  lookup_date: '2026-12-06',
  reason: '',
  repository_path,
  rule_pack_hash: 'abcdef1234567890',
  sarif_tools: ['opengrep'],
  status: 'ok',
  tools: [{ tool: 'opengrep', version: '1.9' }],
  vulnerability_db_date: '2026-12-06',
});

interface Stub {
  status?: 'done' | 'running' | 'failed';
  gateway?: string | null;
  harness?: string | null;
  analysisStatus?: number;
}

/** A run of two repositories; signals 0 (test files), 3 (security) and 1 (deps changed). */
async function stub(page: Page, opts: Stub = {}): Promise<void> {
  const status = opts.status ?? 'done';
  const items = [
    value('time.wall', 'seconds', '754'),
    value('tokens.output', 'count', '2000'),
    value('process.attempts', 'count', '4'),
    value('activity.tool_calls', 'count', null, 'run', 'run', { missing: 'not run in v2' }),
  ];
  if (opts.gateway !== null) items.push(value('cost.gateway', 'USD', opts.gateway ?? '1.00'));
  if (opts.harness !== null) items.push(value('cost.harness', 'USD', opts.harness ?? '1.02'));
  for (const [id, n, a, b] of [
    ['code.test_files', '0', '0', '0'],
    ['code.findings_security', '3', '2', '1'],
    ['code.deps_changed', '1', '1', '0'],
  ] as const) {
    items.push(value(id, 'count', n));
    items.push(value(id, 'ratio', '0.5', 'run', 'run', { source: 'per_100' }));
    items.push(value(id, 'count', a, 'repository', REPO_A));
    items.push(value(id, 'count', b, 'repository', REPO_B));
  }
  const versions = [1, 2].map((n) => ({
    n,
    calculated_at: `2026-12-0${n}T16:20:00Z`,
    entry_point: ['at_attempt_end'],
    methods_changed: [],
  }));
  const ended = status !== 'running';
  const metrics = {
    items,
    latest: ended ? 2 : null,
    run_id: RUN,
    values_so_far: !ended,
    version: ended ? 2 : null,
  };
  const detail = runDetail([], { run: { id: RUN, status } });
  await page.route(`**/api/runs/${RUN}/detail**`, json(detail));
  await page.route(`**/api/runs/${RUN}/metrics/versions**`, json({ items: ended ? versions : [] }));
  await page.route(`**/api/runs/${RUN}/metrics`, json(metrics));
  await page.route(`**/api/runs/${RUN}/metrics?**`, json(metrics));
  await page.route(`**/api/runs/${RUN}/analysis**`, (route) =>
    opts.analysisStatus
      ? json(
          { status: opts.analysisStatus, title: 'boom', type: 'about:blank' },
          opts.analysisStatus,
        )(route)
      : json({ items: [analysis('an-a', REPO_A), analysis('an-b', REPO_B)], step_entries: [] })(
          route,
        ),
  );
  await page.route(`**/api/runs/${RUN}/analysis/*/sarif/**`, json({ runs: [{ results: [] }] }));
  await page.route(`**/api/runs/${RUN}/analysis/*/findings**`, json({ items: [] }));
  await page.route('**/api/metrics/catalogue', json({ items: CATALOGUE }));
}

const open = (page: Page) => page.goto(`${PREVIEW_URL}/runs/${RUN}/metrics`);
const boxes = (page: Page) => page.locator('.mp-boxes-section');

test.describe('first screen of an ended run (CAP-1)', () => {
  test('"To review" lists signals above zero first, each with its evidence link', async ({
    page,
  }) => {
    await stub(page);
    await open(page);
    const review = page.getByTestId('mp-review');
    await expect(review.getByRole('heading', { name: 'To review in the change' })).toBeVisible();
    await expect(review).toContainText('findings are possible, leads to review · no single score');
    const rows = review.locator('[data-testid^="mp-review-row-"]');
    await expect(rows).toHaveCount(3);
    const order = await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    expect(order).toEqual([
      'mp-review-row-code.findings_security',
      'mp-review-row-code.deps_changed',
      'mp-review-row-code.test_files',
    ]);
    const evidence = (id: string) =>
      review.getByTestId(`mp-review-row-${id}`).getByRole('link', { name: 'evidence ›' });
    await expect(evidence('code.findings_security')).toHaveAttribute('href', '#findings');
    await expect(evidence('code.deps_changed')).toHaveAttribute(
      'href',
      '#metric-code.deps_changed',
    );
  });

  test('the headline boxes list the catalogue headline entries only', async ({ page }) => {
    await stub(page);
    await open(page);
    const cost = boxes(page).getByRole('region', { name: 'What it cost' });
    const rows = cost.locator('[data-testid^="mp-box-row-"]');
    await expect(rows).toHaveCount(3);
    const ids = await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    expect(ids.sort()).toEqual(
      ['cost.gateway', 'cost.harness', 'tokens.output'].map((id) => `mp-box-row-${id}`).sort(),
    );
    for (const title of ['How long it took', 'How the run went', 'The change']) {
      await expect(boxes(page).getByRole('region', { name: title })).toBeVisible();
    }
    await expect(boxes(page)).not.toContainText('label of activity.tool_calls');
  });

  test('the harness figure reads "differs · why?" when the two differ at cent precision', async ({
    page,
  }) => {
    await stub(page, { gateway: '1.00', harness: '1.02' });
    await open(page);
    const row = page.getByTestId('mp-box-row-cost.harness');
    await row.getByText('differs · why?').click();
    await expect(row).toContainText('how cost.figure_gap is counted');
  });

  test('no "differs" within the same cent', async ({ page }) => {
    await stub(page, { gateway: '1.00', harness: '1.004' });
    await open(page);
    await expect(page.getByTestId('mp-box-row-cost.harness')).toBeVisible();
    await expect(page.getByText('differs · why?')).toHaveCount(0);
  });

  test('a gateway that never reported reads "not recorded" and shows no "differs"', async ({
    page,
  }) => {
    await stub(page, { gateway: null, harness: '1.02' });
    await open(page);
    await expect(page.getByTestId('figure-cost')).toContainText('not recorded');
    await expect(page.getByTestId('figure-cost')).not.toContainText('$0');
    await expect(page.getByText('differs · why?')).toHaveCount(0);
  });

  test('⋯ › Recalculate asks first, then posts the calculation', async ({ page }) => {
    await stub(page);
    let posted = 0;
    await page.route(`**/api/runs/${RUN}/metrics/calculate`, (route) => {
      posted += 1;
      return json({ state: 'running', n: 3, output: '' }, 202)(route);
    });
    await open(page);
    await page.getByRole('button', { name: 'more' }).click();
    await page.getByTestId('wf-signal-recalculate').click();
    await expect(page.getByTestId('wf-confirm-recalculate-line')).toHaveText(
      'runs the calculation again; writes result version 3; earlier versions stay',
    );
    await page.getByTestId('wf-confirm-recalculate-keep').click();
    expect(posted).toBe(0);
    await page.getByTestId('wf-signal-recalculate').click();
    await page.getByTestId('wf-confirm-recalculate-yes').click();
    await expect.poll(() => posted).toBe(1);
  });
});

test.describe('a run not ended (CAP-1)', () => {
  test('during the run the review block and The change say when code signals are measured', async ({
    page,
  }) => {
    await stub(page, { status: 'running' });
    await open(page);
    await expect(page.getByTestId('mp-review')).toHaveText(
      'Code signals are measured when the run ends: a scratch clone of the pushed head against its base. Usage figures below are the values so far.',
    );
    await expect(boxes(page).getByRole('region', { name: 'The change' })).toContainText(
      'Measured when the run ends.',
    );
    await expect(page.getByTestId('mp-head')).toContainText('values so far');
    await page.getByRole('button', { name: 'more' }).click();
    await expect(page.getByTestId('wf-signal-recalculate')).toHaveCount(0);
  });

  test('a failed run adds "or with ⋯ › Recalculate"', async ({ page }) => {
    await stub(page, { status: 'failed' });
    await open(page);
    await expect(page.getByTestId('mp-review')).toContainText('or with ⋯ › Recalculate');
    await expect(boxes(page).getByRole('region', { name: 'The change' })).toContainText(
      'Measured when the run ends, or with ⋯ › Recalculate.',
    );
  });
});

test.describe('one level down (CAP-2)', () => {
  test('two repositories give three columns; a finding count links to its list and SARIF', async ({
    page,
  }) => {
    await stub(page);
    await open(page);
    const health = page.getByTestId('mp-q-health');
    await expect(health).toBeVisible();
    for (const col of [REPO_A, REPO_B]) {
      await expect(health.getByTestId(`mp-q-col-${col}`)).toBeVisible();
    }
    await expect(health.locator('thead th')).toHaveCount(4);
    const row = health.getByTestId('mp-q-row-code.findings_security');
    await expect(row).toContainText('per 100');
    await expect(row.getByRole('link', { name: 'list ›' }).first()).toHaveAttribute(
      'href',
      '#findings-opengrep-repos-web',
    );
    await expect(row.getByRole('link', { name: 'SARIF ↓' }).first()).toHaveAttribute(
      'href',
      `/api/runs/${RUN}/analysis/an-a/sarif/opengrep`,
    );
    expect(await page.evaluate(() => document.body.textContent ?? '')).not.toMatch(/tier\s*\d/i);
  });

  test('a hint opens on click and a value opens its origin drawer', async ({ page }) => {
    await stub(page);
    await open(page);
    const row = page.getByTestId('mp-metric-process.attempts');
    await row.getByRole('button', { name: 'how label of process.attempts is calculated' }).click();
    await expect(
      page.getByRole('dialog', { name: 'how label of process.attempts is calculated' }),
    ).toContainText('how process.attempts is counted');
    await row.locator('.metric-value-cell').click();
    const drawer = page.getByTestId('origin-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText('label of process.attempts');
  });

  test('a metric not run in v2 says so, never 0', async ({ page }) => {
    await stub(page);
    await open(page);
    const row = page.getByTestId('mp-metric-activity.tool_calls');
    await expect(row).toContainText('not run in v2');
    await expect(row.locator('.mp-box-value')).not.toHaveText(/^0$/);
  });

  test('a failed analysis read takes only its own block', async ({ page }) => {
    await stub(page, { analysisStatus: 500 });
    await open(page);
    await expect(
      page.getByText(/^Code signals could not be read\. The orchestrator answered 500 at /),
    ).toBeVisible();
    await expect(page.getByTestId('mp-every')).toBeVisible();
    await expect(page.getByTestId('mp-metric-process.attempts')).toContainText('4');
  });
});
