/**
 * Prince Rupert's drop: molten glass that fell into water. Its skin froze first and the core shrank after it, so the skin
 * is pressed and the core pulled. The drop is a solid cut into irregular cells, each joined to its neighbours across the
 * side they share by a spring along the line between them. Such springs in all directions act like glass: they thin by 1/4
 * of what they stretch, and glass does by 0.22. Nothing needs to turn. Millimetres, microseconds and N/mm².
 */
export const glassDrop = {
  /** The head's radius, its middle at 0, and the tail's at its thinnest; where the tail was pinched off. */
  head: 5,
  tail: 0.9,
  end: 40,
  /** Over how much of its length the neck narrows. */
  neck: 8,
  young: 70000,
  /** N/mm² over (mm/µs)²: 2500 kg/m³. */
  density: 2500,
  /** N/mm² √mm: what a crack in glass withstands, 0.75 MPa √m. */
  tough: 23.7,
  /** mm/µs: no crack in a drop was seen to run faster. Set, not found: without it the frozen-in pull tears a joint a step. */
  fastest: 1.9,
  /** N/mm: what the two new faces of a crack take, by that toughness and the stiffness. */
  faces: 0.0076,
  /** What glass bears at the skin with its small scratches, and inside, where there are none. */
  scratched: 100,
  whole: 1000,
  /** How much more or less by chance. */
  spread: 0.25,
  /** µs: the glass's own friction. */
  damp: 0.005,
} as const;
/** The springs of all directions together stretch like glass when each is twice as stiff. */
export const stiff = 2 * glassDrop.young;

/** A number between 0 and 1 that is always the same for the same inputs. */
const chance = (a: number, b: number, c: number) => {
  const v = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return v - Math.floor(v);
};

const neckRadius = (x: number) => {
    const { head, tail, neck } = glassDrop;
    return tail + (head - tail) / (1 + (x / neck) ** 2) ** 1.5;
  },
  /** The tail's end is round, or its core would lie open there. */
  tip = { x: glassDrop.end - neckRadius(glassDrop.end), radius: neckRadius(glassDrop.end) };
/** The drop's radius at a place along it: a ball's in front of the middle of its head. */
export function dropRadius(x: number) {
  const { head, end } = glassDrop;
  if (x < -head || x > end) {
    return 0;
  }
  return x < 0
    ? Math.sqrt(head * head - x * x)
    : x > tip.x
      ? Math.sqrt(tip.radius ** 2 - (x - tip.x) ** 2)
      : neckRadius(x);
}
/** How deep a place is below the skin (less than 0 outside), and the way out. */
export function dropDepth(x: number, y: number, z: number) {
  const { head, tail, neck } = glassDrop,
    round = Math.hypot(y, z);
  if (x < 0 || x > tip.x) {
    const from = x < 0 ? x : x - tip.x,
      far = Math.max(Math.hypot(from, round), 1e-9);
    return {
      depth: (x < 0 ? head : tip.radius) - far,
      out: [from / far, y / far, z / far] as const,
    };
  }
  const slope = (-3 * (head - tail) * x) / (neck * neck * (1 + (x / neck) ** 2) ** 2.5),
    long = Math.hypot(1, slope),
    r = Math.max(round, 1e-9);
  return {
    depth: (neckRadius(x) - round) / long,
    out: [-slope / long, y / r / long, z / r / long] as const,
  };
}

