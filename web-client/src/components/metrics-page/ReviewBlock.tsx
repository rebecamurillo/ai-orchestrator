import { useStore } from '@nanostores/react';

import type { components } from '../../api/schema';
import type { StaticCell } from '../../lib/metrics/static-signals';
import type { TargetContext } from '../../lib/run/metrics-glance';
import {
  NOT_RECORDED,
  REVIEW_HEAD,
  REVIEW_SUB,
  evidenceHref,
  reviewLine,
  reviewSignals,
} from '../../lib/run/metrics-page';
import { pageMissing } from '../../lib/run/metrics-depth';
import { $catalogue } from '../../stores/catalogue';
import HintControl from '../metrics/HintControl';
import MissingWord from '../metrics/MissingWord';
import ValueCell from '../metrics/ValueCell';
import { targetOf } from '../run/StaticSignalsRows';
import '../../styles/metrics-page.css';

type MetricValueOut = components['schemas']['MetricValueOut'];
type AnalysisOut = components['schemas']['AnalysisOut'];

interface Props {
  runId: string;
  status: string;
  items: readonly MetricValueOut[];
  analyses: readonly AnalysisOut[];
  ctx: TargetContext;
}

/** "To review in the change" on an ended run; the during-run or failed sentence otherwise. */
export default function ReviewBlock({ runId, status, items, analyses, ctx }: Props) {
  const { entries } = useStore($catalogue);
  const line = reviewLine(status);
  if (line !== null) {
    return (
      <p className="mp-notice" data-testid="mp-review">
        {line}
      </p>
    );
  }
  const rows = reviewSignals(entries, items);

  return (
    <section className="mp-review" data-testid="mp-review" aria-labelledby="mp-review-head">
      <div className="mp-section-head">
        <h2 id="mp-review-head">{REVIEW_HEAD}</h2>
        <span className="mp-sub">{REVIEW_SUB}</span>
      </div>
      <div className="mp-review-grid">
        {rows.map(({ entry, value }) => (
          <div key={entry.id} className="mp-review-row" data-testid={`mp-review-row-${entry.id}`}>
            <span className="mp-review-value">
              {value === null ? (
                <MissingWord word={NOT_RECORDED} />
              ) : (
                <ValueCell
                  target={targetOf(value as StaticCell, entry.id, null, analyses, runId, ctx)}
                  word={pageMissing(value, ctx.selected ?? ctx.latest)}
                />
              )}
            </span>
            <HintControl metricId={entry.id} showLabel />
            <a className="mp-evidence" href={evidenceHref(entry.id)}>
              evidence ›
            </a>
          </div>
        ))}
      </div>
    </section>
  );
}
