/**
 * The label layer (SPEC CAP-3, ARCHITECTURE § 5 "Labels are one DOM layer"): one absolutely
 * positioned list over the canvas, every label real HTML at a fixed pixel size, every character
 * label a button in the list's order (the tab order).
 *
 * Camera reads (`isFar`, `project`) happen only in the frame callback and the focus handler,
 * never on a read: a refresh must not touch the camera (`scene.test.tsx::refresh_keeps_the_camera`).
 * Off-screen labels go transparent through CSS but stay in the DOM, so Tab still reaches them.
 * Removing a focused button fires no dependable blur, so the hand-off reads `focused`, not
 * `document.activeElement`.
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
} from 'react';

import type { CameraApi, WorldPoint } from '../lib/camera';
import { pose, type Walker } from '../lib/gardener-motion';
import type { Geometry } from '../lib/geometry';
import {
  CHARACTER_LABEL_Y,
  LABEL_PX,
  type Label,
  type LabelMode,
  labelMode,
  labelsOf,
  nextFocus,
} from '../lib/labels';
import { signOf, type SignModel } from '../lib/map-states';
import { signsOf, type SignPlace } from '../lib/sign-placement';
import type { World } from '../lib/world';

export type LabelLayerProps = {
  world: World;
  geometry: Geometry;
  gardeners: readonly Walker[];
  reducedMotion: boolean;
  api: CameraApi | null;
  openKey: string | null;
  onOpen(key: string): void;
  onFocusLost(): void;
  onHover?(key: string | null): void;
  onPick?(key: string): void;
  /** Tests only: the zone a sign's last-answer time is read in; local when unset. */
  timeZone?: string;
};

type Sign = SignPlace & { model: SignModel; name: string };

function signsFor(world: World, geometry: Geometry, timeZone: string | undefined): Sign[] {
  const byKey = new Map(world.islands.map((island) => [island.key, island]));
  return signsOf(geometry).flatMap((place) => {
    const island = byKey.get(place.key);
    const model = island ? signOf(island, timeZone) : null;
    return island && model ? [{ ...place, model, name: island.name }] : [];
  });
}

const px = (size: number): CSSProperties => ({ fontSize: `${size}px` });

function anchorOf(
  label: Label,
  now: number,
  gardeners: readonly Walker[],
  reducedMotion: boolean,
): WorldPoint {
  if (label.kind === 'character') {
    const walker = gardeners.find((g) => g.key === label.key);
    if (walker) {
      const at = pose(walker, now, reducedMotion);
      return { x: at.x, y: CHARACTER_LABEL_Y, z: at.z };
    }
  }
  return label.anchor;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const key of a) if (!b.has(key)) return false;
  return true;
}

function content(label: Label, mode: LabelMode) {
  switch (label.kind) {
    case 'island':
    case 'lot':
      return label.text;
    case 'district':
      return (
        <>
          <span className="name" style={px(LABEL_PX.district)}>
            {label.name}
          </span>
          <span className="where">{label.where}</span>
          {mode === 'counts' && (
            <span className="counts" style={px(LABEL_PX.count)}>
              <span aria-hidden="true">▶</span> {label.counts.running}{' '}
              <span aria-hidden="true">◆</span> {label.counts.waiting}
            </span>
          )}
        </>
      );
    case 'plant':
      return (
        <>
          <span aria-hidden="true" className="mark">
            {label.plantKind === 'flower' ? '✿' : '♣'}
          </span>{' '}
          {label.name}
          <span className="ct" style={px(LABEL_PX.count)}>
            {label.stories}
          </span>
        </>
      );
    case 'character':
      return null;
  }
}

