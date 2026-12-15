// @vitest-environment jsdom
/**
 * The Cancel initiative dialog (orchestrator-ui-rebuild 3-2, AC3; EXPERIENCE § 4.8, BR-18):
 * typed, never clicked through.
 */
import { createElement, useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import CancelInitiativeDialog from '../../src/components/workspace/CancelInitiativeDialog';
import { cancelLines } from '../../src/lib/initiative/actions';
import { $poll } from '../../src/stores/poll';
import { detail } from './initiative-fixtures';

const D = detail();

function Harness() {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return createElement(
    'div',
    null,
    createElement('button', { ref: opener, onClick: () => setOpen(true) }, 'Cancel initiative…'),
    open
      ? createElement(CancelInitiativeDialog, {
          detail: D,
          opener,
          onClose: () => setOpen(false),
        })
      : null,
  );
}

function open() {
  render(createElement(Harness));
  const opener = screen.getByRole('button', { name: 'Cancel initiative…' });
  fireEvent.click(opener);
  return opener;
}

const confirm = () =>
  screen.getByRole('button', { name: 'Cancel initiative' }) as HTMLButtonElement;
const field = () => screen.getByLabelText(`type ${D.slug} to confirm`) as HTMLInputElement;

beforeEach(() => {
  POST.mockReset();
});
afterEach(cleanup);

describe('the Cancel initiative dialog', () => {
  it('lists what cancel removes, focuses the field, and traps Tab', () => {
    open();
    const dialog = screen.getByRole('dialog', { name: 'Cancel initiative' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect([...dialog.querySelectorAll('li')].map((li) => li.textContent)).toEqual(cancelLines(D));
    expect(dialog.textContent).toContain(`spec/${D.slug} is deleted`);
    expect(document.activeElement).toBe(field());

    const keep = screen.getByRole('button', { name: 'Keep it' });
    keep.focus();
    fireEvent.keyDown(keep, { key: 'Tab' });
    expect(document.activeElement).toBe(field());
    fireEvent.keyDown(field(), { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(keep);
    fireEvent.keyDown(keep, { key: 'Enter' });
    expect(document.activeElement).toBe(keep);
  });

  it('AC3: confirm stays disabled until the slug is typed, then posts once', async () => {
    POST.mockResolvedValue({ data: {}, error: undefined });
    open();
    expect(confirm().disabled).toBe(true);
    fireEvent.change(field(), { target: { value: 'familio' } });
    expect(confirm().disabled).toBe(true);
    fireEvent.change(field(), { target: { value: ` ${D.slug} ` } });
    expect(confirm().disabled).toBe(false);
    const before = $poll.get();
    await act(async () => {
      fireEvent.click(confirm());
    });
    expect(POST).toHaveBeenCalledTimes(1);
    expect(POST).toHaveBeenCalledWith('/initiatives/{initiative_id}/cancel', {
      params: { path: { initiative_id: D.id } },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect($poll.get()).toBe(before + 1);
  });

  it('AC3: Escape and Keep it close with no post and focus returns to the opener', () => {
    const opener = open();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);

    fireEvent.click(opener);
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(POST).not.toHaveBeenCalled();
  });

  it('a refusal stays open with its detail, then its title, then a fixed line', async () => {
    open();
    fireEvent.change(field(), { target: { value: D.slug } });
    POST.mockResolvedValueOnce({ error: { detail: 'already done', title: 'conflict' } });
    await act(async () => {
      fireEvent.click(confirm());
    });
    expect(screen.getByRole('alert').textContent).toBe('already done');
    POST.mockResolvedValueOnce({ error: { title: 'conflict' } });
    await act(async () => {
      fireEvent.click(confirm());
    });
    expect(screen.getByRole('alert').textContent).toBe('conflict');
    POST.mockResolvedValueOnce({ error: {} });
    await act(async () => {
      fireEvent.click(confirm());
    });
    expect(screen.getByRole('alert').textContent).toBe('The initiative was not cancelled.');
    POST.mockRejectedValueOnce(new Error('network'));
    await act(async () => {
      fireEvent.click(confirm());
    });
    expect(screen.getByRole('alert').textContent).toBe('The initiative was not cancelled.');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
