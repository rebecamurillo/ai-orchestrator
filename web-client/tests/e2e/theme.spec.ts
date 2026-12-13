import { expect, test, type Page } from '@playwright/test';

/**
 * The theme control and the per-browser theme (SPEC CAP-3, UI-5, AC-1.3): chosen once in the
 * rail, applied at once, kept across reloads and pages, and a first visit follows the
 * computer. `body` is what paints `--color-bg` (base.css).
 */

const LIGHT_BG = 'rgb(245, 246, 246)';
const DARK_BG = 'rgb(11, 13, 14)';
const ACCENT = 'rgb(127, 212, 193)';

const html = (page: Page) => page.locator('html');
const ground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const themeGroup = (page: Page) => page.getByRole('group', { name: 'Theme' });

test('choosing Light applies at once and survives reload, on / and on /initiatives', async ({
  page,
}) => {
  await page.goto('/');
  await expect(html(page)).toHaveAttribute('data-theme', 'system');
  await expect(themeGroup(page)).toBeVisible();

  await themeGroup(page).getByText('Light', { exact: true }).click();
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  expect(await ground(page)).toBe(LIGHT_BG);

  await page.reload();
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('radio', { name: 'Light' })).toBeChecked();
  expect(await ground(page)).toBe(LIGHT_BG);

  await page.goto('/initiatives');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  expect(await ground(page)).toBe(LIGHT_BG);
});

test.describe('under a light computer setting', () => {
  test.use({ colorScheme: 'light' });

  test('a first visit follows the computer', async ({ page }) => {
    await page.goto('/');

    await expect(html(page)).toHaveAttribute('data-theme', 'system');
    await expect(page.getByRole('radio', { name: 'System' })).toBeChecked();
    expect(await ground(page)).toBe(LIGHT_BG);
  });

  test('choosing Dark wins over the computer, after reload too', async ({ page }) => {
    await page.goto('/');

    await themeGroup(page).getByText('Dark', { exact: true }).click();
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');

    await page.reload();
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    expect(await ground(page)).toBe(DARK_BG);
  });
});

test('the control is keyboard operable and shows the accent ring on the focused option', async ({
  page,
}) => {
  await page.goto('/');

  await page.getByTestId('nav-templates').focus();
  await page.keyboard.press('Tab');
  const system = page.getByRole('radio', { name: 'System' });
  await expect(system).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  const dark = page.getByRole('radio', { name: 'Dark' });
  await expect(dark).toBeFocused();
  await expect(dark).toBeChecked();
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');

  const label = themeGroup(page).locator('label', { has: dark });
  await expect(label).toHaveCSS('outline-color', ACCENT);
  await expect(label).toHaveCSS('outline-style', 'solid');
  await expect(label).toHaveCSS('outline-width', '1px');
  await expect(label).toHaveCSS('outline-offset', '1px');
});
