import { locoSizes } from './loco-sizes';
import { malletHill } from './mallet';
import { createSolids, oblong, round, type Place, type Point, type Solids } from './solid-shapes';

/**
 * The places along the line as solid bodies: a small American freight stop with its water tank, a rock cutting on the climb, an iron
 * bridge on top, and a post and rail fence along the open line. x counts metres of the track (the engine's front), y up
 * from the rail, z toward the eye. fields/loco-land.wgsl stands them where the train is. Only for the look.
 */
export const locoSpans = {
  station: [-4, 62],
  cutting: [300, 390],
  bridge: [560, 625],
} as const;
/** What moves a part of the places (`built_part` in fields/loco-land.wgsl): beyond the groups of the engine. */
const groups = { built: 200, fence: 201 } as const;
/** Where the front of the train stands on the engine. */
const front = locoSizes.long;
/** m from a pier of the bridge to the next. */
const apart = (locoSpans.bridge[1] - locoSpans.bridge[0]) / 4;
/** m of fence that repeat. */
export const fenceLong = 10;

export const placeStuff = [
  'SIDING',
  'SHINGLE',
  'TRIM',
  'GLASS',
  'STONE',
  'IRON',
  'CINDER',
  'SACK',
  'LAMP',
  'TIMBER',
  'ROCK',
  'EARTH',
] as const;
const M = Object.fromEntries(placeStuff.map((name, k) => [name, k])) as Record<
  (typeof placeStuff)[number],
  number
>;

const float = (value: number) => value.toFixed(3);
const placesWgsl = [
  `const LINE_START = ${float(malletHill.start)};`,
  ...placeStuff.map((name, k) => `const ST_${name} = ${k}u;`),
  ...Object.entries(locoSpans).map(
    ([name, [from, to]]) => `const ${name.toUpperCase()}_SPAN = vec2f(${float(from)}, ${float(to)});`,
  ),
  `const LINE_LONG = ${float(malletHill.length)};`,
  `const FRONT_AT = ${float(front)};`,
  `const FENCE_LONG = ${float(fenceLong)};`,
  ...Object.entries(groups).map(([name, k]) => `const BY_${name.toUpperCase()} = ${k}u;`),
  '',
].join('\n');

/** Whether any of a span can show while the front is at `place`. */
export function placeNear([from, to]: readonly [number, number], place: number, about = 30) {
  const { length } = malletHill,
    past = (((place - front / 2 - (from + to) / 2) % length) + 1.5 * length) % length;
  return Math.abs(past - length / 2) < (to - from) / 2 + about;
}

const upright = { x: [0, 1, 0] as Place, y: [1, 0, 0] as Place },
  /** For outlines in (toward the eye, up): their depth then runs against x. */
  across = { x: [0, 0, 1] as Place, y: [0, 1, 0] as Place };

const box = (s: Solids, [x0, x1]: Point, [y0, y1]: Point, [z0, z1]: Point, material: number, bevel = 0.012) =>
  s.plate(oblong(x0, x1, y0, y1), z0, z1, material, { bevel });
/** A post: a round one from a height to a height. */
const post = (s: Solids, x: number, z: number, [y0, y1]: Point, r: number, material: number, top = r) =>
  s.within({ at: [x, y0, z], ...upright }, () =>
    s.turned(
      [
        [0, 0],
        [y1 - y0, 0],
        [y1 - y0, top],
        [0, r],
      ],
      material,
      { steps: 12 },
    ),
  );
/** An outline in (toward the eye, up), from an x to an x. */
const prism = (s: Solids, outline: readonly Point[], [x0, x1]: Point, material: number, bevel = 0) =>
  s.within(across, () => s.plate(outline, -x1, -x0, material, { bevel }));

/** A window or a door in a wall that faces the eye at `z`. */
function opening(s: Solids, x: number, z: number, [y0, y1]: Point, wide: number, door = false) {
  const [a, b] = [x - wide / 2, x + wide / 2];
  box(s, [a - 0.12, b + 0.12], [y1, y1 + 0.13], [z, z + 0.05], M.TRIM);
  box(s, [a - 0.1, b + 0.1], [y0 - 0.1, y0], [z, z + 0.12], M.TRIM);
  box(s, [a, b], [y0, y1], [z - 0.05, z + 0.012], door ? M.TRIM : M.GLASS, 0);
  for (const at of [a, b - 0.07, x - 0.025]) {
    box(s, [at, at + (at === x - 0.025 ? 0.05 : 0.07)], [y0, y1], [z, z + 0.045], M.TRIM);
  }
  for (const at of door ? [y0 + 0.9, y1 - 0.5] : [y0, (y0 + y1) / 2, y1 - 0.07]) {
    box(s, [a, b], [at, at + 0.07], [z, z + 0.05], M.TRIM);
  }
}

