// @vitest-environment jsdom
/**
 * The run page's signal refusal line and the state block's Answer focus, moved out of
 * `RunPage.tsx` to keep the island under 300 lines (orchestrator-ui-rebuild story 2-7).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { focusAnswer, refusal } from '../../src/components/run-page/run-page-actions';
import { $answerRequest } from '../../src/stores/answer-focus';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('refusal', () => {
  it('names a refused signal by the problem it carried', () => {
    expect(refusal({ status: 409, title: 'conflict', type: 'about:blank', detail: 'stale' })).toBe(
      'The signal was not recorded: stale.',
    );
    expect(refusal({ status: 409, title: 'conflict', type: 'about:blank' })).toBe(
      'The signal was not recorded: conflict.',
    );
  });

  it('names the request that never reached the API', () => {
    expect(
      refusal({ status: 0, title: 'the request failed', type: 'about:blank', detail: 'POST x' }),
    ).toBe('POST x');
  });
});

describe('focusAnswer', () => {
  it('asks Now to show and focuses the first choice of the request', () => {
    Element.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = `<div id="now" tabindex="-1"><section id="request">
      <input type="radio" name="request-choice" value="a" /><textarea></textarea></section></div>`;
    const asked = vi.fn();
    const off = $answerRequest.listen(asked);
    focusAnswer();
    off();
    expect(asked).toHaveBeenCalled();
    expect(document.activeElement).toBe(document.querySelector('input[name="request-choice"]'));
  });

  it('falls back to the request text, then Now, and does nothing without either', () => {
    Element.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = `<div id="now" tabindex="-1"><section id="request"><textarea></textarea></section></div>`;
    focusAnswer();
    expect(document.activeElement?.tagName).toBe('TEXTAREA');

    document.body.innerHTML = `<div id="now" tabindex="-1"></div>`;
    focusAnswer();
    expect(document.activeElement?.id).toBe('now');

    document.body.innerHTML = '';
    expect(() => focusAnswer()).not.toThrow();
  });
});
