/**
 * The result of one read of an instance (G-5, § 14 A-7): the only shape the browser and the
 * map import. It imports nothing from `src/instances`.
 */
import type { components } from '../api/schema';

export type OverviewOut = components['schemas']['OverviewOut'];

export type Health = components['schemas']['Health'];

export type Outcome = 'connected' | 'not_answering' | 'token_refused' | 'too_old';

export type Failure = {
  call: 'healthz' | 'overview' | 'garden';
  kind: 'no_answer' | 'timeout' | 'redirect' | 'status' | 'unreadable';
  status: number | null;
};

export type ReadResult = {
  instance_id: string;
  outcome: Outcome;
  version: string | null;
  overview: OverviewOut | null;
  checked_at: string;
  failure: Failure | null;
};
