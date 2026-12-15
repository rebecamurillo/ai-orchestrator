import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Epic 5 of orchestrator-run-metrics, story 5, end to end in the built web-client: STATIC
 * SIGNALS ON THE CHANGE on the Run page's METRICS tab (the Run row and one row per repository
 * with its detail line, `raw only`, the tier heads, the footer, the findings drawer with its
 * SARIF link, the not-run line), and the comparison's static rows (`≠ tool versions differ`,
 * the tool version under the cell, the bar charts with the rate as value label).
 *
 * The stub backend holds no Run and no `/metrics/*` route, so every read is answered with
 * `page.route()` from fixtures this spec owns (the `run-detail-metrics.spec.ts` precedent).
 *
 * orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1): the run-page tests assert the same
 * signals on `/runs/{id}/metrics` — question boxes in place of the tier heads (BR-10, story
 * 5-2), How these were measured in place of the footer, the findings list on the page.
 */

const RUN_ID = '01a06887-79ab-759b-97a0-71c32ad939ab';
const RUN_A = 'a1a1a1a1-0000-7000-8000-00000000000a';
const RUN_B = 'b2b2b2b2-0000-7000-8000-00000000000b';
const RUN_C = 'c3c3c3c3-0000-7000-8000-00000000000c';
const PROJECT_ID = '0199aaaa-0000-7000-8000-000000000001';
const HUB_ANALYSIS = '01a06887-0000-7000-8000-0000000000a1';
const APP_ANALYSIS = '01a06887-0000-7000-8000-0000000000a2';
const APP = 'repos/app';
const LOOKUP_DATE = '2026-11-12';

// ---------------------------------------------------------------- catalogue

const CATALOGUE_ROWS: [id: string, label: string, group: string, unit: string][] = [
  ['cost.gateway', 'gateway cost', 'cost', 'USD'],
  ['cost.harness', 'harness cost', 'cost', 'USD'],
  ['code.lines_added', 'lines added', 'code', 'count'],
  ['code.type_escapes_added', 'type escapes added', 'code', 'count'],
  ['code.suppressions_added', 'suppressions added', 'code', 'count'],
  ['code.possible_secrets', 'possible secrets', 'code', 'count'],
  ['code.duplication_added', 'duplicated lines added', 'code', 'count'],
  ['code.functions_over_cyclomatic', 'functions over cyclomatic threshold', 'code', 'count'],
];

const CATALOGUE = {
  items: CATALOGUE_ROWS.map(([id, label, group, unit]) => ({
    additive: true,
    component_of: null,
    fingerprint_group: false,
    group,
    id,
    label,
    level: 'H',
    limits: null,
    methods: [{ description: `method text of ${id}`, n: 1, parameters: {} }],
    missing_words: ['not recorded', 'not run', 'raw only', 'small change'],
    scopes: ['run', 'repository'],
    source: `source text of ${id}`,
    unit,
  })),
};

// ---------------------------------------------------------------- the Run page

function value(
  metric_id: string,
  scope_key: string,
  value_num: string | null,
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  const run = scope_key === 'run';
  return {
    attempt_n: null,
    carried_from: null,
    method_id: `${metric_id}@1`,
    metric_id,
    missing: null,
    model: null,
    origin: null,
    partial_m: null,
    partial_n: null,
    repository: run ? null : scope_key,
    role: null,
    scope_key,
    scope_label: null,
    scope_type: run ? 'run' : 'repository',
    source: null,
    unit: metric_id.startsWith('cost.') ? 'USD' : 'count',
    value_num,
    ...over,
  };
}

/** One scope's code values: 40 added production lines, so every rate reads `raw only`. */
function codeValues(key: string, secrets: string): Record<string, unknown>[] {
  return [
    value('code.lines_added', key, '40', { source: 'production' }),
    value('code.type_escapes_added', key, '3', { source: 'production' }),
    value('code.type_escapes_added', key, null, {
      source: 'production:per_100',
      missing: 'raw only',
    }),
    value('code.possible_secrets', key, secrets),
    value('code.duplication_added', key, '12'),
    value('code.duplication_added', key, null, { source: 'small_change', missing: 'small change' }),
    value('code.functions_over_cyclomatic', key, '0'),
  ];
}

