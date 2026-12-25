import type { Page } from '@playwright/test';

/**
 * The rail reads `GET /api/initiatives` with no query on every page, and the stub's default
 * list holds one initiative waiting, so the rail shows a waiting line everywhere. A test whose
 * subject is "nothing waits" answers that one read with nothing waiting. The Initiatives
 * island always sends `?filter=`, which this exact URL does not match.
 */
export async function quietRail(page: Page): Promise<void> {
  await page.route(/\/api\/initiatives$/, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: {
            columns: [],
            counts: { ongoing: 0, need_you: 0, cancelled: 0, oldest_wait_at: null },
            items: [],
            next_cursor: null,
          },
        })
      : route.fallback(),
  );
}
