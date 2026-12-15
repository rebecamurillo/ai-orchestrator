/**
 * `src/components/KindChip.tsx` (orchestrator-ui-rebuild story 2, AC4; ARCH-2): the four
 * kind names, nothing without a kind, and mounted on no page in slice 1.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import KindChip, { type Kind } from '../../src/components/KindChip';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

describe.each([
  ['spec-and-build', 'Spec and build'],
  ['fix', 'Fix'],
  ['feature', 'Feature'],
  ['content', 'Content'],
] as const satisfies readonly (readonly [Kind, string])[])('kind %s', (kind, name) => {
  it(`shows "${name}"`, () => {
    expect(renderToStaticMarkup(createElement(KindChip, { kind }))).toBe(
      `<span class="kind-chip" data-kind="${kind}">${name}</span>`,
    );
  });
});

it.each([undefined, null])('renders nothing for %s', (kind) => {
  expect(renderToStaticMarkup(createElement(KindChip, { kind }))).toBe('');
});

function sourcesUnder(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourcesUnder(path);
    return ['.astro', '.ts', '.tsx'].some((extension) => entry.name.endsWith(extension))
      ? [path]
      : [];
  });
}

it('is mounted nowhere in slice 1', () => {
  const files = ['pages', 'layouts', 'islands', 'components']
    .flatMap((root) => sourcesUnder(join(SRC, root)))
    .map((path) => ({ path: `src/${path.slice(SRC.length)}`, source: readFileSync(path, 'utf8') }));

  expect(files.length).toBeGreaterThan(10);
  expect(
    files
      .filter((file) => file.path !== 'src/components/KindChip.tsx')
      .filter((file) => /KindChip/.test(file.source))
      .map((file) => file.path),
  ).toEqual([]);
});
