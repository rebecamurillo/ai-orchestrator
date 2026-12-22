/**
 * The demo, end to end (SPEC CAP-7; EXPERIENCE.md § 10; story 3.10): three instances
 * registered, the map read, a card on each kind of gardener, W to the waiting one, one instance
 * silenced and brought back. Assertions read the DOM only, never the canvas (G-8).
 */
import { readFile, writeFile } from 'node:fs/promises';

import { type Page, expect, test } from '@playwright/test';

import { seal } from '../../src/lib/crypto';
import { registryPath } from '../../src/lib/registry';
import { GARDEN_SECRET_KEY, READ_TOKEN, STUB_URL } from './config';
import { clearRegistry, logIn, setInstanceDown } from './garden';

const WEB = 'http://127.0.0.1:4999';
const WAITING_RUN = '019b4a10-0000-7000-8000-00000000b201';
// a's and b's districts come back within a few one-second polls
const POLLS = { timeout: 10_000 };

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  await setInstanceDown(request, 'b', false);
});

test.afterAll(async ({ request }) => {
  await setInstanceDown(request, 'b', false);
});

async function addAndRead(page: Page, name: string): Promise<void> {
  await page.getByLabel('Name shown in Garden').fill(name);
  await page.getByLabel('API address').fill(`${STUB_URL}/${name}`);
  await page.getByLabel('Web address').fill(`${WEB}/${name}`);
  await page.getByLabel('Read-only token').fill(READ_TOKEN);
  await page.getByRole('button', { name: 'Add and read' }).click();
}

async function registerByFixture(name: string): Promise<void> {
  const path = registryPath(process.env.GARDEN_E2E_DATA_DIR ?? '');
  const entries = JSON.parse(await readFile(path, 'utf8')) as unknown[];
  entries.push({
    id: '019b4a10-0000-7000-8000-00000000c001',
    name,
    api_url: `${STUB_URL}/${name}`,
    web_url: `${WEB}/${name}`,
    token_enc: seal(READ_TOKEN, Buffer.from(GARDEN_SECRET_KEY, 'base64')),
  });
  await writeFile(path, JSON.stringify(entries, null, 2));
}

test('the demo walk', async ({ page }) => {
  await logIn(page.request);
  await clearRegistry(page.request);

  // 1. a and b register through Add and read; c is refused as too old and nothing is saved
  await page.goto('/instances');
  await page.getByRole('button', { name: 'Add an instance' }).click();
  await addAndRead(page, 'a');
  await expect(page.getByRole('row').filter({ hasText: 'studio' })).toContainText(
    'connected · 1.0.0-beta.14',
  );
  await page.getByRole('button', { name: 'Add an instance' }).click();
  await addAndRead(page, 'b');
  await expect(page.getByRole('row').filter({ hasText: 'client-north' })).toContainText(
    'connected · 1.0.0-beta.14',
  );
  await page.getByRole('button', { name: 'Add an instance' }).click();
  await addAndRead(page, 'c');
  await expect(page.getByRole('alert')).toHaveText(
    'This instance runs 0.9.0, too old for Garden. Upgrade it to connect.',
  );
  await expect(page.getByRole('row')).toHaveCount(3);

  // 2. c is registered by a sealed fixture entry, as an older registry would hold it
  await registerByFixture('c');

  // 3. the map: a's and b's districts, c's too-old sign
  await page.goto('/');
  const map = page.getByRole('region', { name: 'Garden map' });
  const labels = map.getByTestId('labels');
  await expect(labels.getByText('ai-orchestrator', { exact: true })).toBeVisible(POLLS);
  await expect(labels.getByText('my-family-app', { exact: true })).toBeVisible(POLLS);
  await expect(map.getByRole('note', { name: 'c' })).toContainText(
    'version too old, upgrade to connect',
    POLLS,
  );

  // 4. the running gardener's card carries its cost
  const card = page.getByRole('dialog');
  await map.getByRole('button', { name: /^dev · story 2\.3 · running/ }).hover();
  await expect(card).toContainText('running');
  await expect(card).toContainText('claude-opus-5-5');
  await expect(card).toContainText('$6.40');

  // 5. the dashed plot's gardener has no recorded cost
  await page.mouse.move(0, 0);
  await expect(card).toHaveCount(0, POLLS);
  await map.getByRole('button', { name: /^fix · running/ }).hover();
  await expect(card.locator('dt', { hasText: 'Run cost so far' }).locator('+ dd')).toHaveText(
    'not recorded',
  );
  await page.mouse.move(0, 0);
  await expect(card).toHaveCount(0, POLLS);

  // 6. W pins the waiting gardener's card, with its reason and the step's address
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.press('w');
  await expect(card).toHaveAttribute('data-pinned', 'true');
  await expect(card).toContainText('waiting on you');
  await expect(card).toContainText('Why it stopped');
  await expect(card).toContainText('checkpoint: approve the plan');
  const open = card.getByRole('link', { name: /Open in orchestrator/ });
  await expect(open).toHaveAttribute(
    'href',
    `${WEB}/b/runs/${WAITING_RUN}/steps/plan%5B0%5D%2Freview`,
  );
  await expect(open).toHaveAttribute('target', '_blank');
  await page.keyboard.press('Escape');

  // 7. b stops answering: after two missed reads its sign says so, a keeps reading
  await setInstanceDown(page.request, 'b', true);
  await expect(map.getByRole('note', { name: 'b' })).toContainText('not answering', POLLS);
  await expect(labels.getByText('ai-orchestrator', { exact: true })).toBeVisible();
  await expect(map.getByRole('button', { name: /^dev · story 2\.3 · running/ })).toHaveCount(1);

  // 8. b answers again: its district returns and its sign goes
  await setInstanceDown(page.request, 'b', false);
  await expect(labels.getByText('my-family-app', { exact: true })).toBeVisible(POLLS);
  await expect(map.getByRole('note', { name: 'b' })).toHaveCount(0, POLLS);
});
