/**
 * Colours live in one place: `src/styles/garden.css` defines the DESIGN.md tokens as CSS
 * variables, day under `:root` and night under `prefers-color-scheme: dark`, and no other file
 * under `src/` spells a hex colour.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const GARDEN_CSS = join(SRC, 'styles', 'garden.css');
const HEX = /#[0-9a-fA-F]{3,8}\b/;

// Copied literally from the hub's initiatives/orchestrator-garden-dashboard/garden-3-map/SPEC.md
// § Colour tokens (DESIGN.md day and night values); `null` is that table's "—".
const TOKENS: [token: string, day: string | null, night: string | null][] = [
  ['bg', '#F4F1EA', '#0E1722'],
  ['surface', '#FFFFFF', '#18222E'],
  ['raised', '#FBF8F2', '#202C3A'],
  ['line', '#E2DCCF', '#263240'],
  ['line-strong', '#CFC6B4', '#344354'],
  ['control', '#7D7A70', '#8291A0'],
  ['text', '#1D2320', '#E6EBF0'],
  ['text-2', '#4A524D', '#B3BDC8'],
  ['text-3', '#5E6661', '#9AA6B2'],
  ['accent', '#0B6B5E', '#7FD4C1'],
  ['state.running', '#2453B8', '#93AEF5'],
  ['state.waiting', '#8A5700', '#F2C55C'],
  ['state.failed', '#B8302E', '#F48A84'],
  ['state.done', '#1C7339', '#5FD08E'],
  ['state.idle', '#5C676B', '#B3BDC8'],
  ['map.water', '#8CC3D4', '#13283A'],
  ['map.water-deep', '#79B5C8', '#0F2131'],
  ['map.grass', '#B5CF8F', '#6E9468'],
  ['map.island-side', '#6A4B33', '#86705C'],
  ['map.grey-grass', '#C9CBC4', '#4F5554'],
  ['map.hedge', '#6F8E55', '#3E5F46'],
  ['map.lot', '#C9DDAA', '#62875D'],
  ['map.path', '#E7DCC4', '#4F5A5C'],
  ['map.wall', '#F2E8D5', '#8F8676'],
  ['map.roof', '#B5754F', '#6E4A3A'],
  ['map.fence', '#8C8778', '#A49E8F'],
  ['map.soil', '#7A5A40', '#2E241E'],
  ['map.lamp-off', '#F4EBD9', null],
  ['plant.stem', '#CFE2B3', '#A6BC96'],
  ['plant.leaf', '#C6DDA5', '#B7CBA6'],
  ['plant.trunk', '#6A4B33', '#3A2E26'],
  ['plant.twig', '#B9A58F', '#6F665C'],
  ['plant.petal', '#F7C6BE', '#E8B4C0'],
  ['plant.bud', '#E0C47E', '#D9C07E'],
  ['figure.body', '#2F3A4C', '#F5F7FA'],
  ['figure.tool', '#6A7486', '#9AA6B2'],
  ['figure.hat', '#F3E3C3', '#E7C58E'],
  ['figure.skin', '#E8CDB0', '#D6B999'],
  ['light.lamp', null, '#FFC873'],
  ['light.window', null, '#FFD27A'],
  ['light.firefly', null, '#F6EFA0'],
];

function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

function variable(token: string): string {
  return `--${token.replaceAll('.', '-')}`;
}

/** The body of the first `{ … }` block after `from`, braces balanced. */
function block(text: string, from: number): string {
  const open = text.indexOf('{', from);
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === '{') depth += 1;
    if (text[at] === '}') depth -= 1;
    if (depth === 0) return text.slice(open + 1, at);
  }
  throw new Error('unbalanced block');
}

function declarations(body: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    found.set(match[1]!, match[2]!.trim());
  }
  return found;
}

const css = readFileSync(GARDEN_CSS, 'utf8');
const darkAt = css.search(/@media\s*\(prefers-color-scheme:\s*dark\)/);
const day = declarations(block(css, css.search(/(^|\n):root\s*\{/)));
const night = declarations(block(block(css, darkAt), 0));

it('no file under src but garden.css spells a hex colour', () => {
  const offenders = walk(SRC)
    .filter((path) => path !== GARDEN_CSS)
    .filter((path) => HEX.test(readFileSync(path, 'utf8')))
    .map((path) => relative(SRC, path));

  expect(offenders).toEqual([]);
});

it('imports Tailwind', () => {
  expect(css).toMatch(/@import\s+['"]tailwindcss['"]/);
});

it('defines the night tokens inside a prefers-color-scheme: dark block', () => {
  expect(darkAt).toBeGreaterThan(-1);
});

describe.each(TOKENS)('%s', (token, dayValue, nightValue) => {
  it('has its day value under :root', () => {
    expect(day.get(variable(token))).toBe(dayValue ?? undefined);
  });

  it('has its night value under the dark scheme', () => {
    expect(night.get(variable(token))).toBe(nightValue ?? undefined);
  });
});
