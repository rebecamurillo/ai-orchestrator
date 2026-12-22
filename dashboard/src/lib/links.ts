/**
 * The card's one link (ARCHITECTURE G-9; PRD AC-11, P-5): the Run, or its parked step, on the
 * instance's own `web_url`. The two addresses mirror web-client's `src/lib/run/left-address.ts`;
 * components never import each other. Nothing is appended: no query, fragment or credential —
 * the owner logs in on the instance.
 */
import type { Character } from './world';

export const LINK_ATTRS = { target: '_blank', rel: 'noopener noreferrer' } as const;

function base(webUrl: string): string {
  return webUrl.replace(/\/+$/, '');
}

export function runLink(webUrl: string, runId: string): string {
  return `${base(webUrl)}/runs/${encodeURIComponent(runId)}`;
}

export function stepLink(webUrl: string, runId: string, stepPath: string): string {
  return `${base(webUrl)}/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepPath)}`;
}

export function openLink(
  webUrl: string,
  c: Character,
  instance: string,
): { href: string; line: string } {
  if (c.state === 'waiting' && c.step_path !== null) {
    return {
      href: stepLink(webUrl, c.run_id, c.step_path),
      line: `Opens the parked step on ${instance} in a new tab; you log in there.`,
    };
  }
  return {
    href: runLink(webUrl, c.run_id),
    line: `Opens the run on ${instance} in a new tab; you log in there.`,
  };
}
