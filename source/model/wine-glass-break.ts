/**
 * A wine glass that breaks: its bowl as small stiff cells, each joined to its neighbours along the side they share
 * (fields/wine.wgsl moves and tears them), and then the pieces that are left. Metres, kilograms and seconds; the middle of
 * the stem's top is at 0, 0, 0 and z is up.
 */
import { bowlRadius, bowlWall, wineGlass, type GlassSwing } from './wine-glass';

const { young, poisson, density, high } = wineGlass,
  /** How stiff a joint is across and along its side, so that all of them together stretch and thin like glass. */
  slide = (1 - 3 * poisson) / (1 + poisson),
  across = (young * (3 + slide)) / (2 * (1 + slide)),
  /** Pa √m: what a crack in glass withstands. */
  tough = 0.75e6;
export const wineCells = {
  /** From one cell to the next, on average. */
  size: 0.0022,
  across,
  along: across * slide,
  /** A bent wall lets less energy into a crack than one pulled as hard all through: (1 + ν) / (3 + ν) of it. */
  tough: tough / Math.sqrt((1 + poisson) / (3 + poisson)),
  /** m/s: no crack in glass runs faster. */
  fastest: 1500,
  /** Seconds: friction in a joint, only to calm what is faster than any swing. */
  calm: 2e-8,
  density,
} as const;
/** The stem holds what is lower. */
const held = 0.0015;

/** A number between 0 and 1 that is always the same for the same inputs. */
const chance = (a: number, b: number, c: number) => {
  const v = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return v - Math.floor(v);
};

/** Steps along the wall from the stem: length, height, radius, and the length in radians. */
function wallLine() {
  const steps = 4000,
    line = [{ s: 0, z: 0, r: bowlRadius(0), q: 0 }];
  for (let k = 1; k <= steps; k++) {
    const before = line[k - 1],
      z = high * (k / steps) ** 2,
      r = bowlRadius(z / high),
      ds = Math.hypot(z - before.z, r - before.r);
    line.push({ s: before.s + ds, z, r, q: before.q + (2 * ds) / (r + before.r) });
  }
  return line;
}
type Corner = Readonly<{ x: number; y: number; to: number }>;