export default function LabelLayer({
  world,
  geometry,
  gardeners,
  reducedMotion,
  api,
  openKey,
  onOpen,
  onFocusLost,
  onHover,
  onPick,
  timeZone,
}: LabelLayerProps) {
  const labels = useMemo(() => labelsOf(world, geometry), [world, geometry]);
  const signs = useMemo(() => signsFor(world, geometry, timeZone), [world, geometry, timeZone]);
  const [far, setFar] = useState<ReadonlySet<string>>(() => new Set());

  const elements = useRef(new Map<string, HTMLElement>());
  const signElements = useRef(new Map<string, HTMLElement>());
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const layer = useRef<HTMLDivElement>(null);
  const focused = useRef<string | null>(null);
  const previousKeys = useRef<readonly string[]>([]);
  const latest = useRef({ labels, signs, gardeners, reducedMotion, far });
  latest.current = { labels, signs, gardeners, reducedMotion, far };

  useEffect(() => {
    if (!api) return;
    let handle = 0;
    const frame = () => {
      const now = performance.now();
      const current = latest.current;
      if (api.project) {
        for (const label of current.labels) {
          const element = elements.current.get(label.key);
          if (!element) continue;
          const s = api.project(anchorOf(label, now, current.gardeners, current.reducedMotion));
          const hang = label.kind === 'character' || label.kind === 'district' ? '-100%' : '0';
          element.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, ${hang})`;
          element.dataset.offscreen = String(!s.visible);
        }
        for (const sign of current.signs) {
          const element = signElements.current.get(sign.key);
          if (!element) continue;
          const s = api.project({ x: sign.anchor.x, y: 0, z: sign.anchor.z });
          element.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(0, -50%)`;
          element.dataset.offscreen = String(!s.visible);
        }
      }
      const islands = new Set([
        ...current.labels.map((l) => l.island),
        ...current.signs.map((s) => s.key),
      ]);
      const nowFar = new Set([...islands].filter((key) => api.isFar(key)));
      if (!sameSet(nowFar, current.far)) setFar(nowFar);
      handle = requestAnimationFrame(frame);
    };
    handle = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(handle);
  }, [api]);

  useLayoutEffect(() => {
    const keys = labels.filter((l) => l.kind === 'character').map((l) => l.key);
    const present = new Set(keys);
    const gone = focused.current;
    if (gone !== null && !present.has(gone)) {
      const k = nextFocus(previousKeys.current, present, gone);
      if (k !== null) {
        focused.current = k;
        buttons.current.get(k)?.focus();
      } else {
        focused.current = null;
        onFocusLost();
      }
    }
    previousKeys.current = keys;
  }, [labels, onFocusLost]);

  const onFocus = (label: Label) => {
    focused.current = label.key;
    onOpen(label.key);
    if (!api?.project) return;
    const anchor = anchorOf(label, performance.now(), gardeners, reducedMotion);
    if (!api.project(anchor).visible) api.flyTo({ x: anchor.x, z: anchor.z });
  };

  const onBlur = (key: string, event: FocusEvent<HTMLButtonElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && layer.current?.contains(next)) return;
    if (event.currentTarget.isConnected && focused.current === key) focused.current = null;
  };

  const keep = (key: string, map: Map<string, HTMLElement>) => (element: HTMLElement | null) => {
    if (element) map.set(key, element);
    else map.delete(key);
  };

  return (
    <div data-testid="labels" className="label-layer" ref={layer}>
      {labels.map((label) => {
        const mode = labelMode(label, far.has(label.island));
        const classes = ['map-label', `map-label--${label.kind}`];
        if (label.kind === 'character') {
          classes.push(`map-label--${label.state}`);
          if (label.key === openKey) classes.push('is-open');
        }
        return (
          <div
            key={label.key}
            ref={keep(label.key, elements.current)}
            data-kind={label.kind}
            data-label-key={label.key}
            className={classes.join(' ')}
            style={px(LABEL_PX.map)}
            hidden={mode === 'hidden'}
            title={label.kind === 'plant' ? label.title : undefined}
          >
            {label.kind === 'character' ? (
              <button
                type="button"
                aria-label={label.name}
                aria-expanded={label.key === openKey}
                ref={keep(label.key, buttons.current as Map<string, HTMLElement>)}
                onFocus={() => onFocus(label)}
                onBlur={(event) => onBlur(label.key, event)}
                onPointerEnter={() => onHover?.(label.key)}
                onPointerLeave={() => onHover?.(null)}
                onClick={() => onPick?.(label.key)}
              >
                <span className={`mark mark-${label.state}`}>{label.glyph}</span>
                {mode !== 'mark' && <span className="step">{label.text}</span>}
              </button>
            ) : (
              content(label, mode)
            )}
          </div>
        );
      })}
      {signs.map(({ key, model, name }) => (
        <div
          key={key}
          ref={keep(key, signElements.current)}
          role="note"
          aria-label={name}
          data-kind="sign"
          data-sign-key={key}
          className="map-sign"
        >
          <div className={`notice ${model.mark === 'old' ? 'idle' : 'failed'}`}>
            <div className="ttl">
              <span className={`mark mark-${model.mark}`} aria-hidden="true">
                {model.glyph}
              </span>{' '}
              {model.title}
            </div>
            {model.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
            <p className="action">
              {model.action.text}
              {model.action.link && (
                <>
                  {' '}
                  <a href={model.action.link.href}>{model.action.link.text}</a>.
                </>
              )}
            </p>
            {model.cause && !far.has(key) && <p className="cause">{model.cause}</p>}
          </div>
        </div>
      ))}
    </div>
  );
}
