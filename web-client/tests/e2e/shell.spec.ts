import { expect, test, type Page } from '@playwright/test';

import { quietRail } from './rail';
import { NO_SESSION } from './session';

/**
 * One shell wraps every route (UX-DR3), and every route renders as an empty readout before
 * its data exists. The unit tests check the components in isolation; this is the only place
 * the composed page is measured — computed styles in a real browser, which is the only way
 * "no amber or red pixel" can be asserted rather than asserted about.
 */

const ROUTES = [
  // orchestrator-ui-rebuild 1-4, 2026-12-13: "Workflows" reads "Runs", "Runs" reads "Queue"
  {
    path: '/',
    nav: 'nav-runs',
    title: 'RUNS',
    empty: 'board-empty',
    headline: 'NOTHING REGISTERED',
  },
  { path: '/runs', nav: 'nav-queue', title: 'QUEUE', empty: 'runs-empty', headline: 'NO RUNS' },
  {
    path: '/projects',
    nav: 'nav-projects',
    title: 'PROJECTS',
    empty: 'projects-empty',
    headline: 'NO PROJECTS',
  },
  {
    path: '/templates',
    nav: 'nav-templates',
    title: 'TEMPLATES',
    empty: 'templates-empty',
    headline: 'NO TEMPLATES',
  },
  {
    path: '/workflows/new',
    nav: 'nav-runs',
    title: 'NEW WORKFLOW',
    empty: 'newwf-empty',
    headline: 'NO TEMPLATE TO BIND',
  },
] as const;

/** Pages with no empty-state headline of their own: the rail is all this file measures there. */
const RAIL_ROUTES = [
  { path: '/initiatives', nav: 'nav-initiatives' },
  { path: '/initiatives/new', nav: 'nav-initiatives' },
  { path: '/initiatives/0193a000-0000-7000-8000-0000000000f1', nav: 'nav-initiatives' },
  { path: '/metrics', nav: 'nav-metrics' },
  { path: '/projects/new', nav: 'nav-projects' },
] as const;

const RAIL = [
  'nav-initiatives',
  'nav-runs',
  'nav-queue',
  'nav-metrics',
  'nav-projects',
  'nav-templates',
];

// orchestrator-ui-rebuild 1-4, 2026-12-13: the readout reads the stub's empty board live
const FOOTER = /^0 running · 0 queued · 0 waiting on you · updated \d+ s ago$/;

