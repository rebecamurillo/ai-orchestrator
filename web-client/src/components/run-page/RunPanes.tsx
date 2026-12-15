/**
 * The run page's two panes (EXPERIENCE § 4.2; ARCHITECTURE.md UI-5, § 5 Widths). Which pane
 * shows is CSS on `data-panes` and `data-phone-pane` alone; the phone switch is the one JS
 * layout state and is never stored — UI-5 keeps exactly three keys.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from '@nanostores/react';

import { bindRunKeys, nextPanes } from '../../lib/run/keys';
import { $answerRequest } from '../../stores/answer-focus';
import { $filesRequest } from '../../stores/files-focus';
import { openFilesSearch } from '../../stores/files-search';
import { $leftRequest } from '../../stores/left-view';
import { $panes, setPanes, startPrefs } from '../../stores/prefs';
import KeysHelp from './KeysHelp';
import '../../styles/run-page.css';

const PANEL_NAME = 'Now · Steps · History · Files';

interface Props {
  left: ReactNode;
  leftName: string;
  panel: (paneControls: ReactNode) => ReactNode;
}

type PhonePane = 'diagram' | 'panel';

export function PaneControls({ side }: { side: 'left' | 'right' }) {
  const panes = useStore($panes);
  const name = side === 'left' ? 'left' : 'right';
  if (panes === side) {
    return (
      <span className="rp-pane-ctl">
        <button
          type="button"
          className="rp-btn rp-btn-quiet rp-btn-sm"
          aria-label="show both panes"
          onClick={() => setPanes('both')}
        >
          ◫ both
        </button>
      </span>
    );
  }
  return (
    <span className="rp-pane-ctl">
      <button
        type="button"
        className="rp-btn rp-btn-quiet rp-btn-sm"
        aria-label={`${name} pane full width`}
        onClick={() => setPanes(side)}
      >
        ⤢ full width
      </button>
      <button
        type="button"
        className="rp-btn rp-btn-quiet rp-btn-sm"
        aria-label={`hide the ${name} pane`}
        onClick={() => setPanes(side === 'left' ? 'right' : 'left')}
      >
        hide
      </button>
    </span>
  );
}

export default function RunPanes({ left, leftName, panel }: Props) {
  const panes = useStore($panes);
  const [phonePane, setPhonePane] = useState<PhonePane>('panel');
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    startPrefs();
  }, []);

  // a node's "Files" and the state block's "Answer" open a panel tab, so the panel must be on
  // screen to show it
  useEffect(() => {
    const showPanel = () => {
      if ($panes.get() === 'left') setPanes('both');
      setPhonePane('panel');
    };
    // a step or file opened in the left pane must be on screen too
    const showLeft = () => {
      if ($panes.get() === 'right') setPanes('both');
      setPhonePane('diagram');
    };
    const unFiles = $filesRequest.listen(showPanel);
    const unAnswer = $answerRequest.listen(showPanel);
    const unLeft = $leftRequest.listen(showLeft);
    return () => {
      unFiles();
      unAnswer();
      unLeft();
    };
  }, []);

  useEffect(
    () =>
      bindRunKeys({
        left: () => setPanes(nextPanes($panes.get(), 'left')),
        right: () => setPanes(nextPanes($panes.get(), 'right')),
        both: () => setPanes('both'),
        help: () => setHelpOpen(true),
        escape: () => setHelpOpen(false),
        search: () => openFilesSearch(),
      }),
    [],
  );

  return (
    <div className="rp-panes" data-panes={panes} data-phone-pane={phonePane}>
      <div className="rp-phone-switch" role="group" aria-label="Show">
        <button
          type="button"
          className="rp-btn rp-btn-sm"
          aria-pressed={phonePane === 'diagram'}
          onClick={() => setPhonePane('diagram')}
        >
          {leftName}
        </button>
        <button
          type="button"
          className="rp-btn rp-btn-sm"
          aria-pressed={phonePane === 'panel'}
          onClick={() => setPhonePane('panel')}
        >
          {PANEL_NAME}
        </button>
      </div>
      <section className="rp-pane rp-pane-l" aria-label={leftName}>
        <div className="rp-pane-body">{left}</div>
        <button
          type="button"
          className="rp-strip"
          aria-label={`show the ${leftName} pane`}
          onClick={() => setPanes('both')}
        >
          ▸ {leftName}
        </button>
      </section>
      <section className="rp-pane rp-pane-r" aria-label="Run panel">
        <div className="rp-pane-body">{panel(<PaneControls side="right" />)}</div>
        <button
          type="button"
          className="rp-strip"
          aria-label="show the run panel"
          onClick={() => setPanes('both')}
        >
          ◂ {PANEL_NAME}
        </button>
      </section>
      {helpOpen ? <KeysHelp onClose={() => setHelpOpen(false)} /> : null}
    </div>
  );
}
