/**
 * The files tree's reads (ARCHITECTURE.md § 5 Files F1): initiative scope reads the initiative
 * and each Build run's `files-by-epic`; run scope reads the run's tree and its `files-by-epic`.
 * Re-reads on each `$poll` tick and on `reload()`. Any failed read fails the whole tree.
 */
import { useStore } from '@nanostores/react';
import { useEffect, useRef, useState } from 'react';

import { api } from '../../api/client';
import { initiativeTree, runTree, type FilesGroup, type FilesScope } from '../../lib/files/tree';
import { $poll } from '../../stores/poll';

export interface FilesFailure {
  status: number | null;
  at: Date;
}

interface Answer<T> {
  data?: T;
  error?: unknown;
  response?: { status: number };
}

class ReadFailure extends Error {
  constructor(readonly status: number | null) {
    super('read failed');
  }
}

function must<T>(answer: Answer<T>): T {
  if (answer.error || !answer.data) throw new ReadFailure(answer.response?.status ?? null);
  return answer.data;
}

async function readInitiative(initiativeId: string): Promise<FilesGroup[]> {
  const detail = must(
    await api.GET('/initiatives/{initiative_id}', {
      params: { path: { initiative_id: initiativeId } },
    }),
  );
  const runIds = detail.workflows
    .filter((wf) => wf.type === 'auto' && wf.run_id !== null)
    .map((wf) => wf.run_id!);
  const answers = await Promise.all(
    runIds.map((runId) =>
      api.GET('/runs/{run_id}/files-by-epic', { params: { path: { run_id: runId } } }),
    ),
  );
  const byEpic = Object.fromEntries(runIds.map((runId, i) => [runId, must(answers[i]!)]));
  return initiativeTree(detail, byEpic);
}

async function readRun(runId: string): Promise<FilesGroup[]> {
  const params = { params: { path: { run_id: runId } } };
  const [treeAnswer, byEpicAnswer] = await Promise.all([
    api.GET('/runs/{run_id}/files', params),
    api.GET('/runs/{run_id}/files-by-epic', params),
  ]);
  const tree = must(treeAnswer);
  if (!('entries' in tree)) throw new ReadFailure(treeAnswer.response?.status ?? null);
  return runTree(tree, must(byEpicAnswer));
}

export function useFilesSource(scope: FilesScope): {
  groups: FilesGroup[] | null;
  failed: FilesFailure | null;
  reload: () => void;
} {
  const [groups, setGroups] = useState<FilesGroup[] | null>(null);
  const [failed, setFailed] = useState<FilesFailure | null>(null);
  const [reads, setReads] = useState(0);
  const tick = useStore($poll);
  // a slow, stale answer must not land after a newer one (mount, tick and reload all read)
  const seq = useRef(0);
  const id = scope.kind === 'run' ? scope.runId : scope.initiativeId;

  useEffect(() => {
    const mine = ++seq.current;
    const read = scope.kind === 'run' ? readRun(scope.runId) : readInitiative(scope.initiativeId);
    read.then(
      (next) => {
        if (mine !== seq.current) return;
        setFailed(null);
        setGroups(next);
      },
      (error: unknown) => {
        if (mine !== seq.current) return;
        setGroups(null);
        setFailed({ status: error instanceof ReadFailure ? error.status : null, at: new Date() });
      },
    );
  }, [scope.kind, id, tick, reads]);

  return { groups, failed, reload: () => setReads((n) => n + 1) };
}
