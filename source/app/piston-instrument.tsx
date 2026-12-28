import { useEffect, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridCellAxes } from '../model/grid-field';
import {
  argon,
  boilingPressure,
  glassTemperature,
  pistonAsked,
  pistonParts,
  pistonRoom,
  pistonShell,
  pistonStroke,
  underGlass,
} from '../model/piston-scene';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { FieldSubmittedView } from '../runtime/field-session';
import { pistonHand } from '../runtime/grid-solvers/piston';
import type { MainController } from './main-controller';

import './piston-instrument.css';

export const shownPiston = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'piston' && object.appearance === 'piston'
    ? object
    : undefined;

type Piston = NonNullable<FieldSubmittedView['piston']>;
type TrailPoint = Readonly<{ room: number; pressure: number }>;
/** A box in atom sizes, from the inner corner of the closed end. */
type Box = Readonly<{ left: number; right: number; top: number; bottom: number }>;

/** What the numbers and marks are laid over, from the gauge down to the rail. */
const plate: Box = { left: -30, right: 250, top: -50, bottom: 160 };
/** The chart on the screen of fields/field-piston.wgsl, in atom sizes, and the most it shows. */
const sheet = { left: 156, right: 232, top: -22, bottom: 14, bar: 50 } as const;
/** Points of the trail, the seconds between them, and those the atoms need at first to find their places. */
const trail = { points: 260, every: 0.1, from: 1.5 } as const;

/** Pressure against the volume of the argon: the way the piston took, and the level at which liquid boils. */
function PistonChart({ grid, piston }: { grid: GridFieldObject; piston: Piston }) {
  const { longest, height } = pistonRoom(grid.grid),
    way = useRef<{ since: number; points: TrailPoint[] }>({ since: 0, points: [] }),
    { shown, since } = piston;
  if (since < way.current.since) {
    way.current = { since: 0, points: [] };
  }
  if (shown && since > trail.from && since - way.current.since >= trail.every) {
    way.current.since = since;
    way.current.points = [
      ...way.current.points.slice(1 - trail.points),
      { room: piston.length, pressure: shown.pressure },
    ];
  }
  const // The layer counts as one atom thick.
    volume = (room: number) => room * height * argon.nanometres ** 3,
    most = volume(longest),
    x = (nm3: number) => sheet.left + ((sheet.right - sheet.left) * nm3) / most,
    y = (bar: number) =>
      sheet.bottom - ((sheet.bottom - sheet.top) * Math.max(0, Math.min(sheet.bar, bar))) / sheet.bar,
    boils = grid.grid.params.exchange ? boilingPressure(glassTemperature(grid.grid)) : undefined,
    level = boils && argon.bar * boils,
    { points } = way.current,
    heat = shown ? -shown.heat * argon.kilojoules : 0;
  return (
    <g class='piston-chart'>
      <text class='title' x={sheet.left - 10} y={-27.5}>
        Argon, {grid.grid.params.count} atoms in one layer
      </text>
      <path
        class='lines'
        d={[10, 20, 30, 40, 50].map((bar) => `M${sheet.left} ${y(bar)}H${sheet.right}`).join('')}
      />
      <path d={`M${sheet.left} ${sheet.top}V${sheet.bottom}H${sheet.right}`} />
      {[0, 20, 40].map((bar) => (
        <text key={bar} x={sheet.left - 1.5} y={y(bar) + 1} text-anchor='end'>
          {bar}
        </text>
      ))}
      <text x={sheet.left - 10} y={sheet.top + 1}>
        p, bar
      </text>
      {[0, 100, 200, 300, 400].map((nm3) => (
        <text key={nm3} x={x(nm3)} y={sheet.bottom + 4.2} text-anchor='middle'>
          {nm3}
        </text>
      ))}
      <text x={sheet.right} y={sheet.bottom + 8.4} text-anchor='end'>
        V, nm³
      </text>
      {level !== undefined && (
        <>
          <path class='level' d={`M${sheet.left} ${y(level).toFixed(2)}H${sheet.right}`} />
          <text class='level' x={sheet.right} y={y(level) - 1} text-anchor='end'>
            boils at {level.toFixed(1)} bar
          </text>
        </>
      )}
      <polyline
        points={points
          .map(({ room, pressure }) => `${x(volume(room)).toFixed(2)},${y(argon.bar * pressure).toFixed(2)}`)
          .join(' ')}
      />
      {shown && <circle cx={x(volume(piston.length))} cy={y(argon.bar * shown.pressure)} r='1.1' />}
      <text x={sheet.left - 10} y={sheet.bottom + 14.5}>
        {heat < 0 ? 'Heat taken in ' : 'Heat given off '}
        <tspan data-piston-heat>{Math.abs(heat).toFixed(2)}</tspan> kJ/mol
      </text>
    </g>
  );
}

