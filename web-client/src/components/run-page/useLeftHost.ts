/**
 * Registers the run body as the host of its left pane (EXPERIENCE § 4.7). At `/runs/{id}` the
 * address names the view, Back and Forward move between views and focused seconds are recorded
 * (8.2); in the initiative workspace the view changes in place and nothing is tracked. The host
 * is cleared on unmount so no other mount inherits it.
 */
import { useEffect } from 'react';

import { leftViewOf, type LeftView } from '../../lib/run/left-address';
import { startTracking, stopTracking } from '../../stores/activity';
import { $leftHost, $leftInPlace, $leftView, showLeft } from '../../stores/left-view';

const DIAGRAM: LeftView = { kind: 'diagram' };

export default function useLeftHost(
  runId: string,
  host: 'page' | 'workspace',
  initialLeft: LeftView,
): void {
  useEffect(() => {
    if (host === 'workspace') {
      $leftView.set(DIAGRAM);
      $leftHost.set(runId);
      $leftInPlace.set(true);
      return () => {
        $leftHost.set(null);
        $leftInPlace.set(false);
        $leftView.set(DIAGRAM);
      };
    }
    $leftView.set(initialLeft);
    $leftHost.set(runId);
    startTracking(runId);
    const onPop = () => showLeft(leftViewOf(location.pathname, location.search, runId), false);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      stopTracking();
      $leftHost.set(null);
      $leftView.set(DIAGRAM);
    };
  }, [runId, host]);
}
