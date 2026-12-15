/**
 * Breakdowns: the TABLE / CHART and metric-set toggles (the same `$metricsTab` store the
 * address and ⋯ › Export drive), then the most expensive steps, by role and by model, or
 * today's charts drawn from the same rows (UI-2).
 */
import { useStore } from '@nanostores/react';
import type { ReactNode } from 'react';

import RunCharts from '../charts/RunCharts';
import MetricsFlatTable from '../run/MetricsFlatTable';
import MetricsScopeTable from '../run/MetricsScopeTable';
import type { RunDetailOut } from '../../lib/run/detail';
import { BREAKDOWNS_HEAD, BREAKDOWN_BOXES } from '../../lib/run/metrics-depth';
import type { TargetContext } from '../../lib/run/metrics-glance';
import {
  LIVE_LINE,
  NO_ATTEMPTS,
  SET_LABELS,
  VIEW_LABELS,
  type MetricsSet,
  type MetricsView,
} from '../../lib/run/metrics-tab';
import { $catalogue } from '../../stores/catalogue';
import { $metricsTab, setSet, setView } from '../../stores/metrics-tab';
import type { RunMetricsState } from '../../stores/run-metrics';
import '../../styles/run-detail.css';

interface Props {
  detail: RunDetailOut;
  glance: RunMetricsState;
  ctx: TargetContext;
}

function Toggle<T extends string>({
  label,
  options,
  current,
  onPick,
}: {
  label: string;
  options: Record<T, string>;
  current: T;
  onPick: (next: T) => void;
}) {
  return (
    <div className="wf-metrics-toggle" role="group" aria-label={label}>
      {(Object.keys(options) as T[]).map((key) => (
        <button
          key={key}
          type="button"
          className="wf-metrics-toggle-btn"
          aria-pressed={current === key}
          onClick={() => onPick(key)}
        >
          {options[key]}
        </button>
      ))}
    </div>
  );
}

function Box({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mp-box" aria-label={title}>
      <header className="mp-box-head">
        <h3>{title}</h3>
      </header>
      <div className="mp-scroll">{children}</div>
    </section>
  );
}

export default function Breakdowns({ detail, glance, ctx }: Props) {
  const { set, view } = useStore($metricsTab);
  const { entries } = useStore($catalogue);
  const metrics = glance.metrics;
  const items = metrics?.items ?? [];
  const stepOrder = [...detail.steps].sort((a, b) => a.seq - b.seq).map((s) => s.path);
  const shown = metrics === null ? null : (glance.selected ?? metrics.latest);

  let body = null;
  if (detail.run.status === 'queued') {
    body = <p className="mp-box-note">{NO_ATTEMPTS}</p>;
  } else if (metrics !== null && view === 'chart') {
    body = (
      <div className="mp-scroll">
        <RunCharts
          entries={entries}
          items={items}
          stepOrder={stepOrder}
          set={set}
          ctx={ctx}
          exportMeta={{
            project: detail.header.meta.project,
            runLabel: ctx.runLabel,
            runId: detail.run.id,
            version: shown,
            subscription: ctx.subscription,
            notes: metrics.values_so_far ? [LIVE_LINE] : [],
          }}
        />
      </div>
    );
  } else if (metrics !== null) {
    body = (
      <div className="mp-depth-grid">
        <Box title={BREAKDOWN_BOXES.steps}>
          <MetricsScopeTable items={items} stepOrder={stepOrder} ctx={ctx} />
        </Box>
        <Box title={BREAKDOWN_BOXES.role}>
          <MetricsFlatTable scopeType="role" items={items} ctx={ctx} />
        </Box>
        <Box title={BREAKDOWN_BOXES.model}>
          <MetricsFlatTable scopeType="model" items={items} ctx={ctx} />
        </Box>
      </div>
    );
  }

  return (
    <section
      className="mp-depth-block"
      aria-labelledby="mp-breakdowns-head"
      data-testid="mp-breakdowns"
    >
      <div className="mp-section-head">
        <h2 id="mp-breakdowns-head">{BREAKDOWNS_HEAD}</h2>
        <Toggle<MetricsView> label="view" options={VIEW_LABELS} current={view} onPick={setView} />
        <Toggle<MetricsSet> label="metric set" options={SET_LABELS} current={set} onPick={setSet} />
      </div>
      {metrics?.values_so_far ? <p className="mp-box-note">{LIVE_LINE}</p> : null}
      {body}
    </section>
  );
}
