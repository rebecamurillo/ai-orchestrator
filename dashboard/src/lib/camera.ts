/**
 * The map camera as pure math (EXPERIENCE § 4.5): a fixed angle, no rotation; the view is a
 * ground target and a distance along the fixed tilt. The scene applies these views; tests run
 * them in node. Ground widths are measured at the target.
 */
import { PLOT_SIZE, type Bounds, type Geometry } from './geometry';

/** Vertical field of view, in degrees. */
export const CAMERA_FOV = 32;
/** The fixed tilt from vertical, in radians. */
export const CAMERA_POLAR = 0.85;
export const FLY_MS = 650;
export const WORKING_DISTANCE = 36;
/** A press that moves less than this, in pixels, is a click; more is a drag. */
export const CLICK_PX = 4;
/** One arrow-key press pans this many screen pixels. */
export const PAN_STEP_PX = 80;

const FIT_MARGIN = 1.1;
/** Where a flown-to target sits: this share of the visible width left of the middle. */
const FLY_LEFT_SHARE = 0.12;

export type Viewport = { width: number; height: number };
export type GroundPoint = { x: number; z: number };
export type View = { target: GroundPoint; distance: number };
export type ZoomLimits = { minDistance: number; maxDistance: number };
export type Fly = { from: View; to: View; durationMs: number };
export type WorldPoint = { x: number; y: number; z: number };
/** Pixels from the canvas's top left; `visible` = in front of the camera and inside the viewport. */
export type ScreenPoint = { x: number; y: number; visible: boolean };

export type CameraApi = {
  fitAll(): void;
  zoomBy(factor: number, at?: { x: number; y: number }): void;
  panBy(dx: number, dy: number): void;
  flyTo(target: GroundPoint): void;
  isFar(islandKey: string): boolean;
  /** Optional: without it the label layer leaves its labels unplaced. */
  project?(point: WorldPoint): ScreenPoint;
};

function halfFov(): number {
  return (CAMERA_FOV * Math.PI) / 360;
}

function aspect(viewport: Viewport): number {
  return viewport.width / Math.max(1, viewport.height);
}

export function visibleWidth(distance: number, viewport: Viewport): number {
  return 2 * distance * Math.tan(halfFov()) * aspect(viewport);
}

export function distanceForWidth(width: number, viewport: Viewport): number {
  return width / (2 * Math.tan(halfFov()) * aspect(viewport));
}

/** The ground depth (along z) seen at the target: the screen height, foreshortened by the tilt. */
export function visibleDepth(distance: number): number {
  return (2 * distance * Math.tan(halfFov())) / Math.cos(CAMERA_POLAR);
}

function distanceForDepth(depth: number): number {
  return (depth * Math.cos(CAMERA_POLAR)) / (2 * Math.tan(halfFov()));
}

export function fitAll(bounds: Bounds, viewport: Viewport): View {
  const width = (bounds.x1 - bounds.x0) * FIT_MARGIN;
  const depth = (bounds.z1 - bounds.z0) * FIT_MARGIN;
  return {
    target: { x: (bounds.x0 + bounds.x1) / 2, z: (bounds.z0 + bounds.z1) / 2 },
    distance: Math.max(distanceForWidth(width, viewport), distanceForDepth(depth)),
  };
}

/**
 * Nearest: one plot fills a third of the width. Farthest: one island fits half the screen, or
 * further when Fit all needs it, so Fit all always frames every island.
 */
export function zoomLimits(geometry: Geometry, viewport: Viewport): ZoomLimits {
  const widest = Math.max(0, ...geometry.islands.map((island) => 2 * island.r));
  return {
    minDistance: distanceForWidth(3 * PLOT_SIZE, viewport),
    maxDistance: Math.max(
      distanceForWidth(2 * widest, viewport),
      fitAll(geometry.bounds, viewport).distance,
    ),
  };
}

export function clampDistance(distance: number, limits: ZoomLimits): number {
  return Math.min(limits.maxDistance, Math.max(limits.minDistance, distance));
}

/** Zoom by `factor` (> 1 is closer); the ground point under the pointer stays under it. */
export function zoomAt(
  view: View,
  factor: number,
  limits: ZoomLimits,
  groundPoint?: GroundPoint,
): View {
  const distance = clampDistance(view.distance / factor, limits);
  if (!groundPoint) return { target: { ...view.target }, distance };
  const share = 1 - distance / view.distance;
  return {
    target: {
      x: view.target.x + (groundPoint.x - view.target.x) * share,
      z: view.target.z + (groundPoint.z - view.target.z) * share,
    },
    distance,
  };
}

/** Pan as a drag of (dx, dy) screen pixels: the ground follows the pointer. */
export function panBy(view: View, dx: number, dy: number, viewport: Viewport): View {
  const perPixel = visibleWidth(view.distance, viewport) / Math.max(1, viewport.width);
  return {
    target: {
      x: view.target.x - dx * perPixel,
      z: view.target.z - (dy * perPixel) / Math.cos(CAMERA_POLAR),
    },
    distance: view.distance,
  };
}

export function flyTo(
  view: View,
  target: GroundPoint,
  viewport: Viewport,
  options: { reducedMotion: boolean },
): Fly {
  const distance = Math.min(view.distance, WORKING_DISTANCE);
  return {
    from: view,
    to: {
      target: { x: target.x + FLY_LEFT_SHARE * visibleWidth(distance, viewport), z: target.z },
      distance,
    },
    durationMs: options.reducedMotion ? 0 : FLY_MS,
  };
}

/** Ease-in-out quad. */
export function ease(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

export function step(fly: Fly, elapsedMs: number): View {
  if (fly.durationMs <= 0 || elapsedMs >= fly.durationMs) return fly.to;
  const k = ease(Math.max(0, elapsedMs / fly.durationMs));
  const lerp = (a: number, b: number) => a + (b - a) * k;
  return {
    target: {
      x: lerp(fly.from.target.x, fly.to.target.x),
      z: lerp(fly.from.target.z, fly.to.target.z),
    },
    distance: lerp(fly.from.distance, fly.to.distance),
  };
}

export function isClick(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) < CLICK_PX;
}

/** An island is far when its diameter spans less than half the visible width. */
export function isFar(view: View, island: { r: number }, viewport: Viewport): boolean {
  return 2 * island.r < visibleWidth(view.distance, viewport) / 2;
}