/** The bowl cut into irregular cells of a size, and the joints between them. */
function cutGlass() {
  const { size } = wineCells;
  const line = wallLine(),
    long = line[line.length - 1].s,
    end = line[line.length - 1].q,
    find = (key: 's' | 'q', value: number) => {
      let low = 0,
        top = line.length - 1;
      while (top - low > 1) {
        const middle = (low + top) >> 1;
        if (line[middle][key] <= value) {
          low = middle;
        } else {
          top = middle;
        }
      }
      const a = line[low],
        b = line[top],
        t = Math.min(1, Math.max(0, (value - a[key]) / (b[key] - a[key])));
      return {
        z: a.z + t * (b.z - a.z),
        r: a.r + t * (b.r - a.r),
        q: a.q + t * (b.q - a.q),
        lean: (b.r - a.r) / Math.hypot(b.r - a.r, b.z - a.z),
        rise: (b.z - a.z) / Math.hypot(b.r - a.r, b.z - a.z),
      };
    },
    rows = Math.round(long / (size * 0.87)),
    spots: { angle: number; q: number; row: number }[] = [];
  // Seen in angle and radians along the wall nothing is skewed, so that each cell is what is nearest to its spot.
  for (let row = 0; row < rows; row++) {
    const { r } = find('s', ((row + 0.5) / rows) * long),
      round = Math.max(6, Math.round((2 * Math.PI * r) / size));
    for (let c = 0; c < round; c++) {
      const s = ((row + 0.5 + 0.5 * (chance(row, c, 1) - 0.5)) / rows) * long,
        angle = ((c + (row % 2) / 2 + 0.5 * (chance(row, c, 2) - 0.5)) * 2 * Math.PI) / round;
      spots.push({ angle, q: find('s', s).q, row });
    }
  }
  const count = spots.length,
    places = new Float64Array(3 * count),
    normals = new Float64Array(3 * count),
    masses = new Float64Array(count),
    areas = new Float64Array(count),
    fixed = new Uint8Array(count),
    joints: { a: number; b: number; ends: readonly number[]; corners: readonly [number, number] }[] = [],
    /** Where each cell's sides start in `sides`, and where the last one's end. */
    first = [0],
    /** Round each cell: a corner, and the joint of the side from there on, -1 at the stem or -2 at the rim. */
    sides: { cell: number; corner: number; joint: number }[] = [],
    /** Where cells meet: the angle and the radians along the wall, and the joints that end there with their other ends. */
    corners: {
      angle: number;
      q: number;
      edge: 'rim' | 'stem' | undefined;
      links: { to: number; joint: number }[];
    }[] = [],
    /** The joints a cell has with later ones, by that cell. */
    ahead = spots.map(() => new Map<number, number>()),
    names = new Map<string, number>(),
    byRow = Array.from({ length: rows }, (_, row) =>
      spots.flatMap((spot, i) => (spot.row === row ? [i] : [])),
    ),
    turn = 2 * Math.PI,
    at = (angle: number, q: number) => {
      const { z, r } = find('q', q);
      return [r * Math.cos(angle), r * Math.sin(angle), z];
    };
  for (let i = 0; i < count; i++) {
    const { angle, q, row } = spots[i],
      { r, z, lean, rise } = find('q', q),
      wide = (3 * size) / r;
    let shape: Corner[] = [
      { x: -wide, y: -q, to: -1 },
      { x: wide, y: -q, to: -2 },
      { x: wide, y: end - q, to: -3 },
      { x: -wide, y: end - q, to: -4 },
    ];
    for (let other = Math.max(0, row - 2); other <= Math.min(rows - 1, row + 2); other++) {
      for (const j of byRow[other]) {
        let dx = spots[j].angle - angle;
        dx -= turn * Math.round(dx / turn);
        const dy = spots[j].q - q;
        if (j === i || Math.abs(dx) > 1.3 * wide) {
          continue;
        }
        const reach = (dx * dx + dy * dy) / 2,
          next: Corner[] = [];
        shape.forEach((p, k) => {
          const then = shape[(k + 1) % shape.length],
            past = p.x * dx + p.y * dy - reach,
            later = then.x * dx + then.y * dy - reach;
          if (past <= 0) {
            next.push(p);
          }
          if (past <= 0 !== later <= 0) {
            const share = past / (past - later);
            next.push({
              x: p.x + share * (then.x - p.x),
              y: p.y + share * (then.y - p.y),
              to: past <= 0 ? j : p.to,
            });
          }
        });
        shape = next;
      }
    }
    // A corner belongs to the three that meet there, of which the rim and the stem can be one.
    const cornerOf = (k: number) => {
      const { x, y, to } = shape[k],
        all = [i, to, shape[(k + shape.length - 1) % shape.length].to].toSorted((u, v) => u - v),
        name = all.join();
      let id = names.get(name);
      if (id === undefined) {
        names.set(name, (id = corners.length));
        corners.push({
          angle: angle + x,
          q: q + y,
          edge: all[0] === -3 ? 'rim' : all[0] < 0 ? 'stem' : undefined,
          links: [],
        });
      }
      return id;
    };
    let twice = 0;
    shape.forEach((p, k) => {
      const then = shape[(k + 1) % shape.length];
      twice += p.x * then.y - p.y * then.x;
      if (p.to > i) {
        const [from, to] = [cornerOf(k), cornerOf((k + 1) % shape.length)];
        corners[from].links.push({ to, joint: joints.length });
        corners[to].links.push({ to: from, joint: joints.length });
        ahead[i].set(p.to, joints.length);
        joints.push({
          a: i,
          b: p.to,
          ends: [...at(angle + p.x, q + p.y), ...at(angle + then.x, q + then.y)],
          corners: [from, to],
        });
      }
      sides.push({
        cell: i,
        corner: cornerOf(k),
        joint: p.to < 0 ? (p.to === -3 ? -2 : -1) : ahead[Math.min(i, p.to)].get(Math.max(i, p.to))!,
      });
    });
    first.push(sides.length);
    places.set([r * Math.cos(angle), r * Math.sin(angle), z], 3 * i);
    normals.set([rise * Math.cos(angle), rise * Math.sin(angle), -lean], 3 * i);
    areas[i] = (twice / 2) * r * r;
    masses[i] = density * areas[i] * bowlWall(z / high);
    fixed[i] = z < held ? 1 : 0;
  }
  return {
    count,
    places,
    normals,
    masses,
    areas,
    fixed,
    joints,
    first,
    sides,
    corners,
    line: { end, at: (q: number) => find('q', q) },
  };
}
export type GlassCut = ReturnType<typeof cutGlass>;
let made: GlassCut | undefined;
/** The bowl's cells, the same for every glass. */
export const cutBowl = () => (made ??= cutGlass());

