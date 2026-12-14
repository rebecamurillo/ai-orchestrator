/**
 * The run panel (EXPERIENCE § 4.2): tabs Now · Steps · History · Files · Metrics. The opening
 * tab is computed once, from the first detail, by `openingTab` (UI-5) — a poll never
 * re-selects it. Steps and History mount today's table and gate record, Files and Metrics
 * today's tab contents, until stories 3-5 and epics 4-5 replace them (UI-9).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useStore } from '@nanostores/react';

import ArtifactsPanel from '../run/ArtifactsPanel';
import GateRecord from '../run/GateRecord';
import MetricsTab from '../run/MetricsTab';
import StepsTable from '../run/StepsTable';
import { runToken, type RunDetailOut } from '../../lib/run/detail';
import { rovingIndex } from '../../lib/run/keys';
import { openingTab, PANEL_VIEWS, storesTab, type PanelView } from '../../lib/run/panel-tab';
import { $answerRequest } from '../../stores/answer-focus';
import { loadCatalogue } from '../../stores/catalogue';
import { $filesRequest } from '../../stores/files-focus';
import { $panelTab, setPanelTab, startPrefs } from '../../stores/prefs';
import { $runMetrics, loadRunMetrics, selectVersion } from '../../stores/run-metrics';
import '../../styles/run-page.css';

interface Props {
  runId: string;
  detail: RunDetailOut;
  /** The Now tab's content, built by the island that owns the signals. */
  now: ReactNode;
  paneControls: ReactNode;
}

function firstView(detail: RunDetailOut): PanelView {
  startPrefs();
  const queryTab = new URLSearchParams(window.location.search).get('tab');
  return openingTab({ stored: $panelTab.get(), status: detail.run.status, queryTab });
}

export default function RunPanel({ runId, detail, now, paneControls }: Props) {
  const [view, setView] = useState<PanelView>(() => firstView(detail));
  const glance = useStore($runMetrics);
  const tabsRef = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    void loadCatalogue();
  }, []);

  useEffect(() => $filesRequest.listen(() => setView('files')), []);

  // Now for this visit only: the stored tab is the operator's choice, not the Answer button's
  useEffect(() => $answerRequest.listen(() => setView('now')), []);

  function choose(next: PanelView): void {
    setView(next);
    if (storesTab(next)) setPanelTab(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const current = PANEL_VIEWS.findIndex((entry) => entry.view === view);
    const index = rovingIndex(current, event.key, PANEL_VIEWS.length);
    if (index === current) return;
    event.preventDefault();
    choose(PANEL_VIEWS[index]!.view);
    tabsRef.current[index]?.focus();
  }

  return (
    <div className="rp-panel">
      <div className="rp-pane-head">
        <div className="rp-tabs" role="tablist" aria-label="Run panel" onKeyDown={onKeyDown}>
          {PANEL_VIEWS.map((entry, i) => (
            <button
              key={entry.view}
              ref={(el) => {
                tabsRef.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`rp-tab-${entry.view}`}
              className="rp-tab"
              aria-selected={view === entry.view}
              aria-controls="rp-tabpanel"
              tabIndex={view === entry.view ? 0 : -1}
              onClick={() => choose(entry.view)}
            >
              {entry.label}
            </button>
          ))}
        </div>
        {paneControls}
      </div>
      <div
        className="rp-tabpanel"
        id="rp-tabpanel"
        role="tabpanel"
        aria-labelledby={`rp-tab-${view}`}
      >
        {view === 'now' ? now : null}
        {view === 'steps' ? <StepsTable detail={detail} runId={runId} states /> : null}
        {view === 'history' ? (
          <GateRecord detail={detail} token={runToken(detail.run, detail.alert)} />
        ) : null}
        {view === 'files' ? (
          <ArtifactsPanel runId={runId} run={detail.run} folder={detail.header.meta.folder} />
        ) : null}
        {view === 'metrics' ? (
          <MetricsTab
            detail={detail}
            glance={glance}
            onSelectVersion={(n) => void selectVersion(runId, n)}
            onRetryMetrics={() => void loadRunMetrics(runId)}
          />
        ) : null}
      </div>
    </div>
  );
}
