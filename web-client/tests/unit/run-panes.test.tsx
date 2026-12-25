// @vitest-environment jsdom
/**
 * The run page's panes (orchestrator-ui-rebuild 2-2; EXPERIENCE § 4.2, § 11): the controls
 * per state and their names, `orch.panes` written through `setPanes`, strips that restore
 * both, the phone switch that writes nothing, the bracket keys and the `?` list.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import KeysHelp from '../../src/components/run-page/KeysHelp';
import RunPanes, { PaneControls } from '../../src/components/run-page/RunPanes';
import { focusFiles } from '../../src/stores/files-focus';
import { $panes, PANES_KEY, startPrefs } from '../../src/stores/prefs';

function mount() {
  return render(
    createElement(RunPanes, {
      left: createElement(
        'div',
        null,
        'the diagram',
        createElement(PaneControls, { side: 'left' }),
      ),
      leftName: 'Diagram',
      panel: (controls) => createElement('div', null, 'the panel', controls),
    }),
  );
}

const root = () => document.querySelector('.rp-panes') as HTMLElement;

function key(k: string, target: EventTarget = document.body) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  localStorage.clear();
  $panes.set('both');
});

afterEach(() => {
  cleanup();
  // `startPrefs` runs once per page; each test is a fresh page
  startPrefs()();
  localStorage.clear();
});

describe('RunPanes', () => {
  it('shows both panes with full width and hide on each, named as EXPERIENCE § 11 says', () => {
    mount();

    expect(root().dataset.panes).toBe('both');
    expect(screen.getByRole('region', { name: 'Diagram' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Run panel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'left pane full width' }).textContent).toBe(
      '⤢ full width',
    );
    expect(screen.getByRole('button', { name: 'right pane full width' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'hide the left pane' }).textContent).toBe('hide');
    expect(screen.getByRole('button', { name: 'hide the right pane' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'show both panes' })).toBeNull();
  });

  it('reaches each state in one click and writes orch.panes', () => {
    mount();

    fireEvent.click(screen.getByRole('button', { name: 'left pane full width' }));
    expect(root().dataset.panes).toBe('left');
    expect(localStorage.getItem(PANES_KEY)).toBe('left');
    expect(screen.getByRole('button', { name: 'show both panes' }).textContent).toBe('◫ both');

    fireEvent.click(screen.getByRole('button', { name: 'show both panes' }));
    expect(localStorage.getItem(PANES_KEY)).toBe('both');

    fireEvent.click(screen.getByRole('button', { name: 'hide the left pane' }));
    expect(root().dataset.panes).toBe('right');
    expect(localStorage.getItem(PANES_KEY)).toBe('right');

    fireEvent.click(screen.getByRole('button', { name: 'show the Diagram pane' }));
    expect(localStorage.getItem(PANES_KEY)).toBe('both');

    fireEvent.click(screen.getByRole('button', { name: 'hide the right pane' }));
    expect(localStorage.getItem(PANES_KEY)).toBe('left');
    fireEvent.click(screen.getByRole('button', { name: 'show the run panel' }));
    expect(localStorage.getItem(PANES_KEY)).toBe('both');

    fireEvent.click(screen.getByRole('button', { name: 'right pane full width' }));
    expect(localStorage.getItem(PANES_KEY)).toBe('right');
  });

  it('reads the stored state on mount', () => {
    localStorage.setItem(PANES_KEY, 'right');
    mount();
    expect(root().dataset.panes).toBe('right');
  });

  it('switches the phone pane without writing storage', () => {
    mount();
    const show = screen.getByRole('group', { name: 'Show' });
    expect(root().dataset.phonePane).toBe('panel');

    const diagram = show.querySelectorAll('button')[0];
    expect(diagram.textContent).toBe('Diagram');
    fireEvent.click(diagram);
    expect(root().dataset.phonePane).toBe('diagram');
    expect(diagram.getAttribute('aria-pressed')).toBe('true');

    const panel = show.querySelectorAll('button')[1];
    expect(panel.textContent).toBe('Now · Steps · History · Files');
    fireEvent.click(panel);
    expect(root().dataset.phonePane).toBe('panel');
    expect(localStorage.getItem(PANES_KEY)).toBeNull();
  });

  it('moves the panes with [ ] and \\, and not from a text field', () => {
    mount();

    key('[');
    expect($panes.get()).toBe('right');
    key('[');
    expect($panes.get()).toBe('both');
    key(']');
    expect($panes.get()).toBe('left');
    key('\\');
    expect($panes.get()).toBe('both');

    const input = document.createElement('input');
    document.body.append(input);
    key('[', input);
    expect($panes.get()).toBe('both');
    input.remove();
  });

  it('opens the key list on ? and closes it on Esc or Close, focus returning', () => {
    mount();
    const opener = screen.getByRole('button', { name: 'hide the left pane' });
    opener.focus();

    key('?');
    const help = screen.getByRole('dialog', { name: 'Keyboard' });
    expect(document.activeElement).toBe(help);
    expect(help.textContent).toContain('hides or shows the left pane');
    expect(help.textContent).toContain('← →');

    key('Escape');
    expect(screen.queryByRole('dialog', { name: 'Keyboard' })).toBeNull();
    expect(document.activeElement).toBe(opener);

    key('?');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Keyboard' })).toBeNull();
  });

  it('a node Files click brings a hidden panel back and shows the panel on a phone', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'left pane full width' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Diagram' })[0]!);
    expect(root().dataset.panes).toBe('left');
    expect(root().dataset.phonePane).toBe('diagram');

    act(() => focusFiles('epic-1'));
    expect(root().dataset.panes).toBe('both');
    expect(localStorage.getItem(PANES_KEY)).toBe('both');
    expect(root().dataset.phonePane).toBe('panel');

    fireEvent.click(screen.getByRole('button', { name: 'hide the left pane' }));
    act(() => focusFiles('epic-1'));
    expect(root().dataset.panes).toBe('right');
  });
});

describe('KeysHelp', () => {
  // Revised: orchestrator-ui-rebuild 4-4, 2026-12-15 (park 12) — `/` joins the list, first.
  it('lists the seven keys this page binds and closes on Close', () => {
    let closed = false;
    render(createElement(KeysHelp, { onClose: () => (closed = true) }));
    const rows = [...document.querySelectorAll('kbd')].map((el) => el.textContent);
    expect(rows).toEqual(['/', '[', ']', '\\', '← →', 'Esc', '?']);
    expect(document.querySelector('tr')?.textContent).toBe(
      '/focuses the file search of the scope you are in',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(closed).toBe(true);
  });
});
