// @vitest-environment jsdom
/**
 * The run page's `/` (epic 4 story 2, EXPERIENCE § 11; park 12): with no F1 search on the
 * page, `/` asks for the Files tab, brings the panel on screen and leaves the search pending.
 * Module covered: `src/components/run-page/RunPanes.tsx`.
 */
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import RunPanes from '../../src/components/run-page/RunPanes';
import { $filesRequest } from '../../src/stores/files-focus';
import { $filesSearchPending } from '../../src/stores/files-search';
import { $panes, startPrefs } from '../../src/stores/prefs';

function mount() {
  return render(
    createElement(RunPanes, {
      left: createElement('div', null, 'the diagram'),
      leftName: 'Diagram',
      panel: () => createElement('div', null, 'the panel'),
    }),
  );
}

const root = () => document.querySelector('.rp-panes') as HTMLElement;

function press(key: string, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  localStorage.clear();
  $panes.set('both');
  $filesSearchPending.set(false);
});

afterEach(() => {
  cleanup();
  startPrefs()();
  localStorage.clear();
  $filesSearchPending.set(false);
});

describe('RunPanes · /', () => {
  it('on the body: requests the Files tab, marks the search pending, shows the panel', () => {
    mount();
    act(() => $panes.set('left'));
    const before = $filesRequest.get();
    const event = press('/');
    expect(event.defaultPrevented).toBe(true);
    expect($filesRequest.get()).toBe(before + 1);
    expect($filesSearchPending.get()).toBe(true);
    expect(root().dataset.panes).toBe('both');
    expect(root().dataset.phonePane).toBe('panel');
  });

  it('inside a textarea: nothing moves', () => {
    mount();
    const area = document.createElement('textarea');
    document.body.append(area);
    const before = $filesRequest.get();
    const event = press('/', area);
    expect(event.defaultPrevented).toBe(false);
    expect($filesRequest.get()).toBe(before);
    expect($filesSearchPending.get()).toBe(false);
    area.remove();
  });
});
