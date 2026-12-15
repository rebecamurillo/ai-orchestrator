/** Findings: one stored SARIF report per repository and tool, each at its own anchor (AC-5.4). */
import type { components } from '../../api/schema';
import {
  FINDINGS_HEAD,
  FINDINGS_SUB,
  NO_SARIF,
  findingAnchor,
  findingSources,
} from '../../lib/run/metrics-depth';
import FindingsList from '../metrics/FindingsList';

type AnalysisOut = components['schemas']['AnalysisOut'];

interface Props {
  runId: string;
  analyses: readonly AnalysisOut[];
}

export default function FindingsBlock({ runId, analyses }: Props) {
  const sources = findingSources(analyses, runId);
  return (
    <section id="findings" className="mp-depth-block" aria-labelledby="mp-findings-head">
      <div className="mp-section-head">
        <h2 id="mp-findings-head">{FINDINGS_HEAD}</h2>
        <span className="mp-sub">{FINDINGS_SUB}</span>
      </div>
      {sources.length === 0 ? (
        <p className="mp-box-note">{NO_SARIF}</p>
      ) : (
        <div className="mp-depth-grid">
          {sources.map((source) => (
            <section
              key={`${source.tool}-${source.analysisId}`}
              id={findingAnchor(source.tool, source.repository)}
              className="mp-box"
              aria-label={`${source.tool} · ${source.repository}`}
            >
              <header className="mp-box-head">
                <h3>{`${source.tool} · ${source.repository}`}</h3>
              </header>
              <div className="mp-scroll">
                <FindingsList source={source} />
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
