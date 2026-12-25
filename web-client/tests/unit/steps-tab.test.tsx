// @vitest-environment jsdom
/**
 * The Steps tab (orchestrator-ui-rebuild 2-5, AC1, AC5): the epic-grouped story/step table,
 * titles from files-by-epic, the row a `#step-{seq}` fragment names, and the failed-read line.
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST: vi.fn() } }));

import ReadFailed from '../../src/components/run-page/ReadFailed';
import StepsTab from '../../src/components/run-page/StepsTab';
import type { RunDetailOut, StepRowOut, StoryCellOut } from '../../src/lib/run/detail';
import type { ReadFailure } from '../../src/lib/run/read-failed';
import { step } from '../fixtures/run-graph';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

const LATEST = {
  n: 2,
  harness: 'claude',
  model: 'sonnet',
  seconds: 120,
  exit_code: null,
  cost_usd: null,
  ended_at: null,
  started_at: null,
  log_tail: [],
};

function fixtureSteps(): StepRowOut[] {
  const rows: StepRowOut[] = [
    step('plan', { seq: 1, label: 'plan', status: 'done', cost_usd: '0.10' }),
  ];
  let seq = 2;
  for (const e of [0, 1]) {
    rows.push(step(`epics[${e}].setup`, { seq: seq++, label: `epic ${e + 1} · setup` }));
    for (const k of [0, 1, 2]) {
      const running = e === 1 && k === 1;
      rows.push(
        step(`epics[${e}].stories[${k}].build`, {
          seq: seq++,
          label: `epic ${e + 1} · story ${e + 1}-${k + 1} · build`,
          status: running ? 'running' : e === 0 ? 'done' : 'queued',
          attempts: running ? 2 : 0,
          latest: running ? LATEST : null,
        }),
      );
    }
  }
  return rows;
}

const CELLS: StoryCellOut[] = [
  { epic_index: 0, story_id: '1-1', state: 'done', cost_usd: '2.5' },
  { epic_index: 0, story_id: '1-2', state: 'done', cost_usd: '1.25' },
  { epic_index: 0, story_id: '1-3', state: 'done' },
  { epic_index: 1, story_id: '2-1', state: 'done', cost_usd: '0.75' },
  { epic_index: 1, story_id: '2-2', state: 'current' },
  { epic_index: 1, story_id: '2-3', state: 'future' },
];

const DETAIL = runDetail(fixtureSteps(), { stories: CELLS });

const TITLES = {
  epics: [
    {
      index: 0,
      title: 'Ledger',
      folder: 'e1',
      files: [],
      stories: [
        { id: '1-1', title: 'Write the ledger', started: true, story_file: null, changed: [] },
      ],
    },
    { index: 1, title: 'Sync', folder: 'e2', files: [], stories: [] },
  ],
};

function mount(
  fragment: { seq: number } | { raw: string } | null = null,
  failure: ReadFailure | null = null,
  detail: RunDetailOut = DETAIL,
) {
  const onReadAgain = vi.fn();
  render(createElement(StepsTab, { runId: RUN_ID, detail, fragment, failure, onReadAgain }));
  return onReadAgain;
}

const table = () => screen.getByTestId('wf-steps');
const storyRows = () => [...table().querySelectorAll('tbody tr[data-row]')];

beforeEach(() => {
  GET.mockReset();
  GET.mockResolvedValue({ data: TITLES, response: { status: 200 } });
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(cleanup);

describe('StepsTab', () => {
  it('AC1: two epic heads with n/m stories and six story rows', async () => {
    mount();
    await screen.findByText('Epic 1 · Ledger · 3/3 stories');
    expect(screen.getByText('Epic 2 · Sync · 1/3 stories')).toBeTruthy();
    expect(GET).toHaveBeenCalledWith('/runs/{run_id}/files-by-epic', {
      params: { path: { run_id: RUN_ID } },
    });
    const heads = [...table().querySelectorAll('tr.rp-steps-group th')];
    expect(heads.map((th) => th.getAttribute('colspan'))).toEqual(['5', '5']);
    const ids = storyRows().map((tr) => tr.querySelector('td')!.textContent);
    expect(ids).toEqual(['1', '2', '1-1', '1-2', '1-3', '6', '2-1', '2-2', '2-3']);
    const story = (id: string) =>
      storyRows().find((tr) => tr.querySelector('td')!.textContent === id)!;
    expect(story('1-1').textContent).toContain('Write the ledger');
    expect(story('1-1').querySelector('.state[data-state="done"]')).not.toBeNull();
    expect(story('1-1').textContent).toContain('$2.50');
    expect(story('1-3').textContent).toContain('—');
    expect(story('2-3').querySelector('.state[data-state="to-come"]')).not.toBeNull();
    expect(story('1').textContent).toContain('$0.10');
  });

  it('AC1: the current row carries data-current and its live line', async () => {
    mount();
    await screen.findByText('Epic 1 · Ledger · 3/3 stories');
    const current = table().querySelectorAll('tr[data-current="true"]');
    expect(current).toHaveLength(1);
    expect(current[0]!.getAttribute('aria-current')).toBe('step');
    expect(current[0]!.textContent).toContain('2-2');
    expect(current[0]!.querySelector('.rp-steps-live')!.textContent).toBe('build · attempt 2');
    expect(current[0]!.querySelector('.state[data-state="running"]')).not.toBeNull();
  });

  it('marks the story row holding the fragment seq and scrolls to it', async () => {
    mount({ seq: 4 });
    await screen.findByText('Epic 1 · Ledger · 3/3 stories');
    const marked = table().querySelectorAll('tr[data-marked="true"]');
    expect(marked).toHaveLength(1);
    expect(marked[0]!.textContent).toContain('1-2');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    expect(screen.queryByText(/is not in this run/)).toBeNull();
  });

  it.each([
    [{ raw: 'abc' }, 'Step abc is not in this run'],
    [{ seq: 999 }, 'Step 999 is not in this run'],
  ])('AC5: %j marks nothing and says so', async (fragment, text) => {
    mount(fragment);
    await screen.findByText('Epic 1 · Ledger · 3/3 stories');
    expect(table().querySelectorAll('tr[data-marked="true"]')).toHaveLength(0);
    expect(screen.getByText(text).getAttribute('role')).toBe('status');
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('a titles read that answers 503 shows the line and the table without titles', async () => {
    GET.mockResolvedValueOnce({ error: { status: 503 }, response: { status: 503 } });
    const onReadAgain = mount();
    const line = await screen.findByText(/Steps could not be read/);
    expect(line.textContent).toContain('The orchestrator answered 503 at');
    expect(screen.getByText('Epic 1 · 3/3 stories')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    expect(onReadAgain).toHaveBeenCalledOnce();
    await screen.findByText('Epic 1 · Ledger · 3/3 stories');
    expect(GET).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Steps could not be read/)).toBeNull();
  });

  it('a titles read that throws says nothing answered', async () => {
    GET.mockRejectedValueOnce(new Error('offline'));
    mount();
    const line = await screen.findByText(/Steps could not be read/);
    expect(line.textContent).toContain('The orchestrator answered nothing at');
  });

  it('the detail re-read failure comes first', async () => {
    mount(null, { status: 502, at: new Date('2026-12-14T10:00:00Z') });
    await screen.findByText('Epic 1 · Ledger · 3/3 stories');
    await waitFor(() =>
      expect(screen.getByText(/Steps could not be read/).textContent).toContain(
        'answered 502 at 2026-12-14 10:00Z',
      ),
    );
  });
});

describe('ReadFailed', () => {
  it('draws the failed state rule beside the line, and reads again on request', () => {
    const onReadAgain = vi.fn();
    render(
      createElement(ReadFailed, {
        what: 'Steps',
        status: 502,
        at: new Date('2026-12-14T10:00:00Z'),
        onReadAgain,
      }),
    );
    const line = screen.getByRole('status');
    expect(line.className).toBe('rp-notice rp-read-failed');
    expect(line.querySelector('.state[data-state="failed"]')).not.toBeNull();
    expect(line.textContent).toContain('Steps could not be read. The orchestrator answered 502');
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    expect(onReadAgain).toHaveBeenCalledOnce();
  });
});
