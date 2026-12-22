/**
 * One gardener per character (EXPERIENCE § 4.3; DESIGN § Shapes › Characters): a low-poly
 * figure from primitives, posed by `gardener-motion`. Colours are the `figure-*` tokens only;
 * none depends on the character's state (BR-12), which its label carries.
 *
 * Imports nothing from three, fiber or drei (only `Scene.tsx` may, G-8): motion runs on
 * `requestAnimationFrame` over refs, which the canvas's own frame loop then draws.
 */
import { useEffect, useRef } from 'react';

import { CLICK_PX } from '../../lib/camera';
import { type Walker, pose } from '../../lib/gardener-motion';

export type FigureColour = 'figure-body' | 'figure-tool' | 'figure-hat' | 'figure-skin';

type Colours = Record<FigureColour, string>;

type Movable = {
  position: { set(x: number, y: number, z: number): void };
  rotation: { x: number; y: number };
  visible: boolean;
};

/** Fiber's pointer event: `delta` is the pointer's travel since the press, in pixels. */
type PointerLike = { delta?: number; stopPropagation(): void };

type Props = {
  colours: Colours;
  reducedMotion: boolean;
  y: number;
  onHover?(key: string | null): void;
  onPick?(key: string): void;
};

function Material({ colour }: { colour: string }) {
  return <meshLambertMaterial color={colour} flatShading />;
}

const WALK_SWING = 0.5;

export default function Gardener({
  walker,
  colours,
  reducedMotion,
  y,
  onHover,
  onPick,
}: Props & { walker: Walker }) {
  const root = useRef<Movable | null>(null);
  const body = useRef<Movable | null>(null);
  const arm = useRef<Movable | null>(null);
  const p0 = pose(walker, performance.now(), reducedMotion);

  useEffect(() => {
    if (reducedMotion) return;
    let frame = 0;
    const tick = (now: number) => {
      const p = pose(walker, now, false);
      if (root.current) {
        root.current.position.set(p.x, y + p.bob, p.z);
        root.current.rotation.y = p.facing;
        root.current.visible = !p.gone;
      }
      if (body.current) body.current.rotation.x = p.lean;
      if (arm.current) {
        arm.current.rotation.x =
          p.pose === 'walk' ? WALK_SWING * Math.sin((2 * Math.PI * now) / 500) : p.arm;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [walker, reducedMotion, y]);

  return (
    <group
      ref={(g: Movable | null) => {
        root.current = g;
      }}
      name={walker.key}
      position={[p0.x, y + p0.bob, p0.z]}
      rotation={[0, p0.facing, 0]}
      visible={!p0.gone}
      onPointerOver={(e: PointerLike) => {
        e.stopPropagation();
        onHover?.(walker.key);
      }}
      onPointerOut={(e: PointerLike) => {
        e.stopPropagation();
        onHover?.(null);
      }}
      onClick={(e: PointerLike) => {
        e.stopPropagation();
        // a drag that ends on a figure is no click; no `delta` (a DOM event) counts as one
        if (!((e.delta ?? 0) >= CLICK_PX)) onPick?.(walker.key);
      }}
    >
      <group
        ref={(g: Movable | null) => {
          body.current = g;
        }}
        rotation={[p0.lean, 0, 0]}
      >
        <mesh position={[0, 0.55, 0]} castShadow>
          <cylinderGeometry args={[0.22, 0.3, 1.1, 6]} />
          <Material colour={colours['figure-body']} />
        </mesh>
        <mesh position={[0, 1.32, 0]} castShadow>
          <icosahedronGeometry args={[0.24, 0]} />
          <Material colour={colours['figure-skin']} />
        </mesh>
        <mesh position={[0, 1.5, 0]} castShadow>
          <cylinderGeometry args={[0.42, 0.42, 0.04, 8]} />
          <Material colour={colours['figure-hat']} />
        </mesh>
        <mesh position={[0, 1.64, 0]} castShadow>
          <coneGeometry args={[0.2, 0.26, 6]} />
          <Material colour={colours['figure-hat']} />
        </mesh>
        <group position={[-0.3, 1.0, 0]}>
          <mesh position={[0, -0.3, 0]} castShadow>
            <cylinderGeometry args={[0.06, 0.06, 0.6, 5]} />
            <Material colour={colours['figure-body']} />
          </mesh>
        </group>
        <group
          ref={(g: Movable | null) => {
            arm.current = g;
          }}
          position={[0.3, 1.0, 0]}
          rotation={[p0.arm, 0, 0]}
        >
          <mesh position={[0, -0.3, 0]} castShadow>
            <cylinderGeometry args={[0.06, 0.06, 0.6, 5]} />
            <Material colour={colours['figure-body']} />
          </mesh>
          {walker.state === 'running' ? (
            <group name="can" position={[0, -0.62, 0.12]}>
              <mesh castShadow>
                <boxGeometry args={[0.22, 0.2, 0.3]} />
                <Material colour={colours['figure-tool']} />
              </mesh>
              <mesh position={[0, 0.04, 0.24]} rotation={[Math.PI / 3, 0, 0]}>
                <cylinderGeometry args={[0.025, 0.025, 0.28, 5]} />
                <Material colour={colours['figure-tool']} />
              </mesh>
            </group>
          ) : null}
        </group>
      </group>
      <mesh name="hit" position={[0, 1.1, 0]} userData={{ characterKey: walker.key }}>
        <boxGeometry args={[1.2, 2.2, 1.2]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** One gardener per character, keyed by its G-10 key (ARCHITECTURE § 5). */
export function Gardeners({ walkers, ...props }: Props & { walkers: readonly Walker[] }) {
  return (
    <>
      {walkers.map((w) => (
        <Gardener key={w.key} walker={w} {...props} />
      ))}
    </>
  );
}