type Point = readonly [number, number, number];
type Face = Readonly<{ to: number; points: readonly Point[] }>;
/** What is left of a body with flat sides on the near side of a plane: `out` · p <= `reach`. */
function sliced(faces: readonly Face[], [a, b, c]: Point, reach: number, to: number): readonly Face[] {
  const kept: Face[] = [],
    rim: Point[] = [];
  let cut = false;
  for (const face of faces) {
    const points: Point[] = [];
    for (let k = 0; k < face.points.length; k++) {
      const p = face.points[k],
        q = face.points[(k + 1) % face.points.length],
        past = p[0] * a + p[1] * b + p[2] * c - reach,
        then = q[0] * a + q[1] * b + q[2] * c - reach;
      if (past <= 0) {
        points.push(p);
      } else {
        cut = true;
      }
      if (past <= 0 !== then <= 0) {
        const t = past / (past - then),
          edge: Point = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])];
        points.push(edge);
        rim.push(edge);
      }
    }
    if (points.length > 2) {
      kept.push({ to: face.to, points });
    }
  }
  if (!cut) {
    return faces;
  }
  if (rim.length > 2) {
    // The new side: its corners in turn round its middle.
    const middle = [0, 1, 2].map((d) => rim.reduce((sum, p) => sum + p[d], 0) / rim.length),
      u = Math.abs(a) < 0.6 ? [0, c, -b] : [-c, 0, a],
      v = [b * u[2] - c * u[1], c * u[0] - a * u[2], a * u[1] - b * u[0]],
      size = Math.hypot(...u),
      angle = (p: Point) => {
        const w = p.map((value, d) => value - middle[d]);
        return Math.atan2(
          (w[0] * v[0] + w[1] * v[1] + w[2] * v[2]) / size,
          w[0] * u[0] + w[1] * u[1] + w[2] * u[2],
        );
      };
    kept.push({
      to,
      points: rim
        .map((p) => ({ p, at: angle(p) }))
        .toSorted((p, q) => p.at - q.at)
        .map(({ p }) => p),
    });
  }
  return kept;
}
/** A flat side's size, its share in the body round 0, and that share's weight in each direction. */
function measured(points: readonly Point[]) {
  const sum = [0, 0, 0],
    weight = [0, 0, 0],
    [o] = points;
  for (let k = 1; k + 1 < points.length; k++) {
    const p = points[k].map((v, d) => v - o[d]),
      q = points[k + 1].map((v, d) => v - o[d]);
    const flat = [
        (p[1] * q[2] - p[2] * q[1]) / 2,
        (p[2] * q[0] - p[0] * q[2]) / 2,
        (p[0] * q[1] - p[1] * q[0]) / 2,
      ],
      part = Math.abs(flat[0] * o[0] + flat[1] * o[1] + flat[2] * o[2]) / 3;
    for (let d = 0; d < 3; d++) {
      sum[d] += flat[d];
      weight[d] += (part * (3 * o[d] + p[d] + q[d])) / 4;
    }
  }
  return {
    area: Math.hypot(...sum),
    volume: Math.abs(sum[0] * o[0] + sum[1] * o[1] + sum[2] * o[2]) / 3,
    weight,
  };
}

/** One number for a place in the lattice. */
const name = (i: number, j: number, k: number) => (i + 500) * 1e6 + (j + 500) * 1e3 + k + 500;

