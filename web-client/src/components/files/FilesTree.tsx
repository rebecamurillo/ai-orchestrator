/**
 * F1, the files tree at initiative or run scope (EXPERIENCE § 6.3; ARCHITECTURE.md § 5 Files
 * F1). Groups open on demand, the current epic open by default; a failed read replaces the
 * tree, never an empty list.
 */
import { useEffect, useState } from 'react';

import '../../styles/files.css';
import {
  applyFilters,
  currentEpicKey,
  filesReadFailedText,
  sections,
  workflowChips,
  type FilesFilter,
  type FilesScope,
} from '../../lib/files/tree';
import FilesFilters from './FilesFilters';
import FilesGroup from './FilesGroup';
import { useFilesSource } from './useFilesSource';

interface Props {
  scope: FilesScope;
  /** Feeds run scope's "Whole initiative ›" link only. */
  initiativeId?: string;
}

export default function FilesTree({ scope, initiativeId }: Props) {
  const { groups, failed, reload } = useFilesSource(scope);
  const [open, setOpen] = useState<Set<string> | null>(null);
  const [filter, setFilter] = useState<FilesFilter>({ workflow: 'all', kinds: [] });

  useEffect(() => {
    if (groups && open === null) {
      const current = currentEpicKey(groups);
      setOpen(new Set(current ? [current] : []));
    }
  }, [groups, open]);

  if (failed) {
    return (
      <p className="ft-failed" role="status">
        <span className="state state-rule" data-state="failed" aria-hidden="true" />
        <span>{filesReadFailedText(failed.status, failed.at)}</span>
        <button type="button" className="ft-read-again" onClick={reload}>
          Read again
        </button>
      </p>
    );
  }
  if (!groups || !open) return null;

  function toggle(key: string): void {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    setOpen(next);
  }

  return (
    <div className="ft">
      <FilesFilters
        scope={scope}
        chips={workflowChips(groups)}
        filter={filter}
        onChange={setFilter}
        initiativeId={initiativeId}
      />
      <div role="tree" aria-label="Files" className="ft-tree">
        {sections(applyFilters(groups, filter)).map((section) => (
          <section key={section.key} className="ft-section">
            {section.heading ? <h3 className="ft-section-head">{section.heading}</h3> : null}
            {section.groups.map((group) => (
              <FilesGroup
                key={group.key}
                group={group}
                scope={scope}
                open={open.has(group.key)}
                onToggle={() => toggle(group.key)}
              />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
