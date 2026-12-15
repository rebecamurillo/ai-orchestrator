/**
 * The visual system is a contract, not a stylesheet convention (UX-DR1).
 *
 * `tokens.css` is the single place a colour, a type role, a spacing step or a layout figure
 * is decided, and every value below is the one `DESIGN.md` fixes. A component that wants a
 * value this file does not carry has to add it here, in front of this test, rather than
 * inventing it locally — which is what keeps twenty screens looking like one instrument.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

export const TOKENS_CSS = readFileSync(
  fileURLToPath(new URL('../../src/styles/tokens.css', import.meta.url)),
  'utf8',
);

/** Every `--name: value` declaration in a stylesheet, in source order. */
export function customProperties(css: string): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const [, name, value] of css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    declarations.set(name, value.trim().replace(/\s+/g, ' '));
  }
  return declarations;
}

/**
 * `prettier --check` owns the formatting of `tokens.css` inside `make lint`, and it writes
 * a hex in lower case and trims a trailing zero from a decimal — `#0B0D0E` becomes
 * `#0b0d0e`, `0.10em` becomes `0.1em`. Those are the same colour and the same tracking, so
 * both sides are compared through this rather than restating the design's table in
 * prettier's spelling, which would make the table below unreadable against `DESIGN.md`.
 */
function canonical(value: string): string {
  return value.toLowerCase().replace(/(\d*\.\d*?)0+(?=[a-z%]|$)/g, '$1');
}

/** The body of the block a selector opens: from its `{` to the matching `}`. */
function blockBody(css: string, opening: RegExp): string {
  const match = opening.exec(css);
  if (!match) return '';
  let depth = 1;
  let index = match.index + match[0].length;
  const start = index;
  while (index < css.length && depth > 0) {
    if (css[index] === '{') depth += 1;
    if (css[index] === '}') depth -= 1;
    index += 1;
  }
  return css.slice(start, index - 1);
}

/**
 * The three value-set blocks of `tokens.css` (UI-2): the dark default on the first `:root`,
 * the light set under `[data-theme='light']`, and the light set again for `system` inside
 * `@media (prefers-color-scheme: light)`. Each is read on its own, because a single map of the
 * whole file would keep the last value of a name — the light one.
 */
