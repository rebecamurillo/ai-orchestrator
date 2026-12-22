// @vitest-environment jsdom
/**
 * `src/islands/scene/Plant.tsx` (story 3.3, AC5): with three, fiber and drei replaced by bare
 * factories, a plant renders one mesh per part of its `plant-geometry` parts list.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import Plant from '../../src/islands/scene/Plant';
import { growth } from '../../src/lib/growth';
import { type PlantColour, plantParts } from '../../src/lib/plant-geometry';
import { epic } from './world-fixtures';

vi.mock('three', () => ({}));
vi.mock('@react-three/fiber', () => ({ Canvas: () => null, useThree: vi.fn(), useFrame: vi.fn() }));
vi.mock('@react-three/drei', () => ({ MapControls: () => null }));

const COLOURS: Record<PlantColour, string> = {
  'plant-stem': 'stem',
  'plant-leaf': 'leaf',
  'plant-trunk': 'trunk',
  'plant-twig': 'twig',
  'plant-petal': 'petal',
  'plant-bud': 'bud',
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('names_plant', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const g = growth([epic('e', 3, 5)]);

  const { container } = render(
    <Plant growth={g} at={[0, 0, 0]} colours={COLOURS} reducedMotion={false} />,
  );

  expect(container.querySelectorAll('mesh')).toHaveLength(plantParts(g).length);
});
