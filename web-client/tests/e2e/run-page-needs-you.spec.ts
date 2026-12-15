import { expect, test, type Page, type Route } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { twoEpicGraph } from '../fixtures/run-graph';
import { runDetail } from '../fixtures/run-detail';
import { PREVIEW_URL } from './config';

/**
 * The run page's "needs you" scenario (orchestrator-ui-rebuild 2-4, AC5 AC7; EXPERIENCE § 4.5):
 * a parked run's request in Now — no choice preselected, the body posted carries the
 * `park_seq` on screen (AD-24), "Answer sent" after it; a conversation turn posts `{ text }`
 * alone; at 390 px the state block's Answer brings the panel and the request. The SSR
 * existence read reaches the stub backend's known run; the island's reads are mocked with
 * `page.route()` on fixtures this spec owns.
 */

type RunDetailOut = components['schemas']['RunDetailOut'];
type StepRowOut = components['schemas']['StepRowOut'];
type GateRecordOut = components['schemas']['GateRecordOut'];

const KNOWN = '0193a000-0000-7000-8000-0000000000c4';
const URL = `${PREVIEW_URL}/runs/${KNOWN}`;
const BUILD = 'epics[0].stories[0].build';
const PARKED_AT = '2026-12-14T08:30:00Z';

function build(status: StepRowOut['status'], token: string): StepRowOut {
  return {
    seq: 1,
    path: BUILD,
    label: 'build',
    kind: 'agent',
    gate: 'liveness',
    status,
    token,
    reason: null,
    attempts: 1,
    latest: {
      n: 1,
      started_at: PARKED_AT,
      ended_at: null,
      seconds: null,
      harness: 'claude',
      model: 'sonnet',
      exit_code: null,
      cost_usd: null,
      log_tail: [],
    },
  };
}

function record(
  event: GateRecordOut['event'],
  actor: GateRecordOut['actor'],
  at: string,
): GateRecordOut {
  return { id: `g-${event}`, at, path: BUILD, event, actor, text: '', attempt_n: 1 };
}

function parked(parkSeq: number): RunDetailOut {
  return runDetail([build('blocked', 'BLK')], {
    run: { id: KNOWN, status: 'needs_you', park_seq: parkSeq, budget_usd: '1000.00' },
    alert: {
      token: 'BLK',
      reason: 'Which channel should the release note post to?',
      park_kind: 'blocked',
      attribution: null,
    },
    gate_record: [record('blocked', 'machine', PARKED_AT)],
    stories: [{ epic_index: 0, story_id: '1-1', state: 'current' }],
    admitted_signals: ['answer', 'retry', 'skip_story', 'cancel'],
  });
}

function resumed(): RunDetailOut {
  return runDetail([{ ...build('running', 'RUN'), attempts: 2 }], {
    run: { id: KNOWN, status: 'running', budget_usd: '1000.00' },
    gate_record: [record('blocked', 'machine', PARKED_AT), record('retry', 'operator', PARKED_AT)],
    admitted_signals: ['pause', 'cancel'],
  });
}

function conversation(): RunDetailOut {
  return runDetail([build('blocked', 'BLK')], {
    run: { id: KNOWN, status: 'needs_you', park_seq: 9, budget_usd: '1000.00' },
    alert: {
      token: 'BLK',
      reason: 'Reply in the conversation',
      park_kind: 'conversation',
      attribution: null,
    },
    gate_record: [record('conversation', 'machine', PARKED_AT)],
    admitted_signals: ['cancel'],
  });
}

const SESSION = {
  active: true,
  anchor_edits: [],
  available: true,
  harness: 'claude',
  model: null,
  scope: 'story',
  scopes: ['story'],
  turn_running: false,
  turns: [
    {
      attempt_id: '0193a000-0000-7000-8000-0000000000d1',
      cost_usd: null,
      ended_at: PARKED_AT,
      exit_code: 0,
      message: 'start',
      reply: 'Which users does the export cover?',
      started_at: PARKED_AT,
      status: 'done',
      turn: 1,
    },
  ],
};

