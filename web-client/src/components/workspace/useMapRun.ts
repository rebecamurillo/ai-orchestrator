/**
 * The selected auto workflow's stories and epic titles for the map: `GET /runs/{id}/detail`
 * (no `opened`, ARCHITECTURE.md § 5) on mount, run change and each `$poll` tick, and
 * `GET /runs/{id}/files-by-epic` once per run. A failed read keeps the last answer for the same
 * run; a failed titles read leaves the titles null.
 */
import { useEffect, useState } from 'react';
import { useStore } from '@nanostores/react';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import type { DetailWorkflow } from '../../lib/initiative/page';
import { $poll } from '../../stores/poll';

type Schemas = components['schemas'];

export interface MapRun {
  stories: Schemas['StoryCellOut'][];
  status: Schemas['DetailRunOut']['status'];
  epics: Schemas['EpicFilesOut'][] | null;
}

type Read = { runId: string; stories: MapRun['stories']; status: MapRun['status'] };
type Titles = { runId: string; epics: MapRun['epics'] };

export default function useMapRun(workflow: DetailWorkflow | undefined): MapRun | null {
  const tick = useStore($poll);
  const runId = workflow && workflow.type !== 'interactive' ? workflow.run_id : null;
  const [read, setRead] = useState<Read | null>(null);
  const [titles, setTitles] = useState<Titles | null>(null);

  useEffect(() => {
    if (runId === null) return;
    let live = true;
    api
      .GET('/runs/{run_id}/detail', { params: { path: { run_id: runId } } })
      .then(({ data }) => {
        if (live && data) setRead({ runId, stories: data.stories, status: data.run.status });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [runId, tick]);

  useEffect(() => {
    if (runId === null) return;
    let live = true;
    api
      .GET('/runs/{run_id}/files-by-epic', { params: { path: { run_id: runId } } })
      .then(({ data }) => {
        if (live) setTitles({ runId, epics: data?.epics ?? null });
      })
      .catch(() => {
        if (live) setTitles({ runId, epics: null });
      });
    return () => {
      live = false;
    };
  }, [runId]);

  if (runId === null || read?.runId !== runId) return null;
  return {
    stories: read.stories,
    status: read.status,
    epics: titles?.runId === runId ? titles.epics : null,
  };
}
