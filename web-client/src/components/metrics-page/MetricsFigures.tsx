import type { components } from '../../api/schema';
import type { RunDetailOut } from '../../lib/run/detail';
import { headlineFigures, progressFigure, waitingCount } from '../../lib/run/headline-figures';
import '../../styles/run-page.css';
import '../../styles/metrics-page.css';

type MetricValueOut = components['schemas']['MetricValueOut'];

interface Props {
  detail: RunDetailOut;
  /** `null` while the metrics read has not answered yet. */
  items: readonly MetricValueOut[] | null;
}

/** The run page's four figures as plain values: this page is where their links lead. */
export default function MetricsFigures({ detail, items }: Props) {
  const figures = headlineFigures(items, detail.run.budget_usd);
  const progress = progressFigure(detail);
  const costKey = figures.budgetText ? `cost · ${figures.budgetText}` : 'cost';

  return (
    <div className="rp-figs mp-figs" role="list" aria-label="Headline figures">
      <div className="rp-fig" role="listitem" data-testid="figure-cost">
        <span className="rp-fig-value">{figures.cost.text}</span>
        <div className="rp-fig-key">{costKey}</div>
        <div className="rp-fig-origin">
          {figures.origin}
          {figures.cost.partial ? ` · ${figures.cost.partial}` : null}
        </div>
      </div>
      <div className="rp-fig" role="listitem" data-testid="figure-duration">
        <span className="rp-fig-value">{figures.duration}</span>
        <div className="rp-fig-key">duration</div>
        <div className="rp-fig-origin">wall-clock</div>
      </div>
      <div className="rp-fig" role="listitem" data-testid="figure-progress">
        <span className="rp-fig-value">{progress.text}</span>
        <div className="rp-fig-key">{progress.noun}</div>
      </div>
      <div className="rp-fig" role="listitem" data-testid="figure-waiting">
        <span className="rp-fig-value">{waitingCount(detail)}</span>
        <div className="rp-fig-key">waiting on you</div>
        <div className="rp-fig-origin">this run</div>
      </div>
    </div>
  );
}
