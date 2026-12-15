// @vitest-environment jsdom
/**
 * Focus back to the step view's opener (Operator answer, story 2-7 park 7, 2026-12-14) is
 * withdrawn once it is stale: another left view opened, or the operator acting before the
 * opener is drawn, so a late opener never pulls focus away from what they are doing.
 */
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET } }));
vi.mock('../../src/components/run/DiagramSection', () => ({
  default: () => createElement('div', { 'data-testid': 'wf-diagram' }),
}));

import LeftPane from '../../src/components/run-page/LeftPane';
import {
  $leftHost,
  $leftView,
  $returnFocus,
  backToDiagram,
  openStep,
  showLeft,
} from '../../src/stores/left-view';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

const BUILD = 'epics[0].stories[0].build';

beforeEach(() => {
  GET.mockReset();
  GET.mockResolvedValue({ response: { status: 404 } });
  $leftHost.set(RUN_ID);
  $leftView.set({ kind: 'diagram' });
  $returnFocus.set(null);
  history.replaceState(null, '', `/runs/${RUN_ID}`);
});

afterEach(() => {
  cleanup();
  $leftHost.set(null);
  $leftView.set({ kind: 'diagram' });
  $returnFocus.set(null);
});

async function mountPane() {
  await act(async () => {
    render(createElement(LeftPane, { runId: RUN_ID, detail: runDetail([]), paneControls: null }));
  });
}

async function closeFrom(openerId: string) {
  await act(async () => {
    openStep({ path: BUILD, seq: 1, n: 1, openerId });
  });
  await act(async () => {
    backToDiagram();
  });
}

describe('a pending focus return', () => {
  it('is dropped when the operator acts before the opener is drawn', async () => {
    await mountPane();
    await closeFrom('drawn-late');
    expect($returnFocus.get()).toBe('drawn-late');
    const other = document.createElement('button');
    document.body.appendChild(other);
    other.focus();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    });
    expect($returnFocus.get()).toBeNull();
    const late = document.createElement('button');
    late.id = 'drawn-late';
    await act(async () => {
      document.body.appendChild(late);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.activeElement).toBe(other);
    other.remove();
    late.remove();
  });

  it('is dropped by a pointer press too', async () => {
    await mountPane();
    await closeFrom('drawn-late');
    await act(async () => {
      document.dispatchEvent(new Event('pointerdown'));
    });
    expect($returnFocus.get()).toBeNull();
  });

  it('is dropped when another left view opens', async () => {
    await closeFrom('never-drawn');
    expect($returnFocus.get()).toBe('never-drawn');
    showLeft({ kind: 'file', path: 'docs/a.md', diff: false }, false);
    expect($returnFocus.get()).toBeNull();
  });
});
