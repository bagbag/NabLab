import type { Crack, CrackPoint } from './plastic-crack';

/**
 * Clear plastic shapes that a hand loads (runtime/plastic-grid.ts). Places are shares of the picture's width, from its
 * lower left corner; a depth is how far inside a thing's edge a place lies, negative outside.
 */

/** The picture in millimetres, and its cells: square, `nx` across. */
export const plasticView = { width: 240, nx: 1024, ny: 768 } as const;

/** What has to be seen round the shape: the light table's frame, and the bench where the weights fall, in widths. */
export const plasticRoom = {
  left: 20 / 1024,
  right: 1005 / 1024,
  top: 735 / 1024,
  bottom: -150 / 1024,
} as const;

/** A soft clear plastic (polyurethane), whose stripes and bends both show at a hand's pull. */
export const plastic = {
  /** Share by which a pulled strip narrows. */
  poisson: 0.46,
  /** Nanometres of delay between the two halves of the light, for each millimetre of thickness and N/mm² of load. */
  delay: 3000,
  /** The stretch and the turn (in radians) up to which load and shape go up in step. The hand gets no further. */
  stretch: 0.1,
  turn: 0.18,
  /** Radius of the spot that a fingertip holds, in widths. */
  finger: 0.012,
  /** Steel against the plastic. Far less than in truth, and enough to stay straight. */
  steel: 100,
} as const;

type Depth = (x: number, y: number) => number;
type Body = Readonly<{
  depth: Depth;
  steel?: true;
  /** Bolted to the bench. */
  held?: true;
  /** Runs between rails: up and down, and never sideways or askew. */
  slides?: true;
}>;
type Shape = Readonly<{
  /** Bodies that overlap are one piece. */
  bodies: readonly Body[];
  /**
   * Pairs of bodies that push on each other where they touch, and let go when pulled apart. `turns` are two gears on
   * these axles: which flank of a tooth pushes follows from the way the hand turns its gear.
   */
  touch?: readonly (readonly [number, number])[];
  turns?: readonly Readonly<{ x: number; y: number }>[];
  /** The hand only presses, straight down: nothing here holds what is pulled up or aside. */
  presses?: true;
  /** What the hand pulls runs between rails: up and down, and never sideways or askew. */
  rails?: true;
  /** It tears where the load is too high (model/plastic-crack.ts), from this slit on where it has one. */
  tears?: true;
  slit?: readonly [CrackPoint, CrackPoint];
  /** An axle that a hole turns on freely. */
  axle?: Readonly<{ x: number; y: number; radius: number }>;
  /** Where a light pull waits at the start, which way, and its share of the most; or where weights hang. */
  start: Readonly<{ x: number; y: number; way: readonly [number, number]; share: number | 'weights' }>;
}>;

const { max, min, abs, cos, sin, acos, tan, sqrt, PI } = Math;
/** Many times as fast as Math.hypot. */
const hypot = (x: number, y: number) => sqrt(x * x + y * y);
const cell = 1 / plasticView.nx;
/** Bodies that touch leave a cell free between them, whichever way their edges run. */
const gap = 3 * cell;

const disc =
  (cx: number, cy: number, r: number): Depth =>
  (x, y) =>
    r - hypot(x - cx, y - cy);
/** Half its width and height, and the radius of its corners. */
const box =
  (cx: number, cy: number, w: number, h: number, r = 0, turn = 0): Depth =>
  (x, y) => {
    const u = abs((x - cx) * cos(turn) + (y - cy) * sin(turn)) - w + r,
      v = abs((y - cy) * cos(turn) - (x - cx) * sin(turn)) - h + r;
    return r - hypot(max(u, 0), max(v, 0)) - min(max(u, v), 0);
  };
/** A bar with round ends, `ra` thick at one and `rb` at the other. */
const bar =
  (ax: number, ay: number, ra: number, bx: number, by: number, rb = ra): Depth =>
  (x, y) => {
    const dx = bx - ax,
      dy = by - ay,
      t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    return ra + (rb - ra) * t - hypot(x - ax - t * dx, y - ay - t * dy);
  };
