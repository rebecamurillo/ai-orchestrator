/**
 * Only the Garden token opens Garden (epic 2, CAP-2; story 2.2; PRD AC-1), on the built server.
 */
import { expect, test } from '@playwright/test';

import { GARDEN_TOKEN } from './config';

test('without a session every page leads to the login form and nothing else', async ({ page }) => {
  await page.goto('/instances');

  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Log in to Garden' })).toBeVisible();
  await expect(
    page.getByText('Paste the Garden token. Everyone who views Garden uses the same one.'),
  ).toBeVisible();
  await expect(page.getByLabel('Garden token')).toHaveAttribute('type', 'password');
  await expect(page.getByRole('link', { name: 'Instances' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Log out' })).toHaveCount(0);
});

test('a wrong token is refused on the page and opens no session', async ({ page, context }) => {
  await page.goto('/login');
  await page.getByLabel('Garden token').fill('not-the-garden-token');
  await page.getByRole('button', { name: 'Log in' }).click();

  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('alert')).toHaveText('Token not accepted.');
  expect((await context.cookies()).map((cookie) => cookie.name)).not.toContain('garden_session');

  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
});

test('the Garden token opens a strict, HttpOnly session and Log out ends it', async ({
  page,
  context,
}) => {
  await page.goto('/login');
  await page.getByLabel('Garden token').fill(GARDEN_TOKEN);
  await page.getByRole('button', { name: 'Log in' }).click();

  await expect(page).toHaveURL(/\/$/);
  const session = (await context.cookies()).find((cookie) => cookie.name === 'garden_session');
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe('Strict');
  expect(session?.value).not.toContain(GARDEN_TOKEN);

  await page.goto('/instances');
  await expect(page.getByRole('heading', { name: 'Instances', level: 1 })).toBeVisible();

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/instances');
  await expect(page).toHaveURL(/\/login$/);
});
