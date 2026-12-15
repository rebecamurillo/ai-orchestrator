// @vitest-environment jsdom
/**
 * The run page's key module (orchestrator-ui-rebuild 2-2, AC5; EXPERIENCE § 11): keys act
 * only outside text fields, `[ ] \` move the panes with the mockup's semantics, ← → wrap.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  bindRunKeys,
  isTextField,
  keyAction,
  nextPanes,
  rovingIndex,
} from '../../src/lib/run/keys';
import { $panes, setPanes } from '../../src/stores/prefs';

function press(key: string, target: EventTarget | null, mods: Partial<KeyboardEventInit> = {}) {
  return keyAction({
    key,
    target,
    metaKey: mods.metaKey ?? false,
    ctrlKey: mods.ctrlKey ?? false,
    altKey: mods.altKey ?? false,
  });
}

function field(html: string): HTMLElement {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  document.body.append(holder);
  return holder.firstElementChild as HTMLElement;
}

beforeEach(() => {
  localStorage.clear();
  $panes.set('both');
});

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('keyAction', () => {
  it('maps the four keys and Escape outside a text field', () => {
    expect(press('[', document.body)).toBe('left');
    expect(press(']', document.body)).toBe('right');
    expect(press('\\', document.body)).toBe('both');
    expect(press('?', document.body, { shiftKey: true })).toBe('help');
    expect(press('Escape', document.body)).toBe('escape');
    expect(press('a', document.body)).toBeNull();
    expect(press('toString', document.body)).toBeNull();
  });

  it.each([
    ['input', '<input type="text">'],
    ['input with no type', '<input>'],
    ['search input', '<input type="search">'],
    ['textarea', '<textarea></textarea>'],
    ['select', '<select><option>a</option></select>'],
    ['contenteditable', '<div contenteditable="true"></div>'],
  ])('is null for `[` typed in a %s', (_name, html) => {
    const target = field(html);
    // jsdom does not implement `isContentEditable`
    if (target.hasAttribute('contenteditable')) {
      Object.defineProperty(target, 'isContentEditable', { value: true });
    }
    expect(isTextField(target)).toBe(true);
    expect(press('[', target)).toBeNull();
  });

  it('acts on a checkbox or a button, which are not text fields', () => {
    expect(press('[', field('<input type="checkbox">'))).toBe('left');
    expect(press('[', field('<button>x</button>'))).toBe('left');
    expect(isTextField(null)).toBe(false);
  });

  it('ignores a key held with Ctrl, Alt or Meta', () => {
    expect(press('[', document.body, { ctrlKey: true })).toBeNull();
    expect(press('[', document.body, { altKey: true })).toBeNull();
    expect(press('[', document.body, { metaKey: true })).toBeNull();
  });
});

describe('nextPanes', () => {
  it.each([
    ['both', 'left', 'right'],
    ['right', 'left', 'both'],
    ['left', 'left', 'right'],
    ['both', 'right', 'left'],
    ['left', 'right', 'both'],
    ['right', 'right', 'left'],
    ['left', 'both', 'both'],
    ['right', 'both', 'both'],
    ['both', 'both', 'both'],
  ] as const)('%s + %s → %s', (current, action, next) => {
    expect(nextPanes(current, action)).toBe(next);
  });
});

describe('rovingIndex', () => {
  it('wraps at both ends and ignores other keys', () => {
    expect(rovingIndex(0, 'ArrowRight', 5)).toBe(1);
    expect(rovingIndex(4, 'ArrowRight', 5)).toBe(0);
    expect(rovingIndex(0, 'ArrowLeft', 5)).toBe(4);
    expect(rovingIndex(2, 'Home', 5)).toBe(2);
    expect(rovingIndex(2, 'ArrowRight', 0)).toBe(2);
  });
});

describe('bindRunKeys', () => {
  it('leaves the panes where they are for a bracket typed in a focused input', () => {
    const left = vi.fn(() => setPanes('right'));
    const stop = bindRunKeys({ left });
    const input = field('<input type="text">') as HTMLInputElement;
    input.focus();

    const event = new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true });
    input.dispatchEvent(event);

    expect(left).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect($panes.get()).toBe('both');
    stop();
  });

  it('runs the handler outside a text field and stops after removal', () => {
    const left = vi.fn();
    const stop = bindRunKeys({ left });
    const first = new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true });
    document.body.dispatchEvent(first);
    expect(left).toHaveBeenCalledTimes(1);
    expect(first.defaultPrevented).toBe(true);

    stop();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true }));
    expect(left).toHaveBeenCalledTimes(1);
  });

  it('passes Escape on without preventing it, and skips a key with no handler', () => {
    const escape = vi.fn();
    const stop = bindRunKeys({ escape });
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    expect(escape).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(false);

    const bracket = new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true });
    document.body.dispatchEvent(bracket);
    expect(bracket.defaultPrevented).toBe(false);
    stop();
  });
});
