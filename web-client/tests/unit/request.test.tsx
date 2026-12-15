// @vitest-environment jsdom
/**
 * The request in Now (orchestrator-ui-rebuild 2-4; EXPERIENCE § 4.5): no choice preselected,
 * "Stop the run" confirmed by its own button, a refusal that keeps the form, a stop change that
 * resets the choice and keeps the note, the note that outlives the stop, the sent notice, the
 * conversation turn, and the state block's Answer focusing the first choice.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));
vi.mock('../../src/components/run/SessionPanel', () => ({ default: () => null }));

import type { components } from '../../src/api/schema';
import PanelNow, { type PanelNowProps } from '../../src/components/run-page/PanelNow';
import NowNotices from '../../src/components/run-page/NowNotices';
import Request, { type RequestProps } from '../../src/components/run-page/Request';
import RequestChoices from '../../src/components/run-page/RequestChoices';
import type { RunDetailOut } from '../../src/lib/run/detail';
import { $answerPending, $answerRequest, requestAnswer } from '../../src/stores/answer-focus';
import { $leftHost, $leftView } from '../../src/stores/left-view';
import { $requestDraft, resetRequestDraft } from '../../src/stores/request-draft';
import { RUN_ID, runDetail } from '../fixtures/run-detail';

type StepRowOut = components['schemas']['StepRowOut'];
type SessionOut = components['schemas']['SessionOut'];

const BUILD = 'epics[0].stories[0].build';

function row(): StepRowOut {
  return {
    seq: 1,
    path: BUILD,
    label: 'build',
    kind: 'agent',
    gate: 'liveness',
    status: 'blocked',
    token: 'BLK',
    reason: null,
    attempts: 1,
    latest: {
      n: 1,
      started_at: null,
      ended_at: null,
      seconds: null,
      harness: 'claude',
      model: 'm',
      exit_code: 0,
      cost_usd: null,
      log_tail: [],
    },
  };
}

function blocked(
  parkSeq = 3,
  admitted: RunDetailOut['admitted_signals'] = ['answer', 'retry', 'skip_story', 'cancel'],
  over: Partial<RunDetailOut> = {},
): RunDetailOut {
  return runDetail([row()], {
    run: { status: 'needs_you', park_seq: parkSeq },
    alert: {
      token: 'BLK',
      reason: 'Which channel should this post to?',
      park_kind: 'blocked',
      attribution: null,
    },
    gate_record: [
      {
        id: 'g',
        at: '2026-12-14T08:30:00Z',
        path: BUILD,
        event: 'blocked',
        actor: 'machine',
        text: '',
        attempt_n: 1,
      },
    ],
    stories: [{ epic_index: 0, story_id: '1-1', state: 'current' }],
    admitted_signals: admitted,
    ...over,
  });
}

function props(over: Partial<RequestProps> = {}): RequestProps {
  return {
    runId: RUN_ID,
    detail: blocked(),
    session: null,
    plannedFile: null,
    posting: false,
    onAnswer: vi.fn(() => Promise.resolve(null)),
    onMessage: vi.fn(() => Promise.resolve(null)),
    ...over,
  };
}

const radios = () => screen.queryAllByRole('radio') as HTMLInputElement[];
const send = () => screen.getByRole('button', { name: /^Send/ }) as HTMLButtonElement;
const note = () => screen.getByRole('textbox') as HTMLTextAreaElement;

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
}

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
  GET.mockResolvedValue({ response: { status: 404 } });
});

afterEach(() => {
  cleanup();
  resetRequestDraft(null);
  $requestDraft.set({ runId: null, note: '', sent: null });
  $answerRequest.set(0);
  $answerPending.set(false);
});

describe('the request', () => {
  it('AC2: renders in the § 4.5 order with no choice checked and Send answer disabled', () => {
    render(createElement(Request, props()));
    const form = document.getElementById('request')!;
    expect(form.getAttribute('aria-labelledby')).toBe('request-asked');
    const text = form.textContent!;
    const order = [
      'Request · build · attempt 1 · 2026-12-14 08:30Z',
      'The agent stopped on build with a question.',
      'Why the run stopped',
      'Which channel should this post to?',
      'Choices',
      'Note (optional',
      'Send answer',
      'Choose one of the 4.',
    ].map((part) => text.indexOf(part));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    expect(radios().map((r) => r.value)).toEqual(['answer', 'retry', 'skip_story', 'cancel']);
    expect(radios().some((r) => r.checked)).toBe(false);
    expect(send().disabled).toBe(true);
  });

  it('AC3: "Stop the run" makes the button its confirmation and posts cancel with the stop', async () => {
    const p = props();
    render(createElement(Request, p));
    await click(screen.getByRole('radio', { name: /^Stop the run/ }));
    expect(send().textContent).toBe('Send answer and stop the run');
    expect(document.getElementById('request')!.textContent).toContain(
      'After your answer: the run ends as cancelled; its worktrees are removed and an unpushed branch it created is deleted.',
    );
    await click(send());
    expect(p.onAnswer).toHaveBeenCalledWith({
      kind: 'cancel',
      payload: { confirm: true },
      stop: 3,
    });
  });

  it('AC4: a 409 says the answer was not recorded and keeps the card and the note', async () => {
    const problem = { status: 409, title: 'conflict', type: 'about:blank', detail: 'stale stop' };
    const p = props({ onAnswer: vi.fn(() => Promise.resolve(problem)) });
    render(createElement(Request, p));
    await click(screen.getByRole('radio', { name: /^Retry build/ }));
    fireEvent.change(note(), { target: { value: 'look at the fixture' } });
    await click(send());

    expect(screen.getByRole('alert').textContent).toBe(
      'The answer was not recorded: stale stop. The run still waits on you.',
    );
    expect((screen.getByRole('radio', { name: /^Retry build/ }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect(note().value).toBe('look at the fixture');
    expect($requestDraft.get().sent).toBeNull();
  });

  it('park_seq change during poll resets the choice', async () => {
    const p = props({ detail: blocked(3) });
    const view = render(createElement(Request, p));
    await click(screen.getByRole('radio', { name: /^Retry build/ }));
    fireEvent.change(note(), { target: { value: 'kept' } });

    await act(async () => {
      view.rerender(createElement(Request, { ...p, detail: blocked(4) }));
    });
    expect(radios().some((r) => r.checked)).toBe(false);
    expect(screen.getByRole('status').textContent).toBe(
      'The run moved to another stop while you were choosing. Choose again; your note is kept.',
    );
    expect(note().value).toBe('kept');
    expect(send().disabled).toBe(true);

    await click(screen.getByRole('radio', { name: /^Retry build/ }));
    await click(send());
    expect(p.onAnswer).toHaveBeenCalledWith({
      kind: 'retry',
      payload: { mode: 'restart', text: 'kept' },
      stop: 4,
    });
  });

  it('sends the stop the card was chosen at, not a later one', async () => {
    const p = props({ detail: blocked(3) });
    const view = render(createElement(Request, p));
    await click(screen.getByRole('radio', { name: /^Skip story/ }));
    // a poll with the same stop keeps the choice
    await act(async () => {
      view.rerender(createElement(Request, { ...p, detail: blocked(3) }));
    });
    await click(send());
    expect(p.onAnswer).toHaveBeenCalledWith({ kind: 'skip_story', stop: 3 });
  });

  it('an answer card keeps Send disabled until the note holds the answer', async () => {
    const p = props();
    render(createElement(Request, p));
    await click(screen.getByRole('radio', { name: /^Answer/ }));
    expect(screen.getByLabelText('Your answer')).toBeTruthy();
    expect(send().disabled).toBe(true);
    fireEvent.change(note(), { target: { value: '  ' } });
    expect(send().disabled).toBe(true);
    fireEvent.change(note(), { target: { value: 'the ops channel' } });
    expect(send().disabled).toBe(false);
    await click(send());
    expect(p.onAnswer).toHaveBeenCalledWith({
      kind: 'answer',
      payload: { text: 'the ops channel', mode: 'restart' },
      stop: 3,
    });
  });

  it('disables Send while a signal posts', async () => {
    render(createElement(Request, props({ posting: true })));
    await click(screen.getByRole('radio', { name: /^Retry build/ }));
    expect(send().disabled).toBe(true);
  });

  it('a retry card offers the session mode when a reply is available, and defaults to it', async () => {
    const detail = blocked(3, ['retry'], { reply_available: true } as Partial<RunDetailOut>);
    const p = props({ detail });
    render(createElement(Request, p));
    await click(screen.getByRole('radio', { name: /^Retry build/ }));
    const session = screen.getByRole('radio', { name: 'Session' }) as HTMLInputElement;
    expect(session.checked).toBe(true);
    await click(screen.getByRole('radio', { name: 'Restart' }));
    await click(send());
    expect(p.onAnswer).toHaveBeenCalledWith({
      kind: 'retry',
      payload: { mode: 'restart' },
      stop: 3,
    });
  });

  it('a retry card without a session says why restart is the only path', async () => {
    const detail = blocked(3, ['retry'], {
      resume_unavailable_reason: 'no_session',
    } as Partial<RunDetailOut>);
    render(createElement(Request, props({ detail })));
    await click(screen.getByRole('radio', { name: /^Retry build/ }));
    expect(screen.queryByRole('radio', { name: 'Session' })).toBeNull();
    expect(document.getElementById('request')!.textContent).toContain(
      'No session was recorded for this stop; restart is the only path.',
    );
  });

  it('a budget card posts the figure entered', async () => {
    const detail = runDetail([row()], {
      run: { status: 'needs_you', park_seq: 5 },
      alert: { token: 'BLK', reason: 'budget reached', park_kind: 'budget', attribution: null },
      admitted_signals: ['budget_raise', 'cancel'],
    });
    const p = props({ detail });
    render(createElement(Request, p));
    await click(screen.getByRole('radio', { name: /^Raise budget/ }));
    const field = screen.getByRole('spinbutton') as HTMLInputElement;
    expect(field.value).toBe('15.00');
    fireEvent.change(field, { target: { value: '' } });
    expect(send().disabled).toBe(true);
    fireEvent.change(field, { target: { value: '40.00' } });
    await click(send());
    expect(p.onAnswer).toHaveBeenCalledWith({
      kind: 'budget_raise',
      payload: { budget_usd: '40.00' },
      stop: 5,
    });
  });

  it('a protected-path accept names the files it covers, with their diffs to read', async () => {
    const detail = runDetail([row()], {
      run: { status: 'needs_you', park_seq: 6 },
      alert: {
        token: 'BLK',
        reason: 'protected: tests/a.test.ts',
        park_kind: 'protected_path',
        attribution: null,
        payload: { hits: [{ path: 'tests/a.test.ts', kind: 'added' }] },
      },
      stories: [{ epic_index: 0, story_id: '1-1', state: 'current' }],
      admitted_signals: ['continue', 'cancel'],
    });
    const p = props({ detail });
    render(createElement(Request, p));
    // Revised: orchestrator-ui-rebuild 2-6, 2026-12-14 — the material link is the file view's
    // address (story 4: "story 6 gives the address"), opened in the left pane, no new tab.
    const link = screen.getByRole('link', { name: 'tests/a.test.ts' });
    expect(link.getAttribute('target')).toBeNull();
    expect(link.getAttribute('href')).toBe(`/runs/${RUN_ID}/files/tests/a.test.ts?diff=1`);
    $leftHost.set(RUN_ID);
    history.replaceState(null, '', '/start');
    fireEvent.click(link);
    expect($leftView.get()).toEqual({ kind: 'file', path: 'tests/a.test.ts', diff: true });
    expect(location.pathname + location.search).toBe(
      `/runs/${RUN_ID}/files/tests/a.test.ts?diff=1`,
    );
    $leftHost.set(null);
    await click(screen.getByRole('radio', { name: /^Accept changes/ }));
    expect(screen.getByRole('list', { name: 'Files accepted' }).textContent).toContain(
      '+ tests/a.test.ts',
    );
    await click(send());
    expect(p.onAnswer).toHaveBeenCalledWith({
      kind: 'continue',
      payload: { files: ['tests/a.test.ts'] },
      stop: 6,
    });
  });

  it('a spec checkpoint folds the planned file under its link and opens it in the viewer', async () => {
    const detail = runDetail([row()], {
      run: { status: 'needs_you', park_seq: 2 },
      alert: {
        token: 'CHK',
        reason: 'spec ready',
        park_kind: 'checkpoint',
        row_kind: 'agent',
        attribution: null,
      },
      stories: [{ epic_index: 0, story_id: '1-1', state: 'current' }],
      admitted_signals: ['continue', 'answer'],
    });
    const plannedFile = { path: 'docs/stories/1-1-x.md', content: '# planned', size: 9, mtime: 0 };
    render(createElement(Request, props({ detail, plannedFile })));
    expect(radios().map((r) => r.value)).toEqual(['answer', 'continue']);
    expect(screen.getByRole('radio', { name: /^Accept/ })).toBeTruthy();
    expect(document.querySelector('#request details pre')!.textContent).toBe('# planned');
    // Revised: orchestrator-ui-rebuild 2-6, 2026-12-14 — the planned file opens in the file
    // view at its address in the left pane (story 4: "story 6 gives the address"), not a modal.
    const link = screen.getByRole('link', { name: 'docs/stories/1-1-x.md' });
    expect(link.getAttribute('href')).toBe(`/runs/${RUN_ID}/files/docs/stories/1-1-x.md`);
    expect(link.getAttribute('target')).toBeNull();
    $leftHost.set(RUN_ID);
    history.replaceState(null, '', '/start');
    await click(link);
    expect($leftView.get()).toEqual({ kind: 'file', path: 'docs/stories/1-1-x.md', diff: false });
    expect(location.pathname).toBe(`/runs/${RUN_ID}/files/docs/stories/1-1-x.md`);
    $leftHost.set(null);
  });

  it('a stale plan says how to see what changed and how to start a new run', () => {
    const detail = runDetail([row()], {
      run: { status: 'needs_you', park_seq: 2 },
      alert: { token: 'BLK', reason: 'plan stale: x', park_kind: 'plan_stale', attribution: null },
      admitted_signals: ['continue', 'cancel'],
    });
    render(createElement(Request, props({ detail })));
    expect(screen.getByRole('link', { name: 'start a new run' }).getAttribute('href')).toContain(
      '/workflows/new?',
    );
  });

  it('a conversation stop asks the turn and posts the message through onMessage only', async () => {
    const detail = runDetail([row()], {
      run: { status: 'needs_you', park_seq: 8 },
      alert: { token: 'BLK', reason: 'reply', park_kind: 'conversation', attribution: null },
      admitted_signals: ['cancel', 'session_end'],
    });
    const session = {
      active: true,
      anchor_edits: [],
      available: true,
      harness: null,
      model: null,
      scope: null,
      scopes: [],
      turn_running: false,
      turns: [
        {
          attempt_id: 'a',
          cost_usd: null,
          ended_at: null,
          exit_code: 0,
          message: 'm',
          reply: 'Which users does this cover?',
          started_at: null,
          status: 'done',
          turn: 1,
        },
      ],
    } as SessionOut;
    const p = props({ detail, session });
    render(createElement(Request, p));
    expect(document.getElementById('request-asked')!.textContent).toBe(
      'Which users does this cover?',
    );
    expect(radios()).toHaveLength(0);
    expect(send().textContent).toBe('Send');
    expect(send().disabled).toBe(true);
    fireEvent.change(note(), { target: { value: 'admins only' } });
    await click(send());
    expect(p.onMessage).toHaveBeenCalledWith('admins only');
    expect(p.onAnswer).not.toHaveBeenCalled();
    expect($requestDraft.get().sent!.stop).toBe(8);
  });

  it('a refused conversation message keeps the composer', async () => {
    const detail = runDetail([row()], {
      run: { status: 'needs_you', park_seq: 8 },
      alert: { token: 'BLK', reason: 'reply', park_kind: 'conversation', attribution: null },
      admitted_signals: ['cancel'],
    });
    const problem = { status: 409, title: 'turn running', type: 'about:blank' };
    render(
      createElement(Request, props({ detail, onMessage: vi.fn(() => Promise.resolve(problem)) })),
    );
    fireEvent.change(note(), { target: { value: 'again' } });
    await click(send());
    expect(screen.getByRole('alert').textContent).toContain('turn running');
    expect(note().value).toBe('again');
  });

  it('a refusal does not outlive its stop when no card was chosen', async () => {
    const detail = runDetail([row()], {
      run: { status: 'needs_you', park_seq: 8 },
      alert: { token: 'BLK', reason: 'reply', park_kind: 'conversation', attribution: null },
      admitted_signals: ['cancel'],
    });
    const problem = { status: 409, title: 'turn running', type: 'about:blank' };
    const p = props({ detail, onMessage: vi.fn(() => Promise.resolve(problem)) });
    const view = render(createElement(Request, p));
    fireEvent.change(note(), { target: { value: 'again' } });
    await click(send());
    expect(screen.getByRole('alert')).toBeTruthy();
    await act(async () => {
      view.rerender(createElement(Request, { ...p, detail: blocked(9) }));
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(note().value).toBe('again');
  });

  it('the Answer request focuses the first choice, mounted or not yet', async () => {
    const view = render(createElement(Request, props()));
    act(() => requestAnswer());
    expect(document.activeElement).toBe(radios()[0]);
    view.unmount();
    act(() => requestAnswer());
    render(createElement(Request, props()));
    expect(document.activeElement).toBe(radios()[0]);
    expect($answerPending.get()).toBe(false);
  });
});

function panelProps(detail: RunDetailOut, over: Partial<PanelNowProps> = {}): PanelNowProps {
  return {
    runId: RUN_ID,
    detail,
    session: null,
    posting: null,
    error: null,
    onSignal: vi.fn(() => Promise.resolve(null)),
    onAnswer: vi.fn(() => Promise.resolve(null)),
    onRefresh: vi.fn(() => Promise.resolve()),
    ...over,
  };
}

// story 2-7, 2026-12-14 (BR-5, Operator ruling (3)): the old banner's chat-thread line
describe('the chat thread of the stop', () => {
  it('shows the thread line under the attribution when the stop has one', () => {
    const base = blocked();
    const detail = {
      ...base,
      alert: {
        ...base.alert!,
        chat_thread: {
          provider: 'slack' as const,
          state: 'failed' as const,
          error: 'not_in_channel',
        },
      },
    };
    render(createElement(Request, props({ detail })));
    const line = screen.getByTestId('wf-chat-thread');
    expect(line.textContent).toContain('thread post failed; not retried');
    expect(screen.getByTestId('wf-chat-thread-error').textContent).toBe('not_in_channel');
    const attribution = document.querySelector('.rp-request-attrib')!;
    expect(
      attribution.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      line.compareDocumentPosition(document.getElementById('request-asked')!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows no line when the stop has no thread', () => {
    render(createElement(Request, props()));
    expect(screen.queryByTestId('wf-chat-thread')).toBeNull();
  });
});

describe('the request in Now', () => {
  it('success shows the Answer sent notice and focuses it', async () => {
    const p = panelProps(blocked(3));
    render(createElement(PanelNow, p));
    await click(screen.getByRole('radio', { name: /^Retry build/ }));
    await click(send());
    const notice = screen.getByRole('status');
    expect(notice.textContent).toMatch(
      /^Answer sent \d{4}-\d\d-\d\d \d\d:\d\dZ · Retry build\. Build runs again as attempt 2\. Your answer is in History\.$/,
    );
    expect(document.activeElement).toBe(notice);
  });

  it('hides the sent notice while the run waits at another stop', async () => {
    const p = panelProps(blocked(3));
    const view = render(createElement(PanelNow, p));
    await click(screen.getByRole('radio', { name: /^Retry build/ }));
    await click(send());
    await act(async () => {
      view.rerender(createElement(PanelNow, { ...p, detail: blocked(4) }));
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('does not bring the sent notice back once a later stop was answered elsewhere', async () => {
    const p = panelProps(blocked(3));
    const view = render(createElement(PanelNow, p));
    await click(screen.getByRole('radio', { name: /^Retry build/ }));
    await click(send());
    const running = runDetail([], { run: { park_seq: 4 }, admitted_signals: ['pause', 'cancel'] });
    await act(async () => {
      view.rerender(createElement(PanelNow, { ...p, detail: running }));
    });
    expect(document.getElementById('now')!.textContent).not.toContain('Answer sent');
  });

  it('does not call a note unsent while its answer is still posting', async () => {
    const p = panelProps(blocked(3));
    const view = render(createElement(PanelNow, p));
    fireEvent.change(note(), { target: { value: 'try the ops channel' } });
    const running = runDetail([], { admitted_signals: ['pause', 'cancel'] });
    await act(async () => {
      view.rerender(createElement(PanelNow, { ...p, detail: running, posting: 'retry' }));
    });
    expect(document.getElementById('now')!.textContent).not.toContain('Your note was not sent');
  });

  it('unsent note survives a state change', async () => {
    const p = panelProps(blocked(3));
    const view = render(createElement(PanelNow, p));
    fireEvent.change(note(), { target: { value: 'try the ops channel' } });

    const running = runDetail([], { admitted_signals: ['pause', 'cancel'] });
    await act(async () => {
      view.rerender(createElement(PanelNow, { ...p, detail: running }));
    });
    expect(document.getElementById('request')).toBeNull();
    const now = document.getElementById('now')!;
    expect(now.textContent).toContain(
      'The run no longer waits on this request. Your note was not sent:',
    );
    expect(now.querySelector('blockquote')!.textContent).toBe('try the ops channel');

    await click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(now.querySelector('blockquote')).toBeNull();
    expect($requestDraft.get().note).toBe('');
  });

  it('keeps the note across a remount, as a tab switch does', () => {
    const p = panelProps(blocked(3));
    const view = render(createElement(PanelNow, p));
    fireEvent.change(note(), { target: { value: 'half written' } });
    view.unmount();
    render(createElement(PanelNow, p));
    expect(note().value).toBe('half written');
  });
});

describe('RequestChoices and NowNotices', () => {
  it('renders one unchecked card per choice and reports the one chosen', () => {
    const onChoose = vi.fn();
    render(
      createElement(RequestChoices, {
        detail: blocked(),
        choices: [
          { kind: 'retry', label: 'Retry build', causes: 'runs again', after: 'a' },
          { kind: 'cancel', label: 'Stop the run', causes: 'ends', after: 'b' },
        ],
        chosen: null,
        onChoose,
        mode: 'restart',
        onMode: vi.fn(),
        amount: '',
        onAmount: vi.fn(),
      }),
    );
    expect(radios().map((r) => r.checked)).toEqual([false, false]);
    fireEvent.click(screen.getByRole('radio', { name: /^Stop the run/ }));
    expect(onChoose).toHaveBeenCalledWith('cancel');
  });

  it('shows nothing with no sent answer and no unsent note', () => {
    const view = render(createElement(NowNotices, { sent: null, unsent: '  ' }));
    expect(view.container.innerHTML).toBe('');
  });
});
