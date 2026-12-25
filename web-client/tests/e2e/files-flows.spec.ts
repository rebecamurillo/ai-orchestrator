import { expect, test, type Page } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { runDetail } from '../fixtures/run-detail';
import { twoEpicSteps } from '../fixtures/run-graph';
import { json, KNOWN, rewriteDetail, routeRun, SPEC_STOP } from './workspace-fixtures';

/**
 * The F1 flows `files.spec.ts` leaves to unit tests, run in the browser against the built
 * server (orchestrator-ui-rebuild epic 4: CAP-2 search, CAP-3 reader errors and untrusted
 * Markdown, CAP-4 a run in no initiative). Every read is mocked with `page.route()` on
 * fixtures this spec owns (hard rule 6).
 */

type RunDetailOut = components['schemas']['RunDetailOut'];

const FOLDER = 'initiatives/familio-dessin-v2';
const EPIC = `${FOLDER}/epic-1-draw`;
const STORY_12 = `${EPIC}/stories/1.2-canvas.md`;
const STORY_120 = `${EPIC}/stories/1.20-palette.md`;
const WORKING = `${EPIC}/.auto/1.2-notes.md`;

function knownDetail(initiative: boolean): RunDetailOut {
  return runDetail(twoEpicSteps(), {
    run: { id: KNOWN, status: 'done', budget_usd: '1000.00' },
    initiative: initiative
      ? { id: SPEC_STOP, slug: 'familio-dessin-v2', position: 2, workflow_count: 2 }
      : null,
  } as never);
}

function runRow(id: string) {
  return {
    id,
    position: 1,
    round: 1,
    workflow: 2,
    created_at: '2026-12-14T10:00:00Z',
    status: 'done',
    template_name: 'initiative-hub-epic',
    template_version: 1,
    cost_usd: null,
    cost_partial_m: null,
    cost_partial_n: null,
    wall_clock_seconds: null,
  };
}

/** The initiative whose Build workflow lists both stories, the known run serving them. */
async function routeInitiative(page: Page): Promise<void> {
  await rewriteDetail(page, SPEC_STOP, (d) => {
    d.runs = [runRow(KNOWN)];
    const build = d.workflows.find((w) => w.workflow === 'build')!;
    build.run_id = KNOWN;
    build.files = [STORY_12, STORY_120].map((path) => ({
      path,
      run_id: KNOWN,
      working: false,
      epic: 0,
    }));
  });
}

/** The run-scope tree: two stories whose ids share a prefix, and one working file. */
async function routeRunTree(page: Page, initiative = true): Promise<void> {
  await routeRun(page, KNOWN, () => knownDetail(initiative));
  await page.route(`**/api/runs/${KNOWN}/files`, (route) =>
    json({
      root: FOLDER,
      entries: [STORY_12, STORY_120, WORKING].map((path) => ({
        path,
        kind: 'file',
        size: 1,
        mtime: 0,
        changed: false,
      })),
    })(route),
  );
  await page.route(
    `**/api/runs/${KNOWN}/files-by-epic`,
    json({
      epics: [
        {
          index: 0,
          title: 'draw',
          folder: EPIC,
          files: [],
          stories: [
            { id: '1.2', title: 'canvas', started: true, story_file: STORY_12, changed: [] },
            { id: '1.20', title: 'palette', started: true, story_file: STORY_120, changed: [] },
          ],
        },
      ],
    }),
  );
}

/** Records every single-file read; `answer` decides what the serving run says. */
async function routeReads(
  page: Page,
  answer: (path: string) => { status: number; body: unknown },
): Promise<string[]> {
  const reads: string[] = [];
  await page.route(`**/api/runs/*/files?**`, (route) => {
    const path = new globalThis.URL(route.request().url()).searchParams.get('path') ?? '';
    reads.push(path);
    const { status, body } = answer(path);
    return json(body, status)(route);
  });
  return reads;
}

async function openFilesTab(page: Page): Promise<void> {
  await page.goto(`/runs/${KNOWN}`);
  await page.getByRole('tab', { name: 'Files', exact: true }).click();
}

