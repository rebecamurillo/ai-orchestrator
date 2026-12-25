import { expect, test, type Page } from '@playwright/test';

/**
 * Epic 11 flows beyond the per-story smoke (`initiative-page.spec.ts`): the request bodies the
 * page sends, Escape as the non-destructive action, and the states that render no writing
 * control. States the stub backend does not serve are made by rewriting its detail answer in
 * the browser, so this file owns its fixtures.
 */
const SPEC_STOP = '0193a000-0000-7000-8000-0000000000f1';
const BUILD_STOP = '0193a000-0000-7000-8000-0000000000f4';
const SPEC_RUN = '0193a000-0000-7000-8000-0000000000c1';
const BUILD_RUN = '0193a000-0000-7000-8000-0000000000c4';

type Detail = Record<string, unknown> & {
  workflows: { steps: { id: string; turns: Record<string, unknown>[] }[] }[];
};

async function rewriteDetail(page: Page, id: string, edit: (d: Detail) => void): Promise<void> {
  await page.route(new RegExp(`/api/initiatives/${id}(\\?.*)?$`), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as Detail;
    edit(body);
    await route.fulfill({ response, json: body });
  });
}

/** Revised orchestrator-ui-rebuild 3-2, 2026-12-14: the workspace header and state block.
 * Revised orchestrator-ui-rebuild 3-3, 2026-12-14: the current step is marked in the map. */
test('the header and track read the current position', async ({ page }) => {
  await page.goto(`/initiatives/${SPEC_STOP}`);
  const crumb = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(crumb.getByRole('link', { name: 'Initiatives' })).toHaveAttribute(
    'href',
    '/initiatives',
  );
  await expect(page.getByTestId('initiative-page').getByRole('heading', { level: 1 })).toHaveText(
    'familio-dessin-v2',
  );
  await expect(page.getByTestId('ws-state')).toContainText('workflow 1 of 2 · spec —');
  await expect(page.getByTestId('ws-steps-1').getByTestId('ini-step-ux')).toHaveAttribute(
    'aria-current',
    'step',
  );
  await expect(page.getByTestId('ini-workflow-spec')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('ini-workflow-build').locator('[aria-current]')).toHaveCount(0);
});

/** Revised orchestrator-ui-rebuild 3-4, 2026-12-15: the Composer is gone from the main area;
 * selecting a past step marks it selected while the current step keeps its mark. */
test('a past step opens read-only and the current step keeps its mark', async ({ page }) => {
  await page.goto(`/initiatives/${SPEC_STOP}`);
  await expect(page.getByTestId('ws-main')).toBeVisible();
  await expect(page.getByTestId('ini-message')).toHaveCount(0);
  await page.getByTestId('ini-step-product').click();
  await expect(page.getByTestId('ini-step-product')).toHaveAttribute('data-selected', 'true');
  await expect(page.getByTestId('ini-step-product')).not.toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('ini-step-ux')).toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('ini-message')).toHaveCount(0);
});

/** Revised orchestrator-ui-rebuild 3-3, 2026-12-14: the map lists each workflow's steps.
 * Revised orchestrator-ui-rebuild 3-4, 2026-12-15: the run bar links the Run page and the main
 * area holds that run. */
test('?workflow=2 selects the auto workflow and links its Run page (story 7, 2026-12-14)', async ({
  page,
}) => {
  await page.goto(`/initiatives/${BUILD_STOP}?workflow=2`);
  await expect(page.getByTestId('ini-workflow-build')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('ws-steps-2')).toHaveCount(0);
  await expect(page.getByTestId('ws-steps-1')).toBeVisible();
  await expect(page.getByTestId('ws-open-run')).toHaveAttribute('href', `/runs/${BUILD_RUN}`);
  await expect(page.getByTestId('ws-main')).toHaveAttribute('data-run-id', BUILD_RUN);
});

