// @vitest-environment jsdom
/**
 * The workspace's current-run helpers, moved out of the island to keep it within the component
 * limit (orchestrator-ui-rebuild 4-3), and the island's files mode on a files address.
 */
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../src/api/client', () => ({ api: { GET, POST } }));

import Workspace from '../../src/islands/Workspace';
import { currentRunId, runMoving } from '../../src/lib/initiative/page';
import { stopPolling } from '../../src/stores/poll';
import { RUN_ID, runDetail } from '../fixtures/run-detail';
import { detail, workflow } from './initiative-fixtures';

afterEach(() => {
  stopPolling();
  cleanup();
  GET.mockReset();
});

describe('runMoving', () => {
  it('only a running or queued run moves', () => {
    expect(runMoving(null)).toBe(false);
    expect(runMoving(runDetail([], { run: { status: 'running' } }))).toBe(true);
    expect(runMoving(runDetail([], { run: { status: 'queued' } }))).toBe(true);
    expect(runMoving(runDetail([], { run: { status: 'needs_you' } }))).toBe(false);
  });
});

describe('currentRunId', () => {
  it("names the current workflow's run, or none", () => {
    const d = detail({
      current_position: 2,
      workflows: [workflow('spec', 1, { run_id: 'a' }), workflow('build', 2, { run_id: RUN_ID })],
    });
    expect(currentRunId(d)).toBe(RUN_ID);
    expect(currentRunId(detail({ current_position: 3 }))).toBeNull();
    expect(currentRunId(detail())).toBeNull();
  });
});

describe('Workspace files mode', () => {
  it('a files address shows the tree and the reader in place of the map and run body', async () => {
    GET.mockImplementation(async (path: string) => {
      const empty = detail({ workflows: [workflow('spec', 1), workflow('build', 2)] });
      if (path === '/initiatives/{initiative_id}')
        return { data: empty, response: { status: 200 } };
      return { response: { status: 404 } };
    });
    render(
      createElement(Workspace, {
        initiativeId: 'ini-1',
        initialWorkflow: null,
        initialFiles: { kind: 'list' },
      }),
    );
    expect((await screen.findByRole('link', { name: '‹ Map' })).getAttribute('href')).toBe(
      '/initiatives/ini-1',
    );
    expect(screen.getByText(/No files yet/)).toBeTruthy();
    expect(screen.queryByTestId('ini-workflow-spec')).toBeNull();
  });
});
