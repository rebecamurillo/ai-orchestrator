/**
 * The garden map in a browser beyond the demo walk (epic 3, SPEC CAP-3, CAP-5, CAP-6): the
 * empty map, the header readout and health popover, the Agents list and Esc, the token-refused
 * sign, and day and night following the computer. Assertions read the DOM only (G-8).
 */
import { readFile, writeFile } from 'node:fs/promises';

import { type APIRequestContext, type Page, expect, test } from '@playwright/test';

import { seal } from '../../src/lib/crypto';
import { registryPath } from '../../src/lib/registry';
import { GARDEN_SECRET_KEY, READ_TOKEN, STUB_URL } from './config';
import { SAME_ORIGIN, clearRegistry, logIn, setInstanceDown } from './garden';

const WEB = 'http://127.0.0.1:4999';
const POLLS = { timeout: 10_000 };
const RUNNING = /^dev · story 2\.3 · running — ai-orchestrator — show details$/;
const WAITING = /^Review the plan · waiting on you — my-family-app — show details$/;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  await setInstanceDown(request, 'b', false);
});

async function registerDemo(request: APIRequestContext, name: 'a' | 'b'): Promise<void> {
  const response = await request.post('/api/instances', {
    headers: SAME_ORIGIN,
    data: { name, api_url: `${STUB_URL}/${name}`, web_url: `${WEB}/${name}`, token: READ_TOKEN },
  });
  expect(response.ok()).toBe(true);
}

/** Appends a registry entry whose sealed token the instance does not accept. */
async function registerWithRefusedToken(name: string, instance: 'a' | 'b'): Promise<void> {
  const path = registryPath(process.env.GARDEN_E2E_DATA_DIR ?? '');
  const entries = JSON.parse(await readFile(path, 'utf8')) as unknown[];
  entries.push({
    id: '019b4a10-0000-7000-8000-00000000d001',
    name,
    api_url: `${STUB_URL}/${instance}`,
    web_url: `${WEB}/${instance}`,
    token_enc: seal('e2e-token-the-instance-refuses', Buffer.from(GARDEN_SECRET_KEY, 'base64')),
  });
  await writeFile(path, JSON.stringify(entries, null, 2));
}

async function openMapWithAAndB(page: Page) {
  await logIn(page.request);
  await clearRegistry(page.request);
  await registerDemo(page.request, 'a');
  await registerDemo(page.request, 'b');
  await page.goto('/');
  const map = page.getByRole('region', { name: 'Garden map' });
  await expect(map.getByRole('button', { name: WAITING })).toHaveCount(1, POLLS);
  await expect(map.getByRole('button', { name: RUNNING })).toHaveCount(1, POLLS);
  return map;
}

test('with no instance registered the map says so and links to Instances', async ({ page }) => {
  await logIn(page.request);
  await clearRegistry(page.request);

  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'No instance registered' })).toBeVisible(POLLS);
  await expect(
    page.getByText('Register an instance with its addresses and a read-only token', {
      exact: false,
    }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add an instance' })).toHaveAttribute(
    'href',
    '/instances',
  );
  await expect(page.getByRole('region', { name: 'Garden map' })).toHaveCount(0);
});

test('the header counts running and waiting, and the health popover lists every instance', async ({
  page,
}) => {
  const map = await openMapWithAAndB(page);
  const header = page.locator('header');

  await expect(header).toContainText('2 running', POLLS);
  await expect(header.getByRole('button', { name: /1 waiting on you/ })).toBeVisible();
  await expect(header.getByRole('button', { name: /2 of 2 instances connected/ })).toBeVisible();

  await header.getByRole('button', { name: /2 of 2 instances connected/ }).click();
  const popover = page.getByRole('dialog', { name: 'Instance health' });
  await expect(popover.getByRole('row')).toHaveCount(2);
  const rowA = popover.getByRole('row').filter({ hasText: 'serves “studio”' });
  await expect(rowA).toContainText('connected');
  await expect(rowA).toContainText('1.0.0-beta.14');
  await expect(rowA).toContainText(/read \d+ s ago/);
  await expect(popover.getByRole('row').filter({ hasText: 'serves “client-north”' })).toHaveCount(
    1,
  );
  await expect(popover.getByRole('link', { name: 'Instances ›' })).toHaveAttribute(
    'href',
    '/instances',
  );

  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);

  // the waiting part of the readout is the W button: it pins the waiting card
  await header.getByRole('button', { name: /1 waiting on you/ }).click();
  const card = map.getByRole('dialog');
  await expect(card).toHaveAttribute('data-pinned', 'true');
  await expect(card).toContainText('checkpoint: approve the plan');
});

