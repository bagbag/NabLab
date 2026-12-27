import { useEffect, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridCellAxes } from '../model/grid-field';
import {
  boilingPressure,
  glassTemperature,
  pistonAsked,
  pistonParts,
  pistonRoom,
  pistonShell,
  pistonStroke,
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

/** Where the chart stands on the board, clear of the tools above and to the right of it. */
const chart: Box = { left: 152, right: 226, top: -29, bottom: 24 };
/** Its drawing, in tenths of an atom size, and the pressure at its upper end. */
const sheet = {
  width: 740,
  height: 530,
  left: 70,
  right: 720,
  top: 20,
  bottom: 390,
  pressure: 0.06,
} as const;
/** Points of the trail, the seconds between them, and those the atoms need at first to find their places. */
const trail = { points: 260, every: 0.1, from: 1.5 } as const;

/** In chalk: pressure against the room the atoms have, the way the piston took, and the level at which liquid boils. */
function PistonChart({ grid, piston }: { grid: GridFieldObject; piston: Piston }) {
  const { longest } = pistonRoom(grid.grid),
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
  const x = (room: number) => sheet.left + ((sheet.right - 30 - sheet.left) * room) / longest,
    y = (pressure: number) =>
      sheet.bottom - (sheet.bottom - sheet.top - 20) * Math.max(0, Math.min(1, pressure / sheet.pressure)),
    level = grid.grid.params.exchange ? boilingPressure(glassTemperature(grid.grid)) : undefined,
    { points } = way.current,
    heat = shown ? -shown.heat : 0;
  return (
    <svg
      class='piston-chart'
      viewBox={`0 0 ${sheet.width} ${sheet.height}`}
      role='img'
      aria-label='Pressure against the room the atoms have'
    >
      <path
        d={`M ${sheet.left - 10} ${sheet.top + 18} l 10 -18 l 10 18 M ${sheet.left} ${sheet.top} V ${sheet.bottom} H ${sheet.right} m -18 -10 l 18 10 l -18 10`}
      />
      <text x={sheet.left + 24} y={sheet.top + 34}>
        Pressure
      </text>
      <text x={sheet.right} y={sheet.bottom + 48} text-anchor='end'>
        Room
      </text>
      {level !== undefined && (
        <path class='level' d={`M ${sheet.left} ${y(level).toFixed(1)} H ${sheet.right - 30}`} />
      )}
      <polyline
        points={points
          .map(({ room, pressure }) => `${x(room).toFixed(1)},${y(pressure).toFixed(1)}`)
          .join(' ')}
      />
      {shown && <circle cx={x(piston.length)} cy={y(shown.pressure)} r='11' />}
      <text class='heat' x={sheet.left} y={sheet.height - 22}>
        {heat < 0 ? 'Heat taken in ' : 'Heat given off '}
        <tspan data-piston-heat>{Math.abs(heat).toFixed(1)}</tspan>
      </text>
    </svg>
  );
}

/** What the hand can move: the piston by its handle, the lamp and the ice, with the chart of what the atoms do. */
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
    slide = (key: 'lamp' | 'ice') => (to: number) =>
      patch({ [key]: Math.round(10 * Math.max(-20, Math.min(230, to))) / 10 }, key);
  const blocked =
    params.held && piston.pressure > pistonHand.most / 2 && pistonAsked(grid.grid) < piston.length - 1;
  return (
    <>
      {hand && (
        <>
          {grip(
            'ice',
            'Slide the ice',
            { left: params.ice - 27, right: params.ice + 27, top: height + 4, bottom: height + 46 },
            params.ice,
            slide('ice'),
          )}
          {grip(
            'lamp',
            'Slide the lamp',
            { left: params.lamp - 16, right: params.lamp + 16, top: height + 4, bottom: height + 46 },
            params.lamp,
            slide('lamp'),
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
          The atoms push back too hard
        </span>
      )}
      <div class='piston-board' style={over(chart)}>
        <PistonChart grid={grid} piston={piston} />
      </div>
    </>
  );
}
