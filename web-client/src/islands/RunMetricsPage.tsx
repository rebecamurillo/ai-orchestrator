/**
 * The run metrics page (orchestrator-ui-rebuild epic 5; EXPERIENCE § 7): header with ⋯, the four
 * figures, "To review in the change" and the four headline boxes, then the lower level at
 * `#all-metrics`. Reads detail without `opened=true` — only the run
 * page records a visit (ARCHITECTURE.md § 5) — and re-reads on the one `$poll` loop (UI-7).
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';

import { api } from '../api/client';
import FailedFetch from '../components/FailedFetch';
import HeadlineBoxes from '../components/metrics-page/HeadlineBoxes';
import MetricsPageHeader from '../components/metrics-page/MetricsPageHeader';
import MetricsDepth from '../components/metrics-page/MetricsDepth';
import ReviewBlock from '../components/metrics-page/ReviewBlock';
import OriginDrawer from '../components/metrics/OriginDrawer';
import { detailRequestPath, type RunDetailOut } from '../lib/run/detail';
import { isEnded, metricsContext, recalcRequested } from '../lib/run/metrics-glance';
import { allMetricsLink, runMetricIds } from '../lib/run/metrics-depth';
import { calcHeadLine, missingVersionLine } from '../lib/run/metrics-page';
import { parseMetricsQuery, settledVersion } from '../lib/run/metrics-tab';
import { $catalogue, loadCatalogue } from '../stores/catalogue';
import { initMetricsTab, setView } from '../stores/metrics-tab';
import { $poll, configurePolling, forceTick, stopPolling } from '../stores/poll';
import { $runAnalysis, loadRunAnalysis } from '../stores/run-analysis';
import {
  $runMetrics,
  calcActive,
  loadRunMetrics,
  pollCalculation,
  resetRunMetrics,
  selectVersion,
  startCalculation,
} from '../stores/run-metrics';
import '../styles/run-page.css';
import '../styles/metrics-page.css';

interface Props {
  runId: string;
}

const ALL_METRICS = 'all-metrics';

export default function RunMetricsPage({ runId }: Props) {
  const [detail, setDetail] = useState<RunDetailOut | null>(null);
  const [failed, setFailed] = useState<{ status: number | null } | null>(null);
  const [readAt, setReadAt] = useState<Date | null>(null);
  // the server renders this island too, where there is no address to read
  const [opened] = useState(
    () => typeof window !== 'undefined' && recalcRequested(window.location.search),
  );
  const [askedV] = useState(() =>
    typeof window === 'undefined' ? null : parseMetricsQuery(window.location.search).v,
  );
  const pollTick = useStore($poll);
  const glance = useStore($runMetrics);
  const analysis = useStore($runAnalysis);
  const { entries } = useStore($catalogue);
  const [failedAt, setFailedAt] = useState<{ metrics: Date | null; analysis: Date | null }>({
    metrics: null,
    analysis: null,
  });
  const mountedTickRef = useRef(pollTick);
  const seqRef = useRef(0);
  const lastStatusRef = useRef<string | null>(null);

  async function fetchDetail(onTick: boolean): Promise<void> {
    const seq = ++seqRef.current;
    try {
      const { data, response } = await api.GET('/runs/{run_id}/detail', {
        params: { path: { run_id: runId } },
      });
      if (seq !== seqRef.current) return;
      if (!data) {
        setFailed({ status: response.status });
        return;
      }
      setDetail(data);
      setFailed(null);
      const status = data.run.status;
      const wasLive = lastStatusRef.current !== null && !isEnded(lastStatusRef.current);
      lastStatusRef.current = status;
      configurePolling(
        status === 'running' || status === 'queued' || calcActive($runMetrics.get()),
      );
      // the tick a run ends on reads once more: its last attempt's values land then
      if (onTick && (!isEnded(status) || wasLive)) void loadRunMetrics(runId);
    } catch {
      if (seq !== seqRef.current) return;
      setFailed({ status: null });
    }
  }

  useEffect(() => {
    lastStatusRef.current = null;
    resetRunMetrics();
    const query = parseMetricsQuery(window.location.search);
    initMetricsTab(runId, { view: query.view, set: query.set });
    void loadCatalogue();
    void fetchDetail(false);
    void (query.v !== null ? selectVersion(runId, query.v) : loadRunMetrics(runId));
    return () => {
      seqRef.current += 1;
      stopPolling();
    };
  }, [runId]);

  useEffect(() => {
    if (pollTick === mountedTickRef.current) return;
    if (calcActive($runMetrics.get())) void pollCalculation(runId);
    void fetchDetail(true);
  }, [pollTick]);

  // a `?v=` naming the latest version, or one the run does not have, follows the latest
  useEffect(() => {
    if (settledVersion(glance.selected, glance.versions) === glance.selected) return;
    void selectVersion(runId, Math.max(...glance.versions.map((v) => v.n)));
  }, [glance.selected, glance.versions]);

  // with no version to settle on, a `?v=` would 404 on every tick: read the run's own values
  useEffect(() => {
    if (glance.selected === null || glance.versions.length > 0) return;
    if (glance.failed?.path !== `/api/runs/${runId}/metrics`) return;
    void selectVersion(runId, 0);
  }, [glance.selected, glance.versions, glance.failed]);

  useEffect(() => {
    if (glance.metrics !== null) setReadAt(new Date());
  }, [glance.metrics]);

  const status = detail?.run.status ?? null;
  const metrics = glance.runId === runId ? glance.metrics : null;
  const version = metrics !== null && !metrics.values_so_far ? metrics.version : null;
  useEffect(() => {
    if (status !== null && isEnded(status) && version !== null) {
      void loadRunAnalysis(runId, version);
    }
  }, [status, version]);

  useEffect(() => {
    const at = glance.status === 'failed' ? new Date() : null;
    setFailedAt((held) => ({ ...held, metrics: at }));
  }, [glance.status, glance.failed]);

  useEffect(() => {
    const at = analysis.status === 'failed' ? new Date() : null;
    setFailedAt((held) => ({ ...held, analysis: at }));
  }, [analysis.status, analysis.failed]);

  async function recalculate(): Promise<void> {
    await startCalculation(runId);
    forceTick();
  }

  function exportCharts(): void {
    setView('chart');
    const all = document.getElementById(ALL_METRICS);
    all?.scrollIntoView?.();
    all?.focus();
  }

  if (detail === null) {
    return failed !== null ? (
      <FailedFetch
        method="GET"
        path={detailRequestPath(runId)}
        status={failed.status}
        onRetry={() => void fetchDetail(false)}
      />
    ) : null;
  }

  const items = metrics?.items ?? [];
  const shown = metrics === null ? null : (glance.selected ?? metrics.latest);
  const ctx = metricsContext(detail, glance, false);
  const current = analysis.runId === runId && analysis.version === version;
  const analyses = current ? analysis.items : [];
  const stepEntries = current ? (analysis.stepEntries ?? []) : [];

  return (
    <div className="mp-page" data-testid="metrics-page">
      <MetricsPageHeader
        detail={detail}
        items={metrics === null ? null : items}
        line={calcHeadLine({
          status: detail.run.status,
          versions: glance.versions,
          shown,
          readAt,
          now: new Date(),
        })}
        menu={{
          status: detail.run.status,
          versions: glance.versions,
          shown,
          calc: glance.calc,
          calcError: glance.calcError,
          opened,
          onRecalculate: () => void recalculate(),
          onSelectVersion: (n) => void selectVersion(runId, n),
          onExport: exportCharts,
        }}
        notice={missingVersionLine(askedV, glance.versions, glance.status === 'ready')}
      />
      {failed !== null ? (
        <FailedFetch
          method="GET"
          path={detailRequestPath(runId)}
          status={failed.status}
          onRetry={() => void fetchDetail(false)}
        />
      ) : null}
      <ReviewBlock
        runId={runId}
        status={detail.run.status}
        items={items}
        analyses={analyses}
        ctx={ctx}
      />
      <HeadlineBoxes status={detail.run.status} items={items} ctx={ctx} />
      <p className="mp-all-link">
        <a href={`#${ALL_METRICS}`}>{allMetricsLink(runMetricIds(entries, stepEntries).length)}</a>
      </p>
      <section id={ALL_METRICS} className="mp-all" aria-label="All metrics" tabIndex={-1}>
        <MetricsDepth
          detail={detail}
          glance={glance}
          analysis={analysis}
          failedAt={failedAt}
          onRetryMetrics={() => void loadRunMetrics(runId)}
          onRetryAnalysis={() => {
            if (version !== null) void loadRunAnalysis(runId, version);
          }}
        />
      </section>
      <OriginDrawer />
    </div>
  );
}
