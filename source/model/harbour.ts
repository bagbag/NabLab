/**
 * The bay of the scene "Radar: harbour in fog": what stands in it, how its boats move and what happens to one's own. A
 * place is in waves of the radar, x to the right of the antenna's middle and y ahead of it. The waves meet, the boat
 * bumps into and the picture is made from the same ground (`bayGround`); all sizes, speeds and places here are set.
 */
import { plateHalf } from './radar';

/** Metres in a wave of 150 MHz: with it the boats, rocks and buildings are as large as real ones. */
export const waveMetres = 2;
/** Microseconds in which it moves on by its own length. */
export const wavePeriod = waveMetres / 299.792;

export type BayPlace = Readonly<{ x: number; y: number }>;
/** `heading` is in radians from straight ahead to the right, `half` half the length. */
export type Boat = Readonly<{ x: number; y: number; heading: number; half: number }>;

/** Stones of the shoals: place and radius. Each group is one obstacle, and no way between two of them is a trap. */
const rocks = [
  [-6, 28, 2.3],
  [-3.6, 29.8, 1.5],
  [-9, 30.1, 1.1],
  [10.6, 37.4, 2.8],
  [14.1, 38.4, 1.5],
  [11.6, 23.6, 1.7],
  [9.8, 22.4, 0.9],
  [-23.0, 30.0, 2.0],
  [-25.6, 31.4, 1.4],
  [-21.4, 32.4, 0.9],
  [30.5, 37.8, 1.8],
  [32.8, 39.3, 1.1],
] as const;
/** The ends of the two moles; the way into the harbour is between them. */
export const moleHeads = { far: { x: 25.4, y: 24.2 }, near: { x: 18, y: 12 } } as const;
const moles = [
  [moleHeads.far.x, moleHeads.far.y, 37, 25.5],
  [37, 25.5, 48, 23],
  [moleHeads.near.x, moleHeads.near.y, 21.5, 4],
  [21.5, 4, 21, -6],
] as const;

type Sailor = Readonly<{ boat: Boat; speed: number; round?: readonly (readonly [number, number])[] }>;
/** One's own boat first. The second lies at anchor side-on before the antenna, so that a first pulse finds something. */
export const fleet: readonly Sailor[] = [
  { boat: { x: -19, y: 41, heading: 1.2, half: 2.7 }, speed: 1.3 },
  { boat: { x: 1, y: 15.4, heading: 1.64, half: 2.6 }, speed: 0 },
  {
    boat: { x: -30, y: 13, heading: 1.6, half: 3.2 },
    speed: 0.8,
    round: [
      [-15, 11],
      [-13, 19],
      [-29, 21],
      [-33, 13],
    ],
  },
  {
    boat: { x: 26, y: 48, heading: -1.4, half: 4.8 },
    speed: 1,
    round: [
      [-28, 53],
      [-24, 57],
      [30, 56],
      [33, 48],
    ],
  },
  {
    boat: { x: 4, y: 45, heading: 1.57, half: 2.6 },
    speed: 0.7,
    round: [
      [20, 45],
      [23, 36],
      [19, 30],
      [5, 33],
      [-3, 38],
      [4, 45],
    ],
  },
  { boat: { x: 33.2, y: 11, heading: 0.1, half: 2.6 }, speed: 0 },
];

// ---- the ground -------------------------------------------------------------------------------------------------------

function hash(x: number, y: number): number {
  let h = (Math.imul(Math.floor(x), 747796405) + Math.imul(Math.floor(y), 2891336453) + 1013904223) >>> 0;
  h = Math.imul(((h >>> ((h >>> 28) + 4)) ^ h) >>> 0, 277803737) >>> 0;
  h = (Math.imul(((h >>> 22) ^ h) >>> 0, 747796405) + 2891336453) >>> 0;
  return ((h ^ (h >>> 15)) >>> 8) / 16777216;
}
function noise(x: number, y: number): number {
  const i = Math.floor(x),
    j = Math.floor(y),
    ease = (f: number) => f * f * f * (f * (f * 6 - 15) + 10),
    u = ease(x - i),
    v = ease(y - j),
    low = hash(i, j) * (1 - u) + hash(i + 1, j) * u,
    high = hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u;
  return low * (1 - v) + high * v;
}
/** How far an edge of stone wanders from its plain shape. */
const rugged = (x: number, y: number) =>
  1.1 * (noise(x * 0.75, y * 0.75) - 0.5) + 0.5 * (noise(x * 1.7 + 9, y * 1.7 + 9) - 0.5);
