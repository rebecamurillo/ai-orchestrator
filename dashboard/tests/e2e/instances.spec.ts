/**
 * The Instances page in a browser, on the built server against stub instances (epic 2, CAP-3,
 * CAP-5; stories 2.5, 2.6; PRD AC-2, AC-3, AC-4, P-1, P-2).
 */
import { type Page, expect, test } from '@playwright/test';

import { GARDEN_POLL_SECONDS, READ_TOKEN, WRITE_TOKEN, instanceUrl } from './config';
import { clearRegistry, clearStubLog, logIn, register, setInstanceDown } from './garden';

test.beforeEach(async ({ page }) => {
  await logIn(page.request);
  await clearRegistry(page.request);
  await setInstanceDown(page.request, 'flaky', false);
  await clearStubLog(page.request);
});

async function fillAdd(page: Page, name: string, scenario: string, token: string): Promise<void> {
  await page.getByLabel('Name shown in Garden').fill(name);
  await page.getByLabel('API address').fill(instanceUrl(scenario));
  await page.getByLabel('Web address').fill(`http://127.0.0.1:4999/${name}`);
  await page.getByLabel('Read-only token').fill(token);
  await page.getByRole('button', { name: 'Add and read' }).click();
}

const row = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name });

test('an empty registry says so and offers Add', async ({ page }) => {
  await page.goto('/instances');

  await expect(
    page.getByText(
      `Garden reads each one every ${GARDEN_POLL_SECONDS} s and changes nothing on it.`,
    ),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No instance registered' })).toBeVisible();
  await expect(
    page.getByText(
      'Garden draws one garden per project from the orchestrator instances it can read.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add an instance' })).toBeVisible();
});

test('Add and read registers a connected instance and never shows its token', async ({ page }) => {
  await page.goto('/instances');
  await page.getByRole('button', { name: 'Add an instance' }).click();
  await expect(page.getByText('Stored encrypted and never shown again.')).toBeVisible();
  await fillAdd(page, 'east', 'connected', READ_TOKEN);

  const east = row(page, 'east');
  await expect(east).toContainText('connected · 1.0.0-beta.14');
  await expect(east).toContainText('serves “served-east”');
  await expect(east).toContainText('saved');
  await expect(page.getByRole('button', { name: 'Add and read' })).toHaveCount(0);

  await page.reload();
  await expect(row(page, 'east')).toContainText('connected · 1.0.0-beta.14');
  expect(await page.content()).not.toContain(READ_TOKEN);
});

test('each refused registration names its field and adds nothing', async ({ page }) => {
  await page.goto('/instances');
  await page.getByRole('button', { name: 'Add an instance' }).click();

  const cases = [
    ['connected', WRITE_TOKEN, 'This token can change the instance. Use its read-only token.'],
    ['connected', 'some-other-token', 'The instance refused this token.'],
    ['unconfirmed', READ_TOKEN, 'Garden could not confirm this token is read-only.'],
    ['silent', READ_TOKEN, 'No answer from this address.'],
    ['old', READ_TOKEN, 'This instance runs 0.9.0, too old for Garden. Upgrade it to connect.'],
  ] as const;
  for (const [scenario, token, line] of cases) {
    await fillAdd(page, 'east', scenario, token);
    await expect(page.getByRole('alert')).toHaveText(line);
    // the token leaves the form after every write, whatever its outcome
    await expect(page.getByLabel('Read-only token')).toHaveValue('');
    await expect(page.getByRole('table')).toHaveCount(0);
  }
  expect(await page.content()).not.toContain(WRITE_TOKEN);
});

test('Edit keeps the saved token and asks again only when the API address changes', async ({
  page,
}) => {
  expect((await register(page.request, 'east')).status()).toBe(201);
  await page.goto('/instances');
  await expect(row(page, 'east')).toContainText('connected');

  await row(page, 'east').getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByLabel('Read-only token')).toHaveValue('');
  await expect(page.getByLabel('Read-only token')).toHaveAttribute(
    'placeholder',
    'saved — paste a new one to replace it',
  );

  // another address with no token: refused in the page, before any request
  await page.getByLabel('API address').fill(instanceUrl('flaky'));
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Paste the read-only token again: the API address changed.',
  );

  // a trailing slash is the same address: the saved token is used server side
  await page.getByLabel('API address').fill(`${instanceUrl('connected')}/`);
  await page.getByLabel('Name shown in Garden').fill('east-renamed');
  await page.getByLabel('Web address').fill('http://127.0.0.1:4999/renamed');
  await page.getByRole('button', { name: 'Save' }).click();

  const renamed = row(page, 'east-renamed');
  await expect(renamed).toContainText('http://127.0.0.1:4999/renamed');
  await expect(renamed).toContainText('connected · 1.0.0-beta.14');
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
});

test('Remove names the instance, Keep keeps it, and confirming removes it', async ({ page }) => {
  expect((await register(page.request, 'east')).status()).toBe(201);
  await page.goto('/instances');

  await row(page, 'east').getByRole('button', { name: 'Remove…' }).click();
  await expect(page.getByText('Remove east from Garden?')).toBeVisible();
  await expect(page.getByText('The instance itself is not changed.')).toBeVisible();
  await page.getByRole('button', { name: 'Keep' }).click();
  await expect(page.getByText('Remove east from Garden?')).toHaveCount(0);
  await expect(row(page, 'east')).toBeVisible();

  await row(page, 'east').getByRole('button', { name: 'Remove…' }).click();
  await page.getByRole('button', { name: 'Remove east' }).click();
  await expect(page.getByRole('heading', { name: 'No instance registered' })).toBeVisible();
});

test('an instance turns not answering after missed reads and comes back connected', async ({
  page,
}) => {
  expect((await register(page.request, 'flaky-east', 'flaky')).status()).toBe(201);
  await page.goto('/instances');
  const flaky = row(page, 'flaky-east');
  await expect(flaky).toContainText('connected · 1.0.0-beta.14');

  await setInstanceDown(page.request, 'flaky', true);
  // two misses at a 1 s poll interval
  await expect(flaky).toContainText('not answering', { timeout: 10_000 });

  await setInstanceDown(page.request, 'flaky', false);
  await expect(flaky).toContainText('connected · 1.0.0-beta.14', { timeout: 10_000 });
});