/** A bent bar round (cx, cy) from the angle `from` on to `to`, which gets thinner on the way where `rb` is less. */
const bow =
  (cx: number, cy: number, r: number, from: number, to: number, ra: number, rb = ra): Depth =>
  (x, y) => {
    let a = Math.atan2(y - cy, x - cx);
    const middle = (from + to) / 2;
    a += 2 * PI * Math.round((middle - a) / (2 * PI));
    a = max(from, min(to, a));
    // Thinner only over the last third.
    const t = max(0, (a - from) / (to - from) - 0.6) / 0.4;
    return ra + (rb - ra) * t - hypot(x - cx - r * cos(a), y - cy - r * sin(a));
  };
/** Two things as one, the corner between them filled as far as both edges lie within `r` of each other. */
const join =
  (a: Depth, b: Depth, r: number): Depth =>
  (x, y) => {
    const p = a(x, y),
      q = b(x, y);
    return max(p, q) + max(r - abs(p - q), 0) ** 2 / (4 * r);
  };
/** What two things share, its corner rounded. */
const common =
  (a: Depth, b: Depth, r: number): Depth =>
  (x, y) => {
    const p = a(x, y),
      q = b(x, y);
    return max(r, min(p, q)) - hypot(max(r - p, 0), max(r - q, 0));
  };
const without = (a: Depth, b: Depth, r = 0): Depth => common(a, (x, y) => -b(x, y), r);
const either =
  (a: Depth, b: Depth): Depth =>
  (x, y) =>
    max(a(x, y), b(x, y));
const shrunk =
  (a: Depth, by: number): Depth =>
  (x, y) =>
    a(x, y) - by;

const gears = { teeth: 14, radius: 0.2, left: 0.297, right: 0.697, y: 0.375 } as const;
/**
 * A gear with the flanks real ones have (involutes at 20 degrees), which push along one line all the time they touch.
 * `turn` puts a tooth at that angle.
 */
function gear(cx: number, cy: number, turn: number): Depth {
  const { teeth, radius } = gears,
    slope = (20 * PI) / 180,
    base = radius * cos(slope),
    unit = (2 * radius) / teeth,
    half = PI / (2 * teeth) + tan(slope) - slope,
    tooth: Depth = (x, y) => {
      const p = hypot(x - cx, y - cy),
        pitch = (2 * PI) / teeth;
      let a = Math.atan2(y - cy, x - cx) - turn;
      a = abs(a - pitch * Math.round(a / pitch));
      if (p < base) {
        return p * (half - a);
      }
      const roll = acos(base / p);
      return base * (half - tan(roll) + roll - a);
    };
  return join(
    disc(cx, cy, radius - 1.15 * unit),
    common(tooth, disc(cx, cy, radius + 0.85 * unit), 0.12 * unit),
    0.6 * unit,
  );
}

function hook(): Shape {
  const neck = 0.16,
    round = 0.14,
    top = 0.53,
    turn = acos(neck / (neck + round)),
    low = top - (neck + round) * sin(turn),
    thick = 0.05,
    eye = { x: 0.5, y: 0.61, r: 0.04 };
  const line = [
    bar(0.5, eye.y, 0.046, 0.5, top, 0.046),
    // Backwards, from the bow up to the shank.
    bow(0.5 - neck, top, neck, -turn, 0, thick, 0.046),
    bow(0.5, low, round, PI - turn, 2 * PI + 0.5, thick, 0.03),
  ].reduce(either);
  return {
    bodies: [
      { depth: join(disc(eye.x, eye.y, 0.08), line, 0.08) },
      { depth: disc(eye.x, eye.y, eye.r), steel: true, held: true },
    ],
    tears: true,
    // Just under the edge that the ring lies on.
    start: { x: 0.5, y: low - round + thick - 0.008, way: [0, -1], share: 'weights' },
  };
}

function twoGears(): Shape {
  const { left, right, y, radius, teeth } = gears;
  return {
    bodies: [
      { depth: shrunk(gear(left, y, 0), gap / 2) },
      {
        depth: shrunk(without(gear(right, y, PI + PI / teeth), disc(right, y, 0.05)), gap / 2),
      },
      { depth: disc(left, y, 0.05), steel: true, held: true },
      { depth: disc(right, y, 0.05 - gap / 2), steel: true, held: true },
    ],
    touch: [[0, 1]],
    turns: [
      { x: left, y },
      { x: right, y },
    ],
    axle: { x: right, y, radius: 0.05 + gap / 2 },
    start: { x: right + 0.78 * radius, y: y + 0.3 * radius, way: [-0.35, 1], share: 0.5 },
  };
}