/** What the gauge and the thermometer say, the scale along the glass, and how warm heater and cooler are. */
function PistonPlate({
  grid,
  piston,
  style,
}: {
  grid: GridFieldObject;
  piston: Piston;
  style: Readonly<Record<string, string>>;
}) {
  const { height, longest } = pistonRoom(grid.grid),
    { params } = grid.grid,
    bar = argon.bar * (piston.shown?.pressure ?? piston.pressure),
    kelvin = piston.shown && argon.kelvin * piston.shown.temperature,
    // Where the lower wall of the glass is.
    low = height + pistonShell,
    nm = (length: number) => length / argon.nanometres - pistonShell,
    most = Math.floor((longest + 2 * pistonShell) * argon.nanometres);
  return (
    <svg
      class='piston-plate'
      style={style}
      viewBox={`${plate.left} ${plate.top} ${plate.right - plate.left} ${plate.bottom - plate.top}`}
      role='img'
      aria-label='Pressure, temperature, and pressure against volume'
    >
      {[0, 10, 20, 30, 40, 50].map((mark) => {
        const turn = 2.356 * (mark / 25 - 1);
        return (
          <text
            key={mark}
            class='dial'
            x={15 + 8.3 * Math.sin(turn)}
            y={-28 - 8.3 * Math.cos(turn)}
            text-anchor='middle'
          >
            {mark}
          </text>
        );
      })}
      <text class='dial' x={15} y={-20} text-anchor='middle'>
        bar
      </text>
      <text class='value' x={69} y={-22} text-anchor='end' data-piston-bar={bar.toFixed(1)}>
        {bar.toFixed(1)} bar
      </text>
      <text class='value' x={69} y={-15.8} text-anchor='end' data-piston-kelvin={kelvin?.toFixed(1)}>
        {kelvin === undefined ? '–' : `${kelvin.toFixed(1)} K`}
      </text>
      <path
        class='scale'
        d={Array.from({ length: most + 1 }, (_, k) => `M${nm(k)} ${low}v${k % 5 ? 0.9 : 1.6}`).join('')}
      />
      {[0, 10, 20, 30].map((k) => (
        <text key={k} class='scale' x={nm(k) + 0.7} y={low + 3.2}>
          {k || '0 nm'}
        </text>
      ))}
      <text class='name' x={longest + 9} y={-1.4} text-anchor='end'>
        ARGON
      </text>
      {(['cooler', 'heater'] as const).map((name) => (
        <text
          key={name}
          class={`unit ${name}`}
          x={params[name]}
          y={name === 'heater' ? 131 : 119.6}
          text-anchor='middle'
        >
          {(argon.kelvin * underGlass[name]).toFixed(0)} K
        </text>
      ))}
      <PistonChart grid={grid} piston={piston} />
    </svg>
  );
}