const COST = [value('cost.gateway', 'run', '1.20'), value('cost.harness', 'run', '1.30')];
const V2_ITEMS = [
  ...COST,
  ...codeValues('run', '1'),
  ...codeValues('.', '1'),
  ...codeValues(APP, '0'),
];

const TOOLS = [
  { tool: 'gitleaks', version: '8.21.2' },
  { tool: 'osv-scanner', version: '2.0.2' },
  { tool: 'jscpd', version: '4.0.5' },
  { tool: 'lizard', version: '1.17.13' },
];

function analysis(
  id: string,
  path: string,
  outside: number,
  sarif: string[],
): Record<string, unknown> {
  return {
    analysis_id: id,
    repository_path: path,
    status: 'ok',
    reason: '',
    base: 'a'.repeat(40),
    head: path === '.' ? 'b'.repeat(40) : 'c'.repeat(40),
    base_branch: 'main',
    languages: ['TypeScript'],
    commits_outside_run: outside,
    tools: TOOLS,
    vulnerability_db_date: LOOKUP_DATE,
    lookup_date: LOOKUP_DATE,
    declaration_hash: null,
    sarif_tools: sarif,
  };
}

const ANALYSES = [
  analysis(HUB_ANALYSIS, '.', 0, ['gitleaks', 'jscpd']),
  analysis(APP_ANALYSIS, APP, 2, ['jscpd']),
];

const SARIF = {
  version: '2.1.0',
  runs: [
    {
      tool: { driver: { name: 'gitleaks' } },
      results: [
        {
          ruleId: 'generic-api-key',
          message: { text: 'possible generic API key' },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: 'src/config.ts' },
                region: { startLine: 3 },
              },
            },
          ],
        },
      ],
    },
  ],
};

