// @vitest-environment jsdom
/**
 * `src/stores/files-search.ts` and the `/` key (epic 4 story 2, EXPERIENCE § 11): `/` focuses
 * an F1 search already on the page, else asks the run page for its Files tab and leaves the
 * search pending for the next F1 mount; `requestFilesTab` in `src/stores/files-focus.ts`.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { keyAction } from '../../src/lib/run/keys';
import { $filesFocus, $filesRequest, requestFilesTab } from '../../src/stores/files-focus';
import {
  $filesSearchPending,
  openFilesSearch,
  takePendingSearch,
} from '../../src/stores/files-search';

function input(disabled = false): HTMLInputElement {
  const el = document.createElement('input');
  el.type = 'search';
  el.setAttribute('data-files-search', '');
  el.disabled = disabled;
  document.body.append(el);
  return el;
}

afterEach(() => {
  document.body.innerHTML = '';
  $filesSearchPending.set(false);
  $filesFocus.set(null);
});

describe('openFilesSearch', () => {
  it('focuses the F1 search on the page and leaves nothing pending', () => {
    const el = input();
    const before = $filesRequest.get();
    openFilesSearch();
    expect(document.activeElement).toBe(el);
    expect($filesSearchPending.get()).toBe(false);
    expect($filesRequest.get()).toBe(before);
  });

  it('with a disabled search, asks for the Files tab and marks the search pending', () => {
    input(true);
    const before = $filesRequest.get();
    openFilesSearch(document);
    expect($filesSearchPending.get()).toBe(true);
    expect($filesRequest.get()).toBe(before + 1);
  });

  it('with a search that refuses focus (a collapsed pane), asks for the Files tab', () => {
    const el = input();
    el.focus = () => {};
    const before = $filesRequest.get();
    openFilesSearch();
    expect($filesSearchPending.get()).toBe(true);
    expect($filesRequest.get()).toBe(before + 1);
  });

  it('without a search, bumps the Files request and leaves the files focus untouched', () => {
    $filesFocus.set('epics[0]');
    const before = $filesRequest.get();
    openFilesSearch();
    expect($filesSearchPending.get()).toBe(true);
    expect($filesRequest.get()).toBe(before + 1);
    expect($filesFocus.get()).toBe('epics[0]');
  });
});

describe('takePendingSearch', () => {
  it('reads the flag once and clears it', () => {
    openFilesSearch();
    expect(takePendingSearch()).toBe(true);
    expect($filesSearchPending.get()).toBe(false);
    expect(takePendingSearch()).toBe(false);
  });
});

describe('requestFilesTab', () => {
  it('increments the request count only', () => {
    $filesFocus.set(null);
    const before = $filesRequest.get();
    requestFilesTab();
    expect($filesRequest.get()).toBe(before + 1);
    expect($filesFocus.get()).toBeNull();
  });
});

describe('the / key', () => {
  const press = (target: EventTarget | null) =>
    keyAction({ key: '/', target, metaKey: false, ctrlKey: false, altKey: false });

  it('maps to search outside a text field and to nothing inside one', () => {
    expect(press(document.body)).toBe('search');
    expect(press(input())).toBeNull();
    const area = document.createElement('textarea');
    document.body.append(area);
    expect(press(area)).toBeNull();
  });
});
