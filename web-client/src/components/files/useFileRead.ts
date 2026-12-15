/**
 * One file read through `GET /runs/{id}/files?path=` (ARCHITECTURE.md § 3 T-3), on mount and
 * on a change of run, path or diff only: a file is not live. A null run or path reads nothing;
 * a slower, older answer never lands over a newer one.
 */
import { useEffect, useRef, useState } from 'react';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { isFile } from '../../lib/run/artifacts';

export type FileRead =
  | { kind: 'loading' }
  | { kind: 'ok'; text: string; diff: boolean }
  | { kind: 'failed'; status: number | null; at: Date };

export function useFileRead(
  runId: string | null,
  path: string | null,
  diff: boolean,
): { read: FileRead; reload: () => void; setText: (text: string) => void } {
  const [read, setRead] = useState<FileRead>({ kind: 'loading' });
  const reads = useRef(0);

  async function readFile(): Promise<void> {
    const mine = ++reads.current;
    if (runId === null || path === null) return;
    try {
      const { data, response } = await api.GET('/runs/{run_id}/files', {
        params: { path: { run_id: runId }, query: diff ? { path, diff: true } : { path } },
      });
      if (mine !== reads.current) return;
      if (data && 'diff' in data) setRead({ kind: 'ok', text: data.diff, diff: true });
      else if (data && isFile(data)) setRead({ kind: 'ok', text: data.content, diff: false });
      else setRead({ kind: 'failed', status: response.status, at: new Date() });
    } catch {
      if (mine === reads.current) setRead({ kind: 'failed', status: null, at: new Date() });
    }
  }

  useEffect(() => {
    setRead({ kind: 'loading' });
    void readFile();
  }, [runId, path, diff]);

  return {
    read,
    reload: () => void readFile(),
    setText: (text) => setRead({ kind: 'ok', text, diff: false }),
  };
}

type ProblemDetail = components['schemas']['ProblemDetail'];

/** Saves through today's `PUT /runs/{id}/files` (BR-5); answers the refusal, or null. */
export async function saveFile(
  runId: string,
  path: string,
  content: string,
): Promise<ProblemDetail | null> {
  const { data, error } = await api.PUT('/runs/{run_id}/files', {
    params: { path: { run_id: runId } },
    body: { path, content },
  });
  if (error || !data)
    return (
      (error as ProblemDetail | undefined) ?? {
        status: 0,
        title: 'save failed',
        type: 'about:blank',
      }
    );
  return null;
}
