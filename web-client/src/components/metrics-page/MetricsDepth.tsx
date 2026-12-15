/**
 * The metrics page one level down (EXPERIENCE § 7): the change by question, findings,
 * breakdowns, every other run metric, how these were measured. It never reads the analysis
 * itself — the island does, for ended runs only — and a failed read takes only its own blocks.
 */
import type { RunDetailOut } from '../../lib/run/detail';
import { DEPTH_HEAD } from '../../lib/run/metrics-depth';
import { metricsContext } from '../../lib/run/metrics-glance';
import { changeLine } from '../../lib/run/metrics-page';
import type { RunAnalysisState } from '../../stores/run-analysis';
import type { RunMetricsState } from '../../stores/run-metrics';
import ReadFailed from '../run-page/ReadFailed';
import Breakdowns from './Breakdowns';
import ChangeByQuestion, { ChangeHead } from './ChangeByQuestion';
import EveryMetric from './EveryMetric';
import FindingsBlock from './FindingsBlock';
import HowMeasured from './HowMeasured';

interface Props {
  detail: RunDetailOut;
  glance: RunMetricsState;
  analysis: RunAnalysisState;
  failedAt: { metrics: Date | null; analysis: Date | null };
  onRetryMetrics: () => void;
  onRetryAnalysis: () => void;
}

export default function MetricsDepth({
  detail,
  glance,
  analysis,
  failedAt,
  onRetryMetrics,
  onRetryAnalysis,
}: Props) {
  const runId = detail.run.id;
  const metrics = glance.metrics;
  const items = metrics?.items ?? [];
  const shown = metrics === null ? null : (glance.selected ?? metrics.latest);
  const ctx = metricsContext(detail, glance, false);
  const current = analysis.runId === runId && analysis.version === (metrics?.version ?? null);
  const analyses = current ? analysis.items : [];
  const stepEntries = current ? (analysis.stepEntries ?? []) : [];
  const line = changeLine(detail.run.status);

  let change;
  if (line !== null) {
    change = (
      <section className="mp-depth-block" data-testid="mp-change">
        <ChangeHead />
        <p className="mp-notice">{line}</p>
      </section>
    );
  } else if (current && analysis.status === 'failed') {
    // the first screen's "evidence ›" links point at #findings; it holds the failed read
    change = (
      <div id="findings">
        {failedAt.analysis === null ? null : (
          <ReadFailed
            what="Code signals"
            status={analysis.failed?.status ?? null}
            at={failedAt.analysis}
            onReadAgain={onRetryAnalysis}
          />
        )}
      </div>
    );
  } else if (current && analysis.status === 'loading') {
    change = (
      <p id="findings" className="mp-box-note">
        …
      </p>
    );
  } else {
    change = (
      <>
        <ChangeByQuestion
          runId={runId}
          items={items}
          analyses={analyses}
          stepEntries={stepEntries}
          ctx={ctx}
          shown={shown}
        />
        <FindingsBlock runId={runId} analyses={analyses} />
      </>
    );
  }
  const measured =
    line === null && !(current && analysis.status !== 'ready' && analysis.status !== 'idle') ? (
      <HowMeasured analyses={analyses} versions={glance.versions} shown={shown} />
    ) : null;

  const usage =
    glance.status === 'failed' ? (
      failedAt.metrics === null ? null : (
        <ReadFailed
          what="Metrics"
          status={glance.failed?.status ?? null}
          at={failedAt.metrics}
          onReadAgain={onRetryMetrics}
        />
      )
    ) : (
      <>
        <Breakdowns detail={detail} glance={glance} ctx={ctx} />
        <EveryMetric items={items} ctx={ctx} shown={shown} stepIds={stepEntries.map((e) => e.id)} />
      </>
    );

  return (
    <div className="mp-depth" data-testid="mp-depth">
      <h2 className="mp-depth-head">{DEPTH_HEAD}</h2>
      {change}
      {usage}
      {measured}
    </div>
  );
}
