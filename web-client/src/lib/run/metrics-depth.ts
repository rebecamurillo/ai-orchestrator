/**
 * Every string and grouping the metrics page's lower level authors (EXPERIENCE § 7, One level
 * down). Labels, hints, units and the API's missing words stay the API's; what is held here is
 * layout: which question a code signal answers, the columns, the anchors and the page's three
 * missing words. No tier word is printed from here (BR-10).
 */
import type { components } from '../../api/schema';
import {
  FINDING_IDS,
  FINDING_TOOLS,
  TEST_FIRST,
  detailLine,
  footerLines,
  testFirstLine,
} from '../metrics/static-signals';
import { CODE_GROUP, METRIC_BOXES, NOT_RECORDED } from './metrics-page';

type AnalysisOut = components['schemas']['AnalysisOut'];
type CatalogueEntryOut = components['schemas']['CatalogueEntryOut'];
type MetricValueOut = components['schemas']['MetricValueOut'];
type ResultVersionOut = components['schemas']['ResultVersionOut'];

export type QuestionKey = 'tests' | 'health' | 'deps' | 'reports';

export const QUESTIONS: readonly { key: QuestionKey; title: string }[] = [
  { key: 'tests', title: 'Tests' },
  { key: 'health', title: 'Code health' },
  { key: 'deps', title: 'Dependencies' },
  { key: 'reports', title: 'Reports from workflow steps' },
];

export const TESTS_IDS: readonly string[] = [
  'code.test_files',
  'code.test_lines',
  'code.test_cases_static',
  'code.tests_executed',
  'code.fail_to_pass',
  'code.coverage_changed_lines',
  'code.preexisting_tests_changed',
  'code.preexisting_tests_deleted',
  'code.skip_focus_markers_added',
  TEST_FIRST,
];

export const DEPS_IDS: readonly string[] = [
  'code.manifest_changes',
  'code.deps_changed',
  'code.deps_not_in_registry',
  'code.deps_known_vulns',
  'code.deps_recent',
  'code.deps_licences',
];

export const DEPTH_HEAD = 'All run metrics';
export const CHANGE_HEAD = 'The change — every signal';
export const CHANGE_SUB =
  'by question · one column per repository · raw, then per 100 added production lines · not measured reads as words';
export const REPORTS_NONE =
  "Reports a step writes appear here when the run's template declares them under metrics:.";
export const NOT_DECLARED = 'not declared';
export const FINDINGS_HEAD = 'Findings';
export const FINDINGS_SUB = 'possible, leads to review · new at head';
export const NO_SARIF = 'no SARIF report in this calculation';
export const BREAKDOWNS_HEAD = 'Breakdowns';
export const BREAKDOWN_BOXES = {
  steps: 'Most expensive steps',
  role: 'By role',
  model: 'By model',
} as const;
export const OTHER_BOX = 'Other run metrics';
export const MEASURED_HEAD = 'How these were measured';
export const RATE_WORD = 'per 100';
export const LIST_LINK = 'list ›';
export const SARIF_LINK = 'SARIF ↓';
export const SIGNAL_HEAD = 'signal';

const RUN_COLUMN = 'run';
const COUNT_SOURCES = ['readable', 'stories'];

export function questionOf(
  entry: CatalogueEntryOut,
  stepEntries: readonly CatalogueEntryOut[],
): QuestionKey | null {
  if (stepEntries.some((s) => s.id === entry.id)) return 'reports';
  if (entry.group !== CODE_GROUP) return null;
  if (TESTS_IDS.includes(entry.id)) return 'tests';
  if (DEPS_IDS.includes(entry.id)) return 'deps';
  return 'health';
}

export interface QuestionColumn {
  key: string;
  type: 'run' | 'repository';
  name: string;
}

export interface QuestionRow {
  metricId: string;
  /** Keyed by column; a column absent from the map does not apply to the row. */
  cells: Record<string, MetricValueOut[]>;
  line?: string;
}

export interface Question {
  key: QuestionKey;
  title: string;
  columns: QuestionColumn[];
  rows: QuestionRow[];
}

const stored = (cells: readonly MetricValueOut[], source: string): string | null =>
  cells.find((v) => v.source === source)?.value_num ?? null;

