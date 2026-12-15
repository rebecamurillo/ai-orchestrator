/**
 * The run page's one key module (ARCHITECTURE.md § 5 Keyboard; EXPERIENCE § 11). Keys act
 * only when focus is not in a text field, so a bracket typed into the answer box stays a
 * bracket. Escape is handed on and never `preventDefault`ed: the step drawer and the Details
 * popover close themselves on it too.
 */
import type { Panes } from '../../stores/prefs';

export type KeyAction = 'left' | 'right' | 'both' | 'help' | 'escape' | 'search';

export interface KeyInput {
  key: string;
  target: EventTarget | null;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}

const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

export function isTextField(target: EventTarget | null): boolean {
  if (target === null || typeof target !== 'object') return false;
  const element = target as HTMLElement;
  if (element.isContentEditable) return true;
  const tag = typeof element.tagName === 'string' ? element.tagName.toLowerCase() : '';
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag !== 'input') return false;
  const type = ((element as HTMLInputElement).type || 'text').toLowerCase();
  return !NON_TEXT_INPUTS.has(type);
}

const ACTIONS: Record<string, KeyAction> = {
  '[': 'left',
  ']': 'right',
  '\\': 'both',
  '?': 'help',
  '/': 'search',
  Escape: 'escape',
};

export function keyAction(e: KeyInput): KeyAction | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (isTextField(e.target)) return null;
  return Object.hasOwn(ACTIONS, e.key) ? ACTIONS[e.key] : null;
}

/** The mockup's semantics: `[` toggles the left pane, `]` the right one, `\` shows both. */
export function nextPanes(current: Panes, action: 'left' | 'right' | 'both'): Panes {
  if (action === 'both') return 'both';
  if (action === 'left') return current === 'right' ? 'both' : 'right';
  return current === 'left' ? 'both' : 'left';
}

/** ← → across a tab list, wrapping at both ends; any other key leaves the index. */
export function rovingIndex(current: number, key: string, count: number): number {
  if (count <= 0) return current;
  if (key === 'ArrowRight') return (current + 1) % count;
  if (key === 'ArrowLeft') return (current - 1 + count) % count;
  return current;
}

export type KeyHandlers = Partial<Record<KeyAction, () => void>>;

export function bindRunKeys(handlers: KeyHandlers, doc: Document = document): () => void {
  const onKey = (event: KeyboardEvent): void => {
    const action = keyAction(event);
    if (action === null) return;
    const handler = handlers[action];
    if (handler === undefined) return;
    if (action !== 'escape') event.preventDefault();
    handler();
  };
  doc.addEventListener('keydown', onKey);
  return () => doc.removeEventListener('keydown', onKey);
}
