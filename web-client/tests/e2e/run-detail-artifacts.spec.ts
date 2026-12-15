import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * The run's files in a real browser (6.3, FR-19, FR-23, UX-DR9, AC5), on F1 since
 * orchestrator-ui-rebuild 4-4, 2026-12-15 (the old Files tab, `wf-file-viewer` and
 * `wf-artifacts-edit` are deleted): the Files tab lists the spec folder's files in F1, a
 * Markdown file opens rendered in the left pane's reader with "⋯" › Edit while the run waits on
 * you, Edit shows the textarea with the exact hint, *Save* sends the `PUT` and the reader shows
 * the new text, a list file opens read-only with the planned line and no Edit at all.
 *
 * `GET /api/runs/{id}/detail`, `GET /api/runs/{id}/files` (tree and one-file reads) and
 * `PUT /api/runs/{id}/files` are mocked with `page.route()`, the same way `run-detail-
 * answer.spec.ts` mocks the signal endpoints: there is no engine here to write a real
 * worktree, and the ACs are about what the screen does with a given response.
 *
 * What is *not* here is the markup shape and the pure derivations: `tests/unit/files-tree.test.tsx`,
 * `tests/unit/file-reader.test.tsx`, `tests/unit/components/run-artifacts.test.ts` and
 * `tests/unit/lib/run-artifacts.test.ts` assert those without a browser.
 */

const RUN_ID = '01a06887-79ab-759b-97a0-71c32ad939dd';
const PAGE_URL = `/runs/${RUN_ID}`;

const SPEC_FOLDER = 'specs/gates';
const SPEC_FILE = `${SPEC_FOLDER}/SPEC.md`;
const STORIES_FILE = `${SPEC_FOLDER}/stories.yaml`;
const BRANCH = 'epics/gates';
const SPEC_CONTENT = '# Gates spec\n\nsome existing text.\n';
const NEW_CONTENT = '# Gates spec\n\nedited by the operator.\n';
const PLAN_REF = 'abc1234';

function run(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: RUN_ID,
    status: 'needs_you',
    admitted_signals: ['answer', 'skip_story', 'skip_epic', 'cancel'],
    branch: BRANCH,
    budget_usd: '40.00',
    compare_urls: [],
    created_at: '2026-09-09T09:00:00Z',
    inputs: {},
    manual_estimate_h: null,
    plan_ref: PLAN_REF,
    project: '11111111-1111-1111-1111-111111111111',
    repository: '22222222-2222-2222-2222-222222222222',
    spend_usd: '12.30',
    template: 'epic',
    terminal_session: false,
    version: 1,
    worktree_path: '/work/acme/widgets/wt/gates',
    worktrees: [],
    accepted_paths: [],
    ...overrides,
  };
}

function detail(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    header: {
      meta: {
        project: 'Mixed Signals',
        repository: 'orchestrator',
        base_branch: 'main',
        folder: SPEC_FOLDER,
        template: 'epic',
        version: 1,
        harness: 'claude',
        started_at: '2026-09-09T09:00:05Z',
        worktree_path: '/work/acme/widgets/wt/gates',
      },
    },
    alert: {
      token: 'BLK',
      reason: '## Auto Run Result\n\nWhich channel should the notification post to?',
      park_kind: 'blocked',
      attribution: null,
    },
    steps: [],
    stories: [],
    cost: {
      spent_usd: '12.30',
      budget_usd: '40.00',
      tokens_in: 15000,
      tokens_out: 4200,
      wall_clock_seconds: 930,
      active_seconds: 0,
      provisional: false,
      trace_url: null,
    },
    gate_record: [],
    admitted_signals: ['answer', 'skip_story', 'skip_epic', 'cancel'],
    summary: null,
    // orchestrator-ui-rebuild 4-4, 2026-12-15: F1 lists the files of a run in an initiative
    initiative: {
      id: '0193a000-0000-7000-8000-0000000000f1',
      slug: 'gates',
      position: 1,
      step: null,
      workflow_count: 1,
    },
    ...overrides,
    run: run((overrides.run as Record<string, unknown>) ?? {}),
  };
}

function tree(mtime: number): Record<string, unknown> {
  return {
    root: SPEC_FOLDER,
    entries: [
      { path: SPEC_FILE, kind: 'file', size: SPEC_CONTENT.length, mtime },
      { path: STORIES_FILE, kind: 'file', size: 12, mtime: 0 },
    ],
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

async function mockFiles(page: Page, treeMtime: number): Promise<void> {
  await page.route(`**/api/runs/${RUN_ID}/files*`, (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.searchParams.get('path');

    if (request.method() === 'PUT') {
      const body = request.postDataJSON() as { path: string; content: string };
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          path: body.path,
          kind: 'file',
          size: body.content.length,
          mtime: treeMtime + 1,
        }),
      });
    }
    if (path === SPEC_FILE) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          path: SPEC_FILE,
          content: SPEC_CONTENT,
          size: SPEC_CONTENT.length,
          mtime: treeMtime,
        }),
      });
    }
    if (path === STORIES_FILE) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          path: STORIES_FILE,
          content: 'stories: []\n',
          size: 12,
          mtime: 0,
        }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(tree(treeMtime)),
    });
  });
  // epic 2 story 1, EXPERIENCE § 12 delta 5, 2026-11-23: the panel reads files-by-epic, not the tree.
  // Registered last so it wins over the `files*` glob above.
  await page.route(`**/api/runs/${RUN_ID}/files-by-epic`, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        epics: [
          {
            index: 0,
            title: 'gates',
            folder: 'specs/gates',
            files: [SPEC_FILE, STORIES_FILE],
            stories: [],
          },
        ],
      }),
    }),
  );
}

