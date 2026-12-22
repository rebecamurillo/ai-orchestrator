// @vitest-environment jsdom
/**
 * `src/islands/scene/Gardener.tsx` (story 3.4, AC6): with three, fiber and drei replaced by
 * bare factories, `Gardeners` draws one root group per walker, named by its G-10 key, and only
 * a running gardener carries the watering can. Reduced motion starts no animation loop.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { type FigureColour, Gardeners } from '../../src/islands/scene/Gardener';
import { type Walker, frontSpot, workSpots } from '../../src/lib/gardener-motion';

vi.mock('three', () => ({}));
vi.mock('@react-three/fiber', () => ({ Canvas: () => null, useThree: vi.fn(), useFrame: vi.fn() }));
vi.mock('@react-three/drei', () => ({ MapControls: () => null }));

const COLOURS: Record<FigureColour, string> = {
  'figure-body': 'body',
  'figure-tool': 'tool',
  'figure-hat': 'hat',
  'figure-skin': 'skin',
};

function walker(key: string, state: Walker['state']): Walker {
  const centre = { x: 4, z: 2 };
  return {
    key,
    plot: 'plot',
    island: 'a',
    seen: null,
    state,
    centre,
    door: { x: 0, z: 0 },
    spots: workSpots(centre, 0),
    front: frontSpot(centre, 0),
    enterAt: 0,
    leaveAt: null,
  };
}

beforeEach(() => {
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('names_gardener', () => {
  const a = walker(JSON.stringify(['a', 'r1', 'build']), 'running');
  const b = walker(JSON.stringify(['a', 'r2', 'park']), 'waiting');

  const { container } = render(
    <Gardeners walkers={[a, b]} colours={COLOURS} reducedMotion={false} y={0.15} />,
  );

  const roots = container.querySelectorAll(':scope > group');
  expect(roots).toHaveLength(2);
  expect(roots[0]!.getAttribute('name')).toBe(a.key);
  expect(roots[1]!.getAttribute('name')).toBe(b.key);
  expect(roots[0]!.querySelectorAll('[name="can"]')).toHaveLength(1);
  expect(roots[1]!.querySelectorAll('[name="can"]')).toHaveLength(0);
  expect(roots[0]!.querySelectorAll('[name="hit"]')).toHaveLength(1);
  expect(requestAnimationFrame).toHaveBeenCalled();
});

it('starts no animation loop under reduced motion', () => {
  const a = walker('a', 'running');

  const { container, unmount } = render(
    <Gardeners walkers={[a]} colours={COLOURS} reducedMotion y={0} />,
  );

  expect(container.querySelectorAll(':scope > group')).toHaveLength(1);
  expect(requestAnimationFrame).not.toHaveBeenCalled();
  unmount();
  expect(cancelAnimationFrame).not.toHaveBeenCalled();
});

it('cancels its loop on unmount', () => {
  const { unmount } = render(
    <Gardeners walkers={[walker('a', 'waiting')]} colours={COLOURS} reducedMotion={false} y={0} />,
  );
  unmount();
  expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
});