/** Boards from an x to an x and a z to a z, their upper side at `top`, the gaps between them across the track. */
function deck(s: Solids, [x0, x1]: Point, [z0, z1]: Point, top: number, ground: number) {
  const count = Math.round((x1 - x0) / 0.36),
    wide = (x1 - x0) / count;
  for (let k = 0; k < count; k++) {
    const x = x0 + k * wide;
    box(s, [x + 0.007, x + wide - 0.007], [top - 0.06, top], [z0, z1 + 0.03 * s.random()], M.TIMBER, 0);
  }
  // The beam under their ends, on posts; dark behind them.
  box(s, [x0, x1], [top - 0.3, top - 0.06], [z1 - 0.2, z1 - 0.04], M.TIMBER);
  box(s, [x0 + 0.1, x1 - 0.1], [ground, top - 0.06], [z0, z1 - 0.5], M.TRIM, 0);
  for (let x = x0 + 0.15; x < x1; x += 1.93) {
    box(s, [x - 0.1, x + 0.1], [ground - 0.1, top - 0.3], [z1 - 0.22, z1 - 0.02], M.TIMBER);
  }
}

/**
 * A small freight stop of about 1940: a wooden depot under a wide roof, a water tank on legs, a platform for freight. At
 * the start the tank stands over the cab and the depot before the engine, so that its smoke has the sky behind it.
 */
function station(s: Solids) {
  const [from, to] = locoSpans.station,
    ground = -0.24;
  s.plate(
    [
      [from - 7, -3],
      [to + 7, -3],
      [to + 7, -0.95],
      [to, ground],
      [from, ground],
      [from - 7, -0.95],
    ],
    -14,
    -1.72,
    M.CINDER,
  );
  tank(s, 23.6, -5.1, ground);
  depot(s, [41.6, 50.4], ground);
  freight(s, [53.4, 60.4], ground);
}

