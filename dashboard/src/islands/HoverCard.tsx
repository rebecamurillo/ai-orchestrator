/**
 * The hover card (SPEC CAP-3, CAP-4; EXPERIENCE § 5): one character's state, time, cost and the
 * one link that opens its Run or parked step on its instance. It sits outside the label layer so
 * an unpinned card never enters the labels' tab order.
 *
 * Camera reads (`project`) happen only in the frame loop, never on a read
 * (`scene.test.tsx::refresh_keeps_the_camera`). Once the step ended the shown values freeze.
 */
import { Fragment, useEffect, useRef, useState } from 'react';

import type { CameraApi } from '../lib/camera';
import {
  type CardModel,
  characterPoint,
  NO_REASON,
  NOT_RECORDED,
  OUTSIDE,
  placeCard,
  STEP_ENDED,
} from '../lib/card';
import { elapsedMs, formatElapsed } from '../lib/elapsed';
import type { Walker } from '../lib/gardener-motion';
import type { Geometry } from '../lib/geometry';
import { LINK_ATTRS } from '../lib/links';

export type HoverCardProps = {
  model: CardModel;
  ended: boolean;
  pinned: boolean;
  api: CameraApi | null;
  gardeners: readonly Walker[];
  geometry: Geometry;
  reducedMotion: boolean;
  onPointerEnter(): void;
  onPointerLeave(): void;
};

const TICK_MS = 1000;

export default function HoverCard({
  model,
  ended,
  pinned,
  api,
  gardeners,
  geometry,
  reducedMotion,
  onPointerEnter,
  onPointerLeave,
}: HoverCardProps) {
  const root = useRef<HTMLDivElement>(null);
  const link = useRef<HTMLAnchorElement>(null);
  const received = useRef({ readAt: model.readAt, at: Date.now() });
  if (received.current.readAt !== model.readAt) {
    received.current = { readAt: model.readAt, at: Date.now() };
  }
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (ended) return;
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [ended]);

  useEffect(() => {
    if (pinned) link.current?.focus({ preventScroll: true });
  }, [pinned, model.key]);

  const latest = useRef({ model, ended, gardeners, geometry, reducedMotion });
  latest.current = { model, ended, gardeners, geometry, reducedMotion };

  useEffect(() => {
    if (!api?.project) return;
    const project = api.project.bind(api);
    let handle = 0;
    const frame = () => {
      const current = latest.current;
      const el = root.current;
      const p = characterPoint(
        current.model,
        current.gardeners,
        current.geometry,
        performance.now(),
        current.reducedMotion,
      );
      if (el && p && !current.ended) {
        const s = project(p);
        const parent = (el.offsetParent ?? el.parentElement) as HTMLElement | null;
        const area = { width: parent?.clientWidth ?? 0, height: parent?.clientHeight ?? 0 };
        const { left, top } = placeCard(s, el.offsetHeight, area);
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
      }
      handle = requestAnimationFrame(frame);
    };
    handle = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(handle);
  }, [api]);

  const sinceRead = Math.max(0, now - received.current.at);
  const shown = useRef(sinceRead);
  if (!ended) shown.current = sinceRead;
  const since = shown.current;

  const waiting = model.state === 'waiting';
  const ms = model.readAt === null ? null : elapsedMs(model.readAt, model.from, since);
  const rows: [string, string | null][] = [
    ['Project', model.project],
    ['Initiative', model.initiative ?? OUTSIDE],
    ['Step', model.step],
    ['Model', model.model],
    [model.timeLabel, ms === null ? null : formatElapsed(ms)],
    ['Run cost so far', model.cost],
    ['Instance', model.instance],
  ];

  return (
    <div
      ref={root}
      role="dialog"
      aria-label={'Details of ' + model.step}
      className={'map-card' + (waiting ? ' map-card--waiting' : '')}
      data-testid="hover-card"
      data-pinned={String(pinned)}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <div className="state">
        {ended ? (
          STEP_ENDED
        ) : (
          <>
            <span className={`mark mark-${model.state}`} aria-hidden="true">
              {model.glyph}
            </span>{' '}
            {model.word}
          </>
        )}
      </div>
      <div className="title">{model.title}</div>
      {model.storyTitle && <div className="story-title">{model.storyTitle}</div>}
      {waiting && (
        <div className="why">
          <b>Why it stopped</b>
          {model.reason ?? NO_REASON}
        </div>
      )}
      <dl>
        {rows.map(([name, value]) => (
          <Fragment key={name}>
            <dt>{name}</dt>
            <dd className={value === null ? 'nr' : undefined}>{value ?? NOT_RECORDED}</dd>
          </Fragment>
        ))}
      </dl>
      <div className="actions">
        <a className="btn primary" href={model.href} {...LINK_ATTRS} ref={link}>
          Open in orchestrator <span aria-hidden="true">↗</span>
        </a>
        <span className="next">{model.line}</span>
      </div>
      <div className="foot">
        {model.runId} · read {Math.floor(since / 1000)} s ago
      </div>
    </div>
  );
}
