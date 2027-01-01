import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';

import type { ViewPoint } from '../model/view-transform';

import './desk-parts.css';

/** What a scene's desk is made of. */
export const number = (value: number, digits = 0) =>
    value
      .toFixed(digits)
      .replace(/^-(?=0\.?0*$)/, '')
      .replace('-', '−'),
  spot = ({ x, y }: ViewPoint) => `${x.toFixed(1)} ${y.toFixed(1)}`,
  path = (points: readonly ViewPoint[]) => `M${points.map(spot).join('L')}`;

/** Whose it is, yours or the crew's (a machine without a crew does it by itself: `auto`); a press passes it to the other. */
export function Whose({
  mine,
  onPass,
  label,
  keys,
  auto = false,
}: {
  mine: boolean;
  onPass: () => void;
  label: string;
  auto?: boolean;
  keys?: string;
}) {
  const says = auto
    ? {
        mine: 'By hand. Press to make it automatic.',
        its: 'Automatic. Press or move it to take it by hand.',
        pass: 'by hand, make it automatic',
        take: 'automatic, take it by hand',
      }
    : {
        mine: 'Yours. Press to give it to the crew.',
        its: 'The crew has it. Press or move it to take it.',
        pass: 'yours, give it to the crew',
        take: 'the crew has it, take it',
      };
  return (
    <button
      type='button'
      class='desk-whose'
      data-mine={mine || undefined}
      aria-label={`${label}: ${mine ? says.pass : says.take}`}
      title={mine ? says.mine : says.its}
      onClick={onPass}
    >
      {mine ? 'you' : auto ? 'auto' : 'crew'}
      {keys && <kbd>{keys}</kbd>}
    </button>
  );
}

/** An upright lever, up is more; or a flat one, to the right is more. */
export function Lever({
  label,
  from = 0,
  to = 1,
  value,
  says,
  mine = true,
  fixed,
  flat = false,
  step: key = 0.05,
  onMove,
  onHold,
  onLeave,
  children,
}: {
  label: string;
  from?: number;
  to?: number;
  value: number;
  says: string;
  mine?: boolean;
  /** Set where the lever only shows: why it cannot be moved. */
  fixed?: string;
  flat?: boolean;
  /** How far an arrow key moves it. */
  step?: number;
  onMove: (value: number) => void;
  onHold: () => void;
  onLeave: () => void;
  children?: ComponentChildren;
}) {
  const share = Math.max(0, Math.min(1, (value - from) / (to - from))),
    rest = Math.max(0, -from / (to - from)),
    move = (next: number) => onMove(Math.round(100 * Math.max(from, Math.min(to, next))) / 100),
    /** Where the grip was taken hold of, so that it does not jump under the hand. */
    grip = useRef(0),
    at = (event: PointerEvent) => {
      const { top, left, width, height } = (event.currentTarget as Element).getBoundingClientRect();
      return flat ? (event.clientX - left) / width : 1 - (event.clientY - top) / height;
    };
  return (
    <div
      class='desk-lever'
      data-flat={flat || undefined}
      data-mine={mine || undefined}
      data-fixed={fixed ? true : undefined}
      title={fixed}
    >
      <strong>{label}</strong>
      <div
        class='desk-lever-way'
        role='slider'
        tabIndex={fixed ? -1 : 0}
        aria-readonly={fixed ? true : undefined}
        aria-label={label}
        aria-orientation={flat ? 'horizontal' : 'vertical'}
        aria-valuemin={from}
        aria-valuemax={to}
        aria-valuenow={value}
        aria-valuetext={says}
        style={{ '--at': share, '--low': Math.min(share, rest), '--high': Math.max(share, rest) }}
        data-middle={rest > 0 || undefined}
        onPointerDown={(event) => {
          if (fixed) {
            return;
          }
          event.currentTarget.setPointerCapture(event.pointerId);
          const off = at(event) - share;
          grip.current = Math.abs(off) < 0.12 ? off : 0;
          onHold();
          move(from + (at(event) - grip.current) * (to - from));
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            move(from + (at(event) - grip.current) * (to - from));
          }
        }}
        onLostPointerCapture={onLeave}
        onKeyDown={(event) => {
          const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key];
          if (step && !fixed) {
            event.preventDefault();
            event.stopPropagation();
            // A twentieth of a long way, and never a hair's breadth of one.
            move(value + key * step);
          }
        }}
      >
        <i />
        <b />
      </div>
      <output>{says}</output>
      {children}
    </div>
  );
}