function depot(s: Solids, [left, right]: Point, ground: number) {
  const floor = 0.36,
    [face, back] = [-6.6, -10],
    [eaves, ridge] = [3.0, 4.5],
    [mid, half] = [(face + back) / 2, (face - back) / 2],
    /** How far the roof reaches beyond the walls. */
    wide = 1.35,
    under = eaves - 0.12,
    pitch = (ridge - under) / (half + wide);
  deck(s, [left - 1.9, right + 1.9], [back, -2.5], floor, ground);
  box(s, [left, right], [floor, eaves + 0.3], [back, face], M.SIDING, 0);
  // Below the sills the boards stand upright, under a rail; corners and the band under the roof are of the trim's color.
  box(s, [left - 0.02, right + 0.02], [floor, floor + 0.16], [back, face + 0.05], M.TRIM);
  box(s, [left - 0.02, right + 0.02], [1.2, 1.28], [back, face + 0.05], M.TRIM);
  for (let x = left + 0.2; x < right; x += 0.3) {
    box(s, [x, x + 0.045], [floor + 0.16, 1.2], [face, face + 0.022], M.SIDING, 0);
  }
  for (const x of [left - 0.03, right - 0.11]) {
    box(s, [x, x + 0.14], [floor, eaves + 0.3], [face - 0.1, face + 0.035], M.TRIM);
  }
  for (const x of [left, right - 0.1]) {
    prism(
      s,
      [
        [back, eaves + 0.2],
        [face, eaves + 0.2],
        [mid, ridge - 0.1],
      ],
      [x, x + 0.1],
      M.SIDING,
    );
  }
  // The roof, with boards along its gables and rafters that show under its edge.
  const [x0, x1] = [left - 1.1, right + 1.1];
  for (const side of [1, -1]) {
    const foot = mid + side * (half + wide),
      slope = (low: number, high: number): Point[] => [
        [foot, under + low],
        [mid, ridge + low],
        [mid, ridge + high],
        [foot, under + high],
      ];
    prism(s, slope(0, 0.08), [x0, x1], M.SHINGLE);
    for (const x of [x0 - 0.05, x1]) {
      prism(s, slope(-0.14, 0.1), [x, x + 0.05], M.TRIM);
    }
    if (side > 0) {
      box(s, [x0, x1], [under - 0.13, under + 0.02], [foot - 0.04, foot + 0.02], M.TRIM);
      for (let x = x0 + 0.25; x < x1; x += 0.6) {
        prism(
          s,
          [
            [face, under + pitch * wide - 0.13],
            [face, under + pitch * wide],
            [foot - 0.05, under],
            [foot - 0.05, under - 0.1],
          ],
          [x - 0.03, x + 0.03],
          M.TRIM,
        );
      }
    }
  }
  s.pipe(
    [
      [x0, ridge + 0.08, mid],
      [x1, ridge + 0.08, mid],
    ],
    0.05,
    M.TRIM,
    6,
  );
  // Struts carry it, from the wall out to its edge.
  for (const x of [left + 0.1, 44.05, 47.25, right - 0.1]) {
    s.swept(
      [
        [x, 1.75, face + 0.02],
        [x, 2.05, face + 0.12],
        [x, 2.72, face + 1.0],
      ],
      oblong(-0.05, 0.05, -0.05, 0.05),
      M.TRIM,
    );
    box(s, [x - 0.05, x + 0.05], [2.68, 2.78], [face, face + 1.15], M.TRIM);
  }
  // The agent's bay looks up and down the line; a door, windows, the wide door for freight with its braces.
  const bay = [44.55, 46.75] as const,
    out = face + 0.62;
  s.within({ at: [0, 0, 0], x: [1, 0, 0], y: [0, 0, -1] }, () =>
    s.plate(
      [
        [bay[0], -face],
        [bay[0] + 0.45, -out],
        [bay[1] - 0.45, -out],
        [bay[1], -face],
      ],
      floor,
      under + 0.1,
      M.SIDING,
    ),
  );
  box(s, [bay[0] + 0.42, bay[1] - 0.42], [1.2, 1.28], [out - 0.05, out + 0.05], M.TRIM);
  opening(s, 45.65, out, [1.34, 2.5], 1.12);
  opening(s, 42.55, face, [1.34, 2.5], 0.8);
  opening(s, 43.65, face, [floor, 2.5], 0.85, true);
  box(s, [47.75, 49.75], [floor, 2.55], [face, face + 0.05], M.TIMBER, 0);
  box(s, [47.4, 50.1], [2.55, 2.66], [face, face + 0.1], M.IRON);
  for (const [a, b] of [
    [47.75, 48.75],
    [49.75, 48.75],
  ]) {
    s.swept(
      [
        [a, floor + 0.1, face + 0.07],
        [b, 2.45, face + 0.07],
      ],
      oblong(-0.06, 0.06, -0.03, 0.03),
      M.TRIM,
    );
  }
  for (const x of [47.75, 48.7, 49.65]) {
    box(s, [x, x + 0.1], [floor, 2.55], [face + 0.05, face + 0.09], M.TRIM);
  }
  for (const y of [floor, 1.4, 2.45]) {
    box(s, [47.75, 49.75], [y, y + 0.1], [face + 0.05, face + 0.09], M.TRIM);
  }
  // The stove's chimney, a bench, milk cans, and a cart for what comes by train.
  box(s, [48.4, 48.85], [ridge - 0.5, ridge + 0.5], [mid - 0.6, mid - 0.15], M.STONE);
  for (const [y, z] of [
    [0.8, face + 0.45],
    [0.8, face + 0.3],
    [1.05, face + 0.12],
  ]) {
    box(s, [41.8, 43.1], [y, y + 0.05], [z, z + 0.12], M.TIMBER);
  }
  for (const x of [41.9, 42.93]) {
    box(s, [x, x + 0.07], [floor, 0.8], [face + 0.3, face + 0.57], M.TIMBER);
    box(s, [x, x + 0.07], [floor, 1.1], [face + 0.07, face + 0.13], M.TIMBER);
  }
  for (const [x, z] of [
    [50.0, face + 0.5],
    [50.42, face + 0.62],
    [50.2, face + 0.95],
  ]) {
    s.within({ at: [x, floor, z], ...upright }, () =>
      s.turned(
        [
          [0, 0],
          [0.62, 0],
          [0.62, 0.1],
          [0.55, 0.11],
          [0.5, 0.09],
          [0.4, 0.16],
          [0, 0.17],
        ],
        M.IRON,
        {
          steps: 14,
        },
      ),
    );
  }
  lamp(s, 51.6, -3.3, floor);
}

