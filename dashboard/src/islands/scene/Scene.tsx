/**
 * The one `<Canvas>` (ARCHITECTURE § 5, G-8): the only module that imports three, fiber or
 * drei, so tests replace it with a double. Nothing from three may run at module top level:
 * `tests/unit/scene-module.test.tsx` imports this file with bare mocks.
 *
 * Every map piece is built from primitives; colours are read from the CSS tokens at mount.
 */
import { MapControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Component, type ReactNode, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';

import {
  CAMERA_FOV,
  CAMERA_POLAR,
  CLICK_PX,
  type CameraApi,
  type Fly,
  type GroundPoint,
  type View,
  type Viewport,
  fitAll,
  flyTo,
  isFar,
  panBy,
  step,
  zoomAt,
  zoomLimits,
} from '../../lib/camera';
import {
  PLOT_SIZE,
  type DistrictShape,
  type Geometry,
  type IslandShape,
  type PlotShape,
} from '../../lib/geometry';
import type { Walker } from '../../lib/gardener-motion';
import type { Growth } from '../../lib/growth';
import { rimPoints } from '../../lib/map-states';
import type { PlantColour } from '../../lib/plant-geometry';
import { hasWebGL } from '../../lib/webgl';
import { type FigureColour, Gardeners } from './Gardener';
import Plant from './Plant';

export type SceneProps = {
  geometry: Geometry;
  plants: Readonly<Record<string, Growth>>;
  gardeners: readonly Walker[];
  reducedMotion: boolean;
  onReady: (api: CameraApi) => void;
  onUnavailable: () => void;
  /** A figure under the pointer, by character key; null when it leaves. */
  onHover?(key: string | null): void;
  /** A click on a figure, by character key; null for a click on empty map. */
  onPick?(key: string | null): void;
};

const TOKENS = [
  'map-water',
  'map-water-deep',
  'map-grass',
  'map-grey-grass',
  'map-fence',
  'map-island-side',
  'map-hedge',
  'map-lot',
  'map-path',
  'map-wall',
  'map-roof',
  'map-soil',
  'plant-stem',
  'plant-leaf',
  'plant-trunk',
  'plant-twig',
  'plant-petal',
  'plant-bud',
  'figure-body',
  'figure-tool',
  'figure-hat',
  'figure-skin',
] as const;

type Colours = Record<(typeof TOKENS)[number], string>;

const WATER_Y = -1.2;
const SLAB_HEIGHT = 1.2;
const GRASS_HEIGHT = 0.15;
const HEDGE_HEIGHT = 0.8;
const HEDGE_THICKNESS = 0.4;
const GATE_WIDTH = 1.6;
const STREET_DEPTH = 1.4;
const SOIL_HEIGHT = 0.2;
const POST_SIZE = 0.12;
const POST_HEIGHT = 0.7;
const RAIL_HEIGHT = 0.5;
const RAIL_THICKNESS = 0.06;
const FENCE_INSET = 0.5;
const RIM_POINTS = 48;

const PLANT_TOKENS: readonly PlantColour[] = [
  'plant-stem',
  'plant-leaf',
  'plant-trunk',
  'plant-twig',
  'plant-petal',
  'plant-bud',
];

function plantColours(colours: Colours): Record<PlantColour, string> {
  return Object.fromEntries(PLANT_TOKENS.map((token) => [token, colours[token]])) as Record<
    PlantColour,
    string
  >;
}

const FIGURE_TOKENS: readonly FigureColour[] = [
  'figure-body',
  'figure-tool',
  'figure-hat',
  'figure-skin',
];

function figureColours(colours: Colours): Record<FigureColour, string> {
  return Object.fromEntries(FIGURE_TOKENS.map((token) => [token, colours[token]])) as Record<
    FigureColour,
    string
  >;
}

function readColours(): Colours {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    TOKENS.map((token) => [token, style.getPropertyValue(`--${token}`).trim()]),
  ) as Colours;
}

type Controls = { target: THREE.Vector3; update(): void };

