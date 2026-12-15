import { useEffect, type RefObject } from 'react';

import { noMatchText, searchFootText } from '../../lib/files/search';
import type { FilesScope } from '../../lib/files/tree';
import { takePendingSearch } from '../../stores/files-search';

interface Props {
  scope: FilesScope;
  value: string;
  onChange: (value: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  disabled?: boolean;
}

/** The files tree's search field (EXPERIENCE § 6.3 Search); takes a pending `/` on mount, also
 * when disabled, so a spent `/` never lingers for a later mount. */
export default function FilesSearch({ scope, value, onChange, inputRef, disabled }: Props) {
  useEffect(() => {
    if (takePendingSearch()) inputRef.current?.focus();
  }, [inputRef]);

  return (
    <input
      ref={inputRef}
      type="search"
      className="ft-search"
      data-files-search=""
      aria-label="Find a file"
      placeholder={
        scope.kind === 'initiative'
          ? 'Find a file in this initiative (3.4)…'
          : 'Find a file of this run (3.4)…'
      }
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

interface FootProps {
  query: string;
  shown: number;
  groups: number;
  onClear: () => void;
}

/** "{n} shown · names and titles", or the no-match line and its clear. */
export function FilesSearchFoot({ query, shown, groups, onClear }: FootProps) {
  if (query.trim() === '') return null;
  if (shown === 0 && groups === 0) {
    return (
      <p className="ft-foot" role="status">
        <span>{noMatchText(query.trim())}</span>{' '}
        <button type="button" className="ft-clear" onClick={onClear}>
          clear
        </button>
      </p>
    );
  }
  return (
    <p className="ft-foot" role="status">
      {searchFootText(shown)}
    </p>
  );
}