test('Start now posts start-next with the parked Run sequence', async ({ page }) => {
  await page.goto(`/initiatives/${SPEC_STOP}`);
  await page.getByTestId('ini-force-plan').click();
  const posted = page.waitForRequest(
    (r) => r.method() === 'POST' && r.url().endsWith(`/api/initiatives/${SPEC_STOP}/start-next`),
  );
  await page.getByTestId('ini-force-confirm').click();
  expect((await posted).postDataJSON()).toEqual({ park_seq: 7 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

/** Revised orchestrator-ui-rebuild 3-2, 2026-12-14: the typed dialog, opened by ini-cancel. */
test('Escape on the cancel confirmation keeps the initiative', async ({ page }) => {
  const cancels: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/cancel')) cancels.push(r.url());
  });
  await page.goto(`/initiatives/${SPEC_STOP}`);
  await page.getByTestId('ini-cancel').click();
  await expect(page.getByRole('dialog', { name: 'Cancel initiative' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('ini-cancel')).toBeVisible();
  await expect(page.getByTestId('ini-cancel')).toBeFocused();
  expect(cancels).toEqual([]);
});

test('reopen posts the chosen step and the build stop as the reason', async ({ page }) => {
  await page.goto(`/initiatives/${BUILD_STOP}?workflow=2`);
  await page.getByTestId('ini-reopen').click();
  await page.getByLabel('1.4 tech · tech-lead').check();
  const posted = page.waitForRequest(
    (r) => r.method() === 'POST' && r.url().endsWith(`/api/initiatives/${BUILD_STOP}/reopen`),
  );
  await page.getByTestId('ini-reopen-confirm').click();
  const body = (await posted).postDataJSON() as { step: string; reason: string };
  expect(body.step).toBe('tech');
  expect(body.reason).toContain('verify failed: make test exited 2');
});

test('Escape on the reopen modal sends nothing', async ({ page }) => {
  const reopens: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/reopen')) reopens.push(r.url());
  });
  await page.goto(`/initiatives/${BUILD_STOP}?workflow=2`);
  await page.getByTestId('ini-reopen').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(reopens).toEqual([]);
});

/** Revised orchestrator-ui-rebuild 3-2, 2026-12-14: the stop and Restart step in the state block. */
test('a failed turn shows the red banner and Restart step retries the session', async ({
  page,
}) => {
  await rewriteDetail(page, SPEC_STOP, (d) => {
    Object.assign(d, { status: 'waiting for her', attention: 'blocked' });
    const ux = d.workflows[0].steps.find((s) => s.id === 'ux');
    const last = ux?.turns.at(-1);
    if (last) Object.assign(last, { status: 'failed', failure_reason: 'harness exited 1' });
  });
  await page.goto(`/initiatives/${SPEC_STOP}`);
  const block = page.getByTestId('ws-state');
  await expect(block).toContainText('harness exited 1');
  const posted = page.waitForRequest(
    (r) => r.method() === 'POST' && r.url().endsWith(`/api/runs/${SPEC_RUN}/session/retry`),
  );
  await block.getByTestId('ini-restart').click();
  await posted;
});

/** Revised orchestrator-ui-rebuild 3-2, 2026-12-14: the cancelled line is the state block's.
 * Revised orchestrator-ui-rebuild 3-3, 2026-12-14: no current-step mark in the map. */
test('a cancelled initiative renders no control that writes', async ({ page }) => {
  await rewriteDetail(page, SPEC_STOP, (d) => {
    Object.assign(d, { status: 'cancelled', cancelled_at: '2026-11-25T10:00:00Z' });
  });
  await page.goto(`/initiatives/${SPEC_STOP}`);
  await expect(page.getByTestId('ws-state')).toContainText('cancelled at ux');
  await expect(page.getByTestId('ini-step-ux')).not.toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('ini-cancel')).toHaveCount(0);
  await expect(page.getByTestId('ini-force-plan')).toHaveCount(0);
  await expect(page.getByTestId('ini-message')).toHaveCount(0);
});

/** Revised orchestrator-ui-rebuild 3-2, 2026-12-14: the merge date is the state block's. */
test('a done initiative reads its merge date and offers no cancel', async ({ page }) => {
  await rewriteDetail(page, SPEC_STOP, (d) => {
    Object.assign(d, { status: 'done', pr_merged_at: '2026-11-25T10:00:00Z' });
  });
  await page.goto(`/initiatives/${SPEC_STOP}`);
  const block = page.getByTestId('ws-state');
  await expect(block).toContainText('done · pull request merged 2026-11-25');
  await expect(page.getByTestId('ini-cancel')).toHaveCount(0);
  await expect(block.getByTestId('ini-restart')).toHaveCount(0);
  await expect(block.getByTestId('ini-budget')).toHaveCount(0);
  await expect(block.getByTestId('ini-reopen')).toHaveCount(0);
});

test('a refused detail read shows the failed fetch with a retry', async ({ page }) => {
  await page.route(new RegExp(`/api/initiatives/${SPEC_STOP}(\\?.*)?$`), (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/problem+json',
      body: JSON.stringify({ type: 'about:blank', title: 'not found', status: 404 }),
    }),
  );
  await page.goto(`/initiatives/${SPEC_STOP}`);
  await expect(page.getByTestId('fetch-failed')).toBeVisible();
  await expect(page.getByTestId('fetch-retry')).toBeVisible();
  await expect(page.getByTestId('initiative-page')).toHaveCount(0);
});
