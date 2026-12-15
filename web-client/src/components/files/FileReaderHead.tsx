/**
 * The reader's head row (EXPERIENCE § 6.4): the address and "copy link" of the scope in use,
 * Rendered · Source (Diff · Source for a diff), download, and "⋯" whose menu holds Edit only
 * when the file can be edited now. At run scope the pane's own head shows the address, so
 * `address` is left out there.
 */
import { useState, type ReactNode } from 'react';

import type { ReaderMode } from './FileReader';

interface Props {
  address?: string;
  mode: ReaderMode;
  diff: boolean;
  onMode: (mode: ReaderMode) => void;
  onDownload?: () => void;
  onEdit?: () => void;
  extra?: ReactNode;
}

export function download(path: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = path.split('/').at(-1) ?? 'file';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function FileReaderHead({
  address,
  mode,
  diff,
  onMode,
  onDownload,
  onEdit,
  extra,
}: Props) {
  const [menu, setMenu] = useState(false);
  const modes: [ReaderMode, string][] = [
    ['rendered', diff ? 'Diff' : 'Rendered'],
    ['source', 'Source'],
  ];
  return (
    <span className="fr-head">
      {address !== undefined ? (
        <>
          <code className="fr-addr">{address}</code>
          <button
            type="button"
            className="rp-btn rp-btn-quiet rp-btn-sm"
            onClick={() => void navigator.clipboard?.writeText(location.origin + address)}
          >
            copy link
          </button>
        </>
      ) : null}
      <span className="rp-seg" role="group" aria-label="Show as">
        {modes.map(([key, word]) => (
          <button
            key={key}
            type="button"
            className="rp-btn rp-btn-sm"
            aria-pressed={mode === key}
            onClick={() => onMode(key)}
          >
            {word}
          </button>
        ))}
      </span>
      <button
        type="button"
        className="rp-btn rp-btn-quiet rp-btn-sm"
        disabled={onDownload === undefined}
        onClick={onDownload}
      >
        download
      </button>
      <span className="fr-more">
        <button
          type="button"
          className="rp-btn rp-btn-quiet rp-btn-sm"
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          ⋯
        </button>
        {menu ? (
          <span className="fr-menu" role="menu">
            {onEdit ? (
              <button
                type="button"
                role="menuitem"
                className="rp-btn rp-btn-quiet rp-btn-sm"
                onClick={() => {
                  setMenu(false);
                  onEdit();
                }}
              >
                Edit
              </button>
            ) : (
              'No action on this file.'
            )}
          </span>
        ) : null}
      </span>
      {extra}
    </span>
  );
}