/** How each cell, or whatever else has a place on the wall, moves and turns when the rim goes 1 metre out where the swing goes outwards most: along x first. */
export function swingOfCells(
  { count, places, normals, fixed }: Pick<GlassCut, 'count' | 'places' | 'normals' | 'fixed'>,
  { shape, lobes }: GlassSwing,
) {
  const moves = new Float64Array(3 * count),
    turns = new Float64Array(3 * count);
  for (let i = 0; i < count; i++) {
    if (fixed[i]) {
      continue;
    }
    const [x, y, z] = places.subarray(3 * i, 3 * i + 3),
      angle = Math.atan2(y, x),
      k = Math.min(
        shape.length - 2,
        Math.max(
          0,
          shape.findLastIndex((p) => p.z <= z),
        ),
      ),
      p = shape[k],
      q = shape[k + 1],
      t = Math.min(1, (z - p.z) / (q.z - p.z)),
      mix = (key: 'out' | 'up' | 'round' | 'turn') => p[key] + t * (q[key] - p[key]),
      c = Math.cos(lobes * angle),
      s = Math.sin(lobes * angle),
      out = mix('out') * c,
      round = mix('round') * s,
      r = Math.hypot(x, y),
      [cos, sin] = [x / r, y / r],
      rise = Math.hypot(normals[3 * i], normals[3 * i + 1]),
      lean = -normals[3 * i + 2],
      square = mix('out') * rise - mix('up') * lean,
      // It turns with the wall: about the ways round the bowl, along the wall and out of it.
      about = mix('turn') * c,
      askew = ((lobes * square + mix('round') * rise) * s) / r,
      inWall =
        -0.5 *
        s *
        ((lobes * (mix('out') * lean + mix('up') * rise) + mix('round') * lean) / r +
          (q.round - p.round) / Math.hypot(q.r - p.r, q.z - p.z)),
      level = askew * lean + inWall * rise;
    moves.set([out * cos - round * sin, out * sin + round * cos, mix('up') * c], 3 * i);
    turns.set([level * cos - about * sin, level * sin + about * cos, askew * rise - inWall * lean], 3 * i);
  }
  return { moves, turns };
}

type Triple = [number, number, number];
const cross = (a: ArrayLike<number>, b: ArrayLike<number>): Triple => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
/** What a joint bears by chance, 0.75 to 1.25. */
const luck = (joint: number, seed: number) => 0.75 + 0.5 * chance(joint, seed, 3);