// A test can end while `rewriteDetail`'s handler still awaits `route.fetch()`; closing the page
// then disposes the response and fails the test on `response.json()`, not on an assertion
// (CI flake "Response has been disposed", files-flows.spec.ts:185, maintenance 2026-12-20).
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test.describe('F1 search in the browser', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('a story id lists that story only and counts what is shown', async ({ page }) => {
    await routeRunTree(page);
    await openFilesTab(page);
    const panel = page.getByRole('tabpanel');
    const tree = panel.getByRole('tree', { name: 'Files' });
    await expect(tree.getByRole('link', { name: '1.20 palette' })).toBeVisible();

    await panel.getByRole('searchbox', { name: 'Find a file' }).fill('1.2');
    await expect(tree.getByRole('link', { name: '1.2 canvas' })).toBeVisible();
    await expect(tree.getByRole('link', { name: '1.20 palette' })).toHaveCount(0);
    await expect(panel.getByRole('status').filter({ hasText: 'names and titles' })).toHaveText(
      /^\d+ shown · names and titles$/,
    );
    await expect(panel.getByText('search inside files')).toHaveCount(0);
  });

  test('no match says so and clear brings the tree back', async ({ page }) => {
    await routeRunTree(page);
    await openFilesTab(page);
    const panel = page.getByRole('tabpanel');
    const search = panel.getByRole('searchbox', { name: 'Find a file' });
    await search.fill('zzz');
    await expect(panel.getByText('No file name or title contains “zzz”.')).toBeVisible();
    await panel.getByRole('button', { name: 'clear' }).click();
    await expect(search).toHaveValue('');
    await expect(
      panel.getByRole('tree', { name: 'Files' }).getByRole('link', { name: '1.2 canvas' }),
    ).toBeVisible();
  });
});

test.describe('the initiative reader when it cannot read', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('a 403 from the serving run names the path, the run and the code', async ({ page }) => {
    await routeInitiative(page);
    await routeRun(page, KNOWN, () => knownDetail(true));
    await routeReads(page, () => ({ status: 403, body: { title: 'forbidden', status: 403 } }));
    await page.goto(`/initiatives/${SPEC_STOP}/files/${STORY_12}`);
    const sentence = page.getByText(
      `${STORY_12} could not be read from run ${KNOWN}: the orchestrator answered 403.`,
    );
    await expect(sentence).toBeVisible();
    await expect(page.getByRole('link', { name: `run ${KNOWN}` })).toHaveAttribute(
      'href',
      `/runs/${KNOWN}`,
    );
  });

  test('a path no run wrote is not a file of this initiative, and nothing is read', async ({
    page,
  }) => {
    await routeInitiative(page);
    const reads = await routeReads(page, () => ({ status: 200, body: {} }));
    const absent = `${EPIC}/stories/9.9-absent.md`;
    await page.goto(`/initiatives/${SPEC_STOP}/files/${absent}`);
    await expect(page.getByText(`${absent} is not a file of this initiative.`)).toBeVisible();
    await expect(page.getByRole('link', { name: 'the files of this initiative' })).toHaveAttribute(
      'href',
      `/initiatives/${SPEC_STOP}/files`,
    );
    expect(reads).toEqual([]);
  });

  test('a path with a wildcard is refused before any read', async ({ page }) => {
    await routeInitiative(page);
    const reads = await routeReads(page, () => ({ status: 200, body: {} }));
    await page.goto(`/initiatives/${SPEC_STOP}/files/${EPIC}/stories/*.md`);
    await expect(page.getByText('This address does not name one file.')).toBeVisible();
    expect(reads).toEqual([]);
  });
});

test.describe('untrusted file content', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('<script> and a javascript: link render as text and never run', async ({ page }) => {
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await routeInitiative(page);
    await routeRun(page, KNOWN, () => knownDetail(true));
    const hostile = [
      '# Canvas',
      '',
      '<script>window.__pwned = true; alert("script")</script>',
      '',
      '[open me](javascript:alert("link"))',
      '',
      '![img](x" onerror="alert(1))',
    ].join('\n');
    await routeReads(page, (path) => ({
      status: 200,
      body: { path, content: hostile, size: hostile.length, mtime: 0 },
    }));
    await page.goto(`/initiatives/${SPEC_STOP}/files/${STORY_12}`);
    const reader = page.getByTestId('file-reader');
    await expect(reader.getByRole('heading', { level: 1 })).toHaveText('Canvas');
    await expect(reader).toContainText('<script>window.__pwned = true; alert("script")</script>');
    await expect(reader).toContainText('[open me](javascript:alert("link"))');
    await expect(reader.locator('script')).toHaveCount(0);
    await expect(reader.locator('a[href^="javascript:"]')).toHaveCount(0);
    await expect(reader.locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => (window as { __pwned?: boolean }).__pwned)).toBeUndefined();
    expect(dialogs).toEqual([]);
  });
});

test.describe('a run in no initiative', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('the Files tab explains itself with the search disabled and no list', async ({ page }) => {
    const listReads: string[] = [];
    await routeRunTree(page, false);
    page.on('request', (request) => {
      const url = new globalThis.URL(request.url());
      if (/\/api\/runs\/[^/]+\/files(-by-epic)?$/.test(url.pathname)) listReads.push(url.pathname);
    });
    await openFilesTab(page);
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByTestId('files-solo')).toContainText(
      'Files of this run cannot be listed yet.',
    );
    await expect(panel.getByTestId('files-solo')).toContainText('belongs to no initiative');
    await expect(panel.getByRole('searchbox', { name: 'Find a file' })).toBeDisabled();
    await expect(panel.getByRole('tree')).toHaveCount(0);
    expect(listReads).toEqual([]);
  });
});
