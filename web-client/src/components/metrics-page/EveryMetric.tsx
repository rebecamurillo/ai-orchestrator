/** Every run metric outside the change, by box: hint, then each run-scope value (AC-5.6). */
import { useStore } from '@nanostores/react';
import { Fragment } from 'react';

import type { components } from '../../api/schema';
import { everyMetric, pageMissing } from '../../lib/run/metrics-depth';
import { targetFor, type TargetContext } from '../../lib/run/metrics-glance';
import { $catalogue } from '../../stores/catalogue';
import HintControl from '../metrics/HintControl';
import MissingWord from '../metrics/MissingWord';
import ValueCell from '../metrics/ValueCell';

type MetricValueOut = components['schemas']['MetricValueOut'];

interface Props {
  items: readonly MetricValueOut[];
  ctx: TargetContext;
  shown: number | null;
  stepIds: readonly string[];
}

export default function EveryMetric({ items, ctx, shown, stepIds }: Props) {
  const { entries } = useStore($catalogue);
  return (
    <section className="mp-depth-block" data-testid="mp-every">
      <div className="mp-depth-grid">
        {everyMetric(entries, stepIds).map((box) => (
          <section key={box.title} className="mp-box" aria-label={box.title}>
            <header className="mp-box-head">
              <h3>{box.title}</h3>
            </header>
            {box.entries.map((entry) => {
              const values = items.filter(
                (v) => v.metric_id === entry.id && v.scope_type === 'run',
              );
              return (
                <div
                  key={entry.id}
                  id={`metric-${entry.id}`}
                  className="mp-box-row"
                  data-testid={`mp-metric-${entry.id}`}
                >
                  <span className="mp-box-label">
                    <HintControl metricId={entry.id} showLabel />
                  </span>
                  <span className="mp-box-value">
                    {values.length === 0 ? (
                      <MissingWord word={pageMissing(null, shown)} />
                    ) : (
                      values.map((value, at) => (
                        <Fragment key={at}>
                          {at > 0 && ' · '}
                          <ValueCell
                            target={targetFor(value, ctx)}
                            word={pageMissing(value, shown)}
                          />
                          {value.source ? (
                            <span className="metric-label"> · {value.source}</span>
                          ) : null}
                        </Fragment>
                      ))
                    )}
                  </span>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </section>
  );
}
