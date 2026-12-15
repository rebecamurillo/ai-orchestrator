import { expect, test } from '@playwright/test';

import { KNOWN, NEW, OLD } from './redirect-fixture';

/**
 * Every beta.7 run and step address, whatever query it carries, answers 308 with
 * `Cache-Control: no-store` to an address under `/runs/{id}` (orchestrator-ui-rebuild epic 2,
 * SPEC CAP-7; ARCHITECTURE.md UI-4). The `tab` value of the target is not pinned here: UI-4 moves
 * the metrics target to `/runs/{id}/metrics` in epic 5; the landing specs (`redirect-tabs`,
 * `redirect-metrics`) assert what each mapping opens.
 */

const STEP_PATH = 'epics%5B0%5D.stories%5B0%5D.build';

const cases: { name: string; from: string; target: string; kept: Record<string, string> }[] = [
  {
    name: 'tab=metrics with view, metrics and v',
    from: `${OLD}?tab=metrics&view=chart&metrics=all&v=2`,
    target: NEW,
    kept: { view: 'chart', metrics: 'all', v: '2' },
  },
  {
    name: 'tab=metrics&recalculate=1',
    from: `${OLD}?tab=metrics&recalculate=1`,
    target: NEW,
    kept: { recalculate: '1' },
  },
  { name: 'tab=steps', from: `${OLD}?tab=steps&x=1`, target: NEW, kept: { x: '1' } },
  { name: 'tab=gate', from: `${OLD}?tab=gate&x=1`, target: NEW, kept: { x: '1' } },
  { name: 'tab=session', from: `${OLD}?tab=session&x=1`, target: NEW, kept: { x: '1' } },
  { name: 'unknown tab', from: `${OLD}?tab=bogus&x=1`, target: NEW, kept: { x: '1' } },
  {
    name: 'step address with a tab',
    from: `${OLD}/steps/${STEP_PATH}?tab=gate&x=1`,
    target: `${NEW}/steps/${STEP_PATH}`,
    kept: { x: '1' },
  },
];

for (const c of cases) {
  test(`${c.name}: 308, never cached, to /runs/{id} with its parameters kept`, async ({
    request,
  }) => {
    const response = await request.get(c.from, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(response.headers()['cache-control']).toBe('no-store');

    const location = new URL(response.headers()['location'], 'http://origin.invalid');
    expect(location.pathname.startsWith(`/runs/${KNOWN}`)).toBe(true);
    if (!c.target.includes('/steps/')) expect(location.pathname).not.toContain('/steps/');
    else expect(decodeURIComponent(location.pathname)).toBe(decodeURIComponent(c.target));
    for (const [key, value] of Object.entries(c.kept)) {
      expect(location.searchParams.get(key)).toBe(value);
    }
  });
}

test('unknown tab: the target carries no tab it does not know', async ({ request }) => {
  const response = await request.get(`${OLD}?tab=bogus`, { maxRedirects: 0 });
  const location = new URL(response.headers()['location'], 'http://origin.invalid');
  expect(location.searchParams.get('tab')).toBeNull();
});
