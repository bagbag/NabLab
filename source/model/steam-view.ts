import { pistonAt } from './engine-crank';
import type { GridFieldObject } from './field-document';
import { gridCellAxes } from './grid-field';
import { locoBoiler } from './loco-boiler';
import { indicatorMarks } from './loco-gauges';
import { cylinderAt } from './loco-parts';
import { gripAt, locomotive, slopeAt } from './locomotive';
import { solidEye, solidMeets, solidShown, type SolidEye, type SolidStand } from './solid-camera';
import type { SteamReading, SteamState } from './steam-scene';
import {
  clearEdges,
  createViewTransform,
  viewWorldToCss,
  type ViewPoint,
  type ViewRaster,
  type ViewTransform,
} from './view-transform';

/** The grid's nodes, one for each cell of the near cylinder. In the picture its frame spans the whole engine, from the rail up. */
export const steamFrame = { wide: 90, high: 25 } as const;
/** m from the rear buffers: the frame's left edge, how wide it is, and where the engine turns with the slope. */
export const steamStage = { left: -0.15, wide: 11.3, pivot: 5.5 } as const;
const { left, wide, pivot } = steamStage,
  /** World units a metre while the frame is one unit wide. */
  unit = 1 / wide,
  /** The rail lies half a metre under the middle of the window, so that the instruments have room below. */
  railUnder = 0.5;
export const steamCamera = {
  x: 0.5,
  y: 0.5 + steamFrame.high / steamFrame.wide / 2 - railUnder * unit,
  zoom: 1.35,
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
/** The eye stands by the line, a little over the rails; the morning's sun is low, ahead of the train and on the eye's side. */
export const steamStand: SolidStand = {
  middle: [pivot, 1.75, 0],
  away: 24,
  high: 3.1,
  lift: 6,
  turns: 0.65,
  sun: { way: [0.8, 0.27, 0.56], middle: [2.6, 1.6, 0], across: 13.5, up: 4.6 },
};
/** The near cylinder once more, enlarged: its middle on the engine, metres across, and an eye of its own close by. */
export const steamClose = { x: 7.5, y: 0.722, wide: 1.4 } as const;
export const steamCloseStand: SolidStand = {
  ...steamStand,
  middle: [steamClose.x, steamClose.y, cylinderAt],
  away: 7,
  high: 1.15,
  lift: 1.5,
};
/** The slope under the engine, a height for a length. */
export const steamSlope = ({ place }: SteamReading) => slopeAt(place - locomotive.vehicles[0]);
/** `wide` and `high`: the size of its picture in CSS pixels. The cylinder stays in its middle as the engine tilts. */
export function steamCloseEye(view: ViewTransform, slope: number, wide: number, high: number) {
  const scale = wide / steamClose.wide,
    up = slope * (steamClose.x - pivot);
  return solidEye(view, { x: wide / 2, y: high / 2 + up * scale, scale }, steamCloseStand);
}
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

const { bore } = locomotive.size,
  cell = locomotive.size.stroke / 48,
  /** Heights on the engine of the grid's rows: the bore from its lowest place, the ports, the chest. */
  risen = [
    [0, 0.59 - bore / 2],
    [16, 0.59 + bore / 2],
    [18, 0.925],
    [steamFrame.high, 1.125],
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
          7.52 - ((x - origin.x) / column.x - middle) * cell,
          along((y - origin.y) / row.y + 0.5, 0),
          cylinderAt,
        ),
      toWorld: (css) => {
        const met = solidMeets(eye, css.x, css.y, cylinderAt),
          [across, up] = [met.x - pivot, met.y].map((value) => value / Math.sqrt(square));
        return {
          x: origin.x + (middle - (pivot + across + slope * up - 7.52) / cell) * column.x,
          y: origin.y + (along(up - slope * across, 1) - 0.5) * row.y,
        };
      },
    },
  };
}

export type SteamRect = Readonly<{ left: number; top: number; right: number; bottom: number }>;
/**
 * Where the instruments stand, in CSS pixels: under the track as the scene opens, clear of the panels. They stay there
 * while the picture is moved. Only a large window has room for the near cylinder once more, enlarged.
 */
export function steamLayout(raster: ViewRaster, node: SteamAxes, heat: boolean) {
  const clear = clearEdges(raster),
    { scale, rail } = steamStands(node, createViewTransform(steamCamera, raster)),
    room = {
      left: clear.left + 12,
      right: clear.right,
      top: rail.y + 0.62 * scale + 28,
      bottom: clear.bottom - 8,
    },
    big = room.right - room.left > 1500 && room.bottom - room.top > 330,
    dials = big ? 520 : Math.min(300, (room.right - room.left) * 0.45),
    legend = big ? 170 : 104,
    top = big ? Math.max(room.top, room.bottom - 390) : room.top,
    bottom = Math.min(room.bottom, top + (big ? 380 : 236)),
    /** In the temperature view it ends before the firebox's curve begins. */
    closeWide = Math.min(1.4 * (bottom - top - 30), heat ? rail.x - 2.75 * scale - 90 - room.left : Infinity),
    close: SteamRect | undefined = big
      ? {
          // In the temperature view the curve stands under the boiler, so the cylinder goes to its left.
          left: heat ? room.left : room.right - legend - 34 - closeWide,
          right: heat ? room.left + closeWide : room.right - legend - 34,
          top: top - 10,
          bottom: top - 10 + closeWide / 1.4,
        }
      : undefined,
    chart: SteamRect = {
      left: room.left + dials + (big ? 90 : 58),
      right: (close?.left ?? room.right - legend) - (big ? 50 : 26),
      top: top + (big ? 40 : 34),
      bottom: bottom - (big ? 62 : 42),
    };
  return {
    big,
    room: { ...room, top, bottom },
    /** Where the panels begin: with the diagrams, or with speed and pull alone. */
    panel: (open: boolean) => (open ? top : bottom - (2.5 * dials) / (big ? 7 : 7.2)),
    dials,
    close,
    chart,
    legend: room.right - legend,
  };
}
/** Whether there is something to tell beside the gauges: in Pressure once the wheels have turned a little. */
export const steamTells = ({ reading, indicator }: SteamState, heat: boolean) =>
  heat ? reading.time > 0 : indicator.some((bar) => bar > 0);

