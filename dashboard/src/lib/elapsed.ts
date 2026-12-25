/**
 * Time running or waiting (ARCHITECTURE G-5 "Time running"): the instance's `read_at − start`
 * plus the local time since that read. Never the browser's clock against the start: the two
 * clocks need not agree. Pure: the caller passes the local time since the read.
 */
const MINUTE_MS = 60_000;

export function elapsedMs(readAt: string, from: string | null, sinceReadMs: number): number | null {
  if (from === null) return null;
  const read = Date.parse(readAt);
  const start = Date.parse(from);
  if (Number.isNaN(read) || Number.isNaN(start)) return null;
  return Math.max(0, read - start) + Math.max(0, sinceReadMs);
}

export function formatElapsed(ms: number): string {
  const m = Math.floor(ms / MINUTE_MS);
  if (m < 1) return 'under 1 min';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