/** A tank for water: staves in iron hoops on six legs, a shingled roof, and its spout, raised clear of the train. */
function tank(s: Solids, x: number, z: number, ground: number) {
  const [low, high, r] = [4.35, 7.1, 1.7],
    legs = round(0, 0, 1.3, 6, Math.PI / 6, 2 * Math.PI + Math.PI / 6);
  for (const [a, b] of legs) {
    box(s, [x + a - 0.13, x + a + 0.13], [ground, low - 0.4], [z + b - 0.13, z + b + 0.13], M.TIMBER, 0.02);
    box(s, [x + a - 0.3, x + a + 0.3], [ground, ground + 0.25], [z + b - 0.3, z + b + 0.3], M.STONE, 0.03);
  }
  legs.forEach(([a, b], k) => {
    const [c, d] = legs[(k + 1) % legs.length];
    for (const [y0, y1] of [
      [0.3, 3.7],
      [3.7, 0.3],
    ]) {
      s.pipe(
        [
          [x + a, y0, z + b],
          [x + c, y1, z + d],
        ],
        0.022,
        M.IRON,
        5,
      );
    }
    s.swept(
      [
        [x + a, 1.95, z + b],
        [x + c, 1.95, z + d],
      ],
      oblong(-0.08, 0.08, -0.08, 0.08),
      M.TIMBER,
    );
  });
  for (const at of [-1.05, 0, 1.05]) {
    box(s, [x + at - 0.13, x + at + 0.13], [low - 0.4, low - 0.12], [z - 1.65, z + 1.65], M.TIMBER, 0.02);
  }
  box(s, [x - 1.75, x + 1.75], [low - 0.12, low], [z - 1.7, z + 1.7], M.TIMBER, 0.02);
  const staves = 36;
  for (let k = 0; k < staves; k++) {
    const [a, b] = [k, k + 1].map((n) => (n / staves) * 2 * Math.PI);
    s.within({ at: [x, low, z], x: [0, 1, 0], y: [1, 0, 0] }, () =>
      s.turned(
        [
          [0, r - 0.12],
          [high - low, r - 0.16],
          [high - low, r - 0.04],
          [0, r],
        ],
        M.TIMBER,
        {
          from: a + 0.006,
          to: b - 0.006,
          steps: 1,
        },
      ),
    );
  }
  for (const y of [0.12, 0.36, 0.64, 0.96, 1.34, 1.78, 2.3]) {
    s.within({ at: [x, low + y, z], ...upright }, () =>
      s.turned(
        [
          [-0.03, r - 0.05],
          [0.03, r - 0.05],
          [0.03, r + 0.02],
          [-0.03, r + 0.02],
        ],
        M.IRON,
        { steps: 30 },
      ),
    );
  }
  s.within({ at: [x, high, z], ...upright }, () => {
    s.turned(
      [
        [-0.04, 0],
        [0.86, 0],
        [0.86, 0.04],
        [0.02, r + 0.2],
        [-0.04, r + 0.2],
      ],
      M.SHINGLE,
      { steps: 24 },
    );
    s.turned(
      [
        [0.8, 0],
        [1.05, 0],
        [0.98, 0.09],
        [0.8, 0.1],
      ],
      M.TRIM,
      { steps: 8 },
    );
  });
  // The spout hangs from its ropes, turned up against the tank, with weights that hold it there.
  const front = z + r;
  s.pipe(
    [
      [x, low + 0.05, front - 0.3],
      [x, low + 0.05, front + 0.22],
      [x, low + 0.22, front + 0.32],
    ],
    0.13,
    M.IRON,
    12,
  );
  s.pipe(
    [
      [x, low + 0.2, front + 0.31],
      [x, low + 1.2, front + 0.42],
      [x, low + 2.15, front + 0.52],
    ],
    0.115,
    M.IRON,
    12,
  );
  box(s, [x - 0.55, x + 0.55], [high - 0.02, high + 0.1], [front + 0.05, front + 0.3], M.TIMBER);
  for (const side of [-1, 1]) {
    s.pipe(
      [
        [x + 0.1 * side, low + 2.1, front + 0.5],
        [x + 0.42 * side, high, front + 0.24],
      ],
      0.012,
      M.IRON,
      5,
    );
    s.pipe(
      [
        [x + 0.46 * side, high, front + 0.24],
        [x + 0.46 * side, low + 0.95, front + 0.24],
      ],
      0.012,
      M.IRON,
      5,
    );
    post(s, x + 0.46 * side, front + 0.24, [low + 0.55, low + 0.95], 0.075, M.IRON);
  }
  // A ladder up its side, and the gauge's board without figures.
  for (const at of [-1.2, -0.86]) {
    s.pipe(
      [
        [x + at, ground, front - 0.08],
        [x + at, high + 0.1, front - 0.08],
      ],
      0.025,
      M.TIMBER,
      5,
    );
  }
  for (let y = 0; y < high; y += 0.33) {
    s.pipe(
      [
        [x - 1.2, y, front - 0.08],
        [x - 0.86, y, front - 0.08],
      ],
      0.016,
      M.TIMBER,
      5,
    );
  }
}

