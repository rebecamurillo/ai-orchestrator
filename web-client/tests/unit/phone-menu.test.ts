// @vitest-environment jsdom
/** The phone top bar's Menu button (orchestrator-ui-rebuild 1-4, EXPERIENCE § 2 Phone). */
import { afterEach, beforeEach, expect, it } from 'vitest';

import { bindPhoneMenu } from '../../src/lib/shell/phone-menu';

let shell: HTMLElement;
let button: HTMLButtonElement;
let unbind: () => void;

beforeEach(() => {
  document.body.innerHTML =
    '<div class="shell"><button type="button" aria-expanded="false">Menu</button></div>';
  shell = document.querySelector<HTMLElement>('.shell')!;
  button = document.querySelector<HTMLButtonElement>('button')!;
  unbind = bindPhoneMenu(shell, button);
});

afterEach(() => {
  unbind();
  document.body.innerHTML = '';
});

const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

it('opens the rail on a click and closes it on the next', () => {
  button.click();
  expect(shell.getAttribute('data-menu')).toBe('open');
  expect(button.getAttribute('aria-expanded')).toBe('true');

  button.click();
  expect(shell.hasAttribute('data-menu')).toBe(false);
  expect(button.getAttribute('aria-expanded')).toBe('false');
});

it('closes on Esc and returns focus to the button', () => {
  button.click();
  document.body.focus();
  escape();

  expect(shell.hasAttribute('data-menu')).toBe(false);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(button);
});

it('ignores Esc while closed and other keys while open', () => {
  escape();
  expect(document.activeElement).not.toBe(button);

  button.click();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  expect(shell.getAttribute('data-menu')).toBe('open');
});

it('is a no-op on a missing element', () => {
  expect(() => bindPhoneMenu(null, button)()).not.toThrow();
  expect(() => bindPhoneMenu(shell, null)()).not.toThrow();
});

it('stops listening once unbound', () => {
  unbind();
  button.click();
  expect(shell.hasAttribute('data-menu')).toBe(false);

  shell.setAttribute('data-menu', 'open');
  escape();
  expect(shell.getAttribute('data-menu')).toBe('open');
});
