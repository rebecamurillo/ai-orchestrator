import { expect, test } from '@playwright/test';

import { runDetail } from '../fixtures/run-detail';
import { rewriteDetail, routeRun } from './workspace-fixtures';

/** Story 11.1 smoke: `/initiatives/{id}` shows the track, the strip and the current step.
 * Revised orchestrator-ui-rebuild 3-3, 2026-12-14: the steps are listed in the map. */
test('the Initiative page shows the workflow track and the steps strip', async ({ page }) => {
  await page.goto('/initiatives/0193a000-0000-7000-8000-0000000000f1');
  await expect(page.getByTestId('ini-workflows')).toBeVisible();
  await expect(page.getByTestId('ini-workflows').getByTestId('ws-steps-1')).toBeVisible();
  await expect(page.getByTestId('ini-step-ux')).toHaveAttribute('aria-current', 'step');
});

/* Story 11.2's "a sent message shows queued behind the running turn" is replaced by
 * `workspace-turn.spec.ts › "a spec turn is answered in Now on the initiative"`: the Composer is
 * gone, a turn is answered in the run body's Now (orchestrator-ui-rebuild 3-4, 2026-12-15). */

/** Story 11.3: a file of the initiative opens read-only.
 * Revised orchestrator-ui-rebuild 3-3, 2026-12-14: Files opens from the map into the main area.
 * Revised orchestrator-ui-rebuild 4-4, 2026-12-15: map › Files goes to F1 at
 * `/initiatives/{id}/files`; a file opens in the reader from its serving run, and "⋯" offers no
 * Edit for a run that does not wait on you. */
test('map › Files goes to the files address and a file opens read-only', async ({ page }) => {
  const id = '0193a000-0000-7000-8000-0000000000f1';
  const served = '0193a000-0000-7000-8000-0000000000c1';
  await rewriteDetail(page, id, (d) => {
    d.runs = [
      {
        id: served,
        workflow: 1,
        position: 0,
        round: 1,
        created_at: '2026-11-22T21:00:00Z',
        status: 'done',
        template_name: 'initiative-hub',
        template_version: 1,
        cost_usd: null,
        cost_partial_n: null,
        cost_partial_m: null,
        wall_clock_seconds: null,
      },
    ];
  });
  await routeRun(page, served, () => runDetail([], { run: { id: served, status: 'done' } }));
  await page.route(`**/api/runs/${served}/files?**`, (route) =>
    route.fulfill({
      json: { path: 'DESIGN.md', content: '# Design\n\nwarm colours\n', size: 1, mtime: 0 },
    }),
  );
  await page.goto(`/initiatives/${id}`);
  await page.getByTestId('ws-map-files').click();
  await expect(page).toHaveURL(new RegExp(`/initiatives/${id}/files$`));
  const tree = page.getByRole('tree', { name: 'Files' });
  await tree.getByRole('button', { name: /Planning · Spec workflow/ }).click();
  await tree.getByRole('link', { name: 'Design', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/initiatives/${id}/files/DESIGN.md$`));
  const view = page.getByTestId('initiative-file-view');
  await expect(view.getByTestId('file-reader')).toContainText('warm colours');
  await view.getByRole('button', { name: '⋯' }).click();
  await expect(view.getByRole('menuitem', { name: 'Edit' })).toHaveCount(0);
  await expect(view.getByRole('menu')).toHaveText('No action on this file.');
});

/** Story 11.4: the forced-start confirmation opens on Start now and Escape dismisses it. */
test('Start now opens its confirmation and Escape closes it', async ({ page }) => {
  await page.goto('/initiatives/0193a000-0000-7000-8000-0000000000f1');
  await page.getByTestId('ini-force-plan').click();
  await expect(page.getByRole('dialog')).toContainText('START PLAN NOW');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

/** Story 11.4: the cancel confirmation lists what is removed and closes once confirmed.
 * Revised orchestrator-ui-rebuild 3-2, 2026-12-14: the typed dialog (EXPERIENCE § 4.8, § 5). */
test('Cancel initiative lists four lines and confirms', async ({ page }) => {
  await page.goto('/initiatives/0193a000-0000-7000-8000-0000000000f1');
  await page.getByTestId('ini-cancel').click();
  const dialog = page.getByRole('dialog', { name: 'Cancel initiative' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('li')).toHaveCount(4);
  const confirm = page.getByTestId('ini-cancel-confirm');
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('type familio-dessin-v2 to confirm').fill('familio-dessin-v2');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

/** Story 11.5: a merge conflict states itself and takes a message on the merge step.
 * Revised orchestrator-ui-rebuild 3-2, 2026-12-14: the stop is said in the state block.
 * Revised orchestrator-ui-rebuild 3-4, 2026-12-15: the message box is gone; the merge run's
 * request is answered in the main area's run body. */
test('a merge conflict shows its banner and the message box', async ({ page }) => {
  const merge = '0193a000-0000-7000-8000-0000000000c2';
  await rewriteDetail(page, '0193a000-0000-7000-8000-0000000000f2', (d) => {
    Object.assign(d.workflows[0]!, { run_id: merge, status: 'needs_you' });
  });
  await routeRun(page, merge, () =>
    runDetail([], {
      run: { id: merge, status: 'needs_you', park_seq: 8 },
      alert: {
        token: 'BLK',
        reason: 'merge conflict · planning/decision-log.md',
        park_kind: 'merge_conflict',
        attribution: null,
      },
      admitted_signals: ['answer', 'retry', 'cancel'],
    }),
  );
  await page.goto('/initiatives/0193a000-0000-7000-8000-0000000000f2');
  await expect(page.getByTestId('ws-state')).toContainText(
    'merge conflict · planning/decision-log.md',
  );
  const request = page.getByTestId('ws-main').locator('#request');
  await expect(request).toBeVisible();
  await expect(request.locator('#request-asked')).toContainText('met a conflict');
});

/** Story 11.5: the missing-budget stop takes a number and starts the build.
 * Revised orchestrator-ui-rebuild 3-2, 2026-12-14: the stop is answered in the state block. */
test('the budget stop enables on a value and saves without an error', async ({ page }) => {
  await page.goto('/initiatives/0193a000-0000-7000-8000-0000000000f3?workflow=2');
  const set = page.getByTestId('ini-budget-set');
  await expect(set).toBeDisabled();
  await page.getByTestId('ini-budget').fill('60');
  await expect(set).toBeEnabled();
  await set.click();
  await expect(page.getByTestId('ws-state').getByRole('alert')).toHaveCount(0);
});

/** Story 11.6: a build stopped on verify is reopened on a spec step. */
test('a stopped build is reopened on a spec step', async ({ page }) => {
  await page.goto('/initiatives/0193a000-0000-7000-8000-0000000000f4?workflow=2');
  await page.getByTestId('ini-reopen').click();
  await page.getByLabel('1.4 tech · tech-lead').check();
  await page.getByTestId('ini-reopen-confirm').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
