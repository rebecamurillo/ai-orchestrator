// @vitest-environment jsdom
/**
 * The left pane's store (orchestrator-ui-rebuild 2-6): with no run page registered every
 * opener still opens today's step drawer and pushes nothing; with one, a step or a file
 * replaces the diagram and pushes its address; back pushes the run address.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fileAddress } from '../../src/lib/run/file-path';
import { runAddress, stepAddress } from '../../src/lib/run/left-address';
import {
  $leftHost,
  $leftRequest,
  $leftView,
  $returnFocus,
  backToDiagram,
  openFile,
  openStep,
  showLeft,
} from '../../src/stores/left-view';
import { $stepDrawer, closeStepDrawer } from '../../src/stores/step-drawer';
import { RUN_ID } from '../fixtures/run-detail';

const BUILD = 'epics[0].stories[0].build';

beforeEach(() => {
  history.replaceState(null, '', '/start');
  $leftHost.set(null);
  $leftView.set({ kind: 'diagram' });
});

afterEach(() => {
  closeStepDrawer();
  $leftHost.set(null);
});

describe('openStep', () => {
  it('with no run page opens the step drawer and pushes nothing', () => {
    const before = history.length;
    openStep({ path: BUILD, seq: 4, n: 2, openerId: 'x', tab: 'prompt' });
    expect($stepDrawer.get()).toEqual({ seq: 4, n: 2, openerId: 'x' });
    expect($leftView.get()).toEqual({ kind: 'diagram' });
    expect(location.pathname).toBe('/start');
    expect(history.length).toBe(before);
  });

  it('on the run page shows the step with its tab and pushes its address', () => {
    $leftHost.set(RUN_ID);
    const before = $leftRequest.get();
    openStep({ path: BUILD, seq: 4, n: 2, openerId: 'x', tab: 'attempts' });
    expect($stepDrawer.get()).toBeNull();
    expect($leftView.get()).toEqual({ kind: 'step', path: BUILD, tab: 'attempts' });
    expect(location.pathname).toBe(stepAddress(RUN_ID, BUILD));
    expect($leftRequest.get()).toBe(before + 1);
  });
});

describe('openFile and backToDiagram', () => {
  it('openFile pushes the file address with its diff', () => {
    $leftHost.set(RUN_ID);
    openFile('tests/a.test.ts', true);
    expect($leftView.get()).toEqual({ kind: 'file', path: 'tests/a.test.ts', diff: true });
    expect(location.pathname + location.search).toBe(fileAddress(RUN_ID, 'tests/a.test.ts', true));
    openFile('docs/a b.md', false);
    expect(location.pathname + location.search).toBe(fileAddress(RUN_ID, 'docs/a b.md'));
  });

  it('openFile refuses a path that does not name one file and pushes nothing', () => {
    $leftHost.set(RUN_ID);
    const before = location.pathname;
    for (const path of ['../x', '/etc/passwd', 'a/*.md']) {
      openFile(path, false);
      expect($leftView.get()).toEqual({ kind: 'refused' });
      expect(location.pathname).toBe(before);
    }
  });

  it('backToDiagram pushes the run address and does not ask for the left pane', () => {
    $leftHost.set(RUN_ID);
    openFile('docs/a.md', false);
    const before = $leftRequest.get();
    const length = history.length;
    backToDiagram();
    expect($leftView.get()).toEqual({ kind: 'diagram' });
    expect(location.pathname).toBe(runAddress(RUN_ID));
    expect(history.length).toBe(length + 1);
    expect($leftRequest.get()).toBe(before);
  });

  it('showLeft without push only sets the view', () => {
    $leftHost.set(RUN_ID);
    showLeft({ kind: 'step', path: BUILD }, false);
    expect($leftView.get()).toEqual({ kind: 'step', path: BUILD });
    expect(location.pathname).toBe('/start');
  });

  it('with no run page nothing is pushed', () => {
    openFile('docs/a.md', false);
    backToDiagram();
    expect(location.pathname).toBe('/start');
  });
});

// Operator answer, story 2-7 park 7 (2026-12-14): closing the step view returns focus to its opener
describe('focus back to the opener', () => {
  it('backToDiagram after openStep asks for the opener to take focus once', () => {
    $leftHost.set(RUN_ID);
    $returnFocus.set(null);
    openStep({ path: BUILD, seq: 4, n: 2, openerId: 'rp-steps-open-x' });
    expect($returnFocus.get()).toBeNull();
    backToDiagram();
    expect($returnFocus.get()).toBe('rp-steps-open-x');
    $returnFocus.set(null);
    backToDiagram();
    expect($returnFocus.get()).toBeNull();
  });

  it('a view not opened from an opener returns focus nowhere', () => {
    $leftHost.set(RUN_ID);
    $returnFocus.set(null);
    showLeft({ kind: 'step', path: BUILD });
    backToDiagram();
    expect($returnFocus.get()).toBeNull();
  });
});
