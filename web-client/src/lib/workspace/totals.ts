/**
 * The workspace totals line (EXPERIENCE § 5): every figure is a field of `totals` or
 * `created_at`, shown as read. Nothing is added here; money goes through `money.ts` only.
 */
import { ageText } from '../board/format';
import type { InitiativeDetail } from '../initiative/page';
import { formatMoney } from '../money';

export interface Share {
  name: string;
  cost: string;
  partial: string | null;
}

export interface Totals {
  cost: string;
  notCounted: string | null;
  partial: string | null;
  shares: Share[];
  since: string;
  items: string;
  waiting: string;
}

function costText(detail: InitiativeDetail): string {
  if (detail.runs.length === 0) return 'no runs yet';
  if (detail.totals.cost_usd === null) return 'not recorded';
  return `${formatMoney(detail.totals.cost_usd)} total cost`;
}

export function totalsLine(detail: InitiativeDetail, now: Date): Totals {
  const t = detail.totals;
  const started = Date.parse(detail.created_at);
  return {
    cost: costText(detail),
    notCounted: t.cost_unrecorded_runs > 0 ? `${t.cost_unrecorded_runs} runs not counted` : null,
    partial: t.cost_partial_runs > 0 ? `${t.cost_partial_runs} runs partial` : null,
    shares: t.by_workflow.map((e) => ({
      name:
        detail.workflows.find((w) => w.position === e.position)?.workflow ??
        `workflow ${e.position}`,
      cost: e.cost_usd === null ? 'not recorded' : formatMoney(e.cost_usd),
      partial: e.partial_runs > 0 ? `${e.partial_runs} runs partial` : null,
    })),
    since: Number.isNaN(started) ? '—' : ageText((now.getTime() - started) / 1000),
    items: `${t.items_done} of ${t.items_total} ${t.items_unit} done`,
    waiting: `${t.needs_you} waiting on you`,
  };
}

/** The cost segment as one phrase: a partial or unrecorded total never reads as complete. */
export function costPhrase(totals: Totals): string {
  return [totals.cost, totals.notCounted, totals.partial].filter((p) => p !== null).join(' · ');
}

export function sharePhrase(share: Share): string {
  return `${share.name} ${share.cost}${share.partial ? ` · ${share.partial}` : ''}`;
}