function detail(): Record<string, unknown> {
  return {
    header: {
      meta: {
        project: 'familio',
        repository: 'my-family-app',
        base_branch: 'main',
        folder: 'initiatives/snake',
        template: 'staged-initiative-hub',
        version: 4,
        harness: 'claude',
        started_at: '2026-11-12T10:23:00Z',
        worktree_path: null,
      },
    },
    alert: null,
    steps: [
      {
        seq: 1,
        path: 'metrics',
        label: 'metrics',
        kind: 'metrics.analyse',
        gate: 'unvalidated',
        status: 'done',
        token: 'DON',
        reason: '2 repositories analysed',
        attempts: 1,
        latest: null,
      },
    ],
    stories: [],
    cost: {
      spent_usd: '1.30',
      budget_usd: '100.00',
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
    run: {
      id: RUN_ID,
      status: 'done',
      admitted_signals: [],
      branch: 'feat/snake',
      label: 'snake bench staged',
      label_set_by_operator: true,
      budget_usd: '100.00',
      compare_urls: [],
      created_at: '2026-11-12T10:23:00Z',
      inputs: {},
      manual_estimate_h: null,
      plan_ref: null,
      project: PROJECT_ID,
      repository: '22222222-2222-2222-2222-222222222222',
      spend_usd: '1.30',
      template: 'staged-initiative-hub',
      terminal_session: false,
      version: 4,
      worktree_path: null,
      worktrees: [],
      accepted_paths: [],
    },
  };
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

interface RunBackend {
  analysisUrls: string[];
  sarifUrls: string[];
}

/** v1 holds no analysis and no code value; v2 holds two repository analyses. */
async function mockRun(page: Page): Promise<RunBackend> {
  const backend: RunBackend = { analysisUrls: [], sarifUrls: [] };
  await page.route('**/api/metrics/catalogue*', (route) => json(route, CATALOGUE));
  await page.route(`**/api/runs/${RUN_ID}**`, (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const rest = pathname.slice(`/api/runs/${RUN_ID}`.length);
    const v = Number(searchParams.get('v') ?? 2);
    if (rest === '/detail') return json(route, detail());
    if (rest === '/metrics/versions') {
      return json(route, {
        items: [1, 2].map((n) => ({
          n,
          calculated_at: `2026-11-1${n}T09:00:00Z`,
          entry_point: n === 1 ? ['run_end'] : ['manual'],
          methods_changed: [],
        })),
        next_cursor: null,
      });
    }
    if (rest === '/metrics') {
      return json(route, {
        items: v === 1 ? COST : V2_ITEMS,
        latest: 2,
        run_id: RUN_ID,
        values_so_far: false,
        version: v,
      });
    }
    if (rest === '/analysis') {
      backend.analysisUrls.push(request.url());
      return json(route, { run_id: RUN_ID, version: v, items: v === 1 ? [] : ANALYSES });
    }
    if (rest.startsWith('/analysis/')) {
      backend.sarifUrls.push(request.url());
      return route.fulfill({
        status: 200,
        contentType: 'application/sarif+json',
        body: JSON.stringify(SARIF),
      });
    }
    return route.fallback();
  });
  return backend;
}

// orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
const RUN_URL = `/runs/${RUN_ID}/metrics`;
const cells = (page: Page, metricId: string) =>
  page.getByTestId(`mp-q-row-${metricId}`).locator('td');

// ---------------------------------------------------------------- the comparison

function header(id: string, label: string): Record<string, unknown> {
  return {
    run_id: id,
    short_id: id.slice(0, 8),
    label,
    label_set_by_operator: true,
    template_name: 'staged-initiative-hub',
    template_version: '4',
    harness: 'claude',
    models_by_role: {},
    base_branch: 'main',
    status: 'done',
    stories_done: { done: 3, planned: 3 },
    selected_version: 1,
    versions_available: [1],
    subscription: false,
  };
}

function cell(metricId: string, value_num: string | null, over: Record<string, unknown> = {}) {
  return {
    attempt_n: null,
    carried_from: null,
    method_id: `${metricId}@1`,
    missing: null,
    model: null,
    partial_m: null,
    partial_n: null,
    repository: null,
    role: null,
    scope_key: 'run',
    scope_label: null,
    scope_type: 'run',
    source: null,
    unit: 'count',
    value_num,
    ...over,
  };
}

const toolset = (jscpd: string) => [
  { tool: 'gitleaks', version: '8.21.2' },
  { tool: 'jscpd', version: jscpd },
  { tool: 'orchestrator-analysis.yaml', version: 'absent' },
];

/** A and B were analysed with different jscpd versions; C holds no analysis. */
function staticMetric(metricId: string, a: string, b: string, differ: boolean) {
  const rate = (raw: string) => cell(metricId, (Number(raw) / 3).toFixed(2), { source: 'per_100' });
  return {
    metric_id: metricId,
    methods_differ: false,
    methods: { [RUN_A]: [`${metricId}@1`], [RUN_B]: [`${metricId}@1`] },
    cells: {
      [RUN_A]: [cell(metricId, a), rate(a)],
      [RUN_B]: [cell(metricId, b), rate(b)],
    },
    harness_delta: {},
    families: [],
    tool_versions_differ: differ,
    toolsets: differ ? { [RUN_A]: toolset('4.0.5'), [RUN_B]: toolset('4.0.6') } : {},
  };
}

const COMPARE = {
  project_id: PROJECT_ID,
  project_name: 'familio',
  runs: [header(RUN_A, 'snake staged'), header(RUN_B, 'snake direct'), header(RUN_C, 'snake old')],
  same_work: {
    differs: false,
    runs: Object.fromEntries(
      [RUN_A, RUN_B, RUN_C].map((id) => [
        id,
        {
          base_commits: { 'my-family-app': 'a'.repeat(40) },
          initiative_folder: 'initiatives/snake',
          stories_planned: 3,
        },
      ]),
    ),
  },
  metrics: [
    staticMetric('code.suppressions_added', '3', '6', false),
    staticMetric('code.duplication_added', '12', '30', true),
  ],
  diff_size: { [RUN_A]: '+300 −20 · 9 files', [RUN_B]: '+310 −12 · 8 files', [RUN_C]: 'not run' },
};

async function mockCompare(page: Page): Promise<void> {
  await page.route('**/api/metrics/catalogue*', (route) => json(route, CATALOGUE));
  await page.route('**/api/metrics/compare**', (route) => json(route, COMPARE));
  await page.route('**/api/runs/*/detail', (route) => json(route, { steps: [] }));
}

const COMPARE_URL = `/metrics/compare?runs=${[RUN_A, RUN_B, RUN_C].join(',')}`;
const FLAG = '≠ tool versions differ: jscpd 4.0.5 (Run 1) vs 4.0.6 (Run 2)';

// ---------------------------------------------------------------- tests

// orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
test.describe('/runs/[id]/metrics — static signals on the change (epic 5 story 5) (story 7, 2026-12-14)', () => {
  test('a version with two analyses shows the run column and one column per repository', async ({
    page,
  }) => {
    const backend = await mockRun(page);
    await page.goto(RUN_URL);

    const box = page.getByRole('region', { name: 'Code health' });
    await expect(box.getByTestId(/^mp-q-col-/)).toHaveText(['all repositories', '.', APP]);
    expect(backend.analysisUrls.some((u) => u.includes('v=2'))).toBe(true);

    const measured = page.getByTestId('mp-measured');
    await expect(measured).toContainText(
      'TypeScript · base aaaaaaa (merge base with main) → head bbbbbbb · head holds no commits outside this Run',
    );
    await expect(measured).toContainText(
      'base aaaaaaa (merge base with main) → head ccccccc · head holds 2 commits this Run did not make',
    );
  });

  test('raw and per-100 side by side in each column', async ({ page }) => {
    await mockRun(page);
    await page.goto(RUN_URL);

    const escapes = cells(page, 'code.type_escapes_added');
    await expect(escapes.nth(0)).toContainText('3');
    await expect(escapes.nth(0)).toContainText('per 100');
    await expect(escapes.nth(1)).toContainText('3');
    await expect(escapes.nth(2)).toContainText('3');
    await expect(cells(page, 'code.duplication_added').nth(0)).toContainText('12');
  });

  test('question heads in place of the tier heads, every signal in its box', async ({ page }) => {
    await mockRun(page);
    await page.goto(RUN_URL);

    for (const title of ['Tests', 'Code health', 'Dependencies', 'Reports from workflow steps']) {
      await expect(page.getByRole('heading', { level: 3, name: title, exact: true })).toBeVisible();
    }
    await expect(page.getByTestId('mp-q-row-code.duplication_added')).toHaveCount(1);
    await expect(page.getByTestId('mp-q-row-code.lines_added')).toHaveCount(1);
    expect(await page.evaluate(() => document.body.textContent ?? '')).not.toMatch(/tier\s*\d/i);
  });

  test('How these were measured prints tools, versions, rule pack and lookup dates', async ({
    page,
  }) => {
    await mockRun(page);
    await page.goto(RUN_URL);

    const measured = page.getByTestId('mp-measured');
    await expect(measured).toBeVisible();
    await expect(measured).toContainText(
      'tools: gitleaks 8.21.2 · jscpd 4.0.5 · lizard 1.17.13 · osv-scanner 2.0.2',
    );
    await expect(measured).toContainText('rule pack: none — no opengrep run');
    await expect(measured).toContainText(`vulnerability database ${LOOKUP_DATE}`);
    await expect(measured).toContainText(`registry lookup ${LOOKUP_DATE}`);
    await expect(measured).toContainText('declaration orchestrator-analysis.yaml absent');
  });

  test('a finding count links its list and SARIF, and opens its list in the origin drawer', async ({
    page,
  }) => {
    const backend = await mockRun(page);
    await page.goto(RUN_URL);

    const secrets = cells(page, 'code.possible_secrets').nth(1);
    await expect(secrets.getByRole('link', { name: 'list ›' })).toHaveAttribute(
      'href',
      '#findings-gitleaks-root',
    );
    await expect(secrets.getByRole('link', { name: 'SARIF ↓' })).toHaveAttribute(
      'href',
      `/api/runs/${RUN_ID}/analysis/${HUB_ANALYSIS}/sarif/gitleaks`,
    );
    await expect(page.locator('#findings-gitleaks-root').getByRole('listitem')).toHaveText([
      'generic-api-key · src/config.ts:3',
    ]);

    await secrets.locator('.metric-value-cell').click();
    const drawer = page.getByTestId('origin-drawer');
    const findings = drawer.getByTestId('findings-gitleaks');
    await expect(findings.getByRole('listitem')).toHaveText(['generic-api-key · src/config.ts:3']);
    const link = findings.getByRole('link', { name: 'SARIF · gitleaks · .' });
    await expect(link).toHaveAttribute(
      'href',
      `/api/runs/${RUN_ID}/analysis/${HUB_ANALYSIS}/sarif/gitleaks`,
    );
    expect(backend.sarifUrls).toContainEqual(
      expect.stringContaining(`/analysis/${HUB_ANALYSIS}/sarif/gitleaks`),
    );
  });

  test('a version holding no analysis reads its missing words and no findings', async ({
    page,
  }) => {
    await mockRun(page);
    await page.goto(`${RUN_URL}?v=1`);

    await expect(page.getByTestId('mp-head')).toContainText('calculation 1 ·');
    const box = page.getByRole('region', { name: 'Code health' });
    await expect(box.getByTestId(/^mp-q-col-/)).toHaveText(['all repositories']);
    await expect(cells(page, 'code.possible_secrets').nth(0)).toHaveText('not recorded');
    await expect(page.getByRole('link', { name: 'list ›' })).toHaveCount(0);
    await expect(page.getByText('no SARIF report in this calculation')).toBeVisible();
    await expect(page.getByTestId('mp-measured')).toContainText('calculation 1 of 2');
  });
});

test.describe('/metrics/compare — static signals (epic 5 story 5)', () => {
  test('TABLE flags differing tool versions and prints each Run’s version under its cell', async ({
    page,
  }) => {
    await mockCompare(page);
    await page.goto(COMPARE_URL);

    const duplication = page.getByTestId('compare-row-code.duplication_added');
    await expect(duplication.getByRole('rowheader')).toContainText(FLAG);
    await expect(
      page.getByTestId(`compare-cell-code.duplication_added-${RUN_A}`).locator('.compare-under'),
    ).toHaveText('jscpd 4.0.5');
    await expect(
      page.getByTestId(`compare-cell-code.duplication_added-${RUN_B}`).locator('.compare-under'),
    ).toHaveText('jscpd 4.0.6');

    // the same toolset is never flagged
    await expect(
      page.getByTestId('compare-row-code.suppressions_added').getByRole('rowheader'),
    ).not.toContainText('≠ tool versions differ');
  });

  test('TABLE: a Run with no analysis reads not run with recalculate on its page (story 7, 2026-12-14)', async ({
    page,
  }) => {
    await mockCompare(page);
    await page.goto(COMPARE_URL);

    const empty = page.getByTestId(`compare-cell-code.suppressions_added-${RUN_C}`);
    await expect(empty).toContainText('not run');
    await expect(empty.getByRole('link', { name: 'recalculate' })).toHaveAttribute(
      'href',
      // orchestrator-ui-rebuild 5-3, 2026-12-15: metrics on their own page (AC-2.2, AC-5.1)
      `/runs/${RUN_C}/metrics?recalculate=1`,
    );
  });

  test('CHART draws static signals as bars with the rate as label and keeps the flag', async ({
    page,
  }) => {
    await mockCompare(page);
    await page.goto(`${COMPARE_URL}&view=chart&metrics=all`);

    const suppressions = page.getByRole('figure', { name: 'suppressions added' });
    await expect(suppressions).toBeVisible();
    await expect(suppressions).toContainText('per 100');
    await expect(suppressions).toContainText('not run');

    const duplication = page.getByRole('figure', { name: 'duplicated lines added' });
    await expect(duplication.getByTestId('chart-flag')).toContainText('≠ tool versions differ');
  });
});
