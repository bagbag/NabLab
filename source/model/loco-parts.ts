import { locomotive } from './locomotive';
import { band, createSolids, oblong, round, type Place, type Point, type Solids } from './solid-shapes';

/**
 * The locomotive as solid parts, in metres: x from the rear buffers forward, y up from the rail, z toward the eye, 0 in the
 * middle between the rails. Its near half is taken away over the frame: boiler, firebox, smokebox, cab and bunker are sawn
 * through at z = 0, the near cylinder at its own middle, `cylinderAt`. Wheels, rods and frame are whole.
 */
export const cylinderAt = 1.02;
/** What a part is made of: the shader has one look for each (fields/loco-look.wgsl). */
export const locoMaterials = [
  'PAINTED',
  'STEEL',
  'FORGED',
  'CAST',
  'COPPER',
  'BRASS',
  'SOOTY',
  'SCALED',
  'SAWN',
  'SAWN_COPPER',
  'SAWN_BRASS',
  'BRICK',
  'COAL',
  'EMBER',
  'RUSTY',
  'WOOD',
  'RED',
  'DIAL',
  'GLASS',
  'TREAD',
  'STONE',
  'BED',
  'SLEEPER',
  'RAIL',
  'SAND',
  'LAMP',
  'COACH',
  'PANE',
  'WIRE',
] as const;
const M = Object.fromEntries(locoMaterials.map((name, k) => [name, k])) as Record<
  (typeof locoMaterials)[number],
  number
>;
/** What moves a part: `placed` in fields/loco-place.wgsl. */
export const locoGroups = [
  'FIXED',
  'LEADS',
  'TRAILS',
  'DRIVES',
  'DRIVES_SECOND',
  'DRIVES_THIRD',
  'COUPLES',
  'PUSHES',
  'CROSSES',
  'THROWS',
  'LINKS',
  'SLIDES',
  'COMBINES',
  'JOINS',
  'VALVES',
  'LIFTS',
  'HANGS',
  'OPENS',
  'BRAKES',
  'POINTS',
  'CALLS',
  'ADMITS',
  'STEERS',
  'BLOCKS',
  'BURNS',
  'FAR_COUPLES',
  'FAR_PUSHES',
  'FAR_CROSSES',
  'COACHES',
  'TRACK',
  'POLES',
] as const;
const G = Object.fromEntries(locoGroups.map((name, k) => [name, k])) as Record<
  (typeof locoGroups)[number],
  number
>;
/** Metres after which the track repeats: 16 sleepers. */
export const trackLong = 16 * 0.62;
export const poleApart = 42;
export const locoWords = [
  ...locoMaterials.map((name, k) => `const OF_${name} = ${k}u;`),
  ...locoGroups.map((name, k) => `const BY_${name} = ${k}u;`),
  `const LEAN = ${locoGroups.length}u;`,
  `const CYLINDER_AT = ${cylinderAt};`,
  `const TRACK_LONG = ${trackLong};`,
  `const POLE_APART = ${poleApart}.0;`,
  '',
].join('\n');

const { PI } = Math,
  crank = locomotive.size.stroke / 2,
  axis = 0.59,
  axles = [3.7125, 5.125, 6.5375],
  [first, second, third] = axles,
  carrying = [1.64, 9.29],
  middle = 2.5, // of the boiler
  ceiling = 2.72,
  back = 2.62,
  throat = 4.72,
  tubesFrom = 4.62,
  tubesTo = 8.42,
  nose = 10.02,
  stack = 9.36,
  dome = 5.66,
  sander = 6.72,
  feeder = 7.8,
  near = 7.52,
  /** The half behind the saw, turned round a line along x and round an upright one. */
  far = { from: PI, to: 2 * PI },
  farUp = { from: 0, to: PI },
  upright = { x: [0, 1, 0] as Place, y: [1, 0, 0] as Place },
  /** For plates whose outline is (toward the eye, up): they stand across the engine. */
  across = { x: [0, 0, 1] as Place, y: [0, 1, 0] as Place };