async function open(page: Page): Promise<void> {
  await mockDetail(page, detail());
  await mockFiles(page, 0);
  await page.goto(PAGE_URL);
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toBeVisible();
  await page.getByRole('tab', { name: 'Files', exact: true }).click();
  await expect(page.getByRole('tree', { name: 'Files' })).toBeVisible();
}

const fileLink = (page: Page, name: string) =>
  page.getByRole('tree', { name: 'Files' }).getByRole('link', { name, exact: true });

const reader = (page: Page) => page.getByTestId('rp-file-view');

async function openEdit(page: Page): Promise<void> {
  await reader(page).getByRole('button', { name: '⋯' }).click();
  await reader(page).getByRole('menuitem', { name: 'Edit' }).click();
}

// Revised: orchestrator-ui-rebuild 4-4, 2026-12-15 — each test asserts its behaviour on F1 and
// the left pane's reader in place of the deleted Files tab.
test.describe('the run files on F1 (orchestrator-ui-rebuild 4-4, 2026-12-15)', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('lists the spec folder’s own files', async ({ page }) => {
    await open(page);

    await expect(fileLink(page, 'SPEC')).toHaveAttribute(
      'href',
      `/runs/${RUN_ID}/files/${SPEC_FILE}`,
    );
    await expect(fileLink(page, 'stories.yaml')).toHaveAttribute(
      'href',
      `/runs/${RUN_ID}/files/${STORIES_FILE}`,
    );
  });

  test('opens a Markdown file rendered in the left pane, with Edit behind "⋯"', async ({
    page,
  }) => {
    await open(page);

    await fileLink(page, 'SPEC').click();

    await expect(page).toHaveURL(new RegExp(`/runs/${RUN_ID}/files/${SPEC_FILE}$`));
    await expect(reader(page).getByTestId('file-reader')).toContainText('Gates spec');
    await reader(page).getByRole('button', { name: '⋯' }).click();
    await expect(reader(page).getByRole('menuitem', { name: 'Edit' })).toBeVisible();
  });

  test('Edit turns the reader into the textarea with the exact hint', async ({ page }) => {
    await open(page);
    await fileLink(page, 'SPEC').click();
    await expect(reader(page).getByTestId('file-reader')).toContainText('Gates spec');

    await openEdit(page);

    await expect(page.getByTestId('wf-editor')).toHaveValue(SPEC_CONTENT);
    await expect(page.getByTestId('wf-editor-hint')).toHaveText(
      `saved as commit "spec: operator edit (orchestrator)" on ${BRANCH}`,
    );
  });

  test('Save sends the PUT and the reader shows the new text', async ({ page }) => {
    await open(page);
    await fileLink(page, 'SPEC').click();
    await expect(reader(page).getByTestId('file-reader')).toContainText('Gates spec');
    await openEdit(page);

    await page.getByTestId('wf-editor').fill(NEW_CONTENT);

    let putBody: { path: string; content: string } | null = null;
    await page.route(`**/api/runs/${RUN_ID}/files*`, async (route: Route) => {
      if (route.request().method() === 'PUT') {
        putBody = route.request().postDataJSON() as { path: string; content: string };
      }
      // defers to the `mockFiles` handler `open()` already registered, which actually
      // fulfills the request — `route.continue()` would send it to the real network instead
      await route.fallback();
    });

    await page.getByTestId('wf-editor-save').click();

    await expect.poll(() => putBody).not.toBeNull();
    expect(putBody!.path).toBe(SPEC_FILE);
    expect(putBody!.content).toBe(NEW_CONTENT);
    await expect(page.getByTestId('wf-editor')).toHaveCount(0);
    await expect(reader(page).getByTestId('file-reader')).toContainText('edited by the operator.');
  });

  test('stories.yaml opens read-only with the planned line, no Edit behind "⋯"', async ({
    page,
  }) => {
    await open(page);

    await fileLink(page, 'stories.yaml').click();

    await expect(page.getByTestId('artifacts-readonly')).toHaveText(
      `planned at ${PLAN_REF} — start a new run to change the list`,
    );
    await reader(page).getByRole('button', { name: '⋯' }).click();
    await expect(reader(page).getByRole('menuitem', { name: 'Edit' })).toHaveCount(0);
    await expect(reader(page).getByRole('menu')).toHaveText('No action on this file.');
  });

  test('a slow response for an earlier file never overwrites a newer one (the staleness guard)', async ({
    page,
  }) => {
    await open(page);
    await page.route(
      `**/api/runs/${RUN_ID}/files?path=${encodeURIComponent(SPEC_FILE)}`,
      async (route: Route) => {
        // the first click's own response, deliberately slow — it must land after the second
        // click's response and still not overwrite what the second click asked for
        await new Promise((resolve) => setTimeout(resolve, 300));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            path: SPEC_FILE,
            content: SPEC_CONTENT,
            size: SPEC_CONTENT.length,
            mtime: 0,
          }),
        });
      },
    );

    await fileLink(page, 'SPEC').click();
    await fileLink(page, 'stories.yaml').click();

    await expect(page.getByTestId('artifacts-readonly')).toHaveText(
      `planned at ${PLAN_REF} — start a new run to change the list`,
    );
    // holds after the slow SPEC.md response has had time to land
    await page.waitForTimeout(400);
    await expect(page.getByTestId('artifacts-readonly')).toHaveText(
      `planned at ${PLAN_REF} — start a new run to change the list`,
    );
    await expect(reader(page).getByTestId('file-reader')).not.toContainText('Gates spec');
  });
});