function aim(camera: THREE.Camera, controls: Controls | null, view: View): void {
  const target = new THREE.Vector3(view.target.x, 0, view.target.z);
  const offset = new THREE.Vector3(0, Math.cos(CAMERA_POLAR), Math.sin(CAMERA_POLAR));
  camera.position.copy(target).addScaledVector(offset, view.distance);
  camera.lookAt(target);
  if (controls) {
    controls.target.copy(target);
    controls.update();
  }
}

class CanvasBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function CameraRig({
  geometry,
  reducedMotion,
  onReady,
}: Omit<SceneProps, 'onUnavailable' | 'plants' | 'gardeners'>) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const latest = useRef({ geometry, reducedMotion, size, camera, controls });
  latest.current = { geometry, reducedMotion, size, camera, controls };
  const flying = useRef<{ fly: Fly; start: number } | null>(null);

  const api = useMemo<CameraApi>(() => {
    const viewport = (): Viewport => latest.current.size;
    const current = (): View => {
      const { camera, controls } = latest.current;
      const target = controls?.target ?? new THREE.Vector3();
      return { target: { x: target.x, z: target.z }, distance: camera.position.distanceTo(target) };
    };
    const apply = (view: View) => aim(latest.current.camera, latest.current.controls, view);
    const ground = (at: { x: number; y: number }): GroundPoint | undefined => {
      const { width, height } = viewport();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(
        new THREE.Vector2((at.x / width) * 2 - 1, -(at.y / height) * 2 + 1),
        latest.current.camera,
      );
      const hit = ray.ray.intersectPlane(
        new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
        new THREE.Vector3(),
      );
      return hit ? { x: hit.x, z: hit.z } : undefined;
    };
    const limits = () => zoomLimits(latest.current.geometry, viewport());
    return {
      fitAll() {
        flying.current = null;
        apply(fitAll(latest.current.geometry.bounds, viewport()));
      },
      zoomBy(factor, at) {
        flying.current = null;
        apply(zoomAt(current(), factor, limits(), at ? ground(at) : undefined));
      },
      panBy(dx, dy) {
        flying.current = null;
        apply(panBy(current(), dx, dy, viewport()));
      },
      flyTo(target) {
        const fly = flyTo(current(), target, viewport(), {
          reducedMotion: latest.current.reducedMotion,
        });
        if (fly.durationMs === 0) {
          flying.current = null;
          apply(fly.to);
        } else flying.current = { fly, start: performance.now() };
      },
      isFar(islandKey) {
        const island = latest.current.geometry.islands.find((i) => i.key === islandKey);
        return island ? isFar(current(), island, viewport()) : false;
      },
      project(p) {
        const { width, height } = viewport();
        const v = new THREE.Vector3(p.x, p.y, p.z).project(latest.current.camera);
        return {
          x: ((v.x + 1) / 2) * width,
          y: ((1 - v.y) / 2) * height,
          visible: v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1,
        };
      },
    };
  }, []);

  useFrame(() => {
    const now = flying.current;
    if (!now) return;
    const elapsed = performance.now() - now.start;
    const view = step(now.fly, elapsed);
    if (elapsed >= now.fly.durationMs) flying.current = null;
    aim(latest.current.camera, latest.current.controls, view);
  });

  // announced once the drei controls are registered, so the first `fitAll` moves them too
  const announced = useRef(false);
  useEffect(() => {
    if (announced.current || !controls) return;
    announced.current = true;
    onReady(api);
  }, [api, controls, onReady]);

  return null;
}

/** A reading island's dashed rim: the island is registered but has not answered yet. */
function DashedRim({ island, colour }: { island: IslandShape; colour: string }) {
  const { cx, cz, rx, rz } = island;
  // placeWorld builds a new shape every read; key on the numbers and free the replaced buffer,
  // which fiber does not dispose for a geometry passed as a prop
  const points = useMemo(
    () =>
      new THREE.BufferGeometry().setFromPoints(
        rimPoints({ cx, cz, rx, rz }, RIM_POINTS, 0).map(
          (p) => new THREE.Vector3(p.x, GRASS_HEIGHT + 0.02, p.z),
        ),
      ),
    [cx, cz, rx, rz],
  );
  useEffect(() => () => points.dispose(), [points]);
  return (
    <lineLoop geometry={points} onUpdate={(self) => self.computeLineDistances()}>
      <lineDashedMaterial color={colour} dashSize={0.8} gapSize={0.6} />
    </lineLoop>
  );
}