/** A platform as high as a wagon's floor, a ramp up to it, and what waits there: crates, barrels, sacks. */
function freight(s: Solids, [left, right]: Point, ground: number) {
  const top = 1.05,
    { random } = s;
  deck(s, [left, right], [-6.4, -2.7], top, ground);
  s.plate(
    [
      [right, ground],
      [right + 3.4, ground],
      [right, top],
    ],
    -5.6,
    -3.6,
    M.TIMBER,
  );
  const crate = (x: number, y: number, z: number, long: number, high: number) => {
    const deep = 0.62;
    box(s, [x, x + long], [y, y + high], [z - deep, z], M.TIMBER, 0);
    for (const at of [x - 0.01, x + long / 2 - 0.04, x + long - 0.07]) {
      box(s, [at, at + 0.08], [y, y + high + 0.01], [z - deep, z + 0.025], M.TIMBER, 0);
    }
    for (const at of [y + 0.01, y + high - 0.09]) {
      box(s, [x, x + long], [at, at + 0.08], [z, z + 0.022], M.TIMBER, 0);
    }
  };
  crate(left + 0.5, top, -4.6, 1.15, 0.8);
  crate(left + 1.9, top, -4.75, 0.9, 0.66);
  crate(left + 0.75, top + 0.81, -4.7, 0.8, 0.5);
  crate(left + 2.05, top, -3.7, 0.75, 0.45);
  for (const [x, z] of [
    [4.0, -4.7],
    [4.66, -4.85],
    [4.3, -4.12],
    [5.3, -4.6],
  ]) {
    s.within({ at: [left + x, top, z], ...upright }, () => {
      s.turned(
        [
          [0, 0],
          [0.84, 0],
          [0.86, 0.24],
          [0.6, 0.3],
          [0.43, 0.31],
          [0.26, 0.3],
          [0, 0.24],
        ],
        M.TIMBER,
        {
          steps: 12,
        },
      );
      for (const y of [0.05, 0.27, 0.59, 0.8]) {
        const r = 0.312 - 0.32 * (y - 0.43) ** 2;
        s.turned(
          [
            [y - 0.025, r - 0.03],
            [y + 0.025, r - 0.03],
            [y + 0.025, r],
            [y - 0.025, r],
          ],
          M.IRON,
          { steps: 12 },
        );
      }
    });
  }
  for (let k = 0; k < 7; k++) {
    s.lump(
      [
        left + 6 + 0.22 * (k % 3) + 0.1 * random(),
        top + 0.13 + 0.2 * Math.floor(k / 3),
        -4.7 + 0.3 * (k % 2),
      ],
      0.24,
      M.SACK,
      {
        round: 1,
        fine: 1,
      },
    );
  }
}

/** A lamp under a shade of sheet iron, on an arm that its post holds out. */
function lamp(s: Solids, x: number, z: number, floor: number) {
  post(s, x, z, [floor, 3.7], 0.07, M.TIMBER, 0.055);
  s.pipe(
    [
      [x, 3.45, z],
      [x - 0.3, 3.72, z],
      [x - 0.6, 3.66, z],
      [x - 0.68, 3.5, z],
    ],
    0.018,
    M.IRON,
    6,
  );
  s.within({ at: [x - 0.68, 3.2, z], ...upright }, () => {
    s.turned(
      [
        [0.02, 0],
        [0.12, 0],
        [0.12, 0.05],
        [0.06, 0.075],
        [0.02, 0.05],
      ],
      M.LAMP,
      { steps: 10 },
    );
    s.turned(
      [
        [0.1, 0.05],
        [0.12, 0.25],
        [0.14, 0.25],
        [0.26, 0.06],
        [0.34, 0.05],
        [0.34, 0],
      ],
      M.IRON,
      { steps: 16 },
    );
  });
}