function boiler(s: Solids) {
  const { plate, turned, pipe, halfPipe, rivet, nut, within } = s,
    drum = (a: number, b: number, inner: number, outer: number): Point[] => [
      [a, inner],
      [b, inner],
      [b, outer],
      [a, outer],
    ],
    /** The firebox's shell: straight sides under a round top, its far half. */
    hood = (r: number, foot: number): Point[] => [[-r, foot], ...round(0, middle, r, 20, PI, PI / 2)];
  within({ at: [0, middle, 0] }, () => {
    turned(drum(throat, tubesTo, 0.65, 0.672), M.SCALED, { ...far, steps: 48 });
    // Lagging of sheet over the barrel, its bands and what holds them.
    turned(drum(throat, tubesTo - 0.02, 0.7, 0.706), M.PAINTED, { ...far, steps: 48 });
    for (const x of [throat + 0.03, 5.22, 6.25, 7.28, tubesTo - 0.07]) {
      turned(drum(x - 0.022, x + 0.022, 0.704, 0.713), M.PAINTED, { ...far, steps: 48 });
    }
    turned(
      drum(tubesTo - 0.012, tubesTo + 0.014, 0, 0.7).map(([x, r]): Point => [x, r]),
      M.SCALED,
      {
        ...far,
        steps: 48,
      },
    );
    // Smokebox: thicker and plain, with rows of rivets, and its dished door.
    turned(drum(tubesTo, nose, 0.7, 0.73), M.SOOTY, { ...far, steps: 56 });
    turned(drum(nose - 0.03, nose + 0.012, 0.5, 0.735), M.SOOTY, { ...far, steps: 56 });
    const dish = (r: number, dx: number): Point[] =>
      Array.from({ length: 10 }, (_, k): Point => {
        const y = (0.585 * k) / 9;
        return [8.8 + dx + Math.sqrt(r * r - y * y), y];
      });
    turned([...dish(1.385, 0), ...dish(1.41, 0).toReversed()], M.SOOTY, { ...far, steps: 56 });
    turned(
      [
        [10.05, 0.56],
        [10.075, 0.56],
        [10.075, 0.605],
        [10.03, 0.605],
      ],
      M.STEEL,
      { ...far, steps: 56 },
    );
    for (let k = 0; k < 24; k++) {
      const a = PI + (PI * (k + 0.5)) / 24,
        out: Place = [0, Math.cos(a), Math.sin(a)];
      for (const x of [tubesTo + 0.05, tubesTo + 0.11, nose - 0.05]) {
        rivet([x, 0.73 * out[1], 0.73 * out[2]], out, 0.0125, M.SOOTY, 6);
      }
    }
    for (let k = 0; k < 7; k++) {
      const a = PI + (PI * (k + 0.5)) / 7;
      within(
        {
          at: [10.05, 0.62 * Math.cos(a), 0.62 * Math.sin(a)],
          x: [0, -Math.cos(a), -Math.sin(a)],
          y: [1, 0, 0],
        },
        () => plate(oblong(-0.045, 0.085, -0.01, 0.03, 0.008, 2), -0.02, 0.02, M.STEEL, { bevel: 0.004 }),
      );
    }
    // The door's two handles in its middle.
    pipe(
      [
        [10.18, 0, -0.012],
        [10.31, 0, -0.012],
      ],
      0.02,
      M.STEEL,
    );
    for (const [x, a] of [
      [10.24, 0.6],
      [10.29, 2.5],
    ] as const) {
      pipe(
        [
          [x, 0, -0.02],
          [x, 0.24 * Math.cos(a), -0.02 - 0.24 * Math.sin(a)],
        ],
        0.011,
        M.STEEL,
        8,
      );
    }
    // Stays from end to end in the steam.
    for (const [y, z] of [
      [0.4, -0.2],
      [0.4, -0.36],
      [0.52, -0.12],
      [0.52, -0.28],
    ] as const) {
      pipe(
        [
          [throat, y, z],
          [tubesTo, y, z],
        ],
        0.013,
        M.SCALED,
        8,
        false,
      );
    }
    // Handrail along the far side.
    pipe(
      [
        [3.3, 0.36, -0.79],
        [9.9, 0.36, -0.79],
      ],
      0.016,
      M.STEEL,
      10,
    );
  });
  // Firebox shell with its lagging, back head and throat.
  within({ at: [back, 0, 0], ...across }, () => {
    // Along the engine: this frame's z runs to the rear.
    const wall = (inner: number, outer: number, from: number, to: number, material: number) =>
      plate([...hood(inner, 1.27), ...hood(outer, 1.27).toReversed()], -to, -from, material);
    wall(0.652, 0.674, 0, throat - back, M.SCALED);
    wall(0.7, 0.706, 0.02, throat - back + 0.01, M.PAINTED);
    for (const x of [0.06, 0.72, 1.38, throat - back - 0.05]) {
      wall(0.704, 0.713, x - 0.022, x + 0.022, M.PAINTED);
    }
    const sheet = [...hood(0.652, 1.27), [0, 1.27] as Point];
    // Back head, in two pieces round the fire door at the saw.
    plate(
      [
        [-0.652, 1.27],
        ...hood(0.652, 1.27).slice(1),
        [0, 2.078],
        [-0.2, 2.078],
        [-0.2, 1.862],
        [0, 1.862],
        [0, 1.27],
      ],
      -0.022,
      0,
      M.SCALED,
    );
    plate(
      [...sheet.slice(0, -1).filter(([, y]) => y < 1.9), [-0.652, 1.9], [0, 1.9], [0, 1.27]],
      -(throat - back),
      -(throat - back) + 0.022,
      M.SCALED,
    );
  });
  // The inner firebox of copper: crown, back and tube plate, far side; the plates between the tubes are sawn one by one.
  const rows = Array.from({ length: 11 }, (_, k) => 1.96 + 0.067 * k);
  const crown: Point[] = [
    [2.75, 2.078],
    [2.75, 2.63],
    [2.757, 2.66],
    [2.78, 2.683],
    [2.81, 2.69],
    [4.53, 2.69],
    [4.56, 2.683],
    [4.583, 2.66],
    [4.59, 2.63],
  ];
  const wallUp = [
    ...crown,
    ...crown
      .map(([x, y]): Point => {
        const cx = Math.min(4.53, Math.max(2.81, x)),
          cy = Math.min(2.63, y);
        const dx = x - cx,
          dy = y - cy,
          long = Math.hypot(dx, dy);
        return long ? [cx + (dx * (long + 0.026)) / long, cy + (dy * (long + 0.026)) / long] : [x, y];
      })
      .toReversed(),
  ];
  plate(wallUp, -0.55, 0, M.COPPER);
  plate(oblong(2.724, 2.75, 1.28, 1.862), -0.55, 0, M.COPPER);
  plate(oblong(2.724, 2.75, 1.862, 2.078), -0.55, -0.2, M.COPPER);
  plate(oblong(4.59, 4.616, 1.28, 2.63), -0.55, -0.026, M.COPPER);
  plate(oblong(2.724, 4.616, 1.28, 2.716), -0.576, -0.55, M.COPPER);
  const gaps = [1.28, ...rows.flatMap((y) => [y - 0.0225, y + 0.0225]), 2.63];
  for (let k = 0; k < gaps.length; k += 2) {
    plate(oblong(4.59, 4.616, gaps[k], gaps[k + 1]), -0.026, 0, M.COPPER);
  }
  // Foundation ring between both boxes, fire door's ring, its rivets.
  plate(oblong(back - 0.0, 2.724, 1.27, 1.335), -0.65, 0, M.FORGED);
  plate(oblong(4.616, throat, 1.27, 1.335), -0.65, 0, M.FORGED);
  plate(oblong(back - 0.02, 2.76, 2.078, 2.112), -0.22, 0, M.FORGED);
  plate(oblong(back - 0.02, 2.76, 1.828, 1.862), -0.22, 0, M.FORGED);
  plate(oblong(back - 0.02, 2.76, 1.828, 2.112), -0.22, -0.2, M.FORGED);
  // Stays: from the crown up to the shell, from the back plate through the water.
  for (let i = 0; i < 10; i++) {
    for (const z of [-0.013, -0.14, -0.27, -0.4]) {
      const x = 2.9 + 0.175 * i,
        top = middle + Math.sqrt(0.652 ** 2 - z * z);
      pipe(
        [
          [x, 2.71, z],
          [x, top, z],
        ],
        0.0115,
        M.SCALED,
        7,
        false,
      );
      within({ at: [x, 2.716, z], ...upright }, () =>
        turned(
          [
            [0, 0],
            [0.022, 0],
            [0.022, 0.02],
            [0, 0.022],
          ],
          M.COPPER,
          { steps: 6 },
        ),
      );
      nut([x, 2.69, z], [0, -1, 0], 0.017, M.COPPER);
    }
  }
  for (let j = 0; j < 7; j++) {
    for (const z of [-0.013, -0.14, -0.27, -0.4, -0.52]) {
      const y = 1.42 + 0.19 * j;
      if (z < -0.21 || y < 1.8 || y > 2.14) {
        pipe(
          [
            [back, y, z],
            [2.74, y, z],
          ],
          0.0105,
          M.SCALED,
          7,
          false,
        );
        rivet([back, y, z], [-1, 0, 0], 0.018, M.SCALED, 7);
        rivet([2.75, y, z], [1, 0, 0], 0.016, M.COPPER, 7);
      }
      if (j < 2) {
        pipe(
          [
            [4.6, y, z],
            [throat - 0.01, y, z],
          ],
          0.0105,
          M.SCALED,
          7,
          false,
        );
        rivet([4.59, y, z], [-1, 0, 0], 0.016, M.COPPER, 7);
      }
    }
  }
  for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 7; j++) {
      rivet([2.85 + 0.18 * i, 1.4 + 0.18 * j, -0.55], [0, 0, 1], 0.015, M.COPPER, 6);
    }
  }
  // Brick arch, of single bricks along and across; bars of the grate; ash pan.
  for (let k = 0; k < 5; k++) {
    const t = k / 5,
      a: Point = [4.575 - 0.86 * t, 1.855 + 0.285 * t],
      b: Point = [4.575 - 0.86 * (t + 0.195), 1.855 + 0.285 * (t + 0.195)];
    for (let j = 0; j < 4; j++) {
      plate(band([a, b], 0.088), -0.137 * j - 0.134, -0.137 * j, M.BRICK, { bevel: j ? 0.004 : 0 });
    }
  }
  for (let k = 0; k < 11; k++) {
    // Bars run along the box; at the saw one is cut.
    const z = -0.02 - 0.052 * k;
    within({ at: [0, 0, z] }, () =>
      plate(
        [
          [2.755, 1.45],
          [4.585, 1.357],
          [4.585, 1.31],
          [3.7, 1.33],
          [2.755, 1.4],
        ],
        -0.018,
        0.02,
        M.CAST,
      ),
    );
  }
  plate(
    [
      [2.72, 0.9],
      [2.78, 0.86],
      [4.56, 0.86],
      [4.62, 0.9],
      [4.62, 1.27],
      [4.612, 1.27],
      [4.612, 0.905],
      [4.556, 0.868],
      [2.784, 0.868],
      [2.728, 0.905],
      [2.728, 1.27],
      [2.72, 1.27],
    ],
    -0.52,
    0,
    M.SOOTY,
  );
  plate(oblong(2.72, 4.62, 0.87, 1.27), -0.53, -0.52, M.SOOTY);
  // Tubes: the row at the saw is open, the others whole.
  const inBarrel = (y: number, z: number) => Math.hypot(y - middle, z) < 0.6 && z > -0.5;
  rows.forEach((y) => {
    halfPipe(
      [
        [tubesFrom - 0.045, y, 0],
        [tubesTo + 0.03, y, 0],
      ],
      0.0222,
      0.0262,
      M.SOOTY,
      8,
    );
    for (let n = 1; n < 8; n++) {
      const z = -0.071 * n;
      if (inBarrel(y, z)) {
        pipe(
          [
            [tubesFrom - 0.03, y, z],
            [tubesTo + 0.03, y, z],
          ],
          0.0255,
          M.SCALED,
          9,
          false,
        );
      }
    }
  });
  // Steam dome and feed dome with their sheet covers, the sand box.
  for (const [x, r, high] of [
    [dome, 0.31, 3.8],
    [feeder, 0.32, 3.8],
  ] as const) {
    within({ at: [x, 0, 0], ...upright }, () => {
      const wall = (rr: number, top: number): Point[] => [
          ...round(top - 0.1, rr - 0.1, 0.1, 6, PI / 2, 0).map((p): Point => p),
          [top, 0.03],
        ],
        cover: Point[] = [
          [3.12, r + 0.12],
          [3.17, r + 0.065],
          [3.24, r + 0.034],
          [3.3, r + 0.03],
          ...wall(r + 0.03, high + 0.03),
          [high + 0.025, 0.02],
          ...wall(r + 0.022, high + 0.022).toReversed(),
          [3.3, r + 0.022],
          [3.24, r + 0.026],
          [3.165, r + 0.058],
          [3.115, r + 0.11],
        ],
        body: Point[] = [
          [3.08, r],
          ...wall(r, high),
          [high, 0.0],
          [high - 0.026, 0.0],
          ...wall(r - 0.026, high - 0.026).toReversed(),
          [3.08, r - 0.026],
        ];
      turned(cover, x === dome ? M.BRASS : M.PAINTED, { ...farUp, steps: 32 });
      turned(body, M.SCALED, { ...farUp, steps: 32 });
      turned(
        [
          [3.42, r - 0.03],
          [3.46, r - 0.03],
          [3.46, r + 0.02],
          [3.42, r + 0.02],
        ],
        M.FORGED,
        { ...farUp, steps: 32 },
      );
    });
  }
  within({ at: [sander, 0, 0], ...upright }, () => {
    const shape = (r: number, foot: number, top: number): Point[] => [
      [foot, r],
      ...round(top - 0.1, r - 0.1, 0.1, 6, PI / 2, 0),
      [top, 0],
    ];
    turned([...shape(0.27, 3.2, 3.74), ...shape(0.256, 3.215, 3.726).toReversed()], M.PAINTED, {
      ...farUp,
      steps: 32,
    });
    turned(
      [
        [3.74, 0],
        [3.765, 0],
        [3.765, 0.1],
        [3.74, 0.12],
      ],
      M.STEEL,
      { ...farUp, steps: 20 },
    );
    turned(
      [
        [3.2, 0],
        [3.215, 0],
        [3.215, 0.26],
        [3.2, 0.26],
      ],
      M.PAINTED,
      { ...farUp, steps: 32 },
    );
    turned(
      [
        [3.215, 0],
        [3.52, 0],
        [3.5, 0.1],
        [3.42, 0.255],
        [3.215, 0.255],
      ],
      M.SAND,
      { ...farUp, steps: 24 },
    );
  });
  // Chimney: rim, bore that widens, skirt on the smokebox, bell under it.
  within({ at: [stack, 0, 0], ...upright }, () => {
    turned(
      [
        [2.86, 0.262],
        [2.92, 0.23],
        [3.0, 0.203],
        [3.15, 0.2],
        [4, 0.255],
        [4, 0.3],
        [3.985, 0.315],
        [3.945, 0.315],
        [3.92, 0.292],
        [3.86, 0.281],
        [3.3, 0.236],
        [3.25, 0.26],
        [3.21, 0.33],
        [3.17, 0.43],
        [3.15, 0.43],
        [3.18, 0.33],
        [3.21, 0.234],
        [3.0, 0.233],
        [2.93, 0.25],
        [2.87, 0.282],
      ],
      M.SOOTY,
      { ...farUp, steps: 40 },
    );
    for (let k = 0; k < 9; k++) {
      const a = (PI * (k + 0.5)) / 9;
      rivet(
        [3.178, 0.39 * Math.cos(a), 0.39 * Math.sin(a)],
        [1, 0.3 * Math.cos(a), 0.3 * Math.sin(a)],
        0.013,
        M.SOOTY,
        6,
      );
    }
  });
  // Live steam from the dome's mouth to the chest, spent steam from the chest to the nozzle under the chimney.
  const bent = (points: readonly Point[], r: number): Place[] =>
    points.flatMap((p, k): Place[] => {
      const a = points[k - 1],
        b = points[k + 1];
      if (!a || !b) {
        return [[...p, 0]];
      }
      const u = Math.hypot(a[0] - p[0], a[1] - p[1]),
        v = Math.hypot(b[0] - p[0], b[1] - p[1]),
        from: Point = [p[0] + ((a[0] - p[0]) * r) / u, p[1] + ((a[1] - p[1]) * r) / u],
        to: Point = [p[0] + ((b[0] - p[0]) * r) / v, p[1] + ((b[1] - p[1]) * r) / v];
      return Array.from({ length: 6 }, (_, n): Place => {
        const t = n / 5;
        return [
          (1 - t) ** 2 * from[0] + 2 * t * (1 - t) * p[0] + t * t * to[0],
          (1 - t) ** 2 * from[1] + 2 * t * (1 - t) * p[1] + t * t * to[1],
          0,
        ];
      });
    });
  halfPipe(
    bent(
      [
        [dome, 3.5],
        [dome, 3.06],
        [8.52, 3.02],
        [8.7, 2.86],
        [8.7, 1.76],
        [8.36, 1.46],
        [7.86, 1.42],
        [7.86, 1.2],
      ],
      0.09,
    ),
    0.046,
    0.06,
    M.STEEL,
    12,
  );
  halfPipe(
    bent(
      [
        [7.62, 1.1],
        [7.9, 1.03],
        [8.34, 1.06],
        [9.14, 1.46],
        [stack, 1.8],
        [stack, 2.06],
      ],
      0.12,
    ),
    0.07,
    0.086,
    M.CAST,
    14,
  );
  within({ at: [stack, 0, 0], ...upright }, () => {
    turned(
      [
        [2.03, 0.07],
        [2.09, 0.066],
        [2.18, 0.052],
        [2.18, 0.075],
        [2.1, 0.092],
        [2.1, 0.13],
        [2.06, 0.13],
        [2.03, 0.092],
      ],
      M.CAST,
      { ...farUp, steps: 24 },
    );
    turned(
      [
        [2.2, 0.075],
        [2.222, 0.075],
        [2.222, 0.105],
        [2.2, 0.105],
      ],
      M.BRASS,
      { ...farUp, steps: 24 },
    );
  });
  pipe(
    [
      [8.46, 2.9, -0.45],
      [9.1, 2.9, -0.45],
      [9.22, 2.5, -0.2],
      [stack - 0.06, 2.2, -0.09],
    ],
    0.014,
    M.COPPER,
    8,
  );
  // The regulator: head of brass over the pipe, its rod back to the cab.
  within({ at: [dome, 0, 0], ...upright }, () =>
    turned(
      [
        [3.44, 0.047],
        [3.6, 0.047],
        [3.6, 0.07],
        [3.615, 0.09],
        [3.615, 0.105],
        [3.47, 0.105],
        [3.44, 0.08],
      ],
      M.BRASS,
      { ...farUp, steps: 24 },
    ),
  );
  within({ group: G.ADMITS }, () => {
    plate(oblong(dome + 0.05, dome + 0.105, 3.5, 3.6, 0.008, 2), -0.05, 0.012, M.STEEL, { bevel: 0.004 });
    pipe(
      [
        [dome + 0.081, 2.99, -0.02],
        [dome + 0.081, 3.52, -0.02],
      ],
      0.008,
      M.STEEL,
      8,
    );
  });
  pipe(
    [
      [2.32, 2.975, -0.02],
      [dome + 0.1, 2.975, -0.02],
    ],
    0.0125,
    M.STEEL,
    10,
  );
  within({ at: [back - 0.03, 2.975, -0.02] }, () =>
    turned(
      [
        [-0.05, 0],
        [0.03, 0],
        [0.03, 0.05],
        [0, 0.05],
        [-0.01, 0.03],
        [-0.05, 0.026],
      ],
      M.BRASS,
      { steps: 18 },
    ),
  );
  // Trays of the feed dome, its clack valve and pipe.
  for (let k = 0; k < 3; k++) {
    const y = 3.52 - 0.13 * k,
      side = k % 2 ? -1 : 1;
    plate(
      band(
        [
          [feeder - 0.22 * side, y - 0.012],
          [feeder + 0.16 * side, y + 0.012],
        ],
        0.012,
      ),
      -0.2,
      0,
      M.SCALED,
    );
  }
  within({ at: [feeder + 0.27, 3.585, -0.02] }, () => {
    turned(
      [
        [0, 0],
        [0.23, 0],
        [0.23, 0.05],
        [0.2, 0.05],
        [0.2, 0.036],
        [0.08, 0.036],
        [0.08, 0.055],
        [0.03, 0.055],
        [0, 0.036],
      ],
      M.BRASS,
      { steps: 20 },
    );
    within({ at: [0.13, 0, 0], ...upright }, () =>
      turned(
        [
          [0, 0],
          [0.09, 0],
          [0.09, 0.026],
          [0.03, 0.03],
          [0, 0.03],
        ],
        M.BRASS,
        { steps: 6 },
      ),
    );
  });
  pipe(
    [
      [feeder + 0.46, 3.585, -0.02],
      [feeder + 0.53, 3.55, -0.1],
      [feeder + 0.53, 3.1, -0.5],
      [feeder + 0.5, 2.5, -0.77],
      [feeder + 0.5, 1.3, -0.77],
    ],
    0.02,
    M.COPPER,
    10,
  );
  // Safety valves on the dome, the whistle over the firebox.
  for (const side of [-0.12, 0.12]) {
    within({ at: [dome + side, 0, -0.04], ...upright }, () =>
      turned(
        [
          [3.81, 0],
          [3.955, 0],
          [3.955, 0.018],
          [3.93, 0.03],
          [3.88, 0.03],
          [3.87, 0.04],
          [3.85, 0.04],
          [3.84, 0.034],
          [3.81, 0.045],
        ],
        M.BRASS,
        { steps: 16 },
      ),
    );
  }
  within({ at: [3.4, 0, -0.05], ...upright }, () => {
    turned(
      [
        [3.18, 0],
        [3.4, 0],
        [3.4, 0.013],
        [3.24, 0.013],
        [3.2, 0.03],
        [3.18, 0.03],
      ],
      M.BRASS,
      { steps: 12 },
    );
    turned(
      [
        [3.4, 0.0],
        [3.43, 0.0],
        [3.43, 0.034],
        [3.405, 0.036],
        [3.4, 0.02],
      ],
      M.BRASS,
      { steps: 18 },
    );
    turned(
      [
        [3.45, 0.0],
        [3.6, 0.0],
        [3.6, 0.02],
        [3.59, 0.035],
        [3.45, 0.035],
      ],
      M.BRASS,
      { steps: 18 },
    );
    turned(
      [
        [3.6, 0],
        [3.625, 0],
        [3.625, 0.012],
        [3.6, 0.015],
      ],
      M.BRASS,
      { steps: 6 },
    );
  });
  pipe(
    [
      [3.4, 3.415, -0.05],
      [3.3, 3.42, -0.05],
    ],
    0.009,
    M.STEEL,
    8,
  );
}

