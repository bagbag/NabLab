import type { Place } from './solid-shapes';

/**
 * Trees and tufts of grass as they grow, piece by piece: limbs, leaves, needles, blades. The scene draws each kind once
 * into a picture and stands that picture up in the valley (runtime/loco-land.ts). Only for the look.
 */
export const growthKinds = ['oak', 'ash', 'birch', 'spruce', 'tuft', 'herbs', 'fern'] as const;
/** What a piece is made of, as `HUES` in fields/loco-bake.wgsl. */
const stuff = {
  bark: 0,
  birch: 1,
  oak: 2,
  light: 3,
  needle: 4,
  blade: 5,
  straw: 6,
  flower: 7,
  frond: 8,
} as const;
/** Floats a piece: from here so wide, to there so wide, the way it looks, how open it lies to the sky; what it is. */
export const pieceWords = 12;

type Pieces = number[];
const add = (a: Place, b: Place, k = 1): Place => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]],
  far = (a: Place, b: Place) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  unit = (a: Place) => add([0, 0, 0], a, 1 / (Math.hypot(...a) || 1));

/** Heights are shares of the picture's side; x and z lie round 0. */
export function grow() {
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647,
    around = (r: number): Place => [r * (2 * random() - 1), r * (2 * random() - 1), r * (2 * random() - 1)],
    onBall = (): Place => {
      const z = 2 * random() - 1,
        a = 2 * Math.PI * random(),
        s = Math.sqrt(1 - z * z);
      return [s * Math.cos(a), z, s * Math.sin(a)];
    },
    piece = (
      out: Pieces,
      a: Place,
      ra: number,
      b: Place,
      rb: number,
      n: Place,
      open: number,
      what: number,
    ) => {
      const [x, y, z] = unit(n);
      // Two numbers in one word: how open it lies in the fraction.
      out.push(...a, ra, ...b, rb, x, y, z, what + 0.98 * Math.max(0, Math.min(1, open)));
    };

  /** A tree with leaves: its crown is a heap of round clumps, and limbs reach for each spray of leaves from the nearest wood. */
  const leafy = (
    crown: readonly (readonly [x: number, y: number, z: number, r: number])[],
    {
      trunk,
      foot,
      sprays,
      leaves,
      size,
      bark,
      leaf,
    }: Readonly<{
      trunk: number;
      foot: number;
      sprays: number;
      leaves: number;
      size: number;
      bark: number;
      leaf: number;
    }>,
  ) => {
    const out: Pieces = [],
      wood: { at: Place; from: number; load: number }[] = [{ at: [0, 0, 0], from: -1, load: 0 }],
      reach = (at: Place, from: number) => wood.push({ at, from, load: 0 }) - 1;
    let top = 0;
    for (let k = 1; k <= 12; k++) {
      top = reach([0.014 * Math.sin(1.7 * k), (trunk * k) / 12, 0.012 * Math.cos(2.3 * k)], top);
    }
    const ends = crown
      .flatMap(([x, y, z, r]) =>
        Array.from(
          { length: Math.round((sprays * r * r) / crown.reduce((sum, c) => sum + c[3] ** 2, 0)) },
          () => {
            const n = onBall();
            return { at: add([x, y, z], n, r * (0.55 + 0.45 * Math.sqrt(random()))), n, r };
          },
        ),
      )
      .toSorted(
        (a, b) =>
          Math.hypot(a.at[0], a.at[1] - 0.5 * trunk, a.at[2]) -
          Math.hypot(b.at[0], b.at[1] - 0.5 * trunk, b.at[2]),
      );
    for (const { at, n } of ends) {
      let near = 3,
        least = Infinity;
      wood.forEach((one, k) => {
        // Limbs rise: from below and from wood nearer the trunk.
        const d = far(one.at, at) + 0.9 * Math.max(0, one.at[1] - at[1] + 0.02);
        if (k > 2 && d < least) {
          [near, least] = [k, d];
        }
      });
      const from = wood[near].at,
        bent = add(add(add([0, 0, 0], from, 0.5), at, 0.5), [0, 0.08 * least, 0]),
        end = reach(at, reach(add(bent, around(0.12 * least)), near));
      for (let k = end; k >= 0; k = wood[k].from) {
        wood[k].load++;
      }
      const low = Math.min(...crown.map((c) => c[1] - c[3])),
        high = Math.max(...crown.map((c) => c[1] + c[3])),
        up = (at[1] - low) / (high - low);
      for (let k = 0; k < leaves; k++) {
        const place = add(at, around(1), 0.034 * Math.cbrt(random())),
          way = unit(add(add(onBall(), n, 0.7), [0, -0.35, 0])),
          long = size * (0.7 + 0.6 * random()),
          depth = Math.min(
            ...crown
              .map((c) => far(place, [c[0], c[1], c[2]]) / c[3])
              .map((d) => Math.abs(1 - Math.min(1, d))),
          );
        piece(
          out,
          add(place, way, -0.5 * long),
          0.36 * long,
          add(place, way, 0.5 * long),
          0.36 * long,
          add(n, onBall(), 0.55),
          (0.3 + 0.7 * up) * (1 - 0.75 * Math.min(1, 1.6 * depth)),
          leaf,
        );
      }
    }
    const thick = (load: number) => 0.0011 + foot * Math.sqrt(load / Math.max(1, wood[0].load));
    wood.forEach(({ at, from, load }, k) => {
      if (k && load) {
        const root = wood[from];
        piece(
          out,
          root.at,
          thick(from ? Math.min(root.load, 1.6 * load) : root.load) * (from ? 1 : 1.35),
          at,
          thick(load),
          [0, 0, 1],
          0.35 + 0.4 * at[1],
          bark,
        );
      }
    });
    return out;
  };
  const spruce = () => {
    const out: Pieces = [],
      high = 0.97;
    piece(out, [0, 0, 0], 0.012, [0, high, 0], 0.0015, [0, 0, 1], 0.4, stuff.bark);
    for (let y = 0.07; y < high; y += 0.0135) {
      const t = 1 - y / high,
        long = 0.19 * t ** 0.85 + 0.012;
      for (let k = 0; k < 7; k++) {
        const a = 2.4 * k + 90 * y + random(),
          own = long * (0.72 + 0.4 * random()),
          flat: Place = [Math.cos(a), 0, Math.sin(a)],
          at = (s: number): Place => add([0, y - own * (0.3 * s - 0.24 * s * s) * (1 + t), 0], flat, own * s);
        piece(out, at(0), 0.0016, at(1), 0.0006, [0, 0, 1], 0.2, stuff.bark);
        for (let s = 0.12; s <= 1; s += 0.0085 / own) {
          for (const side of [-1, 1]) {
            const twig = 0.03 * (1.15 - s) + 0.007,
              way = unit([
                flat[0] * 0.8 - side * flat[2],
                -0.42 - 0.5 * random(),
                flat[2] * 0.8 + side * flat[0],
              ]);
            piece(
              out,
              at(s),
              0.0021,
              add(at(s), way, twig * (0.7 + 0.6 * random())),
              0.0012,
              add(add(flat, onBall(), 0.4), [0, 0.45, 0]),
              (0.22 + 0.78 * s) * (0.55 + 0.45 * y),
              stuff.needle,
            );
          }
        }
      }
    }
    return out;
  };
  /** Grass at the size of the picture's lower half; each blade bends over. */
  const grass = (blades: number, dry: number, flowers: number) => {
    const out: Pieces = [];
    for (let k = 0; k < blades; k++) {
      const x = 0.46 * (2 * random() - 1) * (0.55 + 0.45 * random()),
        tall = (0.12 + 0.34 * random() ** 1.6) * (1 - 1.3 * x * x),
        lean = 0.5 * (2 * random() - 1) + 0.25 * Math.sign(x) * Math.abs(x),
        foot: Place = [x, 0, 0.3 * (2 * random() - 1)],
        what = random() < dry ? stuff.straw : stuff.blade,
        wide = (what === stuff.straw ? 0.0014 : 0.0028) * (0.7 + 0.6 * random()),
        at = (s: number): Place =>
          add(foot, [lean * tall * s * s, tall * (s - 0.22 * s * s * Math.abs(lean) * 2), 0]),
        n: Place = [0.8 * (2 * random() - 1), 0.6, 1];
      for (const [s, w, u, v] of [
        [0, 1, 0.36, 1],
        [0.36, 1, 0.7, 0.8],
        [0.7, 0.8, 1, 0.12],
      ]) {
        piece(out, at(s), wide * w, at(u), wide * v, n, 0.12 + (0.88 * (s + u)) / 2, what);
      }
      if (what === stuff.straw) {
        // The ear.
        piece(out, at(0.88), 0.0024, add(at(1), [0.02 * lean, 0.024, 0]), 0.001, n, 1, what);
      }
      if (k < flowers) {
        for (let m = 0; m < 9; m++) {
          const place = add(at(1), [0.016 * (2 * random() - 1), 0.006 * random(), 0]);
          piece(out, place, 0.003, add(place, [0.004, 0.003, 0]), 0.003, [0, 1, 0.6], 1, stuff.flower);
        }
      }
    }
    return out;
  };
  const heap = (many: number, wide: number, low: number, high: number, r: number) =>
    Array.from({ length: many }, (_, k) => {
      const t = (k + 0.5) / many,
        a = 2.4 * k,
        out = wide * Math.sqrt(Math.sin(Math.PI * (0.18 + 0.74 * t)));
      return [
        out * Math.cos(a),
        low + (high - low) * t,
        0.8 * out * Math.sin(a),
        r * (0.75 + 0.5 * random()),
      ] as const;
    });
  /** A fern from one root: fronds that rise, arch over and hang, each with its rows of small leaves. */
  const fern = () => {
    const out: Pieces = [];
    for (let k = 0; k < 17; k++) {
      const side = 2 * ((k + 0.5) / 17) - 1,
        reach = 0.44 * side + 0.08 * (random() - 0.5),
        rise = (0.62 - 0.3 * side * side) * (0.7 + 0.5 * random()),
        deep = 0.25 * (2 * random() - 1),
        at = (t: number): Place => [reach * t, rise * (2.4 * t - 1.7 * t * t), deep * t];
      for (let m = 0; m < 24; m++) {
        const t = m / 24,
          here = at(t),
          next = at(t + 1 / 24),
          along = unit(add(next, here, -1)),
          long = 0.085 * Math.sin(Math.PI * (0.1 + 0.88 * t));
        piece(out, here, 0.0035, next, 0.003, [0, 0, 1], 0.3 + 0.6 * t, stuff.frond);
        for (const turn of [-1, 1]) {
          const way: Place = [-along[1] * turn + 0.5 * along[0], along[0] * turn + 0.5 * along[1], 0];
          piece(
            out,
            here,
            0.01,
            add(here, way, long),
            0.002,
            add([0, 0.5, 1], onBall(), 0.3),
            0.25 + 0.75 * t,
            stuff.frond,
          );
        }
      }
    }
    return out;
  };
  return [
    leafy(heap(15, 0.27, 0.3, 0.86, 0.125), {
      trunk: 0.52,
      foot: 0.021,
      sprays: 520,
      leaves: 30,
      size: 0.0135,
      bark: stuff.bark,
      leaf: stuff.oak,
    }),
    leafy(heap(13, 0.17, 0.26, 0.88, 0.105), {
      trunk: 0.66,
      foot: 0.016,
      sprays: 430,
      leaves: 28,
      size: 0.0125,
      bark: stuff.bark,
      leaf: stuff.oak,
    }),
    leafy(heap(12, 0.1, 0.24, 0.92, 0.07), {
      trunk: 0.84,
      foot: 0.0085,
      sprays: 330,
      leaves: 22,
      size: 0.0095,
      bark: stuff.birch,
      leaf: stuff.light,
    }),
    spruce(),
    grass(520, 0.16, 0),
    grass(330, 0.42, 14),
    fern(),
  ].map((pieces) => Float32Array.from(pieces));
}
