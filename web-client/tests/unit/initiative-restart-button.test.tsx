// @vitest-environment jsdom
/** Restart step, moved out of `StopBanner` (orchestrator-ui-rebuild 3-2): same posts. */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import RestartButton from '../../src/components/initiative/RestartButton';
import type { Restart } from '../../src/lib/initiative/stops';
import { $poll } from '../../src/stores/poll';
import { detail } from './initiative-fixtures';

const mount = (restart: Restart) =>
  render(createElement(RestartButton, { detail: detail(), restart }));
const button = () => screen.getByTestId('ini-restart') as HTMLButtonElement;

beforeEach(() => POST.mockReset());
afterEach(cleanup);

describe('RestartButton', () => {
  it('retry posts the session retry once, refreshes, and stays disabled', async () => {
    POST.mockResolvedValue({ data: {} });
    mount({ kind: 'retry', runId: 'run-s' });
    const before = $poll.get();
    fireEvent.click(button());
    fireEvent.click(button());
    await act(async () => {});
    expect(POST).toHaveBeenCalledTimes(1);
    expect(POST).toHaveBeenCalledWith('/runs/{run_id}/session/retry', {
      params: { path: { run_id: 'run-s' } },
    });
    expect(button().disabled).toBe(true);
    expect($poll.get()).toBe(before + 1);
  });

  it('reopen posts the step and the reason', async () => {
    POST.mockResolvedValue({ data: {} });
    mount({ kind: 'reopen', step: 'ux', reason: 'Run cancelled' });
    await act(async () => fireEvent.click(button()));
    expect(POST).toHaveBeenCalledWith('/initiatives/{initiative_id}/reopen', {
      params: { path: { initiative_id: 'ini-1' } },
      body: { step: 'ux', reason: 'Run cancelled' },
    });
  });

  it('a refusal is shown and the button enabled again', async () => {
    mount({ kind: 'retry', runId: 'run-s' });
    POST.mockResolvedValueOnce({ error: { detail: 'no session' } });
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole('alert').textContent).toBe('no session');
    expect(button().disabled).toBe(false);
    POST.mockResolvedValueOnce({ error: { title: 'conflict' } });
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole('alert').textContent).toBe('conflict');
    POST.mockResolvedValueOnce({ error: {} });
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole('alert').textContent).toBe('The step was not restarted.');
    POST.mockRejectedValueOnce(new Error('down'));
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole('alert').textContent).toBe('The step was not restarted.');
    expect(button().disabled).toBe(false);
  });
});
