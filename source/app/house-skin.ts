import type { GridDefinition } from '../model/grid-field';
import {
  houseArea,
  houseColdFaces,
  houseLayout,
  houseOpenings,
  houseRooms,
  type HouseOpening,
  type Metres,
} from '../model/house-scene';
import { unitStreams } from '../model/house-unit';
import type { ViewTransform } from '../model/view-transform';
import { fieldPalette } from '../palettes';
import type { HouseReading } from '../runtime/house-gauge';
import { paintGarden, paintHome, snowBelow } from './home-pictures';
import { clipAround, pens, wordSize } from './skin-pens';
import { paintDrops } from './window-skin';

/** A house cut open. (`x`, `y`) is the foot of its left-hand wall and `unit` a metre, both in CSS px. */
export type HouseSkin = Readonly<{
  id: string;
  x: number;
  y: number;
  scale: number;
  /** °C. */
  outside: number;
  open: readonly string[];
  fire: boolean;
  /** What the air's colours show, which the rooms' figures follow. */
  shown: 'fresh' | 'warmth' | 'humidity' | undefined;
  /** What steams: ids of `houseSteam`. */
  steam: readonly string[];
  /** In whole % and °C, and air changes an hour. */
  rooms?: readonly Readonly<{ fresh: number; celsius: number; humidity: number }>[];
  changes?: number;
  /** How wet each of `houseColdFaces` is, 0 to 1. */
  wet?: readonly number[];
  /** Its ventilation unit's: the streams in °C, and the heat lost, by it and through a window, in W. */
  unit?: Readonly<Record<'supply' | 'extract' | 'exhaust' | 'lost' | 'window', number>>;
  /** Everything it draws in place of the objects' own marks. */
  covers: readonly string[];
}>;

/** A reading rounded to what is shown, so that the skin repaints only when a figure changes. */
export function shownReading(
  { rooms, changes, drawn, water }: HouseReading,
  { unit, fan, recovery, outside }: GridDefinition['params'],
): Pick<HouseSkin, 'rooms' | 'changes' | 'wet' | 'unit'> {
  const streams = unit ? unitStreams(fan, recovery === 1, outside, drawn) : undefined,
    all = changes + (unit ? fan / (houseArea * houseLayout.depth) : 0);
  return {
    rooms: rooms.map(({ fresh, celsius, humidity }) => ({
      fresh: Math.round(100 * fresh),
      celsius: Math.round(celsius),
      humidity: Math.round(100 * humidity),
    })),
    changes: all < 2 ? Math.round(10 * all) / 10 : all < 10 ? Math.round(all) : 5 * Math.round(all / 5),
    // Under a tenth of this the film is too thin to see.
    wet: water.map((film) => Math.floor(Math.min(10, film / 8)) / 10),
    ...(streams && {
      unit: {
        extract: Math.round(drawn),
        supply: Math.round(streams.supply),
        exhaust: Math.round(streams.exhaust),
        lost: 10 * Math.round(streams.lost / 10),
        window: 10 * Math.round(streams.window / 10),
      },
    }),
  };
}

const { ports } = houseLayout.unit;
/** The plates' gaps, by turns with fresh air that comes down and stale air that rises. */
export const unitLanes = Array.from({ length: 8 }, (_, k) => ({
  x: 4.45 + 0.3 * k,
  ...(k % 2 === 0 ? { fresh: true, low: 6.02, high: 7.34 } : { fresh: false, low: 6.3, high: 7.08 }),
}));
type Points = readonly (readonly [x: number, up: number])[];
/** The ducts in the way of the air, and the space over or under the plates that each opens to. */
export const unitDucts: readonly Readonly<{
  from: 'outside' | 'supply' | 'extract' | 'exhaust';
  points: Points;
  header?: Metres;
}>[] = [
  {
    from: 'outside',
    points: [
      [3.625, 8.05],
      [3.625, 7.42],
      [4.25, 7.42],
    ],
    header: [4.28, 6.72, 7.3, 7.54],
  },
  {
    from: 'supply',
    points: [
      [4.25, 5.94],
      [0.875, 5.94],
      [0.875, 5.24],
    ],
    header: [4.28, 6.72, 5.84, 6.06],
  },
  {
    from: 'supply',
    points: [
      [4.1, 5.94],
      [4.1, 2.625],
      [0.875, 2.625],
      [0.875, 2.49],
    ],
  },
  {
    from: 'extract',
    points: [
      [10.125, 2.49],
      [10.125, 2.625],
      [9.375, 2.625],
      [9.375, 5.94],
      [7, 5.94],
      [7, 6.23],
      [6.75, 6.23],
    ],
    header: [4.28, 6.72, 6.12, 6.34],
  },
  {
    from: 'exhaust',
    points: [
      [6.75, 7.16],
      [7.375, 7.16],
      [7.375, 8.05],
    ],
    header: [4.28, 6.72, 7.04, 7.26],
  },
];
/** Where the outside temperature is written, in metres from the house. */
const outsideAt = -2.6;
/** The color of air in the temperature view, 0 to 40 °C. */
const warmth = (celsius: number) => {
  const at = 4 * Math.round(255 * Math.max(0, Math.min(1, celsius / 40)));
  return `rgb(${fieldPalette('cold-warm')
    .rgba.slice(at, at + 3)
    .join()})`;
};

