/**
 * The Board's last successfully-fetched read model (SPEC CAP-14). `Board.tsx` is the one
 * writer: its own filtered read, or on `/` with no project the shell's shared read
 * (`stores/shell.ts` `$shellBoard`).
 *
 * `null` until the first successful fetch — never a synthetic empty `BoardOut`, so a
 * subscriber can tell "nothing fetched yet" from "fetched, and it was empty".
 */
import { atom } from 'nanostores';

import type { components } from '../api/schema';

export type BoardOut = components['schemas']['BoardOut'];

export const $board = atom<BoardOut | null>(null);

export function setBoard(data: BoardOut): void {
  $board.set(data);
}

/** Back to "nothing fetched yet" — the reset a test suite needs between cases (`template-
 * validation.ts`'s own `resetTemplateValidation` is the precedent). */
export function clearBoard(): void {
  $board.set(null);
}
