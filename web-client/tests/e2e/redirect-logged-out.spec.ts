import { expect, test, type Page } from '@playwright/test';

import { ORCHESTRATOR_TOKEN } from './config';
import { KNOWN, mockRun, OLD } from './redirect-fixture';
import { NO_SESSION } from './session';

/**
 * A beta.7 run address opened logged out reaches the same run after the login
 * (orchestrator-ui-rebuild story 2-7, AC6, AC10, AC12; ARCHITECTURE.md UI-4 "Logged out").
 */
test.use({ storageState: NO_SESSION });

async function logIn(page: Page): Promise<void> {
  await page.getByTestId('login-token').fill(ORCHESTRATOR_TOKEN);
  await page.getByTestId('login-submit').click();
}

test('the guard answers 302 to the login screen with the address as next', async ({ request }) => {
  const response = await request.get(OLD, { maxRedirects: 0 });
  expect(response.status()).toBe(302);
  expect(response.headers()['location']).toBe(`/login?next=%2Fworkflows%2F${KNOWN}`);
});

test('logging in lands on /runs/{id}', async ({ page }) => {
  await mockRun(page);
  await page.goto(OLD);
  await expect(page).toHaveURL(/\/login\?next=/);
  await logIn(page);
  await expect(page).toHaveURL(new RegExp(`/runs/${KNOWN}$`));
  await expect(page.getByTestId('run-page')).toBeVisible();
});

test('fragment survives login', async ({ page }) => {
  await mockRun(page);
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.goto(`${OLD}#step-7`);
  await expect(page).toHaveURL(/\/login\?next=.*#step-7$/);
  await logIn(page);
  await expect(page).toHaveURL(new RegExp(`/runs/${KNOWN}#step-7$`));
  await expect(page.getByRole('tab', { name: 'Steps', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('[data-testid="wf-steps"] [data-marked="true"]')).toHaveCount(1);
});

test('a next on another origin goes to /', async ({ page }) => {
  await page.goto('/login?next=//evil.example');
  await logIn(page);
  await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:\d+\/$/);
});
