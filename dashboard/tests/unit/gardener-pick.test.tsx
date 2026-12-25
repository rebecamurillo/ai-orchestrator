// @vitest-environment jsdom
/**
 * Figure hover and click (story 3.6, EXPERIENCE § 5): with three, fiber and drei replaced by bare
 * factories, each gardener's root group reports pointer over and out and a click to the map by
 * its G-10 key; a press that dragged (fiber's `delta` at or past `CLICK_PX`) is no click.
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { type FigureColour, Gardeners } from '../../src/islands/scene/Gardener';
import { CLICK_PX } from '../../src/lib/camera';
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

function walker(key: string, leaveAt: number | null = null): Walker {
  const centre = { x: 4, z: 2 };
  return {
    key,
    plot: 'plot',
    island: 'a',
    seen: null,
    state: 'running',
    centre,
    door: { x: 0, z: 0 },
    spots: workSpots(centre, 0),
    front: frontSpot(centre, 0),
    enterAt: 0,
    leaveAt,
  };
}

type FiberLikeEvent = { delta?: number; stopPropagation(): void };

/** The handlers React holds for a host element: fiber calls them with its own event object. */
function handlersOf(element: Element): Record<string, (event: FiberLikeEvent) => void> {
  const key = Object.keys(element).find((k) => k.startsWith('__reactProps'))!;
  return (element as unknown as Record<string, Record<string, (event: FiberLikeEvent) => void>>)[
    key
  ]!;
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

function roots(container: HTMLElement): Element[] {
  return [...container.querySelectorAll(':scope > group')];
}

it('reports hover and click by key', () => {
  const onHover = vi.fn();
  const onPick = vi.fn();
  const a = walker(JSON.stringify(['a', 'r1', 'build']));
  const b = walker(JSON.stringify(['a', 'r2', 'park']), 10);
  const { container } = render(
    <Gardeners
      walkers={[a, b]}
      colours={COLOURS}
      reducedMotion
      y={0}
      onHover={onHover}
      onPick={onPick}
    />,
  );
  const [ra, rb] = roots(container);

  fireEvent.pointerOver(ra!);
  expect(onHover).toHaveBeenLastCalledWith(a.key);
  fireEvent.pointerOut(ra!);
  expect(onHover).toHaveBeenLastCalledWith(null);
  fireEvent.click(ra!);
  expect(onPick).toHaveBeenLastCalledWith(a.key);

  // a leaving gardener still reports: its card then reads "this step ended"
  fireEvent.click(rb!);
  expect(onPick).toHaveBeenLastCalledWith(b.key);
  expect(onPick).toHaveBeenCalledTimes(2);
});

it('stops the event at the figure, so the ground under it sees no click', () => {
  const onPick = vi.fn();
  const { container } = render(
    <Gardeners walkers={[walker('k')]} colours={COLOURS} reducedMotion y={0} onPick={onPick} />,
  );
  const stop = vi.fn();

  handlersOf(roots(container)[0]!).onClick!({ delta: 0, stopPropagation: stop });
  handlersOf(roots(container)[0]!).onPointerOver!({ stopPropagation: stop });
  handlersOf(roots(container)[0]!).onPointerOut!({ stopPropagation: stop });

  expect(onPick).toHaveBeenCalledWith('k');
  expect(stop).toHaveBeenCalledTimes(3);
});

it('ignores a drag that ends on a figure', () => {
  const onPick = vi.fn();
  const { container } = render(
    <Gardeners walkers={[walker('k')]} colours={COLOURS} reducedMotion y={0} onPick={onPick} />,
  );

  handlersOf(roots(container)[0]!).onClick!({ delta: 10, stopPropagation: vi.fn() });
  handlersOf(roots(container)[0]!).onClick!({ delta: CLICK_PX, stopPropagation: vi.fn() });
  expect(onPick).not.toHaveBeenCalled();

  handlersOf(roots(container)[0]!).onClick!({ delta: CLICK_PX - 1, stopPropagation: vi.fn() });
  expect(onPick).toHaveBeenCalledTimes(1);
});

it('throws nothing without the handlers', () => {
  const { container } = render(
    <Gardeners walkers={[walker('k')]} colours={COLOURS} reducedMotion y={0} />,
  );
  const root = roots(container)[0]!;

  expect(() => {
    fireEvent.pointerOver(root);
    fireEvent.pointerOut(root);
    fireEvent.click(root);
  }).not.toThrow();
});