const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const fromLine = (x: number, y: number, [ax, ay, bx, by]: readonly [number, number, number, number]) => {
  const wx = bx - ax,
    wy = by - ay,
    t = Math.min(1, Math.max(0, ((x - ax) * wx + (y - ay) * wy) / (wx * wx + wy * wy)));
  return Math.hypot(x - ax - wx * t, y - ay - wy * t);
};
const rockAt = (x: number, y: number) =>
  Math.min(...rocks.map(([a, b, r]) => Math.hypot(x - a, y - b) - r)) + rugged(x, y);
/** The land left and right of the bay. */
function shoreAt(x: number, y: number): number {
  const left =
      x + 41 + 2.6 * Math.sin(y * 0.17 + 1) + 0.016 * Math.max(y - 30, 0) ** 2 + 4 * smooth(12, -2, y),
    right = 46 - x + 2 * Math.sin(y * 0.21 + 2) + 0.02 * Math.max(y - 26, 0) ** 2;
  return Math.min(left, right) + 1.9 * rugged(x * 0.6, y * 0.6);
}
/**
 * A mole and, on its head, a radar reflector as harbours carry them: two plates at a right angle that open to the
 * antenna.
 */
function moleAt(x: number, y: number): number {
  let d = Math.min(...moles.map((mole) => fromLine(x, y, mole))) - 0.85;
  for (const head of Object.values(moleHeads)) {
    const far = Math.hypot(head.x, head.y),
      ax = -head.x / far,
      ay = -head.y / far,
      along = (x - head.x) * ax + (y - head.y) * ay - 0.5,
      side = Math.abs((y - head.y) * ax - (x - head.x) * ay);
    d = Math.min(d, fromLine(along, side, [0, 0, 0.85, 0.85]) - 0.13);
  }
  return d;
}

/** Nodes a wave, the first node's place, and how many: more than the waves run through, as the picture reaches farther. */
export const groundMap = { fine: 8, x: -72, y: -4, across: 1153, up: 577 } as const;
/**
 * How far each node of `groundMap` is from the shoals, the land, the moles and the boulders along the water, in this
 * order and less than 0 inside.
 */
export type BayGround = Float32Array;

let made: BayGround | undefined;
export function bayGround(): BayGround {
  if (made) {
    return made;
  }
  const { fine, x: left, y: low, across, up } = groundMap,
    map = new Float32Array(4 * across * up);
  for (let j = 0, at = 0; j < up; j++) {
    for (let i = 0; i < across; i++, at += 4) {
      const x = left + i / fine,
        y = low + j / fine;
      map[at] = rockAt(x, y);
      map[at + 1] = shoreAt(x, y);
      map[at + 2] = moleAt(x, y);
      map[at + 3] = 9;
    }
  }
  // Boulders lie along the water: one in every 1.5 waves near an edge.
  const cell = 1.5;
  for (let j = Math.floor(low / cell); j < (low + up / fine) / cell; j++) {
    for (let i = Math.floor(left / cell); i < -left / cell; i++) {
      const x = (i + 0.25 + 0.5 * hash(i + 3, j + 3)) * cell,
        y = (j + 0.25 + 0.5 * hash(i + 71, j + 71)) * cell,
        r = 0.35 + 0.45 * hash(i + 31, j + 31),
        edge = Math.min(shoreAt(x, y), moleAt(x, y) - 0.5);
      if (edge >= 0.7 || edge <= -1.6) {
        continue;
      }
      const reach = 2,
        a = Math.max(0, Math.ceil((x - reach - left) * fine)),
        b = Math.max(0, Math.ceil((y - reach - low) * fine));
      for (let n = b; n < up && low + n / fine < y + reach; n++) {
        for (let m = a; m < across && left + m / fine < x + reach; m++) {
          const to = 4 * (n * across + m) + 3;
          map[to] = Math.min(map[to], Math.hypot(left + m / fine - x, low + n / fine - y) - r);
        }
      }
    }
  }
  made = map;
  return map;
}
/** How far a place is from what stands fast: less than 0 inside. */
export function groundAt(x: number, y: number): number {
  const map = bayGround(),
    { fine, across, up } = groundMap,
    u = Math.min(across - 1.001, Math.max(0, (x - groundMap.x) * fine)),
    v = Math.min(up - 1.001, Math.max(0, (y - groundMap.y) * fine)),
    i = Math.floor(u),
    j = Math.floor(v),
    at = 4 * (j * across + i),
    row = 4 * across;
  let least = Infinity;
  for (let k = at; k < at + 4; k++) {
    const low = map[k] + (map[k + 4] - map[k]) * (u - i),
      high = map[k + row] + (map[k + row + 4] - map[k + row]) * (u - i);
    least = Math.min(least, low + (high - low) * (v - j));
  }
  return least;
}

