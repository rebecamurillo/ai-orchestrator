import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';

import '../../styles/run-page.css';

interface Props {
  runId: string;
  /** The "Cancel run…" button: focus goes back to it whenever the dialog closes. */
  opener: RefObject<HTMLButtonElement | null>;
  posting: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

const FOCUSABLE = 'button:not([disabled]), input, a[href]';

/** Cancelling is typed, never clicked through (EXPERIENCE § 4.8, BR-18). */
export default function CancelRunDialog({ runId, opener, posting, onConfirm, onClose }: Props) {
  const [typed, setTyped] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const matches = typed.trim() === runId;

  useEffect(() => {
    fieldRef.current?.focus();
    const returnTo = opener.current;
    return () => returnTo?.focus();
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const items = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="rp-dialog-backdrop">
      <div
        ref={dialogRef}
        className="rp-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rp-cancel-title"
        onKeyDown={onKeyDown}
      >
        <h2 id="rp-cancel-title" className="rp-dialog-title">
          Cancel run
        </h2>
        <p>{`Stops run ${runId}: running processes are stopped and its working copies removed.`}</p>
        <p>
          A branch it created and never pushed is deleted; a pushed branch stays. It cannot be
          resumed.
        </p>
        <label className="rp-dialog-field">
          <span>{`type ${runId} to confirm`}</span>
          <input
            ref={fieldRef}
            type="text"
            value={typed}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
        <div className="rp-dialog-actions">
          <button type="button" className="rp-btn" onClick={onClose}>
            Keep it
          </button>
          <button
            type="button"
            className="rp-btn rp-btn-danger"
            disabled={!matches || posting}
            onClick={onConfirm}
          >
            Cancel run
          </button>
        </div>
      </div>
    </div>
  );
}
