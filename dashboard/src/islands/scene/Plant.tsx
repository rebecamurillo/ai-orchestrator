/**
 * One initiative's plant: the parts of `plant-geometry` as flat-shaded meshes. A read that adds
 * parts grows them in over `GROW_MS` (EXPERIENCE § 4.2); the first draw grows nothing.
 *
 * Imports nothing from three, fiber or drei (only `Scene.tsx` may, G-8): the grow runs on
 * `requestAnimationFrame` over mesh refs, which the canvas's own frame loop then draws.
 */
import { useEffect, useMemo, useRef } from 'react';

import type { Growth } from '../../lib/growth';
import { type Part, type PlantColour, grow, growScale, plantParts } from '../../lib/plant-geometry';

type Scalable = { scale: { set(x: number, y: number, z: number): void } };

type Growing = { ids: Set<string>; durationMs: number; key: number };

function Geometry({ shape }: { shape: Part['shape'] }) {
  switch (shape) {
    case 'cylinder':
      return <cylinderGeometry args={[1, 1, 1, 6]} />;
    case 'cone':
      return <coneGeometry args={[1, 1, 5]} />;
    case 'dodecahedron':
      return <dodecahedronGeometry args={[1, 0]} />;
    case 'icosahedron':
      return <icosahedronGeometry args={[1, 0]} />;
  }
}

export default function Plant({
  growth,
  at,
  colours,
  reducedMotion,
}: {
  growth: Growth;
  at: [number, number, number];
  colours: Record<PlantColour, string>;
  reducedMotion: boolean;
}) {
  const parts = useMemo(() => plantParts(growth), [growth]);
  const previous = useRef<readonly Part[] | null>(null);
  const growing = useRef<Growing>({ ids: new Set(), durationMs: 0, key: 0 });
  const meshes = useRef(new Map<string, Scalable>());

  if (previous.current !== parts) {
    const next = grow(previous.current, parts, reducedMotion);
    previous.current = parts;
    // a read with no new parts leaves a running grow alone
    if (next.ids.length > 0) {
      growing.current = {
        ids: next.durationMs > 0 ? new Set(next.ids) : new Set(),
        durationMs: next.durationMs,
        key: growing.current.key + 1,
      };
    }
  }

  const current = growing.current;
  const growKey = current.ids.size > 0 ? current.key : 0;

  useEffect(() => {
    if (growKey === 0) return;
    const { ids, durationMs } = growing.current;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = growScale(now - start, durationMs);
      for (const p of previous.current ?? []) {
        if (!ids.has(p.id)) continue;
        meshes.current.get(p.id)?.scale.set(p.scale[0] * t, p.scale[1] * t, p.scale[2] * t);
      }
      if (t < 1) frame = requestAnimationFrame(tick);
      else growing.current = { ...growing.current, ids: new Set() };
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [growKey]);

  return (
    <group position={at}>
      {parts.map((p) => (
        <mesh
          key={p.id}
          ref={(mesh: Scalable | null) => {
            if (mesh) meshes.current.set(p.id, mesh);
            else meshes.current.delete(p.id);
          }}
          position={p.position}
          rotation={p.rotation}
          scale={current.ids.has(p.id) ? [0, 0, 0] : p.scale}
          castShadow
        >
          <Geometry shape={p.shape} />
          <meshLambertMaterial color={colours[p.colour]} flatShading />
        </mesh>
      ))}
    </group>
  );
}