const { stairs, roof, chimney, stove, storeys, width, wall } = houseLayout;
const dark = '#3f3d3b',
  white = '#fbfcfa',
  ink = '#22323e';

export function paintHouse(context: CanvasRenderingContext2D, skin: HouseSkin, view: ViewTransform): void {
  const { cssWidth, cssHeight } = view.raster;
  const unit = skin.scale;
  const reach = (2 * (cssWidth + cssHeight)) / unit;
  const { linear } = pens(context);
  const isOpen = (id: HouseOpening['id']) => skin.open.includes(id);
  // Everything is given in metres with y up; the context has y down.
  const rect = (color: string | CanvasGradient, left: number, right: number, from: number, to: number) => {
    context.fillStyle = color;
    context.fillRect(left, -to, right - left, to - from);
  };
  const round = (
    color: string | CanvasGradient,
    left: number,
    right: number,
    from: number,
    to: number,
    r: number,
  ) => {
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(left, -to, right - left, to - from, r);
    context.fill();
  };
  const oval = (color: string, x: number, up: number, rx: number, ry: number, turn = 0) => {
    context.fillStyle = color;
    context.beginPath();
    context.ellipse(x, -up, rx, ry, turn, 0, 2 * Math.PI);
    context.fill();
  };
  const path = (color: string | CanvasGradient, points: readonly (readonly [number, number])[]) => {
    context.fillStyle = color;
    context.beginPath();
    points.forEach(([x, up]) => context.lineTo(x, -up));
    context.closePath();
    context.fill();
  };
  const line = (color: string, thick: number, points: readonly (readonly [number, number])[]) => {
    context.strokeStyle = color;
    context.lineWidth = thick;
    context.beginPath();
    points.forEach(([x, up]) => context.lineTo(x, -up));
    context.stroke();
  };
  const warm = Math.max(0, Math.min(1, (skin.outside + 5) / 35));
  const mix = (cold: readonly number[], hot: readonly number[]) =>
    `rgb(${cold.map((c, i) => Math.round(c + (hot[i] - c) * warm)).join()})`;

  context.save();
  context.translate(skin.x, skin.y);
  context.scale(unit, unit);

  // The rooms, the stairwell, the stove's pipe and the flue show the air; all else is painted over it.
  context.save();
  context.beginPath();
  context.rect(-reach, -reach, 2 * reach, 2 * reach);
  const air = ([left, right, from, to]: Metres) => context.rect(left, -to, right - left, to - from);
  air([wall, width - wall, storeys[0].floor, storeys[1].ceiling]);
  air([width - wall, stove.pipe[1], stove.pipe[2], stove.pipe[3]]);
  air([...chimney.flue, stove.pipe[2], chimney.top]);
  for (const { id, kind, gap } of houseOpenings) {
    if (kind === 'window' && isOpen(id)) {
      air(gap);
    }
  }
  context.clip('evenodd');
  paintGarden(context, 'house', skin.outside, reach);
  paintOutdoorAir();
  context.restore();

  paintHome(context, 'house');
  paintEdges();
  if (skin.outside < snowBelow) {
    paintSnow();
  }
  if (skin.unit) {
    paintUnit(skin.unit);
  }
  paintStove();
  paintCowl();
  houseOpenings.forEach(paintOpening);
  paintSteam();
  paintDew();
  paintWords();
  context.restore();

  /**
   * The air outside is the field's own. It shows round an open window and over the chimney, where stale air streams out,
   * and melts into the sky before the grid ends.
   */
  function paintOutdoorAir() {
    context.globalCompositeOperation = 'destination-out';
    const hole = (x: number, up: number, rx: number, ry: number) => {
      context.save();
      context.translate(x, -up);
      context.scale(rx, ry);
      const fade = context.createRadialGradient(0, 0, 0, 0, 0, 1);
      for (const [at, share] of [
        [0, 1],
        [0.35, 0.8],
        [0.7, 0.28],
        [1, 0],
      ]) {
        fade.addColorStop(at, `rgba(0,0,0,${share})`);
      }
      context.fillStyle = fade;
      context.fillRect(-1, -1, 2, 2);
      context.restore();
    };
    for (const { id, kind, gap } of houseOpenings) {
      if (kind === 'window' && isOpen(id)) {
        hole(gap[0] === 0 ? 0 : width, (gap[2] + gap[3]) / 2 + 0.25, 2.6, 1.7);
      }
    }
    if (isOpen('chimney-flap')) {
      hole((chimney.left + chimney.right) / 2, chimney.top + 0.5, 1.7, 1.7);
    }
    if (skin.unit) {
      hole((ports.exhaust[0] + ports.exhaust[1]) / 2, ports.exhaust[3] + 0.4, 1.3, 1.3);
    }
    context.globalCompositeOperation = 'source-over';
  }

  /** The streams in their ducts, each as warm as it is painted, and the plates they pass each other between. */
  function paintUnit({ supply, extract, exhaust }: NonNullable<HouseSkin['unit']>) {
    const celsius = { outside: skin.outside, supply, extract, exhaust },
      [left, right, bottom, top] = houseLayout.unit.box,
      metal = '#7d8d97';
    context.lineJoin = 'round';
    for (const { points } of unitDucts) {
      line(metal, 0.2, points);
    }
    for (const { points, from } of unitDucts) {
      line(warmth(celsius[from]), 0.14, points);
    }
    // Hoods against the rain, open at the sides.
    for (const [from, to] of [ports.intake, ports.exhaust]) {
      round(metal, from - 0.12, to + 0.12, 8.16, 8.26, 0.04);
      rect(metal, from - 0.03, from, 7.8, 8.2);
      rect(metal, to, to + 0.03, 7.8, 8.2);
    }
    for (const [from, to, , high] of [ports.living, ports.bedroom, ports.kitchen, ports.bath]) {
      round(white, from - 0.08, to + 0.08, high - 0.04, high + 0.01, 0.02);
    }
    round('#e4e9ea', left - 0.06, right + 0.06, bottom - 0.06, top + 0.06, 0.1);
    round('#51636f', left, right, bottom, top, 0.06);
    for (const { from, header } of unitDucts) {
      if (header) {
        rect(warmth(celsius[from]), ...header);
      }
    }
    for (const { x, fresh, low, high } of unitLanes) {
      const [above, below] = fresh ? [skin.outside, supply] : [exhaust, extract];
      rect('#51636f', x - 0.15, x + 0.15, low + 0.04, high - 0.04);
      rect(
        linear(
          0,
          -high,
          0,
          -low,
          [0, 0.25, 0.5, 0.75, 1].map((at) => warmth(above + at * (below - above))),
        ),
        x - 0.13,
        x + 0.13,
        low,
        high,
      );
    }
  }

  /** The air's colour fades within half a cell of a wall: plaster and brick overlap it. */
  function paintEdges() {
    const [low, high] = stove.pipe.slice(2),
      [from, to] = chimney.flue,
      edge = (color: string, points: Parameters<typeof line>[2]) => line(color, 0.036, points);
    context.save();
    clipAround(context, reach, () => {
      for (const { id, kind, gap } of houseOpenings) {
        if (kind === 'door' || (kind === 'window' && isOpen(id))) {
          context.rect(gap[0] - 0.05, -gap[3], gap[1] - gap[0] + 0.1, gap[3] - gap[2]);
        }
      }
      context.rect(width - wall - 0.05, -high, wall + 0.1, high - low);
    });
    for (const { floor, ceiling } of storeys) {
      for (const [a, b] of [
        [wall, stairs[0] - wall],
        [stairs[1] + wall, width - wall],
      ]) {
        edge('#bdb5a6', [
          [a, floor],
          [a, ceiling],
          [b, ceiling],
          [b, floor],
        ]);
      }
    }
    edge('#bdb5a6', [
      [stairs[0], 0],
      [stairs[0], storeys[1].ceiling],
      [stairs[1], storeys[1].ceiling],
      [stairs[1], 0],
    ]);
    context.restore();
    for (const { kind, gap } of houseOpenings) {
      if (kind === 'door') {
        edge('#bdb5a6', [
          [gap[0], gap[3]],
          [gap[1], gap[3]],
        ]);
      }
    }
    edge('#8a5745', [
      [width - wall, high],
      [from, high],
      [from, chimney.top],
    ]);
    edge('#8a5745', [
      [width - wall, low],
      [to, low],
      [to, chimney.top],
    ]);
  }

  /** Snow on both slopes of the roof and on the chimney. */
  function paintSnow() {
    const { left, right, eaves, ridge } = roof,
      middle = (left + right) / 2,
      slope = (ridge - eaves) / (middle - left),
      /** The tiles' outer face. */
      face = 0.25,
      low = eaves - 0.25 * slope + face;
    path(linear(0, -ridge - 0.5, 0, -eaves, ['#fdfcfa', '#dfe8f2']), [
      [left - 0.25, low],
      [middle, ridge + face],
      [right + 0.25, low],
      [right + 0.22, low + 0.1],
      [middle + 0.2, ridge + face + 0.07],
      [middle, ridge + face + 0.12],
      [middle - 0.2, ridge + face + 0.07],
      [left - 0.22, low + 0.1],
    ]);
  }

  function paintStove() {
    const { left, top, fire } = stove;
    const [, , low, high] = fire;
    const right = width - wall;
    const iron = linear(0, -top, 0, 0, ['#4b4a49', '#2c2b2b', '#1f1e1e']);
    // Firebrick behind the fire.
    rect('rgba(66,44,32,.4)', left, right, low, high);
    if (skin.fire) {
      // Only a glow: the hot air itself is the field's.
      const glow = context.createRadialGradient(9.95, -low, 0.02, 9.95, -low, 0.6);
      glow.addColorStop(0, 'rgba(255,170,60,.9)');
      glow.addColorStop(1, 'rgba(255,110,30,0)');
      context.save();
      context.beginPath();
      context.rect(left, -high, right - left, high - low);
      context.clip();
      context.fillStyle = glow;
      context.fillRect(left, -high, 1.2, high - low);
      for (const [x, tall, color] of [
        [9.82, 0.3, '#ff9d3c'],
        [9.98, 0.4, '#ffc04d'],
        [10.12, 0.28, '#ff8a35'],
      ] as const) {
        path(color, [
          [x - 0.09, low + 0.08],
          [x - 0.05, low + 0.6 * tall],
          [x + 0.01, low + tall],
          [x + 0.06, low + 0.5 * tall],
          [x + 0.09, low + 0.08],
        ]);
      }
      context.restore();
    }
    for (const [x, turn] of [
      [9.9, 0.08],
      [10.06, -0.1],
    ]) {
      context.save();
      context.translate(x, -(low + 0.06));
      context.rotate(turn);
      context.fillStyle = '#6f4a30';
      context.beginPath();
      context.roundRect(-0.2, -0.045, 0.4, 0.09, 0.03);
      context.fill();
      context.restore();
    }
    // Cast iron on legs, with a wider plate on top.
    for (const x of [left + 0.06, right - 0.14]) {
      rect('#242323', x, x + 0.08, 0, 0.08);
    }
    round(iron, left, right + 0.02, 0.06, low + 0.01, 0.02);
    rect('rgba(255,255,255,.09)', left, right, low - 0.02, low + 0.005);
    round(iron, left, right + 0.02, high - 0.016, top - 0.04, 0.02);
    round('#3a3938', left - 0.05, right + 0.02, top - 0.05, top + 0.016, 0.02);
    rect('rgba(255,255,255,.16)', left - 0.03, right, top + 0.002, top + 0.014);
    rect('rgba(255,255,255,.07)', left + 0.12, right - 0.12, high + 0.06, high + 0.075);
    // Its door stands open.
    round('#3a3938', left - 0.06, left - 0.015, low, high, 0.015);
    round('#b98f4e', left - 0.1, left - 0.06, low + 0.2, low + 0.3, 0.012);
  }

  /** The slab that keeps the rain off the chimney's rim, and the top of its foot. */
  function paintCowl() {
    const { left, right, flue, top } = chimney;
    rect(dark, width, left, stove.top, stove.top + 0.05);
    rect(dark, left - 0.07, flue[0], top - 0.02, top + 0.1);
    rect(dark, flue[1], right + 0.07, top - 0.02, top + 0.1);
  }

  function paintOpening({ id, kind, gap: [left, right, from, to] }: HouseOpening) {
    const opened = isOpen(id);
    const glass = mix([150, 184, 206], [196, 216, 214]);
    if (kind === 'flap') {
      const [x, up] = [(left + right) / 2, (from + to) / 2];
      line(
        dark,
        0.055,
        opened
          ? [
              [x, from - 0.02],
              [x, to + 0.02],
            ]
          : [
              [left, up - 0.05],
              [right, up + 0.05],
            ],
      );
      oval('#c4cdcf', right + 0.09, up, 0.055, 0.055);
      line(
        '#c4cdcf',
        0.035,
        opened
          ? [
              [right + 0.09, up],
              [right + 0.09, up + 0.2],
            ]
          : [
              [right + 0.09, up],
              [right + 0.29, up],
            ],
      );
      return;
    }
    if (kind === 'door') {
      if (opened) {
        // Swung round against the wall beside it, seen nearly from its edge.
        const side = left < 5 ? -1 : 1;
        const hinge = side < 0 ? left : right;
        path('#e9e4d9', [
          [hinge, from + 0.04],
          [hinge + 0.3 * side, from - 0.0],
          [hinge + 0.3 * side, to - 0.02],
          [hinge, to],
        ]);
        oval('#b98f4e', hinge + 0.24 * side, from + 1, 0.025, 0.025);
      } else {
        rect('#c9bfae', left, right, from + houseLayout.underDoor, to);
        rect('#efeadf', left + 0.08, right - 0.08, from + houseLayout.underDoor, to);
        rect(ink, left + 0.08, left + 0.095, from + houseLayout.underDoor, to);
        oval(ink, left + 0.04, from + 1, 0.03, 0.03);
        oval(ink, right - 0.04, from + 1, 0.03, 0.03);
      }
      return;
    }
    const inward = left === 0 ? 1 : -1;
    const outer = left === 0 ? left : right;
    if (!opened) {
      rect('#dce6ea', left, right, from, to);
      rect(white, left + 0.07, right - 0.07, from, to);
      rect(glass, left + 0.1, right - 0.1, from + 0.09, to - 0.09);
    }
    // The sill outside and the frame round the gap.
    rect(
      white,
      Math.min(outer, outer - 0.09 * inward),
      Math.max(outer + 0.3 * inward, outer),
      from - 0.06,
      from,
    );
    rect(white, left - 0.02, right + 0.02, to, to + 0.05);
    if (opened) {
      const inner = outer + wall * inward;
      context.globalAlpha = 0.6;
      path(white, [
        [inner, from],
        [inner + 0.42 * inward, from - 0.07],
        [inner + 0.42 * inward, to - 0.07],
        [inner, to],
      ]);
      path(glass, [
        [inner + 0.06 * inward, from + 0.08],
        [inner + 0.36 * inward, from + 0.02],
        [inner + 0.36 * inward, to - 0.14],
        [inner + 0.06 * inward, to - 0.08],
      ]);
      context.globalAlpha = 1;
    }
  }

  function paintSteam() {
    if (skin.steam.includes('shower')) {
      const from = storeys[1].floor + 1.86;
      for (let k = 0; k < 9; k++) {
        const x = 7.17 + 0.025 * k;
        line('rgba(120,178,206,.9)', 0.013, [
          [x, from],
          [x + 0.05 * (k - 4), storeys[1].floor + 0.62],
        ]);
      }
    }
    if (skin.steam.includes('pot')) {
      rect('#ff7a3c', 7.27, 7.53, 1.07, 1.095);
      for (const [x, tall] of [
        [7.29, 0.34],
        [7.4, 0.46],
        [7.51, 0.36],
      ]) {
        context.strokeStyle = 'rgba(255,255,255,.75)';
        context.lineWidth = 0.03;
        context.lineCap = 'round';
        context.beginPath();
        context.moveTo(x, -1.28);
        context.bezierCurveTo(
          x + 0.09,
          -1.28 - tall / 3,
          x - 0.09,
          -1.28 - (2 * tall) / 3,
          x + 0.03,
          -1.28 - tall,
        );
        context.stroke();
        context.lineCap = 'butt';
      }
    }
  }

  /** Water on the cold faces: drops on a pane, a stain in the corner. */
  function paintDew() {
    houseColdFaces.forEach(({ id, line: [left, right, low, high], into }, k) => {
      const wet = skin.wet?.[k] ?? 0;
      if (wet === 0 || (id !== 'corner' && isOpen(id))) {
        return;
      }
      if (id === 'corner') {
        const stain = context.createRadialGradient(left, -low, 0, left, -low, 0.6);
        stain.addColorStop(0, `rgba(52,74,66,${0.8 * wet})`);
        stain.addColorStop(0.55, `rgba(52,74,66,${0.4 * wet})`);
        stain.addColorStop(1, 'rgba(52,74,66,0)');
        rect(stain, left, left + 0.6, low - 0.6, low);
      }
      context.save();
      if (id === 'corner') {
        // The ceiling's face looks down: drawn as a pane's that looks left, turned.
        context.translate(left, -low);
        context.rotate(-Math.PI / 2);
      } else {
        context.translate(into[0] > 0 ? right : left, -high);
        context.scale(-into[0], 1);
      }
      const long = id === 'corner' ? right - left : high - low;
      context.fillStyle = `rgba(205,232,246,${0.3 + 0.5 * wet})`;
      context.fillRect(-0.035, 0, 0.035, long);
      paintDrops(context, -0.02, 0, long, wet, id === 'corner' ? 4 : 6);
      context.restore();
    });
  }

  function paintWords() {
    // In CSS px, as in skin-pens.ts.
    const size = wordSize(0.17 * unit);
    const words = (x: number, up: number, text: string, bold?: string, align: 'left' | 'center' = 'left') => {
      context.save();
      context.translate(x, -up);
      context.scale(1 / unit, 1 / unit);
      context.textBaseline = 'middle';
      context.textAlign = 'left';
      const font = (weight: number) => {
        context.font = `${weight} ${size}px "IBM Plex Sans", system-ui, sans-serif`;
      };
      font(500);
      const plain = context.measureText(text).width;
      font(700);
      const strong = bold ? context.measureText(bold).width + 0.5 * size : 0;
      const across = plain + strong + 1.3 * size;
      const from = align === 'center' ? -across / 2 : 0;
      context.fillStyle = 'rgba(19,33,44,.82)';
      context.beginPath();
      context.roundRect(from, -0.9 * size, across, 1.8 * size, 0.35 * size);
      context.fill();
      context.fillStyle = '#fff';
      font(500);
      context.fillText(text, from + 0.65 * size, 0);
      if (bold) {
        font(700);
        context.fillText(bold, from + 0.65 * size + plain + 0.5 * size, 0);
      }
      context.restore();
    };
    const figure = ({ fresh, celsius, humidity }: NonNullable<HouseSkin['rooms']>[number]) =>
      skin.shown === 'warmth'
        ? `${celsius} °C`
        : `${skin.shown === 'humidity' ? `${humidity} % humid, ` : ''}${fresh} % fresh`;
    const { rooms, shown } = skin,
      aside = -1.75;
    if (
      shown === 'humidity' &&
      (skin.wet?.[houseColdFaces.findIndex(({ id }) => id === 'corner')] ?? 0) >= 0.5
    ) {
      words(0.45, storeys[1].ceiling - 0.72, 'If this stays damp, mould grows');
    }
    houseRooms.forEach(({ name, air: [left, right, , to] }, k) => {
      const read = shown && rooms?.[k];
      words((left + right) / 2, to - 0.27, name, read && figure(read), 'center');
    });
    if (skin.unit) {
      const { supply, extract, exhaust, lost, window } = skin.unit;
      words(2.2, 8.15, 'Outside', `${Math.round(skin.outside)} °C`, 'center');
      words(8.85, 8.15, 'Exhaust', `${exhaust} °C`, 'center');
      words(2.9, 6.45, 'Supply', `${supply} °C`, 'center');
      words(8.1, 6.45, 'Extract', `${extract} °C`, 'center');
      words(aside, 2.9, 'Heat lost', `${lost} W`, 'center');
      words(aside, 2.45, 'Through a window', `${window} W`, 'center');
    } else {
      words(outsideAt, 3.5, 'Outside', `${Math.round(skin.outside)} °C`, 'center');
      if (rooms) {
        // What drives the air while the wind rests.
        const apart = Math.round(
          rooms.reduce((sum, { celsius }) => sum + celsius, 0) / rooms.length - skin.outside,
        );
        words(
          (roof.left + roof.right) / 2,
          roof.eaves + 0.62,
          apart < 0 ? 'Cooler inside by' : 'Warmer inside by',
          `${Math.abs(apart)} K`,
          'center',
        );
      }
    }
    if (skin.changes !== undefined && shown === 'fresh') {
      words(
        skin.unit ? aside : (roof.left + roof.right) / 2,
        skin.unit ? 3.35 : roof.eaves + 1.12,
        'Air changes',
        `${skin.changes} an hour`,
        'center',
      );
    }
  }
}
