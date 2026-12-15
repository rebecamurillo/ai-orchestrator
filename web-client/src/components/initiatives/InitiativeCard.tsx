/** One initiative: the whole card is a single link to its page. Nothing is derived here. */
import { AGED_THRESHOLD_S, ageText } from '../../lib/board/format';
import { ageSecondsSince, type InitiativeRow } from '../../lib/initiatives/format';
import { initiativeState } from '../../lib/state-map';
import StateBadge from '../state/StateBadge';
import Tag from './Tag';
import WorkflowFoot from './WorkflowFoot';

interface Props {
  item: InitiativeRow;
  nowMs: number;
}

export default function InitiativeCard({ item, nowMs }: Props) {
  const ageSeconds = ageSecondsSince(item.updated_at, nowMs);
  const blocked = item.status === 'waiting for her';
  const aged = blocked && ageSeconds > AGED_THRESHOLD_S;
  return (
    <a
      className="ini-card"
      data-testid={`initiatives-card-${item.slug}`}
      href={`/initiatives/${item.id}`}
      draggable={false}
      data-left-rule={blocked ? 'needs-you' : undefined}
    >
      <span className="ini-card-head">
        <StateBadge shown={initiativeState(item.status)} />
        <span className="ini-card-age" data-signal={aged ? 'needs-you' : undefined}>
          {ageText(ageSeconds)}
        </span>
      </span>
      <span className="ini-card-name">{item.name}</span>
      <span className="ini-card-tags">
        <Tag label="project" value={item.project_name} />
        {item.repo_tag.map((repo) => (
          <Tag key={repo} label="repo" value={repo} />
        ))}
      </span>
      <span className="ini-card-line" data-signal={blocked ? 'needs-you' : undefined}>
        {item.line}
      </span>
      <span className="ini-card-progress">{item.progress}</span>
      <WorkflowFoot workflows={item.workflows} current={item.workflow} />
    </a>
  );
}
