import { useSignal } from '@preact/signals';
import { Component, type ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import { boilingPoint, heatPumpMachine } from '../model/heat-pump';
import {
  coilCurve,
  cutaway,
  degrees,
  diagramDome,
  diagramPlace,
  heatColour,
  heatTank,
  houseGets,
  joins,
  mistakeTexts,
  partSentence,
  passes,
  pressureColour,
  pumpBalance,
  pumpPlates,
  pumpRange,
  stageOf,
  turnTexts,
  type CurvePoint,
  type IndicatorPoint,
  type PumpPlace,
  type PumpPlate,
  type PumpState,
} from '../model/heat-pump-scene';
import { setsItself } from '../model/scene-controls';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { MainController } from './main-controller';

import './heat-pump-instrument.css';

export const shownCircuit = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'heat-pump' && object.appearance === 'cooling-circuit'
    ? object
    : undefined;

const {
    coil,
    upper,
    lower,
    valve,
    compressor,
    fourWay,
    separator,
    water,
    casing,
    bottle,
    tank,
    injection: branchPipes,
  } = cutaway,
  // A full bottle holds a little more than fits into the machine.
  { mostCharge } = heatPumpMachine,
  bottleHolds = mostCharge + 0.05,
  leastCharge = 0.1,
  mostTurns = 90,
  leastOpen = 0.02,
  middleX = (coil.left + coil.right) / 2,
  arcRadius = compressor.scale * compressor.housing + 12;
const diagram = { x: 450, y: 390, wide: 694, high: 200, side: 16, top: 26, bottom: 24 };
/** Beside it, next to the compressor. */
const indicator = { x: 1156, wide: 224, left: 26, right: 16, top: 30, bottom: 28 };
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
const DiagramGround = memo(({ named }: { named: boolean }) => (
  <>
    <polygon class='pump-dome' points={domeLine} />
    <text x={12} y={18}>
      pressure ↑
    </text>
    <text x={diagram.wide - 12} y={diagram.high - 8} text-anchor='end'>
      heat in it →
    </text>
    {named && (
      <>
        <text x={60} y={90}>
          liquid
        </text>
        <text x={diagram.wide - 12} y={diagram.high - 34} text-anchor='end'>
          gas
        </text>
        <text x={280} y={diagram.high - 34} text-anchor='middle'>
          liquid and gas
        </text>
      </>
    )}
  </>
));

/** The temperature of the air or the water as the pressure at which propane boils there. */
const AirLine = memo(({ celsius, side, what }: { celsius: number; side: 'warm' | 'cold'; what: string }) => {
  const { liquid, pressure } = boilingPoint(celsius),
    from = dot(liquid, pressure),
    end = diagram.wide - 12;
  return (
    <g class='pump-air' data-side={side}>
      <line x1={from.x} y1={from.y} x2={end} y2={from.y} />
      <text x={end} y={from.y + (side === 'warm' ? -6 : 17)} text-anchor='end'>
        {what} {degrees(celsius)}
      </text>
    </g>
  );
});

const Plate = memo(
  ({
    value,
    what,
    side,
    x,
    y,
    lit,
    wrong,
    children,
  }: Pick<PumpPlate, 'value' | 'what' | 'side' | 'x' | 'y'> & {
    lit: boolean;
    wrong: boolean;
    children?: ComponentChildren;
  }) => (
    <div
      class='pump-plate'
      data-side={side}
      data-lit={lit || undefined}
      data-wrong={wrong || undefined}
      style={{ '--x': x, '--y': y }}
      // The picture below would take the press of its buttons.
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
    >
      <output>{value}</output>
      {what && <span>{what}</span>}
      {children}
    </div>
  ),
);

/** Along a heat exchanger, right under or over it: how warm the propane is, and what passes it. */
function Curve({
  state,
  above,
  y,
  high,
  letters,
}: {
  state: PumpState;
  /** Of the upper heat exchanger, else of the lower one. */
  above: boolean;
  y: number;
  high: number;
  /** How high its letters are, in the machine's units. */
  letters: number;
}) {
  const { propane, passing, wet, dry } = coilCurve(state, above),
    { reading } = state,
    warmSide = above === reading.heating,
    { what: medium, celsius: came } = passes(state)[warmSide ? 'warm' : 'cold'],
    wide = coil.right - coil.left,
    all = [...propane, ...passing].map(([, celsius]) => celsius),
    [low, top] = [Math.min(...all), Math.max(...all)],
    span = Math.max(8, top - low),
    at = ([share, celsius]: CurvePoint) => ({
      x: share * wide,
      y: high - 22 - ((celsius - low) / span) * (high - 40),
    }),
    line = (points: readonly CurvePoint[]) =>
      points
        .map((point) => {
          const { x, y: up } = at(point);
          return `${x.toFixed(1)},${up.toFixed(1)}`;
        })
        .join(' '),
    propaneLine = line(propane),
    passingLine = line(passing),
    names: readonly (readonly [from: number, to: number, name: string])[] = warmSide
      ? [
          [0, wet, reading.straight ? '' : `subcooled ${Math.round(reading.subcooling)} K`],
          [wet, dry, 'propane turns liquid'],
          [dry, 1, 'gas cools'],
        ]
      : [
          [wet, dry, 'propane boils'],
          [dry, 1, reading.straight ? '' : `superheated ${Math.round(reading.superheat)} K`],
        ],
    last = passing.at(-1)!,
    leaves = above ? reading.leaving.indoor : reading.leaving.outdoor,
    // Where the name of what passes stands: over the cold coil's even part, which ends early in a starved one.
    middle = warmSide ? 0.5 : 0.28,
    beside = passing.filter(([share]) => Math.abs(share - middle) < 0.14).map((point) => at(point).y),
    boiling = at([0.5, (warmSide ? reading.condenser : reading.evaporator).boiling]).y;
  return (
    <svg
      class='pump-curve'
      data-side={warmSide ? 'warm' : 'cold'}
      viewBox={`0 0 ${wide} ${high}`}
      style={{ '--x': coil.left, '--y': y, '--w': wide, '--h': high, '--letters': `${letters}px` }}
      aria-hidden='true'
    >
      <polygon points={`${propaneLine} ${passingLine.split(' ').toReversed().join(' ')}`} />
      <polyline class='pump-passing' points={passingLine} style={{ stroke: heatColour(last[1]) }} />
      <polyline
        points={propaneLine}
        style={{ stroke: heatColour(propane[Math.floor(propane.length / 2)][1]) }}
      />
      {[wet, dry].map(
        (share, k) =>
          share > 0.01 &&
          share < 0.99 && (
            <line key={k} x1={share * wide} x2={share * wide} y1={boiling - 13} y2={boiling + 13} />
          ),
      )}
      {/* While the machine turns round, the propane passes its boiling point any way. */}
      {(state.turn === 'turns' ? [] : names).map(([from, to, name], k, { length }) => {
        const last = k === length - 1,
          // About half its width.
          half = 0.255 * name.length * letters,
          // Clear of the compressor's arc.
          x = last
            ? wide - (above && !warmSide ? 14 : 0)
            : Math.max(half, Math.min(wide - half, ((from + to) / 2) * wide)),
          // The liquid's line falls off, and the gas's climbs steeply: their names keep to them.
          near = propane
            .filter(([share]) => Math.abs(share * wide - x) < half + 40)
            .map((point) => at(point).y),
          y = !warmSide ? boiling + 19 : last ? at(propane.at(-1)!).y - 8 : Math.min(...near, high) - 9;
        return (
          // A name that has no room says little about so short a stretch.
          (to - from) * wide > 80 && (
            <text key={name.split(' ')[0]} x={x} y={y} text-anchor={last ? 'end' : 'middle'}>
              {name}
            </text>
          )
        );
      })}
      {state.turn !== 'turns' && (
        <text
          class='pump-end'
          x={middle * wide}
          y={warmSide ? Math.max(...beside) + 21 : Math.min(...beside) - 10}
          text-anchor='middle'
        >
          {medium.toLowerCase()} {degrees(came)} → {degrees(leaves)}
        </text>
      )}
    </svg>
  );
}

/** What happens in the compressor: pressure over the room that is left, as the drawn gas goes through it. */
function Indicator({ state: { reading, indicator: drawn } }: { state: PumpState }) {
  const { x, wide, left, right, top, bottom } = indicator,
    { high } = diagram,
    [low, most] = [reading.evaporator.pressure, reading.condenser.pressure],
    turbo = reading.compressor === 'turbo',
    middle = reading.injection?.pressure,
    peak = Math.max(...drawn.line.map(([, bar]) => bar), 0),
    // In steps, so that the scale stands still from turn to turn.
    ends = Math.max(1.5 * most, 2 * low, (Math.ceil((4 * peak) / most) / 4) * most),
    at = ([share, bar]: IndicatorPoint) => ({
      x: left + share * (wide - left - right),
      y: high - bottom - (bar / ends) * (high - top - bottom),
    }),
    place = (point: IndicatorPoint) => {
      const { x, y } = at(point);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    },
    // A closed room without losses, up to where the outlet opens.
    power =
      Math.log(most / low) / Math.log(Math.max(1.01, reading.discharge.density / reading.suctionDensity)),
    opens = (low / most) ** (1 / power),
    ideal = Array.from({ length: 13 }, (_, k): IndicatorPoint => {
      const share = 1 - (k / 12) * (1 - opens);
      return [share, low * share ** -power];
    });
  return (
    <svg
      class='pump-diagram pump-indicator'
      viewBox={`0 0 ${wide} ${high}`}
      style={{ '--x': x, '--y': diagram.y, '--w': wide, '--h': high }}
      aria-hidden='true'
    >
      <linearGradient id='pump-bars' x1='0' y1='1' x2='0' y2='0'>
        {[0, 0.2, 0.4, 0.6, 0.8, 1].map((share) => (
          <stop key={share} offset={share} stop-color={pressureColour(Math.max(1, share * ends))} />
        ))}
      </linearGradient>
      <rect x={12} y={top} width={6} height={high - top - bottom} rx={3} fill='url(#pump-bars)' />
      <text x={12} y={18}>
        in the compressor
      </text>
      {[low, most].map((bar, k) => {
        const { y } = at([0, bar]);
        return (
          (k === 0 || most > 1.3 * low) && (
            <g key={k}>
              <line x1={left} x2={wide - right} y1={y} y2={y} style={{ stroke: pressureColour(bar) }} />
              {/* Where the line does not run. */}
              <text
                x={turbo && k ? left + 6 : wide - right}
                y={k ? y - 7 : y + 29}
                text-anchor={turbo && k ? 'start' : 'end'}
              >
                {bar.toFixed(1)} bar
              </text>
            </g>
          )
        );
      })}
      {middle && most > 1.1 * middle && (
        <g>
          <line
            x1={left}
            x2={wide - right}
            y1={at([0, middle]).y}
            y2={at([0, middle]).y}
            style={{ stroke: pressureColour(middle) }}
          />
          <text
            x={wide - right}
            // Under its line where the high pressure's is close above it.
            y={at([0, middle]).y + (at([0, middle]).y - at([0, most]).y < 34 ? 24 : -7)}
            text-anchor='end'
          >
            {middle.toFixed(1)} bar
          </text>
        </g>
      )}
      {!turbo && drawn.line.length > 0 && most > 1.3 * low && (
        <polyline class='pump-ideal' points={ideal.map(place).join(' ')} />
      )}
      <polyline points={drawn.line.map(place).join(' ')} />
      {drawn.now.map((point, k) => {
        const { x, y } = at(point);
        return <circle key={k} cx={x} cy={y} r={5} style={{ fill: pressureColour(point[1]) }} />;
      })}
      <text x={left} y={high - 8}>
        {turbo ? 'from hub to rim →' : 'room →'}
      </text>
    </svg>
  );
}

const kilowatts = (value: number) => `${value.toFixed(2).replace('-', '−')} kW`;
/** The numbers, the diagram and the words on a cooling circuit, and the hand on its valve and its compressor. */
export function HeatPumpInstrument({
  controller,
  grid,
  state,
  pressure,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  state: PumpState;
  /** The way round in the pressure diagram takes the place of the curves. */
  pressure: boolean;
  /** The other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const owner = useRef({}).current;
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner]);
  const pointed = useSignal<PumpPlace | 'bottle' | undefined>(undefined),
    held = useRef<{ y: number; from: number } | undefined>(undefined);
  const { reading, speed, turn, mistake, drop, indoors, propane, filling } = state,
    { params } = grid.grid,
    { heating, condenser, evaporator, suction, discharge, beforeValve, injection, straight } = reading,
    // Counted like the machine's own, so that the numbers beside each other agree.
    without = state.without && pumpBalance(state.without),
    size = grid.frame.size * view.pixelsPerWorld,
    stage = stageOf(indoors),
    unit = size / stage.width,
    middle = viewWorldToCss(view, grid.frame),
    // While the tap runs, or the injection, that is what to look at.
    part = pointed.value ?? (state.tank?.open ? 'tank' : without ? 'injection' : drop.part),
    { warm, cold } = passes(state),
    wet = indoors !== 'air',
    wrong = mistake && mistakeTexts[mistake],
    // The separator does its work: that is told, and no warning.
    warns = !!wrong && mistake !== 'caught',
    { into, drive, out, keeps, electric, settled, efficiency, lasting, best } = pumpBalance(reading),
    // Beside a tank it never settles, and counts what its metal keeps; stalled or turning round it says nothing.
    counts = settled || (!!state.tank && turn !== 'turns' && mistake !== 'stalled'),
    // What goes into the house and into the air outside, below 0 out of it.
    [house, outdoors] = heating ? [out, -into] : [-into, out],
    ideal = best(state.outside),
    // Not all of it fits on a small stage.
    small = unit < 0.8,
    /** Beside the tank a small stage is smaller still: its letters are large for the pictures, and fewer names fit. */
    tight = unit < 0.5,
    lowerFirst = pointed.value === (heating ? 'evaporator' : 'condenser') || pointed.value === 'valve';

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
  const grip = (
    what: PumpPlace | 'bottle',
    label: string,
    now: number,
    change: (from: number, up: number) => void,
  ) => ({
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
  const lit = (what: PumpPlace | 'bottle') => part === what || undefined;
  const point = (what: PumpPlace) => ({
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
    drawn = dot(drop.enthalpy, drop.pressure),
    // Where the branch's gas joins what the compressor has squeezed so far.
    joined = joins(reading),
    branch = injection &&
      joined && {
        leaves: dot(injection.outlet, condenser.pressure),
        boils: dot(injection.outlet, injection.pressure),
        before: dot(joined.before, injection.pressure),
        after: dot(joined.after, injection.pressure),
      };
  // The compressor's speed on an arc round its left side.
  const arc = useMemo(() => {
    const at = (share: number) => {
      const angle = ((142 + 76 * share) * Math.PI) / 180;
      return `${compressor.x + arcRadius * Math.cos(angle)} ${compressor.y + arcRadius * Math.sin(angle)}`;
    };
    return { at, whole: `M ${at(0)} A ${arcRadius} ${arcRadius} 0 0 1 ${at(1)}` };
  }, []);
  const flows = Math.abs(filling - propane) < 0.005 ? undefined : filling > propane ? 'in' : 'out',
    inBottle = ((bottle.high - 12) * Math.max(0, bottleHolds - propane)) / bottleHolds;
  const turning = Math.max(0, Math.min(1, speed / mostTurns)),
    [thumbX, thumbY] = arc.at(turning).split(' ');
  const housed = wet ? 'water in,' : 'room air,';
  const plates = pumpPlates(state),
    /** Whether a part sets itself, where its number stands. */
    itself = (parameter: 'auto' | 'pump', name: string) => (
      <button
        type='button'
        aria-pressed={params[parameter] > 0}
        aria-label={name}
        disabled={!hand}
        onClick={() => {
          controller.beginPropertyGesture(`pump-${parameter}`, name, owner);
          ask([setsItself(grid.id, parameter, params[parameter] === 0)], parameter);
          controller.endPropertyGesture(owner);
        }}
      >
        by itself
      </button>
    );
  const turnTap = () => {
    controller.beginPropertyGesture('pump-tap', 'Tap', owner);
    ask([set('tap', params.tap > 0 ? 0 : 1)], 'tap');
    controller.endPropertyGesture(owner);
  };
  /** Turns the machine round, with the temperatures of the other season, as the card does. */
  const next = houseGets[params.cools > 0 ? 0 : 1];
  const turnRound = () => {
    controller.beginPropertyGesture('pump-turn', next.label, owner);
    ask(
      [
        set('cools', next.value),
        ...Object.entries(next.sets).map(([role, value]) => set(role.slice('@grid.params.'.length), value)),
      ],
      'turn',
    );
    controller.endPropertyGesture(owner);
  };
  /** Changes the superheat that the valve holds. */
  const holdsTitle = 'So many degrees above its boiling point the valve lets the gas leave the cold coil';
  const warmer = (by: number, sign: string) => {
    const superheat = Math.max(0, Math.min(20, Math.round(params.superheat) + by));
    return (
      <button
        type='button'
        aria-label={by > 0 ? 'More superheat' : 'Less superheat'}
        disabled={!hand || superheat === params.superheat}
        onClick={() => {
          controller.beginPropertyGesture('pump-superheat', 'Superheat', owner);
          ask([set('superheat', superheat)], 'superheat');
          controller.endPropertyGesture(owner);
        }}
      >
        {sign}
      </button>
    );
  };
  return (
    <div
      class='pump'
      data-pump-mistake={mistake}
      data-small={small || undefined}
      style={{
        '--u': `${unit}px`,
        '--wide': cutaway.width,
        '--high': cutaway.height,
        // Letters in the pictures' own measures keep a size that can be read.
        '--diagram-letters': `${Math.max(16, 9.4 / unit)}px`,
        '--bottle-letters': `${Math.max(15, 8.8 / unit)}px`,
        left: `${middle.x - size / 2 - stage.x * unit}px`,
        top: `${middle.y - (stage.height / 2 + stage.y) * unit}px`,
      }}
    >
      <svg class='pump-marks' viewBox={`0 0 ${cutaway.width} ${cutaway.height}`} aria-hidden='true'>
        {([upper, lower] as const).map((y) => {
          const reach = (y === upper && wet ? water.shell : coil.half + coil.wall + coil.fin) + 5;
          return (
            <rect
              key={y}
              data-hand={hand || undefined}
              {...point((y === upper) === heating ? 'condenser' : 'evaporator')}
              x={coil.left - 26}
              y={y - reach}
              width={coil.right - coil.left + 52}
              height={2 * reach}
              rx={14}
            />
          );
        })}
        <rect data-lit={lit('valve')} x={valve.x - 46} y={valve.y - 56} width={150} height={112} rx={12} />
        <circle
          data-lit={lit('compressor')}
          cx={compressor.x}
          cy={compressor.y}
          r={compressor.scale * compressor.housing + 4}
        />
        {!straight && (
          <>
            <rect
              data-lit={turn && true}
              x={fourWay.left - 14}
              y={fourWay.top - 14}
              width={fourWay.right - fourWay.left + 28}
              height={fourWay.bottom - fourWay.top + 28}
              rx={12}
            />
            <rect
              data-hand={hand || undefined}
              {...point('separator')}
              data-lit={lit('separator') || wrong?.[0] === 'separator' || undefined}
              x={separator.left - 12}
              y={separator.top - 12}
              width={separator.right - separator.left + 24}
              height={separator.bottom - separator.top + 24}
              rx={16}
            />
          </>
        )}
        {injection && (
          <rect
            data-hand={hand || undefined}
            {...point('injection')}
            // It is what is told of while nothing is pointed at: no frame then.
            data-lit={pointed.value === 'injection' || undefined}
            x={branchPipes.feed - 18}
            y={branchPipes.tee - 16}
            width={valve.x + branchPipes.jacket.half + 12 - branchPipes.feed + 18}
            height={branchPipes.jacket.bottom - branchPipes.tee + 24}
            rx={12}
          />
        )}
        {state.tank && (
          <rect
            data-hand={hand || undefined}
            {...point('tank')}
            x={tank.left - tank.wall - 5}
            y={tank.top - tank.wall - 5}
            width={tank.right - tank.left + 2 * tank.wall + 10}
            height={tank.bottom - tank.top + 2 * tank.wall + 10}
            rx={28}
          />
        )}
        <path class='pump-arc' d={arc.whole} />
        {!straight && (
          <g class='pump-bottle' data-lit={lit('bottle')} data-flows={flows}>
            <path
              class='pump-hose'
              d={`M ${bottle.x} ${bottle.y - bottle.high - 8} V ${bottle.port} H ${valve.x + 22}`}
            />
            <rect
              x={bottle.x - bottle.half}
              y={bottle.y - bottle.high}
              width={2 * bottle.half}
              height={bottle.high}
              rx={11}
            />
            <rect
              class='pump-content'
              x={bottle.x - bottle.half + 4}
              y={bottle.y - 4 - inBottle}
              width={2 * bottle.half - 8}
              height={inBottle}
              rx={4}
            />
            <rect x={bottle.x - 6} y={bottle.y - bottle.high - 10} width={12} height={11} rx={2} />
            <text x={bottle.x} y={bottle.y + 18} text-anchor='middle' data-pump-propane>
              {propane.toFixed(2)} kg
            </text>
          </g>
        )}
        {turning > 0.004 && (
          <path
            class='pump-arc'
            data-full
            d={`M ${arc.at(0)} A ${arcRadius} ${arcRadius} 0 0 1 ${arc.at(turning)}`}
          />
        )}
        <circle class='pump-thumb' cx={thumbX} cy={thumbY} r={7} />
        {plates.map(({ what, value, side, x, y, to: [toX, toY] }) => {
          // From above or below where the plate reaches as far as the place, else from its side.
          const over = side === 'middle' || (side === 'left' ? toX < x && toX > x - 80 : toX > x),
            [fromX, fromY] = over ? [toX, toY < y ? y : y + 20] : [x, y + 22];
          return (
            <g key={what || value.split(' ')[0]} class='pump-lead'>
              <path d={`M ${fromX} ${fromY} L ${toX} ${toY}`} />
              <circle cx={toX} cy={toY} r={4.5} />
            </g>
          );
        })}
      </svg>
      {plates.map(({ part: of, what, value, ...at }) => (
        <Plate
          key={what || value.split(' ')[0]}
          value={value}
          what={what}
          side={at.side}
          x={at.x}
          y={at.y}
          lit={part === of}
          wrong={warns && wrong[0] === of}
        >
          {of === 'valve' && itself('auto', 'Valve sets itself')}
          {of === 'valve' && params.auto > 0 && !straight && (
            <span class='pump-holds' title={holdsTitle}>
              {warmer(-1, '−')} {Math.round(params.superheat)} K {warmer(1, '+')}
            </span>
          )}
          {of === 'pump' && itself('pump', 'Pump sets itself')}
        </Plate>
      ))}
      <p class='pump-electricity' style={{ '--x': casing.right + 10, '--y': 496 }}>
        <output data-pump-electric>{kilowatts(electric)}</output>
        <span>
          electricity
          {electric > 0 && !tight && !straight && (
            <small>
              {(electric - drive).toFixed(2)} of it for {wet ? 'fan, pump' : 'fans'} and control
            </small>
          )}
        </span>
      </p>
      <p class='pump-heat' style={{ '--x': coil.right - 10, '--y': tight && without ? 312 : 334 }}>
        <output data-pump-out={heating || undefined} data-pump-in={!heating || undefined}>
          {kilowatts(Math.abs(house))}
        </output>{' '}
        {house < 0 ? 'out of' : 'into'} the {wet ? 'water' : 'room'}
        {without && without.out > 0.1 && (
          <small>
            <output data-pump-gain>{Math.round(100 * (out / without.out - 1))} %</output> more by injection
            {!tight && `, ${kilowatts(without.out)} without`}
          </small>
        )}
      </p>
      <p class='pump-heat' style={{ '--x': coil.right - 10, '--y': 638 }}>
        <output data-pump-in={heating || undefined} data-pump-out={!heating || undefined}>
          {kilowatts(Math.abs(outdoors))}
        </output>{' '}
        {outdoors < 0 ? 'from' : 'into'} the air
      </p>
      <p
        class='pump-cop'
        data-settling={!counts || undefined}
        style={{ '--x': coil.left + (state.tank ? 14 : 0), '--y': tight ? 312 : 326 }}
      >
        <output data-pump-cop>
          {electric > 0 ? (counts && state.tank ? lasting : efficiency).toFixed(1) : '–'}
        </output>
        <span>
          <b>
            {counts || electric === 0
              ? heating
                ? 'kW of heat for 1 kW of electricity (COP)'
                : 'kW of cold for 1 kW of electricity'
              : `Settling: the machine ${keeps > 0 ? 'stores' : 'gives back'} ${kilowatts(Math.abs(keeps))}`}
          </b>
          <small>
            {turn === 'turns'
              ? 'It counts again once it runs the other way.'
              : state.tank && counts && !settled
                ? `${keeps > 0 ? 'Its metal stores' : 'Its metal gives back'} ${kilowatts(Math.abs(keeps))} meanwhile`
                : without && counts
                  ? `Without injection: ${(state.tank ? without.lasting : without.efficiency).toFixed(1)}`
                  : ideal
                    ? `Best possible at these temperatures: ${ideal.toFixed(1)}`
                    : `No hill to climb: it is as ${heating ? 'warm' : 'cold'} outside.`}
          </small>
        </span>
      </p>
      {pressure && <Indicator state={state} />}
      {pressure ? (
        <svg
          class='pump-diagram'
          viewBox={`0 0 ${diagram.wide} ${diagram.high}`}
          style={{ '--x': diagram.x, '--y': diagram.y, '--w': diagram.wide, '--h': diagram.high }}
          data-hand={hand || undefined}
        >
          {/* Cold water from a tank brings the way round down to where these names stand. */}
          <DiagramGround named={!state.tank} />
          <AirLine celsius={warm.celsius} side='warm' what={heating ? housed : 'outside air,'} />
          <AirLine celsius={cold.celsius} side='cold' what={heating ? 'outside air,' : housed} />
          {(
            [
              ['valve', 3, 0],
              ['evaporator', 0, 1],
              ['compressor', 1, 2],
              ['condenser', 2, 3],
            ] as const
          ).map(([of, from, to]) => (
            <g
              key={of}
              class='pump-way'
              data-part={of}
              style={
                of === 'evaporator' || of === 'condenser'
                  ? { '--way': pressureColour(reading[of].pressure) }
                  : undefined
              }
              {...point(of)}
            >
              {of === 'compressor' && branch ? (
                <polyline
                  points={[corners[from], branch.before, branch.after, corners[to]]
                    .map(({ x, y }) => `${x},${y}`)
                    .join(' ')}
                />
              ) : (
                <line {...way(from, to)} />
              )}
              <line class='pump-reach' {...way(from, to)} />
            </g>
          ))}
          {branch && injection && (
            <g
              class='pump-way'
              data-part='injection'
              {...point('injection')}
              style={{ '--way': pressureColour(injection.pressure) }}
            >
              <polyline
                points={[branch.leaves, branch.boils, branch.after].map(({ x, y }) => `${x},${y}`).join(' ')}
              />
              {branch.boils.y - branch.leaves.y > 34 && (
                <text x={(branch.boils.x + branch.after.x) / 2} y={branch.boils.y - 7} text-anchor='middle'>
                  injected at {injection.pressure.toFixed(1)} bar
                </text>
              )}
              <line
                class='pump-reach'
                x1={branch.boils.x}
                y1={branch.boils.y}
                x2={branch.after.x}
                y2={branch.after.y}
              />
            </g>
          )}
          {/* What lies beside the dome: the liquid colder than its boiling point, the gas warmer. */}
          {(
            [
              [
                'subcooled',
                reading.subcooling,
                injection?.outlet ?? beforeValve,
                boilingPoint(condenser.boiling).liquid,
                condenser,
              ],
              [
                'superheated',
                reading.superheat,
                suction,
                boilingPoint(evaporator.boiling).vapour,
                evaporator,
              ],
            ] as const
          ).map(([what, kelvin, end, edge, { pressure: bar }]) => {
            const [a, b] = [dot(end, bar), dot(edge, bar)],
              liquid = what === 'subcooled',
              // While it cools, the line of the water lies close above the gas's end.
              before = liquid || !heating || tight;
            return (
              kelvin > 0.5 && (
                <g key={what} class='pump-beside'>
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                  {!straight && (
                    <text
                      x={liquid ? b.x - 4 : before ? a.x - 12 : a.x + 4}
                      y={liquid ? a.y - 10 : a.y + 22}
                      text-anchor={before ? 'end' : 'start'}
                    >
                      {what} {Math.round(kelvin)} K
                    </text>
                  )}
                </g>
              )
            );
          })}
          <circle class='pump-dot' r={6} transform={`translate(${drawn.x} ${drawn.y})`} />
        </svg>
      ) : small ? (
        <Curve state={state} above={!lowerFirst} y={410} high={176} letters={Math.max(22, 11.4 / unit)} />
      ) : (
        <>
          <Curve state={state} above y={402} high={96} letters={16} />
          <Curve state={state} above={false} y={498} high={92} letters={16} />
        </>
      )}
      <p
        class='pump-sentence'
        data-wrong={(!turn && warns) || undefined}
        style={{ '--x': middleX, '--y': casing.ground + 2 }}
      >
        {turn
          ? turnTexts[turn]
          : wrong
            ? wrong[1]
            : part === 'bottle' || (flows && part !== 'pump')
              ? flows
                ? `Propane goes ${flows} through the bottle’s hose.`
                : 'The right filling leaves the liquid a little colder than its boiling point.'
              : partSentence(part, state)}
      </p>
      <p class='pump-note' style={{ '--x': middleX, '--y': casing.ground + Math.max(28, 16.5 / unit) }}>
        One channel drawn large: a real heat exchanger is a stack of thin {wet ? 'plates' : 'pipes and fins'}.
      </p>
      {state.tank && (
        <>
          {[0.07, 0.5, 0.93].map((share) => (
            <output
              key={share}
              class='pump-warmth'
              style={{
                '--x': (tank.left + tank.right) / 2 + 12,
                '--y': tank.top + share * (tank.bottom - tank.top),
              }}
            >
              {degrees(state.tank!.rows[Math.round(share * heatTank.cells[1])])}
            </output>
          ))}
          <div
            class='pump-tank'
            style={{ '--x': (tank.left + tank.tap.x) / 2 + 10, '--y': casing.ground + 8 }}
          >
            <button
              type='button'
              aria-pressed={state.tank.open}
              disabled={!hand}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              onClick={turnTap}
            >
              {state.tank.open ? 'Close the tap' : 'Open the tap'}
            </button>
            <span>
              {state.tank.gap !== undefined &&
                `The coil’s water is ${Math.max(0, state.tank.gap).toFixed(1)} K warmer than the tank’s round it. `}
              {heatTank.litres} litres. The tank’s time runs {heatTank.faster} times faster than the
              machine’s.
            </span>
          </div>
          {hand && (
            <div
              class='pump-grip pump-tap'
              title={state.tank.open ? 'Close the tap' : 'Open the tap'}
              data-pump-tap
              style={{ '--x': tank.tap.x - 40, '--y': tank.tap.y - 45, '--w': 80, '--h': 95 }}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              onClick={turnTap}
            />
          )}
        </>
      )}
      {hand && !straight && (
        <div
          class='pump-grip pump-tap'
          title={`Switch to ${next.label.toLowerCase()}`}
          data-pump-turn
          style={{
            '--x': fourWay.left - 14,
            '--y': fourWay.top - 14,
            '--w': fourWay.right - fourWay.left + 28,
            '--h': fourWay.bottom - fourWay.top + 28,
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onClick={turnRound}
        />
      )}
      {hand && (
        <>
          <div
            class='pump-grip'
            title='Drag up to open the valve'
            data-pump-grip='valve'
            style={{ '--x': valve.x - 46, '--y': valve.y - 60, '--w': 150, '--h': 120 }}
            {...grip('valve', 'Valve', Math.max(leastOpen, state.valve), (from, up) =>
              ask(
                [
                  set(
                    'valve',
                    Math.round(1000 * Math.max(leastOpen, Math.min(1, from * leastOpen ** (-up / 200)))) /
                      1000,
                  ),
                  setsItself(grid.id, 'auto', false),
                ],
                'valve',
              ),
            )}
          />
          <div
            class='pump-grip'
            title='Drag up for a faster compressor'
            data-pump-grip='compressor'
            style={{
              '--x': compressor.x - arcRadius - 8,
              '--y': compressor.y - arcRadius,
              '--w': 2 * arcRadius,
              '--h': 2 * arcRadius,
            }}
            {...grip('compressor', 'Compressor', params.speed, (from, up) =>
              ask(
                [set('speed', Math.round(Math.max(0, Math.min(mostTurns, from + (up * mostTurns) / 200))))],
                'speed',
              ),
            )}
          />
          {!straight && (
            <div
              class='pump-grip'
              title='Drag up for more propane, down for less'
              data-pump-grip='bottle'
              style={{
                '--x': bottle.x - 22,
                '--y': bottle.y - bottle.high - 12,
                '--w': 44,
                '--h': bottle.high + 34,
              }}
              {...grip('bottle', 'Propane', params.filling, (from, up) =>
                ask(
                  [
                    set(
                      'filling',
                      Math.round(100 * Math.max(leastCharge, Math.min(mostCharge, from + (0.6 * up) / 200))) /
                        100,
                    ),
                  ],
                  'filling',
                ),
              )}
            />
          )}
          {wet && !straight && (
            <div
              class='pump-grip'
              title='Drag up for more water'
              data-pump-grip='pump'
              style={{ '--x': water.pump - 44, '--y': water.y - 44, '--w': 88, '--h': 88 }}
              {...grip('pump', 'Water pump', state.litres, (from, up) =>
                ask(
                  [
                    set(
                      'flow',
                      Math.round(2 * Math.max(pumpRange[0], Math.min(pumpRange[1], from * 2 ** (up / 60)))) /
                        2,
                    ),
                    setsItself(grid.id, 'pump', false),
                  ],
                  'flow',
                ),
              )}
            />
          )}
        </>
      )}
    </div>
  );
}
