import type { Page, Route } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { twoEpicGraph } from '../fixtures/run-graph';

/**
 * Fixtures the workspace specs own (orchestrator-ui-rebuild 3-4): the stub's initiative answer
 * rewritten in the browser so its spec workflow names a run, and that run's reads mocked with
 * `page.route()`. The run is the stub's known run, so `/runs/{id}` answers its SSR read.
 */
type RunDetailOut = components['schemas']['RunDetailOut'];

export const SPEC_STOP = '0193a000-0000-7000-8000-0000000000f1';
export const KNOWN = '0193a000-0000-7000-8000-0000000000c4';

export type Detail = Record<string, unknown> & {
  workflows: (Record<string, unknown> & {
    steps: (Record<string, unknown> & { id: string })[];
  })[];
};

export const json =
  (body: unknown, status = 200) =>
  (route: Route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

export async function rewriteDetail(
  page: Page,
  id: string,
  edit: (d: Detail) => void,
): Promise<void> {
  await page.route(new RegExp(`/api/initiatives/${id}(\\?.*)?$`), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as Detail;
    edit(body);
    await route.fulfill({ response, json: body });
  });
}

/** Mocks the run's reads; the detail served is whatever `current()` returns at the time. */
export async function routeRun(
  page: Page,
  runId: string,
  current: () => RunDetailOut,
  session: unknown = null,
  graph: () => unknown = twoEpicGraph,
): Promise<void> {
  await page.route(`**/api/runs/${runId}/detail**`, (route) => json(current())(route));
  await page.route(`**/api/runs/${runId}/graph`, (route) => json(graph())(route));
  await page.route(`**/api/runs/${runId}/metrics/versions**`, json({ items: [] }));
  await page.route(`**/api/runs/${runId}/metrics`, json({ items: [], latest: null }));
  await page.route(`**/api/runs/${runId}/metrics?**`, json({ items: [], latest: null }));
  await page.route(`**/api/runs/${runId}/steps/**`, json({ title: 'not found' }, 404));
  await page.route(`**/api/runs/${runId}/session`, (route) =>
    session === null ? json({ title: 'not found' }, 404)(route) : json(session)(route),
  );
}
