import { expect, type Locator, type Page, type Route } from '@playwright/test';

import type { components } from '../../src/api/schema';

/**
 * The run page's step view (`/runs/{id}/steps/{path}`, testid `rp-step-view`) as the old step
 * drawer and step page specs reach it after story 7 (2026-12-14). Every island read is mocked;
 * the SSR existence read of `/runs/{id}` reaches the stub backend's known run.
 */

type RunDetailOut = components['schemas']['RunDetailOut'];
type StepDetailOut = components['schemas']['StepDetailOut'];
type StepDrawerOut = components['schemas']['StepDrawerOut'];
type LogPageOut = components['schemas']['LogPageOut'];

export interface StepViewMocks {
  detail: RunDetailOut;
  /** The step read for a bracket path; `null` answers 404. */
  step: (path: string) => StepDetailOut | null;
  drawer?: (seq: number, n: number) => StepDrawerOut;
  log?: LogPageOut;
}

const json =
  (body: unknown, status = 200) =>
  (route: Route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Mocks the run page's reads and the step view's; returns the `seq/n` of each drawer read. */
export async function mockStepView(
  page: Page,
  runId: string,
  graph: unknown,
  mocks: StepViewMocks,
): Promise<string[]> {
  const drawers: string[] = [];
  await page.route(`**/api/runs/${runId}/detail**`, json(mocks.detail));
  await page.route(`**/api/runs/${runId}/graph`, json(graph));
  await page.route(`**/api/runs/${runId}/metrics/versions**`, json({ items: [] }));
  await page.route(`**/api/runs/${runId}/metrics`, json({ items: [], latest: null }));
  await page.route(`**/api/runs/${runId}/metrics?**`, json({ items: [], latest: null }));
  await page.route(`**/api/runs/${runId}/session`, json({ title: 'not found' }, 404));
  await page.route(`**/api/runs/${runId}/steps/**`, (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const drawer = /\/steps\/(\d+)\/attempts\/(\d+)\/drawer$/.exec(pathname);
    if (drawer) {
      const [seq, n] = [Number(drawer[1]), Number(drawer[2])];
      drawers.push(`${seq}/${n}`);
      return mocks.drawer
        ? json(mocks.drawer(seq, n))(route)
        : json({ title: 'not found' }, 404)(route);
    }
    // the client percent-encodes the already encoded bracket path once more
    const rest = decodeURIComponent(decodeURIComponent(pathname.split('/steps/')[1] ?? ''));
    const step = mocks.step(rest);
    return step === null ? json({ title: 'not found' }, 404)(route) : json(step)(route);
  });
  await page.route(`**/api/runs/${runId}/attempts/*/log**`, (route) =>
    mocks.log ? json(mocks.log)(route) : json({ title: 'not found' }, 404)(route),
  );
  return drawers;
}

export const stepViewUrl = (runId: string, path: string): string =>
  `/runs/${runId}/steps/${encodeURIComponent(path)}`;

/** Opens the step view at its own address and waits for the step read to render its tabs. */
export async function openStepView(page: Page, runId: string, path: string): Promise<Locator> {
  const response = await page.goto(stepViewUrl(runId, path));
  expect(response?.status()).toBe(200);
  const view = page.getByTestId('rp-step-view');
  await expect(view.getByRole('tablist', { name: 'Step' })).toBeVisible();
  return view;
}

/** Selects one of the step view's tabs and returns its panel. */
export async function stepTab(view: Locator, name: string): Promise<Locator> {
  await view.getByRole('tab', { name, exact: true }).click();
  await expect(view.getByRole('tab', { name, exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  return view.getByRole('tabpanel');
}
