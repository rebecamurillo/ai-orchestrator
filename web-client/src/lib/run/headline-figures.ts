/**
 * The only place a run's two headline figures are taken from (orchestrator-ui-rebuild 2-1,
 * BR-7, BR-8): cost is the run-scope `cost.gateway` value and duration the run-scope
 * `time.wall` value of `GET /runs/{id}/metrics`. `CostOut.spent_usd` and
 * `wall_clock_seconds` are never read for them: the initiative read serves the same gateway
 * value as `runs[].cost_usd`, and two sources would let the two screens disagree.
 */
import type { components } from '../../api/schema';
import { formatValue } from '../metrics/format';
import { compareMoney, formatMoney, parseCents } from '../money';
import type { RunDetailOut } from './detail';
import { metricsAddress } from './left-address';
import { runValue } from './metrics-glance';

type MetricValueOut = components['schemas']['MetricValueOut'];

export const NOT_RECORDED = 'not recorded';
export const GATEWAY_ORIGIN = 'measured at the gateway';
const PENDING = '—';

export interface HeadlineFigures {
  cost: { text: string; partial: string | null; recorded: boolean; cents: bigint | null };
  budgetText: string | null;
  overBudget: boolean;
  origin: typeof GATEWAY_ORIGIN;
  duration: string;
}

function costOf(
  items: readonly MetricValueOut[] | null,
  gateway: MetricValueOut | null,
): HeadlineFigures['cost'] {
  if (items === null) return { text: PENDING, partial: null, recorded: false, cents: null };
  const cents = gateway?.value_num == null ? null : parseCents(gateway.value_num);
  if (gateway === null || cents === null) {
    return { text: NOT_RECORDED, partial: null, recorded: false, cents: null };
  }
  const partial =
    gateway.missing === 'partial' ? `${gateway.partial_n} of ${gateway.partial_m} attempts` : null;
  return { text: formatMoney(gateway.value_num!), partial, recorded: true, cents };
}

function durationOf(items: readonly MetricValueOut[] | null): string {
  const wall = items === null ? null : runValue(items, 'time.wall');
  if (wall?.value_num == null) return PENDING;
  return formatValue(wall.value_num, 'seconds');
}

export function headlineFigures(
  items: readonly MetricValueOut[] | null,
  budgetUsd: string | null,
): HeadlineFigures {
  const gateway = items === null ? null : runValue(items, 'cost.gateway');
  const cost = costOf(items, gateway);
  const overBudget =
    cost.recorded && budgetUsd !== null && compareMoney(gateway!.value_num!, budgetUsd) === 1;
  return {
    cost,
    budgetText: budgetUsd === null ? null : `of ${formatMoney(budgetUsd)} budget`,
    overBudget,
    origin: GATEWAY_ORIGIN,
    duration: durationOf(items),
  };
}

/** True only when both run-scope cost figures are reported and differ at cent precision. */
export function harnessDiffers(items: readonly MetricValueOut[]): boolean {
  const gateway = runValue(items, 'cost.gateway')?.value_num;
  const harness = runValue(items, 'cost.harness')?.value_num;
  if (gateway == null || harness == null) return false;
  const order = compareMoney(gateway, harness);
  return order !== null && order !== 0;
}

/** Where each figure and "All metrics ›" lead. */
export function metricsHref(runId: string): string {
  return metricsAddress(runId);
}

/** Stories done while the summary carries progress, else steps done of all steps. */
export function progressFigure(detail: RunDetailOut): { text: string; noun: string } {
  const progress = detail.summary?.progress;
  if (progress) {
    return {
      text: `${progress.stories_done} of ${progress.stories_total}`,
      noun: 'stories done',
    };
  }
  const done = detail.steps.filter((s) => s.status === 'done').length;
  return { text: `${done} of ${detail.steps.length}`, noun: 'steps done' };
}

/** Steps of this run whose status is a stop waiting on the operator. */
export function waitingCount(detail: RunDetailOut): number {
  return detail.steps.filter((s) => s.status === 'blocked' || s.status === 'checkpoint').length;
}
