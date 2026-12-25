/**
 * `src/components/state/StateBadge.tsx` and its Astro wrapper (orchestrator-ui-rebuild
 * story 2, AC3): each of the eight states as word + drawn mark + its own colour variable.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { getContainerRenderer } from '@astrojs/react';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import StateBadgeAstro from '../../src/components/state/StateBadge.astro';
import StateBadge from '../../src/components/state/StateBadge';
import type { StateName } from '../../src/lib/state-map';

const STATES = [
  ['running', 'running', 'var(--color-running)'],
  ['waiting', 'waiting on you', 'var(--color-waiting)'],
  ['failed', 'failed', 'var(--color-failed)'],
  ['done', 'done', 'var(--color-done)'],
  ['queued', 'queued', 'var(--color-idle)'],
  ['cancelled', 'cancelled', 'var(--color-idle)'],
  ['skipped', 'skipped', 'var(--color-idle)'],
  ['to-come', 'to come', 'var(--color-idle)'],
] as const satisfies readonly (readonly [StateName, string, string])[];

const THREE_LETTER = /\b(QUE|RUN|BLK|CHK|DON|ERR|CAN|SKP)\b/;
const CSS = readFileSync(
  fileURLToPath(new URL('../../src/components/state/state.css', import.meta.url)),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** `data-state` value → the `color` its rule in `state.css` sets. */
function stateColours(css: string): Map<string, string> {
  const colours = new Map<string, string>();
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const color = /(?<![\w-])color\s*:\s*([^;]+)/.exec(body!)?.[1]?.trim();
    if (!color) continue;
    for (const [, state] of selectors!.matchAll(/\[data-state=['"]([^'"]+)['"]\]/g)) {
      colours.set(state!, color);
    }
  }
  return colours;
}

const render = (props: Parameters<typeof StateBadge>[0]) =>
  renderToStaticMarkup(createElement(StateBadge, props));

describe.each(STATES)('state %s', (name, word, colour) => {
  const html = render({ shown: name });

  it('shows its word, its mark hidden from assistive tech, and its hook', () => {
    expect(html).toContain(`<span class="state-word">${word}</span>`);
    expect(html).toMatch(new RegExp(`<svg[^>]*data-mark="${name}"`));
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(html).toContain(`data-state="${name}"`);
    expect(html).toContain('width="10"');
  });

  it('is coloured by its own variable in state.css', () => {
    expect(stateColours(CSS).get(name)).toBe(colour);
  });

  it('names its mark when the word is hidden', () => {
    const hidden = render({ shown: name, wordHidden: true });

    expect(hidden).toMatch(/<svg[^>]*role="img"/);
    expect(hidden).toContain(`aria-label="${word}"`);
    expect(hidden).not.toContain('state-word');
    expect(hidden).not.toContain('aria-hidden');
  });

  it('draws larger in a block', () => {
    expect(render({ shown: name, size: 'block' })).toContain('width="12"');
  });

  it('never prints a three-letter engine word', () => {
    expect(html).not.toMatch(THREE_LETTER);
  });
});

it('draws a different mark for each state', () => {
  const marks = STATES.map(([name]) =>
    render({ shown: name }).replace(
      /data-(mark|state)="[^"]*"|<span class="state-word">[^<]*/g,
      '',
    ),
  );

  expect(new Set(marks).size).toBe(STATES.length);
});

it('names --color-done in exactly one rule, the done rule', () => {
  const rules = [...CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, , body]) =>
    body!.includes('--color-done'),
  );

  expect(rules).toHaveLength(1);
  expect(rules[0]![1]!.trim()).toBe(".state[data-state='done']");
});

it('draws in currentColor, with no inline style and no colour literal', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../../src/components/state/StateBadge.tsx', import.meta.url)),
    'utf8',
  );

  expect(source).not.toMatch(/token/i);
  expect(source).not.toMatch(/style=/);
  expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  expect(render({ shown: 'done' })).toContain('currentColor');
});

describe('the Astro wrapper', () => {
  it.each([STATES[0], STATES[1]])('renders the same markup for %s', async (name, word) => {
    const container = await AstroContainer.create({
      renderers: await loadRenderers([getContainerRenderer()]),
    });
    const html = await container.renderToString(StateBadgeAstro, { props: { shown: name } });

    expect(html).toContain(`data-state="${name}"`);
    expect(html).toContain(`data-mark="${name}"`);
    expect(html).toContain(word);
    expect(html).not.toContain('astro-island');
  });
});
