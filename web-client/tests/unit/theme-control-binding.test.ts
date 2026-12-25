// @vitest-environment jsdom
/**
 * The binder between the theme radios and the prefs store: the store drives `checked`, a
 * radio change drives the store, and unbinding stops both directions.
 */
import { afterEach, beforeEach, expect, it } from 'vitest';

import { bindThemeControl } from '../../src/lib/theme-control';
import { $theme, setTheme } from '../../src/stores/prefs';

let root: HTMLElement;

function radio(value: string): HTMLInputElement {
  return root.querySelector<HTMLInputElement>(`input[value="${value}"]`)!;
}

function choose(value: string): void {
  radio(value).checked = true;
  radio(value).dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  $theme.set('system');
  document.body.innerHTML = `
    <fieldset data-testid="theme-control">
      <legend>Theme</legend>
      <label><input type="radio" name="theme" value="light" /> Light</label>
      <label><input type="radio" name="theme" value="dark" /> Dark</label>
      <label><input type="radio" name="theme" value="system" checked /> System</label>
    </fieldset>`;
  root = document.querySelector('fieldset')!;
});

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

it('checks the radio that matches $theme, and follows it', () => {
  $theme.set('dark');
  const unbind = bindThemeControl(root);

  expect(radio('dark').checked).toBe(true);
  expect(radio('system').checked).toBe(false);

  setTheme('light');
  expect(radio('light').checked).toBe(true);
  expect(radio('dark').checked).toBe(false);
  unbind();
});

it('a radio change sets the theme, the storage and data-theme', () => {
  const unbind = bindThemeControl(root);

  choose('light');

  expect($theme.get()).toBe('light');
  expect(localStorage.getItem('orch.theme')).toBe('light');
  expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  unbind();
});

it('ignores a radio whose value is not a theme', () => {
  root.insertAdjacentHTML(
    'beforeend',
    '<label><input type="radio" name="theme" value="blue" /> Blue</label>',
  );
  const unbind = bindThemeControl(root);

  choose('blue');

  expect($theme.get()).toBe('system');
  expect(localStorage.getItem('orch.theme')).toBeNull();
  unbind();
});

it('unbinding stops both directions', () => {
  const unbind = bindThemeControl(root);
  unbind();

  setTheme('dark');
  expect(radio('dark').checked).toBe(false);

  choose('light');
  expect($theme.get()).toBe('dark');
});

it('does nothing on a null root', () => {
  expect(() => bindThemeControl(null)()).not.toThrow();
});