/** The drop in cells `size` apart on average. */
export function cutDrop(size: number) {
  const { head, end } = glassDrop,
    spots: number[] = [],
    grid = new Map<number, number>(),
    ways: number[] = [],
    // Two such lattices, one in the middle of the other, are the most even way to fill a room.
    step = size * 2 ** (1 / 3),
    wide = Math.ceil(head / step) + 1;
  for (let i = -2 * wide; i <= (2 * end) / step + 2; i++) {
    for (let j = -2 * wide; j <= 2 * wide; j++) {
      for (let k = -2 * wide; k <= 2 * wide; k++) {
        if ((i & 1) !== (j & 1) || (i & 1) !== (k & 1)) {
          continue;
        }
        const [x, y, z] = [i, j, k].map((v, d) => (v / 2 + 0.36 * (chance(i, j, k + 0.31 * d) - 0.5)) * step);
        if (dropDepth(x, y, z).depth > 0.25 * size) {
          grid.set(name(i, j, k), spots.length / 3);
          spots.push(x, y, z);
          ways.push(i, j, k);
        }
      }
    }
  }
  const count = spots.length / 3,
    volume = new Float64Array(count),
    /** How much of the skin is its own, and how deep below it a cell's middle is. */
    skin = new Float64Array(count),
    depth = new Float64Array(count),
    joints: { a: number; b: number; long: number; area: number }[] = [],
    /** The steps to the spots round one, nearest first, and how near they can have come. */
    near: (readonly [number, number, number, number])[] = [];
  for (let i = -4; i <= 4; i++) {
    for (let j = -4; j <= 4; j++) {
      for (let k = -4; k <= 4; k++) {
        if ((i & 1) === (j & 1) && (i & 1) === (k & 1) && (i || j || k)) {
          near.push([i, j, k, (Math.hypot(i, j, k) / 2 - 0.8) * step]);
        }
      }
    }
  }
  near.sort((p, q) => p[3] - q[3]);
  /** What is nearer to a cell's spot than to any other and in the drop, seen from that spot. */
  const shape = (i: number) => {
    const [x, y, z] = spots.slice(3 * i, 3 * i + 3),
      w = 2 * size,
      corner = (a: number, b: number, c: number): Point => [a * w, b * w, c * w],
      { depth: deep, out } = dropDepth(x, y, z);
    let faces: readonly Face[] = [-1, 1].flatMap((s) => [
      { to: -1, points: [corner(s, -1, -1), corner(s, 1, -1), corner(s, 1, 1), corner(s, -1, 1)] },
      { to: -1, points: [corner(-1, s, -1), corner(1, s, -1), corner(1, s, 1), corner(-1, s, 1)] },
      { to: -1, points: [corner(-1, -1, s), corner(1, -1, s), corner(1, 1, s), corner(-1, 1, s)] },
    ]);
    depth[i] = deep;
    faces = sliced(faces, out, deep, -2);
    let far = Infinity;
    for (const [di, dj, dk, away] of near) {
      // No spot from here on can be near enough to take anything of what is left.
      if (away > 2 * far) {
        break;
      }
      const j = grid.get(name(ways[3 * i] + di, ways[3 * i + 1] + dj, ways[3 * i + 2] + dk));
      if (j === undefined) {
        continue;
      }
      const way: Point = [spots[3 * j] - x, spots[3 * j + 1] - y, spots[3 * j + 2] - z],
        long = Math.hypot(...way);
      if (long > 2 * far) {
        continue;
      }
      const less = sliced(faces, [way[0] / long, way[1] / long, way[2] / long], long / 2, j);
      if (less !== faces) {
        faces = less;
        far = 0;
        for (const { points } of faces) {
          for (const [a, b, c] of points) {
            far = Math.max(far, a * a + b * b + c * c);
          }
        }
        far = Math.sqrt(far);
      }
    }
    return faces.map(({ to, points }) => ({ to, ...measured(points) }));
  };
  // Each spot goes to the middle of its cell a few times: then the skin's cells are all as thick, and none sticks out.
  for (let round = 0; round < 6; round++) {
    const next = [...spots];
    for (let i = 0; i < count; i++) {
      const sides = shape(i),
        whole = sides.reduce((sum, side) => sum + side.volume, 0);
      for (let d = 0; d < 3; d++) {
        next[3 * i + d] += sides.reduce((sum, side) => sum + side.weight[d], 0) / whole;
      }
    }
    next.forEach((v, d) => (spots[d] = v));
  }
  for (let i = 0; i < count; i++) {
    for (const { to, area, volume: share } of shape(i)) {
      volume[i] += share;
      if (to < 0) {
        skin[i] += area;
      } else if (to > i && area > 1e-3 * size * size) {
        const long = Math.hypot(...[0, 1, 2].map((d) => spots[3 * to + d] - spots[3 * i + d]));
        joints.push({ a: i, b: to, area, long });
      }
    }
  }
  return { size, count, at: Float32Array.from(spots), volume, skin, depth, joints };
}
export type DropCut = ReturnType<typeof cutDrop>;

