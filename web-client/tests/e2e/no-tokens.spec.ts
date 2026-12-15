import { expect, test, type Page, type Route } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { twoEpicGraph, twoEpicSteps } from '../fixtures/run-graph';
import { runDetail } from '../fixtures/run-detail';
import { PREVIEW_URL } from './config';
import { SPEC_STOP, json as jsonAt, rewriteDetail, routeRun } from './workspace-fixtures';

/**
 * No three-letter status token on the run page (orchestrator-ui-rebuild 2-2, AC7; root
 * § Conventions): every run status, and every step status in the steps and the graph, drawn
 * through the state component — on Now, then Steps, then History. The initiative workspace
 * holds the same body under its map and run bar (3-4, AC7). The files view — F1 in the run
 * panel, a file open in the left pane, the initiative files address — shows none either (4-4,
 * AC6).
 */

type RunStatus = components['schemas']['RunSummaryOut']['status'];

const KNOWN = '0193a000-0000-7000-8000-0000000000c4';
const TOKENS = /\b(QUE|RUN|BLK|CHK|DON|ERR|CAN|SKP)\b/;

const RUN_STATUSES: RunStatus[] = ['queued', 'running', 'needs_you', 'done', 'failed', 'cancelled'];
const STEP_STATUSES: [string, string][] = [
  ['planned', 'QUE'],
  ['queued', 'QUE'],
  ['running', 'RUN'],
  ['done', 'DON'],
  ['blocked', 'BLK'],
  ['checkpoint', 'CHK'],
  ['error', 'ERR'],
  ['skipped', 'SKP'],
];

/** An initiative's steps carry their own statuses; every token rides on one of them. */
const INITIATIVE_STEP_STATUSES: [string, string][] = [
  ['planned', 'QUE'],
  ['running', 'RUN'],
  ['waiting for her', 'BLK'],
  ['waiting for her', 'CHK'],
  ['done', 'DON'],
  ['failed', 'ERR'],
  ['skipped', 'SKP'],
  ['planned', 'CAN'],
];

function steps() {
  return twoEpicSteps().map((row, i) => {
    const [status, token] = STEP_STATUSES[i % STEP_STATUSES.length]!;
    return { ...row, status, token, reason: status === 'skipped' ? 'not needed' : row.reason };
  });
}

function graph(runStatus: RunStatus) {
  const base = twoEpicGraph();
  let i = 0;
  return {
    ...base,
    nodes: base.nodes.map((node) => {
      if (node.id === 'root') return { ...node, status: runStatus, token: null };
      const [status, token] = STEP_STATUSES[i++ % STEP_STATUSES.length]!;
      return { ...node, status, token };
    }),
  };
}