/** What the hand can move: the piston by its handle, the heater and the cooler, with the chart of what the atoms do. */
export function PistonInstrument({
  controller,
  grid,
  piston,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  piston: Piston;
  /** The other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const owner = useRef({}).current;
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner]);
  const taken = useRef<{ x: number; from: number } | undefined>(undefined);
  const { sigma, height } = pistonRoom(grid.grid),
    { params } = grid.grid,
    { origin, column, row } = gridCellAxes(grid, grid.frame),
    place = (x: number, y: number) =>
      viewWorldToCss(view, {
        x: origin.x + sigma * ((x + pistonShell) * column.x + (y + pistonShell) * row.x),
        y: origin.y + sigma * ((x + pistonShell) * column.y + (y + pistonShell) * row.y),
      }),
    perAtom = place(1, 0).x - place(0, 0).x,
    over = ({ left, right, top, bottom }: Box) => {
      const low = place(left, top),
        high = place(right, bottom);
      return {
        left: `${low.x}px`,
        top: `${low.y}px`,
        width: `${high.x - low.x}px`,
        height: `${high.y - low.y}px`,
      };
    },
    patch = (settings: Readonly<Record<string, number>>, key: string) =>
      void controller
        .edit(
          Object.entries(settings).map(([parameter, value]) => ({
            kind: 'patch-grid-parameter' as const,
            target: grid.id,
            parameter,
            value,
          })),
          `piston-${grid.id}-${key}`,
        )
        .catch(() => {
          // The controller reports edit refusal with the rest of the scene's errors.
        });
  const face = piston.length + pistonShell,
    rod = face + pistonParts.piston,
    end = rod + pistonParts.rod,
    middle = height / 2;
  const grip = (
    name: string,
    title: string,
    box: Box,
    from: number,
    move: (to: number) => void,
    letGo?: () => void,
  ) => (
    <div
      class='piston-grip'
      title={title}
      data-piston-grip={name}
      style={over(box)}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.button || controller.replacementPending.value) {
          return;
        }
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        controller.beginPropertyGesture(`piston-${name}`, title, owner);
        taken.current = { x: event.clientX, from };
        move(from);
      }}
      onPointerMove={(event) => {
        event.stopPropagation();
        if (taken.current) {
          move(taken.current.from + (event.clientX - taken.current.x) / perAtom);
        }
      }}
      onPointerUp={(event) => event.stopPropagation()}
      onLostPointerCapture={() => {
        if (taken.current) {
          taken.current = undefined;
          letGo?.();
          controller.endPropertyGesture(owner);
        }
      }}
    />
  );
  const pull = (length: number) =>
      patch({ held: 1, stroke: Math.round(1e4 * pistonStroke(grid.grid, length)) / 1e4 }, 'handle'),
    slide = (key: 'heater' | 'cooler') => (to: number) =>
      patch({ [key]: Math.round(10 * Math.max(-20, Math.min(230, to))) / 10 }, key);
  const blocked =
    params.held && piston.pressure > pistonHand.most / 2 && pistonAsked(grid.grid) < piston.length - 1;
  return (
    <>
      {hand && (
        <>
          {grip(
            'cooler',
            'Slide the cooler',
            { left: params.cooler - 27, right: params.cooler + 27, top: height + 4, bottom: height + 46 },
            params.cooler,
            slide('cooler'),
          )}
          {grip(
            'heater',
            'Slide the heater',
            { left: params.heater - 16, right: params.heater + 16, top: height + 4, bottom: height + 46 },
            params.heater,
            slide('heater'),
          )}
          {grip(
            'piston',
            'Pull or push the piston',
            { left: face, right: rod, top: 0, bottom: height },
            piston.length,
            pull,
            () => patch({ held: 0 }, 'handle'),
          )}
          {grip(
            'handle',
            'Pull or push the handle',
            { left: rod, right: end + pistonParts.handle + 2, top: middle - 16, bottom: middle + 16 },
            piston.length,
            pull,
            () => patch({ held: 0 }, 'handle'),
          )}
        </>
      )}
      {blocked && (
        <span class='piston-blocked' style={{ left: `${place(face, 0).x}px`, top: `${place(face, 0).y}px` }}>
          The hand pushes no harder than {Math.round(argon.bar * pistonHand.most)} bar
        </span>
      )}
      <PistonPlate grid={grid} piston={piston} style={over(plate)} />
    </>
  );
}