/** Molten glass in water, in kelvin, seconds and metres where not said otherwise. */
export const quench = {
  start: 1000,
  water: 20,
  /** From glass to water, W/(m² K): boiling water, set. */
  boils: 10000,
  conducts: 1.3,
  /** J/(m³ K). */
  holds: 2.9e6,
  /** Of its length a kelvin. Set for the measured push, with the beat below: hard glass shrinks by half as much, soft glass by more. */
  shrinks: 18e-6,
  /** Where glass lets go of a stress in a second, and by how many kelvin more it does so e times faster. */
  soft: 555,
  softer: 12,
  /** Seconds until all of it is hard, in beats of so many, one slice of the springs in each. */
  seconds: 10.5,
  beat: 0.004,
  /** Share of all speed that a slice takes away meanwhile, and then while the forces come to balance for so many µs. */
  slow: 0.05,
  balances: 90,
  calms: 0.02,
} as const;
/** A hammer on the head and an anvil under it: a push over a round spot that rises and falls once in so many µs. Set. */
export const dropBlow = { radius: 2, lasts: 40 } as const;
/** Which share of a blow each cell takes: pressed down where the hammer is, and held up on the anvil. */
export function blowShares({ count, at, skin }: DropCut) {
  const shares = new Float64Array(count),
    sums = [0, 0];
  for (let i = 0; i < count; i++) {
    const [x, y, z] = at.subarray(3 * i, 3 * i + 3),
      far = Math.hypot(x, z) / dropBlow.radius;
    if (skin[i] > 0 && far < 1 && Math.abs(y) > glassDrop.head / 2) {
      shares[i] = -Math.sign(y) * skin[i] * (1 - far * far);
      sums[y > 0 ? 0 : 1] += Math.abs(shares[i]);
    }
  }
  return shares.map((share) => share / sums[share < 0 ? 0 : 1]);
}
/** W/K through each joint and out of each cell's skin, and J/K in each cell. */
export function heatWays({ joints, skin, depth, volume }: DropCut) {
  const { boils, conducts, holds } = quench;
  return {
    through: joints.map((j) => (1e-3 * conducts * j.area) / j.long),
    outward: skin.map((s, i) => (1e-6 * s) / (1 / boils + (1e-3 * depth[i]) / conducts)),
    stores: volume.map((v) => 1e-9 * v * holds),
  };
}

/**
 * The drop as springs and weights, moved on a slice at a time as the graphics chip would, in 32-bit numbers. A joint's
 * `rest` is the stretch at which it neither pulls nor pushes: what the cooling froze into it.
 */