/** A closed island's fence: posts on an inset rim joined by rails. */
function Fence({ island, colour }: { island: IslandShape; colour: string }) {
  const posts = rimPoints(island, 2 * island.sides, FENCE_INSET);
  return (
    <group>
      {posts.map((p, n) => (
        <Box
          key={`post-${n}`}
          at={[p.x, GRASS_HEIGHT + POST_HEIGHT / 2, p.z]}
          size={[POST_SIZE, POST_HEIGHT, POST_SIZE]}
          colour={colour}
        />
      ))}
      {posts.map((p, n) => {
        const q = posts[(n + 1) % posts.length]!;
        const length = Math.hypot(q.x - p.x, q.z - p.z);
        return (
          <mesh
            key={`rail-${n}`}
            position={[(p.x + q.x) / 2, GRASS_HEIGHT + RAIL_HEIGHT, (p.z + q.z) / 2]}
            rotation={[0, -Math.atan2(q.z - p.z, q.x - p.x), 0]}
            castShadow
          >
            <boxGeometry args={[length, RAIL_THICKNESS, RAIL_THICKNESS]} />
            <meshLambertMaterial color={colour} flatShading />
          </mesh>
        );
      })}
    </group>
  );
}

function Slab({ island, colours }: { island: IslandShape; colours: Colours }) {
  const pale = island.state === 'reading';
  const closed = island.signRoom > 0;
  return (
    <group position={[island.cx, 0, island.cz]}>
      <mesh
        position={[0, -SLAB_HEIGHT / 2, 0]}
        scale={[island.rx, 1, island.rz]}
        receiveShadow
        castShadow
      >
        <cylinderGeometry args={[1, 0.92, SLAB_HEIGHT, island.sides]} />
        <meshLambertMaterial color={colours['map-island-side']} flatShading />
      </mesh>
      <mesh position={[0, GRASS_HEIGHT / 2, 0]} scale={[island.rx, 1, island.rz]} receiveShadow>
        <cylinderGeometry args={[1, 1, GRASS_HEIGHT, island.sides]} />
        <meshLambertMaterial
          color={colours[closed ? 'map-grey-grass' : 'map-grass']}
          flatShading
          transparent={pale}
          opacity={pale ? 0.5 : 1}
        />
      </mesh>
    </group>
  );
}

function Box({
  at,
  size,
  colour,
  shadow = true,
}: {
  at: [number, number, number];
  size: [number, number, number];
  colour: string;
  shadow?: boolean;
}) {
  return (
    <mesh position={at} castShadow={shadow} receiveShadow>
      <boxGeometry args={size} />
      <meshLambertMaterial color={colour} flatShading />
    </mesh>
  );
}

function Hedge({ district, colour }: { district: DistrictShape; colour: string }) {
  const { x, z, w, d, gate } = district;
  const y = GRASS_HEIGHT + HEDGE_HEIGHT / 2;
  const west = x - w / 2;
  const east = x + w / 2;
  const south = z + d / 2;
  const gateWest = Math.max(west, gate.x - GATE_WIDTH / 2);
  const gateEast = Math.min(east, gate.x + GATE_WIDTH / 2);
  const pieces: { at: [number, number, number]; size: [number, number, number] }[] = [
    { at: [x, y, z - d / 2], size: [w, HEDGE_HEIGHT, HEDGE_THICKNESS] },
    { at: [west, y, z], size: [HEDGE_THICKNESS, HEDGE_HEIGHT, d] },
    { at: [east, y, z], size: [HEDGE_THICKNESS, HEDGE_HEIGHT, d] },
  ];
  if (gateWest > west) {
    pieces.push({
      at: [(west + gateWest) / 2, y, south],
      size: [gateWest - west, HEDGE_HEIGHT, HEDGE_THICKNESS],
    });
  }
  if (east > gateEast) {
    pieces.push({
      at: [(gateEast + east) / 2, y, south],
      size: [east - gateEast, HEDGE_HEIGHT, HEDGE_THICKNESS],
    });
  }
  return (
    <>
      {pieces.map((piece, n) => (
        <Box key={n} at={piece.at} size={piece.size} colour={colour} />
      ))}
    </>
  );
}