function cab(s: Solids) {
  const { plate, turned, pipe, rivet, within, lump, random } = s,
    wide = 1.3,
    roof = (x: number) => 3.7 - 0.05 * (x - 2) ** 2,
    /** A wall across the engine, seen from its end: this frame's outline is (z, y). */
    wall = (
      x: number,
      outline: readonly Point[],
      thick: number,
      material: number,
      holes: readonly (readonly Point[])[] = [],
    ) =>
      within({ at: [x, 0, 0], ...across }, () => plate(outline, -thick / 2, thick / 2, material, { holes }));
  // Side sheet with its window and door, inside painted lighter by its rivets; beadings of brass.
  const side: Point[] = [
      [1.1, 1.25],
      [3.16, 1.25],
      [3.16, roof(3.16)],
      [2.6, roof(2.6)],
      [2, roof(2)],
      [1.5, roof(1.5)],
      [1.1, roof(1.1)],
    ],
    pane = oblong(1.42, 2.2, 2.55, 3.28, 0.1);
  plate(side, -wide - 0.012, -wide, M.PAINTED, { holes: [pane] });
  plate(oblong(1.395, 2.225, 2.525, 3.305, 0.12), -wide, -wide + 0.014, M.BRASS, {
    holes: [pane],
    bevel: 0.004,
  });
  for (const x of [1.3, 2.32]) {
    for (let y = 1.5; y < 3.5; y += 0.075) {
      rivet([x, y, -wide], [0, 0, 1], 0.0095, M.PAINTED, 6);
    }
  }
  for (const [x0, x1, y0, y1] of [
    [1.28, 1.32, 1.45, 3.6],
    [2.3, 2.34, 1.45, 3.65],
    [1.12, 3.14, 2.44, 2.48],
  ] as const) {
    plate(oblong(x0, x1, y0, y1), -wide, -wide + 0.006, M.PAINTED);
  }
  // Floor of boards on its plate, the plate under bunker and cab.
  plate(oblong(0.385, 3.18, 1.225, 1.25), -wide, 0, M.PAINTED);
  for (let k = 0; k < 9; k++) {
    plate(oblong(1.36, back - 0.03, 1.42, 1.452), -0.144 * k - 0.142, -0.144 * k, M.WOOD, {
      bevel: k ? 0.003 : 0,
    });
  }
  for (const x of [1.5, 2.0, 2.45]) {
    plate(oblong(x - 0.03, x + 0.03, 1.25, 1.42), -wide, 0, M.WOOD);
  }
  // The roof, bent, with its rib and a ventilator; walls before and behind with round windows.
  const line = Array.from({ length: 17 }, (_, k): Point => {
    const x = 0.94 + (2.4 * k) / 16;
    return [x, roof(x)];
  });
  plate(band(line, 0.014), -wide - 0.09, 0, M.PAINTED);
  plate(
    band(
      line.slice(1, 16).map(([x, y]): Point => [x, y - 0.028]),
      0.04,
    ),
    -wide,
    -wide + 0.03,
    M.PAINTED,
  );
  for (const x of [1.6, 2.5]) {
    plate(
      band(line.map(([, y], k): Point => [x + 0.02 * (k / 16 - 0.5), y - 0.02]).slice(0, 2), 0.02),
      -wide,
      0,
      M.PAINTED,
    );
  }
  plate(oblong(1.7, 2.3, roof(2) + 0.045, roof(2) + 0.06, 0.006, 2), -0.4, 0, M.PAINTED);
  for (const x of [1.74, 2.26]) {
    plate(oblong(x - 0.015, x + 0.015, roof(x), roof(2) + 0.05), -0.4, 0, M.PAINTED);
  }
  const over = (x: number, foot: number): Point[] => [
    [-wide, foot],
    [0, foot],
    [0, roof(x) - 0.01],
    [-wide, roof(x) - 0.01],
  ];
  wall(1.1, over(1.1, 2.62), 0.014, M.PAINTED, [round(-0.66, 3.12, 0.19, 28)]);
  wall(3.16, over(3.16, 3.2), 0.014, M.PAINTED, []);
  wall(
    3.16,
    [
      [-wide, 1.25],
      [-0.72, 1.25],
      [-0.72, 2.6],
      [-0.55, 3.05],
      [-0.3, 3.2],
      [-wide, 3.2],
    ],
    0.014,
    M.PAINTED,
    [round(-0.99, 2.82, 0.17, 28)],
  );
  within({ at: [3.14, 2.82, -0.99], y: [0, 1, 0], x: [-1, 0, 0] }, () =>
    turned(
      [
        [0, 0.17],
        [0.02, 0.17],
        [0.02, 0.2],
        [0, 0.2],
      ],
      M.BRASS,
      { steps: 28 },
    ),
  );
  within({ at: [1.115, 3.12, -0.66] }, () =>
    turned(
      [
        [0, 0.19],
        [0.02, 0.19],
        [0.02, 0.22],
        [0, 0.22],
      ],
      M.BRASS,
      { steps: 28 },
    ),
  );
  // Bunker: walls, sloping floor, coal; water under it.
  plate(oblong(0.392, 0.406, 1.24, 2.66), -wide, 0, M.PAINTED);
  plate(oblong(1.09, 1.104, 1.98, 2.62), -wide, 0, M.PAINTED);
  plate(oblong(0.4, 1.1, 1.24, 2.66), -wide - 0.012, -wide, M.PAINTED);
  plate(
    band(
      [
        [0.4, 1.96],
        [1.52, 1.378],
      ],
      0.016,
    ),
    -wide,
    0,
    M.PAINTED,
  );
  plate(oblong(1.29, 1.304, 1.25, 1.49), -wide, 0, M.PAINTED);
  within({ at: [0.4, 2.68, 0], x: [0, 0, -1] }, () =>
    turned(
      [
        [0, 0],
        [wide, 0],
        [wide, 0.022],
        [0, 0.022],
      ],
      M.PAINTED,
      { steps: 12 },
    ),
  );
  const heap = (x: number, z: number) => 2.76 - 0.55 * (x - 0.62) ** 2 - 0.25 * (z + 0.5) ** 2;
  for (let k = 0; k < 760; k++) {
    // Most at the saw, where one looks into the heap; behind it only its top.
    const atSaw = k < 460,
      x = 0.44 + (atSaw ? 1.1 : 0.62) * random(),
      floor = 1.97 - 0.52 * (x - 0.4),
      size = 0.03 + 0.04 * random() ** 2,
      z = atSaw ? -0.03 - 0.07 * random() : -0.08 - 1.15 * random(),
      top = x < 1.07 ? heap(x, z) : Math.min(1.93 - 1.05 * (x - 1.1), 1.97),
      y = atSaw ? floor + size + (top - floor - size) * random() : top - 0.05 * random();
    // Clear of the cab's rear wall, but for the opening at its foot.
    if (y > floor + 0.02 && (y < 1.88 || x < 1.05 - 1.3 * size)) {
      lump([x, y, z - size * 0.6], size * 1.15, M.COAL);
    }
  }
  plate(
    [
      [0.42, 1.98],
      [1.4, 1.47],
      [1.44, 1.5],
      [1.07, 1.93],
      [1.07, 2.5],
      [0.8, 2.66],
      [0.42, 2.66],
    ],
    -wide,
    -0.1,
    M.COAL,
  );

  // ---- What the crew uses, on the back head
  const { G: groups } = { G };
  within({ at: [2.44, 3.3, -0.12] }, () => {
    turned([[0, 0]], M.BRASS, { steps: 3 });
    within({ x: [0, 0, 1], y: [0, 1, 0] }, () => {
      turned(
        [
          [-0.05, 0],
          [0, 0],
          [0, 0.076],
          [0.012, 0.076],
          [0.014, 0.092],
          [0, 0.097],
          [-0.05, 0.09],
        ],
        M.BRASS,
        { steps: 36 },
      );
      turned(
        [
          [0, 0],
          [0.002, 0],
          [0.002, 0.077],
          [0, 0.077],
        ],
        M.DIAL,
        { steps: 36 },
      );
    });
  });
  within({ group: groups.POINTS, at: [0, 0, -0.112] }, () =>
    plate(
      [
        [-0.018, -0.005],
        [0.06, -0.0015],
        [0.06, 0.0015],
        [-0.018, 0.005],
      ],
      0,
      0.004,
      M.RUSTY,
    ),
  );
  pipe(
    [
      [2.44, 3.21, -0.14],
      [2.46, 3.14, -0.14],
      [2.55, 3.08, -0.14],
      [2.64, 3.05, -0.14],
    ],
    0.008,
    M.COPPER,
    8,
  );
  // A second, smaller gauge farther in, and the turret with its valves.
  within({ at: [2.5, 3.2, -0.42], x: [-0.75, 0, 0.66], y: [0, 1, 0] }, () => {
    turned(
      [
        [-0.04, 0],
        [0, 0],
        [0, 0.06],
        [0.012, 0.06],
        [0.012, 0.074],
        [-0.04, 0.072],
      ],
      M.BRASS,
      { steps: 28 },
    );
    turned(
      [
        [0, 0],
        [0.002, 0],
        [0.002, 0.061],
        [0, 0.061],
      ],
      M.DIAL,
      { steps: 28 },
    );
  });
  pipe(
    [
      [2.6, 3.06, -0.12],
      [2.6, 3.06, -0.5],
    ],
    0.026,
    M.BRASS,
    14,
  );
  for (const z of [-0.2, -0.3, -0.4]) {
    pipe(
      [
        [2.6, 3.06, z],
        [2.51, 3.06, z],
      ],
      0.011,
      M.BRASS,
      8,
    );
    within({ at: [2.5, 3.06, z] }, () =>
      turned(
        [
          [-0.012, 0.026],
          [0.006, 0.026],
          [0.006, 0.036],
          [-0.012, 0.036],
        ],
        M.RED,
        { steps: 16 },
      ),
    );
    pipe(
      [
        [2.6, 3.06, z],
        [2.6, 2.9, z],
        [2.585, 2.2, z - 0.1],
      ],
      0.008,
      M.COPPER,
      7,
    );
  }
  // Water glass between its cocks.
  for (const y of [ceiling - 0.025, ceiling + 0.275]) {
    within({ at: [2.5, y, -0.06] }, () =>
      turned(
        [
          [0, 0],
          [0.125, 0],
          [0.125, 0.032],
          [0.105, 0.032],
          [0.1, 0.014],
          [0.07, 0.014],
          [0.07, 0.026],
          [0.012, 0.026],
          [0, 0.016],
        ],
        M.BRASS,
        { steps: 14 },
      ),
    );
    pipe(
      [
        [2.54, y, -0.06],
        [2.54, y, 0.0],
      ],
      0.007,
      M.STEEL,
      8,
    );
  }
  within({ at: [2.54, 0, -0.06], ...upright }, () =>
    turned(
      [
        [ceiling - 0.01, 0.012],
        [ceiling + 0.26, 0.012],
        [ceiling + 0.26, 0.0135],
        [ceiling - 0.01, 0.0135],
      ],
      M.GLASS,
      { from: 0, to: PI, steps: 10 },
    ),
  );
  // Regulator's lever, brake valve, reverser on its stand, whistle's cord, door of the fire.
  within({ group: groups.OPENS, at: [0, 0, -0.03] }, () => {
    plate(
      [
        [-0.03, -0.012],
        [0.3, -0.009],
        [0.3, 0.009],
        [-0.03, 0.012],
      ],
      -0.008,
      0.008,
      M.STEEL,
      { bevel: 0.002 },
    );
    pipe(
      [
        [0.28, 0, 0],
        [0.42, 0, 0],
      ],
      0.0145,
      M.RED,
      10,
    );
  });
  pipe(
    [
      [2.2, 1.45, -0.3],
      [2.2, 2.42, -0.3],
    ],
    0.017,
    M.COPPER,
    10,
  );
  within({ at: [2.2, 2.44, -0.3], ...upright }, () =>
    turned(
      [
        [-0.05, 0],
        [0.05, 0],
        [0.05, 0.03],
        [0.03, 0.045],
        [-0.03, 0.05],
        [-0.05, 0.03],
      ],
      M.BRASS,
      { steps: 18 },
    ),
  );
  within({ group: groups.BRAKES, at: [0, 0, -0.27] }, () => {
    pipe(
      [
        [0, 0, 0],
        [0.12, 0, 0],
      ],
      0.009,
      M.STEEL,
      8,
    );
    pipe(
      [
        [0.1, 0, 0],
        [0.22, 0, 0],
      ],
      0.014,
      M.RED,
      10,
    );
  });
  plate(
    [
      [1.79, 1.45],
      [1.93, 1.45],
      [1.89, 2.0],
      [1.9, 2.1],
      [1.82, 2.1],
      [1.83, 2.0],
    ],
    -0.46,
    -0.4,
    M.CAST,
    { bevel: 0.01 },
  );
  pipe(
    [
      [1.7, 2.05, -0.43],
      [2.56, 2.05, -0.43],
    ],
    0.014,
    M.STEEL,
    10,
  );
  within({ group: groups.STEERS, at: [0, 0, -0.43] }, () => {
    turned(
      [
        [-0.012, 0.185],
        [0.0, 0.2],
        [-0.012, 0.215],
        [-0.024, 0.2],
      ].map(([a, r]): Point => [a, r]),
      M.STEEL,
      { steps: 40 },
    );
    turned(
      [
        [-0.035, 0],
        [0.02, 0],
        [0.02, 0.035],
        [-0.035, 0.03],
      ],
      M.STEEL,
      { steps: 16 },
    );
    for (let k = 0; k < 4; k++) {
      const a = (k * PI) / 2 + 0.4;
      pipe(
        [
          [-0.012, 0, 0],
          [-0.012, 0.195 * Math.cos(a), 0.195 * Math.sin(a)],
        ],
        0.009,
        M.STEEL,
        8,
      );
    }
    pipe(
      [
        [-0.012, 0.2, 0],
        [-0.1, 0.2, 0],
      ],
      0.013,
      M.WOOD,
      10,
    );
  });
  within({ group: groups.CALLS, at: [0, 0, -0.05] }, () => {
    pipe(
      [
        [0, 0, 0],
        [0, 0.24, 0],
      ],
      0.0035,
      M.WOOD,
      5,
    );
    pipe(
      [
        [-0.06, 0, 0],
        [0.06, 0, 0],
      ],
      0.0125,
      M.RED,
      10,
    );
  });
  pipe(
    [
      [2.02, 3.41, -0.05],
      [3.3, 3.42, -0.05],
    ],
    0.0035,
    M.WOOD,
    5,
  );
  // Fire door, open against the back head.
  within({ at: [back - 0.045, 1.97, -0.22], x: [-0.35, 0, -0.94], y: [0, 1, 0] }, () => {
    plate(oblong(0.02, 0.24, -0.13, 0.13, 0.03), -0.012, 0.012, M.CAST, { bevel: 0.004 });
    pipe(
      [
        [0.18, 0.02, 0.012],
        [0.18, 0.02, 0.05],
        [0.18, -0.08, 0.05],
      ],
      0.008,
      M.STEEL,
      8,
    );
  });
  // A shovel in the coal and an oil can on the shelf over the door.
  pipe(
    [
      [1.42, 1.62, -0.55],
      [1.9, 2.2, -0.62],
    ],
    0.017,
    M.WOOD,
    10,
  );
  within({ at: [1.36, 1.55, -0.54], x: [0.64, 0.76, -0.08], y: [-0.76, 0.64, 0] }, () =>
    plate(
      [
        [-0.24, -0.02],
        [0.08, -0.02],
        [0.08, 0],
        [-0.24, 0],
      ],
      -0.12,
      0.12,
      M.STEEL,
    ),
  );
  plate(oblong(back - 0.14, back, 2.42, 2.435), -0.5, -0.1, M.PAINTED);
  within({ at: [back - 0.07, 2.435, -0.2], ...upright }, () =>
    turned(
      [
        [0, 0],
        [0.12, 0],
        [0.12, 0.012],
        [0.09, 0.04],
        [0, 0.05],
      ],
      M.COPPER,
      { steps: 18 },
    ),
  );
}

