/**
 * The run panel's Metrics tab: today's METRICS tab (UI-9) arrived at with its beta.7 query —
 * `view`, `metrics`, `v` and `recalculate=1` (UI-4) — and the Recalculate control the old page
 * held in its header, with the old cost block's glance and figures-differ card (Operator answer,
 * 2026-12-14). Its interim home under BR-6 until epic 5's metrics page moves it to that
 * page's More menu (Operator ruling, 2026-12-14, story 2-7).
 *
 * The query is read once per run: a second mount (the operator leaving the tab and coming
 * back) keeps the view, set and version chosen since, and does not reopen the confirmation.
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';

import CostGlance, { FiguresGap } from '../run/CostGlance';
import MetricsTab from '../run/MetricsTab';
import RecalculateControl from '../run/RecalculateControl';
import type { RunDetailOut } from '../../lib/run/detail';
import { recalcRequested } from '../../lib/run/metrics-glance';
import { parseMetricsQuery, settledVersion } from '../../lib/run/metrics-tab';
import { $metricsTab, initMetricsTab } from '../../stores/metrics-tab';
import { forceTick } from '../../stores/poll';
import {
  $runMetrics,
  loadRunMetrics,
  selectVersion,
  startCalculation,
} from '../../stores/run-metrics';

interface Props {
  runId: string;
  detail: RunDetailOut;
}

/** Applies the arrival query the first time this run's tab mounts; true when it did. */
function arrive(runId: string): boolean {
  if ($metricsTab.get().runId === runId) return false;
  const query = parseMetricsQuery(window.location.search);
  initMetricsTab(runId, { view: query.view, set: query.set });
  if (query.v !== null) void selectVersion(runId, query.v);
  return recalcRequested(window.location.search);
}

export default function PanelMetrics({ runId, detail }: Props) {
  const [opened] = useState(() => arrive(runId));
  const openRef = useRef(opened);
  const glance = useStore($runMetrics);
  // a `?v=` naming the latest version, or one the run does not have, follows the latest
  useEffect(() => {
    if (settledVersion(glance.selected, glance.versions) === glance.selected) return;
    void selectVersion(runId, Math.max(...glance.versions.map((v) => v.n)));
  }, [glance.selected, glance.versions]);

  async function recalculate(): Promise<void> {
    await startCalculation(runId);
    forceTick();
  }

  return (
    <>
      <div className="rp-metrics-actions">
        <RecalculateControl
          status={detail.run.status}
          versions={glance.versions}
          calc={glance.calc}
          calcError={glance.calcError}
          onConfirm={() => {
            // the address opens the confirm once; a later remount stays closed
            openRef.current = false;
            void recalculate();
          }}
          opened={openRef.current}
        />
      </div>
      {detail.run.status !== 'queued' ? (
        <>
          <CostGlance detail={detail} glance={glance} subscription={false} />
          <FiguresGap glance={glance} />
        </>
      ) : null}
      <MetricsTab
        detail={detail}
        glance={glance}
        onSelectVersion={(n) => void selectVersion(runId, n)}
        onRetryMetrics={() => void loadRunMetrics(runId)}
      />
    </>
  );
}