/** What every joint is made of: arms from both cells to its middle, the ways across and along it, and its sizes. */
export function jointsOf({ places, normals, joints }: GlassCut) {
  return joints.map(({ a, b, ends, corners }) => {
    const [x1, y1, z1, x2, y2, z2] = ends,
      middle = [(x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2],
      side = Math.max(1e-7, Math.hypot(x2 - x1, y2 - y1, z2 - z1)),
      t = [(x2 - x1) / side, (y2 - y1) / side, (z2 - z1) / side],
      apart = [0, 1, 2].map((d) => places[3 * b + d] - places[3 * a + d]),
      sum = [0, 1, 2].map((d) => normals[3 * a + d] + normals[3 * b + d]),
      askew = sum[0] * t[0] + sum[1] * t[1] + sum[2] * t[2],
      flat = sum.map((v, d) => v - askew * t[d]),
      size = Math.hypot(...flat),
      n = cross(
        t,
        flat.map((v) => v / size),
      ),
      sign = Math.sign(n[0] * apart[0] + n[1] * apart[1] + n[2] * apart[2]);
    return {
      a,
      b,
      corners,
      middle,
      side,
      long: Math.hypot(...apart),
      wall: bowlWall(middle[2] / high),
      fromA: middle.map((v, d) => v - places[3 * a + d]),
      fromB: middle.map((v, d) => v - places[3 * b + d]),
      across: n.map((v) => sign * v),
      along: t.map((v) => sign * v),
    };
  });
}
export type GlassJoint = ReturnType<typeof jointsOf>[number];

/**
 * Which joint of a glass is nearest to its limit in a swing, and what the others bear: so much that only this one gives
 * way by itself. It is where the bend is greatest and chance made the glass weak.
 */
export function weakest(
  joints: readonly GlassJoint[],
  { moves, turns }: ReturnType<typeof swingOfCells>,
  seed: number,
) {
  let first = 0,
    most = 0;
  joints.forEach(({ a, b, fromA, fromB, across: n, along: t, long, wall }, k) => {
    const [turnA, turnB] = [turns.subarray(3 * a, 3 * a + 3), turns.subarray(3 * b, 3 * b + 3)],
      atA = cross(turnA, fromA),
      atB = cross(turnB, fromB);
    let gap = 0,
      bent = 0;
    for (let d = 0; d < 3; d++) {
      gap += n[d] * (moves[3 * b + d] + atB[d] - moves[3 * a + d] - atA[d]);
      bent += t[d] * (turnB[d] - turnA[d]);
    }
    const pull = (across * (Math.abs(gap) + 0.5 * wall * Math.abs(bent))) / long / luck(k, seed);
    if (pull > most) {
      most = pull;
      first = k;
    }
  });
  return {
    first,
    /** Pascals for each metre the rim goes out. A swing this far bends some spots a little more than one so small. */
    bears: (joint: number) => 1.15 * most * luck(joint, seed),
  };
}

/** Metres from the stem's top down to the table. */
export const tableBelow = 0.075;
/** The loudspeaker's front stands so far from the middle of the glass, so wide and so high over the table. */
export const speakerBox = { front: 0.078, deep: 0.075, wide: 0.084, high: 0.135 } as const;

/** Of each cell where it has gone, how fast, how it has turned as a quaternion, and how fast it turns. */
export type CellsMoving = Readonly<{
  off: Float32Array;
  speed: Float32Array;
  turned: Float32Array;
  spin: Float32Array;
}>;
/** Turned by a small vector. */
function turnedBy(q: ArrayLike<number>, by: readonly number[]): [number, number, number, number] {
  const [x, y, z] = by.map((v) => v / 2),
    next = [
      q[0] + x * q[3] + y * q[2] - z * q[1],
      q[1] + y * q[3] + z * q[0] - x * q[2],
      q[2] + z * q[3] + x * q[1] - y * q[0],
      q[3] - x * q[0] - y * q[1] - z * q[2],
    ],
    size = Math.hypot(...next);
  return next.map((v) => v / size) as [number, number, number, number];
}
const rotated = (q: readonly number[], v: ArrayLike<number>): Triple => {
  const half = cross(q, v).map((w, d) => w + q[3] * v[d]),
    more = cross(q, half);
  return [v[0] + 2 * more[0], v[1] + 2 * more[1], v[2] + 2 * more[2]];
};

/**
 * What is left of a broken glass, as stiff pieces that fly on, fall and come to rest on the table. They pass through each
 * other. The one on the stem stays. Moves `cells` on, those of a piece together.
 */
export function glassPieces(cut: GlassCut, holds: (joint: number) => boolean, cells: CellsMoving) {
  const { count, places, masses, areas, fixed, joints } = cut,
    { off, speed, turned, spin } = cells,
    of = Int32Array.from({ length: count }, (_, i) => i),
    root = (i: number): number => {
      while (of[i] !== i) {
        i = of[i] = of[of[i]];
      }
      return i;
    };
  joints.forEach(({ a, b }, k) => {
    if (holds(k)) {
      of[root(a)] = root(b);
    }
  });
  const groups = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const piece = root(i),
      group = groups.get(piece);
    if (group) {
      group.push(i);
    } else {
      groups.set(piece, [i]);
    }
  }
  const pieces = [...groups.values()]
    .filter((list) => !list.some((i) => fixed[i]))
    .map((list) => {
      const mass = list.reduce((sum, i) => sum + masses[i], 0),
        at = (i: number) => [0, 1, 2].map((d) => places[3 * i + d] + off[3 * i + d]),
        mean = (what: (i: number) => ArrayLike<number>): Triple => {
          const sum: Triple = [0, 0, 0];
          for (const i of list) {
            const v = what(i);
            sum.forEach((_, d) => (sum[d] += (masses[i] * v[d]) / mass));
          }
          return sum;
        },
        middle = mean(at),
        arms = list.map((i) => at(i).map((v, d) => v - middle[d])),
        swirl: Triple = [0, 0, 0];
      let inertia = 0;
      list.forEach((i, k) => {
        const own = (masses[i] * areas[i]) / (3 * Math.PI);
        cross(arms[k], speed.subarray(3 * i, 3 * i + 3)).forEach((v, d) => {
          swirl[d] += masses[i] * v + own * spin[3 * i + d];
        });
        // As if it were as hard to turn every way: a shard's own axes are never seen.
        inertia += (2 / 3) * masses[i] * Math.hypot(...arms[k]) ** 2 + own;
      });
      return {
        cells: list,
        mass,
        inertia,
        middle,
        speed: mean((i) => speed.subarray(3 * i, 3 * i + 3)),
        spin: swirl.map((v) => v / inertia) as Triple,
        arms,
        first: list.map((i) => turned.slice(4 * i, 4 * i + 4)),
        turned: [0, 0, 0, 1] as [number, number, number, number],
        far: Math.max(...arms.map((arm) => Math.hypot(...arm))),
      };
    })
    .toSorted((a, b) => b.mass - a.mass);
  /** Lets them fly on, and gives the energy with which each that did so hit the table. */
  function fall(seconds: number) {
    const hits: { x: number; joules: number }[] = [];
    for (const piece of pieces) {
      const { mass, inertia, middle, speed: v, spin: w, arms, far } = piece;
      v[2] -= 9.81 * seconds;
      const inside =
        middle[0] > speakerBox.front &&
        middle[0] < speakerBox.front + 0.02 &&
        Math.abs(middle[1]) < speakerBox.wide / 2 &&
        middle[2] < speakerBox.high - tableBelow;
      if (inside && v[0] > 0) {
        v[0] *= -0.3;
      }
      middle.forEach((_, d) => (middle[d] += seconds * v[d]));
      piece.turned = turnedBy(
        piece.turned,
        w.map((turn) => turn * seconds),
      );
      if (middle[2] - far >= -tableBelow) {
        continue;
      }
      let low: Triple = [0, 0, Infinity];
      for (const arm of arms) {
        const now = rotated(piece.turned, arm);
        low = now[2] < low[2] ? now : low;
      }
      const deep = -tableBelow - middle[2] - low[2];
      if (deep <= 0) {
        continue;
      }
      middle[2] += deep;
      const meets = cross(w, low).map((turn, d) => turn + v[d]);
      if (meets[2] >= 0) {
        continue;
      }
      const light = (d: number) => 1 / mass + (Math.hypot(...low) ** 2 - low[d] ** 2) / inertia,
        // It hardly bounces, and rubs with a third of what presses it down.
        up = (-(meets[2] < -0.1 ? 1.3 : 1) * meets[2]) / light(2),
        slides = Math.hypot(meets[0], meets[1]),
        rub = slides ? Math.min((0.33 * up) / slides, 1 / Math.max(light(0), light(1))) : 0,
        push = [-rub * meets[0], -rub * meets[1], up];
      if (meets[2] < -0.1) {
        hits.push({ x: middle[0], joules: (mass * meets[2] ** 2) / 2 });
      }
      push.forEach((p, d) => (v[d] += p / mass));
      cross(low, push).forEach((p, d) => (w[d] = 0.97 * (w[d] + p / inertia)));
    }
    return hits;
  }
  /** Writes where the cells are now. */
  function place() {
    for (const { cells: list, arms, first, turned: q, middle } of pieces) {
      list.forEach((i, k) => {
        rotated(q, arms[k]).forEach((v, d) => (off[3 * i + d] = middle[d] + v - places[3 * i + d]));
        const [x, y, z, w] = first[k];
        turned.set(
          [
            q[3] * x + q[0] * w + q[1] * z - q[2] * y,
            q[3] * y - q[0] * z + q[1] * w + q[2] * x,
            q[3] * z + q[0] * y - q[1] * x + q[2] * w,
            q[3] * w - q[0] * x - q[1] * y - q[2] * z,
          ],
          4 * i,
        );
      });
    }
  }
  return {
    pieces,
    fall,
    place,
    stump: 1 - pieces.reduce((sum, { mass }) => sum + mass, 0) / masses.reduce((sum, m) => sum + m, 0),
  };
}
