/** The line a tab shows when a read behind it failed after the page loaded (EXPERIENCE § 9). */
import { calculatedAt } from '../metrics/format';

export type ReadFailure = { status: number | null; at: Date };

export type ReadWhat = 'Steps' | 'History' | 'Step' | 'File' | 'Metrics' | 'Code signals';

export function readFailedText(what: ReadWhat, code: number | null, at: Date): string {
  return (
    `${what} could not be read. The orchestrator answered ${code ?? 'nothing'} at ` +
    `${calculatedAt(at.toISOString())}. The run itself is not affected: it keeps running, and ` +
    'Now still follows its log.'
  );
}
