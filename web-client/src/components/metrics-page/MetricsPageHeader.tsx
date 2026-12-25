import { Fragment } from 'react';

import type { components } from '../../api/schema';
import { compareHref } from '../../lib/metrics/home';
import type { RunDetailOut } from '../../lib/run/detail';
import { metricsTitle } from '../../lib/run/metrics-page';
import { crumb } from '../../lib/run/run-header';
import { runState } from '../../lib/state-map';
import StateBadge from '../state/StateBadge';
import MetricsFigures from './MetricsFigures';
import MoreMenu, { type MoreMenuProps } from './MoreMenu';
import '../../styles/run-page.css';
import '../../styles/metrics-page.css';

type MetricValueOut = components['schemas']['MetricValueOut'];

interface Props {
  detail: RunDetailOut;
  items: readonly MetricValueOut[] | null;
  /** "calculation n · {date}", or "values so far · updated n s ago" during the run. */
  line: string;
  menu: MoreMenuProps;
  /** "calculation {v} does not exist" when the address asked for one the run lacks. */
  notice?: string | null;
}

export default function MetricsPageHeader({ detail, items, line, menu, notice = null }: Props) {
  const parts = crumb(detail);
  return (
    <header className="rp-head mp-head" data-testid="mp-head">
      <nav className="rp-crumb" aria-label="Breadcrumb">
        {parts.map((part, i) => (
          <Fragment key={part.href}>
            {i > 0 ? (
              <span className="rp-crumb-sep" aria-hidden="true">
                ›
              </span>
            ) : null}
            <a href={part.href}>{part.label}</a>
          </Fragment>
        ))}
        <span className="rp-crumb-sep" aria-hidden="true">
          ›
        </span>
        <span aria-current="page">metrics</span>
      </nav>
      <div className="mp-titlerow">
        <h1 className="mp-title">{metricsTitle(detail)}</h1>
        <StateBadge shown={runState(detail.run.status)} />
        <span className="mp-calc-line">{line}</span>
        <span className="mp-actions">
          <a className="rp-btn" href={compareHref([detail.run.id])}>
            Compare with another run
          </a>
          <MoreMenu {...menu} />
        </span>
      </div>
      {notice !== null ? (
        <p className="mp-notice" role="status" data-testid="mp-missing-version">
          {notice}
        </p>
      ) : null}
      <MetricsFigures detail={detail} items={items} />
    </header>
  );
}
