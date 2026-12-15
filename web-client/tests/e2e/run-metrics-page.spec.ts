import { expect, test, type Page, type Route } from '@playwright/test';

import { runDetail } from '../fixtures/run-detail';
import { PREVIEW_URL } from './config';
import { KNOWN, mockRun } from './redirect-fixture';
import { SPEC_STOP, rewriteDetail } from './workspace-fixtures';

/**
 * The run metrics page one level down (orchestrator-ui-rebuild 5-2, 2026-12-15; AC5): on a
 * phone the lower level of a two-repository run with every block filled never widens the
 * page, and "All {n} run metrics ›" moves to it, where the four questions are headed.
 */

const RUN = '0193a000-0000-7000-8000-0000000000c4';
const LONG = 'repos/a-repository-with-a-path-long-enough-to-widen-a-phone-screen/packages/web';
const SHORT = 'repos/api';

const json = (body: unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const entry = (id: string, group: string, unit = 'count') => ({
  additive: true,
  component_of: null,
  fingerprint_group: false,
  group,
  id,
  label: `label of ${id}`,
  level: 'H',
  limits: null,
  methods: [{ description: `how ${id}`, n: 1, parameters: {} }],
  missing_words: ['not recorded'],
  scopes: ['run', 'repository'],
  source: `source of ${id}`,
  unit,
});

const CODE = [
  'code.test_files',
  'code.test_cases_static',
  'code.duplication_added',
  'code.linter_warnings_new',
  'code.findings_security',
  'code.deps_changed',
  'code.deps_known_vulns',
];
const USAGE: [string, string, string][] = [
  ['cost.gateway', 'cost', 'USD'],
  ['tokens.output', 'tokens', 'count'],
  ['time.wall', 'time', 'seconds'],
  ['process.attempts', 'process', 'count'],
];
const STEP = {
  ...entry('step.bench-v1.heldout_tests', 'step', 'tests'),
  scopes: ['run'],
  label: 'held-out tests',
};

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
  value_num: string,
  scope_type = 'run',
  scope_key = 'run',
  source: string | null = null,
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
  source,
  unit,
  value_num,
});

function items() {
  const found = [];
  for (const id of CODE) {
    found.push(value(id, 'count', '12345'));
    found.push(value(id, 'ratio', '1.25', 'run', 'run', 'per_100'));
    found.push(value(id, 'count', '9876', 'repository', LONG));
    found.push(value(id, 'count', '2469', 'repository', SHORT));
  }
  for (const [id, , unit] of USAGE) found.push(value(id, unit, '123456'));
  found.push(value('cost.gateway', 'USD', '4.5', 'role', 'implementer'));
  found.push(value('cost.gateway', 'USD', '4.5', 'model', 'a-model-with-a-long-name-v5-2026'));
  found.push(value(STEP.id, 'tests', '42'));
  return found;
}

const analysis = (analysis_id: string, repository_path: string) => ({
  analysis_id,
  base: 'b'.repeat(40),
  base_branch: 'main',
  commits_outside_run: 0,
  declaration_hash: 'abcdef123456',
  head: 'h'.repeat(40),
  languages: ['TypeScript', 'CSS'],
  lookup_date: '2026-12-06',
  reason: '',
  repository_path,
  rule_pack_hash: 'abcdef1234567890',
  sarif_tools: ['opengrep', 'jscpd'],
  status: 'ok',
  tools: [
    { tool: 'gitleaks', version: '8.30.1' },
    { tool: 'opengrep', version: '1.9' },
  ],
  vulnerability_db_date: '2026-12-06',
});

const SARIF = {
  runs: [
    {
      results: [
        {
          ruleId: 'a.rule.with.a.long.name.that.goes.on',
          message: { text: 'a finding' },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: `${LONG}/src/server/conversion.ts` },
                region: { startLine: 48 },
              },
            },
          ],
        },
      ],
    },
  ],
};