function frames(s: Solids) {
  const { plate, turned, pipe, rivet, nut, within } = s,
    gap = (x: number, r: number): Point[] => round(x, 0.6, r, 10, PI, 0).filter(([, y]) => y >= 0.72),
    frame: Point[] = [
      [0.4, 0.8],
      [1.2, 0.74],
      ...gap(1.64, 0.27).map(([x, y]): Point => [x, y]),
      [2.0, 0.74],
      [3.3, 0.74],
      ...gap(first, 0.24),
      ...gap(second, 0.24),
      ...gap(third, 0.24),
      [8.85, 0.74],
      ...gap(9.29, 0.27),
      [9.75, 0.74],
      [10.42, 0.8],
      [10.42, 1.24],
      [0.4, 1.24],
    ],
    windows = [
      oblong(2.2, 2.62, 0.9, 1.12, 0.06),
      oblong(4.2, 4.62, 0.92, 1.12, 0.06),
      oblong(5.62, 6.04, 0.92, 1.12, 0.06),
      oblong(8.15, 8.7, 0.86, 1.1, 0.06),
    ];
  for (const side of [-1, 1]) {
    plate(frame, 0.6 * side - 0.014, 0.6 * side + 0.014, M.PAINTED, { holes: windows, bevel: 0.003 });
    for (let x = 0.55; x < 10.4; x += 0.11) {
      rivet([x, 1.205, 0.6 * side + 0.014], [0, 0, 1], 0.0105, M.PAINTED, 6);
    }
    for (const x of axles) {
      // Horns and axle box.
      for (const e of [-1, 1]) {
        plate(
          oblong(x + e * 0.2 - 0.04, x + e * 0.2 + 0.04, 0.5, 0.98, 0.01, 2),
          0.6 * side - 0.05,
          0.6 * side + 0.05,
          M.CAST,
          { bevel: 0.006 },
        );
      }
      plate(oblong(x - 0.155, x + 0.155, 0.45, 0.76, 0.02), 0.6 * side - 0.06, 0.6 * side + 0.06, M.CAST, {
        bevel: 0.008,
      });
    }
  }
  // Springs of the carrying wheels, leaf on leaf.
  for (const x of carrying) {
    for (const side of [-1, 1]) {
      for (let j = 0; j < 6; j++) {
        const long = 0.44 - 0.062 * j,
          leaf = Array.from({ length: 9 }, (_, k): Point => {
            const u = long * (k / 4 - 1);
            return [x + u, 1.12 + 0.55 * u * u - 0.021 * j];
          });
        plate(band(leaf, 0.018), 0.92 * side - 0.045, 0.92 * side + 0.045, M.FORGED, { bevel: 0.003 });
      }
      plate(
        oblong(x - 0.05, x + 0.05, 0.96, 1.16, 0.01, 2),
        0.92 * side - 0.056,
        0.92 * side + 0.056,
        M.CAST,
        { bevel: 0.006 },
      );
      plate(oblong(x - 0.14, x + 0.14, 0.36, 0.62, 0.03), 0.92 * side - 0.09, 0.92 * side + 0.09, M.CAST, {
        bevel: 0.012,
      });
      pipe(
        [
          [x, 0.6, 0.92 * side],
          [x, 0.98, 0.92 * side],
        ],
        0.02,
        M.STEEL,
        10,
      );
      for (const e of [-1, 1]) {
        pipe(
          [
            [x + e * 0.43, 1.0, 0.92 * side],
            [x + e * 0.43, 1.26, 0.92 * side],
          ],
          0.014,
          M.STEEL,
          8,
        );
        nut([x + e * 0.43, 1.0, 0.92 * side], [0, -1, 0], 0.024, M.STEEL);
      }
    }
  }
  // Running plate on the far side; on the near one only its brackets are left, so that wheels and gear are open.
  plate(oblong(3.18, 10.46, 1.24, 1.256), -1.3, -0.62, M.PAINTED);
  plate(oblong(3.18, 10.46, 1.19, 1.256), -1.3, -1.285, M.PAINTED);
  // Saddle under the smokebox, sawn too.
  plate(
    [
      [8.62, 1.25],
      [9.98, 1.25],
      [9.98, 1.84],
      [8.62, 1.84],
    ],
    -0.6,
    0,
    M.PAINTED,
    { holes: [oblong(8.66, 9.94, 1.29, 1.8)] },
  );
  plate(oblong(8.62, 9.98, 1.25, 1.9), -0.62, -0.6, M.PAINTED);
  // Beams, buffers, hooks, guard irons, the lamp.
  for (const [x, ahead] of [
    [10.48, 1],
    [0.45, -1],
  ] as const) {
    plate(
      oblong(Math.min(x, x + 0.03 * ahead), Math.max(x, x + 0.03 * ahead), 0.8, 1.28),
      -1.28,
      1.28,
      M.RED,
      { bevel: 0.004 },
    );
    for (const z of [-0.86, 0.86]) {
      within({ at: [x + 0.03 * ahead, 1.06, z], x: [ahead, 0, 0] }, () => {
        turned(
          [
            [0, 0],
            [0.02, 0],
            [0.02, 0.14],
            [0, 0.15],
          ],
          M.CAST,
          { steps: 24 },
        );
        turned(
          [
            [0.02, 0.05],
            [0.24, 0.05],
            [0.24, 0.075],
            [0.22, 0.085],
            [0.05, 0.095],
            [0.02, 0.115],
          ],
          M.CAST,
          { steps: 24 },
        );
        turned(
          [
            [0.2, 0],
            [0.36, 0],
            [0.36, 0.045],
            [0.2, 0.045],
          ],
          M.STEEL,
          { steps: 20 },
        );
        turned(
          [
            [0.36, 0],
            [0.4, 0],
            [0.396, 0.1],
            [0.383, 0.19],
            [0.37, 0.2],
            [0.36, 0.19],
          ],
          M.STEEL,
          { steps: 32 },
        );
      });
      for (const [y, dz] of [
        [0.1, 0.1],
        [0.1, -0.1],
        [-0.1, 0.1],
        [-0.1, -0.1],
      ] as const) {
        nut([x + 0.03 * ahead, 1.06 + y, z + dz], [ahead, 0, 0], 0.02, M.STEEL);
      }
    }
    pipe(
      [
        [x, 1.04, 0],
        [x + 0.2 * ahead, 1.04, 0],
        [x + 0.28 * ahead, 1.1, 0],
        [x + 0.26 * ahead, 1.17, 0],
      ],
      0.026,
      M.STEEL,
      10,
    );
    for (const z of [-0.75, 0.75]) {
      within({ at: [0, 0, z] }, () =>
        plate(
          band(
            [
              [x - 0.45 * ahead, 0.8],
              [x - 0.42 * ahead, 0.4],
              [x - 0.36 * ahead, 0.13],
            ],
            0.05,
          ),
          -0.012,
          0.012,
          M.PAINTED,
          { bevel: 0.002 },
        ),
      );
    }
  }
  within({ at: [10.32, 1.27, 0.86] }, () => {
    pipe(
      [
        [0, 0, 0],
        [0, 0.12, 0],
      ],
      0.016,
      M.STEEL,
      8,
    );
    plate(oblong(-0.09, 0.07, 0.12, 0.34, 0.03), -0.08, 0.08, M.PAINTED, { bevel: 0.012 });
    within({ at: [0.07, 0.23, 0] }, () => {
      turned(
        [
          [0, 0],
          [0.025, 0],
          [0.02, 0.05],
          [0.01, 0.07],
          [0, 0.075],
        ],
        M.LAMP,
        { steps: 24 },
      );
      turned(
        [
          [0, 0.072],
          [0.04, 0.072],
          [0.04, 0.084],
          [0, 0.084],
        ],
        M.BRASS,
        { steps: 24 },
      );
    });
    within({ at: [-0.01, 0.34, 0], ...upright }, () =>
      turned(
        [
          [0, 0],
          [0.05, 0],
          [0.05, 0.02],
          [0.03, 0.045],
          [0, 0.05],
        ],
        M.PAINTED,
        { steps: 16 },
      ),
    );
  });
  // Pipes along the frame: brake, sand, injector with its feed.
  pipe(
    [
      [0.5, 0.97, 0.66],
      [3.0, 0.97, 0.66],
    ],
    0.021,
    M.PAINTED,
    10,
  );
  within({ at: [2.3, 1.02, 0.72] }, () => {
    turned(
      [
        [0, 0],
        [0.32, 0],
        [0.32, 0.03],
        [0.28, 0.045],
        [0.24, 0.045],
        [0.22, 0.032],
        [0.1, 0.045],
        [0.06, 0.045],
        [0.05, 0.032],
        [0, 0.032],
      ],
      M.BRASS,
      { steps: 20 },
    );
    pipe(
      [
        [0.15, 0, 0],
        [0.15, -0.14, 0],
      ],
      0.016,
      M.COPPER,
      8,
    );
  });
  pipe(
    [
      [2.3, 1.02, 0.72],
      [2.05, 1.02, 0.72],
      [2.02, 1.06, 0.7],
      [2.02, 1.24, 0.6],
    ],
    0.022,
    M.COPPER,
    10,
  );
  pipe(
    [
      [2.62, 1.02, 0.72],
      [2.85, 1.02, 0.72],
      [3.02, 1.1, 0.7],
      [3.05, 1.2, 0.62],
    ],
    0.022,
    M.COPPER,
    10,
  );
  for (const z of [-0.75, 0.75]) {
    pipe(
      [
        [third + 0.72, 1.2, 0.64 * Math.sign(z)],
        [third + 0.72, 0.7, z * 0.97],
        [third + 0.6, 0.12, z],
      ],
      0.017,
      M.PAINTED,
      8,
    );
  }
}

