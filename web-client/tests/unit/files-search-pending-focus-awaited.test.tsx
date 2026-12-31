// @vitest-environment jsdom
/**
 * Issue #123 (reported 2026-12-29): the `files-search` case "a pending search is taken on mount:
 * the field is focused and the flag cleared" found the focus on `<body>` once in CI. The focus is
 * moved by `FilesSearch`'s passive effect, and the case read `document.activeElement` once, as
 * soon as the tree was in the DOM. On a fast machine React's Scheduler flushes that effect in the
 * same task as the commit; on a loaded runner its frame runs out, it yields, and the next
 * Scheduler task can run after the test has resumed.
 *
 * This file runs that very case with the loaded runner's order made the only order: from the
 * moment the tree is in the DOM, every Scheduler frame reads as spent (so it yields after the
 * commit) and the first task it posts after it runs late. The case is expected to hold here too — the field
 * gets the focus and the flag is cleared, whenever the effect runs.
 * Module covered: `tests/unit/files-search.test.tsx` (its pending-search case; the repro script
 * selects it with `-t`).
 */
import { vi } from 'vitest';

vi.hoisted(() => {
  const treeShown = () => document.querySelector('[role="tree"]') !== null;
  const now = performance.now.bind(performance);
  let loaded = 0;
  performance.now = () => now() + (treeShown() ? (loaded += 10) : loaded);
  const immediate = globalThis.setImmediate;
  let late = false;
  globalThis.setImmediate = ((callback: (...args: unknown[]) => void, ...args: unknown[]) => {
    if (late || !treeShown()) return immediate(callback, ...args);
    late = true;
    return setTimeout(callback, 50, ...args);
  }) as unknown as typeof setImmediate;
});

await import('./files-search.test');
