/**
 * WebGL detection (story 3.2, AC5): the map draws only when a context can be created (R6).
 */
import { expect, it } from 'vitest';

import { hasWebGL } from '../../src/lib/webgl';

function canvas(answers: Record<string, unknown>) {
  return () => ({ getContext: (id: string) => answers[id] ?? null });
}

it('is true when a webgl2 context is created', () => {
  expect(hasWebGL(canvas({ webgl2: {} }))).toBe(true);
});

it('is true when only a webgl context is created', () => {
  expect(hasWebGL(canvas({ webgl: {} }))).toBe(true);
});

it('is false when neither webgl2 nor webgl yields a context', () => {
  expect(hasWebGL(canvas({}))).toBe(false);
});

it('is false when getContext throws', () => {
  expect(
    hasWebGL(() => ({
      getContext: () => {
        throw new Error('blocked');
      },
    })),
  ).toBe(false);
});

it('is false when the canvas cannot be created', () => {
  expect(
    hasWebGL(() => {
      throw new Error('no document');
    }),
  ).toBe(false);
});