// ---- boats ------------------------------------------------------------------------------------------------------------

/** Half the width of a hull a share `t` of its half length ahead of its middle; `hull_width` in fields/field-harbour.wgsl. */
const hullWidth = (t: number, half: number) =>
  (0.17 * half + 0.42) * (t > 0 ? 1 - t ** 2.2 : 1 - 0.16 * t * t);
/** About how far a place is from a boat's side: less than 0 inside. */
export function hullAt({ x, y, heading, half }: Boat, px: number, py: number): number {
  const c = Math.cos(heading),
    s = Math.sin(heading),
    ahead = (px - x) * s + (py - y) * c,
    right = (px - x) * c - (py - y) * s,
    t = Math.min(1, Math.max(-1, ahead / half));
  return Math.max((Math.abs(right) - hullWidth(t, half)) * 0.8, Math.abs(ahead) - half);
}
/** Points around a boat's side. */
function outline({ x, y, heading, half }: Boat): readonly BayPlace[] {
  const c = Math.cos(heading),
    s = Math.sin(heading);
  return Array.from({ length: 26 }, (_, k) => {
    const t = 1 - (2 * (k >> 1)) / 12,
      right = (k % 2 ? 1 : -1) * hullWidth(t, half),
      ahead = t * half;
    return { x: x + s * ahead + c * right, y: y + c * ahead - s * right };
  });
}
/** Where a boat touches the ground or another boat. */
export const touch = (boat: Boat, others: readonly Boat[]): BayPlace | undefined =>
  outline(boat).find(
    ({ x, y }) =>
      groundAt(x, y) < 0 ||
      others.some(
        (other) => Math.hypot(other.x - x, other.y - y) < other.half + 1 && hullAt(other, x, y) < 0,
      ),
  );

const turning = 0.7,
  /** A boat that comes this near is there. */
  there = 0.6;
/** Where a boat is `seconds` later that steers for `goal`: it turns at a set rate, and slowly while its goal is not ahead. */
export function steer(boat: Boat, goal: BayPlace, speed: number, seconds: number): Boat {
  const dx = goal.x - boat.x,
    dy = goal.y - boat.y,
    far = Math.hypot(dx, dy);
  if (far < there || !speed) {
    return boat;
  }
  const off = Math.atan2(dx, dy) - boat.heading,
    turn = off - 2 * Math.PI * Math.round(off / (2 * Math.PI)),
    heading = boat.heading + Math.max(-turning * seconds, Math.min(turning * seconds, turn)),
    way = Math.min(far, speed * seconds * Math.max(0.2, Math.cos(turn)));
  return { ...boat, heading, x: boat.x + Math.sin(heading) * way, y: boat.y + Math.cos(heading) * way };
}
/** Whether a place is inside the harbour: between its moles and 3 waves past the line between their heads. */
export function inHarbour({ x, y }: BayPlace): boolean {
  const { near, far } = moleHeads,
    wx = far.x - near.x,
    wy = far.y - near.y,
    past = ((x - near.x) * wy - (y - near.y) * wx) / Math.hypot(wx, wy);
  return (
    past > 3 &&
    x < 48 &&
    moles.every(([ax, ay, bx, by], k) =>
      // The first two run across the bay with the harbour below them, the others along it with the harbour to the right.
      k < 2
        ? x < ax || x > bx || y < ay + ((by - ay) * (x - ax)) / (bx - ax)
        : y > ay || y < by || x > ax + ((bx - ax) * (y - ay)) / (by - ay),
    )
  );
}