async function readoutText(page: Page): Promise<string> {
  const text = await page.getByTestId('footer-readout').textContent();
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/** The two hues that mean "this needs you" and "this failed", as the browser reports them. */
const AMBER = 'rgb(228, 179, 60)';
const RED = 'rgb(224, 82, 82)';
const ACCENT = 'rgb(127, 212, 193)';

/**
 * Every place a colour can reach a pixel: text, ground, a border that is actually drawn, an
 * outline that is actually drawn, a shadow, a background image, and the two pseudo-elements.
 * A border-color on a zero-width border paints nothing, so reading it would report colours
 * the operator cannot see — the default border-color is the element's own `color`.
 */
async function paintedColours(
  page: Page,
): Promise<{ selector: string; property: string; value: string }[]> {
  return page.evaluate(() => {
    const found: { selector: string; property: string; value: string }[] = [];
    const describe = (element: Element): string => {
      const id = element.getAttribute('data-testid');
      return `${element.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : ''}`;
    };

    const collect = (element: Element, pseudo: string | null) => {
      const style = getComputedStyle(element, pseudo);
      const selector = `${describe(element)}${pseudo ?? ''}`;
      const record = (property: string) => {
        const value = style.getPropertyValue(property);
        if (value) found.push({ selector, property, value });
      };

      record('color');
      record('background-color');
      record('background-image');
      record('box-shadow');
      for (const side of ['top', 'right', 'bottom', 'left']) {
        if (style.getPropertyValue(`border-${side}-width`) !== '0px') {
          record(`border-${side}-color`);
        }
      }
      if (style.getPropertyValue('outline-style') !== 'none') record('outline-color');
    };

    for (const element of document.querySelectorAll('*')) {
      collect(element, null);
      collect(element, '::before');
      collect(element, '::after');
    }
    return found;
  });
}

for (const route of ROUTES) {
  test.describe(route.path, () => {
    test('renders the surface inside the shell', async ({ page }) => {
      const response = await page.goto(route.path);

      expect(response?.status()).toBe(200);
      await expect(page.getByTestId('surface-title')).toHaveText(route.title);
      await expect(page.getByTestId(route.empty)).toContainText(route.headline);
      await expect.poll(() => readoutText(page)).toMatch(FOOTER);
    });

    test('marks its rail item active and offers the whole rail', async ({ page }) => {
      await quietRail(page);
      await page.goto(route.path);

      await expect(page.getByTestId(route.nav)).toHaveAttribute('aria-current', 'page');
      for (const id of RAIL) {
        await expect(page.getByTestId(id)).toBeVisible();
      }
      // nothing waits on the Operator, so no waiting line shows
      await expect.poll(() => readoutText(page)).toMatch(FOOTER);
      await expect(page.getByTestId('nav-runs-waiting')).toBeHidden();
      await expect(page.getByTestId('nav-initiatives-waiting')).toBeHidden();
    });

    // Addition for orchestrator-ui-rebuild 1-3, 2026-12-13: the theme control in the rail.
    test('holds the Theme group with its three options in the rail', async ({ page }) => {
      await page.goto(route.path);

      const group = page.getByRole('navigation', { name: 'Surfaces' }).getByRole('group', {
        name: 'Theme',
      });
      await expect(group).toBeVisible();
      for (const name of ['Light', 'Dark', 'System']) {
        await expect(group.getByText(name, { exact: true })).toBeVisible();
        await expect(group.getByRole('radio', { name })).toHaveCount(1);
      }
    });

    test('paints no amber and no red pixel', async ({ page }) => {
      // orchestrator-ui-rebuild 1-4, 2026-12-13: the rail reads live counts on every page
      await quietRail(page);
      await page.goto(route.path);
      await expect.poll(() => readoutText(page)).toMatch(FOOTER);

      const painted = await paintedColours(page);

      expect(painted.length).toBeGreaterThan(20);
      const signals = painted.filter(
        (entry) => entry.value.includes(AMBER) || entry.value.includes(RED),
      );
      expect(signals, JSON.stringify(signals)).toEqual([]);
    });
  });
}

test('the focus ring is the accent outline, on every focusable element in turn', async ({
  page,
}) => {
  await page.goto('/');

  // the rail is the first focusable region; four items plus whatever the surface offers
  for (let index = 0; index < 4; index += 1) {
    await page.keyboard.press('Tab');
    const focused = page.locator(':focus');

    await expect(focused).toHaveCSS('outline-color', ACCENT);
    await expect(focused).toHaveCSS('outline-style', 'solid');
    await expect(focused).toHaveCSS('outline-width', '1px');
    await expect(focused).toHaveCSS('outline-offset', '1px');
  }
});

test('every corner is square and nothing casts a shadow but the active rail marker', async ({
  page,
}) => {
  await page.goto('/');

  const shapes = await page.evaluate(() =>
    [...document.querySelectorAll('*')].map((element) => {
      const style = getComputedStyle(element);
      return {
        tag: element.tagName.toLowerCase(),
        radius: [
          style.borderTopLeftRadius,
          style.borderTopRightRadius,
          style.borderBottomLeftRadius,
          style.borderBottomRightRadius,
        ].join(' '),
        shadow: style.boxShadow,
      };
    }),
  );

  const rounded = shapes.filter((shape) => shape.radius !== '0px 0px 0px 0px');
  expect(rounded, JSON.stringify(rounded)).toEqual([]);

  const shadowed = shapes.filter((shape) => shape.shadow !== 'none');
  expect(shadowed.map((shape) => shape.shadow)).toEqual([
    `rgb(127, 212, 193) 2px 0px 0px 0px inset`,
  ]);
});

// Additions for orchestrator-ui-rebuild 1-4, 2026-12-13: one shared shell on every page.
const BOARD_WITH_WAITING = {
  columns: { queued: [], running: [], needs_you: [], done: [], failed: [] },
  counts: { running: 3, queued: 1, needs_you: 2 },
};

for (const route of [...ROUTES, ...RAIL_ROUTES]) {
  test.describe(`${route.path} — shared shell`, () => {
    test('shows the rail in order, Metrics without a count, and one Runs waiting figure', async ({
      page,
    }) => {
      await page.route('**/api/runs?view=board*', (r) =>
        r.fulfill({ json: { ...BOARD_WITH_WAITING, generated_at: new Date().toISOString() } }),
      );
      const response = await page.goto(route.path);
      expect(response?.status()).toBe(200);

      await expect(page.getByTestId(route.nav)).toHaveAttribute('aria-current', 'page');
      const rail = page.getByRole('navigation', { name: 'Surfaces' });
      const ids = await rail
        .locator('[data-testid^="nav-"]')
        .evaluateAll((els) =>
          els
            .map((el) => el.getAttribute('data-testid') ?? '')
            .filter((id) => !/-(count|waiting)$/.test(id)),
        );
      expect(ids).toEqual(RAIL);
      await expect(page.getByTestId('nav-metrics')).toHaveText('Metrics');

      await expect(page.getByTestId('nav-runs-waiting')).toBeVisible();
      const railFigure = await page
        .getByTestId('nav-runs-waiting')
        .locator('[data-role="n"]')
        .textContent();
      expect(railFigure).toBe('2');
      await expect.poll(() => readoutText(page)).toContain(`${railFigure} waiting on you`);
      await expect(page.getByText('MVP · single operator')).toHaveCount(0);
    });

    test('new run button and readout age', async ({ page }) => {
      const now = new Date('2026-12-13T14:00:00Z');
      await page.clock.setFixedTime(now);
      await page.route('**/api/runs?view=board*', (r) =>
        r.fulfill({
          json: {
            ...BOARD_WITH_WAITING,
            generated_at: new Date(now.getTime() - 5_000).toISOString(),
          },
        }),
      );
      await page.goto(route.path);

      await expect(page.getByTestId('new-run')).toHaveText('+ New run');
      await expect(page.getByText('+ New workflow')).toHaveCount(0);
      await expect.poll(() => readoutText(page)).toMatch(/updated 5 s ago$/);
    });
  });
}

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a 44 px top bar whose Menu opens the rail and Esc closes it', async ({ page }) => {
    await page.goto('/');

    const topbar = page.getByTestId('topbar');
    await expect(topbar).toBeVisible();
    expect((await topbar.boundingBox())?.height).toBe(44);
    await expect(page.getByTestId('nav-runs')).toBeHidden();

    await page.getByTestId('topbar-menu').click();
    await expect(page.getByTestId('nav-runs')).toBeVisible();
    await expect(page.getByTestId('topbar-menu')).toHaveAttribute('aria-expanded', 'true');

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('nav-runs')).toBeHidden();
    await expect(page.getByTestId('topbar-menu')).toBeFocused();
  });

  test('the top bar links the Runs waiting figure', async ({ page }) => {
    await page.route('**/api/runs?view=board*', (r) =>
      r.fulfill({ json: { ...BOARD_WITH_WAITING, generated_at: new Date().toISOString() } }),
    );
    await page.goto('/projects');

    const link = page.getByTestId('topbar-runs-waiting');
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', '/');
    await expect(link.locator('[data-role="n"]')).toHaveText('2');
  });
});

test.describe('login', () => {
  test.use({ storageState: NO_SESSION });

  test('carries no "MVP · single operator"', async ({ page }) => {
    await page.goto('/login');

    await expect(page.getByText('ai-orchestrator').first()).toBeVisible();
    await expect(page.getByText('MVP · single operator')).toHaveCount(0);
  });
});