/** A wheel with its rim, tire and boss: turned round z, spokes of oval section, its weight opposite the crank. */
function wheel(s: Solids, r: number, spokes: number, weight: number, side: number) {
  const { plate, turned, swept, within } = s;
  // Seen from outside: this frame's x runs along the axle to the outside.
  const axle = { x: [0, 0, side] as Place, y: [1, 0, 0] as Place };
  within(axle, () => {
    turned(
      [
        [-0.065, r - 0.062],
        [0.065, r - 0.062],
        [0.07, r - 0.056],
        [0.07, r - 0.012],
        [0.062, r - 0.004],
        [-0.03, r],
        [-0.042, r + 0.008],
        [-0.05, r + 0.026],
        [-0.06, r + 0.028],
        [-0.068, r + 0.018],
        [-0.068, r - 0.056],
      ],
      M.TREAD,
      { steps: 72 },
    );
    turned(
      [
        [-0.05, r - 0.115],
        [0.05, r - 0.115],
        [0.056, r - 0.108],
        [0.056, r - 0.064],
        [-0.056, r - 0.064],
        [-0.056, r - 0.108],
      ],
      M.PAINTED,
      { steps: 64 },
    );
    turned(
      [
        [-0.09, 0],
        [0.1, 0],
        [0.1, 0.055],
        [0.094, 0.06],
        [0.094, 0.088],
        [0.085, 0.1],
        [0.03, 0.12],
        [-0.03, 0.12],
        [-0.08, 0.105],
        [-0.09, 0.095],
      ],
      M.PAINTED,
      { steps: 32 },
    );
    turned(
      [
        [0.1, 0],
        [0.108, 0],
        [0.108, 0.05],
        [0.1, 0.055],
      ],
      M.STEEL,
      { steps: 28 },
    );
  });
  for (let k = 0; k < spokes; k++) {
    const a = (2 * PI * (k + 0.5)) / spokes,
      at = (d: number, z: number): Place => [d * Math.cos(a), d * Math.sin(a), z * side],
      oval = (u: number, v: number) => round(0, 0, 1, 10).map(([x, y]): Point => [u * x, v * y]);
    swept([at(0.09, 0.012), at(0.5 * r, 0.008)], oval(0.031, 0.04), M.PAINTED, false);
    swept([at(0.5 * r, 0.008), at(r - 0.1, 0)], oval(0.026, 0.034), M.PAINTED, false);
  }
  if (weight) {
    // The crank's pin at angle 0, the weight over against it.
    const rim = round(0, 0, r - 0.09, 16, PI - weight, PI + weight),
      low = 0.5 * r;
    within({ at: [0, 0, 0.0] }, () =>
      plate(
        [...rim, [-low, rim[rim.length - 1][1] * 0.86], [-low, rim[0][1] * 0.86]],
        side > 0 ? -0.045 : -0.052,
        side > 0 ? 0.052 : 0.045,
        M.PAINTED,
        { bevel: 0.008 },
      ),
    );
    plate(
      [
        ...round(0, 0, 0.125, 10, PI / 2 + 0.35, 1.5 * PI - 0.35),
        ...round(crank, 0, 0.1, 10, -PI / 2, PI / 2),
      ],
      side > 0 ? 0 : -0.1,
      side > 0 ? 0.1 : 0,
      M.PAINTED,
      { bevel: 0.008 },
    );
  }
}
/** A forged rod between two pins, `long` apart, lying along x: its shaft fluted, its ends round with brass in them. */
function rod(
  s: Solids,
  long: number,
  wide: number,
  thick: number,
  a: number,
  b: number,
  { brass = true, flute = true } = {},
) {
  const { plate, turned, within } = s,
    meet = (r: number) => Math.sqrt(Math.max(0.0001, r * r - wide * wide)),
    outline: Point[] = [
      ...round(0, 0, a, 18, Math.atan2(wide, meet(a)), 2 * PI - Math.atan2(wide, meet(a))),
      ...round(long, 0, b, 18, PI + Math.atan2(wide, meet(b)), 3 * PI - Math.atan2(wide, meet(b))),
    ];
  plate(outline, -thick / 2, thick / 2, M.STEEL, { bevel: Math.min(0.006, thick / 5) });
  if (flute && long > 0.6) {
    // The flute is a darker, sunk band: two lips stand up beside it.
    for (const e of [-1, 1]) {
      plate(
        oblong(
          1.5 * a,
          long - 1.5 * b,
          e > 0 ? wide * 0.55 : -wide * 0.98,
          e > 0 ? wide * 0.98 : -wide * 0.55,
        ),
        thick / 2 - 0.002,
        thick / 2 + 0.009,
        M.STEEL,
        { bevel: 0.003, back: false },
      );
    }
  }
  for (const [x, r] of [
    [0, a],
    [long, b],
  ] as const) {
    within({ at: [x, 0, 0], x: [0, 0, 1], y: [1, 0, 0] }, () => {
      if (brass) {
        turned(
          [
            [thick / 2 - 0.002, r * 0.5],
            [thick / 2 + 0.004, r * 0.5],
            [thick / 2 + 0.004, r * 0.66],
            [thick / 2 - 0.002, r * 0.68],
          ],
          M.BRASS,
          { steps: 24 },
        );
      }
      turned(
        [
          [-thick / 2 - 0.01, 0],
          [thick / 2 + 0.014, 0],
          [thick / 2 + 0.016, r * 0.4],
          [thick / 2 + 0.008, r * 0.52],
          [-thick / 2 - 0.01, r * 0.5],
        ],
        M.STEEL,
        { steps: 24 },
      );
    });
    if (r > 0.07) {
      // Oil cup on top.
      within({ at: [x, r - 0.004, 0], ...upright }, () =>
        turned(
          [
            [0, 0],
            [0.03, 0],
            [0.034, 0.008],
            [0.03, 0.016],
            [0.006, 0.018],
            [0, 0.02],
          ],
          M.BRASS,
          { steps: 12 },
        ),
      );
    }
  }
}
function running(s: Solids) {
  const { plate, turned, pipe, within, nut } = s;
  for (const group of [G.TRAILS, G.LEADS]) {
    within({ group, at: [0, 0, 0.75] }, () => wheel(s, 0.475, 9, 0, 1));
    within({ group, at: [0, 0, -0.75] }, () => wheel(s, 0.475, 9, 0, -1));
    within({ group }, () =>
      pipe(
        [
          [0, 0, -0.75],
          [0, 0, 0.75],
        ],
        0.07,
        M.FORGED,
        16,
      ),
    );
  }
  axles.forEach((_, k) => {
    const heavy = k ? 0.62 : 0.95;
    within({ group: G.DRIVES + k }, () => {
      within({ at: [0, 0, 0.75] }, () => {
        wheel(s, 0.59, 11, heavy, 1);
        pipe(
          [
            [crank, 0, 0.09],
            [crank, 0, k ? 0.225 : 0.33],
          ],
          0.042,
          M.STEEL,
          18,
        );
        within({ at: [crank, 0, k ? 0.222 : 0.33], x: [0, 0, 1], y: [1, 0, 0] }, () =>
          turned(
            [
              [0, 0],
              [0.018, 0],
              [0.018, 0.045],
              [0.01, 0.055],
              [0, 0.055],
            ],
            M.STEEL,
            { steps: 24 },
          ),
        );
      });
      // The far side's crank is a quarter turn ahead.
      within({ at: [0, 0, -0.75], x: [0, -1, 0], y: [1, 0, 0] }, () => {
        wheel(s, 0.59, 11, heavy, -1);
        pipe(
          [
            [crank, 0, -0.09],
            [crank, 0, -0.33],
          ],
          0.042,
          M.STEEL,
          14,
        );
      });
      pipe(
        [
          [0, 0, -0.75],
          [0, 0, 0.75],
        ],
        0.085,
        M.FORGED,
        18,
      );
      if (!k) {
        // The arm outside the rod holds the eccentric pin, a quarter turn behind the crank.
        within({ at: [0, 0, 1.105] }, () => {
          plate(
            band(
              [
                [crank, 0],
                [0, -0.135],
              ],
              0.075,
            ),
            -0.012,
            0.018,
            M.STEEL,
            { bevel: 0.006 },
          );
          pipe(
            [
              [0, -0.135, 0],
              [0, -0.135, 0.075],
            ],
            0.022,
            M.STEEL,
            14,
          );
        });
      }
    });
  });
  // Coupling rods in one: both go round with the first crank.
  within({ group: G.COUPLES, at: [0, 0, 0.91] }, () => {
    rod(s, second - first, 0.036, 0.05, 0.088, 0.08);
    within({ at: [second - first, 0, 0.0] }, () => rod(s, third - second, 0.036, 0.046, 0.076, 0.074));
  });
  within({ group: G.FAR_COUPLES, at: [0, 0, -0.91] }, () => {
    rod(s, second - first, 0.036, 0.05, 0.088, 0.08);
    within({ at: [second - first, 0, 0] }, () => rod(s, third - second, 0.036, 0.046, 0.076, 0.074));
  });
  within({ group: G.PUSHES, at: [0, 0, cylinderAt] }, () =>
    rod(s, locomotive.size.rod, 0.044, 0.062, 0.1, 0.066),
  );
  within({ group: G.FAR_PUSHES, at: [0, 0, -cylinderAt] }, () =>
    rod(s, locomotive.size.rod, 0.044, 0.062, 0.1, 0.066),
  );
  for (const [group, z] of [
    [G.CROSSES, cylinderAt],
    [G.FAR_CROSSES, -cylinderAt],
  ] as const) {
    within({ group, at: [0, 0, z] }, () => {
      // Crosshead between its bars, slippers of brass, the piston's rod with its cotter.
      plate(
        [
          [-0.12, -0.1],
          [0.09, -0.1],
          [0.14, -0.05],
          [0.14, 0.05],
          [0.09, 0.1],
          [-0.12, 0.1],
        ],
        -0.06,
        -0.034,
        M.STEEL,
        { bevel: 0.006 },
      );
      plate(
        [
          [0.075, -0.09],
          [0.14, -0.05],
          [0.14, 0.05],
          [0.075, 0.09],
        ],
        -0.06,
        0.055,
        M.STEEL,
        { bevel: 0.008 },
      );
      for (const e of [-1, 1]) {
        plate(oblong(-0.13, 0.13, e * 0.101 - 0.012, e * 0.101 + 0.012), -0.07, 0.07, M.BRASS, {
          bevel: 0.004,
        });
      }
      pipe(
        [
          [0.1, 0, 0],
          [0.97, 0, 0],
        ],
        0.035,
        M.STEEL,
        22,
      );
      pipe(
        [
          [0.1, 0, 0],
          [0.2, 0, 0],
        ],
        0.052,
        M.STEEL,
        20,
      );
    });
  }
  for (const side of [-1, 1]) {
    for (const y of [axis + 0.135, axis - 0.135]) {
      plate(
        oblong(6.06, 7.06, y - 0.02, y + 0.02, 0.006, 2),
        cylinderAt * side - 0.045,
        cylinderAt * side + 0.045,
        M.STEEL,
        { bevel: 0.004 },
      );
    }
    // The bracket that carries bars and link, from the frame out.
    plate(
      [
        [6.0, 0.42],
        [6.1, 0.42],
        [6.1, 1.22],
        [5.72, 1.22],
        [5.72, 1.1],
        [6.0, 1.02],
      ],
      side * 0.86 - 0.02,
      side * 0.86 + 0.02,
      M.PAINTED,
      { bevel: 0.006, holes: [oblong(6.02, 6.08, 0.8, 0.95, 0.02, 3)] },
    );
    plate(
      oblong(6.0, 6.1, 1.16, 1.2),
      Math.min(side * 0.6, side * 1.06),
      Math.max(side * 0.6, side * 1.06),
      M.PAINTED,
    );
    for (const y of [axis + 0.135, axis - 0.135]) {
      nut([6.09, y, side * 0.86 + 0.046 + (side > 0 ? 0 : 0)], [0, 0, 1], 0.02, M.STEEL);
    }
  }
  // Valve gear on the near side.
  within({ group: G.THROWS, at: [0, 0, 1.16] }, () =>
    rod(s, 1, 0.021, 0.028, 0.048, 0.036, { flute: false }),
  );
  within({ group: G.LINKS, at: [0, 0, 1.16] }, () => {
    // Curved, with a slot; hangs from its trunnion, its tail below. In its own frame x runs down.
    const arc = (d: number, from: number, to: number): Point[] =>
      Array.from({ length: 11 }, (_, k): Point => {
        const u = from + ((to - from) * k) / 10;
        return [u, d - 0.12 * (u * u * 4 - 0.02)];
      });
    const outer = [...arc(-0.046, -0.225, 0.225), ...arc(0.046, -0.225, 0.225).toReversed()],
      slot = [...arc(-0.02, -0.185, 0.185), ...arc(0.02, -0.185, 0.185).toReversed()];
    plate(outer, -0.045, -0.015, M.STEEL, { bevel: 0.004, holes: [slot] });
    plate(
      [
        [0.17, -0.05],
        [0.33, -0.022],
        [0.36, 0],
        [0.33, 0.022],
        [0.17, 0.01],
      ],
      -0.042,
      -0.018,
      M.STEEL,
      { bevel: 0.004 },
    );
    within({ x: [0, 0, 1], y: [1, 0, 0] }, () =>
      turned(
        [
          [-0.2, 0],
          [-0.045, 0],
          [-0.045, 0.045],
          [-0.2, 0.045],
        ],
        M.STEEL,
        { steps: 20 },
      ),
    );
  });
  within({ group: G.SLIDES, at: [0, 0, 1.145] }, () => {
    rod(s, 1, 0.018, 0.024, 0.036, 0.032, { flute: false });
    plate(oblong(-0.034, 0.034, -0.03, 0.03, 0.004, 2), -0.03, 0.03, M.BRASS, { bevel: 0.004 });
  });
  within({ group: G.COMBINES, at: [0, 0, 1.115] }, () =>
    rod(s, 1, 0.019, 0.026, 0.034, 0.03, { flute: false }),
  );
  within({ group: G.JOINS, at: [0, 0, 1.09] }, () => rod(s, 1, 0.014, 0.022, 0.028, 0.028, { flute: false }));
  within({ group: G.CROSSES, at: [0.02, 0, cylinderAt] }, () =>
    plate(
      [
        [-0.03, -0.02],
        [0.03, -0.02],
        [0.024, -0.3],
        [0, -0.32],
        [-0.024, -0.3],
      ],
      0.056,
      0.074,
      M.STEEL,
      { bevel: 0.004 },
    ),
  );
  within({ group: G.LIFTS, at: [0, 0, 0.98] }, () => rod(s, 1, 0.014, 0.022, 0.03, 0.026, { flute: false }));
  within({ group: G.HANGS, at: [0, 0, 1.0] }, () => rod(s, 1, 0.012, 0.018, 0.024, 0.024, { flute: false }));
  pipe(
    [
      [3.1, 1.215, 0.98],
      [5.42, 1.215, 0.98],
    ],
    0.014,
    M.STEEL,
    10,
  );
  // Brakes: hangers, blocks of cast iron, the rod that pulls them.
  for (const side of [-1, 1]) {
    for (const x of axles) {
      within({ group: G.BLOCKS, at: [0, 0, 0.75 * side] }, () => {
        const face = round(x, axis, 0.592, 8, -0.36, 0.2),
          outer = round(x, axis, 0.655, 8, 0.2, -0.36);
        plate([...face, ...outer], -0.045, 0.045, M.RUSTY, { bevel: 0.006 });
      });
      pipe(
        [
          [x + 0.68, 1.16, 0.75 * side],
          [x + 0.675, 0.42, 0.75 * side],
        ],
        0.017,
        M.FORGED,
        10,
      );
    }
    pipe(
      [
        [3.2, 0.4, 0.66 * side],
        [third + 0.68, 0.4, 0.66 * side],
      ],
      0.014,
      M.FORGED,
      8,
    );
  }
}