/** Seconds that the fog stays open after a bump. */
const looks = 3.2;
export type BayState = Readonly<{
  /** One's own first. */
  boats: readonly Boat[];
  /** Where one's own boat is steered to. */
  goal?: BayPlace;
  /** Where it bumped into something, and how many seconds ago. */
  bump?: BayPlace & Readonly<{ ago: number }>;
  home: boolean;
}>;

/** The boats of the bay and what becomes of one's own. `steer` sets where it goes, `step` moves all of them on. */
export function createBay() {
  let sailors: { boat: Boat; next: number }[] = [],
    goal: BayPlace | undefined,
    bump: BayState['bump'],
    home = false;
  const restart = () => {
    sailors = fleet.map(({ boat }) => ({ boat, next: 0 }));
    goal = bump = undefined;
    home = false;
  };
  restart();
  return {
    restart,
    get state(): BayState {
      return { boats: sailors.map(({ boat }) => boat), goal, bump, home };
    },
    steer({ x, y }: BayPlace) {
      if (!bump && !home) {
        goal = { x: Math.min(50, Math.max(-50, x)), y: Math.min(56, Math.max(0, y)) };
      }
    },
    step(seconds: number) {
      // Small steps, so that a slow picture lets no boat jump over a rock or past its turn.
      const steps = Math.ceil(seconds / 0.1),
        each = seconds / steps;
      for (let k = 0; k < steps; k++) {
        sailors.forEach((sailor, n) => {
          const { round, speed } = fleet[n];
          if (round) {
            const [x, y] = round[sailor.next];
            sailor.boat = steer(sailor.boat, { x, y }, speed, each);
            if (Math.hypot(x - sailor.boat.x, y - sailor.boat.y) < 2.5) {
              sailor.next = (sailor.next + 1) % round.length;
            }
          }
        });
        const [own, ...others] = sailors;
        if (bump) {
          bump = { ...bump, ago: bump.ago + each };
          if (bump.ago >= looks) {
            own.boat = fleet[0].boat;
            goal = bump = undefined;
          }
          continue;
        }
        if (goal && !home) {
          own.boat = steer(own.boat, goal, fleet[0].speed, each);
          home = inHarbour(own.boat);
        }
        const at = touch(
          own.boat,
          others.map(({ boat }) => boat),
        );
        if (at) {
          bump = { ...at, ago: 0 };
          home = false;
        }
      }
    },
  };
}

// ---- metal for the waves ------------------------------------------------------------------------------------------------

/** The nodes of a wave grid in the bay: how many, how many a wave, and the node of the antenna's middle; its y runs down. */
export type BayGrid = Readonly<{ across: number; up: number; fine: number; x: number; y: number }>;

/** The plate behind the antenna's row. */
const plateAt = (x: number, y: number) => Math.max(Math.abs(x) - plateHalf, Math.abs(y + 0.4) - 0.15);
/** How deep each node lies in what stands fast, in nodes: more than 0 in metal. */
export function stillMetal({ across, up, fine, x, y }: BayGrid): Float32Array {
  const depth = new Float32Array(across * up);
  for (let j = 0, at = 0; j < up; j++) {
    for (let i = 0; i < across; i++, at++) {
      const px = (i - x) / fine,
        py = (y - j) / fine;
      depth[at] = -fine * Math.min(groundAt(px, py), plateAt(px, py));
    }
  }
  return depth;
}
/** The rows of the grid in which a boat may lie. */
export function boatRows({ up, fine, y }: BayGrid, boat: Boat): readonly [from: number, to: number] {
  const reach = boat.half + 1;
  return [
    Math.max(0, Math.floor(y - (boat.y + reach) * fine)),
    Math.min(up, Math.ceil(y - (boat.y - reach) * fine) + 1),
  ];
}
/** Puts a boat into the depths of a grid. */
export function stampBoat(depth: Float32Array, grid: BayGrid, boat: Boat): void {
  const { across, fine, x, y } = grid,
    [from, to] = boatRows(grid, boat),
    reach = boat.half + 1,
    left = Math.max(0, Math.floor(x + (boat.x - reach) * fine)),
    right = Math.min(across, Math.ceil(x + (boat.x + reach) * fine) + 1);
  for (let j = from; j < to; j++) {
    for (let i = left; i < right; i++) {
      const at = j * across + i;
      depth[at] = Math.max(depth[at], -fine * hullAt(boat, (i - x) / fine, (y - j) / fine));
    }
  }
}
