/**
 * UX-DR19 computed rather than claimed.
 *
 * A dark palette is where contrast quietly fails: four near-black grounds that differ by a
 * few units each, three greys stacked on top of them. The ratios are derived from the same
 * `tokens.css` the components read, so nudging a ground one step lighter to "make a panel
 * read" cannot pass this file without also passing WCAG.
 */
import { describe, expect, it } from 'vitest';

import { TOKENS_CSS, valueSets } from './tokens.test';

const SETS = valueSets(TOKENS_CSS);
const TOKENS = SETS.dark;

const AA_TEXT = 4.5;
// WCAG 2.2 1.4.11 non-text threshold: marks, control boundaries, the focus ring
const AA_INCIDENTAL = 3;

function channel(component: number): number {
  const unit = component / 255;
  return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2.2 relative luminance of a `#rrggbb` token. */
function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((offset) =>
    channel(Number.parseInt(hex.slice(offset, offset + 2), 16)),
  );
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

function token(name: string, set: Map<string, string> = TOKENS): string {
  const value = set.get(name);
  if (!value) throw new Error(`${name} is not declared in tokens.css`);
  return value;
}

export function contrast(foreground: string, background: string): number {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (lighter! + 0.05) / (darker! + 0.05);
}

/**
 * P-6 (DESIGN.md § 6), both value sets, every ground a token can sit on.
 * Revised: orchestrator-ui-rebuild 1-1, 2026-12-13 (UI-2, ux-2/ux-3 2026-12-12) — replaces
 * "text-tertiary reaches 3:1 on bg/surface" and "the signal colours reach 3:1 on bg and surface"
 * with 4.5:1 on all five grounds for every text token (the state word is set in its colour, so
 * the state colours are text tokens), and 3:1 for marks, `control` and the focus ring, in both sets.
 */
const GROUNDS = [
  '--color-bg',
  '--color-surface',
  '--color-surface-raised',
  '--color-surface-rail',
  '--color-surface-inset',
];

const STATES = [
  '--color-running',
  '--color-waiting',
  '--color-failed',
  '--color-done',
  '--color-idle',
];

const TEXTS = [
  '--color-text',
  '--color-text-secondary',
  '--color-text-tertiary',
  '--color-accent',
  ...STATES,
];

const MARKS = [...STATES, '--color-control', '--color-accent'];

const PAIRS = (tokens: string[]) =>
  tokens.flatMap((foreground) => GROUNDS.map((ground) => [foreground, ground] as const));

describe.each(['dark', 'light'] as const)('the %s value set', (setName) => {
  const set = SETS[setName];

  describe('text tokens reach 4.5:1 on every ground', () => {
    it.each(PAIRS(TEXTS))('%s on %s', (text, ground) => {
      const ratio = contrast(token(text, set), token(ground, set));

      expect(
        ratio,
        `${setName}: ${text} on ${ground} is ${ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(AA_TEXT);
    });
  });

  describe('marks, control boundaries and the focus ring reach 3:1 on every ground', () => {
    it.each(PAIRS(MARKS))('%s on %s', (mark, ground) => {
      const ratio = contrast(token(mark, set), token(ground, set));

      expect(
        ratio,
        `${setName}: ${mark} on ${ground} is ${ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(AA_INCIDENTAL);
    });
  });

  it('has tertiary as the dimmest text, below secondary, below text', () => {
    const against = (name: string) => contrast(token(name, set), token('--color-bg', set));

    expect(against('--color-text-tertiary')).toBeLessThan(against('--color-text-secondary'));
    expect(against('--color-text-secondary')).toBeLessThan(against('--color-text'));
  });
});

describe('the dark ground planes', () => {
  // "A raised element is lighter, and never by more than one step" — the tonal order is the
  // only depth device in the dark set, so an inverted pair would read as a rendering fault
  it('rise in the fixed order inset < bg < rail < surface < raised', () => {
    const order = [
      '--color-surface-inset',
      '--color-bg',
      '--color-surface-rail',
      '--color-surface',
      '--color-surface-raised',
    ].map((name) => luminance(token(name)));

    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});

describe('the chart colours (epic 3 story 1, D7/D26/T18, 2026-11-13)', () => {
  it.each(['#ffffff', '#000000'])('--color-chart-ink reaches AA text on %s', (ground) => {
    const ratio = contrast(token('--color-chart-ink'), ground);

    expect(ratio, `--color-chart-ink on ${ground} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
      AA_TEXT,
    );
  });

  it.each(['--color-bg', '--color-surface'])('--color-chart-ink reaches 3:1 on %s', (ground) => {
    const ratio = contrast(token('--color-chart-ink'), token(ground));

    expect(ratio, `--color-chart-ink on ${ground} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
      AA_INCIDENTAL,
    );
  });

  it.each(['--color-chart-data-1', '--color-chart-data-2'])(
    '%s reaches 3:1 on white and bg',
    (mark) => {
      for (const ground of ['#ffffff', token('--color-bg')]) {
        const ratio = contrast(token(mark), ground);

        expect(ratio, `${mark} on ${ground} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          AA_INCIDENTAL,
        );
      }
    },
  );
});
