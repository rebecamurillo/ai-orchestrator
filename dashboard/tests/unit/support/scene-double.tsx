/**
 * The scene double (G-8): stands in for `src/islands/scene/Scene.tsx`, the one `<Canvas>`
 * module, so the map's DOM layer is tested in jsdom without WebGL. The camera API is a set of
 * spies; `webgl = false` makes it report that no context can be created.
 */
import { useEffect } from 'react';
import { vi } from 'vitest';

import type { CameraApi } from '../../../src/lib/camera';
import type { SceneProps } from '../../../src/islands/scene/Scene';

function spies(): CameraApi {
  return {
    fitAll: vi.fn(),
    zoomBy: vi.fn(),
    panBy: vi.fn(),
    flyTo: vi.fn(),
    isFar: vi.fn(() => false),
  };
}

export const sceneDouble: {
  api: CameraApi;
  props: SceneProps | null;
  webgl: boolean;
  reset(): void;
} = {
  api: spies(),
  props: null,
  webgl: true,
  reset() {
    this.api = spies();
    this.props = null;
    this.webgl = true;
  },
};

export default function SceneDouble(props: SceneProps) {
  sceneDouble.props = props;
  const webgl = sceneDouble.webgl;
  useEffect(() => {
    if (webgl) props.onReady(sceneDouble.api);
    else props.onUnavailable();
    // once per mount, as the real scene reports once; props are read at mount
  }, []);
  return webgl ? <div data-testid="scene" aria-hidden="true" /> : null;
}
