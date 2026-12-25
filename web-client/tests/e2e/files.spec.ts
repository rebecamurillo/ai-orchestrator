import { expect, test, type Page } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { runDetail } from '../fixtures/run-detail';
import { twoEpicSteps } from '../fixtures/run-graph';
import { PREVIEW_URL } from './config';
import { json, KNOWN, rewriteDetail, routeRun, SPEC_STOP } from './workspace-fixtures';

/**
 * The file view at its own address in both scopes (orchestrator-ui-rebuild 4-3, AC1-AC3;
 * EXPERIENCE § 6.1, § 6.4; ARCHITECTURE.md § 3 T-15). The stub's initiative is rewritten so a
 * story path was written by two Build runs, the known run the later round; every run read is
 * mocked with `page.route()` on fixtures this spec owns (hard rule 6).
 */

type RunDetailOut = components['schemas']['RunDetailOut'];

const OLDER = '0193a000-0000-7000-8000-0000000000c9';
const FOLDER = 'initiatives/familio-dessin-v2';
const STORY = `${FOLDER}/epic-1-draw/stories/1.2-canvas.md`;
const STORY_TEXT = [
  '---',
  'status: done',
  'size: L',
  'review_tier: M',
  'date: 2026-12-15',
  'baseline_revision: 9d0d6a63f97f180e8ce96439aca773509ee01e21',
  '---',
  '# Canvas',
  '',
  '## Tasks',
  '- draw the canvas',
].join('\n');

function runRow(id: string, round: number) {
  return {
    id,
    position: 1,
    round,
    workflow: 2,
    created_at: '2026-12-01T10:00:00Z',
    status: 'done',
    template_name: 'initiative-hub-epic',
    template_version: 1,
    cost_usd: null,
    cost_partial_m: null,
    cost_partial_n: null,
    wall_clock_seconds: null,
  };
}

function knownDetail(): RunDetailOut {
  return runDetail(twoEpicSteps(), {
    run: { id: KNOWN, status: 'done', budget_usd: '1000.00' },
    initiative: { id: SPEC_STOP, slug: 'familio-dessin-v2', position: 2, workflow_count: 2 },
  } as never);
}

async function routes(page: Page): Promise<string[]> {
  const reads: string[] = [];
  await rewriteDetail(page, SPEC_STOP, (d) => {
    d.runs = [runRow(OLDER, 1), runRow(KNOWN, 2)];
    const build = d.workflows.find((w) => w.workflow === 'build')!;
    build.run_id = KNOWN;
    build.files = [
      { path: STORY, run_id: OLDER, working: false, epic: 0 },
      { path: STORY, run_id: KNOWN, working: false, epic: 0 },
    ];
  });
  await routeRun(page, KNOWN, knownDetail);
  await page.route(
    `**/api/runs/${KNOWN}/files-by-epic`,
    json({
      epics: [
        {
          index: 0,
          title: 'draw',
          folder: `${FOLDER}/epic-1-draw`,
          files: [],
          stories: [{ id: '1.2', title: 'canvas', started: true, story_file: STORY, changed: [] }],
        },
      ],
    }),
  );
  await page.route(`**/api/runs/*/files?**`, (route) => {
    const url = new globalThis.URL(route.request().url());
    reads.push(url.pathname);
    return json({ path: url.searchParams.get('path'), content: STORY_TEXT, size: 1, mtime: 0 })(
      route,
    );
  });
  return reads;
}

const initiativeAddress = `/initiatives/${SPEC_STOP}/files/${STORY}`;
const runAddress = `/runs/${KNOWN}/files/${STORY}`;

async function expectStory(page: Page): Promise<void> {
  const reader = page.getByTestId('file-reader');
  await expect(reader.getByRole('heading', { level: 1 })).toHaveText('Canvas');
  await expect(reader.getByRole('heading', { level: 2 })).toHaveText('Tasks');
}