// ---- Colours ----
type Rgb = readonly [number, number, number];
type Colours = Readonly<{ first: Rgb; steps: readonly (readonly [from: number, to: number, colour: Rgb])[] }>;
/** Steam by its pressure, from 1 to 12 bar. */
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
export const barShare = (bar: number) => Math.max(0, Math.min(1, (bar - 1) / 11));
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
  let s = clamp((bar - 1.0) / 11.0, 0.0, 1.0);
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
const { size, weight, carriage, driven, rolls, rollsFaster, air, blocks } = locomotive,
  mass = weight + 3 * carriage;
/** m/s from which the wheels slip for the instruments, and below which they grip again. */
export const slipping = { from: 0.6, to: 0.2 } as const;
/**
 * kN along the rail now: what the rail gives the wheels, what the pistons push with and the most the rail can bear, all
 * forwards; against it the hill (below 0 downhill), rolling and the carriages' brakes. The pull is a mean over 2 s, but
 * while the wheels slip it is that of the moment.
 */
export function steamForces({ pull, push, limit, slip, speed, sand, slope, brake }: SteamReading) {
  const moves = Math.abs(speed) > 0.01;
  return {
    pull: Math.abs(slip) > slipping.from ? gripAt(9.81 * driven, slip, speed, sand) / 1000 : pull,
    push,
    limit,
    hill: (mass * 9.81 * slope) / 1000,
    rolling: moves
      ? (Math.sign(speed) *
          (weight * rolls[0] +
            3 * carriage * rolls[1] +
            mass * rollsFaster * Math.abs(speed) +
            air * speed ** 2)) /
        1000
      : 0,
    brakes: moves ? (Math.sign(speed) * 3 * carriage * blocks[1] * brake) / 1000 : 0,
  };
}
/** kN that the rail gives at each slip from 0 to `most` m/s. */
export const gripCurve = ({ speed, sand }: Pick<SteamReading, 'speed' | 'sand'>, most: number) =>
  Array.from({ length: 121 }, (_, k): readonly [slip: number, pull: number] => {
    const slip = most * (k / 120) ** 2;
    return [slip, gripAt(9.81 * driven, slip, speed, sand) / 1000];
  });

/** Middle of the near piston on the engine. */
export const pistonStands = ({ angle }: Pick<SteamReading, 'angle'>) =>
  7.52 + size.stroke / 2 - pistonAt({ radius: size.stroke / 2, rod: size.rod }, angle);
/** kN of the steam on the near piston, towards the wheels. */
export const pistonForce = ({ left: head, right: crank }: Pick<SteamReading, 'left' | 'right'>) =>
  100 * (Math.PI / 4) * size.bore ** 2 * (head - crank * (1 - size.rodTakes) - 1.013 * size.rodTakes);

const litres = 1000 * (Math.PI / 4) * size.bore ** 2,
  /** Litres that the piston has swept on each side: away from the wheels, and round its rod. */
  swept = (angle: number, side: number) => {
    const along = pistonAt({ radius: size.stroke / 2, rod: size.rod }, angle);
    return side ? litres * (1 - size.rodTakes) * (size.stroke - along) : litres * along;
  };
/** Litres of a whole stroke. */
export const sweptAll = litres * size.stroke;
/**
 * Pressure over volume of both sides of the near piston, from the oldest mark to the newest, as far as the indicator has
 * drawn yet, and kJ a turn of a loop that is closed.
 */
export function indicatorLoops(indicator: ArrayLike<number>, angle: number) {
  const now = Math.floor(((((angle / (2 * Math.PI)) % 1) + 1) % 1) * indicatorMarks);
  return [0, 1].map((side) => {
    const points = Array.from({ length: indicatorMarks }, (_, k): readonly [litres: number, bar: number] => {
        const mark = (now + 1 + k) % indicatorMarks;
        return [swept(((mark + 0.5) / indicatorMarks) * 2 * Math.PI, side), indicator[2 * mark + side]];
      }).filter(([, bar]) => bar > 0),
      closed = points.length === indicatorMarks;
    return {
      points,
      now: swept(angle, side),
      // bar times litres are tenths of a kJ.
      work: closed
        ? points.reduce((sum, [v, bar], k) => {
            const [next, then] = points[(k + 1) % indicatorMarks];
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
      Math.exp((-locoBoiler.tubes * flows ** -0.2 * Math.max(0, Math.min(1, share))) / 1150)
  );
}
