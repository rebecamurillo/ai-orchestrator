/**
 * The run page's left pane (EXPERIENCE § 4.7): the diagram, or the step or file view its
 * address names. Esc goes back to the diagram while a view shows, unless a dialog or the
 * origin drawer is open — Esc closes that first.
 */
import { useEffect, type ReactNode } from 'react';
import { useStore } from '@nanostores/react';

import type { RunDetailOut } from '../../lib/run/detail';
import { bindRunKeys } from '../../lib/run/keys';
import { $leftView, backToDiagram } from '../../stores/left-view';
import { $originTarget } from '../../stores/metric-ui';
import DiagramSection from '../run/DiagramSection';
import FileView from './FileView';
import StepView from './StepView';

interface Props {
  runId: string;
  detail: RunDetailOut;
  paneControls: ReactNode;
}

export default function LeftPane({ runId, detail, paneControls }: Props) {
  const view = useStore($leftView);
  const showsView = view.kind !== 'diagram';

  useEffect(() => {
    if (!showsView) return undefined;
    // read before any other Esc listener runs: the dialog or drawer this Esc closes is
    // already gone by the time the bubbling listener below sees it
    let closesOther = false;
    const before = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      closesOther =
        document.querySelector('[role="dialog"]') !== null || $originTarget.get() !== null;
    };
    window.addEventListener('keydown', before, true);
    const unbind = bindRunKeys({
      escape: () => {
        if (closesOther) return;
        if (document.querySelector('[role="dialog"]') !== null) return;
        if ($originTarget.get() !== null) return;
        backToDiagram();
      },
    });
    return () => {
      window.removeEventListener('keydown', before, true);
      unbind();
    };
  }, [showsView]);

  if (view.kind === 'step') {
    return (
      <StepView
        key={view.path}
        runId={runId}
        detail={detail}
        path={view.path}
        tab={view.tab}
        paneControls={paneControls}
      />
    );
  }
  if (view.kind === 'file' || view.kind === 'refused') {
    return (
      <FileView
        key={view.kind === 'file' ? `${view.path}?${view.diff}` : 'refused'}
        runId={runId}
        detail={detail}
        view={view}
        paneControls={paneControls}
      />
    );
  }
  return <DiagramSection runId={runId} detail={detail} paneControls={paneControls} />;
}