async function stub(page: Page): Promise<void> {
  const detail = runDetail([], { run: { id: RUN, status: 'done' } });
  const version = {
    n: 1,
    calculated_at: '2026-12-06T16:20:00Z',
    entry_point: ['at_attempt_end'],
    methods_changed: [],
  };
  const metrics = { items: items(), latest: 1, run_id: RUN, values_so_far: false, version: 1 };
  const catalogue = [
    ...CODE.map((id) => entry(id, 'code')),
    ...USAGE.map(([id, group, unit]) => entry(id, group, unit)),
  ];
  await page.route(`**/api/runs/${RUN}/detail**`, json(detail));
  await page.route(`**/api/runs/${RUN}/metrics/versions**`, json({ items: [version] }));
  await page.route(`**/api/runs/${RUN}/metrics`, json(metrics));
  await page.route(`**/api/runs/${RUN}/metrics?**`, json(metrics));
  await page.route(
    `**/api/runs/${RUN}/analysis**`,
    json({ items: [analysis('an-1', LONG), analysis('an-2', SHORT)], step_entries: [STEP] }),
  );
  await page.route(`**/api/runs/${RUN}/analysis/*/sarif/**`, json(SARIF));
  await page.route(`**/api/runs/${RUN}/analysis/*/findings**`, json({ items: [] }));
  await page.route('**/api/metrics/catalogue', json({ items: catalogue }));
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the lower level never widens the page', async ({ page }) => {
    await stub(page);
    await page.goto(`${PREVIEW_URL}/runs/${RUN}/metrics`);
    await expect(page.getByRole('region', { name: 'Tests' })).toBeVisible();
    await expect(page.locator('#findings-opengrep-repos-api')).toContainText('conversion.ts:48');
    await page.locator('#all-metrics').scrollIntoViewIfNeeded();
    const widths = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  });
});

test('"All n run metrics ›" moves to the lower level, headed by the four questions', async ({
  page,
}) => {
  await stub(page);
  await page.goto(`${PREVIEW_URL}/runs/${RUN}/metrics`);
  await expect(page.getByRole('region', { name: 'Tests' })).toBeVisible();
  const n = CODE.length + USAGE.length + 1;
  await page.getByRole('link', { name: `All ${n} run metrics ›` }).click();
  await expect(page).toHaveURL(/#all-metrics$/);
  for (const title of ['Tests', 'Code health', 'Dependencies', 'Reports from workflow steps']) {
    await expect(page.getByRole('heading', { level: 3, name: title, exact: true })).toBeVisible();
  }
  expect(await page.evaluate(() => document.body.textContent ?? '')).not.toMatch(/tier\s*\d/i);
});

// orchestrator-ui-rebuild 5-3, 2026-12-15 (AC1): every metrics link opens the page
test('every entry opens the metrics page', async ({ page }) => {
  await mockRun(page, 'done', [1]);
  await page.route(`**/api/runs/${KNOWN}/analysis**`, json({ items: [], step_entries: [] }));
  await page.route(`**/api/runs/${KNOWN}/session`, (route) => route.fulfill({ status: 404 }));
  const target = `/runs/${KNOWN}/metrics`;
  const heading = page.getByRole('heading', { level: 1, name: /^Metrics · / });

  await page.goto(`${PREVIEW_URL}/runs/${KNOWN}`);
  await page.getByTestId('figure-cost').getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`${target}$`));
  await expect(heading).toBeVisible();

  await page.goBack();
  await page.getByRole('link', { name: 'All metrics ›' }).click();
  await expect(page).toHaveURL(new RegExp(`${target}$`));
  await expect(heading).toBeVisible();

  await rewriteDetail(page, SPEC_STOP, (d) => {
    Object.assign(d.workflows[0]!, { run_id: KNOWN, status: 'done' });
  });
  await page.goto(`${PREVIEW_URL}/initiatives/${SPEC_STOP}`);
  const bar = page.getByTestId('ws-runbar').getByRole('link', { name: 'metrics ›' });
  await expect(bar).toHaveAttribute('href', target);
  await bar.click();
  await expect(page).toHaveURL(new RegExp(`${target}$`));
  await expect(heading).toBeVisible();
});