function House({ at, colours }: { at: { x: number; z: number }; colours: Colours }) {
  const wallHeight = 1.8;
  return (
    <group position={[at.x, GRASS_HEIGHT, at.z]}>
      <Box at={[0, wallHeight / 2, 0]} size={[2.4, wallHeight, 2.2]} colour={colours['map-wall']} />
      <mesh position={[0, wallHeight + 0.6, 0]} rotation={[0, Math.PI / 4, 0]} castShadow>
        <coneGeometry args={[2.0, 1.2, 4]} />
        <meshLambertMaterial color={colours['map-roof']} flatShading />
      </mesh>
      <Box
        at={[0.6, 1.1, 1.12]}
        size={[0.5, 0.5, 0.05]}
        colour={colours['map-water-deep']}
        shadow={false}
      />
      <Box
        at={[-0.5, 0.5, 1.12]}
        size={[0.5, 1.0, 0.05]}
        colour={colours['map-roof']}
        shadow={false}
      />
    </group>
  );
}

function DashedPlot({ plot, colour }: { plot: PlotShape; colour: string }) {
  const edges = useMemo(
    () => new THREE.EdgesGeometry(new THREE.BoxGeometry(PLOT_SIZE, SOIL_HEIGHT, PLOT_SIZE)),
    [],
  );
  return (
    <lineSegments
      geometry={edges}
      position={[plot.x, GRASS_HEIGHT + SOIL_HEIGHT / 2, plot.z]}
      onUpdate={(self) => self.computeLineDistances()}
    >
      <lineDashedMaterial color={colour} dashSize={0.4} gapSize={0.3} />
    </lineSegments>
  );
}

type PlantsProps = {
  plants: Readonly<Record<string, Growth>>;
  plantColours: Record<PlantColour, string>;
  reducedMotion: boolean;
};

function District({
  district,
  colours,
  plants,
  plantColours,
  reducedMotion,
}: { district: DistrictShape; colours: Colours } & PlantsProps) {
  return (
    <group>
      <Box
        at={[district.x, GRASS_HEIGHT + 0.01, district.z]}
        size={[district.w, 0.02, district.d]}
        colour={colours['map-lot']}
        shadow={false}
      />
      <Box
        at={[district.x, GRASS_HEIGHT + 0.01, district.street.z]}
        size={[district.w, 0.02, STREET_DEPTH]}
        colour={colours['map-path']}
        shadow={false}
      />
      {district.rows
        .slice(1)
        .map((row, n) =>
          row.w > 0 ? (
            <Box
              key={`row-${n}`}
              at={[district.west + row.w / 2, GRASS_HEIGHT + 0.01, row.z]}
              size={[row.w, 0.02, PLOT_SIZE + 1]}
              colour={colours['map-lot']}
              shadow={false}
            />
          ) : null,
        )}
      <Hedge district={district} colour={colours['map-hedge']} />
      <House at={district.house} colours={colours} />
      {district.plots.map((plot) =>
        plot.dashed ? (
          <DashedPlot key={plot.key} plot={plot} colour={colours['map-soil']} />
        ) : (
          <Box
            key={plot.key}
            at={[plot.x, GRASS_HEIGHT + SOIL_HEIGHT / 2, plot.z]}
            size={[PLOT_SIZE, SOIL_HEIGHT, PLOT_SIZE]}
            colour={colours['map-soil']}
            shadow={false}
          />
        ),
      )}
      {district.plots.map((plot) => {
        const growth = plot.dashed ? undefined : plants[plot.key];
        return growth ? (
          <Plant
            key={`plant-${plot.key}`}
            growth={growth}
            at={[plot.x, GRASS_HEIGHT + SOIL_HEIGHT, plot.z]}
            colours={plantColours}
            reducedMotion={reducedMotion}
          />
        ) : null;
      })}
    </group>
  );
}