const json = (body: unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function tokensOnPage(page: Page): Promise<string | null> {
  const text = await page.evaluate(() => document.body.textContent ?? '');
  return TOKENS.exec(text)?.[0] ?? null;
}

test.use({ viewport: { width: 1440, height: 860 } });

test('run page', async ({ page }) => {
  for (const status of RUN_STATUSES) {
    await page.unrouteAll();
    const detail = runDetail(steps(), {
      run: { id: KNOWN, status, park_seq: status === 'needs_you' ? 1 : undefined },
      alert:
        status === 'needs_you'
          ? { token: 'BLK', reason: 'which channel?', park_kind: 'blocked', attribution: null }
          : null,
      admitted_signals: status === 'needs_you' ? ['answer', 'cancel'] : ['cancel'],
    });
    await page.route(`**/api/runs/${KNOWN}/detail**`, json(detail));
    await page.route(`**/api/runs/${KNOWN}/graph`, json(graph(status)));
    await page.route(`**/api/runs/${KNOWN}/metrics/versions**`, json({ items: [] }));
    await page.route(`**/api/runs/${KNOWN}/metrics`, json({ items: [], latest: null }));
    await page.route(`**/api/runs/${KNOWN}/metrics?**`, json({ items: [], latest: null }));

    await page.goto(`${PREVIEW_URL}/runs/${KNOWN}`);
    await expect(page.locator('[data-testid="wf-diagram"] .wf-node').first()).toBeVisible();

    expect(await tokensOnPage(page), `${status} · Now`).toBeNull();
    await expect(page.locator('.wf-node-token')).toHaveCount(0);

    await page.getByRole('tab', { name: 'Steps' }).click();
    await expect(page.getByTestId('wf-steps')).toBeVisible();
    expect(await tokensOnPage(page), `${status} · Steps`).toBeNull();

    await page.getByRole('tab', { name: 'History' }).click();
    await expect(page.getByTestId('wf-gate-record')).toBeVisible();
    expect(await tokensOnPage(page), `${status} · History`).toBeNull();
    await expect(page.locator('.wf-node-token')).toHaveCount(0);

    await page.getByRole('tab', { name: 'Now' }).click();
  }
});

test('initiative workspace', async ({ page }) => {
  for (const status of RUN_STATUSES) {
    await page.unrouteAll();
    await rewriteDetail(page, SPEC_STOP, (d) => {
      const base = d.workflows[0]!.steps;
      const all = [...base, { ...base.at(-1)!, id: 'extra-1' }, { ...base.at(-1)!, id: 'extra-2' }];
      d.workflows[0]!.steps = all.map((step, i) => {
        const [s, token] = INITIATIVE_STEP_STATUSES[i % INITIATIVE_STEP_STATUSES.length]!;
        return { ...step, status: s, token };
      });
      Object.assign(d.workflows[0]!, { run_id: KNOWN, status, token: 'BLK' });
      Object.assign(d.workflows[1]!, { status: 'failed', token: 'ERR' });
    });
    await routeRun(
      page,
      KNOWN,
      () =>
        runDetail(steps(), {
          run: { id: KNOWN, status, park_seq: status === 'needs_you' ? 1 : undefined },
          alert:
            status === 'needs_you'
              ? { token: 'BLK', reason: 'which channel?', park_kind: 'blocked', attribution: null }
              : null,
          admitted_signals: status === 'needs_you' ? ['answer', 'cancel'] : ['cancel'],
        }),
      null,
      () => graph(status),
    );

    await page.goto(`${PREVIEW_URL}/initiatives/${SPEC_STOP}`);
    const main = page.getByTestId('ws-main');
    await expect(main.locator('[data-testid="wf-diagram"] .wf-node').first()).toBeVisible();

    expect(await tokensOnPage(page), `${status} · Now`).toBeNull();
    await expect(page.locator('.wf-node-token')).toHaveCount(0);

    await main.getByRole('tab', { name: 'Steps' }).click();
    await expect(main.getByTestId('wf-steps')).toBeVisible();
    expect(await tokensOnPage(page), `${status} · Steps`).toBeNull();

    await main.getByRole('tab', { name: 'History' }).click();
    await expect(main.getByTestId('wf-gate-record')).toBeVisible();
    expect(await tokensOnPage(page), `${status} · History`).toBeNull();

    await main.getByRole('tab', { name: 'Now' }).click();
  }
});

const FOLDER = 'initiatives/familio-dessin-v2';
const STORY = `${FOLDER}/epic-1-draw/stories/1.2-canvas.md`;

function storyText(status: string): string {
  return ['---', `status: ${status}`, 'size: M', '---', '# Canvas', '', 'the canvas'].join('\n');
}

// orchestrator-ui-rebuild 4-4, 2026-12-15 (AC6)
test('files view', async ({ page }) => {
  for (const [i, [stepStatus]] of STEP_STATUSES.entries()) {
    const status = RUN_STATUSES[i % RUN_STATUSES.length]!;
    await page.unrouteAll();
    await rewriteDetail(page, SPEC_STOP, (d) => {
      d.runs = [
        {
          id: KNOWN,
          position: 1,
          round: 1,
          workflow: 2,
          created_at: '2026-12-01T10:00:00Z',
          status,
          template_name: 'initiative-hub-epic',
          template_version: 1,
          cost_usd: null,
          cost_partial_m: null,
          cost_partial_n: null,
          wall_clock_seconds: null,
        },
      ];
      const build = d.workflows.find((w) => w.workflow === 'build')!;
      Object.assign(build, {
        run_id: KNOWN,
        files: [{ path: STORY, run_id: KNOWN, working: false, epic: 0 }],
      });
    });
    await routeRun(
      page,
      KNOWN,
      () =>
        runDetail(steps(), {
          run: { id: KNOWN, status, park_seq: status === 'needs_you' ? 1 : undefined },
          alert:
            status === 'needs_you'
              ? { token: 'BLK', reason: 'which channel?', park_kind: 'blocked', attribution: null }
              : null,
          admitted_signals: status === 'needs_you' ? ['answer', 'cancel'] : ['cancel'],
          initiative: {
            id: SPEC_STOP,
            slug: 'familio-dessin-v2',
            position: 2,
            step: null,
            workflow_count: 2,
          },
        }),
      null,
      () => graph(status),
    );
    await page.route(
      `**/api/runs/${KNOWN}/files-by-epic`,
      jsonAt({
        epics: [
          {
            index: 0,
            title: 'draw',
            folder: `${FOLDER}/epic-1-draw`,
            files: [],
            stories: [
              { id: '1.2', title: 'canvas', started: true, story_file: STORY, changed: [] },
            ],
          },
        ],
      }),
    );
    await page.route(
      `**/api/runs/${KNOWN}/files`,
      jsonAt({
        root: FOLDER,
        entries: [{ path: STORY, kind: 'file', size: 1, mtime: 0, changed: false }],
      }),
    );
    await page.route(
      `**/api/runs/${KNOWN}/files?**`,
      jsonAt({ path: STORY, content: storyText(stepStatus), size: 1, mtime: 0 }),
    );

    await page.goto(`${PREVIEW_URL}/runs/${KNOWN}/files/${STORY}`);
    await expect(page.getByTestId('rp-file-view').getByTestId('file-reader')).toContainText(
      'the canvas',
    );
    await page.getByRole('tab', { name: 'Files', exact: true }).click();
    await expect(page.getByRole('tree', { name: 'Files' })).toBeVisible();
    expect(await tokensOnPage(page), `${status} · ${stepStatus} · run files`).toBeNull();

    await page.goto(`${PREVIEW_URL}/initiatives/${SPEC_STOP}/files/${STORY}`);
    await expect(page.getByTestId('initiative-file-view').getByTestId('file-reader')).toContainText(
      'the canvas',
    );
    await expect(page.getByRole('tree', { name: 'Files' })).toBeVisible();
    expect(await tokensOnPage(page), `${status} · ${stepStatus} · initiative files`).toBeNull();
  }
});

// orchestrator-ui-rebuild 5-1, 2026-12-15 (AC7)
test('metrics page', async ({ page }) => {
  for (const status of RUN_STATUSES) {
    await page.unrouteAll();
    const detail = runDetail(steps(), {
      run: { id: KNOWN, status, park_seq: status === 'needs_you' ? 1 : undefined },
    });
    const version = {
      n: 1,
      calculated_at: '2026-12-06T16:20:00Z',
      entry_point: ['at_attempt_end'],
      methods_changed: [],
    };
    const metrics = { items: [], latest: 1, run_id: KNOWN, values_so_far: false, version: 1 };
    await page.route(`**/api/runs/${KNOWN}/detail**`, json(detail));
    await page.route(`**/api/runs/${KNOWN}/metrics/versions**`, json({ items: [version] }));
    await page.route(`**/api/runs/${KNOWN}/metrics`, json(metrics));
    await page.route(`**/api/runs/${KNOWN}/metrics?**`, json(metrics));
    await page.route(`**/api/runs/${KNOWN}/analysis**`, json({ items: [], step_entries: [] }));
    await page.route('**/api/metrics/catalogue', json({ items: [] }));

    await page.goto(`${PREVIEW_URL}/runs/${KNOWN}/metrics`);
    await expect(page.getByRole('heading', { level: 1, name: /^Metrics · / })).toBeVisible();

    expect(await tokensOnPage(page), `${status} · metrics page`).toBeNull();
  }
});
