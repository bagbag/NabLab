import { useSignal } from '@preact/signals';
import { Component, type ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import { boilingPoint } from '../model/heat-pump';
import {
  cutaway,
  degrees,
  diagramDome,
  diagramPlace,
  heatColour,
  mistakeTexts,
  partSentence,
  pumpBalance,
  pumpParts,
  pumpPlates,
  turnsOf,
  type PumpPart,
  type PumpState,
} from '../model/heat-pump-scene';
import { handValve } from '../model/scene-controls';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { MainController } from './main-controller';

import './heat-pump-instrument.css';

export const shownCircuit = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'heat-pump' && object.appearance === 'cooling-circuit'
    ? object
    : undefined;

const { coil, warm, cold, valve, compressor, width, height } = cutaway,
  mostTurns = 90,
  leastOpen = 0.02;
const diagram = { x: 502, y: 350, wide: 518, high: 300, side: 16, top: 30, bottom: 28 };
const dot = (enthalpy: number, pressure: number) => {
  const { x, y } = diagramPlace(enthalpy, pressure);
  return {
    x: diagram.side + x * (diagram.wide - 2 * diagram.side),
    y: diagram.high - diagram.bottom - y * (diagram.high - diagram.top - diagram.bottom),
  };
};
const domeLine = diagramDome
  .map(({ x, y }) => {
    const px = diagram.side + x * (diagram.wide - 2 * diagram.side),
      py = diagram.high - diagram.bottom - y * (diagram.high - diagram.top - diagram.bottom);
    return `${px.toFixed(1)},${py.toFixed(1)}`;
  })
  .join(' ');

/**
 * Draws again only when a property changes. Not preact/compat's memo: that import alone makes onChange run before
 * onInput in the whole app, and then no slider takes a click.
 */
const memo = <P extends object>(draw: (props: P) => ComponentChildren) =>
  class extends Component<P> {
    override shouldComponentUpdate(next: Readonly<P>) {
      return (Object.keys(next) as (keyof P)[]).some((key) => next[key] !== this.props[key]);
    }
    override render() {
      return draw(this.props);
    }
  };

/** What never changes in the diagram. */
const DiagramGround = memo(() => (
  <>
    <polygon class='pump-dome' points={domeLine} />
    <text x={12} y={18}>
      pressure ↑
    </text>
    <text x={diagram.wide - 12} y={diagram.high - 8} text-anchor='end'>
      heat in it →
    </text>
    <text x={48} y={104}>
      liquid
    </text>
    <text x={215} y={diagram.high - 40} text-anchor='middle'>
      liquid and gas
    </text>
    <text x={diagram.wide - 12} y={256} text-anchor='end'>
      gas
    </text>
  </>
));

/** The air's temperature as the pressure at which propane boils there. */
const AirLine = memo(({ celsius, side }: { celsius: number; side: 'warm' | 'cold' }) => {
  const { liquid, pressure } = boilingPoint(celsius),
    from = dot(liquid, pressure),
    end = diagram.wide - 12;
  return (
    <g class='pump-air' data-side={side}>
      <line x1={from.x} y1={from.y} x2={end} y2={from.y} />
      <text x={end} y={from.y + (side === 'warm' ? -6 : 17)} text-anchor='end'>
        {side} air, {degrees(celsius)}
      </text>
    </g>
  );
});

const Sentence = memo(
  ({ part, text, wrong }: { part: PumpPart; text: string | undefined; wrong: boolean }) => (
    <p
      class='pump-sentence'
      data-part={part}
      data-shown={!!text || undefined}
      data-wrong={wrong || undefined}
    >
      <b>{wrong ? '!' : pumpParts.indexOf(part) + 1}</b>
      {text && <span>{text}</span>}
    </p>
  ),
);

const Plate = memo(
  ({
    x,
    y,
    is,
    boils,
    what,
    lit,
  }: {
    x: number;
    y: number;
    is: number;
    boils: number;
    what: string;
    lit: boolean;
  }) => (
    <div class='pump-plate' data-lit={lit || undefined} style={{ '--x': x, '--y': y }}>
      <small>is</small>
      <small>boils at</small>
      <output style={{ background: heatColour(is) }}>{degrees(is)}</output>
      <output style={{ background: heatColour(boils) }}>{degrees(boils)}</output>
      <span>{what}</span>
    </div>
  ),
);

/** The numbers, the diagram and the words on a cooling circuit, and the hand on its valve and its compressor. */
export function HeatPumpInstrument({
  controller,
  grid,
  state,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  state: PumpState;
  /** The other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const owner = useRef({}).current;
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner]);
  const pointed = useSignal<PumpPart | undefined>(undefined),
    held = useRef<{ y: number; from: number } | undefined>(undefined);
  const { reading, speed, mistake, drop } = state,
    { condenser, evaporator, suction, discharge, beforeValve } = reading,
    size = grid.frame.size * view.pixelsPerWorld,
    unit = size / width,
    middle = viewWorldToCss(view, grid.frame),
    part = pointed.value ?? drop.part,
    wrong = mistake && mistakeTexts[mistake],
    { into, drive, out } = pumpBalance(reading);

  const ask = (operations: readonly FieldEditOperation[], key: string) =>
    void controller.edit(operations, `pump-${grid.id}-${key}`).catch(() => {
      // The controller reports edit refusal with the rest of the scene's errors.
    });
  const set = (parameter: string, value: number): FieldEditOperation => ({
    kind: 'patch-grid-parameter',
    target: grid.id,
    parameter,
    value,
  });
  /** Up is more. `now` is where the drag starts and `change` takes how far it went, in the machine's units. */
  const grip = (what: PumpPart, label: string, now: number, change: (from: number, up: number) => void) => ({
    onPointerEnter: () => (pointed.value = what),
    onPointerLeave: () => {
      if (!held.current) {
        pointed.value = undefined;
      }
    },
    onPointerDown: (event: PointerEvent & { currentTarget: HTMLElement }) => {
      event.stopPropagation();
      if (event.button || controller.replacementPending.value) {
        return;
      }
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      controller.beginPropertyGesture(`pump-${what}`, label, owner);
      held.current = { y: event.clientY, from: now };
    },
    onPointerMove: (event: PointerEvent) => {
      event.stopPropagation();
      if (held.current) {
        change(held.current.from, (held.current.y - event.clientY) / unit);
      }
    },
    onPointerUp: (event: PointerEvent) => event.stopPropagation(),
    onLostPointerCapture: () => {
      held.current = undefined;
      pointed.value = undefined;
      controller.endPropertyGesture(owner);
    },
  });
  const lit = (what: PumpPart) => part === what || undefined;
  const point = (what: PumpPart) => ({
    'data-lit': lit(what),
    onPointerEnter: () => (pointed.value = what),
    onPointerLeave: () => (pointed.value = undefined),
  });
  const corners = [
      dot(beforeValve, evaporator.pressure),
      dot(suction, evaporator.pressure),
      dot(discharge.enthalpy, condenser.pressure),
      dot(beforeValve, condenser.pressure),
    ],
    way = (from: number, to: number) => ({
      x1: corners[from].x,
      y1: corners[from].y,
      x2: corners[to].x,
      y2: corners[to].y,
    }),
    drawn = dot(drop.enthalpy, drop.pressure);
  // The compressor's speed on an arc round its left side.
  const arc = useMemo(() => {
    const at = (share: number) => {
      const angle = ((132 + 96 * share) * Math.PI) / 180;
      return `${compressor.x + 148 * Math.cos(angle)} ${compressor.y + 148 * Math.sin(angle)}`;
    };
    return { at, whole: `M ${at(0)} A 148 148 0 0 1 ${at(1)}` };
  }, []);
  const turning = Math.max(0, Math.min(1, speed / mostTurns)),
    [thumbX, thumbY] = arc.at(turning).split(' ');
  return (
    <div
      class='pump'
      data-pump-mistake={mistake}
      style={{
        '--u': `${unit}px`,
        left: `${middle.x - size / 2}px`,
        top: `${middle.y - (size * height) / width / 2}px`,
      }}
    >
      <svg class='pump-marks' viewBox={`0 0 ${width} ${height}`} aria-hidden='true'>
        {([warm, cold] as const).map((y) => (
          <rect
            key={y}
            data-hand={hand || undefined}
            {...point(y === warm ? 'condenser' : 'evaporator')}
            x={coil.left - 30}
            y={y - coil.half - coil.wall - 19}
            width={coil.right - coil.left + 60}
            height={2 * (coil.half + coil.wall + 19)}
            rx={10}
          />
        ))}
        <rect data-lit={lit('valve')} x={valve.x - 64} y={valve.y - 86} width={128} height={172} rx={16} />
        <circle data-lit={lit('compressor')} cx={compressor.x} cy={compressor.y} r={compressor.housing + 5} />
        <path class='pump-arc' d={arc.whole} />
        {turning > 0.004 && (
          <path class='pump-arc' data-full d={`M ${arc.at(0)} A 148 148 0 0 1 ${arc.at(turning)}`} />
        )}
        <circle class='pump-thumb' cx={thumbX} cy={thumbY} r={10} />
      </svg>
      <p class='pump-side' data-side='warm'>
        Warm side: air at {degrees(state.warm)} leaves at {degrees(reading.leaving.indoor)}
      </p>
      <p class='pump-side' data-side='cold'>
        Cold side: air at {degrees(state.cold)} leaves at {degrees(reading.leaving.outdoor)}
      </p>
      {pumpPlates(state).map(({ part: of, x, y, is, boils, what }) => (
        <Plate
          key={`${x}:${y}`}
          x={x}
          y={y}
          is={Math.round(is)}
          boils={Math.round(boils)}
          what={what}
          lit={part === of}
        />
      ))}
      {pumpParts.map((of) => {
        const bad = wrong?.[0] === of;
        return (
          <Sentence
            key={of}
            part={of}
            wrong={bad}
            text={bad ? wrong[1] : part === of ? partSentence(of, state) : undefined}
          />
        );
      })}
      {grid.grid.params.diagram > 0 && (
        <svg
          class='pump-diagram'
          viewBox={`0 0 ${diagram.wide} ${diagram.high}`}
          style={{ '--x': diagram.x, '--y': diagram.y, '--w': diagram.wide, '--h': diagram.high }}
          data-hand={hand || undefined}
        >
          <DiagramGround />
          <AirLine celsius={state.warm} side='warm' />
          <AirLine celsius={state.cold} side='cold' />
          {(
            [
              ['valve', 3, 0],
              ['evaporator', 0, 1],
              ['compressor', 1, 2],
              ['condenser', 2, 3],
            ] as const
          ).map(([of, from, to]) => (
            <g key={of} class='pump-way' data-part={of} {...point(of)}>
              <line {...way(from, to)} />
              <line class='pump-reach' {...way(from, to)} />
            </g>
          ))}
          <circle class='pump-dot' r={7} transform={`translate(${drawn.x} ${drawn.y})`} />
        </svg>
      )}
      <p class='pump-name' style={{ '--x': 58, '--y': 562 }}>
        Valve <output data-pump-valve>{Math.round(100 * state.valve)} %</output>
      </p>
      <p class='pump-name' style={{ '--x': 1389, '--y': 642 }}>
        Compressor <output data-pump-speed>{turnsOf(reading.compressor, speed)} turns/s</output>
      </p>
      <div class='pump-balance'>
        {(
          [
            ['Heat in', into, '#7ebcff'],
            ['Power', drive, '#ffd35c'],
            ['Heat out', out, '#ffab6b'],
          ] as const
        ).map(([label, value, colour]) => (
          <div key={label}>
            <span>{label}</span>
            <output>{value.toFixed(1).replace('-', '−')} kW</output>
            <i style={{ width: `${Math.max(0, Math.min(1, value / 9)) * 100}%`, background: colour }} />
          </div>
        ))}
      </div>
      {hand && (
        <>
          <div
            class='pump-grip'
            title='Drag up to open the valve'
            data-pump-grip='valve'
            style={{ '--x': 0, '--y': 410, '--w': 214, '--h': 180 }}
            {...grip('valve', 'Valve', Math.max(leastOpen, state.valve), (from, up) =>
              ask(
                [
                  set(
                    'valve',
                    Math.round(1000 * Math.max(leastOpen, Math.min(1, from * leastOpen ** (-up / 260)))) /
                      1000,
                  ),
                  handValve(grid.id),
                ],
                'valve',
              ),
            )}
          />
          <div
            class='pump-grip'
            title='Drag up for a faster compressor'
            data-pump-grip='compressor'
            style={{ '--x': 1250, '--y': 368, '--w': 284, '--h': 264 }}
            {...grip('compressor', 'Compressor', grid.grid.params.speed, (from, up) =>
              ask(
                [set('speed', Math.round(Math.max(0, Math.min(mostTurns, from + (up * mostTurns) / 240))))],
                'speed',
              ),
            )}
          />
        </>
      )}
    </div>
  );
}