test.describe('the file view at its own address', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('AC1: the initiative address reads from the serving run and reloads to the same file', async ({
    page,
  }) => {
    const reads = await routes(page);
    const response = await page.goto(initiativeAddress);
    expect(response?.status()).toBe(200);
    await expectStory(page);
    const props = page.getByTestId('fr-props');
    await expect(props).toContainText('size L');
    await expect(props).toContainText('written by Build › story 1.2');
    await expect(props.getByRole('link', { name: `run ${KNOWN.slice(0, 8)}` })).toHaveAttribute(
      'href',
      `/runs/${KNOWN}`,
    );
    await expect(page.getByRole('link', { name: '‹ Map' })).toHaveAttribute(
      'href',
      `/initiatives/${SPEC_STOP}`,
    );
    await page.reload();
    await expectStory(page);
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((p) => p === `/api/runs/${KNOWN}/files`)).toBe(true);
  });

  test('AC2: copy link copies the address of the scope in use', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: PREVIEW_URL });
    await routes(page);
    await page.goto(runAddress);
    await expectStory(page);
    await page.getByTestId('rp-file-view').getByRole('button', { name: 'copy link' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      `${PREVIEW_URL}${runAddress}`,
    );
    await page.goto(initiativeAddress);
    await expectStory(page);
    await page.getByRole('button', { name: 'copy link' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      `${PREVIEW_URL}${initiativeAddress}`,
    );
  });

  test('AC3: Whole initiative › switches scope and keeps the open file', async ({ page }) => {
    await routes(page);
    await page.goto(runAddress);
    await expectStory(page);
    await page
      .getByTestId('rp-file-view')
      .getByRole('link', { name: 'Whole initiative ›' })
      .click();
    await expect(page).toHaveURL(`${PREVIEW_URL}${initiativeAddress}`);
    await expectStory(page);
  });
});

/**
 * F1 replaces the old files views (orchestrator-ui-rebuild 4-4, AC1, AC4, AC8; EXPERIENCE § 6.2,
 * § 11): the run panel's Files tab is F1 at run scope, a file opening in the left pane; the
 * workspace map's Files goes to F1 at initiative scope; `/` opens the tab with its search focused.
 */
async function routeRunTree(page: Page): Promise<void> {
  await page.route(`**/api/runs/${KNOWN}/files`, (route) =>
    json({
      root: FOLDER,
      entries: [STORY].map((path) => ({ path, kind: 'file', size: 1, mtime: 0, changed: false })),
    })(route),
  );
}

test.describe('F1 in the run panel and the workspace map', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('AC1: the Files tab holds F1 at run scope and a file opens in the left pane', async ({
    page,
  }) => {
    await routes(page);
    await routeRunTree(page);
    await page.goto(`/runs/${KNOWN}`);
    await page.getByRole('tab', { name: 'Files', exact: true }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByPlaceholder('Find a file of this run (3.4)…')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'This run' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(panel.getByRole('link', { name: 'Whole initiative ›' })).toHaveAttribute(
      'href',
      `/initiatives/${SPEC_STOP}/files`,
    );
    const epic = panel.getByRole('tree', { name: 'Files' }).getByRole('group', {
      name: 'Epic 1 · draw',
    });
    await epic.getByRole('link', { name: '1.2 canvas' }).click();
    await expect(page).toHaveURL(`${PREVIEW_URL}${runAddress}`);
    await expect(page.getByTestId('rp-file-view').getByTestId('file-reader')).toBeVisible();
    await expectStory(page);
  });

  test('AC4: the map’s Files goes to the initiative files address with F1', async ({ page }) => {
    await routes(page);
    await page.goto(`/initiatives/${SPEC_STOP}`);
    await page.getByTestId('ws-map-files').click();
    await expect(page).toHaveURL(`${PREVIEW_URL}/initiatives/${SPEC_STOP}/files`);
    const column = page.getByRole('complementary', { name: 'Files of the initiative' });
    await expect(column.getByRole('link', { name: '‹ Map' })).toBeVisible();
    await expect(column.getByPlaceholder('Find a file in this initiative (3.4)…')).toBeVisible();
    await expect(column.getByRole('tree', { name: 'Files' })).toBeVisible();
  });

  test('AC8: `/` on the run page opens the Files tab with the search focused', async ({ page }) => {
    await routes(page);
    await routeRunTree(page);
    await page.goto(`/runs/${KNOWN}`);
    await expect(page.getByRole('tab', { name: 'Now', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('/');
    await expect(page.getByRole('tab', { name: 'Files', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.locator('input[data-files-search]')).toBeFocused();
  });
});