/** Both cylinders; the near one is sawn along its middle, with chest, ports and slide valve. */
function cylinders(s: Solids) {
  const { plate, turned, pipe, nut, within } = s,
    foot = 0.925,
    casing = (z: number, sawn: boolean) =>
      within({ at: [0, 0, z] }, () => {
        const around = sawn ? far : {};
        // Sheet round the barrel, the two covers with their nuts.
        within({ at: [near, axis, 0] }, () => {
          turned(
            [
              [-0.36, 0.29],
              [0.36, 0.29],
              [0.36, 0.296],
              [-0.36, 0.296],
            ],
            M.PAINTED,
            { ...around, steps: 40 },
          );
          turned(
            [
              [-0.36, 0.205],
              [0.36, 0.205],
              [0.36, 0.225],
              [-0.36, 0.225],
            ],
            M.STEEL,
            { ...around, steps: 40 },
          );
          for (const e of [-1, 1]) {
            turned(
              [
                [0.36 * e, 0.036],
                [0.4 * e, 0.036],
                [0.44 * e, 0.07],
                [0.44 * e, 0.2],
                [0.425 * e, 0.3],
                [0.375 * e, 0.3],
                [0.36 * e, 0.29],
              ],
              M.CAST,
              { ...around, steps: 40 },
            );
            turned(
              [
                [0.355 * e, 0],
                [0.362 * e, 0],
                [0.362 * e, 0.24],
                [0.355 * e, 0.24],
              ].map(([a, r]): Point => [a, e > 0 ? r : Math.max(r, 0.036)]),
              M.STEEL,
              { ...around, steps: 32 },
            );
            for (let k = 0; k < 12; k++) {
              const a = PI + (2 * PI * (k + 0.5)) / 12;
              if (!sawn || a < 2 * PI) {
                nut([0.43 * e, 0.25 * Math.cos(a), 0.25 * Math.sin(a)], [e, 0, 0], 0.019, M.STEEL);
              }
            }
          }
        });
        plate(
          oblong(6.93, 8.11, 0.88, 1.17, 0.012, 2),
          -0.34,
          sawn ? -0.05 : 0.34,
          M.PAINTED,
          sawn ? { back: true } : { bevel: 0.01 },
        );
      });
  casing(cylinderAt, true);
  casing(-cylinderAt, false);
  within({ at: [0, 0, cylinderAt], cut: cylinderAt }, () => {
    // The casting at the saw: ports, exhaust and chest are one opening, behind it their walls.
    const at = (e: number) => near + e * 0.3875;
    // Over the bore: lid, sides, and the seat between the ports.
    plate(
      [
        [6.93, 0.88],
        [7.1065, 0.88],
        [7.1065, foot],
        [6.97, foot],
        [6.97, 1.125],
        [8.07, 1.125],
        [8.07, foot],
        [7.9335, foot],
        [7.9335, 0.88],
        [8.11, 0.88],
        [8.11, 1.17],
        [6.93, 1.17],
      ],
      -0.05,
      0,
      M.CAST,
    );
    for (const e of [-1, 1]) {
      plate(
        oblong(
          Math.min(at(e) - 0.026 * e, near + 0.055 * e),
          Math.max(at(e) - 0.026 * e, near + 0.055 * e),
          0.795,
          foot,
        ),
        -0.2,
        0,
        M.CAST,
      );
      plate(
        oblong(at(e) + (e > 0 ? 0.026 : -0.054), at(e) + (e > 0 ? 0.054 : -0.026), 0.74, foot),
        -0.2,
        0,
        M.CAST,
      );
      // Ports go down into the ends of the bore.
      plate(oblong(at(e) - 0.026, at(e) + 0.026, 0.74, foot), -0.21, -0.2, M.CAST);
      within({ at: [at(e) + 0.055 * e, 0.27, -0.02], ...upright }, () => {
        turned(
          [
            [-0.01, 0],
            [0.05, 0],
            [0.05, 0.018],
            [0.02, 0.018],
            [0.02, 0.028],
            [0, 0.028],
            [-0.01, 0.012],
          ],
          M.BRASS,
          { steps: 14 },
        );
      });
      pipe(
        [
          [at(e) + 0.055 * e - 0.035, 0.3, -0.02],
          [at(e) + 0.055 * e + 0.035, 0.3, -0.02],
        ],
        0.007,
        M.BRASS,
        8,
      );
    }
    plate(oblong(near - 0.055, near + 0.055, 0.795, 0.845), -0.2, 0, M.CAST);
    plate(oblong(near - 0.055, near + 0.055, 0.845, foot), -0.21, -0.2, M.CAST);
    plate(oblong(6.97, 8.07, 0.9, 1.125), -0.33, -0.32, M.CAST);
    plate(oblong(7.1, 7.94, 0.9, foot), -0.32, -0.2, M.STEEL);
    for (let k = 0; k < 8; k++) {
      nut([7.0 + (1.04 * k) / 7, 1.17, -0.08], [0, 1, 0], 0.02, M.STEEL);
    }
    // Glands of both rods.
    for (const [x, y, r, g] of [
      [7.02, axis, 0.036, 0.068],
      [6.9, 0.985, 0.014, 0.04],
    ] as const) {
      within({ at: [x, y, 0] }, () =>
        turned(
          [
            [-0.03, r],
            [0.07, r],
            [0.07, g * 0.8],
            [0.03, g * 0.8],
            [0.02, g],
            [-0.015, g],
            [-0.03, g * 0.7],
          ],
          M.BRASS,
          { ...far, steps: 24 },
        ),
      );
    }
    // Piston, halved, with its rings; its rod stays whole.
    within({ group: G.CROSSES, at: [near - first - locomotive.size.rod, 0, 0] }, () => {
      turned(
        [
          [-0.0375, 0],
          [0.0375, 0],
          [0.0375, 0.19],
          [0.03, 0.2],
          [-0.03, 0.2],
          [-0.0375, 0.19],
        ],
        M.STEEL,
        { ...far, steps: 40 },
      );
      for (const x of [-0.018, 0.018]) {
        turned(
          [
            [x - 0.005, 0.19],
            [x + 0.005, 0.19],
            [x + 0.005, 0.2042],
            [x - 0.005, 0.2042],
          ],
          M.CAST,
          { ...far, steps: 40 },
        );
      }
      nut([0.0375, 0, -0.001], [1, 0, 0], 0.045, M.STEEL);
    });
    within({ group: G.VALVES }, () => {
      plate(
        [
          [-0.446, 0],
          [-0.3705, 0],
          [-0.3705, 0.052],
          [-0.35, 0.072],
          [0.35, 0.072],
          [0.3705, 0.052],
          [0.3705, 0],
          [0.446, 0],
          [0.446, 0.1],
          [0.426, 0.12],
          [-0.426, 0.12],
          [-0.446, 0.1],
        ],
        -0.3,
        0,
        M.BRASS,
      );
      plate(oblong(-0.38, 0.38, 0.0, 0.08), -0.31, -0.29, M.BRASS);
      pipe(
        [
          [-0.62, 0.06, 0],
          [-0.38, 0.06, 0],
        ],
        0.0135,
        M.STEEL,
        14,
      );
    });
  });
}

