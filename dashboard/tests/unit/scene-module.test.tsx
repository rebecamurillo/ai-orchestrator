// @vitest-environment jsdom
/**
 * `src/islands/scene/Scene.tsx` loads without WebGL (story 3.2, AC7): with three, fiber and
 * drei replaced by bare factories, importing the module runs no three code.
 */
import { expect, it, vi } from 'vitest';

vi.mock('three', () => ({}));
vi.mock('@react-three/fiber', () => ({ Canvas: () => null, useThree: vi.fn(), useFrame: vi.fn() }));
vi.mock('@react-three/drei', () => ({ MapControls: () => null }));

it('names_scene', async () => {
  const { default: Scene } = await import('../../src/islands/scene/Scene');

  expect(typeof Scene).toBe('function');
});
