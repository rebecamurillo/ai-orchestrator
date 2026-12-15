// @vitest-environment jsdom
/** The History row the run page's History tab and the workspace History share. */
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import HistoryRow from '../../src/components/run-page/HistoryRow';

afterEach(cleanup);

const table = (row: Parameters<typeof HistoryRow>[0]) =>
  render(
    createElement('table', null, createElement('tbody', null, createElement(HistoryRow, row))),
  );

describe('HistoryRow', () => {
  it('time, who and event; rp-you for the operator', () => {
    table({ row: { id: 'r1', time: 't', who: 'you', you: true, event: 'answer' } });
    const cells = [...document.querySelectorAll('td')];
    expect(cells.map((c) => c.textContent)).toEqual(['t', 'you', 'answer']);
    expect(cells[0]!.className).toBe('rp-history-time');
    expect(cells[1]!.className).toBe('rp-you');
    expect(document.querySelector('tr')!.getAttribute('data-row')).toBe('r1');
  });

  it('the extra cells sit after the time, the end cells after the event', () => {
    table({
      row: { id: 'r2', time: 't', who: 'run', you: false, event: 'start' },
      extra: createElement('td', null, 'workflow 1 · spec'),
      end: createElement('td', null, 'run ›'),
    });
    const cells = [...document.querySelectorAll('td')];
    expect(cells.map((c) => c.textContent)).toEqual([
      't',
      'workflow 1 · spec',
      'run',
      'start',
      'run ›',
    ]);
    expect(cells[2]!.className).toBe('');
  });
});