/** Coal alight on the grate, thickest under the door. Its own group sinks as it burns away. */
function fire(s: Solids) {
  const { lump, random, within } = s;
  within({ group: G.BURNS }, () => {
    for (let k = 0; k < 620; k++) {
      const x = 2.78 + 1.78 * random(),
        foot = 1.455 - 0.0514 * (x - 2.75),
        front = k < 330,
        size = 0.026 + 0.03 * random(),
        z = front ? -0.02 - 0.06 * random() : -0.08 - 0.45 * random(),
        up = front ? random() : 0.8 + 0.2 * random();
      lump([x, foot - 0.02 + 0.205 * up, z - size * 0.5], size * 1.25, M.EMBER);
    }
  });
}

/** The first carriage's end, plain. */
function coach(s: Solids) {
  const { plate, turned, pipe, within } = s;
  const panes = Array.from({ length: 9 }, (_, k) =>
    oblong(-1.5 - 1.05 * k, -0.86 - 1.05 * k, 2.14, 2.92, 0.05),
  );
  plate(oblong(-10.6, -0.62, 1.12, 3.3), 1.3, 1.36, M.COACH, { holes: panes });
  plate(oblong(-10.6, -0.62, 1.12, 3.3), -1.36, -1.3, M.COACH, { holes: panes });
  plate(oblong(-10.5, -0.7, 2.1, 2.95), 1.315, 1.32, M.PANE);
  plate(oblong(-0.68, -0.62, 1.12, 3.4), -1.3, 1.3, M.COACH);
  for (const y of [1.14, 2.02, 3.02]) {
    plate(oblong(-10.6, -0.61, y, y + 0.03), 1.36, 1.375, M.COACH, { bevel: 0.004 });
  }
  within({ at: [0, 0, 0], ...across }, () => {
    const arch = Array.from({ length: 17 }, (_, k): Point => {
      const z = 1.45 * (k / 8 - 1);
      return [z, 3.52 - 0.13 * z * z];
    });
    plate(band(arch, 0.03), 0.5, 10.6, M.COACH);
  });
  plate(oblong(-10.6, -0.5, 0.94, 1.13), 1.1, 1.2, M.COACH);
  for (const z of [-0.86, 0.86]) {
    within({ at: [-0.5, 1.06, z] }, () => {
      turned(
        [
          [0, 0.05],
          [0.2, 0.05],
          [0.2, 0.08],
          [0, 0.11],
        ],
        M.CAST,
        { steps: 20 },
      );
      turned(
        [
          [0.18, 0],
          [0.36, 0],
          [0.36, 0.045],
          [0.18, 0.045],
        ],
        M.STEEL,
        { steps: 16 },
      );
      turned(
        [
          [0.36, 0],
          [0.4, 0],
          [0.383, 0.19],
          [0.36, 0.19],
        ],
        M.STEEL,
        { steps: 28 },
      );
    });
  }
  pipe(
    [
      [-0.5, 1.02, 0],
      [0.4, 1.02, 0],
    ],
    0.03,
    M.FORGED,
    10,
  );
  for (const z of [0.75, -0.75]) {
    within({ group: G.COACHES, at: [0, 0, z] }, () => wheel(s, 0.475, 9, 0, Math.sign(z)));
  }
  plate(oblong(-2.1, -1.4, 0.62, 0.94, 0.04), 0.86, 0.98, M.CAST, { bevel: 0.01 });
}

