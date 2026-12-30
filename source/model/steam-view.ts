import { pistonAt } from './engine-crank';
import type { GridFieldObject } from './field-document';
import { gridCellAxes } from './grid-field';
import { locoGear } from './loco-gear';
import { locoSizes } from './loco-sizes';
import { mallet, malletMarks, malletSlope } from './mallet';
import { malletBoiler } from './mallet-boiler';
import { gripAt } from './rail-grip';
import { solidEye, solidMeets, solidShown, type SolidEye, type SolidStand } from './solid-camera';
import type { SteamReading } from './steam-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from './view-transform';

/** The grid's nodes, one for each cell of the near cylinder. In the picture its frame spans the whole engine, from the rail up. */
export const steamFrame = { wide: 90, high: 25 } as const;
/**
 * m on the engine: the frame's left edge and how wide it is. It ends before the coupler, which may stand under the controls
 * at the window's edge; the tender goes on behind the card.
 */
export const steamStage = { left: -0.9, wide: 18.23 } as const;
const { left, wide } = steamStage,
  { pivot, rear, axis } = locoSizes,
  /** World units a metre while the frame is one unit wide. */
  unit = 1 / wide,
  /** m that the rail lies under the middle of the window: the steam has the sky above, the desk the ground below. */
  railUnder = 1.58;
export const steamCamera = {
  x: 0.5,
  y: 0.5 + steamFrame.high / steamFrame.wide / 2 - railUnder * unit,
  zoom: 1.443,
} as const;

/** The grid's first node and the steps to the next one along x and y, in the world. */
export type SteamAxes = Readonly<{ origin: ViewPoint; column: ViewPoint; row: ViewPoint }>;
export const steamAxes = (node: GridFieldObject): SteamAxes => gridCellAxes(node, node.frame);
/** Where the engine stands on the screen: CSS pixels a metre, and the rail under the pivot. */
export function steamStands({ origin, column, row }: SteamAxes, view: ViewTransform) {
  const metre = steamFrame.wide / wide,
    along = (pivot - left) * metre - 0.5,
    down = steamFrame.high - 0.5,
    // The bodies are in the round themselves; the plane that the solver knows stays flat.
    flat = { ...view, tilt: undefined, pixelsPerWorld: view.tilt?.flat ?? view.pixelsPerWorld },
    rail = viewWorldToCss(flat, {
      x: origin.x + along * column.x + down * row.x,
      y: origin.y + along * column.y + down * row.y,
    });
  return { scale: flat.pixelsPerWorld * Math.hypot(column.x, column.y) * metre, rail };
}
/** The eye stands by the line, a little over the rails; the sun's last light is low, ahead of the train and on the eye's side. */
export const steamStand: SolidStand = {
  middle: [pivot, 1.75, 0],
  away: 40,
  high: 5,
  lift: 10,
  turns: 0.65,
  sun: { way: [0.8, 0.22, 0.56], middle: [5, 1.8, -4], across: 14.5, up: 5.4 },
};
/** The slope under the engine, a height for a length. */
export const steamSlope = ({ place }: Readonly<{ place: number }>) =>
  malletSlope(place - (locoSizes.long - pivot));
export function steamEye(axes: SteamAxes, view: ViewTransform) {
  const { scale, rail } = steamStands(axes, view);
  return solidEye(view, { x: rail.x, y: rail.y - steamStand.middle[1] * scale, scale }, steamStand);
}
/** CSS pixels of a place on the engine, m from its rear, above the rail and before the plane it is sawn along, on this slope. */
export function steamPlace(eye: SolidEye, slope: number, x: number, y: number, z = 0) {
  const across = x - pivot,
    long = Math.hypot(1, slope);
  return solidShown(eye, [pivot + (across - slope * y) / long, (y + slope * across) / long, z]);
}

const cell = locoSizes.stroke / 48,
  chest = locoSizes.valve.bore / 2,
  /** Heights on the engine of the grid's rows: the bore from its lowest place, the ports, the chest. */
  risen = [
    [0, axis - rear.bore / 2],
    [16, axis + rear.bore / 2],
    [18, rear.valve.y - chest],
    [steamFrame.high, rear.valve.y + chest],
  ] as const;
/** Along `risen`, from one of its two columns to the other. */
function along(value: number, from: 0 | 1) {
  const k = Math.max(0, risen.slice(1, -1).findLastIndex((mark) => mark[from] <= value) + 1),
    [low, up] = [risen[k], risen[k + 1]];
  return low[1 - from] + ((value - low[from]) / (up[from] - low[from])) * (up[1 - from] - low[1 - from]);
}
/** The view for the probes: what they read are the cells of the near cylinder, each where the picture shows its steam. */
export function steamProbeView(view: ViewTransform, axes: SteamAxes, slope: number): ViewTransform {
  const eye = steamEye(axes, view),
    { origin, column, row } = axes,
    middle = steamFrame.wide / 2 - 0.5,
    square = 1 + slope * slope;
  return {
    ...view,
    tilt: undefined,
    own: {
      toCss: ({ x, y }) =>
        steamPlace(
          eye,
          slope,
          rear.cylinder - ((x - origin.x) / column.x - middle) * cell,
          along((y - origin.y) / row.y + 0.5, 0),
          rear.z,
        ),
      toWorld: (css) => {
        const met = solidMeets(eye, css.x, css.y, rear.z),
          [across, up] = [met.x - pivot, met.y].map((value) => value / Math.sqrt(square));
        return {
          x: origin.x + (middle - (pivot + across + slope * up - rear.cylinder) / cell) * column.x,
          y: origin.y + (along(up - slope * across, 1) - 0.5) * row.y,
        };
      },
    },
  };
}

