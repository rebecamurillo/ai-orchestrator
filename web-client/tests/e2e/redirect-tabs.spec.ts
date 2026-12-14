import { expect, test, type Page } from '@playwright/test';

import { mockRun, OLD } from './redirect-fixture';

/**
 * The beta.7 `tab` values open the view they meant for that visit and never write
 * `orch.panel-tab` (orchestrator-ui-rebuild story 2-7, AC4, AC9; ARCHITECTURE.md UI-4, UI-5).
 */

const STORED = 'orch.panel-tab';
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const stored = (page: Page) => page.evaluate((key) => localStorage.getItem(key), STORED);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('orch.panel-tab', 'files');
      sessionStorage.setItem('seeded', '1');
    }
  });
});

async function seed(page: Page, value: string): Promise<void> {
  await page.goto('/login');
  await page.evaluate(([key, v]) => localStorage.setItem(key!, v!), [STORED, value]);
}

test('tab=steps opens Steps, tab=gate opens History, storage untouched', async ({ page }) => {
  await mockRun(page);
  await seed(page, 'now');
  expect(await stored(page)).toBe('now');

  await page.goto(`${OLD}?tab=steps`);
  await expect(tab(page, 'Steps')).toHaveAttribute('aria-selected', 'true');
  expect(await stored(page)).toBe('now');

  await page.goto(`${OLD}?tab=gate`);
  await expect(tab(page, 'History')).toHaveAttribute('aria-selected', 'true');
  expect(await stored(page)).toBe('now');
});

test('tab=session and unknown tab', async ({ page }) => {
  await mockRun(page);
  await seed(page, 'steps');

  await page.goto(`${OLD}?tab=session`);
  await expect(page).toHaveURL(/\?tab=now$/);
  await expect(tab(page, 'Now')).toHaveAttribute('aria-selected', 'true');
  expect(await stored(page)).toBe('steps');

  await page.goto(`${OLD}?tab=bogus&x=1`);
  await expect(page).toHaveURL(/\?x=1$/);
  // the default: the tab this browser last chose
  await expect(tab(page, 'Steps')).toHaveAttribute('aria-selected', 'true');
  expect(await stored(page)).toBe('steps');
});