/** One stretch of the track: rails in their chairs, sleepers, stones on the shoulders. */
function track(s: Solids) {
  const { plate, nut, lump, random, within } = s;
  within({ group: G.TRACK }, () => {
    within(across, () =>
      plate(
        [
          [-3.2, -1.05],
          [3.2, -1.05],
          [1.7, -0.25],
          [-1.7, -0.25],
        ],
        -trackLong,
        0,
        M.BED,
        { back: false },
      ),
    );
    const rail: Point[] = [
      [-0.065, -0.16],
      [0.065, -0.16],
      [0.065, -0.15],
      [0.012, -0.13],
      [0.009, -0.05],
      [0.034, -0.036],
      [0.036, -0.008],
      [0.028, 0],
      [-0.028, 0],
      [-0.036, -0.008],
      [-0.034, -0.036],
      [-0.009, -0.05],
      [-0.012, -0.13],
      [-0.065, -0.15],
    ];
    for (const z of [-0.75, 0.75]) {
      within({ at: [0, 0, z], ...across }, () => plate(rail, -trackLong, 0, M.RAIL));
    }
    for (let k = 0; k < 16; k++) {
      const x = 0.62 * (k + 0.5);
      within({ at: [0, 0, 0] }, () =>
        plate(oblong(x - 0.12, x + 0.12, -0.31, -0.165, 0.008, 2), -1.28, 1.28, M.SLEEPER, { bevel: 0.006 }),
      );
      for (const z of [-0.75, 0.75]) {
        plate(oblong(x - 0.085, x + 0.085, -0.168, -0.152), z - 0.15, z + 0.15, M.RUSTY, { bevel: 0.003 });
        for (const e of [-1, 1]) {
          nut([x, -0.152, z + e * 0.1], [0, 1, 0], 0.02, M.RUSTY);
          plate(
            oblong(x - 0.03, x + 0.03, -0.152, -0.135),
            z + e * 0.075 - 0.02,
            z + e * 0.075 + 0.02,
            M.RUSTY,
            { bevel: 0.003 },
          );
        }
      }
    }
    // Single stones on the photographed ones, on the side that is seen; most lie at the bank's foot.
    for (let k = 0; k < 420; k++) {
      const z = 0.95 + 1.9 * Math.sqrt(random()),
        y = -0.25 - Math.max(0, z - 1.7) * 0.535,
        size = 0.022 + 0.03 * random() ** 2;
      lump([trackLong * random(), y + 0.15 * size, z], size, M.STONE, { round: 0.3 });
    }
  });
}
function poles(s: Solids) {
  const { plate, pipe, turned, within, swept } = s;
  within({ group: G.POLES, at: [0, 0, -8.5] }, () => {
    within({ at: [0, -2, 0], ...upright }, () =>
      turned(
        [
          [0, 0],
          [8.6, 0],
          [8.6, 0.075],
          [0, 0.13],
        ],
        M.SLEEPER,
        { steps: 12 },
      ),
    );
    for (const y of [6.25, 5.75]) {
      plate(oblong(-0.05, 0.05, y - 0.05, y + 0.05), -0.95, 0.95, M.SLEEPER);
      for (const z of [-0.85, -0.45, 0.45, 0.85]) {
        pipe(
          [
            [0, y, z],
            [0, y + 0.13, z],
          ],
          0.012,
          M.STEEL,
          6,
        );
        within({ at: [0, y + 0.12, z], ...upright }, () =>
          turned(
            [
              [0, 0],
              [0.13, 0],
              [0.12, 0.03],
              [0.05, 0.045],
              [0, 0.04],
            ],
            M.DIAL,
            { steps: 10 },
          ),
        );
        swept(
          Array.from({ length: 17 }, (_, k): Place => {
            const t = k / 16;
            return [poleApart * t, y + 0.17 - 2.6 * t * (1 - t), z];
          }),
          round(0, 0, 0.007, 4),
          M.WIRE,
          false,
        );
      }
    }
  });
}

/** All of it: what is drawn once, and what is drawn again and again along the way. */
export function layLoco() {
  const make = (...parts: readonly ((s: Solids) => void)[]) => {
    const solids = createSolids({
      ...Object.fromEntries(
        [M.PAINTED, M.STEEL, M.FORGED, M.CAST, M.SOOTY, M.SCALED].map((one) => [one, M.SAWN]),
      ),
      [M.COPPER]: M.SAWN_COPPER,
      [M.BRASS]: M.SAWN_BRASS,
    });
    parts.forEach((part) => part(solids));
    return solids.done();
  };
  return {
    engine: make(
      (s) =>
        s.within({ cut: 0 }, () => {
          boiler(s);
          cab(s);
        }),
      (s) => s.within({ cut: 0 }, () => frames(s)),
      running,
      cylinders,
      fire,
      coach,
    ),
    track: make(track),
    poles: make(poles),
  };
}
