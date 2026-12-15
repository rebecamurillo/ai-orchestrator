/**
 * The run panel's tabs and the one rule for the tab it opens on (ARCHITECTURE.md UI-5,
 * EXPERIENCE § 4.2): a run waiting on you opens on Now; otherwise the stored tab, which the
 * per-browser store already turns into Now for empty, garbage or blocked storage. Metrics is
 * not a tab: `?tab=metrics` answers 308 to the metrics page before the panel mounts (UI-4, UI-9).
 */
import type { components } from '../../api/schema';
import type { PanelTab } from '../../stores/prefs';

type RunStatus = components['schemas']['RunSummaryOut']['status'];

export type PanelView = 'now' | 'steps' | 'history' | 'files';
export type StoredView = PanelView;

export const PANEL_VIEWS: readonly { view: PanelView; label: string }[] = [
  { view: 'now', label: 'Now' },
  { view: 'steps', label: 'Steps' },
  { view: 'history', label: 'History' },
  { view: 'files', label: 'Files' },
];

export function openingTab(input: {
  stored: PanelTab;
  status: RunStatus;
  queryTab: string | null;
  stepFragment?: boolean;
}): PanelView {
  // the address names a row; the state block's Answer still reaches Now
  if (input.stepFragment) return 'steps';
  if (input.status === 'needs_you') return 'now';
  // a view opened by the address is for this visit; the panel never stores it
  const query = input.queryTab;
  if (query === 'steps' || query === 'history' || query === 'now') {
    return query;
  }
  return input.stored;
}
