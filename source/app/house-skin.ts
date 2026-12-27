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
/** The color of air in the temperature view, 0 to 40 °C. */
const warmth = (celsius: number) => {
  const at = 4 * Math.round(255 * Math.max(0, Math.min(1, celsius / 40)));
  return `rgb(${fieldPalette('cold-warm')
    .rgba.slice(at, at + 3)
    .join()})`;
};

const { stairs, roof, chimney, stove, storeys, width, wall } = houseLayout;
const masonry = '#3b505e';
const dark = '#2b3d4a';
const white = '#fbfcfa';
const ink = '#22323e';
const wood = '#c9ad90';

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
  paintLand();
  paintOutdoorAir();
  context.restore();

  paintAttic();
  paintShell();
  if (skin.unit) {
    paintUnit(skin.unit);
  }
  paintStairs();
  paintLiving();
  paintKitchen();
  paintBedroom();
  paintBath();
  paintStove();
  paintChimney();
  houseOpenings.forEach(paintOpening);
  paintSteam();
  paintDew();
  paintWords();
  context.restore();

  function paintLand() {
    const top = skin.y / unit;
    rect(
      linear(0, -top, 0, 0, [
        mix([112, 146, 176], [92, 158, 206]),
        mix([160, 187, 208], [146, 196, 226]),
        mix([206, 220, 230], [214, 230, 232]),
      ]),
      -reach,
      reach,
      -reach,
      reach,
    );
    const hills = (color: string, height: number, bend: number, phase: number) =>
      path(color, [
        [-30, -1],
        ...Array.from({ length: 121 }, (_, k) => {
          const x = -30 + 0.6 * k;
          return [
            x,
            height * (1 + 0.45 * Math.sin(bend * x + phase) + 0.25 * Math.sin(2.3 * bend * x + 1)),
          ] as const;
        }),
        [42, -1],
      ]);
    hills(mix([168, 188, 202], [140, 178, 178]), 1.5, 0.22, 1);
    hills(mix([186, 203, 208], [128, 168, 142]), 0.75, 0.4, 3);
    // Snow or grass on the ground, earth under it.
    rect(linear(0, 0, 0, 2.5, ['#6d5a4b', '#4e4038']), -reach, reach, -reach, 0);
    rect(mix([233, 240, 244], [104, 146, 96]), -reach, reach, -0.14, 0);
    for (const [x, size] of [
      [-3.4, 1],
      [14.6, 1.25],
      [-7, 1.4],
      [18, 1.1],
    ]) {
      rect('#6b5547', x - 0.09 * size, x + 0.09 * size, 0, 1.1 * size);
      for (const [dx, up, r] of [
        [-0.42, 1.5, 0.5],
        [0.42, 1.55, 0.52],
        [0, 2.05, 0.62],
      ]) {
        oval(mix([104, 132, 124], [70, 122, 88]), x + dx * size, up * size, r * size, r * size);
      }
    }
  }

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

  function paintAttic() {
    const { left, right, eaves, ridge } = roof;
    const middle = (left + right) / 2;
    path(linear(0, -ridge, 0, -eaves, ['#5b4a3e', '#7a6350']), [
      [left, eaves],
      [middle, ridge],
      [right, eaves],
    ]);
    // Boards behind, the insulation on the ceiling and two rafters' posts.
    context.save();
    context.beginPath();
    context.moveTo(left, -eaves);
    context.lineTo(middle, -ridge);
    context.lineTo(right, -eaves);
    context.clip();
    for (let up = eaves + 0.3; up < ridge; up += 0.3) {
      rect('rgba(30,22,16,.18)', left, right, up, up + 0.02);
    }
    for (let x = 0.15; x < right; x += 0.36) {
      round('#e3cf9c', x, x + 0.34, eaves, eaves + 0.24, 0.1);
    }
    for (const x of [middle - 1.6, middle + 1.6]) {
      rect('#a98562', x - 0.07, x + 0.07, eaves, ridge);
    }
    rect('#a98562', left, right, eaves + 1.55, eaves + 1.69);
    context.restore();
    // The roof itself, tiled, over the eaves.
    const slope = (ridge - eaves) / (middle - left);
    const thick = 0.24;
    path('#8f4a38', [
      [left - 0.12, eaves - 0.12 * slope],
      [middle, ridge],
      [right + 0.12, eaves - 0.12 * slope],
      [right + 0.12, eaves - 0.12 * slope + thick],
      [middle, ridge + thick],
      [left - 0.12, eaves - 0.12 * slope + thick],
    ]);
    for (let k = 0; k <= 26; k++) {
      const share = k / 26;
      for (const side of [-1, 1]) {
        const x = middle + side * share * (middle - left + 0.05);
        const up = ridge - Math.abs(x - middle) * slope;
        line('rgba(60,24,16,.4)', 0.025, [
          [x, up + 0.02],
          [x, up + thick],
        ]);
      }
    }
    round('#7c3d2d', middle - 0.17, middle + 0.17, ridge + 0.06, ridge + 0.34, 0.08);
  }

  function paintStairs() {
    const [left, right] = stairs;
    const steps = 14;
    const run = (right - left - 0.2) / steps;
    const rise = storeys[1].floor / steps;
    context.save();
    context.globalAlpha = 0.5;
    for (let k = 0; k < steps; k++) {
      const x = left + 0.1 + k * run;
      rect('#a98a6b', x, x + run + 0.03, (k + 1) * rise - 0.05, (k + 1) * rise);
      rect('#8d7155', x, x + 0.03, k * rise, (k + 1) * rise);
    }
    line('#6d5641', 0.045, [
      [left + 0.1, 0.95],
      [right - 0.1, storeys[1].floor + 0.95],
    ]);
    for (let k = 0; k <= steps; k += 2) {
      const x = left + 0.1 + k * run;
      line('#6d5641', 0.02, [
        [x, k * rise],
        [x, k * rise + 0.95],
      ]);
    }
    context.restore();
  }

  function picture(x: number, up: number, size: number) {
    rect(white, x, x + size, up, up + 0.74 * size);
    rect('#dfe9e6', x + 0.07 * size, x + 0.93 * size, up + 0.06 * size, up + 0.68 * size);
    oval('#e9b26c', x + 0.68 * size, up + 0.46 * size, 0.1 * size, 0.1 * size);
    path('#6b93a0', [
      [x + 0.07 * size, up + 0.06 * size],
      [x + 0.36 * size, up + 0.38 * size],
      [x + 0.58 * size, up + 0.18 * size],
      [x + 0.72 * size, up + 0.28 * size],
      [x + 0.93 * size, up + 0.06 * size],
    ]);
    context.strokeStyle = ink;
    context.lineWidth = 0.025;
    context.strokeRect(x, -up - 0.74 * size, size, 0.74 * size);
  }

  function paintLiving() {
    picture(2.05, 1.25, 0.72);
    // A sofa and a lamp.
    round('#38515c', 1.5, 3.1, 0, 0.12, 0.02);
    round('#4d7580', 1.4, 3.2, 0.1, 0.86, 0.12);
    round('#6a97a2', 1.58, 2.29, 0.34, 0.54, 0.06);
    round('#6a97a2', 2.31, 3.02, 0.34, 0.54, 0.06);
    round('#466b76', 1.42, 3.18, 0.1, 0.36, 0.05);
    round('#53808b', 1.28, 1.56, 0.08, 0.6, 0.1);
    round('#53808b', 3.04, 3.32, 0.08, 0.6, 0.1);
    lamp(3.8, 1.42);
  }

  function lamp(x: number, up: number) {
    const glow = context.createRadialGradient(x, -up, 0, x, -up, 0.75);
    glow.addColorStop(0, 'rgba(255,231,178,.7)');
    glow.addColorStop(1, 'rgba(255,231,178,0)');
    context.fillStyle = glow;
    context.fillRect(x - 0.75, -up - 0.75, 1.5, 1.5);
    rect(ink, x - 0.014, x + 0.014, 0, up);
    round(ink, x - 0.13, x + 0.13, 0, 0.035, 0.015);
    path('#fff3d3', [
      [x - 0.12, up + 0.14],
      [x + 0.12, up + 0.14],
      [x + 0.19, up - 0.12],
      [x - 0.19, up - 0.12],
    ]);
  }

  function paintKitchen() {
    // The counter with hob and sink, and a shelf.
    round('#e9ecea', 7.05, 8.72, 0.08, 0.84, 0.03);
    rect(dark, 7.1, 8.72, 0, 0.08);
    rect(wood, 7, 8.76, 0.84, 0.9);
    for (const x of [7.6, 8.16]) {
      rect('#c4cdcf', x, x + 0.015, 0.12, 0.8);
      rect('#8d989d', x - 0.16, x - 0.05, 0.68, 0.7);
    }
    line('#8d989d', 0.035, [
      [8.35, 0.9],
      [8.35, 1.14],
      [8.2, 1.14],
      [8.2, 1.06],
    ]);
    round('#a4503c', 7.22, 7.56, 0.92, 1.1, 0.03);
    rect('#a4503c', 7.12, 7.66, 1.04, 1.07);
    rect('#8d6d4f', 7.3, 8.6, 1.72, 1.77);
    for (const [x, high, color] of [
      [7.4, 0.2, '#e0b56b'],
      [7.6, 0.26, '#6b93a0'],
      [7.82, 0.18, white],
      [8.02, 0.24, '#a4503c'],
      [8.24, 0.2, '#e0b56b'],
    ] as const) {
      round(color, x, x + 0.14, 1.77, 1.77 + high, 0.02);
    }
    // Firewood, stacked.
    for (const [x, up] of [
      [9.02, 0.07],
      [9.17, 0.07],
      [9.095, 0.2],
    ]) {
      oval('#8d6d4f', x, up, 0.072, 0.072);
      oval('#d9b98c', x, up, 0.05, 0.05);
    }
  }

  function paintBedroom() {
    const { floor } = storeys[1];
    picture(2.1, floor + 1.08, 0.62);
    rect('#8d6d4f', 1.02, 1.12, floor, floor + 0.95);
    rect('#8d6d4f', 3.12, 3.2, floor, floor + 0.5);
    rect('#a98562', 1.1, 3.14, floor + 0.16, floor + 0.3);
    round(white, 1.12, 3.1, floor + 0.28, floor + 0.5, 0.06);
    round('#c98a6d', 1.66, 3.16, floor + 0.22, floor + 0.56, 0.08);
    round('#f0f3f2', 1.14, 1.62, floor + 0.46, floor + 0.64, 0.08);
    round('#a98562', 3.55, 4.05, floor, floor + 0.5, 0.02);
    rect('#8d6d4f', 3.6, 4, floor + 0.24, floor + 0.26);
    path('#fff3d3', [
      [3.72, floor + 0.86],
      [3.88, floor + 0.86],
      [3.94, floor + 0.66],
      [3.66, floor + 0.66],
    ]);
    rect(ink, 3.79, 3.81, floor + 0.5, floor + 0.67);
  }

  function paintBath() {
    const { floor } = storeys[1];
    // Tiles half way up, a tub with its shower and a basin under a mirror.
    context.save();
    context.globalAlpha = 0.3;
    for (let x = wall + stairs[1]; x < width - wall; x += 0.25) {
      rect(white, x, x + 0.018, floor, floor + 1.2);
    }
    for (let up = floor; up <= floor + 1.2; up += 0.25) {
      rect(white, wall + stairs[1], width - wall, up, up + 0.018);
    }
    context.restore();
    round('#c3ced1', 7, 8.34, floor + 0.08, floor + 0.62, 0.2);
    rect('#c3ced1', 6.94, 8.4, floor + 0.53, floor + 0.64);
    round(white, 7.02, 8.32, floor + 0.1, floor + 0.62, 0.2);
    rect(white, 6.96, 8.38, floor + 0.55, floor + 0.62);
    for (const x of [7.2, 8.05]) {
      rect('#9aa7ad', x, x + 0.08, floor, floor + 0.12);
    }
    line('#9aa7ad', 0.03, [
      [7.02, floor + 0.62],
      [7.02, floor + 1.95],
      [7.3, floor + 1.95],
    ]);
    path('#9aa7ad', [
      [7.24, floor + 1.95],
      [7.36, floor + 1.95],
      [7.42, floor + 1.87],
      [7.18, floor + 1.87],
    ]);
    round(white, 9.76, 10.24, floor + 0.68, floor + 0.86, 0.06);
    rect('#dfe5e6', 9.94, 10.06, floor, floor + 0.7);
    oval('#dfeaf0', 10, floor + 1.4, 0.2, 0.27);
    context.strokeStyle = wood;
    context.lineWidth = 0.035;
    context.stroke();
  }

  /** The walls and floors, but for what is open in them. */
  function paintShell() {
    const [left, right] = stairs;
    // Half a cell into the air, whose colour fades at a wall.
    const over = 0.016;
    context.save();
    clipAround(context, reach, () => {
      for (const { id, kind, gap } of houseOpenings) {
        if (kind === 'door' || (kind === 'window' && isOpen(id))) {
          context.rect(gap[0] - 2 * over, -gap[3], gap[1] - gap[0] + 4 * over, gap[3] - gap[2]);
        }
      }
      const [, , low, high] = stove.pipe;
      context.rect(width - wall - 2 * over, -(high - over), wall + 4 * over, high - low - over);
    });
    rect(masonry, 0, wall + over, -0.02, roof.eaves);
    rect(masonry, width - wall - over, width, -0.02, roof.eaves);
    rect(masonry, left - wall - over, left + over, 0, storeys[1].ceiling);
    rect(masonry, right - over, right + wall + over, 0, storeys[1].ceiling);
    context.restore();
    rect(masonry, 0, width, storeys[1].ceiling - over, roof.eaves);
    for (const [from, to] of [
      [wall, left - wall],
      [right + wall, width - wall],
    ]) {
      rect(masonry, from, to, storeys[0].ceiling - over, storeys[1].floor);
      rect(wood, from, to, storeys[1].floor - 0.07, storeys[1].floor);
    }
    rect(masonry, left - wall, left, storeys[0].ceiling, storeys[1].floor);
    rect(masonry, right, right + wall, storeys[0].ceiling, storeys[1].floor);
    rect(wood, 0, width, -0.1, 0);
    rect(dark, -0.12, width + 0.12, -0.36, -0.1);
  }

  function paintStove() {
    const { left, top, fire } = stove;
    const [, , low, high] = fire;
    const right = width - wall;
    const iron = '#2f3a42';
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
    round(iron, left, right + 0.02, 0, low + 0.01, 0.03);
    round(iron, left - 0.05, right + 0.02, high - 0.016, top + 0.016, 0.04);
    // Its door stands open.
    round('#46545e', left - 0.06, left - 0.01, low, high, 0.02);
    round('#c4cdcf', left - 0.09, left - 0.06, low + 0.2, low + 0.32, 0.01);
  }

  function paintChimney() {
    const { left, right, flue, top } = chimney;
    const [, , low, high] = stove.pipe;
    const brick = '#9c5a45';
    const parts: readonly Metres[] = [
      [left, flue[0] + 0.016, high - 0.016, top],
      [flue[1] - 0.016, right, 0, top],
      [width, flue[1], 0, low + 0.01],
      [width, left, high - 0.016, stove.top],
    ];
    // An anchor to the house.
    rect('#7d8d97', width, left, 4.5, 4.56);
    for (const part of parts) {
      rect(brick, ...part);
    }
    context.save();
    context.beginPath();
    for (const [a, b, c, d] of parts) {
      context.rect(a, -d, b - a, d - c);
    }
    context.clip();
    for (let row = 0; row * 0.125 < top; row++) {
      const up = row * 0.125;
      rect('rgba(240,215,195,.35)', width, right, up, up + 0.014);
      for (let x = width + (row % 2 ? 0.125 : 0); x < right; x += 0.25) {
        rect('rgba(240,215,195,.35)', x, x + 0.014, up, up + 0.125);
      }
    }
    context.restore();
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
        path('rgba(176,141,106,.8)', [
          [hinge, from + 0.04],
          [hinge + 0.3 * side, from - 0.0],
          [hinge + 0.3 * side, to - 0.02],
          [hinge, to],
        ]);
        oval('#e8d9a8', hinge + 0.24 * side, from + 1, 0.025, 0.025);
      } else {
        rect('#7d6047', left, right, from + houseLayout.underDoor, to);
        rect('#b08d6a', left + 0.08, right - 0.08, from + houseLayout.underDoor, to);
        rect('#94734f', left + 0.08, left + 0.1, from + houseLayout.underDoor, to);
        oval('#e8d9a8', left + 0.04, from + 1, 0.035, 0.035);
        oval('#e8d9a8', right - 0.04, from + 1, 0.035, 0.035);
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
        const x = 7.2 + 0.025 * k;
        line('rgba(120,178,206,.9)', 0.013, [
          [x, from],
          [x + 0.05 * (k - 4), storeys[1].floor + 0.62],
        ]);
      }
    }
    if (skin.steam.includes('pot')) {
      rect('#ff9d3c', 7.26, 7.52, 0.895, 0.93);
      for (const [x, tall] of [
        [7.29, 0.34],
        [7.4, 0.46],
        [7.51, 0.36],
      ]) {
        context.strokeStyle = 'rgba(255,255,255,.75)';
        context.lineWidth = 0.03;
        context.lineCap = 'round';
        context.beginPath();
        context.moveTo(x, -1.16);
        context.bezierCurveTo(
          x + 0.09,
          -1.16 - tall / 3,
          x - 0.09,
          -1.16 - (2 * tall) / 3,
          x + 0.03,
          -1.16 - tall,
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
      context.roundRect(from, -0.9 * size, across, 1.8 * size, 0.9 * size);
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
      words(aside, 4.25, 'Heat lost', `${lost} W`, 'center');
      words(aside, 3.7, 'Through a window', `${window} W`, 'center');
    } else {
      words(-2.6, 5.9, `Outside ${Math.round(skin.outside)} °C`, undefined, 'center');
    }
    if (skin.changes !== undefined && shown === 'fresh') {
      words(
        skin.unit ? aside : (roof.left + roof.right) / 2,
        skin.unit ? 4.8 : roof.eaves + 0.62,
        'Air changes',
        `${skin.changes} an hour`,
        'center',
      );
    }
  }
}