function wrench(): Shape {
  const x = 0.235,
    y = 0.4,
    turn = PI / 12,
    across = 0.066,
    // Six sides, two of them along the jaw.
    nut: Depth = (px, py) => {
      let depth = 1;
      for (let k = 0; k < 3; k++) {
        const a = turn + PI / 2 + (k * PI) / 3;
        depth = min(depth, across - abs((px - x) * cos(a) + (py - y) * sin(a)));
      }
      return depth;
    },
    // Open to the left, along its turn.
    jaw = box(x - 0.16 * cos(turn), y - 0.16 * sin(turn), 0.16 + 0.078, across, 0.02, turn);
  return {
    bodies: [
      {
        depth: without(join(disc(x, y, 0.148), bar(x + 0.1, y, 0.044, 0.89, y, 0.04), 0.11), jaw, 0.012),
      },
      { depth: nut, steel: true, held: true },
    ],
    tears: true,
    start: { x: 0.86, y, way: [0, -1], share: 0.45 },
  };
}

/** A sheet between two grips: the lower one is bolted down. */
function sheet(cut: Depth, share: number, more: Pick<Shape, 'rails' | 'slit'>): Shape {
  const grip = (y: number, how: Pick<Body, 'held' | 'slides'>): Body => ({
    depth: box(0.5, y, 0.29, 0.034, 0.012),
    steel: true,
    ...how,
  });
  return {
    bodies: [
      { depth: without(box(0.5, 0.375, 0.26, 0.27), cut) },
      grip(0.1, { held: true }),
      grip(0.65, more.rails ? { slides: true } : {}),
    ],
    tears: true,
    ...more,
    start: { x: 0.5, y: 0.65, way: [0, 1], share },
  };
}

function squeezed(): Shape {
  const r = 0.235,
    y = 0.365;
  return {
    bodies: [
      { depth: disc(0.5, y, r - gap) },
      { depth: box(0.5, y - r - 0.04, 0.3, 0.04, 0.01), steel: true, held: true },
      { depth: box(0.5, y + r + 0.04, 0.3, 0.04, 0.01), steel: true, slides: true },
    ],
    touch: [
      [0, 1],
      [0, 2],
    ],
    presses: true,
    start: { x: 0.5, y: y + r + 0.045, way: [0, -1], share: 0.45 },
  };
}

export const plasticShapes = ['hook', 'gears', 'wrench', 'hole', 'crack', 'disc'] as const;
export type PlasticShape = (typeof plasticShapes)[number];
const made: Readonly<Record<PlasticShape, () => Shape>> = {
  hook,
  gears: twoGears,
  wrench,
  hole: () => sheet(disc(0.5, 0.375, 0.07), 0.25, { rails: true }),
  crack: () =>
    sheet(bar(0, 0.375, 2 * cell, 0.42, 0.375), 0.3, {
      slit: [
        { x: 0.225, y: 0.375 },
        { x: 0.42 + cell / 2, y: 0.375 },
      ],
    }),
  disc: squeezed,
};

/** Everything the solver and the picture need of a shape. */
export type PlasticSheet = Readonly<{
  /** Four numbers a cell: how much of it is there (steel counts more), and how firmly it is held along x, across, along y. */
  cells: Float32Array<ArrayBuffer>;
  /** Two numbers a corner, row by row from below: the depth in the plastic and in the steel, in cells. */
  depths: Float32Array<ArrayBuffer>;
  /** The cells with anything in them. */
  filled: Uint32Array<ArrayBuffer>;
  /** The cells through which two gears push, by which way the hand turns its gear: clockwise, then the other way. */
  flanks: readonly (readonly number[])[];
  start: Shape['start'];
  presses: boolean;
  /** Only up and down. */
  rails: boolean;
  tears: boolean;
  /** The crack it starts with, in cells. */
  crack: Crack | undefined;
  /** Whether a hand at this place finds something to hold that is not bolted down. */
  holds: (x: number, y: number) => boolean;
  /** Which way the hand turns a gear when it pulls so: 0 clockwise, 1 the other way. */
  turn: (x: number, y: number, right: number, up: number) => number;
}>;

