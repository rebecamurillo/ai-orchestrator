import { useEffect, useRef } from 'react';

import '../../styles/run-page.css';

interface Props {
  onClose: () => void;
}

const KEYS: readonly [string, string][] = [
  ['/', 'focuses the file search of the scope you are in'],
  ['[', 'hides or shows the left pane'],
  [']', 'hides or shows the right pane'],
  ['\\', 'both panes'],
  ['← →', 'moves between tabs of a tab list'],
  ['Esc', 'closes a popover'],
  ['?', 'lists these keys'],
];

/** The `?` list (EXPERIENCE § 11); keys act only when focus is not in a text field. */
export default function KeysHelp({ onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const returnTo = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => returnTo?.focus?.();
  }, []);

  return (
    <div ref={ref} className="rp-popover rp-keys" role="dialog" aria-label="Keyboard" tabIndex={-1}>
      <table className="rp-details-table">
        <tbody>
          {KEYS.map(([key, does]) => (
            <tr key={key}>
              <th scope="row">
                <kbd>{key}</kbd>
              </th>
              <td>{does}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="rp-keys-note">Keys act only when focus is not in a text field.</p>
      <button type="button" className="rp-btn rp-btn-sm" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
