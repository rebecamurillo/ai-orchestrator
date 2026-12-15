/**
 * The run the redirect specs land on (orchestrator-ui-rebuild story 2-7; ARCHITECTURE.md UI-4):
 * the stub backend's known run, so the SSR existence read of `/runs/{id}` passes, with the
 * island's reads answered by `page.route()` on fixtures these specs own (hard rule 6). The
 * redirect specs keep the beta.7 `/workflows/…` addresses on purpose (UI-8).
 */
import type { Page, Route } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { twoEpicGraph, twoEpicSteps } from '../fixtures/run-graph';
import { runDetail } from '../fixtures/run-detail';

type RunStatus = components['schemas']['RunDetailSummaryOut']['status'];

export const KNOWN = '0193a000-0000-7000-8000-0000000000c4';
export const OLD = `/workflows/${KNOWN}`;
export const NEW = `/runs/${KNOWN}`;
export const STEPS = twoEpicSteps();

const json = (body: unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/** Answers every island read of the known run; `versions` are the stored metric versions. */
export async function mockRun(
  page: Page,
  status: RunStatus = 'running',
  versions: number[] = [],
): Promise<void> {
  const detail = runDetail(STEPS, {
    run: { id: KNOWN, status, budget_usd: '1000.00' },
    admitted_signals: status === 'running' ? ['pause', 'cancel'] : [],
  });
  const latest = versions.length ? Math.max(...versions) : null;
  await page.route(`**/api/runs/${KNOWN}/detail**`, json(detail));
  await page.route(`**/api/runs/${KNOWN}/graph`, json(twoEpicGraph()));
  await page.route(`**/api/runs/${KNOWN}/files-by-epic`, json({ epics: [] }));
  await page.route(`**/api/runs/${KNOWN}/metrics/versions**`, (route) =>
    json({
      items: versions.map((n) => ({
        n,
        calculated_at: '2026-12-14T08:00:00Z',
        entry_point: ['manual'],
        methods_changed: [],
      })),
    })(route),
  );
  await page.route(new RegExp(`/api/runs/${KNOWN}/metrics(\\?.*)?$`), (route) => {
    const v = new URL(route.request().url()).searchParams.get('v');
    return json({
      items: [],
      latest,
      run_id: KNOWN,
      values_so_far: status === 'running',
      version: v === null ? latest : Number(v),
    })(route);
  });
  await page.route('**/api/metrics/catalogue*', json({ entries: {} }));
  await page.route(`**/api/runs/${KNOWN}/log**`, (route) => route.fulfill({ status: 404 }));
  await page.route(`**/api/runs/${KNOWN}/attempts/**`, (route) => route.fulfill({ status: 404 }));
}