test('L opens the Agents list waiting first; a row pins its card; Esc closes card, then list', async ({
  page,
}) => {
  const map = await openMapWithAAndB(page);
  const agentsButton = map.getByRole('button', { name: 'Agents (L)' });
  await expect(agentsButton).toHaveAttribute('aria-expanded', 'false');

  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.press('l');
  const list = map.getByRole('navigation', { name: 'Agents on the map' });
  await expect(list).toBeVisible();
  await expect(agentsButton).toHaveAttribute('aria-expanded', 'true');
  await expect(list.getByRole('heading')).toHaveText('Agents on the map (3)');
  const rows = list.getByRole('button');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('waiting on you');
  await expect(rows.first()).toContainText('my-family-app');

  await rows.first().press('Enter');
  const card = map.getByRole('dialog');
  await expect(card).toHaveAttribute('data-pinned', 'true');
  await expect(card).toContainText('Why it stopped');

  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(map.getByRole('button', { name: WAITING })).toBeFocused();
  await expect(list).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(agentsButton).toHaveAttribute('aria-expanded', 'false');
});

test('the map draws with WebGL: controls and labels, no notice, no instance token', async ({
  page,
}) => {
  const map = await openMapWithAAndB(page);

  await expect(map.getByRole('button', { name: 'Zoom in' })).toBeVisible();
  await expect(map.getByRole('button', { name: 'Zoom out' })).toBeVisible();
  await expect(map.getByRole('button', { name: 'Fit all' })).toBeVisible();
  await expect(map.getByText('This browser cannot draw the 3D map.')).toHaveCount(0);
  await expect(map.locator('canvas')).toHaveCount(1, POLLS);

  // the camera controls leave every label in the DOM layer
  await map.getByRole('button', { name: 'Zoom out' }).click();
  await map.getByRole('button', { name: 'Fit all' }).click();
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.press('0');
  await expect(map.getByRole('button', { name: WAITING })).toHaveCount(1);

  expect(await page.content()).not.toContain(READ_TOKEN);
});

test('an instance that refuses the saved token shows its sign, chip and cause', async ({
  page,
}) => {
  await logIn(page.request);
  await clearRegistry(page.request);
  await registerDemo(page.request, 'b');
  await registerWithRefusedToken('north-old-token', 'a');

  await page.goto('/');
  const map = page.getByRole('region', { name: 'Garden map' });
  const sign = map.getByRole('note', { name: 'north-old-token' });
  await expect(sign).toContainText("north-old-token refused Garden's token", POLLS);
  await expect(sign).toContainText(
    'The instance answers, but not to the read-only token saved for it',
  );
  // zoomed out to Fit all the cause line hides and the next action stays (story 3.8)
  const cause = sign.getByText(`GET ${STUB_URL}/a/api/v1/overview — 401`, { exact: true });
  await expect(sign).toContainText('Create a new read-only token on the instance');
  const zoomIn = map.getByRole('button', { name: 'Zoom in' });
  await expect(async () => {
    if ((await cause.count()) === 0) await zoomIn.click();
    await expect(cause).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await expect(sign.getByRole('link', { name: 'Instances › north-old-token' })).toHaveAttribute(
    'href',
    '/instances',
  );

  // the closed island draws nothing of a's garden; b's stays
  await expect(map.getByRole('button', { name: RUNNING })).toHaveCount(0);
  await expect(map.getByRole('button', { name: WAITING })).toHaveCount(1, POLLS);
  await expect(
    page.locator('header').getByRole('button', { name: /north-old-token\s+token refused/ }),
  ).toBeVisible();
});

test('day and night follow the computer without a reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const map = await openMapWithAAndB(page);
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  expect(await background()).toBe('rgb(14, 23, 34)');

  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(background).toBe('rgb(244, 241, 234)');
  // the same page, still drawing its labels
  await expect(map.getByRole('button', { name: WAITING })).toHaveCount(1);
});
