/**
 * The Files tab of a run in no initiative (EXPERIENCE § 6.5; BR-23, P-5): it cannot list, so it
 * says why instead of showing an empty list. Pure.
 */

export const SOLO_HEAD = 'Files of this run cannot be listed yet.';

export function soloBody(repository: string): string {
  return `This run belongs to no initiative and has no spec folder. The orchestrator lists a run's files from that folder, so the paths it changed in ${repository} and the files its steps wrote are not shown here yet.`;
}

/** With a pull request the caller appends its link and the closing full stop. */
export function soloOpenNow(hasPr: boolean): string {
  const head = "What you can open now: each step's files read / written, from the step view";
  return hasPr ? `${head}; the change itself, on ` : `${head}.`;
}
