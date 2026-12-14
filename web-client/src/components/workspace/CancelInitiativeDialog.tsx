import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';

import { api } from '../../api/client';
import { cancelLines } from '../../lib/initiative/actions';
import type { InitiativeDetail } from '../../lib/initiative/page';
import { forceTick } from '../../stores/poll';
import '../../styles/run-page.css';

interface Props {
  detail: InitiativeDetail;
  /** The "Cancel initiative…" button: focus goes back to it whenever the dialog closes. */
  opener: RefObject<HTMLButtonElement | null>;
  onClose(): void;
}

const FOCUSABLE = 'button:not([disabled]), input, a[href]';

/** Cancelling is typed, never clicked through (EXPERIENCE § 4.8, BR-18). */
export default function CancelInitiativeDialog({ detail, opener, onClose }: Props) {
  const [typed, setTyped] = useState('');
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const matches = typed.trim() === detail.slug;

  useEffect(() => {
    fieldRef.current?.focus();
    const returnTo = opener.current;
    return () => returnTo?.focus();
  }, []);

  async function confirm(): Promise<void> {
    if (posting || !matches) return;
    setPosting(true);
    try {
      const { error: problem } = await api.POST('/initiatives/{initiative_id}/cancel', {
        params: { path: { initiative_id: detail.id } },
      });
      if (problem) {
        const p = problem as { detail?: string; title?: string };
        setError(p.detail ?? p.title ?? 'The initiative was not cancelled.');
        setPosting(false);
        return;
      }
      onClose();
      forceTick();
    } catch {
      setError('The initiative was not cancelled.');
      setPosting(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!posting) onClose();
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
        aria-labelledby="ws-cancel-title"
        onKeyDown={onKeyDown}
      >
        <h2 id="ws-cancel-title" className="rp-dialog-title">
          Cancel initiative
        </h2>
        <ul>
          {cancelLines(detail).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <label className="rp-dialog-field">
          <span>{`type ${detail.slug} to confirm`}</span>
          <input
            ref={fieldRef}
            type="text"
            value={typed}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
        {error ? <p role="alert">{error}</p> : null}
        <div className="rp-dialog-actions">
          <button type="button" className="rp-btn" disabled={posting} onClick={onClose}>
            Keep it
          </button>
          <button
            type="button"
            className="rp-btn rp-btn-danger"
            data-testid="ini-cancel-confirm"
            disabled={!matches || posting}
            onClick={() => void confirm()}
          >
            Cancel initiative
          </button>
        </div>
      </div>
    </div>
  );
}
