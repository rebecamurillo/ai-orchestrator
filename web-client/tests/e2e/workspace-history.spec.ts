import { expect, test } from '@playwright/test';

const BUILD_STOP = '0193a000-0000-7000-8000-0000000000f4';

/** orchestrator-ui-rebuild 3-3 (AC8): the map's History reads the initiative history read and
 * shows its rows in served order, newest first. */
test('history read from the stub', async ({ page }) => {
  await page.goto(`/initiatives/${BUILD_STOP}`);
  const history = page.getByTestId('ws-map-history');
  await expect(history).toHaveText('History (4)');
  await history.click();
  const rows = page.getByTestId('ws-history').locator('tbody tr');
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText('workflow 2 · build');
  await expect(rows.last()).toContainText('workflow 1 · spec');
  await expect(page.getByTestId('ws-history')).toContainText('newest first · 4 shown of 4');
});