// ---- The rock of the cutting: one rugged face. Its beds dip along the line and are cracked aslant into pieces of all
// sizes; ledges break off; rubble lies at its foot.
const chance = (i: number, j: number) => {
    const x = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return x - Math.floor(x);
  },
  /** Smooth chance, 0 to 1. */
  soft = (x: number, y: number) => {
    const [i, j] = [Math.floor(x), Math.floor(y)],
      [u, v] = [x - i, y - j].map((f) => f * f * (3 - 2 * f));
    return (
      (chance(i, j) * (1 - u) + chance(i + 1, j) * u) * (1 - v) +
      (chance(i, j + 1) * (1 - u) + chance(i + 1, j + 1) * u) * v
    );
  };
/** Pieces of uneven length along a line: each one's number, how far into it, its length. */
function pieces(from: number, to: number, length: (k: number) => number) {
  const ends = [from];
  while (ends[ends.length - 1] < to) {
    ends.push(ends[ends.length - 1] + length(ends.length));
  }
  return (at: number) => {
    let low = 0,
      high = ends.length - 2;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      [low, high] = ends[mid] <= at ? [mid, high] : [low, mid - 1];
    }
    return { k: low, into: at - ends[low], long: ends[low + 1] - ends[low] };
  };
}
/** The beds dip this much along the line. As `bed_of` in fields/loco-land.wgsl. */
const dipped = (x: number, y: number) =>
  y + 0.24 * x + 0.35 * Math.sin(x / 3.1) + 0.2 * Math.sin(x / 1.27 + 1);

function rockFace() {
  const [from, to] = locoSpans.cutting,
    beds = pieces(60, 110, (k) => 0.14 + 1.05 * chance(k, 1) ** 2),
    joints = new Map<number, ReturnType<typeof pieces>>(),
    fissures = pieces(from - 8, to + 8, (k) => 1.5 + 6 * chance(k, 2)),
    height = (x: number) =>
      Math.max(0, Math.min(1, (x - from) / 14, (to - x) / 14)) *
      (4.9 + 0.55 * Math.sin(x / 4.3) + 0.3 * Math.sin(x / 1.7) + 0.5 * (soft(x / 0.9, 7) - 0.5));
  /** z of the face at a metre and a height. */
  const faceAt = (x: number, y: number) => {
    const bed = beds(dipped(x, y));
    let cracks = joints.get(bed.k);
    if (!cracks) {
      joints.set(
        bed.k,
        (cracks = pieces(from - 12, to + 12, (k) => (0.2 + 2.6 * chance(bed.k, k) ** 2) * (0.4 + bed.long))),
      );
    }
    // Aslant, each bed's own way.
    const slant = x + (0.25 + 0.6 * chance(bed.k, 3)) * y + 0.25 * (soft(x * 1.3, y * 1.3) - 0.5),
      block = cracks(slant),
      own = (n: number) => chance(bed.k * 57 + block.k, n) - 0.5,
      edge = (into: number, long: number, wide: number) =>
        Math.max(0, 1 - Math.min(into, long - into) / wide),
      // A hard bed stands out as a ledge, broken off here and there.
      ledge = chance(bed.k, 4) > 0.62 ? 0.42 * Math.min(1, Math.max(0, 3 * soft(x / 1.6, bed.k) - 0.9)) : 0,
      fissure = fissures(x - (chance(fissures(x).k, 5) - 0.45) * 1.3 * y + 0.3 * (soft(x, y * 2) - 0.5)),
      z =
        -3.95 -
        0.09 * (y + 1) +
        0.55 * (soft(x / 2.9, y / 1.8) - 0.5) +
        0.42 * own(0) +
        0.3 * own(1) * (block.into / block.long - 0.5) +
        0.45 * own(2) * (bed.into / bed.long - 0.5) +
        ledge -
        0.13 * edge(block.into, block.long, 0.17) -
        0.11 * edge(bed.into, bed.long, 0.12) -
        0.4 * edge(fissure.into, fissure.long, 0.2) * Math.min(1, 2 * chance(fissure.k, 6)) +
        0.12 * (soft(x / 0.33 + 0.4 * y, y / 0.24) - 0.5) +
        0.028 * (soft(x / 0.11, y / 0.1) - 0.5);
    return Math.max(-5.2, Math.min(-3.05, z));
  };
  return { height, faceAt, beds };
}
/** How long a piece of the cutting is that is drawn or left out as a whole. */
const chunk = 10;
export const cuttingChunks = Array.from(
  { length: Math.ceil((locoSpans.cutting[1] - locoSpans.cutting[0]) / chunk) },
  (_, k): readonly [number, number] => {
    const at = locoSpans.cutting[0] + k * chunk;
    return [at, Math.min(at + chunk, locoSpans.cutting[1])];
  },
);

