import type { ReactElement } from 'react';

import { type Shown, type StateName, STATE_WORDS } from '../../lib/state-map';
import './state.css';

type Props = { shown: Shown; wordHidden?: boolean; size?: 'row' | 'block' };

const OUTLINE = { x: 1.5, y: 1.5, width: 7, height: 7, fill: 'none', strokeWidth: 1 } as const;

const MARKS: Record<StateName, ReactElement> = {
  running: <polygon points="1,1 9,5 1,9" fill="currentColor" />,
  waiting: <polygon points="5,0.5 9.5,5 5,9.5 0.5,5" fill="currentColor" />,
  failed: (
    <>
      <line x1="1.5" y1="1.5" x2="8.5" y2="8.5" strokeWidth="2.2" />
      <line x1="8.5" y1="1.5" x2="1.5" y2="8.5" strokeWidth="2.2" />
    </>
  ),
  done: <rect x="1" y="1" width="8" height="8" fill="currentColor" />,
  queued: <rect {...OUTLINE} />,
  cancelled: (
    <>
      <rect {...OUTLINE} />
      <line x1="1.5" y1="8.5" x2="8.5" y2="1.5" strokeWidth="1" />
    </>
  ),
  skipped: (
    <>
      <rect {...OUTLINE} />
      <line x1="3" y1="5" x2="7" y2="5" strokeWidth="1.5" />
    </>
  ),
  'to-come': <rect {...OUTLINE} strokeDasharray="2 1.5" />,
};

/** A state as word + drawn mark + its colour; a raw word shows alone, with no mark. */
export default function StateBadge({ shown, wordHidden = false, size = 'row' }: Props) {
  if (typeof shown !== 'string') {
    return (
      <span className="state" data-state="raw" data-size={size}>
        <span className="state-word">{shown.raw}</span>
      </span>
    );
  }

  const word = STATE_WORDS[shown];
  const side = size === 'block' ? 12 : 10;
  const naming = wordHidden
    ? { role: 'img', 'aria-label': word }
    : { 'aria-hidden': true as const };

  return (
    <span className="state" data-state={shown} data-size={size}>
      <svg
        className="state-mark"
        data-mark={shown}
        viewBox="0 0 10 10"
        width={side}
        height={side}
        stroke="currentColor"
        {...naming}
      >
        {MARKS[shown]}
      </svg>
      {wordHidden ? null : <span className="state-word">{word}</span>}
    </span>
  );
}
