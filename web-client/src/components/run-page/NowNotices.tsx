/**
 * Now's two notices about the request: the answer just sent (focused when it appears, so the
 * operator lands on what happened), and a note typed while the run waited that was never sent
 * because the run moved on — kept until dismissed.
 */
import { useEffect, useRef } from 'react';

import { dismissNote } from '../../stores/request-draft';

interface Props {
  sent: string | null;
  unsent: string;
}

export default function NowNotices({ sent, unsent }: Props) {
  const sentRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (sent !== null) sentRef.current?.focus();
  }, [sent]);

  return (
    <>
      {sent !== null ? (
        <p ref={sentRef} className="rp-notice" role="status" tabIndex={-1}>
          {sent}
        </p>
      ) : null}
      {unsent.trim() ? (
        <div className="rp-notice rp-unsent-note">
          <p>The run no longer waits on this request. Your note was not sent:</p>
          <blockquote>{unsent}</blockquote>
          <button type="button" className="rp-btn rp-btn-sm" onClick={dismissNote}>
            Dismiss
          </button>
        </div>
      ) : null}
    </>
  );
}
