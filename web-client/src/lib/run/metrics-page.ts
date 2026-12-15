/**
 * Every string and ordering the run metrics page authors (EXPERIENCE § 7); components only
 * place them. Labels, hints and headline membership come from the catalogue: the only list
 * held here is which catalogue groups each of the four boxes gathers.
 */
import type { components } from '../../api/schema';
import { calculatedAt } from '../metrics/format';
import { FINDING_TOOLS } from '../metrics/static-signals';
import type { RunDetailOut } from './detail';
import { isEnded, nextVersion, runValue } from './metrics-glance';
import { shortRunId } from './run-header';

type CatalogueEntryOut = components['schemas']['CatalogueEntryOut'];
type MetricValueOut = components['schemas']['MetricValueOut'];
type ResultVersionOut = components['schemas']['ResultVersionOut'];

export interface MetricBox {
  title: string;
  groups: readonly string[];
}

export const METRIC_BOXES: readonly MetricBox[] = [
  { title: 'What it cost', groups: ['cost', 'budget', 'tokens'] },
  { title: 'How long it took', groups: ['time'] },
  { title: 'How the run went', groups: ['process', 'activity'] },
  { title: 'The change', groups: ['code'] },
];

export const CODE_GROUP = 'code';
export const REVIEW_HEAD = 'To review in the change';
export const REVIEW_SUB = 'findings are possible, leads to review · no single score';
export const DURING_RUN =
  'Code signals are measured when the run ends: a scratch clone of the pushed head against its base. Usage figures below are the values so far.';
export const FAILED_LINE =
  'Code signals are measured when the run ends: a scratch clone of the pushed head against its base, or with ⋯ › Recalculate. Usage figures below are the values so far.';
export const CHANGE_DURING = 'Measured when the run ends.';
export const CHANGE_FAILED = 'Measured when the run ends, or with ⋯ › Recalculate.';
export const HARNESS_DIFFERS = 'differs · why?';
export const BOXES_HEAD = 'Headline figures';
export const ALL_LINK = 'all ›';
export const ALL_ANCHOR = '#all-metrics';
export const NOT_RECORDED = 'not recorded';

const isHeadlineRun = (e: CatalogueEntryOut): boolean =>
  e.level === 'H' && e.scopes.includes('run');

/** The catalogue's headline run-scope entries of one box, in catalogue order. */
export function boxEntries(
  entries: Record<string, CatalogueEntryOut>,
  box: MetricBox,
): CatalogueEntryOut[] {
  return Object.values(entries).filter((e) => isHeadlineRun(e) && box.groups.includes(e.group));
}

export interface ReviewRow {
  entry: CatalogueEntryOut;
  value: MetricValueOut | null;
}

const countOf = (row: ReviewRow): number | null =>
  row.value?.value_num == null ? null : Number(row.value.value_num);

/** Headline code counts with their run-scope value: highest first, missing values last. */
export function reviewSignals(
  entries: Record<string, CatalogueEntryOut>,
  items: readonly MetricValueOut[],
): ReviewRow[] {
  const rows = Object.values(entries)
    .filter((e) => e.level === 'H' && e.group === CODE_GROUP && e.unit === 'count')
    .map((entry) => ({ entry, value: runValue(items, entry.id) }));
  return rows
    .map((row, at) => ({ row, at, n: countOf(row) }))
    .sort((a, b) => {
      if (a.n === null || b.n === null) return a.n === b.n ? a.at - b.at : a.n === null ? 1 : -1;
      return b.n - a.n || a.at - b.at;
    })
    .map(({ row }) => row);
}

/** The findings list for a metric a SARIF tool reports, else the metric one level down. */
export function evidenceHref(metricId: string): string {
  return FINDING_TOOLS[metricId] === undefined ? `#metric-${metricId}` : '#findings';
}

/** The review block's sentence in place of the list; `null` when the list is shown. */
export function reviewLine(status: string): string | null {
  if (status === 'done' || status === 'cancelled') return null;
  return status === 'failed' ? FAILED_LINE : DURING_RUN;
}

/** The change box's sentence in place of its rows; `null` when the rows are shown. */
export function changeLine(status: string): string | null {
  if (status === 'done' || status === 'cancelled') return null;
  return status === 'failed' ? CHANGE_FAILED : CHANGE_DURING;
}

export function recalcPageLine(versions: readonly ResultVersionOut[]): string {
  return `runs the calculation again; writes result version ${nextVersion(versions)}; earlier versions stay`;
}

/** The line naming an arrival `v` the run has no calculation for, once the read is in. */
export function missingVersionLine(
  asked: number | null,
  versions: readonly { n: number }[],
  ready: boolean,
): string | null {
  if (!ready || asked === null || versions.some((v) => v.n === asked)) return null;
  return `calculation ${asked} does not exist`;
}

export function metricsTitle(detail: RunDetailOut): string {
  return `Metrics · ${detail.header.meta.template} run ${shortRunId(detail.run.id)}`;
}

export function calcHeadLine(args: {
  status: string;
  versions: readonly ResultVersionOut[];
  shown: number | null;
  readAt: Date | null;
  now: Date;
}): string {
  if (isEnded(args.status)) {
    const version = args.versions.find((v) => v.n === args.shown);
    return version
      ? `calculation ${version.n} · ${calculatedAt(version.calculated_at)}`
      : `calculation · ${NOT_RECORDED}`;
  }
  if (args.readAt === null) return 'values so far';
  const seconds = Math.max(0, Math.round((args.now.getTime() - args.readAt.getTime()) / 1000));
  return `values so far · updated ${seconds} s ago`;
}
