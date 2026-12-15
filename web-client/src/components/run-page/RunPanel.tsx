/**
 * The run panel (EXPERIENCE § 4.2): tabs Now · Steps · History · Files · Metrics. The opening
 * tab is computed once, from the first detail, by `openingTab` (UI-5) — a poll never
 * re-selects it, except that a `#step-{seq}` address opens Steps for that visit without storing
 * it (UI-4). Files is F1 at run scope; a tab click on it clears the diagram's *Files* focus,
 * a node's *Files* keeps it. Metrics mounts today's tab content until epic 5 replaces it (UI-9).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import RunFiles from '../files/RunFiles';
import HistoryTab from './HistoryTab';
import PanelMetrics from './PanelMetrics';
import StepsTab from './StepsTab';
import { stepFragment } from '../../lib/run/anchor';
import type { RunDetailOut } from '../../lib/run/detail';
import { rovingIndex } from '../../lib/run/keys';
import { openingTab, PANEL_VIEWS, storesTab, type PanelView } from '../../lib/run/panel-tab';
import type { ReadFailure } from '../../lib/run/read-failed';
import { $answerRequest } from '../../stores/answer-focus';
import { loadCatalogue } from '../../stores/catalogue';
import { $filesFocus, $filesRequest } from '../../stores/files-focus';
import { $panelTab, setPanelTab, startPrefs } from '../../stores/prefs';
import '../../styles/run-page.css';

interface Props {
  runId: string;
  detail: RunDetailOut;
  /** The Now tab's content, built by the island that owns the signals. */
  now: ReactNode;
  paneControls: ReactNode;
  /** A detail re-read that failed after the page loaded; Steps and History say so. */
  failure?: ReadFailure | null;
  onReadAgain?: () => void;
}

type StepFragment = ReturnType<typeof stepFragment>;

function firstView(detail: RunDetailOut, fragment: StepFragment): PanelView {
  startPrefs();
  const queryTab = new URLSearchParams(window.location.search).get('tab');
  return openingTab({
    stored: $panelTab.get(),
    status: detail.run.status,
    queryTab,
    stepFragment: fragment !== null,
  });
}

export default function RunPanel({
  runId,
  detail,
  now,
  paneControls,
  failure = null,
  onReadAgain = () => {},
}: Props) {
  const [fragment, setFragment] = useState<StepFragment>(() => stepFragment(window.location.hash));
  const [view, setView] = useState<PanelView>(() => firstView(detail, fragment));
  const tabsRef = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    void loadCatalogue();
  }, []);

  useEffect(() => $filesRequest.listen(() => leaveFor('files')), []);

  // the focus is a node path of this run: the workspace swaps runs without a page load, and the
  // next run's Files tab (stored) would otherwise open filtered by it
  useEffect(
    () => () => {
      $filesFocus.set(null);
    },
    [],
  );

  // Now for this visit only: the stored tab is the operator's choice, not the Answer button's
  useEffect(() => $answerRequest.listen(() => leaveFor('now')), []);

  function leaveFor(next: PanelView): void {
    setFragment(null);
    setView(next);
  }

  function choose(next: PanelView): void {
    // the mark belongs to the visit's opening, not to Steps
    if (next !== view) setFragment(null);
    if (next === 'files') $filesFocus.set(null);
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
        {view === 'steps' ? (
          <StepsTab
            runId={runId}
            detail={detail}
            fragment={fragment}
            failure={failure}
            onReadAgain={onReadAgain}
          />
        ) : null}
        {view === 'history' ? (
          <HistoryTab detail={detail} failure={failure} onReadAgain={onReadAgain} />
        ) : null}
        {view === 'files' ? <RunFiles runId={runId} detail={detail} /> : null}
        {view === 'metrics' ? <PanelMetrics runId={runId} detail={detail} /> : null}
      </div>
    </div>
  );
}
