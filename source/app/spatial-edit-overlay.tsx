import { useSignal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect } from 'preact/hooks';

import type { ViewPoint, ViewTransform } from '../model/view-transform';
import type { Grab, GrabRing } from './source-marker-plan';
import type { SpatialEditPlan } from './spatial-edit-plan';

import './spatial-edit-overlay.css';

export type SpatialEditOverlayProps = Readonly<{
  plan?: SpatialEditPlan;
  view: ViewTransform;
  /** A slingshot being pulled, in CSS pixels: the pull and each launched object's dotted path. */
  aim?: Readonly<{ from: ViewPoint; to: ViewPoint; paths: readonly (readonly ViewPoint[])[] }>;
}>;

/** Passive SVG rendering only; the parent owns edit-mode visibility and pointer input. */
export function SpatialEditOverlay({ plan, view, aim }: SpatialEditOverlayProps) {
  const { cssWidth, cssHeight } = view.raster;
  return (
    <svg
      xmlns='http://www.w3.org/2000/svg'
      class='spatial-edit-overlay'
      aria-hidden='true'
      width={cssWidth}
      height={cssHeight}
      viewBox={`0 0 ${cssWidth} ${cssHeight}`}
      preserveAspectRatio='none'
      style={{
        width: '100%',
        height: '100%',
      }}
    >
      {plan?.boundsCss && (
        <polygon
          class='spatial-edit-overlay__bounds'
          data-spatial-bounds=''
          points={plan.boundsCss.map(({ x, y }) => `${x},${y}`).join(' ')}
        />
      )}
      {plan?.members.map((member) => (
        <circle
          key={member.id}
          class='spatial-edit-overlay__member'
          data-member-id={member.id}
          cx={member.css.x}
          cy={member.css.y}
          r={14}
        />
      ))}
      {aim && (
        <g data-aim=''>
          <line
            class='spatial-edit-overlay__pull'
            x1={aim.from.x}
            y1={aim.from.y}
            x2={aim.to.x}
            y2={aim.to.y}
          />
          {aim.paths.map((path, index) => (
            <polyline
              key={index}
              class='spatial-edit-overlay__aim'
              data-aim-path=''
              points={path.map(({ x, y }) => `${x},${y}`).join(' ')}
            />
          ))}
        </g>
      )}
      {plan?.handles.map((handle) => (
        <g
          key={handle.kind}
          class={plan.handles.length === 1 ? 'spatial-edit-overlay__lone' : undefined}
          data-handle={handle.kind}
          data-targets={plan.targets.map(({ id }) => id).join(' ')}
        >
          {handle.line && (
            <line
              class={`spatial-edit-overlay__line spatial-edit-overlay__line--${handle.kind}`}
              data-handle-line={handle.kind}
              data-line-length-css={handle.line.lengthCss}
              x1={handle.line.from.x}
              y1={handle.line.from.y}
              x2={handle.line.to.x}
              y2={handle.line.to.y}
            />
          )}
          <circle
            class={`spatial-edit-overlay__handle spatial-edit-overlay__handle--${handle.kind}`}
            data-handle-grip={handle.kind}
            cx={handle.css.x}
            cy={handle.css.y}
            r={handle.kind === 'move' || plan.handles.length === 1 ? 8 : 6}
          />
        </g>
      ))}
    </svg>
  );
}

/**
 * The Hand's rings: one on each selected object, and with the grab cursor on what a drag would move. It owns the pointer position, so moving
 * the mouse redraws only this; each presented frame redraws it too, which keeps the ring on a moving object.
 */
export function GrabOverlay({
  host,
  view,
  selected,
  ringOf,
  grab,
  held,
}: {
  host: RefObject<HTMLDivElement | null>;
  view: ViewTransform;
  selected: readonly string[];
  ringOf: (id: string) => GrabRing | undefined;
  /** The object under a client point, or the one being dragged. */
  grab: (client: ViewPoint) => Grab | undefined;
  held: () => boolean;
}) {
  const pointer = useSignal<ViewPoint | null>(null);
  useEffect(() => {
    const element = host.current!;
    const follow = (event: PointerEvent) => {
      const onStage = event.target === element || event.target instanceof HTMLCanvasElement;
      const lifted = event.pointerType === 'touch' && event.type !== 'pointerdown' && event.buttons === 0;
      pointer.value = onStage && !lifted ? { x: event.clientX, y: event.clientY } : null;
    };
    const leave = () => {
      pointer.value = null;
    };
    const types = ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture'] as const;
    types.forEach((type) => element.addEventListener(type, follow));
    element.addEventListener('pointerleave', leave);
    return () => {
      types.forEach((type) => element.removeEventListener(type, follow));
      element.removeEventListener('pointerleave', leave);
      delete element.dataset.grab;
    };
  }, [host, pointer]);
  const found = pointer.value ? grab(pointer.value) : undefined;
  const cursor = found && (held() ? 'held' : 'over');
  useLayoutEffect(() => {
    if (cursor) {
      host.current!.dataset.grab = cursor;
    } else {
      delete host.current!.dataset.grab;
    }
  }, [cursor, host]);
  const chosen = selected.flatMap((id) => {
    const ring = id === found?.id ? undefined : ringOf(id);
    return ring ? [{ id, ring }] : [];
  });
  if (!found && !chosen.length) {
    return null;
  }
  const { cssWidth, cssHeight } = view.raster;
  return (
    <svg
      xmlns='http://www.w3.org/2000/svg'
      class='spatial-edit-overlay'
      aria-hidden='true'
      viewBox={`0 0 ${cssWidth} ${cssHeight}`}
      preserveAspectRatio='none'
      style={{ width: '100%', height: '100%' }}
      data-grab-target={found?.id}
    >
      {chosen.map(({ id, ring }) => (
        <g key={id} data-selected-ring={id}>
          <RingShape ring={ring} />
        </g>
      ))}
      {found && <RingShape ring={found.ring} />}
    </svg>
  );
}

function RingShape({ ring }: { ring: GrabRing }) {
  return ring.kind === 'box' ? (
    <rect
      class='spatial-edit-overlay__grab'
      x={ring.x - ring.halfWidth}
      y={ring.y - ring.halfHeight}
      width={2 * ring.halfWidth}
      height={2 * ring.halfHeight}
      rx={ring.cornerRadius}
      transform={`rotate(${(ring.rotation * 180) / Math.PI} ${ring.x} ${ring.y})`}
    />
  ) : ring.kind === 'outline' ? (
    <polygon
      class='spatial-edit-overlay__grab'
      points={ring.points.map(({ x, y }) => `${x},${y}`).join(' ')}
    />
  ) : (
    <polyline
      class='spatial-edit-overlay__grab-line'
      points={ring.points.map(({ x, y }) => `${x},${y}`).join(' ')}
    />
  );
}