const json =
  (body: unknown, status = 200) =>
  (route: Route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Mocks the island's reads; the detail served is whatever `current()` returns at the time. */
async function open(page: Page, current: () => RunDetailOut): Promise<void> {
  await page.route(`**/api/runs/${KNOWN}/detail**`, (route) => json(current())(route));
  await page.route(`**/api/runs/${KNOWN}/graph`, json(twoEpicGraph()));
  await page.route(`**/api/runs/${KNOWN}/metrics/versions**`, json({ items: [] }));
  await page.route(`**/api/runs/${KNOWN}/metrics`, json({ items: [], latest: null }));
  await page.route(`**/api/runs/${KNOWN}/metrics?**`, json({ items: [], latest: null }));
  await page.route(`**/api/runs/${KNOWN}/steps/**`, json({ title: 'not found' }, 404));
  await page.route(`**/api/runs/${KNOWN}/session`, (route) =>
    current().alert?.park_kind === 'conversation'
      ? json(SESSION)(route)
      : json({ title: 'not found' }, 404)(route),
  );
  const response = await page.goto(URL);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId('run-page')).toBeVisible();
}

/** Captures the body of every POST to `path`, answering 202 after `then` ran. */
async function capture(page: Page, path: string, then = () => {}): Promise<unknown[]> {
  const bodies: unknown[] = [];
  await page.route(`**/api/runs/${KNOWN}/${path}`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    bodies.push(route.request().postDataJSON());
    then();
    await json({}, 202)(route);
  });
  return bodies;
}

const request = (page: Page) => page.locator('#request');

test.describe('at 1440 × 860', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('signal body carries stop = rendered park_seq', async ({ page }) => {
    let detail = parked(7);
    const signals = await capture(page, 'signals', () => {
      detail = resumed();
    });
    await open(page, () => detail);

    await expect(request(page)).toBeVisible();
    await expect(request(page).getByRole('radio')).toHaveCount(4);
    for (const radio of await request(page).getByRole('radio').all()) {
      await expect(radio).not.toBeChecked();
    }
    const send = request(page).getByRole('button', { name: 'Send answer' });
    await expect(send).toBeDisabled();

    await request(page)
      .getByRole('radio', { name: /^Retry build/ })
      .check();
    await expect(send).toBeEnabled();
    await send.click();

    await expect(page.locator('#now .rp-notice').getByText(/^Answer sent/)).toBeVisible();
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ kind: 'retry', stop: 7 });
    await expect(request(page)).toHaveCount(0);
  });

  test('a conversation turn posts the message alone', async ({ page }) => {
    const messages = await capture(page, 'session/messages');
    await open(page, conversation);

    await expect(page.locator('#request-asked')).toHaveText('Which users does the export cover?');
    await expect(request(page).getByRole('radio')).toHaveCount(0);
    await request(page).getByRole('textbox').fill('admins only');
    await request(page).getByRole('button', { name: 'Send' }).click();

    await expect.poll(() => messages.length).toBe(1);
    expect(messages[0]).toEqual({ text: 'admins only' });
  });
});

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('answer at 390 px', async ({ page }) => {
    const signals = await capture(page, 'signals');
    await open(page, () => parked(7));

    const show = page.getByRole('group', { name: 'Show' });
    await show.getByRole('button', { name: 'Diagram' }).click();
    await expect(page.getByRole('region', { name: 'Run panel' })).toBeHidden();

    await page
      .getByRole('region', { name: 'State' })
      .getByRole('button', { name: 'Answer' })
      .click();

    await expect(page.getByRole('region', { name: 'Run panel' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Now' })).toHaveAttribute('aria-selected', 'true');
    const first = request(page).getByRole('radio').first();
    await expect(first).toBeFocused();

    await request(page)
      .getByRole('radio', { name: /^Stop the run/ })
      .check();
    await request(page).getByRole('button', { name: 'Send answer and stop the run' }).click();
    await expect.poll(() => signals.length).toBe(1);
    expect(signals[0]).toEqual({ kind: 'cancel', payload: { confirm: true }, stop: 7 });
  });
});
