// @vitest-environment jsdom
/**
 * The left pane in place (orchestrator-ui-rebuild 3-4, AC9): with the workspace as host, a step
 * or a file still replaces the left pane and counts as an open, but no address is pushed and no
 * step drawer opens. The run page's push behaviour is `left-view-store.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  $leftHost,
  $leftInPlace,
  $leftRequest,
  $leftView,
  backToDiagram,
  openFile,
  openStep,
  showLeft,
} from '../../src/stores/left-view';
import { $stepDrawer, closeStepDrawer } from '../../src/stores/step-drawer';
import { RUN_ID } from '../fixtures/run-detail';

const BUILD = 'epics[0].stories[0].build';
const START = '/initiatives/ini-1';

beforeEach(() => {
  history.replaceState(null, '', START);
  $leftHost.set(RUN_ID);
  $leftInPlace.set(true);
  $leftView.set({ kind: 'diagram' });
});

afterEach(() => {
  closeStepDrawer();
  $leftHost.set(null);
  $leftInPlace.set(false);
});

describe('in place', () => {
  it('starts false', () => {
    $leftInPlace.set(false);
    expect($leftInPlace.get()).toBe(false);
  });

  it('openStep shows the step, counts the open, pushes nothing, opens no drawer', () => {
    const before = history.length;
    const requests = $leftRequest.get();
    openStep({ path: BUILD, seq: 4, n: 2, openerId: 'x', tab: 'prompt' });
    expect($leftView.get()).toEqual({ kind: 'step', path: BUILD, tab: 'prompt' });
    expect($leftRequest.get()).toBe(requests + 1);
    expect($stepDrawer.get()).toBeNull();
    expect(location.pathname).toBe(START);
    expect(history.length).toBe(before);
  });

  it('openFile, showLeft and backToDiagram change the view and push nothing', () => {
    const before = history.length;
    openFile('docs/SPEC.md', true);
    expect($leftView.get()).toEqual({ kind: 'file', path: 'docs/SPEC.md', diff: true });
    showLeft({ kind: 'step', path: BUILD });
    expect($leftView.get()).toEqual({ kind: 'step', path: BUILD });
    backToDiagram();
    expect($leftView.get()).toEqual({ kind: 'diagram' });
    expect(location.pathname).toBe(START);
    expect(history.length).toBe(before);
  });

  it('with the flag cleared the run page pushes again', () => {
    $leftInPlace.set(false);
    showLeft({ kind: 'step', path: BUILD });
    expect(location.pathname).not.toBe(START);
  });
});
