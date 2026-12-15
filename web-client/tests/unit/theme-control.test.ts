/**
 * The theme control's markup (EXPERIENCE § 2 Theme): a labelled group of three radios, System
 * checked in the server render — the binder corrects it on load.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeAll, expect, it } from 'vitest';

import ThemeControl from '../../src/components/ThemeControl.astro';

let html: string;

beforeAll(async () => {
  const container = await AstroContainer.create();
  html = await container.renderToString(ThemeControl);
});

it('is a fieldset whose legend is Theme', () => {
  expect(html).toMatch(/<fieldset[^>]*data-testid="theme-control"/);
  expect(html).toMatch(/<legend[^>]*>Theme<\/legend>/);
});

it('holds three theme radios, Light · Dark · System, in that order', () => {
  const radios = [...html.matchAll(/<input[^>]*type="radio"[^>]*>/g)].map((match) => match[0]);

  expect(radios).toHaveLength(3);
  for (const radio of radios) expect(radio).toContain('name="theme"');
  expect(radios.map((radio) => /value="([^"]+)"/.exec(radio)?.[1])).toEqual([
    'light',
    'dark',
    'system',
  ]);

  const labels = [...html.matchAll(/<label[^>]*>([\s\S]*?)<\/label>/g)].map((match) =>
    match[1]!.replace(/<[^>]+>/g, '').trim(),
  );
  expect(labels).toEqual(['Light', 'Dark', 'System']);
});

it('checks only System in the server render', () => {
  const checked = [...html.matchAll(/<input[^>]*\bchecked\b[^>]*>/g)].map((match) => match[0]);

  expect(checked).toHaveLength(1);
  expect(checked[0]).toContain('value="system"');
});

it('carries no inline style and no aria-current', () => {
  expect(html).not.toContain('style=');
  expect(html).not.toContain('aria-current');
});
