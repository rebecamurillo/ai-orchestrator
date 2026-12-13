/**
 * The run page header's facts (EXPERIENCE § 4.1, AC-2.8): the crumb, the short id, the
 * Details rows and the address check the page applies before it reads anything.
 */
import type { RunDetailOut } from './detail';

export interface CrumbPart {
  label: string;
  href: string;
}

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRunId(s: string | undefined): s is string {
  return s !== undefined && RUN_ID.test(s);
}

export function shortRunId(id: string): string {
  return id.slice(0, 8);
}

/** Initiatives › {initiative} › {n} workflow › run {short}; Runs › run {short} outside one. */
export function crumb(detail: RunDetailOut): CrumbPart[] {
  const id = detail.run.id;
  const run = { label: `run ${shortRunId(id)}`, href: `/runs/${id}` };
  const initiative = detail.initiative;
  if (!initiative) return [{ label: 'Runs', href: '/runs' }, run];
  const home = `/initiatives/${initiative.id}`;
  return [
    { label: 'Initiatives', href: '/initiatives' },
    { label: initiative.slug, href: home },
    { label: `${initiative.position} workflow`, href: `${home}?workflow=${initiative.position}` },
    run,
  ];
}

/** "{template} · {initiative}", or the template alone for a run in no initiative. */
export function titleText(detail: RunDetailOut): string {
  const template = detail.header.meta.template;
  return detail.initiative ? `${template} · ${detail.initiative.slug}` : template;
}

export function detailsRows(detail: RunDetailOut): [string, string][] {
  const meta = detail.header.meta;
  const inputMode = detail.run.inputs.mode;
  const mode = typeof inputMode === 'string' ? inputMode : (detail.template_type ?? '—');
  return [
    ['project', meta.project],
    ['repository', meta.repository],
    ['worktree', detail.run.worktree_path ?? '—'],
    ['template', `${meta.template} v${meta.version}`],
    ['mode', `${mode} · harness ${meta.harness ?? '—'}`],
    ['model', meta.model ?? '—'],
    ['label', detail.run.label ?? '—'],
  ];
}
