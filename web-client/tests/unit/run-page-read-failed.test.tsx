// @vitest-environment jsdom
/**
 * A detail re-read that fails after the page loaded (orchestrator-ui-rebuild 2-5, AC6): the
 * page stays, the poll goes on, and Steps and History each say the read failed, with a
 * "Read again" that re-reads the detail; the next good read removes the line.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

const { stopSpy } = vi.hoisted(() => ({ stopSpy: vi.fn() }));
vi.mock('../../src/stores/poll', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/stores/poll')>();
  return {
    ...real,
    stopPolling: () => {
      stopSpy();
      real.stopPolling();
    },
  };
});

import RunPage from '../../src/islands/RunPage';
import { forceTick, stopPolling } from '../../src/stores/poll';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { step } from '../fixtures/run-graph';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

type Reply = { data?: unknown; error?: unknown; response: { status: number } };

const DETAIL = runDetail([step('build', { seq: 1, status: 'running' })], { stories: [] });
let detailReply: () => Reply;

function route(path: string): Promise<Reply> {
  if (path === '/runs/{run_id}/detail') return Promise.resolve(detailReply());
  if (path === '/runs/{run_id}/files-by-epic') {
    return Promise.resolve({ data: { epics: [] }, response: { status: 200 } });
  }
  return Promise.resolve({ response: { status: 404 } });
}

const ok = (): Reply => ({ data: DETAIL, response: { status: 200 } });
const bad = (): Reply => ({ error: { status: 502 }, response: { status: 502 } });
// the diagram's own graph read answers 404 here and draws its own readout; only the frame's counts
const frameFailed = () =>
  screen.queryAllByTestId('fetch-failed').filter((el) => el.textContent?.includes('/detail'));
const detailCalls = () => GET.mock.calls.filter(([path]) => path === '/runs/{run_id}/detail');

async function tick() {
  await act(async () => {
    forceTick();
  });
}

beforeEach(() => {
  GET.mockReset();
  GET.mockImplementation(route);
  stopSpy.mockReset();
  detailReply = ok;
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  stopPolling();
  resetRunMetrics();
});

describe('a detail re-read that fails after the page loaded', () => {
  it('AC6: keeps the page and the poll, says so in Steps and History, and reads again', async () => {
    render(createElement(RunPage, { runId: RUN_ID, host: 'page' }));
    await screen.findByTestId('run-page');

    detailReply = bad;
    await tick();
    expect(screen.getByTestId('run-page')).toBeTruthy();
    expect(frameFailed()).toHaveLength(0);
    expect(stopSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('tab', { name: 'Steps' }));
    const steps = await screen.findByText(/Steps could not be read/);
    expect(steps.textContent).toMatch(
      /^Steps could not be read\. The orchestrator answered 502 at \d{4}-\d\d-\d\d \d\d:\d\dZ\. The run itself is not affected: it keeps running, and Now still follows its log\.$/,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    expect((await screen.findByText(/History could not be read/)).textContent).toContain(
      'answered 502 at',
    );

    const before = detailCalls().length;
    await tick();
    expect(detailCalls().length).toBe(before + 1);

    detailReply = ok;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    });
    expect(detailCalls().length).toBe(before + 2);
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });

  it('a thrown re-read keeps the page too, and names no code', async () => {
    render(createElement(RunPage, { runId: RUN_ID, host: 'workspace' }));
    await screen.findByTestId('run-page');
    GET.mockImplementation((path: string) =>
      path === '/runs/{run_id}/detail' ? Promise.reject(new Error('offline')) : route(path),
    );
    await tick();
    expect(screen.getByTestId('run-page')).toBeTruthy();
    expect(stopSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    expect((await screen.findByText(/History could not be read/)).textContent).toContain(
      'answered nothing at',
    );
  });

  it('the first read of a navigation still ends in the failed-read readout', async () => {
    detailReply = bad;
    render(createElement(RunPage, { runId: RUN_ID, host: 'page' }));
    await screen.findByTestId('fetch-failed');
    expect(frameFailed()).toHaveLength(1);
    expect(screen.queryByTestId('run-page')).toBeNull();
    expect(stopSpy).toHaveBeenCalled();
  });
});