const sheets = new Map<PlasticShape, PlasticSheet>();
/** Worked out once a shape. */
export function plasticSheet(name: PlasticShape): PlasticSheet {
  let laid = sheets.get(name);
  if (!laid) {
    laid = lay(made[name]());
    sheets.set(name, laid);
  }
  return laid;
}

function lay({ bodies, touch = [], turns, axle, start, presses, rails, tears, slit }: Shape): PlasticSheet {
  const { nx, ny } = plasticView,
    wide = nx + 1,
    cells = new Float32Array(4 * nx * ny),
    depths = new Float32Array(2 * wide * (ny + 1)).fill(-nx),
    filled = new Uint32Array(nx * ny),
    flanks: [number[], number[]] = [[], []],
    each = bodies.map(({ depth, steel }) => {
      const at = new Float32Array(wide * (ny + 1));
      for (let j = 0, k = 0; j <= ny; j++) {
        for (let i = 0; i <= nx; i++, k++) {
          at[k] = depth(i * cell, j * cell) * nx;
          const to = 2 * k + (steel ? 1 : 0);
          depths[to] = max(depths[to], at[k]);
        }
      }
      return at;
    });
  let count = 0;
  const share = (b: number, i: number, j: number) => {
    const at = each[b],
      k = j * wide + i,
      middle = (at[k] + at[k + 1] + at[k + wide] + at[k + wide + 1]) / 4;
    if (abs(middle) > 1.5) {
      return middle > 0 ? 1 : 0;
    }
    let inside = 0;
    for (let s = 0; s < 64; s++) {
      inside +=
        bodies[b].depth((i + ((s % 8) + 0.5) / 8) * cell, (j + ((s >> 3) + 0.5) / 8) * cell) > 0 ? 1 : 0;
    }
    // A sliver holds on a little, so that every part of the picture has a shift of its own.
    return inside && max(0.02, inside / 64);
  };
  for (let j = 0, e = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++, e++) {
      const k = j * wide + i,
        to = 4 * e;
      for (let b = 0; b < bodies.length; b++) {
        const { steel, held, slides } = bodies[b],
          part = share(b, i, j) * (steel ? plastic.steel : 1);
        cells[to] = max(cells[to], part);
        if (part && (held || slides)) {
          cells[to + 1] = part;
          cells[to + 3] = held ? part : 0;
        }
      }
      if (cells[to]) {
        filled[count++] = e;
        if (axle && !cells[to + 1]) {
          const dx = i + 0.5 - axle.x * nx,
            dy = j + 0.5 - axle.y * nx,
            r = hypot(dx, dy);
          const deep = 1 - (r - axle.radius * nx) / 9;
          if (deep > 0) {
            // Held off the axle and free to slide round it: less with every cell, or single cells would show.
            const firm = (0.08 * cells[to] * deep * deep) / (r * r);
            cells[to + 1] = firm * dx * dx;
            cells[to + 2] = firm * dx * dy;
            cells[to + 3] = firm * dy * dy;
          }
        }
        continue;
      }
      for (const [a, b] of touch) {
        const mean = (of: Float32Array) => (of[k] + of[k + 1] + of[k + wide] + of[k + wide + 1]) / 4;
        if (mean(each[a]) + mean(each[b]) > -3.3) {
          cells[to] = 1;
          if (turns) {
            // Up is towards the first body or away from it.
            const up = (of: Float32Array) => of[k + wide] + of[k + wide + 1] - of[k] - of[k + 1];
            flanks[up(each[a]) < up(each[b]) ? 1 : 0].push(e);
          }
        }
      }
    }
  }
  return {
    cells,
    depths,
    filled: filled.slice(0, count),
    flanks,
    start,
    presses: !!presses,
    rails: !!rails,
    tears: !!tears,
    crack: slit && { path: slit.map((p) => ({ x: p.x * nx, y: p.y * nx })), turn: 0, through: false },
    holds: (x, y) =>
      bodies.some(({ depth, held }) => !held && depth(x, y) > -plastic.finger) &&
      !bodies.some(({ depth, held }) => held && depth(x, y) > 0),
    turn(x, y, right, up) {
      if (!turns) {
        return 0;
      }
      const [near] = turns.toSorted((a, b) => hypot(x - a.x, y - a.y) - hypot(x - b.x, y - b.y));
      return (x - near.x) * up - (y - near.y) * right > 0 ? 1 : 0;
    },
  };
}