export function changeByQuestion(
  entries: Readonly<Record<string, CatalogueEntryOut>>,
  stepEntries: readonly CatalogueEntryOut[],
  items: readonly MetricValueOut[],
  analyses: readonly AnalysisOut[],
): Question[] {
  const columns: QuestionColumn[] = [
    { key: RUN_COLUMN, type: 'run', name: 'all repositories' },
    ...analyses.map((a) => ({
      key: a.repository_path,
      type: 'repository' as const,
      name: a.repository_path,
    })),
  ];
  const at = (id: string, column: QuestionColumn) =>
    items.filter(
      (v) => v.metric_id === id && v.scope_type === column.type && v.scope_key === column.key,
    );
  const codeEntries = Object.values(entries).filter(
    (e) => e.scopes.includes('run') && questionOf(e, stepEntries) !== 'reports',
  );
  return QUESTIONS.map(({ key, title }) => {
    const rows: QuestionRow[] =
      key === 'reports'
        ? stepEntries.map((e) => ({
            metricId: e.id,
            cells: { [RUN_COLUMN]: at(e.id, columns[0]!) },
          }))
        : codeEntries
            .filter((e) => questionOf(e, stepEntries) === key)
            .map((e) => {
              const cells = Object.fromEntries(columns.map((c) => [c.key, at(e.id, c)]));
              if (e.id !== TEST_FIRST) return { metricId: e.id, cells };
              const run = cells[RUN_COLUMN]!;
              return {
                metricId: e.id,
                cells: {
                  ...cells,
                  [RUN_COLUMN]: run.filter((v) => !COUNT_SOURCES.includes(v.source ?? '')),
                },
                line: testFirstLine(stored(run, 'readable'), stored(run, 'stories')),
              };
            });
    return { key, title, columns, rows };
  });
}

const VERSIONED = /^not run in v\d+$/;

/** The three missing words of EXPERIENCE § 9; the API's own word stays in the origin drawer. */
export function pageMissing(value: MetricValueOut | null, shown: number | null): string {
  const word = value?.missing ?? null;
  if (word === null) return NOT_RECORDED;
  if (word === NOT_RECORDED || word === NOT_DECLARED || VERSIONED.test(word)) return word;
  if (word.includes(NOT_DECLARED)) return NOT_DECLARED;
  if (word.startsWith('not run')) return shown === null ? NOT_RECORDED : `not run in v${shown}`;
  return NOT_RECORDED;
}

export function runMetricIds(
  entries: Readonly<Record<string, CatalogueEntryOut>>,
  stepEntries: readonly CatalogueEntryOut[],
): string[] {
  const ids = Object.values(entries)
    .filter((e) => e.scopes.includes('run'))
    .map((e) => e.id);
  return [...new Set([...ids, ...stepEntries.map((e) => e.id)])];
}

export const allMetricsLink = (n: number): string => `All ${n} run metrics ›`;

export interface MetricGroupBox {
  title: string;
  entries: CatalogueEntryOut[];
}

/**
 * The run-scope entries outside the change, by headline box. A run-scope group no box gathers
 * (e.g. `spend`) lands in a last box, so every run metric is reachable exactly once.
 */
export function everyMetric(
  entries: Readonly<Record<string, CatalogueEntryOut>>,
  stepIds: readonly string[] = [],
): MetricGroupBox[] {
  const usage = Object.values(entries).filter(
    (e) => e.scopes.includes('run') && e.group !== CODE_GROUP && !stepIds.includes(e.id),
  );
  const boxes = METRIC_BOXES.filter((box) => !box.groups.includes(CODE_GROUP));
  const found = boxes.map((box) => ({
    title: box.title,
    entries: usage.filter((e) => box.groups.includes(e.group)),
  }));
  const other = usage.filter((e) => !boxes.some((box) => box.groups.includes(e.group)));
  return other.length > 0 ? [...found, { title: OTHER_BOX, entries: other }] : found;
}

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'root';

export const findingAnchor = (tool: string, repository: string): string =>
  `findings-${tool}-${slug(repository)}`;

export interface FindingSource {
  runId: string;
  analysisId: string;
  tool: string;
  repository: string;
  kind?: 'security' | 'bug';
}

/** One source per analysis and SARIF tool; a finding metric narrows to its tool and kind. */
export function findingSources(
  analyses: readonly AnalysisOut[],
  runId: string,
  metricId?: string,
): FindingSource[] {
  const only = metricId === undefined ? undefined : FINDING_TOOLS[metricId];
  const kind = metricId === undefined ? undefined : FINDING_IDS[metricId];
  return analyses.flatMap((a) =>
    a.sarif_tools
      .filter((tool) => only === undefined || tool === only)
      .map((tool) => ({
        runId,
        analysisId: a.analysis_id,
        tool,
        repository: a.repository_path,
        ...(tool === 'opengrep' && kind !== undefined ? { kind } : {}),
      })),
  );
}

export function measuredLines(
  analyses: readonly AnalysisOut[],
  versions: readonly ResultVersionOut[],
  shown: number | null,
): string[] {
  const max = versions.length === 0 ? null : Math.max(...versions.map((v) => v.n));
  const calc =
    shown === null || max === null
      ? `calculation · ${NOT_RECORDED}`
      : `calculation ${shown} of ${max}`;
  if (analyses.length === 0) return [NOT_RECORDED, calc];
  const [tools, , database, registry, declaration] = footerLines(analyses);
  const packs = [
    ...new Set(analyses.flatMap((a) => (a.rule_pack_hash ? [a.rule_pack_hash.slice(0, 8)] : []))),
  ];
  return [
    ...analyses.map((a) => `${a.repository_path} · ${detailLine(a)}`),
    tools!,
    packs.length > 0 ? `rule pack: ${packs.join('/')}` : 'rule pack: none — no opengrep run',
    database!,
    registry!,
    declaration!,
    calc,
  ];
}
