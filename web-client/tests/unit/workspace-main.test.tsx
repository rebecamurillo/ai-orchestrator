// @vitest-environment jsdom
/** The workspace main area and its modals (orchestrator-ui-rebuild 3-3; EXPERIENCE § 5). */
import { createElement, createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import WorkspaceMain from '../../src/components/workspace/WorkspaceMain';
import WorkspaceModals from '../../src/components/workspace/WorkspaceModals';
import { detail } from './initiative-fixtures';

beforeEach(() => {
  GET.mockReset();
  GET.mockResolvedValue({ data: null, response: { status: 404 } });
});
afterEach(cleanup);

const main = (over: Record<string, unknown>) =>
  render(
    createElement(WorkspaceMain, {
      detail: detail(),
      selection: { position: 1, stepId: 'ux' },
      view: { kind: 'workflow' },
      runId: null,
      notStarted: 'Starts when the initiative starts.',
      onSelect: vi.fn(),
      onOpenRun: vi.fn(),
      ...over,
    } as never),
  );

describe('WorkspaceMain', () => {
  it('no run: the not-started sentence above the interim body, no data-run-id', () => {
    main({});
    expect(screen.getByTestId('ws-not-started').textContent).toBe(
      'Starts when the initiative starts.',
    );
    expect(screen.getByTestId('ini-conversation')).toBeTruthy();
    expect(screen.getByTestId('ws-main').hasAttribute('data-run-id')).toBe(false);
  });

  it('a run: data-run-id and no sentence', () => {
    main({ runId: 'r1', view: { kind: 'run', runId: 'r1' } });
    expect(screen.getByTestId('ws-main').getAttribute('data-run-id')).toBe('r1');
    expect(screen.queryByTestId('ws-not-started')).toBeNull();
  });

  it('files and history views', () => {
    main({ view: { kind: 'files' } });
    expect(screen.getByTestId('ini-files')).toBeTruthy();
    expect(screen.queryByTestId('ini-conversation')).toBeNull();
    cleanup();
    main({ view: { kind: 'history' } });
    expect(screen.getByTestId('ws-history')).toBeTruthy();
    expect(GET).toHaveBeenCalledWith('/initiatives/{initiative_id}/history', {
      params: { path: { initiative_id: 'ini-1' }, query: { limit: 50 } },
    });
  });
});

describe('WorkspaceModals', () => {
  const modals = (over: Record<string, unknown>) => {
    const onClose = vi.fn();
    render(
      createElement(WorkspaceModals, {
        detail: detail(),
        modal: null,
        force: null,
        reopen: null,
        cancelRef: createRef<HTMLButtonElement>(),
        onClose,
        onReopened: vi.fn(),
        ...over,
      } as never),
    );
    return onClose;
  };

  it('nothing open, or a kind without its values, renders nothing', () => {
    modals({});
    modals({ modal: 'force' });
    modals({ modal: 'reopen' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('each kind opens its own dialog', () => {
    const onClose = modals({
      modal: 'force',
      force: { current: 'ux', next: 'plan', parkSeq: 7, workflow: 'spec', nextWorkflow: null },
    });
    expect(screen.getByRole('dialog', { name: 'START PLAN NOW' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
    cleanup();
    modals({ modal: 'cancel' });
    expect(screen.getByRole('dialog', { name: 'Cancel initiative' })).toBeTruthy();
    cleanup();
    modals({ modal: 'reopen', reopen: { origin: 'advance', runId: null } });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
