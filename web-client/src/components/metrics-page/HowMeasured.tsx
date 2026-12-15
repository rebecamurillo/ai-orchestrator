/** How these were measured: repositories, base → head, tools, rule pack, dates, calculation. */
import type { components } from '../../api/schema';
import { MEASURED_HEAD, measuredLines } from '../../lib/run/metrics-depth';

type AnalysisOut = components['schemas']['AnalysisOut'];
type ResultVersionOut = components['schemas']['ResultVersionOut'];

interface Props {
  analyses: readonly AnalysisOut[];
  versions: readonly ResultVersionOut[];
  shown: number | null;
}

export default function HowMeasured({ analyses, versions, shown }: Props) {
  return (
    <section
      className="mp-depth-block"
      aria-labelledby="mp-measured-head"
      data-testid="mp-measured"
    >
      <div className="mp-section-head">
        <h2 id="mp-measured-head">{MEASURED_HEAD}</h2>
      </div>
      <div className="mp-box mp-measured">
        {measuredLines(analyses, versions, shown).map((line, at) => (
          <div key={at}>{line}</div>
        ))}
      </div>
    </section>
  );
}
