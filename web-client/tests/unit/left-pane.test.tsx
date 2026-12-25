// @vitest-environment jsdom
/**
 * The run page's left pane (orchestrator-ui-rebuild 2-6, AC2 AC8): the diagram, the step view
 * or the file view by `$leftView`; Esc back to the diagram while a view shows, never from a
 * text field nor while a dialog is open; and `RunPanes` bringing the left pane on screen for
 * every open (phone pane `diagram`, `right` → `both`).
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));
vi.mock('../../src/components/run/DiagramSection', () => ({
  default: () => createElement('div', { 'data-testid': 'wf-diagram' }),
}));

import LeftPane from '../../src/components/run-page/LeftPane';
import RunPanes from '../../src/components/run-page/RunPanes';
import {
  $leftHost,
  $leftView,
  $returnFocus,
  backToDiagram,
  openFile,
  openStep,
  showLeft,
} from '../../src/stores/left-view';
import { $originTarget } from '../../src/stores/metric-ui';
import { $panes, startPrefs } from '../../src/stores/prefs';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

const BUILD = 'epics[0].stories[0].build';

beforeEach(() => {
  GET.mockReset();
  GET.mockResolvedValue({ response: { status: 404 } });
  $leftHost.set(RUN_ID);
  $leftView.set({ kind: 'diagram' });
  history.replaceState(null, '', `/runs/${RUN_ID}`);
});

afterEach(() => {
  cleanup();
  $leftHost.set(null);
  $leftView.set({ kind: 'diagram' });
  $originTarget.set(null);
  startPrefs()();
  localStorage.clear();
});

async function mountPane() {
  await act(async () => {
    render(
      createElement(LeftPane, {
        runId: RUN_ID,
        detail: runDetail([]),
        paneControls: createElement('span', null, 'controls'),
      }),
    );
  });
}

async function show(view: Parameters<typeof showLeft>[0]) {
  await act(async () => {
    showLeft(view);
  });
}

describe('LeftPane', () => {
  it('shows the diagram, the step view or the file view by the left view', async () => {
    await mountPane();
    expect(screen.getByTestId('wf-diagram')).toBeTruthy();
    await show({ kind: 'step', path: BUILD });
    expect(screen.getByTestId('rp-step-view')).toBeTruthy();
    expect(screen.queryByTestId('wf-diagram')).toBeNull();
    await show({ kind: 'file', path: 'docs/a.md', diff: false });
    expect(screen.getByTestId('rp-file-view')).toBeTruthy();
    await show({ kind: 'refused' });
    expect(screen.getByText('This address does not name one file.')).toBeTruthy();
  });

  it('Esc returns to the diagram and pushes the run address', async () => {
    await mountPane();
    await show({ kind: 'step', path: BUILD });
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'Escape' });
    });
    expect($leftView.get()).toEqual({ kind: 'diagram' });
    expect(location.pathname).toBe(`/runs/${RUN_ID}`);
    expect(screen.getByTestId('wf-diagram')).toBeTruthy();
  });

  it('Esc does nothing from a text field, while a dialog or the origin drawer is open', async () => {
    await mountPane();
    await show({ kind: 'file', path: 'docs/a.md', diff: false });
    const field = document.createElement('textarea');
    document.body.appendChild(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect($leftView.get().kind).toBe('file');
    field.remove();

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect($leftView.get().kind).toBe('file');
    dialog.remove();

    $originTarget.set({} as never);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect($leftView.get().kind).toBe('file');
  });

  it('an Esc that closes a dialog or the origin drawer first does not also leave the view', async () => {
    await mountPane();
    // listeners bound before the view's own run first, as the keys help and origin drawer do
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    const closeDialog = () => dialog.remove();
    document.addEventListener('keydown', closeDialog);
    await show({ kind: 'file', path: 'docs/a.md', diff: false });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    document.removeEventListener('keydown', closeDialog);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect($leftView.get().kind).toBe('file');

    await show({ kind: 'diagram' });
    $originTarget.set({} as never);
    const closeOrigin = () => $originTarget.set(null);
    document.addEventListener('keydown', closeOrigin);
    await show({ kind: 'file', path: 'docs/a.md', diff: false });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    document.removeEventListener('keydown', closeOrigin);
    expect($originTarget.get()).toBeNull();
    expect($leftView.get().kind).toBe('file');
  });

  it('Esc on the diagram pushes nothing', async () => {
    await mountPane();
    const length = history.length;
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(history.length).toBe(length);
  });
});

describe('RunPanes and the left pane', () => {
  function mountPanes() {
    render(
      createElement(RunPanes, {
        left: createElement('div', null, 'left'),
        leftName: 'Step build',
        panel: () => createElement('div', null, 'panel'),
      }),
    );
    return document.querySelector('.rp-panes')!;
  }

  it('an open shows the left pane: right becomes both, the phone shows the left pane', async () => {
    const panes = mountPanes();
    $panes.set('right');
    expect(panes.getAttribute('data-phone-pane')).toBe('panel');
    await act(async () => {
      openStep({ path: BUILD, seq: 1, n: 1, openerId: 'x' });
    });
    expect($panes.get()).toBe('both');
    expect(panes.getAttribute('data-phone-pane')).toBe('diagram');
    const first = screen.getByRole('group', { name: 'Show' }).querySelector('button')!;
    expect(first.textContent).toBe('Step build');
    expect(first.getAttribute('aria-pressed')).toBe('true');
  });

  it('a full-width left pane stays as it is', async () => {
    mountPanes();
    $panes.set('left');
    await act(async () => {
      openFile('docs/a.md', false);
    });
    expect($panes.get()).toBe('left');
  });
});

// Operator answer, story 2-7 park 7 (2026-12-14): closing the step view returns focus to its opener
describe('LeftPane focus back to the opener', () => {
  it('the opener takes focus once the diagram is back, and a later opener when it appears', async () => {
    const opener = document.createElement('button');
    opener.id = 'rp-steps-open-a';
    document.body.appendChild(opener);
    await mountPane();
    await act(async () => {
      openStep({ path: BUILD, seq: 1, n: 1, openerId: 'rp-steps-open-a' });
    });
    await act(async () => {
      backToDiagram();
    });
    expect(document.activeElement).toBe(opener);
    expect($returnFocus.get()).toBeNull();

    await act(async () => {
      openStep({ path: BUILD, seq: 1, n: 1, openerId: 'drawn-later' });
    });
    await act(async () => {
      backToDiagram();
    });
    expect($returnFocus.get()).toBe('drawn-later');
    const later = document.createElement('button');
    later.id = 'drawn-later';
    await act(async () => {
      document.body.appendChild(later);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.activeElement).toBe(later);
    expect($returnFocus.get()).toBeNull();
    opener.remove();
    later.remove();
  });
});
