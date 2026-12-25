import '../styles/kind-chip.css';

// No API type records a kind yet (ARCH-2); the union lives here until slice 2 records one.
export type Kind = 'spec-and-build' | 'fix' | 'feature' | 'content';

const KIND_NAMES: Record<Kind, string> = {
  'spec-and-build': 'Spec and build',
  fix: 'Fix',
  feature: 'Feature',
  content: 'Content',
};

export default function KindChip({ kind }: { kind?: Kind | null }) {
  if (kind == null) return null;
  return (
    <span className="kind-chip" data-kind={kind}>
      {KIND_NAMES[kind]}
    </span>
  );
}
