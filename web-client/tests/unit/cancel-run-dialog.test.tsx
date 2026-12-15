// @vitest-environment jsdom
/**
 * The Cancel run dialog (orchestrator-ui-rebuild 2-1, AC3; EXPERIENCE § 4.8, BR-18).
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import CancelRunDialog from '../../src/components/run-page/CancelRunDialog';
import RunHeader from '../../src/components/run-page/RunHeader';
import RunPage from '../../src/islands/RunPage';
import { stopPolling } from '../../src/stores/poll';
import { resetRunMetrics } from '../../src/stores/run-metrics';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
});

afterEach(() => {
  cleanup();
  stopPolling();
  resetRunMetrics();
});

function openFromHeader() {
  render(
    createElement(RunHeader, {
      detail: runDetail([]),
      cancelPosting: false,
      onConfirmCancel: vi.fn(),
      cancelDoneSeq: 0,
    }),
  );
  const opener = screen.getByRole('button', { name: 'Cancel run…' });
  fireEvent.click(opener);
  return opener;
}

const confirmButton = () => screen.getByRole('button', { name: 'Cancel run' }) as HTMLButtonElement;
const field = () => screen.getByLabelText(`type ${RUN_ID} to confirm`) as HTMLInputElement;

describe('the Cancel run dialog', () => {
  it('says what cancelling removes and deletes, and what stays', () => {
    openFromHeader();
    const dialog = screen.getByRole('dialog', { name: 'Cancel run' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain(
      `Stops run ${RUN_ID}: running processes are stopped and its working copies removed.`,
    );
    // the mechanism of cancel (signals.py _apply_cancel): an unpushed branch is deleted
    expect(dialog.textContent).toContain('A branch it created and never pushed is deleted');
    expect(dialog.textContent).toContain('a pushed branch stays. It cannot be resumed.');
    expect(dialog.textContent).not.toContain('branches and files stay');
    expect(document.activeElement).toBe(field());
  });

  it('keeps "Cancel run" disabled until the field holds the full run id', () => {
    openFromHeader();
    expect(confirmButton().disabled).toBe(true);
    for (const typed of ['', RUN_ID.slice(0, 8), RUN_ID.slice(0, -1), `${RUN_ID}0`, 'cancel']) {
      fireEvent.change(field(), { target: { value: typed } });
      expect(confirmButton().disabled).toBe(true);
    }
    fireEvent.change(field(), { target: { value: ` ${RUN_ID} ` } });
    expect(confirmButton().disabled).toBe(false);
  });

  it('"Keep it" closes and focus returns to "Cancel run…"', () => {
    const opener = openFromHeader();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('Esc closes and focus returns to "Cancel run…"', () => {
    const opener = openFromHeader();
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('Tab wraps inside the dialog both ways', () => {
    openFromHeader();
    fireEvent.change(field(), { target: { value: RUN_ID } });
    const last = confirmButton();
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(field());
    fireEvent.keyDown(field(), { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    // a Tab between two inner controls is left to the browser
    const keep = screen.getByRole('button', { name: 'Keep it' });
    keep.focus();
    fireEvent.keyDown(keep, { key: 'Tab' });
    expect(document.activeElement).toBe(keep);
    fireEvent.keyDown(keep, { key: 'Enter' });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('confirms through onConfirm and is disabled while the signal is posting', () => {
    const onConfirm = vi.fn();
    const opener = { current: null };
    const { rerender } = render(
      createElement(CancelRunDialog, {
        runId: RUN_ID,
        opener,
        posting: false,
        onConfirm,
        onClose: vi.fn(),
      }),
    );
    fireEvent.change(field(), { target: { value: RUN_ID } });
    fireEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    rerender(
      createElement(CancelRunDialog, {
        runId: RUN_ID,
        opener,
        posting: true,
        onConfirm,
        onClose: vi.fn(),
      }),
    );
    expect(confirmButton().disabled).toBe(true);
  });

  it("posts today's cancel signal from the run page, then closes", async () => {
    GET.mockImplementation((path: string) =>
      Promise.resolve(
        path === '/runs/{run_id}/detail'
          ? { data: runDetail([]), response: { status: 200 } }
          : { data: undefined, response: { status: 404 } },
      ),
    );
    POST.mockResolvedValue({ data: {}, response: { status: 202 } });
    render(createElement(RunPage, { runId: RUN_ID, host: 'page' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel run…' }));
    fireEvent.change(field(), { target: { value: RUN_ID } });
    await act(async () => {
      fireEvent.click(confirmButton());
    });
    expect(POST).toHaveBeenCalledWith('/runs/{run_id}/signals', {
      params: { path: { run_id: RUN_ID } },
      body: { kind: 'cancel', payload: { confirm: true } },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