function cutting(
  s: Solids,
  [start, end]: readonly [number, number],
  { height, faceAt }: ReturnType<typeof rockFace>,
) {
  const { random } = s,
    columns = Math.ceil((end - start) / 0.085),
    rows = 62,
    foot = -1.3,
    columnsAt = Array.from({ length: columns + 1 }, (_, k) => start + ((end - start) * k) / columns);
  const face = Array.from({ length: rows + 1 }, (_, j) =>
    columnsAt.map((x): Place => {
      const high = height(x),
        y = foot + (high * j) / rows,
        // The upper edge is weathered back.
        worn = 0.7 * Math.max(0, 1 - (high * (rows - j)) / rows / 0.6) ** 2;
      return [x, y, faceAt(x, y) - worn];
    }),
  );
  s.sheet(face, M.ROCK);
  s.sheet([face[rows], face[rows].map(([x, y]): Place => [x, y - 0.35, -6.4])], M.EARTH);
  // Rubble, heaped against the face.
  for (let x = start; x < end; x += 0.022) {
    const high = Math.max(0, soft(x / 1.9, 11) * 3.2 - 1.3) * Math.min(1, height(x) / 2);
    if (high === 0) {
      continue;
    }
    const up = random() ** 1.4,
      y = -0.75 + up * high,
      size = 0.05 + 0.17 * random() ** 3 * (1.2 - up);
    // A heap is wider at its foot.
    s.lump([x, y, Math.max(faceAt(x, y) + 0.03, -3 - 0.9 * up - 0.25 * random())], size, M.ROCK, {
      round: 0.3,
      fine: size > 0.11 ? 1 : 0,
    });
  }
}

/** Where ferns have taken root, on the ledges of the face, and grass over its upper edge (a size below 0). */
function ferns({ height, faceAt, beds }: ReturnType<typeof rockFace>) {
  const [from, to] = locoSpans.cutting,
    found: (readonly [number, number, number, number])[] = [];
  for (let k = 0; k < 2600 && found.length < 110; k++) {
    const x = from + 6 + (to - from - 12) * chance(k, 8),
      high = height(x) - 1.3,
      y = -0.6 + (high + 0.2) * chance(k, 9) ** 1.3,
      below = faceAt(x, y - 0.08);
    if (y < high - 0.3 && beds(dipped(x, y)).into < 0.1 && below - faceAt(x, y + 0.14) > 0.1) {
      found.push([x, y - 0.06, below + 0.03, 0.35 + 0.75 * chance(k, 10) ** 2]);
    }
  }
  for (let x = from + 6; x < to - 6; x += 0.55) {
    const k = Math.round(10 * x),
      top = height(x) - 1.3;
    found.push([
      x + 0.3 * chance(k, 11),
      top - 0.2,
      faceAt(x, top) - 0.4 * chance(k, 12),
      -(0.55 + 0.8 * chance(k, 13)),
    ]);
  }
  return found;
}

