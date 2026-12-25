/**
 * The day and night palettes (SPEC CAP-6, SPEC.md § Colour tokens; DESIGN.md § Colors › Day and
 * night) and the view that follows the computer's colour scheme. Pure.
 *
 * The values are read from `garden.css` rather than spelled here: no file under `src/` but
 * `garden.css` may spell a hex colour (`tests/unit/no-colour-literals.test.ts`), and one source
 * keeps the HTML layer and the scene in step.
 */
import gardenCss from '../styles/garden.css?raw';

export type ColourView = 'day' | 'night';

export const TOKENS = [
  'bg',
  'surface',
  'raised',
  'line',
  'line-strong',
  'control',
  'text',
  'text-2',
  'text-3',
  'accent',
  'state.running',
  'state.waiting',
  'state.failed',
  'state.done',
  'state.idle',
  'map.water',
  'map.water-deep',
  'map.grass',
  'map.island-side',
  'map.grey-grass',
  'map.hedge',
  'map.lot',
  'map.path',
  'map.wall',
  'map.roof',
  'map.fence',
  'map.soil',
  'map.lamp-off',
  'plant.stem',
  'plant.leaf',
  'plant.trunk',
  'plant.twig',
  'plant.petal',
  'plant.bud',
  'figure.body',
  'figure.tool',
  'figure.hat',
  'figure.skin',
  'light.lamp',
  'light.window',
  'light.firefly',
] as const;

export type Token = (typeof TOKENS)[number];

export type Palette = Readonly<Record<ColourView, Readonly<Partial<Record<Token, string>>>>>;

export function variableOf(token: Token): string {
  return `--${token.replaceAll('.', '-')}`;
}

/** The body of the first `{ … }` block at or after `from`, braces balanced; '' if none. */
function block(text: string, from: number): string {
  if (from < 0) return '';
  const open = text.indexOf('{', from);
  if (open < 0) return '';
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === '{') depth += 1;
    if (text[at] === '}') depth -= 1;
    if (depth === 0) return text.slice(open + 1, at);
  }
  return '';
}

function tokensOf(body: string): Partial<Record<Token, string>> {
  const found = new Map<string, string>();
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    found.set(match[1]!, match[2]!.trim());
  }
  const out: Partial<Record<Token, string>> = {};
  for (const token of TOKENS) {
    const value = found.get(variableOf(token));
    if (value !== undefined) out[token] = value;
  }
  return out;
}

/** Day from the first top-level `:root` block, night from the `:root` in the dark-scheme block. */
export function parsePalette(css: string): Record<ColourView, Partial<Record<Token, string>>> {
  const darkAt = css.search(/@media\s*\(prefers-color-scheme:\s*dark\)/);
  const dark = block(css, darkAt);
  return {
    day: tokensOf(block(css, css.search(/(^|\n):root\s*\{/))),
    night: tokensOf(block(dark, dark.search(/:root\s*\{/))),
  };
}

const parsed = parsePalette(gardenCss);

export const palette: Palette = Object.freeze({
  day: Object.freeze(parsed.day),
  night: Object.freeze(parsed.night),
});

/** The view's values keyed by CSS variable name without `--` (`map-water`, `plant-stem`, …). */
export function variables(view: ColourView): Record<string, string> {
  return Object.fromEntries(
    Object.entries(palette[view]).map(([token, value]) => [
      variableOf(token as Token).slice(2),
      value,
    ]),
  );
}

function luminance(hex: string): number {
  const channel = (at: number) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The WCAG 2.2 contrast ratio of two `#RRGGBB` colours. */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export const SCHEME_QUERY = '(prefers-color-scheme: dark)';

export function viewOf(dark: boolean): ColourView {
  return dark ? 'night' : 'day';
}

type SchemeListener = (e: { matches: boolean }) => void;

export type MediaQueryListLike = {
  matches: boolean;
  addEventListener?(type: 'change', listener: SchemeListener): void;
  removeEventListener?(type: 'change', listener: SchemeListener): void;
};

/**
 * The current view and a subscription to its changes. A browser without `matchMedia`, or a list
 * without `addEventListener`, gives the view once and never reports a change.
 */
export function followScheme(
  matchMedia: ((query: string) => MediaQueryListLike) | undefined,
  onChange: (view: ColourView) => void,
): { view: ColourView; stop(): void } {
  const list = matchMedia?.(SCHEME_QUERY);
  const view = viewOf(list?.matches ?? false);
  if (!list?.addEventListener) return { view, stop() {} };
  const listener: SchemeListener = (e) => onChange(viewOf(e.matches));
  list.addEventListener('change', listener);
  return { view, stop: () => list.removeEventListener?.('change', listener) };
}
