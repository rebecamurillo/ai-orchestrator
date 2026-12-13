import { expect, test, type Page } from '@playwright/test';

/**
 * Epic orchestrator-ui-rebuild 1 (UI foundation), end to end across its stories: the shared
 * shell's counts and links (story 4), its failure and stale readings (story 4), and the
 * per-browser theme across tabs and pages (story 3). The two counts reads are mocked with
 * `page.route()`; the stub backend answers everything else.
 */

const BOARD_COUNTS = { running: 3, queued: 1, needs_you: 2 };
const EMPTY_COLUMNS = { queued: [], running: [], needs_you: [], done: [], failed: [] };

async function mockBoardCounts(page: Page, generatedAt: () => string): Promise<void> {
  await page.route('**/api/runs?view=board*', (route) =>
    route.fulfill({
      json: { columns: EMPTY_COLUMNS, counts: BOARD_COUNTS, generated_at: generatedAt() },
    }),
  );
}

async function mockInitiativeCounts(page: Page): Promise<void> {
  await page.route(/\/api\/initiatives$/, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: {
            columns: [],
            counts: { ongoing: 4, need_you: 1, cancelled: 0, oldest_wait_at: null },
            items: [],
            next_cursor: null,
          },
        })
      : route.fallback(),
  );
}

async function readout(page: Page): Promise<string> {
  const text = await page.getByTestId('footer-readout').textContent();
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

test.describe('the shared shell reads both counts as given', () => {
  test('rail and readout show the read figures on the Queue page', async ({ page }) => {
    await mockBoardCounts(page, () => new Date().toISOString());
    await mockInitiativeCounts(page);
    await page.goto('/runs');

    await expect(page.getByTestId('nav-initiatives-count')).toHaveText('4');
    await expect(page.getByTestId('nav-initiatives-waiting').locator('[data-role="n"]')).toHaveText(
      '1',
    );
    await expect(page.getByTestId('nav-runs-count')).toHaveText('3');
    await expect(page.getByTestId('nav-runs-waiting').locator('[data-role="n"]')).toHaveText('2');
    await expect
      .poll(() => readout(page))
      .toContain('3 running · 1 queued · 2 waiting on you · updated');
  });

  test('the Initiatives waiting line opens the board filtered on Waiting on you', async ({
    page,
  }) => {
    await mockBoardCounts(page, () => new Date().toISOString());
    await mockInitiativeCounts(page);
    await page.goto('/metrics');

    const waiting = page.getByTestId('nav-initiatives-waiting');
    await expect(waiting).toBeVisible();
    await waiting.click();

    await expect(page).toHaveURL(/\/initiatives\?filter=needs_you$/);
    await expect(
      page
        .getByTestId('initiatives-filter')
        .getByRole('button', { name: 'Waiting on you', exact: true }),
    ).toHaveAttribute('aria-current', 'true');
  });

  test('a failed Runs read shows its sentence and keeps the page', async ({ page }) => {
    await page.route('**/api/runs?view=board*', (route) => route.fulfill({ status: 503 }));
    await mockInitiativeCounts(page);
    await page.goto('/projects');

    await expect(page.getByTestId('rail-runs-error')).toContainText(
      /^Runs counts could not be read\. The orchestrator answered 503 at \d\d:\d\d\.$/,
    );
    await expect(page.getByTestId('rail-initiatives-error')).toBeHidden();
    await expect(page.getByTestId('nav-initiatives-count')).toHaveText('4');
    await expect(page.getByTestId('nav-projects')).toHaveAttribute('aria-current', 'page');
  });

  test('past 60 s without a successful read the readout says the instance is not answering', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-13T14:00:00Z') });
    let answer = true;
    await page.route('**/api/runs?view=board*', (route) =>
      answer
        ? route.fulfill({
            json: {
              columns: EMPTY_COLUMNS,
              counts: BOARD_COUNTS,
              generated_at: new Date('2026-12-13T14:00:00Z').toISOString(),
            },
          })
        : route.abort(),
    );
    await mockInitiativeCounts(page);
    await page.goto('/projects');

    await expect.poll(() => readout(page)).toContain('3 running · 1 queued · 2 waiting on you');
    const age = page.getByTestId('footer-readout').locator('[data-role="age"]');
    await expect(age).not.toHaveAttribute('data-stale', '');

    answer = false;
    await page.clock.runFor(61_000);

    await expect(age).toHaveAttribute('data-stale', '');
    await expect.poll(() => readout(page)).toMatch(/ — the instance is not answering$/);
  });
});

test.describe('the theme is one per browser', () => {
  test('Dark chosen in one tab applies in another tab under System, without reload', async ({
    context,
  }) => {
    const first = await context.newPage();
    const second = await context.newPage();
    await first.goto('/');
    await second.goto('/initiatives');
    await expect(second.locator('html')).toHaveAttribute('data-theme', 'system');

    await first.getByRole('group', { name: 'Theme' }).getByText('Dark', { exact: true }).click();
    await expect(first.locator('html')).toHaveAttribute('data-theme', 'dark');

    await expect(second.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(second.getByRole('radio', { name: 'Dark' })).toBeChecked();
  });

  test('Light chosen on the Queue page holds on Metrics, Projects and Templates', async ({
    page,
  }) => {
    await page.goto('/runs');
    await page.getByRole('group', { name: 'Theme' }).getByText('Light', { exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    for (const path of ['/metrics', '/projects', '/templates']) {
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(page.getByRole('radio', { name: 'Light' })).toBeChecked();
    }
  });
});
