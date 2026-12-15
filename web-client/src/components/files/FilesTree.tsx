/**
 * F1, the files tree at initiative or run scope (EXPERIENCE § 6.3; ARCHITECTURE.md § 5 Files
 * F1). Groups open on demand, the current epic open by default; a failed read replaces the
 * tree, never an empty list.
 */
import { useEffect, useRef, useState } from 'react';

import '../../styles/files.css';
import { focusGroups, nodeFocusOf } from '../../lib/files/focus';
import { normaliseQuery, searchGroups } from '../../lib/files/search';
import { bindRunKeys } from '../../lib/run/keys';
import { openFilesSearch, takePendingSearch } from '../../stores/files-search';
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
import FilesSearch, { FilesSearchFoot } from './FilesSearch';
import { useFilesSource } from './useFilesSource';

interface Props {
  scope: FilesScope;
  /** Feeds run scope's "Whole initiative ›" link only. */
  initiativeId?: string;
  /** Run scope: the diagram node path (`epics[1].stories[0]`) whose files alone are listed. */
  focus?: string | null;
  onClearFocus?: () => void;
  onOpen?: (path: string) => void;
}

export default function FilesTree({
  scope,
  initiativeId,
  focus = null,
  onClearFocus,
  onOpen,
}: Props) {
  const { groups, epics, failed, reload } = useFilesSource(scope);
  const [open, setOpen] = useState<Set<string> | null>(null);
  const [filter, setFilter] = useState<FilesFilter>({ workflow: 'all', kinds: [] });
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const loaded = groups !== null && open !== null && !failed;

  useEffect(() => {
    if (groups && open === null) {
      const current = currentEpicKey(groups);
      setOpen(new Set(current ? [current] : []));
    }
  }, [groups, open]);

  // the run page binds `/` once for the whole page; elsewhere the tree binds its own
  useEffect(() => {
    if (!loaded || rootRef.current?.closest('.rp-panes')) return undefined;
    return bindRunKeys({ search: () => openFilesSearch() });
  }, [loaded]);

  // a `/` that met a failed read is spent: a later Read again must not take focus for it
  useEffect(() => {
    if (failed) takePendingSearch();
  }, [failed]);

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

  function clear(): void {
    setQuery('');
    searchRef.current?.focus();
  }

  const focused =
    scope.kind === 'run' && epics ? focusGroups(groups, epics, nodeFocusOf(focus)) : null;
  const q = normaliseQuery(query);
  const found = searchGroups(applyFilters(focused?.groups ?? groups, filter), q);

  return (
    <div className="ft" ref={rootRef}>
      <FilesSearch scope={scope} value={query} onChange={setQuery} inputRef={searchRef} />
      <FilesFilters
        scope={scope}
        chips={workflowChips(groups)}
        filter={filter}
        onChange={setFilter}
        initiativeId={initiativeId}
        focusLabel={focused?.label ?? null}
        onClearFocus={onClearFocus}
      />
      <div role="tree" aria-label="Files" className="ft-tree">
        {sections(found.groups).map((section) => (
          <section key={section.key} className="ft-section">
            {section.heading ? <h3 className="ft-section-head">{section.heading}</h3> : null}
            {section.groups.map((group) => (
              <FilesGroup
                key={group.key}
                group={group}
                scope={scope}
                open={q !== '' || focused !== null || open.has(group.key)}
                query={q}
                onToggle={() => toggle(group.key)}
                onOpen={onOpen}
              />
            ))}
          </section>
        ))}
      </div>
      <FilesSearchFoot
        query={query}
        shown={found.shown}
        groups={found.groups.length}
        onClear={clear}
      />
    </div>
  );
}
