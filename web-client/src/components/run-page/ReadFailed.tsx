import { readFailedText, type ReadWhat } from '../../lib/run/read-failed';

interface Props {
  what: ReadWhat;
  status: number | null;
  at: Date;
  onReadAgain: () => void;
}

/** A read behind a tab failed after the page loaded: the tab says so and offers the read again. */
export default function ReadFailed({ what, status, at, onReadAgain }: Props) {
  return (
    <p className="rp-notice rp-read-failed" role="status">
      <span className="state state-rule rp-state-rule" data-state="failed" aria-hidden="true" />
      <span>{readFailedText(what, status, at)}</span>
      <button type="button" className="rp-read-again" onClick={onReadAgain}>
        Read again
      </button>
    </p>
  );
}
