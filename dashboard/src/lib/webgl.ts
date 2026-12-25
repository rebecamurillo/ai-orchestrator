/**
 * Whether this browser can create a WebGL context (R6): without one the map area shows a
 * notice and no 2D map is built.
 */
export type CanvasLike = { getContext(id: string): unknown };

export function hasWebGL(createCanvas: () => CanvasLike): boolean {
  try {
    const canvas = createCanvas();
    return canvas.getContext('webgl2') != null || canvas.getContext('webgl') != null;
  } catch {
    return false;
  }
}