/** A round gauge: a bow filled to its value, with marks across it. */
export function Gauge({
  name,
  unit,
  most,
  ticks,
  value,
  text,
  marks = [],
  target,
  onTarget,
  children,
}: {
  name: string;
  unit: string;
  most: number;
  ticks: readonly number[];
  value: number;
  text: string;
  marks?: readonly (readonly [at: number, kind: 'limit' | 'needs'])[];
  /** A mark that one sets oneself, by a press or a drag on the bow; pressed again where it is, it goes. */
  target?: number;
  onTarget?: (value: number | undefined) => void;
  /** Words under it. */
  children?: ComponentChildren;
}) {
  const [x, y, r] = [92, 94, 78],
    from = 140,
    span = 260,
    at = (amount: number, far: number) => {
      const turn = ((from + span * Math.max(0, Math.min(1, amount / most))) * Math.PI) / 180;
      return { x: x + far * Math.cos(turn), y: y + far * Math.sin(turn) };
    },
    bow = (to: number) =>
      `M${spot(at(0, r))}A${r} ${r} 0 ${(span * to) / most > 180 ? 1 : 0} 1 ${spot(at(to, r))}`,
    aimed = (event: PointerEvent) => {
      const box = (event.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect(),
        scale = 184 / box.width,
        turn =
          (Math.atan2((event.clientY - box.top) * scale - y, (event.clientX - box.left) * scale - x) * 180) /
          Math.PI,
        share = ((turn - from + 50 + 720) % 360) - 50;
      return Math.max(0, Math.min(most, Math.round((share / span) * most)));
    };
  return (
    <figure class='desk-gauge'>
      <figcaption>{name}</figcaption>
      <svg viewBox='0 0 184 166' role='img' aria-label={`${name} ${text} ${unit}`}>
        <path class='desk-bow' d={bow(most)} />
        <path class='desk-bow' data-full d={bow(Math.max(0, Math.min(most, value)))} />
        {ticks.map((tick) => {
          const place = at(tick, r - 21);
          return (
            <text key={tick} x={place.x} y={place.y + 5} text-anchor='middle'>
              {tick}
            </text>
          );
        })}
        {marks.map(([where, kind]) => (
          <path
            key={kind}
            class='desk-mark'
            data-kind={kind}
            d={path([at(where, r - 9), at(where, r + 9)])}
          />
        ))}
        {target !== undefined && (
          <path
            class='desk-mark'
            data-kind='target'
            data-target={target}
            d={path([at(target, r - 9), at(target, r + 13)])}
          />
        )}
        <text class='desk-value' x={x} y={y + 12} text-anchor='middle'>
          {text}
        </text>
        <text x={x} y={y + 33} text-anchor='middle'>
          {unit}
        </text>
        {onTarget && (
          <path
            class='desk-aim'
            role='slider'
            aria-label={`Target on the ${name} gauge`}
            aria-valuemin={0}
            aria-valuemax={most}
            aria-valuenow={target}
            d={bow(most)}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              const next = aimed(event);
              onTarget(target !== undefined && Math.abs(next - target) <= most / 40 ? undefined : next);
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                onTarget(aimed(event));
              }
            }}
          >
            <title>Press to set a mark of your own</title>
          </path>
        )}
      </svg>
      <p>{children}</p>
    </figure>
  );
}
