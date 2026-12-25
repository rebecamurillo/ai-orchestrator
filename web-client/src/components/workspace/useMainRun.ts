/**
 * Holds the run the workspace main area shows (`main-run.ts`): selecting a workflow pins its
 * current run, and so does the first run of a workflow that had none; a later round is only
 * offered until `openNewer`. The pin is component state, never stored (UI-5).
 */
import { useEffect, useState } from 'react';

import { mainRun, type MainRun } from '../../lib/workspace/main-run';

interface Pin {
  position: number | null;
  runId: string | null;
}

export interface MainRunState extends MainRun {
  openNewer(): void;
  pinTo(runId: string | null): void;
}

export default function useMainRun(
  position: number | null,
  currentId: string | null,
): MainRunState {
  const [pin, setPin] = useState<Pin>({ position, runId: currentId });
  // a selection change re-pins on this very render, before the effect stores it
  const held = pin.position === position ? pin.runId : currentId;

  useEffect(() => {
    if (pin.position !== position || (pin.runId === null && currentId !== null)) {
      setPin({ position, runId: currentId });
    }
  }, [position, currentId, pin]);

  return {
    ...mainRun(held, currentId),
    openNewer: () => setPin({ position, runId: currentId }),
    pinTo: (runId) => setPin({ position, runId }),
  };
}