export function createDrop(cut: DropCut, seed = 0) {
  const { count, at, volume, skin, joints } = cut,
    n = joints.length,
    // A cell of the core can touch the skin with a corner, a hundredth of what others show: no scratch reaches into it.
    scratched = (i: number) => skin[i] > 0.5 * cut.size ** 2,
    a = Int32Array.from(joints, (joint) => joint.a),
    b = Int32Array.from(joints, (joint) => joint.b),
    area = Float32Array.from(joints, (joint) => joint.area),
    long = Float32Array.from(joints, (joint) => joint.long),
    way = Float32Array.from(joints.flatMap((j) => [0, 1, 2].map((d) => at[3 * j.b + d] - at[3 * j.a + d]))),
    middle = Float32Array.from(
      joints.flatMap((j) => [0, 1, 2].map((d) => (at[3 * j.b + d] + at[3 * j.a + d]) / 2)),
    ),
    luck = Float32Array.from(joints, (_, k) => 1 + glassDrop.spread * (2 * chance(k, seed, 3) - 1)),
    bears = Float32Array.from(
      joints,
      (j, k) => luck[k] * (scratched(j.a) && scratched(j.b) ? glassDrop.scratched : glassDrop.whole),
    ),
    /** Beside a crack. */
    weak = Float32Array.from(joints, (j, k) => luck[k] * glassDrop.tough * Math.sqrt(2 / (Math.PI * j.long))),
    rest = new Float32Array(n),
    pull = new Float32Array(n),
    /** The share that has torn, 1 once it is through, and when that was. */
    open = new Float32Array(n),
    born = new Float32Array(n).fill(Infinity),
    off = new Float32Array(3 * count),
    speed = new Float32Array(3 * count),
    force = new Float32Array(3 * count),
    /** The mean stress in each cell as xx, yy, zz, xy, xz, yz, and the one of the slice before. */
    stress = new Float32Array(6 * count),
    before = new Float32Array(6 * count),
    /** The first crack at each cell: its place, or none. */
    crack = new Float32Array(3 * count).fill(Infinity),
    springs = new Float64Array(count),
    /**
     * What is frozen into each cell over what it takes to part it from all others. Above 1 a crack that comes by has the
     * energy for crumbs finer than cells, so all of the cell's joints go, pressed ones too.
     */
    frozen = new Float32Array(count),
    around = new Float64Array(count);
  joints.forEach((j) => {
    springs[j.a] += (stiff * j.area) / j.long;
    springs[j.b] += (stiff * j.area) / j.long;
    around[j.a] += j.area / 2;
    around[j.b] += j.area / 2;
  });
  // No weight on springs swings faster than this.
  const slice =
    0.6 * springs.reduce((least, k, i) => Math.min(least, Math.sqrt((glassDrop.density * volume[i]) / k)), 1);
  const drop = {
    cut,
    count,
    joints: n,
    a,
    b,
    slice,
    way,
    long,
    area,
    bears,
    weak,
    rest,
    pull,
    open,
    born,
    off,
    speed,
    stress,
    middle,
    time: 0,
    torn: 0,
    frozen,
    /** Takes the stress of now as what is frozen in. */
    keep() {
      for (let i = 0; i < count; i++) {
        const [xx, yy, zz, xy, xz, yz] = stress.subarray(6 * i, 6 * i + 6),
          squares = xx * xx + yy * yy + zz * zz + 2 * (xy * xy + xz * xz + yz * yz),
          // Such springs thin by 1/4 of what they stretch.
          stored = (1.25 * squares - 0.25 * (xx + yy + zz) ** 2) / (2 * glassDrop.young);
        frozen[i] = (stored * volume[i]) / (glassDrop.faces * around[i]);
      }
    },
    /** Tears joint `k` through. */
    tear(k: number) {
      open[k] = 1;
      born[k] = drop.time;
      drop.torn++;
      for (const i of [a[k], b[k]]) {
        if (crack[3 * i] === Infinity) {
          crack.set(middle.subarray(3 * k, 3 * k + 3), 3 * i);
        }
      }
    },
    /** One slice; `slow` is the share of its speed that everything loses, and nothing tears while `breaks` is off. */
    step(breaks: boolean, slow = 0, push?: Float32Array) {
      const damp = glassDrop.damp;
      if (push) {
        force.set(push);
      } else {
        force.fill(0);
      }
      before.set(stress);
      stress.fill(0);
      for (let k = 0; k < n; k++) {
        const i = 3 * a[k],
          j = 3 * b[k],
          x = way[3 * k],
          y = way[3 * k + 1],
          z = way[3 * k + 2],
          dx = off[j] - off[i],
          dy = off[j + 1] - off[i + 1],
          dz = off[j + 2] - off[i + 2],
          l = long[k],
          nx = x + dx,
          ny = y + dy,
          nz = z + dz,
          far = Math.sqrt(nx * nx + ny * ny + nz * nz),
          // The change alone, not a length less another: those would lose the small stretch of stiff glass.
          stretch =
            (2 * (x * dx + y * dy + z * dz) + dx * dx + dy * dy + dz * dz) / ((far + l) * l) - rest[k];
        let load = stiff * stretch;
        pull[k] = load;
        const part = open[k];
        if (part >= 1) {
          // Broken: the two only push each other.
          if (load >= 0) {
            continue;
          }
        } else if (breaks) {
          // One spring says little, as it lies askew between irregular cells: what counts is the stress in both.
          const p = 2 * i,
            q = 2 * j,
            pulled =
              ((before[p] + before[q]) * x * x +
                (before[p + 1] + before[q + 1]) * y * y +
                (before[p + 2] + before[q + 2]) * z * z +
                2 *
                  ((before[p + 3] + before[q + 3]) * x * y +
                    (before[p + 4] + before[q + 4]) * x * z +
                    (before[p + 5] + before[q + 5]) * y * z)) /
              (2 * l * l),
            from = crack[i] !== Infinity ? i : crack[j] !== Infinity ? j : -1,
            // What has torn already bears nothing.
            holds = (from < 0 ? bears[k] : weak[k]) * (1 - part),
            crumbles = from < 0 ? 0 : Math.max(0, 1 - 1 / Math.max(frozen[a[k]], frozen[b[k]], 1)),
            // The nearer to what it takes, the slower a crack runs.
            pace = Math.max(crumbles, pulled > holds ? 1 - (holds / pulled) ** 2 : 0);
          if (pace > 0) {
            // A crack comes from where the last one ended.
            const reach =
              from < 0
                ? l
                : Math.max(
                    0.1 * l,
                    Math.hypot(
                      middle[3 * k] - crack[from],
                      middle[3 * k + 1] - crack[from + 1],
                      middle[3 * k + 2] - crack[from + 2],
                    ),
                  );
            open[k] = part + (slice * glassDrop.fastest * pace) / reach;
            if (open[k] >= 1) {
              drop.tear(k);
              continue;
            }
          }
          load *= load > 0 ? 1 - part : 1;
        }
        load +=
          (stiff *
            damp *
            ((speed[j] - speed[i]) * nx +
              (speed[j + 1] - speed[i + 1]) * ny +
              (speed[j + 2] - speed[i + 2]) * nz)) /
          (far * l);
        const f = (load * area[k]) / far,
          g = (load * area[k]) / (2 * l);
        for (let c = a[k]; ; c = b[k]) {
          const h = g / volume[c];
          stress[6 * c] += h * x * x;
          stress[6 * c + 1] += h * y * y;
          stress[6 * c + 2] += h * z * z;
          stress[6 * c + 3] += h * x * y;
          stress[6 * c + 4] += h * x * z;
          stress[6 * c + 5] += h * y * z;
          if (c === b[k]) {
            break;
          }
        }
        force[i] += f * nx;
        force[i + 1] += f * ny;
        force[i + 2] += f * nz;
        force[j] -= f * nx;
        force[j + 1] -= f * ny;
        force[j + 2] -= f * nz;
      }
      const keeps = 1 - slow;
      for (let i = 0; i < count; i++) {
        const by = slice / (glassDrop.density * volume[i]);
        for (let d = 3 * i; d < 3 * i + 3; d++) {
          speed[d] = (speed[d] + by * force[d]) * keeps;
          off[d] += slice * speed[d];
        }
      }
      drop.time += slice;
    },
    /** What swings and what is stored in the springs, in mJ. */
    energy() {
      let sum = 0;
      for (let k = 0; k < n; k++) {
        if (open[k] < 1 || pull[k] < 0) {
          sum += (pull[k] ** 2 / (2 * stiff)) * area[k] * long[k] * (pull[k] > 0 ? 1 - open[k] : 1);
        }
      }
      for (let d = 0; d < 3 * count; d++) {
        sum += 0.5 * glassDrop.density * volume[Math.floor(d / 3)] * speed[d] ** 2;
      }
      return sum;
    },
  };
  return drop;
}
export type Drop = ReturnType<typeof createDrop>;

