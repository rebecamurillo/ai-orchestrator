import { expect, test, type Page, type Route } from '@playwright/test';

import { twoEpicGraph, twoEpicSteps } from '../fixtures/run-graph';
import { runDetail, RUN_ID } from '../fixtures/run-detail';

/**
 * Files by epic and story on F1 (orchestrator-ui-rebuild 4-4, 2026-12-15; EXPERIENCE § 6.2,
 * § 6.3): the Files tab lists the run's epics with their story titles from `files-by-epic`, and
 * the diagram's *Files* on a story node opens the tab on that story's files alone, named on a
 * chip. The per-story changed list and its inline diff belonged to the deleted tab (SPEC
 * Non-goals, ARCH-3: T-13/T-14 out). The Run's detail and graph are the shared fixtures
 * `run-diagram.spec.ts` reads: the shared stub knows no Run.
 */

const PAGE_URL = `/runs/${RUN_ID}`;
const FOLDER = 'specs/epic-1-models';
const VIEWS = 'specs/epic-2-views';
const PATHS = [
  `${FOLDER}/SPEC.md`,
  `${FOLDER}/stories.yaml`,
  `${FOLDER}/stories/1-model-list.md`,
  `${VIEWS}/SPEC.md`,
  `${VIEWS}/stories/1-view-list.md`,
  `${VIEWS}/stories/2-view-detail.md`,
  `${VIEWS}/stories/.auto/1-plan.md`,
];

async function mockRun(page: Page): Promise<void> {
  // `**` admits the `?opened=true` of the first fetch (story 8-3)
  await page.route(`**/api/runs/${RUN_ID}/detail**`, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        runDetail(twoEpicSteps(), {
          initiative: {
            id: '0193a000-0000-7000-8000-0000000000f1',
            slug: 'models',
            position: 1,
            step: null,
            workflow_count: 1,
          },
        }),
      ),
    }),
  );
  await page.route(`**/api/runs/${RUN_ID}/graph`, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(twoEpicGraph()),
    }),
  );
  await page.route(`**/api/runs/${RUN_ID}/files-by-epic`, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        epics: [
          {
            index: 0,
            title: 'models',
            folder: FOLDER,
            files: [`${FOLDER}/SPEC.md`, `${FOLDER}/stories.yaml`],
            stories: [
              {
                id: '1',
                title: 'model list',
                started: true,
                story_file: `${FOLDER}/stories/1-model-list.md`,
                changed: ['src/models.py', 'tests/test_models.py'],
              },
            ],
          },
          {
            index: 1,
            title: 'views',
            folder: VIEWS,
            files: [`${VIEWS}/SPEC.md`],
            stories: [
              {
                id: '1',
                title: 'view list',
                started: true,
                story_file: `${VIEWS}/stories/1-view-list.md`,
                changed: [],
              },
              {
                id: '2',
                title: 'view detail',
                started: false,
                story_file: `${VIEWS}/stories/2-view-detail.md`,
                changed: [],
              },
            ],
          },
        ],
      }),
    }),
  );
  await page.route(`**/api/runs/${RUN_ID}/files`, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        root: 'specs',
        entries: PATHS.map((path) => ({ path, kind: 'file', size: 1, mtime: 0, changed: false })),
      }),
    }),
  );
}

const tree = (page: Page) => page.getByRole('tree', { name: 'Files' });
const groups = (page: Page) => tree(page).getByRole('group');

// Revised: orchestrator-ui-rebuild 4-4, 2026-12-15 — the old tab's heading, changed list,
// inline diff and row highlight are gone with it; F1 lists and filters instead.
test.describe('files by epic and story on F1 (orchestrator-ui-rebuild 4-4, 2026-12-15)', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('F1 lists the run’s epics with story titles from files-by-epic', async ({ page }) => {
    await mockRun(page);
    await page.goto(PAGE_URL);
    await page.getByRole('tab', { name: 'Files', exact: true }).click();
    await expect(groups(page)).toHaveCount(2);
    await expect(groups(page).nth(0)).toHaveAttribute('aria-label', 'Epic 1 · models');
    await expect(groups(page).nth(1)).toHaveAttribute('aria-label', 'Epic 2 · views');

    const models = tree(page).getByRole('group', { name: 'Epic 1 · models' });
    await models.getByRole('button', { name: /3 files$/ }).click();
    await expect(models.getByRole('link')).toHaveText(['SPEC', '1 model list', 'stories.yaml']);
    const views = tree(page).getByRole('group', { name: 'Epic 2 · views' });
    await expect(views.getByRole('link')).toHaveText(['SPEC', '1 view list', '2 view detail']);
  });

  test('a story node’s Files opens the tab on that story’s files and names it', async ({
    page,
  }) => {
    await mockRun(page);
    await page.goto(PAGE_URL);
    // the running epic is the one the diagram opens; a collapsed epic draws no story card
    await page.getByTestId('wf-diagram-files-epics.1.stories.0').first().click();
    await expect(page.getByRole('tab', { name: 'Files', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(groups(page)).toHaveCount(1);
    const views = tree(page).getByRole('group', { name: 'Epic 2 · views' });
    await expect(views.getByRole('link')).toHaveText(['1 view list']);
    await expect(
      views.getByRole('button', { name: 'agent working files (1) — show' }),
    ).toBeVisible();
    await expect(page.getByTestId('ft-focus')).toHaveText('Story 1 · view list');
    await expect(page.getByRole('button', { name: 'This run' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await page.getByRole('button', { name: 'This run' }).click();
    await expect(groups(page)).toHaveCount(2);
  });
});
