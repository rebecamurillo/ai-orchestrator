import type { FilesFilter, FilesScope, KindFilter } from '../../lib/files/tree';

interface Props {
  scope: FilesScope;
  chips: { key: string; label: string }[];
  filter: FilesFilter;
  onChange: (next: FilesFilter) => void;
  initiativeId?: string;
  /** Run scope: the diagram focus in force, named on its own pressed chip. */
  focusLabel?: string | null;
  onClearFocus?: () => void;
}

const KINDS: [KindFilter, string][] = [
  ['planning', 'Planning'],
  ['specs', 'Specs'],
  ['stories', 'Stories'],
  ['retros', 'Retros'],
];

/** The filter rows: workflow chips (exclusive) and kind chips (union) at initiative scope; run scope links out. */
export default function FilesFilters({
  scope,
  chips,
  filter,
  onChange,
  initiativeId,
  focusLabel = null,
  onClearFocus,
}: Props) {
  if (scope.kind === 'run') {
    return (
      <div className="ft-filters">
        <button
          type="button"
          className="ft-chip"
          aria-pressed={focusLabel === null}
          onClick={onClearFocus}
        >
          This run
        </button>
        {focusLabel !== null ? (
          <button type="button" className="ft-chip" data-testid="ft-focus" aria-pressed="true">
            {focusLabel}
          </button>
        ) : null}
        {initiativeId ? (
          <a className="ft-chip" href={`/initiatives/${initiativeId}/files`}>
            Whole initiative ›
          </a>
        ) : null}
      </div>
    );
  }
  const toggleKind = (kind: KindFilter) =>
    onChange({
      ...filter,
      kinds: filter.kinds.includes(kind)
        ? filter.kinds.filter((k) => k !== kind)
        : [...filter.kinds, kind],
    });

  return (
    <div className="ft-filters">
      <div className="ft-chip-row">
        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            className="ft-chip"
            aria-pressed={filter.workflow === chip.key}
            onClick={() => onChange({ ...filter, workflow: chip.key })}
          >
            {chip.label}
          </button>
        ))}
      </div>
      <div className="ft-chip-row">
        {KINDS.map(([kind, label]) => (
          <button
            key={kind}
            type="button"
            className="ft-chip"
            aria-pressed={filter.kinds.includes(kind)}
            onClick={() => toggleKind(kind)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