export type SteamRect = Readonly<{ left: number; top: number; right: number; bottom: number }>;
// ---- Colours ----
type Rgb = readonly [number, number, number];
type Colours = Readonly<{ first: Rgb; steps: readonly (readonly [from: number, to: number, colour: Rgb])[] }>;
/** Steam by its pressure, from 1 to 16 bar. */
const barColours: Colours = {
  first: [0.19, 0.2, 0.35],
  steps: [
    [0, 0.25, [0.15, 0.365, 0.545]],
    [0.22, 0.48, [0.17, 0.57, 0.56]],
    [0.45, 0.74, [0.56, 0.72, 0.4]],
    [0.72, 1, [0.93, 0.8, 0.39]],
  ],
};
/** Temperatures along `heatMarks`. */
const heatColours: Colours = {
  first: [0.1, 0.16, 0.34],
  steps: [
    [0, 0.2, [0.17, 0.35, 0.62]],
    [0.2, 0.38, [0.36, 0.67, 0.8]],
    [0.4, 0.52, [0.46, 0.22, 0.42]],
    [0.52, 0.68, [0.74, 0.22, 0.2]],
    [0.66, 0.84, [0.96, 0.56, 0.18]],
    [0.84, 1, [1, 0.95, 0.76]],
  ],
};
/** °C a fifth of the scale apart: the uneven scale shows water, steam and fire alike. */
export const heatMarks = [15, 100, 200, 400, 800, 1400] as const;
/** Bar and °C as 0 to 1 along their scales. */
export const barShare = (bar: number) => Math.max(0, Math.min(1, (bar - 1) / 15));
export function heatShare(celsius: number) {
  const k = Math.max(
    0,
    heatMarks.findLastIndex((mark) => mark <= celsius),
  );
  return k > 4 ? 1 : Math.max(0, (k + (celsius - heatMarks[k]) / (heatMarks[k + 1] - heatMarks[k])) / 5);
}
function mixed({ first, steps }: Colours, share: number) {
  const rgb = steps.reduce<Rgb>((colour, [from, to, next]) => {
    const t = Math.max(0, Math.min(1, (share - from) / (to - from))),
      part = t * t * (3 - 2 * t);
    return colour.map((value, k) => value + (next[k] - value) * part) as unknown as Rgb;
  }, first);
  return `rgb(${rgb.map((value) => Math.round(255 * value)).join(' ')})`;
}
/** A colour along each scale, 0 to 1. */
export const barColour = (share: number) => mixed(barColours, share);
export const heatColour = (share: number) => mixed(heatColours, share);
/** The same scales for the picture. */
export const steamColoursWgsl = (() => {
  const float = (value: number) => value.toFixed(4),
    colour = (rgb: Rgb) => `vec3f(${rgb.map(float).join(', ')})`,
    body = ({ first, steps }: Colours) =>
      `var c = ${colour(first)};\n${steps
        .map(
          ([from, to, next]) => `  c = mix(c, ${colour(next)}, smoothstep(${float(from)}, ${float(to)}, s));`,
        )
        .join('\n')}\n  return c;`,
    pieces = heatMarks
      .slice(0, -1)
      .map(
        (from, k) =>
          `  if (celsius >= ${float(from)}) { s = ${float(k / 5)} + (celsius - ${float(from)}) / ${float(5 * (heatMarks[k + 1] - from))}; }`,
      )
      .join('\n');
  return `const PIVOT = ${float(pivot)};
fn by_pressure(bar: f32) -> vec3f {
  let s = clamp((bar - 1.0) / 15.0, 0.0, 1.0);
  ${body(barColours)}
}
fn by_heat(celsius: f32) -> vec3f {
  var s = 0.0;
${pieces}
  s = min(s, 1.0);
  ${body(heatColours)}
}`;
})();

// ---- What the arrows and curves show ----
export const steamUnits = ['rear', 'front'] as const;
export type SteamUnit = (typeof steamUnits)[number];
/** m/s from which the wheels slip for the instruments, and below which they grip again. */
export const slipping = { from: 0.6, to: 0.2 } as const;
/** N/kg of the rail on a unit's wheels, as it slips and is sanded. */
const gives = (
  unit: SteamUnit,
  slip: number,
  { speed, sand, bare }: Pick<SteamReading, 'speed' | 'sand' | 'bare'>,
) => {
  const u = steamUnits.indexOf(unit);
  return gripAt(9.81 * mallet.driven[u], slip, speed, (sand >> u) & 1, mallet.steep, bare) / 1000;
};
/** The unit whose wheels slip more. */
export const slipsMore = ({ rear_slip, front_slip }: SteamReading): SteamUnit =>
  Math.abs(front_slip) > Math.abs(rear_slip) ? 'front' : 'rear';