export function valueSets(css: string): {
  dark: Map<string, string>;
  light: Map<string, string>;
  system: Map<string, string>;
} {
  const media = blockBody(css, /@media\s*\(\s*prefers-color-scheme\s*:\s*light\s*\)\s*\{/);
  return {
    dark: customProperties(blockBody(css, /:root\s*\{/)),
    light: customProperties(blockBody(css, /:root\[data-theme=['"]light['"]\]\s*\{/)),
    system: customProperties(blockBody(media, /:root\[data-theme=['"]system['"]\]\s*\{/)),
  };
}

/** One `property: value` declaration of a block body, the custom properties excepted. */
function declaration(body: string, property: string): string | undefined {
  const match = new RegExp(`(?:^|[;{\\s])${property}\\s*:\\s*([^;]+);`).exec(body);
  return match?.[1]?.trim();
}

const SETS = valueSets(TOKENS_CSS);
const TOKENS = SETS.dark;

function token(name: string): string | undefined {
  const value = TOKENS.get(name);
  return value === undefined ? undefined : canonical(value);
}

/**
 * DESIGN.md § 2 (orchestrator-ui-rebuild), both value sets of the eighteen hex tokens under the
 * member's variable names.
 * Revised: story 1-5 (2026-09-16) — signal-criterion enters tokens for the diagram surface only.
 * Revised: epic 3 story 1 (2026-11-13, D7/T18) — three chart colours, for chart marks and exports only.
 * Revised: orchestrator-ui-rebuild 1-1, 2026-12-13 (UI-2, owner decisions ux-2/ux-3 2026-12-12) —
 * a light value set under the same names; state colour names replace `signal-*` (kept as aliases
 * until story 5); `control` and `surface-input` added; dark `text-tertiary` lifted to #808C90.
 */
const DARK: Record<string, string> = {
  '--color-bg': '#0B0D0E',
  '--color-surface': '#111416',
  '--color-surface-raised': '#171B1D',
  '--color-surface-rail': '#0E1113',
  '--color-surface-inset': '#08090A',
  '--color-surface-input': '#0A0C0D',
  '--color-line': '#21272A',
  '--color-line-strong': '#2C3438',
  '--color-control': '#63707A',
  '--color-text': '#DDE3E5',
  '--color-text-secondary': '#8B979B',
  '--color-text-tertiary': '#808C90',
  '--color-accent': '#7FD4C1',
  '--color-running': '#6C8CD5',
  '--color-waiting': '#E4B33C',
  '--color-failed': '#E05252',
  '--color-done': '#4FB477',
  '--color-idle': '#8B979B',
};

const LIGHT: Record<string, string> = {
  '--color-bg': '#F5F6F6',
  '--color-surface': '#FFFFFF',
  '--color-surface-raised': '#ECEFF0',
  '--color-surface-rail': '#EEF1F2',
  '--color-surface-inset': '#E6EAEB',
  '--color-surface-input': '#FFFFFF',
  '--color-line': '#DDE2E4',
  '--color-line-strong': '#C9D0D3',
  '--color-control': '#76828A',
  '--color-text': '#15191B',
  '--color-text-secondary': '#4B565A',
  '--color-text-tertiary': '#5C676B',
  '--color-accent': '#0B6B5E',
  '--color-running': '#2453B8',
  '--color-waiting': '#8A5700',
  '--color-failed': '#B8302E',
  '--color-done': '#1C7339',
  '--color-idle': '#5C676B',
};

/** Declared once on `:root`; they follow the applied set through the names they point at.
 * orchestrator-ui-rebuild 1-5, 2026-12-13: the `signal-*` aliases are removed; the two
 * non-state names take their non-state users. */
const ALIASES: Record<string, string> = {
  '--color-attention': 'var(--color-waiting)',
  '--color-danger': 'var(--color-failed)',
  '--color-diff-add': 'var(--color-done)',
  '--color-diff-del': 'var(--color-failed)',
};

/** The chart colours stay dark-only until slice 2's Compare (DESIGN.md § 2). */
const CHART: Record<string, string> = {
  '--color-chart-data-1': '#3987E5',
  '--color-chart-data-2': '#E0702F',
  '--color-chart-ink': '#767676',
};

function colourNames(set: Map<string, string>): string[] {
  return [...set.keys()].filter((name) => name.startsWith('--color-')).sort();
}

/**
 * The type ramp: `--type-<role>` is the size, and a role carries `-line`, `-tracking` or
 * `-transform` only where the design states one. Inventing a line-height for a role that
 * has none would make this test assert a value nobody chose.
 */
const TYPE: Record<string, Record<string, string>> = {
  'detail-title': { '': '19px', '-line': '1.3', '-tracking': '-0.01em' },
  question: { '': '14px', '-line': '1.7' },
  command: { '': '13px', '-line': '1.7' },
  body: { '': '13px', '-line': '1.45' },
  'surface-title': { '': '13px', '-tracking': '0.18em', '-transform': 'uppercase' },
  'row-title': { '': '12.5px', '-line': '1.4' },
  'row-body': { '': '12.5px', '-line': '1.55' },
  meta: { '': '11.5px', '-line': '1.45' },
  micro: { '': '11px', '-line': '1.6' },
  'status-token': { '': '11px', '-tracking': '0.10em' },
  control: { '': '11px', '-tracking': '0.12em', '-transform': 'uppercase' },
  eyebrow: { '': '10.5px', '-tracking': '0.16em', '-transform': 'uppercase' },
  'column-head': { '': '10px', '-tracking': '0.18em', '-transform': 'uppercase' },
  'section-head': { '': '10px', '-tracking': '0.22em', '-transform': 'uppercase' },
};

const LAYOUT: Record<string, string> = {
  '--rail-width': '172px',
  '--page-max': '1180px',
  '--detail-max': '940px',
  '--section-gap': '34px',
  // UX-DR5: the record grid is a contract, not a suggestion — type · project · repo · what · age
  '--record-grid': '52px 128px 210px 1fr 74px',
};

describe('colours, dark value set (the default, on :root)', () => {
  it.each(Object.entries({ ...DARK, ...CHART }))('%s is %s', (name, value) => {
    expect(canonical(SETS.dark.get(name) ?? '')).toBe(canonical(value));
  });

  it.each(Object.entries(ALIASES))('%s is %s', (name, value) => {
    expect(SETS.dark.get(name)).toBe(value);
  });

  it('carries the eighteen hex tokens, two non-state aliases, two diff aliases and three chart colours, nothing else', () => {
    expect(colourNames(SETS.dark)).toEqual(Object.keys({ ...DARK, ...ALIASES, ...CHART }).sort());
  });

  it('declares color-scheme: dark', () => {
    expect(declaration(blockBody(TOKENS_CSS, /:root\s*\{/), 'color-scheme')).toBe('dark');
  });

  it('is the first block of the file, so the first match of a name is its dark value', () => {
    const firstRoot = TOKENS_CSS.search(/:root\s*\{/);
    const firstLight = TOKENS_CSS.search(/:root\[data-theme=/);

    expect(firstRoot).toBeGreaterThanOrEqual(0);
    expect(firstRoot).toBeLessThan(firstLight);
  });
});

describe("colours, light value set (:root[data-theme='light'])", () => {
  it.each(Object.entries(LIGHT))('%s is %s', (name, value) => {
    expect(canonical(SETS.light.get(name) ?? '')).toBe(canonical(value));
  });

  it('carries exactly the eighteen hex tokens', () => {
    expect(colourNames(SETS.light)).toEqual(Object.keys(LIGHT).sort());
  });

  it('declares color-scheme: light', () => {
    expect(
      declaration(blockBody(TOKENS_CSS, /:root\[data-theme=['"]light['"]\]\s*\{/), 'color-scheme'),
    ).toBe('light');
  });
});

describe('colours, system on a light computer (AC4)', () => {
  const media = blockBody(TOKENS_CSS, /@media\s*\(\s*prefers-color-scheme\s*:\s*light\s*\)\s*\{/);

  it("carries exactly the light block's values", () => {
    expect(colourNames(SETS.system)).toEqual(Object.keys(LIGHT).sort());
    for (const name of Object.keys(LIGHT)) {
      expect(SETS.system.get(name), name).toBe(SETS.light.get(name));
    }
  });

  it('declares color-scheme: light', () => {
    expect(
      declaration(blockBody(media, /:root\[data-theme=['"]system['"]\]\s*\{/), 'color-scheme'),
    ).toBe('light');
  });
});

describe('type roles', () => {
  const expected = Object.entries(TYPE).flatMap(([role, parts]) =>
    Object.entries(parts).map(([suffix, value]) => [`--type-${role}${suffix}`, value] as const),
  );

  it.each(expected)('%s is %s', (name, value) => {
    expect(token(name)).toBe(canonical(value));
  });

  it('declares exactly the roles the ramp has, and no more', () => {
    const declared = [...TOKENS.keys()].filter((name) => name.startsWith('--type-'));

    expect(declared.sort()).toEqual(expected.map(([name]) => name).sort());
  });
});

describe('spacing', () => {
  // a 2px base, which is what produces the odd intermediates the design calls out (5 = 10px)
  const steps = Array.from({ length: 16 }, (_, index) => [index + 1, `${(index + 1) * 2}px`]);

  it.each(steps)('--space-%s is %s', (step, value) => {
    expect(token(`--space-${step}`)).toBe(value);
  });

  it('has the odd intermediates the design names', () => {
    expect(token('--space-5')).toBe('10px');
    expect(token('--space-7')).toBe('14px');
    expect(token('--space-9')).toBe('18px');
  });
});

describe('layout', () => {
  it.each(Object.entries(LAYOUT))('%s is %s', (name, value) => {
    expect(token(name)).toBe(canonical(value));
  });
});

describe('typeface', () => {
  it('is one monospace stack', () => {
    const stack = token('--font-mono');

    expect(stack).toBeDefined();
    expect(stack).toContain('monospace');
  });

  it('declares no second family', () => {
    const families = [...TOKENS.keys()].filter((name) => name.startsWith('--font-'));

    expect(families).toEqual(['--font-mono']);
  });
});