function World({
  geometry,
  colours,
  plants,
  gardeners,
  reducedMotion,
  onHover,
  onPick,
}: {
  geometry: Geometry;
  colours: Colours;
  plants: Readonly<Record<string, Growth>>;
  gardeners: readonly Walker[];
  reducedMotion: boolean;
  onHover?(key: string | null): void;
  onPick?(key: string | null): void;
}) {
  const forPlants = useMemo(() => plantColours(colours), [colours]);
  const forFigures = useMemo(() => figureColours(colours), [colours]);
  const { x0, x1, z0, z1 } = geometry.bounds;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const span = Math.max(x1 - x0, z1 - z0) / 2 + 10;
  return (
    // a click on water, slab, house or plant is a click on empty map; figures stop their own
    <group
      onClick={(e: { delta: number }) => {
        if (e.delta < CLICK_PX) onPick?.(null);
      }}
    >
      <ambientLight intensity={0.65} />
      <directionalLight
        castShadow
        intensity={1.6}
        position={[cx + 30, 60, cz + 40]}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-span}
        shadow-camera-right={span}
        shadow-camera-top={span}
        shadow-camera-bottom={-span}
        shadow-camera-far={300}
      />
      <mesh position={[cx, WATER_Y, cz]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[span * 2 + 400, span * 2 + 400]} />
        <meshLambertMaterial color={colours['map-water']} />
      </mesh>
      {geometry.islands.map((island) => (
        <group key={island.key}>
          <Slab island={island} colours={colours} />
          {island.state === 'reading' && (
            <DashedRim island={island} colour={colours['map-fence']} />
          )}
          {island.signRoom > 0 && <Fence island={island} colour={colours['map-fence']} />}
          {island.districts.map((district) => (
            <District
              key={district.key}
              district={district}
              colours={colours}
              plants={plants}
              plantColours={forPlants}
              reducedMotion={reducedMotion}
            />
          ))}
        </group>
      ))}
      {/* world level, not per district: a leaving gardener's plot may be gone from `geometry` */}
      <Gardeners
        walkers={gardeners}
        colours={forFigures}
        reducedMotion={reducedMotion}
        y={GRASS_HEIGHT}
        onHover={onHover}
        onPick={onPick}
      />
    </group>
  );
}

function FixedAngleControls({ geometry }: { geometry: Geometry }) {
  const size = useThree((s) => s.size);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const limits = zoomLimits(geometry, size);
  // MapControls clamps the camera every frame: a read that shrinks the world must not pull a
  // camera already beyond the new limit inward (EXPERIENCE § 4.5, nothing moves it on a refresh).
  const current = controls ? camera.position.distanceTo(controls.target) : 0;
  return (
    <MapControls
      makeDefault
      enableRotate={false}
      zoomToCursor
      screenSpacePanning={false}
      minDistance={limits.minDistance}
      maxDistance={Math.max(limits.maxDistance, current)}
      minPolarAngle={CAMERA_POLAR}
      maxPolarAngle={CAMERA_POLAR}
      minAzimuthAngle={0}
      maxAzimuthAngle={0}
    />
  );
}

export default function Scene({
  geometry,
  plants,
  gardeners,
  reducedMotion,
  onReady,
  onUnavailable,
  onHover,
  onPick,
}: SceneProps) {
  const available = useMemo(() => hasWebGL(() => document.createElement('canvas')), []);
  const colours = useMemo(() => (available ? readColours() : null), [available]);

  useEffect(() => {
    if (!available) onUnavailable();
  }, [available, onUnavailable]);

  if (!available || !colours) return null;
  return (
    <CanvasBoundary onError={onUnavailable}>
      <Canvas
        aria-hidden="true"
        shadows
        flat
        camera={{ fov: CAMERA_FOV, near: 0.5, far: 600 }}
        onPointerMissed={() => onPick?.(null)}
      >
        <World
          geometry={geometry}
          colours={colours}
          plants={plants}
          gardeners={gardeners}
          reducedMotion={reducedMotion}
          onHover={onHover}
          onPick={onPick}
        />
        <FixedAngleControls geometry={geometry} />
        <CameraRig geometry={geometry} reducedMotion={reducedMotion} onReady={onReady} />
      </Canvas>
    </CanvasBoundary>
  );
}
