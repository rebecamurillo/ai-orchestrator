/** The change by question: Tests · Code health · Dependencies · Reports (EXPERIENCE § 7). */
import { useStore } from '@nanostores/react';

import type { components } from '../../api/schema';
import { partialWord } from '../../lib/metrics/format';
import { sarifHref } from '../../lib/metrics/sarif';
import {
  FINDING_TOOLS,
  cellWords,
  splitCells,
  type StaticCell,
  type StaticScope,
} from '../../lib/metrics/static-signals';
import {
  CHANGE_HEAD,
  CHANGE_SUB,
  LIST_LINK,
  NOT_DECLARED,
  RATE_WORD,
  REPORTS_NONE,
  SARIF_LINK,
  SIGNAL_HEAD,
  changeByQuestion,
  findingAnchor,
  pageMissing,
  type Question,
  type QuestionColumn,
  type QuestionRow,
} from '../../lib/run/metrics-depth';
import type { TargetContext } from '../../lib/run/metrics-glance';
import { $catalogue } from '../../stores/catalogue';
import HintControl from '../metrics/HintControl';
import MissingWord from '../metrics/MissingWord';
import ValueCell from '../metrics/ValueCell';
import { targetOf } from '../run/StaticSignalsRows';

type AnalysisOut = components['schemas']['AnalysisOut'];
type CatalogueEntryOut = components['schemas']['CatalogueEntryOut'];
type MetricValueOut = components['schemas']['MetricValueOut'];

interface Props {
  runId: string;
  items: readonly MetricValueOut[];
  analyses: readonly AnalysisOut[];
  stepEntries: readonly CatalogueEntryOut[];
  ctx: TargetContext;
  shown: number | null;
}

interface CellProps {
  runId: string;
  row: QuestionRow;
  column: QuestionColumn;
  analyses: readonly AnalysisOut[];
  ctx: TargetContext;
  shown: number | null;
}

function scopeOf(column: QuestionColumn, analyses: readonly AnalysisOut[]): StaticScope | null {
  const analysis = analyses.find((a) => a.repository_path === column.key);
  if (column.type === 'run' || analysis === undefined) return null;
  return { key: column.key, name: column.name, detail: null, analysis, rows: [] };
}

function Evidence({
  metricId,
  analysis,
  runId,
}: {
  metricId: string;
  analysis: AnalysisOut;
  runId: string;
}) {
  const tool = FINDING_TOOLS[metricId];
  if (tool === undefined || !analysis.sarif_tools.includes(tool)) return null;
  return (
    <span className="mp-evidence-links">
      <a href={`#${findingAnchor(tool, analysis.repository_path)}`}>{LIST_LINK}</a>{' '}
      <a href={sarifHref(runId, analysis.analysis_id, tool)} download>
        {SARIF_LINK}
      </a>
    </span>
  );
}

function Cell({ runId, row, column, analyses, ctx, shown }: CellProps) {
  const cells = row.cells[column.key];
  if (cells === undefined) return <td />;
  const scope = scopeOf(column, analyses);
  const { raws, rates, small } = splitCells(cells);
  const place = (cell: MetricValueOut, at: number, rate: boolean) => {
    const words = cellWords(row.metricId, cell.source);
    const partial = partialWord(cell);
    return (
      <span key={`${rate ? 'r' : 'v'}${at}`} className="static-cell">
        {!rate && raws.length > 1 && words.before !== null && (
          <span className="metric-label">{words.before} </span>
        )}
        <ValueCell
          target={targetOf(cell as StaticCell, row.metricId, scope, analyses, runId, ctx)}
          word={pageMissing(cell, shown)}
        />
        {rate && <span className="metric-label"> {RATE_WORD}</span>}
        {!rate && words.after !== null && <span className="metric-label"> {words.after}</span>}
        {partial !== null && <span className="static-partial"> {partial}</span>}
      </span>
    );
  };
  return (
    <td>
      {cells.length === 0 ? (
        <MissingWord word={pageMissing(null, shown)} />
      ) : (
        <>
          {raws.map((c, at) => place(c, at, false))}
          {small.map((c, at) => place(c, raws.length + at, false))}
          {rates.map((c, at) => place(c, at, true))}
        </>
      )}
      {scope?.analysis ? (
        <Evidence metricId={row.metricId} analysis={scope.analysis} runId={runId} />
      ) : null}
    </td>
  );
}

function QuestionBox({
  question,
  ...rest
}: Omit<CellProps, 'row' | 'column'> & { question: Question }) {
  const { key, title, columns, rows } = question;
  let body;
  if (rows.length === 0 && key === 'reports') {
    body = (
      <p className="mp-box-note">
        {REPORTS_NONE} <MissingWord word={NOT_DECLARED} />
      </p>
    );
  } else if (rows.length === 0) {
    body = (
      <p className="mp-box-note">
        <MissingWord word={pageMissing(null, rest.shown)} />
      </p>
    );
  } else {
    body = (
      <div className="mp-scroll">
        <table className="mp-table">
          <thead>
            <tr>
              <th scope="col">{SIGNAL_HEAD}</th>
              {columns.map((c) => (
                <th key={c.key} scope="col" data-testid={`mp-q-col-${c.key}`}>
                  {c.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.metricId}
                id={`metric-${row.metricId}`}
                data-testid={`mp-q-row-${row.metricId}`}
              >
                <th scope="row">
                  <HintControl metricId={row.metricId} showLabel />
                  {row.line !== undefined && <div className="static-detail">{row.line}</div>}
                </th>
                {columns.map((column) => (
                  <Cell key={column.key} row={row} column={column} {...rest} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <section className="mp-box" aria-label={title} data-testid={`mp-q-${key}`}>
      <header className="mp-box-head">
        <h3>{title}</h3>
      </header>
      {body}
    </section>
  );
}

export function ChangeHead() {
  return (
    <div className="mp-section-head">
      <h2>{CHANGE_HEAD}</h2>
      <span className="mp-sub">{CHANGE_SUB}</span>
    </div>
  );
}

export default function ChangeByQuestion({ items, analyses, stepEntries, ...rest }: Props) {
  const { entries } = useStore($catalogue);
  const questions = changeByQuestion(entries, stepEntries, items, analyses);
  return (
    <section className="mp-depth-block" data-testid="mp-change">
      <ChangeHead />
      <div className="mp-depth-grid">
        {questions.map((q) => (
          <QuestionBox key={q.key} question={q} analyses={analyses} {...rest} />
        ))}
      </div>
    </section>
  );
}
