/**
 * Payload builders for the world model tests (story 3.1), typed from the generated schema.
 */
import type { InstanceState } from '../../src/lib/instance-state';
import type { OverviewOut } from '../../src/lib/read-result';
import type { InstanceView } from '../../src/stores/instances';

type Project = OverviewOut['projects'][number];
type Initiative = OverviewOut['initiatives'][number];
type Epic = Initiative['epics'][number];
type Run = OverviewOut['runs'][number];
type Step = Run['steps'][number];
type Park = NonNullable<Run['park']>;

export function overview(parts: Partial<OverviewOut> = {}): OverviewOut {
  return {
    overview_contract: 1,
    instance: { name: 'served' },
    initiatives: [],
    projects: [],
    runs: [],
    read_at: '2026-12-22T10:00:00Z',
    ...parts,
  } as OverviewOut;
}

export function project(id: string, name: string): Project {
  return { id, name };
}

export function initiative(
  id: string,
  project_id: string,
  extra: Partial<Initiative> = {},
): Initiative {
  return {
    id,
    project_id,
    name: `initiative ${id}`,
    slug: id,
    created_at: '2026-12-01T00:00:00Z',
    epics: [],
    ...extra,
  };
}

export function epic(
  frame: string,
  done: number,
  total: number,
  title: string | null = null,
): Epic {
  return { frame, stories_done: done, stories_total: total, title };
}

export function step(path: string, extra: Partial<Step> = {}): Step {
  return {
    path,
    kind: 'agent',
    label: `step ${path}`,
    model: 'model-a',
    started_at: '2026-12-22T09:00:00Z',
    story_id: null,
    story_title: null,
    ...extra,
  };
}

export function park(extra: Partial<Park> = {}): Park {
  return {
    step_path: 'review',
    step_label: 'Review',
    since: '2026-12-22T09:30:00Z',
    reason: 'checkpoint',
    ...extra,
  };
}

export function run(id: string, project_id: string, extra: Partial<Run> = {}): Run {
  return {
    id,
    project_id,
    initiative_id: null,
    label: `run ${id}`,
    cost_usd: null,
    park: null,
    status: 'running',
    steps: [],
    ...extra,
  };
}

export function view(
  id: string,
  state: InstanceState = 'connected',
  read: OverviewOut | null = state === 'connected' ? overview() : null,
): InstanceView {
  return {
    registry: {
      id,
      name: `name ${id}`,
      api_url: `http://${id}.test:8000`,
      web_url: `http://${id}.test:4321`,
    },
    served_name: read ? read.instance.name : null,
    state,
    version: '1.0.0-beta.14',
    overview: read,
    failure: state === 'down' ? { call: 'healthz', kind: 'no_answer', status: null } : null,
    last_read_at: '2026-12-22T10:00:00Z',
    last_answer_at: state === 'down' ? null : '2026-12-22T10:00:00Z',
  };
}
