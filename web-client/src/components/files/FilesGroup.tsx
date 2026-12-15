import { useState } from 'react';

import type { NamedFile } from '../../lib/files/names';
import { fileHref, type FilesGroup as Group, type FilesScope } from '../../lib/files/tree';

interface Props {
  group: Group;
  scope: FilesScope;
  open: boolean;
  onToggle: () => void;
}

/** One group of the files tree: its toggle and count, its files, the Mockups and working-file folds. */
export default function FilesGroup({ group, scope, open, onToggle }: Props) {
  const [showWorking, setShowWorking] = useState(false);
  const [showMockups, setShowMockups] = useState(false);
  const link = (file: NamedFile) => (
    <li key={file.path} className="ft-file">
      <a href={fileHref(scope, file.path)}>{file.name}</a>
    </li>
  );
  const n = group.working.length;

  return (
    <div role="group" aria-label={group.label} className="ft-group">
      <button type="button" className="ft-group-toggle" aria-expanded={open} onClick={onToggle}>
        <span className="ft-group-label">{group.label}</span>
        <span className="ft-group-count">{group.count} files</span>
      </button>
      {open ? (
        <ul className="ft-files">
          {group.files.slice(0, group.mockupsAt).map(link)}
          {group.mockups.length > 0 ? (
            <li className="ft-fold">
              <button
                type="button"
                className="ft-fold-toggle"
                aria-expanded={showMockups}
                onClick={() => setShowMockups(!showMockups)}
              >
                Mockups ({group.mockups.length})
              </button>
              {showMockups ? <ul className="ft-files">{group.mockups.map(link)}</ul> : null}
            </li>
          ) : null}
          {group.files.slice(group.mockupsAt).map(link)}
          {n > 0 ? (
            <li className="ft-fold">
              <button
                type="button"
                className="ft-fold-toggle ft-working-toggle"
                aria-expanded={showWorking}
                onClick={() => setShowWorking(!showWorking)}
              >
                {showWorking
                  ? `hide agent working files (${n})`
                  : `agent working files (${n}) — show`}
              </button>
              {showWorking ? (
                <ul className="ft-files ft-working">{group.working.map(link)}</ul>
              ) : null}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