/**
 * kN along the rail now, forwards for each unit: what the rail gives its wheels, what its pistons push with and the most the
 * rail can bear; against all of it the hill (below 0 downhill), rolling and the train's brakes. A pull is a mean over
 * 2 s, but while its wheels slip it is that of the moment.
 */
export function steamForces(reading: SteamReading) {
  const { speed, slope, brake, wagons } = reading,
    { engine, tender, wagon, driven, blocks, rolls, rollsFaster, air } = mallet,
    moves = Math.abs(speed) > 0.01,
    mass = engine + tender + wagons * wagon,
    units = steamUnits.map((unit) => {
      const slip = reading[`${unit}_slip`];
      return {
        pull: Math.abs(slip) > slipping.from ? gives(unit, slip, reading) : reading[`${unit}_pull`],
        push: reading[`${unit}_push`],
        limit: reading[`${unit}_limit`],
      };
    }),
    all = (key: 'pull' | 'push' | 'limit') => units[0][key] + units[1][key];
  return {
    units,
    pull: all('pull'),
    push: all('push'),
    limit: all('limit'),
    hill: (mass * 9.81 * slope) / 1000,
    rolling: moves
      ? (Math.sign(speed) * (mass * (rolls + rollsFaster * Math.abs(speed)) + air * speed ** 2)) / 1000
      : 0,
    brakes: moves ? (Math.sign(speed) * (mass - driven[0] - driven[1]) * blocks[1] * brake) / 1000 : 0,
  };
}
/** kN that the rail gives a unit at each slip from 0 to `most` m/s. */
export const gripCurve = (
  unit: SteamUnit,
  reading: Pick<SteamReading, 'speed' | 'sand' | 'bare'>,
  most: number,
) =>
  Array.from({ length: 121 }, (_, k): readonly [slip: number, pull: number] => {
    const slip = most * (k / 120) ** 2;
    return [slip, gives(unit, slip, reading)];
  });

/** Middle of the near piston on the engine. */
export const pistonStands = ({ rear_angle }: Pick<SteamReading, 'rear_angle'>) =>
  locoGear('rear', rear_angle, 1).piston;
/** kN of the steam on the near piston, towards the wheels. */
export const pistonForce = ({
  rear_head: head,
  rear_crank: crank,
}: Pick<SteamReading, 'rear_head' | 'rear_crank'>) =>
  25 * Math.PI * (rear.bore ** 2 * (head - crank) + locoSizes.pistonRod ** 2 * (crank - 1.013));

/** Litres that a unit's piston has swept on each side: away from the wheels, and round its rod. */
const swept = (unit: SteamUnit, angle: number, side: number) => {
  const { stroke, mainRod, pistonRod } = locoSizes,
    { bore } = locoSizes[unit],
    along = pistonAt({ radius: stroke / 2, rod: mainRod }, angle);
  return 250 * Math.PI * (side ? (bore ** 2 - pistonRod ** 2) * (stroke - along) : bore ** 2 * along);
};
/**
 * Pressure over volume of both sides of a unit's near piston, from the oldest mark to the newest, as far as the indicator has
 * drawn yet, and kJ a turn of a loop that is closed.
 */
export function indicatorLoops(unit: SteamUnit, indicator: ArrayLike<number>, angle: number) {
  const now = Math.floor(((((angle / (2 * Math.PI)) % 1) + 1) % 1) * malletMarks);
  return [0, 1].map((side) => {
    const points = Array.from({ length: malletMarks }, (_, k): readonly [litres: number, bar: number] => {
        const mark = (now + 1 + k) % malletMarks;
        return [swept(unit, ((mark + 0.5) / malletMarks) * 2 * Math.PI, side), indicator[2 * mark + side]];
      }).filter(([, bar]) => bar > 0),
      closed = points.length === malletMarks;
    return {
      points,
      now: swept(unit, angle, side),
      // bar times litres are tenths of a kJ.
      work: closed
        ? points.reduce((sum, [v, bar], k) => {
            const [next, then] = points[(k + 1) % malletMarks];
            return sum + ((bar + then) / 2) * (next - v) * 0.1;
          }, 0)
        : undefined,
    };
  });
}
/** °C of the gas on its way through the tubes, by the share of the way: the boiler's own exchange with walls as hot as the water. */
export function gasCelsius({ fire, boiler_celsius, draught, burns }: SteamReading, share: number) {
  const flows = Math.max(0.02, draught + burns);
  return (
    boiler_celsius +
    (fire - boiler_celsius) *
      Math.exp((-malletBoiler.tubes * flows ** -0.2 * Math.max(0, Math.min(1, share))) / 1150)
  );
}
