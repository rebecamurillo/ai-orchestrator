/**
 * The map (SPEC CAP-2, EXPERIENCE § 4): starts the one poller, turns the store into a world, a
 * stable layout (G-10) and ground geometry, and hands that to the one `<Canvas>` module. The
 * HTML layer (labels, controls, notices) needs no WebGL.
 *
 * The camera opens on Fit all once, when the scene is ready; a refresh never moves it.
 */
import { useStore } from '@nanostores/react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { type CameraApi, PAN_STEP_PX } from '../lib/camera';
import { cast, type Walker } from '../lib/gardener-motion';
import { type Geometry, placeWorld } from '../lib/geometry';
import { layout, type Layout } from '../lib/layout';
import { plantsOf } from '../lib/plant-geometry';
import { buildWorld } from '../lib/world';
import { $instances, startInstances } from '../stores/instances';
import LabelLayer from './LabelLayer';

const Scene = lazy(() => import('./scene/Scene'));

const ZOOM_IN = 1.25;
const ZOOM_OUT = 0.8;
const NOTICE = 'This browser cannot draw the 3D map.';

function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
    target.isContentEditable ||
    // jsdom has no isContentEditable
    target.closest('[contenteditable]:not([contenteditable="false"])') !== null
  );
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export default function GardenMap({ pollSeconds }: { pollSeconds: number }) {
  useEffect(() => startInstances(pollSeconds), [pollSeconds]);

  const instances = useStore($instances);
  const [reducedMotion] = useState(prefersReducedMotion);
  const previous = useRef<{
    layout: Layout;
    geometry: Geometry;
    gardeners: readonly Walker[];
  } | null>(null);
  const { world, geometry, plants, gardeners } = useMemo(() => {
    const world = buildWorld(instances);
    const placed = layout(previous.current?.layout ?? null, world);
    const next = placeWorld(world, placed, previous.current?.geometry ?? null);
    // the store starts empty, so the read that first holds characters is the first draw
    const before = previous.current?.gardeners;
    const walkers = cast(
      before?.length ? before : null,
      world,
      placed,
      next,
      performance.now(),
      reducedMotion,
    );
    previous.current = { layout: placed, geometry: next, gardeners: walkers };
    return { world, geometry: next, plants: plantsOf(world), gardeners: walkers };
  }, [instances, reducedMotion]);

  const [unavailable, setUnavailable] = useState(false);
  const camera = useRef<CameraApi | null>(null);
  const [api, setApi] = useState<CameraApi | null>(null);
  // story 3.6 renders the card from it and adds pinning
  const [open, setOpen] = useState<{ key: string; pinned: boolean } | null>(null);
  const zoomIn = useRef<HTMLButtonElement>(null);

  const onReady = useCallback((ready: CameraApi) => {
    if (camera.current) return;
    camera.current = ready;
    setApi(ready);
    ready.fitAll();
  }, []);
  const onUnavailable = useCallback(() => {
    camera.current = null;
    setApi(null);
    setUnavailable(true);
  }, []);
  const onOpen = useCallback((key: string) => setOpen({ key, pinned: false }), []);
  const onFocusLost = useCallback(() => zoomIn.current?.focus(), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const api = camera.current;
      if (!api || event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
      const actions: Record<string, () => void> = {
        ArrowLeft: () => api.panBy(PAN_STEP_PX, 0),
        ArrowRight: () => api.panBy(-PAN_STEP_PX, 0),
        ArrowUp: () => api.panBy(0, PAN_STEP_PX),
        ArrowDown: () => api.panBy(0, -PAN_STEP_PX),
        '+': () => api.zoomBy(ZOOM_IN),
        '=': () => api.zoomBy(ZOOM_IN),
        '-': () => api.zoomBy(ZOOM_OUT),
        '0': () => api.fitAll(),
      };
      const action = actions[event.key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <section role="region" aria-label="Garden map" className="map-area">
      {unavailable ? (
        <p className="map-notice">{NOTICE}</p>
      ) : (
        <Suspense fallback={null}>
          <Scene
            geometry={geometry}
            plants={plants}
            gardeners={gardeners}
            reducedMotion={reducedMotion}
            onReady={onReady}
            onUnavailable={onUnavailable}
          />
        </Suspense>
      )}
      <LabelLayer
        world={world}
        geometry={geometry}
        gardeners={gardeners}
        reducedMotion={reducedMotion}
        api={api}
        openKey={open?.key ?? null}
        onOpen={onOpen}
        onFocusLost={onFocusLost}
      />
      <div className="map-controls">
        <button
          ref={zoomIn}
          type="button"
          aria-label="Zoom in"
          onClick={() => camera.current?.zoomBy(ZOOM_IN)}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => camera.current?.zoomBy(ZOOM_OUT)}
        >
          −
        </button>
        <button type="button" onClick={() => camera.current?.fitAll()}>
          Fit all
        </button>
      </div>
    </section>
  );
}
