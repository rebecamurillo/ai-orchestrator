import { useStore } from '@nanostores/react';
import type { ReactNode } from 'react';

import type { components } from '../../api/schema';
import { harnessDiffers } from '../../lib/run/headline-figures';
import { runValue, targetFor, type TargetContext } from '../../lib/run/metrics-glance';
import {
  ALL_ANCHOR,
  ALL_LINK,
  BOXES_HEAD,
  CODE_GROUP,
  HARNESS_DIFFERS,
  METRIC_BOXES,
  NOT_RECORDED,
  boxEntries,
  changeLine,
  type MetricBox,
} from '../../lib/run/metrics-page';
import { pageMissing } from '../../lib/run/metrics-depth';
import { $catalogue, methodOf } from '../../stores/catalogue';
import HintControl from '../metrics/HintControl';
import MissingWord from '../metrics/MissingWord';
import ValueCell from '../metrics/ValueCell';
import '../../styles/metrics-page.css';

type CatalogueEntryOut = components['schemas']['CatalogueEntryOut'];
type MetricValueOut = components['schemas']['MetricValueOut'];

interface Props {
  status: string;
  items: readonly MetricValueOut[];
  ctx: TargetContext;
}

/** How each cost figure is counted: the catalogue's method for the gap between them. */
function gapMethod(
  entries: Record<string, CatalogueEntryOut>,
  items: readonly MetricValueOut[],
): string | null {
  const entry = entries['cost.figure_gap'];
  if (!entry) return null;
  const gap = runValue(items, 'cost.figure_gap');
  const method = gap ? methodOf(entry, gap.method_id) : (entry.methods.at(-1) ?? null);
  return method?.description ?? null;
}

function Box({
  box,
  slug,
  rows,
  note,
}: {
  box: MetricBox;
  slug: string;
  rows: ReactNode[];
  note: string | null;
}) {
  return (
    <section className="mp-box" aria-labelledby={`mp-box-${slug}`}>
      <header className="mp-box-head">
        <h3 id={`mp-box-${slug}`}>{box.title}</h3>
        <a href={ALL_ANCHOR}>{ALL_LINK}</a>
      </header>
      {note !== null ? <p className="mp-box-note">{note}</p> : <div role="list">{rows}</div>}
    </section>
  );
}

/** The four headline boxes; membership and labels are the catalogue's (AC-5.2). */
export default function HeadlineBoxes({ status, items, ctx }: Props) {
  const { entries } = useStore($catalogue);
  const differs = harnessDiffers(items);

  return (
    <section className="mp-boxes-section" aria-labelledby="mp-boxes-head">
      <div className="mp-section-head">
        <h2 id="mp-boxes-head">{BOXES_HEAD}</h2>
      </div>
      <div className="mp-boxes">
        {METRIC_BOXES.map((box, at) => {
          const note = box.groups.includes(CODE_GROUP) ? changeLine(status) : null;
          const rows = boxEntries(entries, box).map((entry) => {
            const value = runValue(items, entry.id);
            const why = entry.id === 'cost.harness' && differs ? gapMethod(entries, items) : null;
            return (
              <div
                key={entry.id}
                className="mp-box-row"
                role="listitem"
                data-testid={`mp-box-row-${entry.id}`}
              >
                <span className="mp-box-label">
                  <HintControl metricId={entry.id} showLabel />
                  {entry.id === 'cost.harness' && differs ? (
                    <details className="mp-differs">
                      <summary>{HARNESS_DIFFERS}</summary>
                      {why !== null ? <p>{why}</p> : null}
                    </details>
                  ) : null}
                </span>
                <span className="mp-box-value">
                  {value === null ? (
                    <MissingWord word={NOT_RECORDED} />
                  ) : (
                    <ValueCell
                      target={targetFor(value, ctx)}
                      word={pageMissing(value, ctx.selected ?? ctx.latest)}
                    />
                  )}
                </span>
              </div>
            );
          });
          return <Box key={box.title} box={box} slug={String(at)} rows={rows} note={note} />;
        })}
      </div>
    </section>
  );
}
