import type { components } from '../../api/schema';
import type { RunDetailOut } from '../../lib/run/detail';
import {
  headlineFigures,
  metricsHref,
  progressFigure,
  waitingCount,
} from '../../lib/run/headline-figures';
import '../../styles/run-page.css';

type MetricValueOut = components['schemas']['MetricValueOut'];

interface Props {
  runId: string;
  detail: RunDetailOut;
  /** `null` while the metrics read has not answered yet. */
  items: readonly MetricValueOut[] | null;
}

export default function HeadlineFigures({ runId, detail, items }: Props) {
  const figures = headlineFigures(items, detail.run.budget_usd);
  const progress = progressFigure(detail);
  const href = metricsHref(runId);
  const costKey = figures.budgetText ? `cost · ${figures.budgetText}` : 'cost';

  return (
    <div className="rp-figs" role="list" aria-label="Headline figures">
      <div className="rp-fig" role="listitem" data-testid="figure-cost">
        <a className="rp-fig-value" href={href}>
          {figures.cost.text}
        </a>
        <div className="rp-fig-key">{costKey}</div>
        <div className="rp-fig-origin">
          {figures.origin}
          {figures.cost.partial ? ` · ${figures.cost.partial}` : null}
        </div>
      </div>
      <div className="rp-fig" role="listitem" data-testid="figure-duration">
        <a className="rp-fig-value" href={href}>
          {figures.duration}
        </a>
        <div className="rp-fig-key">duration</div>
        <div className="rp-fig-origin">wall-clock</div>
      </div>
      <div className="rp-fig" role="listitem" data-testid="figure-progress">
        <a className="rp-fig-value" href={href}>
          {progress.text}
        </a>
        <div className="rp-fig-key">{progress.noun}</div>
      </div>
      <div className="rp-fig" role="listitem" data-testid="figure-waiting">
        <a className="rp-fig-value" href={href}>
          {waitingCount(detail)}
        </a>
        <div className="rp-fig-key">waiting on you</div>
        <div className="rp-fig-origin">this run</div>
      </div>
      <a className="rp-figs-more" href={href}>
        All metrics ›
      </a>
    </div>
  );
}