/**
 * Lets the drop fall into water: heat leaves through its skin, each joint shrinks as it cools, and lets go of its stress as
 * long as it is soft. What it cannot let go of any more is what stays. Nothing tears.
 */
export function quenchDrop(drop: Drop) {
  const { cut, rest, a, b } = drop,
    { count } = cut,
    { start, water, shrinks, soft, softer, beat } = quench,
    { through, outward, stores } = heatWays(cut),
    heat = new Float64Array(count).fill(start),
    flow = new Float64Array(count),
    warm = new Float64Array(rest.length).fill(start);
  for (let left = quench.seconds / beat; left > 0; left--) {
    flow.fill(0);
    through.forEach((w, k) => {
      const q = w * (heat[b[k]] - heat[a[k]]);
      flow[a[k]] += q;
      flow[b[k]] -= q;
    });
    for (let i = 0; i < count; i++) {
      heat[i] += (beat / stores[i]) * (flow[i] + outward[i] * (water - heat[i]));
    }
    for (let k = 0; k < rest.length; k++) {
      const now = (heat[a[k]] + heat[b[k]]) / 2;
      rest[k] += shrinks * (now - warm[k]);
      warm[k] = now;
      // Its own stretch is what it pulls with; soft glass gives way to it.
      rest[k] +=
        (drop.pull[k] / stiff) * (1 - Math.exp(-beat * Math.exp(Math.min(50, (now - soft) / softer))));
    }
    drop.step(false, quench.slow);
  }
  for (let k = 0; k < rest.length; k++) {
    rest[k] += shrinks * (water - warm[k]);
  }
  // Until every force in it is balanced, which takes longest along the thin tail: after a third of it, that still tears.
  for (const balanced = drop.time + quench.balances; drop.time < balanced;) {
    drop.step(false, quench.calms);
  }
  drop.keep();
  drop.speed.fill(0);
  drop.time = 0;
}
