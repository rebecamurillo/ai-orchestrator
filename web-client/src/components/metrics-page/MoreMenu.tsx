import { useEffect, useRef, useState } from 'react';

import type { components } from '../../api/schema';
import { recalcPageLine } from '../../lib/run/metrics-page';
import VersionSelector from '../metrics/VersionSelector';
import RecalculateControl from '../run/RecalculateControl';
import '../../styles/metrics-page.css';

type ProblemDetail = components['schemas']['ProblemDetail'];
type CalculationOut = components['schemas']['CalculationOut'];
type ResultVersionOut = components['schemas']['ResultVersionOut'];

export interface MoreMenuProps {
  status: string;
  versions: ResultVersionOut[];
  /** The version shown, `null` while none is known. */
  shown: number | null;
  calc: CalculationOut | null;
  calcError: ProblemDetail | null;
  /** Open, with the Recalculate confirmation open, on mount (`?recalculate=1`). */
  opened: boolean;
  onRecalculate: () => void;
  onSelectVersion: (n: number) => void;
  onExport: () => void;
}

/** "⋯": Recalculate, Earlier calculations and Export (EXPERIENCE § 7 Header). */
export default function MoreMenu({
  status,
  versions,
  shown,
  calc,
  calcError,
  opened,
  onRecalculate,
  onSelectVersion,
  onExport,
}: MoreMenuProps) {
  const [open, setOpenState] = useState(opened);
  // the address opens the confirmation once; the menu opened again later shows it closed
  const confirmOpen = useRef(opened);
  const root = useRef<HTMLSpanElement>(null);

  function setOpen(next: boolean): void {
    if (!next) confirmOpen.current = false;
    setOpenState(next);
  }

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') setOpen(false);
    }
    function onDown(event: MouseEvent): void {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  return (
    <span className="mp-more" ref={root}>
      <button
        type="button"
        className="rp-btn rp-btn-quiet"
        aria-label="more"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        ⋯
      </button>
      {open ? (
        <div className="mp-menu" data-testid="mp-menu">
          <RecalculateControl
            status={status}
            versions={versions}
            calc={calc}
            calcError={calcError}
            onConfirm={onRecalculate}
            opened={confirmOpen.current}
            line={recalcPageLine(versions)}
          />
          {versions.length > 0 && shown !== null ? (
            <div className="mp-menu-item">
              <span className="mp-menu-label">Earlier calculations</span>
              <VersionSelector versions={versions} selected={shown} onSelect={onSelectVersion} />
            </div>
          ) : null}
          <button
            type="button"
            className="rp-btn rp-btn-quiet mp-menu-item"
            onClick={() => {
              setOpen(false);
              onExport();
            }}
          >
            Export
          </button>
        </div>
      ) : null}
    </span>
  );
}
