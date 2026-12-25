/**
 * The one poller (G-5, SPEC CAP-5): each registered instance read through Garden's read route
 * on its own timer, in memory only (BR-7). The poll interval is an argument; the pages read it
 * and pass it (§ 14 A-12).
 *
 * Hazard: a read that returns after its id left the registry, or after the run stopped, is
 * dropped by comparing entry identity, so a removed and re-added id never takes the old read.
 */
import { atom } from 'nanostores';

import * as gardenApi from '../lib/garden-api';
import type { GardenCall, RegistryItem } from '../lib/garden-api';
import {
  emptyTrack,
  instanceView,
  record,
  type StateView,
  type Track,
} from '../lib/instance-state';
import type { Failure, ReadResult } from '../lib/read-result';

export type InstanceView = StateView & {
  registry: { id: string; name: string; api_url: string; web_url: string };
  served_name: string | null;
};

type Api = {
  readInstanceRoute: (id: string) => Promise<GardenCall<ReadResult>>;
  listInstances: () => Promise<GardenCall<RegistryItem[]>>;
};

type Deps = { api?: Api; navigate?: (path: string) => void; now?: () => string };

type Entry = {
  registry: InstanceView['registry'];
  track: Track;
  timer: ReturnType<typeof setInterval>;
  inFlight: boolean;
};

type Run = {
  api: Api;
  navigate: (path: string) => void;
  now: () => string;
  intervalMs: number;
  entries: Map<string, Entry>;
  order: string[];
  registryTimer: ReturnType<typeof setInterval>;
  stopped: boolean;
  sentToLogin: boolean;
  registryCalls: number;
  registryAnswered: number;
};

export const $instances = atom<InstanceView[]>([]);

/** False until the current run's first registry answer: an empty list before it means nothing. */
export const $registryRead = atom<boolean>(false);

let current: Run | null = null;

function toView(entry: Entry): InstanceView {
  const view = instanceView(entry.track);
  return {
    registry: entry.registry,
    ...view,
    served_name: view.state === 'connected' ? (view.overview?.instance.name ?? null) : null,
  };
}

function publish(run: Run): void {
  if (run !== current) return;
  $instances.set(run.order.map((id) => toView(run.entries.get(id) as Entry)));
}

function sessionEnded(run: Run): void {
  if (run.sentToLogin) return;
  run.sentToLogin = true;
  run.navigate('/login');
}

function missFrom(id: string, failure: Failure, at: string): ReadResult {
  return {
    instance_id: id,
    outcome: 'not_answering',
    version: null,
    overview: null,
    checked_at: at,
    failure,
  };
}

async function readOne(run: Run, id: string): Promise<void> {
  const entry = run.entries.get(id);
  if (!entry || entry.inFlight) return;
  entry.inFlight = true;
  const call = await run.api.readInstanceRoute(id);
  entry.inFlight = false;
  if (run.stopped || run.entries.get(id) !== entry) return;
  if (call.kind === 'session_ended') {
    sessionEnded(run);
    return;
  }
  const result = call.kind === 'ok' ? call.body : missFrom(id, call.failure, run.now());
  entry.track = record(entry.track, result);
  publish(run);
}

function applyRegistry(run: Run, items: RegistryItem[]): void {
  const keep = new Set(items.map((item) => item.id));
  for (const [id, entry] of run.entries) {
    if (keep.has(id)) continue;
    clearInterval(entry.timer);
    run.entries.delete(id);
  }
  const added: string[] = [];
  for (const { id, name, api_url, web_url } of items) {
    const registry = { id, name, api_url, web_url };
    const entry = run.entries.get(id);
    if (entry) {
      entry.registry = registry;
      continue;
    }
    run.entries.set(id, {
      registry,
      track: emptyTrack(),
      timer: setInterval(() => void readOne(run, id), run.intervalMs),
      inFlight: false,
    });
    added.push(id);
  }
  run.order = items.map((item) => item.id);
  publish(run);
  if (run === current) $registryRead.set(true);
  for (const id of added) void readOne(run, id);
}

async function refresh(run: Run): Promise<void> {
  const seq = ++run.registryCalls;
  const call = await run.api.listInstances();
  // a periodic read and a refreshRegistry() overlap; an answer older than one already in
  // would put back a removed instance or drop a newly added one
  if (run.stopped || seq <= run.registryAnswered) return;
  run.registryAnswered = seq;
  if (call.kind === 'session_ended') sessionEnded(run);
  else if (call.kind === 'ok') applyRegistry(run, call.body);
}

/** Re-read the registry now; called after a save or a remove made in this browser. */
export function refreshRegistry(): Promise<void> {
  return current ? refresh(current) : Promise.resolve();
}

function stopRun(run: Run): void {
  run.stopped = true;
  clearInterval(run.registryTimer);
  for (const entry of run.entries.values()) clearInterval(entry.timer);
  if (current === run) current = null;
}

export function startInstances(pollSeconds: number, deps: Deps = {}): () => void {
  if (current) stopRun(current);
  const intervalMs = pollSeconds * 1000;
  const run: Run = {
    api: deps.api ?? gardenApi,
    navigate: deps.navigate ?? ((path) => window.location.assign(path)),
    now: deps.now ?? (() => new Date().toISOString()),
    intervalMs,
    entries: new Map(),
    order: [],
    registryTimer: setInterval(() => void refresh(run), intervalMs),
    stopped: false,
    sentToLogin: false,
    registryCalls: 0,
    registryAnswered: 0,
  };
  current = run;
  $registryRead.set(false);
  void refresh(run);
  return () => stopRun(run);
}

export function consecutiveMisses(id: string): number | undefined {
  return current?.entries.get(id)?.track.consecutive_misses;
}

/** Tests only: stop any run and empty the store. */
export function resetInstances(): void {
  if (current) stopRun(current);
  $instances.set([]);
  $registryRead.set(false);
}
