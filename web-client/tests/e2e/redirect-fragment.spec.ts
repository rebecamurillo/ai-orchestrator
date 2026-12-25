import { expect, test } from '@playwright/test';

import { KNOWN, mockRun, OLD } from './redirect-fixture';

/**
 * `/workflows/{id}#step-7`: the browser keeps the fragment across the 308, and the run page
 * opens Steps with the row of seq 7 marked (orchestrator-ui-rebuild story 2-7, AC5;
 * ARCHITECTURE.md UI-4).
 */

test.use({ viewport: { width: 1440, height: 860 } });

test('#step-7 opens Steps with the row of seq 7 marked', async ({ page }) => {
  await mockRun(page);
  await page.goto(`${OLD}#step-7`);
  await expect(page).toHaveURL(new RegExp(`/runs/${KNOWN}#step-7$`));
  await expect(page.getByRole('tab', { name: 'Steps', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const marked = page.locator('[data-testid="wf-steps"] [data-marked="true"]');
  await expect(marked).toHaveCount(1);
  await expect(marked).toBeInViewport();
});
