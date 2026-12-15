import { expect, test } from '@playwright/test';

import type { components } from '../../src/api/schema';
import { runDetail } from '../fixtures/run-detail';
import { KNOWN, SPEC_STOP, json, rewriteDetail, routeRun } from './workspace-fixtures';

/**
 * The workspace's "needs you" scenario (orchestrator-ui-rebuild 3-4, AC3; EXPERIENCE § 5 Main
 * area, § 4.5): a spec turn waiting on her is answered in the run body's Now on the initiative,
 * through the session-message route, and the address stays `/initiatives/{id}`. Replaces
 * `initiative-page.spec.ts › "a sent message shows queued behind the running turn"` (the
 * Composer is gone; the state reads "waiting on you") — orchestrator-ui-rebuild 3-4, 2026-12-15.
 */

type StepRowOut = components['schemas']['StepRowOut'];

const PARKED_AT = '2026-12-14T08:30:00Z';
const UX = 'ux';

const step: StepRowOut = {
  seq: 3,
  path: UX,
  label: 'ux',
  kind: 'conversation',
  gate: 'liveness',
  status: 'blocked',
  token: 'BLK',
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
} as StepRowOut;

const conversation = () =>
  runDetail([step], {
    run: { id: KNOWN, status: 'needs_you', park_seq: 9, budget_usd: '1000.00' },
    alert: {
      token: 'BLK',
      reason: 'Reply in the conversation',
      park_kind: 'conversation',
      attribution: null,
    },
    gate_record: [
      {
        id: 'g-conversation',
        at: PARKED_AT,
        path: UX,
        event: 'conversation',
        actor: 'machine',
        text: '',
        attempt_n: 1,
      },
    ],
    admitted_signals: ['cancel'],
  });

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

test.use({ viewport: { width: 1440, height: 860 } });

test('a spec turn is answered in Now on the initiative', async ({ page }) => {
  const messages: unknown[] = [];
  const signals: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/signals')) signals.push(r.url());
  });
  await page.route(`**/api/runs/${KNOWN}/session/messages`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    messages.push(route.request().postDataJSON());
    await json({}, 202)(route);
  });
  await rewriteDetail(page, SPEC_STOP, (d) => {
    Object.assign(d, { status: 'waiting for her', attention: 'your_turn' });
    Object.assign(d.workflows[0]!, { run_id: KNOWN, status: 'needs_you' });
  });
  await routeRun(page, KNOWN, conversation, SESSION);
  await page.goto(`/initiatives/${SPEC_STOP}`);

  await expect(page.getByTestId('ws-state')).toContainText('waiting on you');
  const main = page.getByTestId('ws-main');
  await expect(main.locator('#request-asked')).toHaveText('Which users does the export cover?');
  const request = main.locator('#request');
  await request.getByRole('textbox').fill('admins only');
  await request.getByRole('button', { name: 'Send' }).click();

  await expect.poll(() => messages.length).toBe(1);
  expect(messages[0]).toEqual({ text: 'admins only' });
  expect(signals).toEqual([]);
  expect(new URL(page.url()).pathname).toBe(`/initiatives/${SPEC_STOP}`);
});