/** Two lattice girders on stone piers carry the rails over the valley, with a walk and its rail on the far side. */
function bridge(s: Solids) {
  const [from, to] = locoSpans.bridge,
    top = -0.34,
    foot = -1.72,
    bay = apart / 7;
  for (const z of [-1.12, 1.12]) {
    for (const [y0, y1] of [
      [top - 0.17, top],
      [foot, foot + 0.17],
    ]) {
      box(s, [from, to], [y0, y1], [z - 0.11, z + 0.11], M.IRON);
    }
    for (let k = 0; k < 28; k++) {
      const x = from + k * bay;
      box(s, [x - 0.055, x + 0.055], [foot, top], [z - 0.07, z + 0.07], M.IRON);
      for (const [a, b, out] of [
        [foot + 0.1, top - 0.1, 0.035],
        [top - 0.1, foot + 0.1, -0.035],
      ]) {
        s.plate(
          [
            [x, a - 0.05],
            [x + bay, b - 0.05],
            [x + bay, b + 0.05],
            [x, a + 0.05],
          ],
          z + out - 0.012,
          z + out + 0.012,
          M.IRON,
        );
      }
      for (const y of [top - 0.2, foot + 0.2]) {
        s.plate(round(x, y, 0.19, 8), z + 0.075, z + 0.095, M.IRON, { back: false });
        for (const [dx, dy] of round(0, 0, 0.11, 6)) {
          s.rivet([x + dx, y + dy, z + 0.095], [0, 0, 1], 0.022, M.IRON, 6);
        }
      }
    }
    for (let x = from + 0.2; x < to; x += 0.3) {
      s.rivet([x, top - 0.08, z + 0.11], [0, 0, 1], 0.022, M.IRON, 6);
      s.rivet([x, foot + 0.08, z + 0.11], [0, 0, 1], 0.022, M.IRON, 6);
    }
  }
  for (let x = from; x <= to; x += bay) {
    box(s, [x - 0.06, x + 0.06], [top - 0.05, -0.315], [-1.85, 1.3], M.IRON);
  }
  // The walk and its rail beyond the train.
  box(s, [from, to], [-0.315, -0.26], [-1.95, -1.35], M.TIMBER);
  for (let x = from; x <= to; x += bay / 1.5) {
    post(s, x, -1.88, [-0.3, 1.02], 0.032, M.IRON);
  }
  for (const y of [0.45, 1.02]) {
    s.pipe(
      [
        [from, y, -1.88],
        [to, y, -1.88],
      ],
      0.028,
      M.IRON,
      8,
    );
  }
  for (let k = 0; k <= 4; k++) {
    pier(s, from + k * apart);
  }
}

/** A pier of dressed stone, course on course, wider toward its foot. */
function pier(s: Solids, x: number) {
  const top = -1.72,
    course = 0.55;
  box(s, [x - 1.15, x + 1.15], [top - 0.34, top], [-1.75, 1.65], M.STONE, 0.04);
  for (let k = 0; k < 44; k++) {
    const y1 = top - 0.34 - k * course,
      half = 0.9 + 0.022 * k,
      deep = 1.45 + 0.015 * k,
      // Every other course breaks its joints elsewhere.
      joints = k % 2 ? [-half, -half / 3, half / 2, half] : [-half, -half / 2, half / 3, half];
    box(s, [x - half + 0.05, x + half - 0.05], [y1 - course, y1], [-deep + 0.05, deep - 0.05], M.STONE, 0);
    for (let n = 0; n < 3; n++) {
      box(
        s,
        [x + joints[n] + 0.008, x + joints[n + 1] - 0.008],
        [y1 - course + 0.012, y1],
        [-deep, deep],
        M.STONE,
        0.03,
      );
    }
  }
}

/** A stretch of fence along the open line: posts and two rails, weathered. */
function fence(s: Solids) {
  const z = -2.75;
  for (let k = 0; k < 4; k++) {
    const x = (fenceLong / 4) * k,
      high = (k ? 0.68 : 1.12) + 0.08 * s.random();
    box(s, [x - 0.07, x + 0.07], [-1.1, high], [z - 0.07, z + 0.07], M.TIMBER, 0.022);
    for (const y of [0.52, 0.08, -0.36]) {
      const sag = 0.05 * (s.random() - 0.5);
      s.pipe(
        [
          [x, y + sag, z + 0.08],
          [x + fenceLong / 4, y - sag, z + 0.08],
        ],
        0.035,
        M.TIMBER,
        6,
      );
    }
  }
}

export function layPlaces() {
  const make = (part: (s: Solids) => void, group: number = groups.built) => {
      const solids = createSolids({});
      solids.within({ group }, () => part(solids));
      return solids.done();
    },
    face = rockFace();
  return {
    station: make(station),
    cutting: cuttingChunks.map((span) => make((s) => cutting(s, span, face))),
    bridge: make(bridge),
    fence: make(fence, groups.fence),
    /** For the shader: where ferns and grass grow on the rock. */
    ferns: ferns(face),
  };
}

/** The shader's numbers of the places, with where ferns (a size above 0) and grass (below) grow on the rock. */
export const placesShader = ({ ferns: grown }: ReturnType<typeof layPlaces>) =>
  `${placesWgsl}const FERN_AT = array<vec4f, ${grown.length}>(${grown
    .map((one) => `vec4f(${one.map((v) => v.toFixed(3)).join(', ')})`)
    .join(', ')});
`;
