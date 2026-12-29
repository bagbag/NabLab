import { bentWay, mouth } from './loco-rooms';
import { locoSizes } from './loco-sizes';
import { G, M } from './loco-stuff';
import {
  band,
  bent,
  oblong,
  pairs,
  round,
  triples,
  type Place,
  type Point,
  type Solids,
} from './solid-shapes';

/** Boiler, fire, pipes, cab and front of the locomotive: what rides on its frames. Sawn along the middle, z = 0. */
const { PI } = Math,
  {
    boiler: kettle,
    shell,
    firebox,
    tubes,
    smokebox,
    chimney,
    nozzle,
    dome,
    sand,
    bores,
    cab: house,
  } = locoSizes,
  { rear, hands } = locoSizes,
  { plate: thick, bottom } = kettle,
  /** The half behind the saw, turned round a line along x and round an upright one. */
  far = { from: PI, to: 2 * PI },
  farUp = { from: 0, to: PI },
  upright = { x: [0, 1, 0] as Place, y: [1, 0, 0] as Place },
  /** For plates whose outline is (toward the eye, up): they stand across the engine. */
  across = { x: [0, 0, 1] as Place, y: [0, 1, 0] as Place },
  mix = (a: number, b: number, t: number) => a + (b - a) * t,
  /** x of a back that leans, and heights along the box. */
  shellBack = (y: number) =>
    mix(shell.back[0], shell.back[1], (y - shell.foot[0]) / (shell.top - shell.foot[0])),
  boxBack = (y: number) =>
    mix(firebox.back, firebox.backTop, (y - firebox.foot[0]) / (firebox.crown[0] - firebox.foot[0])),
  [first] = kettle.rings,
  roof = (x: number) => mix(shell.top, first[2], (x - shell.back[1]) / (first[0] - shell.back[1])),
  crown = (x: number) =>
    mix(
      firebox.crown[0],
      firebox.crown[1],
      Math.min(1, (x - firebox.backTop) / (first[0] - firebox.backTop)),
    ),
  grate = (x: number) =>
    mix(firebox.grate[0], firebox.grate[1], (x - firebox.back) / (firebox.front - firebox.back)),
  /** The top of the boiler's plates at x. */
  ridge = (x: number) =>
    x < first[0] ? roof(x) : (kettle.rings.find(([, to]) => x <= to)?.[2] ?? kettle.rings[2][2]),
  drum = (a: number, b: number, inner: number, outer: number) =>
    pairs(a, inner, b, inner, b, outer, a, outer);

/** The far half of a box with a rounded top, as a surface: its ends lean, its top slopes. */
function hood(
  s: Solids,
  from: (y: number) => number,
  to: number,
  top: (x: number) => number,
  foot: (x: number) => number,
  [deep, wide, high]: readonly [deep: number, wide: number, high: number],
  material: number,
) {
  const bow = Array.from({ length: 13 }, (_, k): Point => {
      const a = ((PI / 2) * k) / 12;
      return [wide - deep - wide * Math.sin(a), high * (1 - Math.cos(a))];
    }),
    columns = 8;
  s.sheet(
    [[0, 0] as Point, ...bow, ...[0.33, 0.66, 1].map((down): Point => [-deep, -down])].map(([z, fall]) =>
      Array.from({ length: columns + 1 }, (_, k): Place => {
        const t = k / columns,
          about = mix(from(top(to)), to, t),
          y = fall < 0 ? mix(top(about) - high, foot(about), -fall) : top(about) - fall;
        return [mix(from(y), to, t), y, z];
      }),
    ),
    material,
  );
}
/** Metal sawn through along a line in the plane of the saw, with a little of it behind. */
const edge = (s: Solids, line: readonly Point[], material: number, wide: number = thick, deep = 0.03) =>
  s.plate(band(line, wide), -deep, 0, material);

function boiler(s: Solids) {
  const { plate, turned, pipe, halfPipe, nut, within } = s,
    lagged = 0.05,
    back = pairs(shell.back[0], shell.foot[0], shell.back[1], shell.top),
    lean = Math.hypot(back[1][0] - back[0][0], back[1][1] - back[0][1]),
    /** Along the leaning back from its foot, for a height. */
    up = (y: number) => ((y - shell.foot[0]) / (shell.top - shell.foot[0])) * lean,
    deep = [shell.deep, shell.deep, 1.22] as const;
  // The firebox's shell: plates, wool and sheet over them, each also as the saw shows it.
  hood(
    s,
    shellBack,
    first[0],
    roof,
    (x) => mix(shell.foot[0], shell.foot[1], (x - shell.back[0]) / 3.07),
    deep,
    M.SCALED,
  );
  hood(
    s,
    (y) => shellBack(y) - 0.02,
    first[0],
    (x) => roof(x) + lagged,
    (x) => mix(shell.foot[0], shell.foot[1], (x - shell.back[0]) / 3.07),
    [deep[0] + lagged, deep[1] + lagged, 1.27],
    M.PAINTED,
  );
  const topLine: Point[] = [back[1], [first[0], roof(first[0])]];
  edge(s, topLine, M.SCALED);
  edge(
    s,
    topLine.map(([x, y]): Point => [x, y + 0.036]),
    M.LAGGING,
    0.044,
  );
  edge(
    s,
    topLine.map(([x, y]): Point => [x, y + 0.063]),
    M.PAINTED,
    0.012,
  );
  // The back with its hole for the door, in its own leaning plane; the throat under the barrel.
  within(
    {
      at: [back[0][0], back[0][1], 0],
      x: [0, 0, 1],
      y: [back[1][0] - back[0][0], back[1][1] - back[0][1], 0],
    },
    () => {
      const [low, high] = [firebox.door - 0.17, firebox.door + 0.17].map(up),
        head = (d: number): Point[] => [
          [-shell.deep + d, 0],
          [-shell.deep + d, up(3)],
          ...round(0, up(3), 1, 12, PI, PI / 2).map(([x, y]): Point => [
            x * (shell.deep - d),
            up(3) + (y - up(3)) * (lean - up(3)),
          ]),
        ];
      plate([...head(0), ...pairs(0, high, -0.3, high, -0.3, low, 0, low, 0, 0)], -thick, 0, M.SCALED);
      // Its cladding toward the cab.
      plate(
        [
          ...head(0.03),
          ...pairs(0, high + 0.05, -0.36, high + 0.05, -0.36, low - 0.05, 0, low - 0.05, 0, 0.1),
        ],
        0.04,
        0.055,
        M.PAINTED,
      );
    },
  );
  within({ at: [shell.front, 0, 0], ...across }, () =>
    plate(
      [
        ...pairs(-shell.deep, 3.05, -shell.deep, shell.foot[1], 0, shell.foot[1]),
        ...round(0, 3.05, 1.21, 10, -PI / 2, -PI),
      ],
      -thick,
      0,
      M.SCALED,
    ),
  );
  // The barrel in three rings, each with its wool, sheet and bands.
  for (const [a, b, top] of kettle.rings) {
    const r = (top - bottom) / 2;
    within({ at: [0, bottom + r, 0] }, () => {
      turned(drum(a, b, r - thick, r), M.SCALED, { ...far, steps: 40 });
      turned(drum(a, b - 0.01, r + 0.002, r + lagged), M.LAGGING, { ...far, steps: 32 });
      turned(drum(a, b, r + lagged, r + lagged + 0.012), M.PAINTED, { ...far, steps: 40 });
      const bands = Math.round((b - a) / 0.8);
      for (let k = 0; k <= bands; k++) {
        const x = mix(a + 0.04, b - 0.04, k / bands);
        turned(drum(x - 0.03, x + 0.03, r + lagged, r + lagged + 0.024), M.PAINTED, { ...far, steps: 32 });
      }
    });
  }
  // Inside: the box with its leaning back and sloping crown, the chamber behind it, their edges at the saw.
  hood(
    s,
    boxBack,
    firebox.front + 0.09,
    crown,
    (x) => mix(firebox.foot[0], firebox.foot[1], (x - firebox.back) / 2.75),
    [firebox.deep, 0.35, 0.35],
    M.STAYED,
  );
  hood(
    s,
    () => first[0] - 0.09,
    firebox.end,
    () => firebox.crown[1],
    () => firebox.floor + 0.4,
    [1.02, 0.7, 0.6],
    M.STAYED,
  );
  s.sheet(
    [0, 1, 2, 3, 4].map((k): Place[] =>
      [first[0] - 0.09, firebox.end].map((x): Place => [
        x,
        firebox.floor + 0.4 * (1 - Math.cos((PI * k) / 8)),
        -1.02 * Math.sin((PI * k) / 8),
      ]),
    ),
    M.STAYED,
  );
  within({ at: [firebox.front, 0, 0], ...across }, () =>
    plate(
      pairs(
        -firebox.deep,
        1.3,
        0,
        1.35,
        0,
        firebox.floor,
        -0.5,
        2.18,
        -0.95,
        2.5,
        -1,
        3.1,
        -firebox.deep,
        3.2,
      ),
      -0.026,
      0,
      M.STAYED,
    ),
  );
  // The tube plate behind the saw, seen when the picture is turned; its look has the tubes' mouths.
  within({ at: [firebox.end, 0, 0], ...across }, () =>
    plate(
      pairs(-1.02, firebox.floor, -0.04, firebox.floor, -0.04, firebox.crown[1], -1.02, firebox.crown[1]),
      -0.013,
      0.013,
      M.STAYED,
    ),
  );
  const doors = [firebox.door - 0.17, firebox.door + 0.17],
    corner = bent(
      triples(
        boxBack(doors[1]),
        doors[1],
        0,
        firebox.backTop,
        firebox.crown[0],
        0,
        first[0],
        crown(first[0]),
        0,
        firebox.end,
        firebox.crown[1],
        0,
      ),
      0.12,
    ).map(([x, y]): Point => [x, y]);
  // The box's back over the door, and the throat's cladding.
  s.sheet(
    [doors[1], firebox.crown[0] - 0.02].map((y): Place[] => [
      [boxBack(y), y, 0],
      [boxBack(y), y, -firebox.deep],
    ]),
    M.STAYED,
  );
  within({ at: [shell.front + 0.05, 0, 0], ...across }, () =>
    plate(
      pairs(-shell.deep, bottom + 0.1, -shell.deep, 1.29, 0, 1.29, 0, bottom - 0.06),
      0,
      0.012,
      M.PAINTED,
    ),
  );
  edge(s, corner, M.STAYED, 0.028);
  edge(
    s,
    [
      [firebox.back, firebox.foot[0] - 0.02],
      [boxBack(doors[0]), doors[0]],
    ],
    M.STAYED,
    0.028,
  );
  edge(
    s,
    pairs(firebox.front, firebox.foot[1] - 0.03, firebox.front, firebox.floor, firebox.end, firebox.floor),
    M.STAYED,
    0.028,
  );
  within({}, () => {
    plate(
      [
        [firebox.back, firebox.foot[0]],
        [boxBack(doors[0]), doors[0]],
        ...pairs(boxBack(doors[0]) - 0.026, doors[0], firebox.back - 0.026, firebox.foot[0]),
      ],
      -firebox.deep,
      0,
      M.STAYED,
    );
  });
  // The rings between both boxes: at the foot, and round the door.
  plate(
    pairs(
      shell.back[0],
      shell.foot[0],
      firebox.back,
      firebox.foot[0] - 0.01,
      firebox.back + 0.02,
      firebox.foot[0] + 0.07,
      shell.back[0] + 0.02,
      shell.foot[0] + 0.07,
    ),
    -shell.deep,
    0,
    M.FORGED,
  );
  plate(oblong(firebox.front - 0.01, shell.front + 0.02, 1.29, 1.37), -shell.deep, 0, M.FORGED);
  for (const y of doors) {
    plate(band(pairs(shellBack(y) - 0.05, y, boxBack(y) + 0.02, y), 0.03), -0.3, 0, M.FORGED);
  }
  plate(
    [
      [shellBack(doors[0]), doors[0]],
      [boxBack(doors[0]), doors[0]],
      [boxBack(doors[1]), doors[1]],
      [shellBack(doors[1]), doors[1]],
    ],
    -0.33,
    -0.3,
    M.FORGED,
  );
  // Stays: over crown and chamber, through the water at the back, in front and under the chamber.
  for (let x = 2.15; x < 6.4; x += 0.2) {
    for (const z of [-0.013, -0.17, -0.34, -0.52]) {
      pipe(triples(x, crown(x), z, x, ridge(x) - 0.02 - 0.42 * z * z, z), 0.012, M.SCALED, 6, false);
    }
    nut([x, crown(x) - 0.014, -0.016], [0, -1, 0], 0.017, M.SCALED);
  }
  for (let y = 1.78; y < 3.9; y += 0.17) {
    for (const z of [-0.013, -0.2, -0.4]) {
      if (z < -0.35 || Math.abs(y - firebox.door) > 0.2) {
        const to = y < 3.3 ? boxBack(y) : 0;
        if (to) {
          pipe(triples(shellBack(y), y, z, to, y, z), 0.011, M.SCALED, 6, false);
        }
      }
    }
  }
  for (const y of [1.5, 1.68]) {
    pipe(triples(firebox.front, y, -0.013, shell.front, y, -0.013), 0.011, M.SCALED, 6, false);
  }
  for (let x = 4.5; x < 6.4; x += 0.2) {
    pipe(triples(x, bottom, -0.013, x, firebox.floor, -0.013), 0.011, M.SCALED, 6, false);
  }
  // Tubes: the row at the saw is open, those behind it stand in the gaps; in the large ones the superheater's loops.
  const { small, large, loops } = tubes,
    nest = [
      ...Array.from(
        { length: small.rows },
        (_, k) => [small.lowest + k * small.apart, small.bore, small.apart] as const,
      ),
      ...Array.from(
        { length: large.rows },
        (_, k) => [large.lowest + k * large.apart, large.bore, large.apart] as const,
      ),
    ];
  for (const [y, r, apart] of nest) {
    halfPipe(triples(firebox.end - 0.02, y, 0, tubes.end + 0.03, y, 0), r - 0.001, r + 0.004, M.SOOTY, 8);
    for (let k = 1; k < (r > 0.05 ? 3 : 5); k++) {
      const z = -0.866 * apart * k;
      pipe(
        triples(firebox.end, y + (k % 2) * apart * 0.5, z, tubes.end + 0.03, y + (k % 2) * apart * 0.5, z),
        r + 0.003,
        M.SCALED,
        8,
        false,
      );
    }
  }
  const gaps = [firebox.floor, ...nest.flatMap(([y, r]) => [y - r, y + r]), firebox.crown[1]],
    front_ = [bottom, ...gaps.slice(1, -1), kettle.rings[2][2]];
  for (let k = 0; k < gaps.length; k += 2) {
    if (gaps[k + 1] > gaps[k]) {
      plate(oblong(firebox.end - 0.013, firebox.end + 0.013, gaps[k], gaps[k + 1]), -0.05, 0, M.SCALED);
    }
    plate(oblong(tubes.end - 0.015, tubes.end + 0.015, front_[k], front_[k + 1]), -0.05, 0, M.SCALED);
  }
  within({ at: [tubes.end, bottom + 1.145, 0] }, () =>
    turned(drum(-0.012, 0.012, 0, 1.145), M.SCALED, { ...far, steps: 40 }),
  );
  for (let k = 0; k < large.rows; k++) {
    const y = large.lowest + k * large.apart,
      out = 13.56 + 0.05 * (large.rows - 1 - k),
      r = loops.thick;
    halfPipe(
      bent(
        triples(
          out,
          3.5,
          -0.12,
          out,
          y + 0.032,
          -0.12,
          13.52,
          y + 0.032,
          0,
          loops.back + 0.1,
          y + 0.032,
          0,
          loops.back,
          y,
          0,
          loops.back + 0.1,
          y - 0.032,
          0,
          13.54,
          y - 0.032,
          0,
        ),
        0.05,
        4,
      ),
      r - 0.007,
      r,
      M.STEEL,
      6,
      M.LIVE,
    );
  }
  // Bricks of the arch, one by one, on tubes with water in them.
  const { foot, tip, thick: brick, bricks } = firebox.arch,
    onArch = (t: number, down = 0): Point => [mix(foot[0], tip[0], t), mix(foot[1], tip[1], t) - down];
  for (let k = 0; k < bricks; k++) {
    // Side by side, every other course shifted by half a brick.
    for (let j = 0; j < 5 + (k % 2); j++) {
      const near = Math.max(0, 0.235 * (j - 0.5 * (k % 2)));
      plate(
        band([onArch((k + 0.02) / bricks), onArch((k + 0.97) / bricks)], brick),
        -Math.min(0.235 * (j + 1 - 0.5 * (k % 2)), 1.175),
        -near,
        M.BRICK,
        { bevel: 0 },
      );
    }
  }
  for (const z of [-0.05, -0.5, -0.95]) {
    pipe(
      bent(
        [
          [4.12, 1.95, z],
          [...onArch(0.06, 0.1), z],
          [...onArch(1, 0.1), z],
          [boxBack(3.12), 3.12, z],
        ],
        0.1,
      ),
      0.04,
      M.SCALED,
      10,
      false,
    );
  }
  // Bars of the grate lie across; under them the ash pan.
  for (let k = 0; k < 24; k++) {
    const x = firebox.back + 0.05 + 0.113 * k,
      y = grate(x);
    plate(
      pairs(x, y, x + 0.018, y - 0.09, x + 0.055, y - 0.09, x + 0.078, y - 0.008),
      -firebox.deep,
      0,
      M.CAST,
    );
  }
  const pan = bent(
    triples(1.3, 1.56, 0, 1.62, 0.98, 0, 2.35, 0.8, 0, 3.5, 0.74, 0, 4.12, 1.29, 0),
    0.08,
    4,
  ).map(([x, y]): Point => [x, y]);
  plate(band(pan, 0.02), -0.48, 0, M.SOOTY);
  plate([...pan, ...pairs(4.14, 1.36, 1.3, 1.63)], -0.5, -0.48, M.SOOTY);
  // Domes: the steam's own sawn, both sand boxes whole.
  const cap = (r: number, base: number, top: number): Point[] => [
      [base, r + 0.13],
      [base + 0.035, r + 0.06],
      [base + 0.09, r + 0.012],
      ...round(top - 0.15, r - 0.2, 1, 7, PI / 2, 0).map(([x, y]): Point => [
        top - 0.15 + (x - top + 0.15) * 0.15,
        r - 0.2 + (y - r + 0.2) * 0.2,
      ]),
      [top, 0],
    ],
    lined = (outer: readonly Point[], by: number) =>
      outer.map(([x, r], k): Point => [
        k > outer.length - 9 ? x - by * Math.min(1, (k - outer.length + 9) / 5) : x,
        Math.max(0, r - (k < outer.length - 1 ? by : 0)),
      ]);
  within({ at: [dome.at, 0, 0], ...upright }, () => {
    const outer = cap(dome.half, 4.17, dome.top);
    turned([...outer, ...lined(outer, 0.03).toReversed()], M.SCALED, { ...farUp, steps: 32 });
    turned([...cap(dome.half + 0.03, 4.2, dome.top + 0.03), ...outer.toReversed()], M.PAINTED, {
      ...farUp,
      steps: 32,
    });
  });
  for (const x of sand.at) {
    within({ at: [x, 0, 0], ...upright }, () => {
      turned([...cap(sand.half, ridge(x) + 0.05, sand.top), [ridge(x) + 0.05, 0]], M.PAINTED, { steps: 44 });
      turned(pairs(sand.top, 0, sand.top + 0.03, 0, sand.top + 0.03, 0.16, sand.top, 0.18), M.PAINTED, {
        steps: 24,
      });
      turned(
        pairs(
          ridge(x) + 0.13,
          sand.half,
          ridge(x) + 0.13,
          sand.half + 0.022,
          ridge(x) + 0.16,
          sand.half + 0.022,
          ridge(x) + 0.16,
          sand.half - 0.01,
        ),
        M.PAINTED,
        { steps: 44 },
      );
      for (let k = 0; k < 20; k++) {
        const a = (2 * PI * (k + 0.5)) / 20;
        nut(
          [ridge(x) + 0.1, (sand.half + 0.075) * Math.cos(a), (sand.half + 0.075) * Math.sin(a)],
          [1, 0, 0],
          0.02,
          M.PAINTED,
        );
      }
    });
    // The handle on its lid.
    pipe(
      bent(
        triples(
          x - 0.1,
          sand.top + 0.02,
          0,
          x - 0.1,
          sand.top + 0.1,
          0,
          x + 0.1,
          sand.top + 0.1,
          0,
          x + 0.1,
          sand.top + 0.02,
          0,
        ),
        0.04,
      ),
      0.012,
      M.STEEL,
      8,
    );
  }
  // Whistle, safety valves, and the turret that feeds the cab.
  const stands = (x: number, z: number, y: number, profile: Point[], material: number, steps = 14) =>
    within({ at: [x, y, z], ...upright }, () => turned(profile, material, { steps }));
  for (const x of locoSizes.safety) {
    stands(
      x,
      -0.03,
      roof(x) + 0.05,
      pairs(0, 0, 0.2, 0, 0.2, 0.025, 0.16, 0.045, 0.08, 0.045, 0.07, 0.06, 0.03, 0.06, 0, 0.05),
      M.BRASS,
    );
  }
  stands(
    locoSizes.whistle,
    -0.03,
    roof(3.3) + 0.05,
    pairs(0, 0, 0.32, 0, 0.32, 0.02, 0.3, 0.032, 0.15, 0.032, 0.15, 0.014, 0.1, 0.014, 0.1, 0.035, 0, 0.03),
    M.BRASS,
  );
  plate(oblong(6.6, 6.95, 4.29, 4.39, 0.03), -0.16, 0.05, M.PAINTED, { bevel: 0.01 });
  // The generator: its turbine, its dynamo, and the pipe that lets the steam go.
  const [mouth, high, aside] = locoSizes.generator;
  within({ at: [mouth, high - 0.3, aside] }, () =>
    turned(
      pairs(-0.08, 0, -0.08, 0.13, -0.04, 0.15, 0.05, 0.15, 0.08, 0.1, 0.34, 0.1, 0.36, 0.08, 0.36, 0),
      M.PAINTED,
      { steps: 24 },
    ),
  );
  stands(mouth, aside, high - 0.2, pairs(0, 0, 0, 0.03, 0.2, 0.03, 0.2, 0), M.PAINTED);
}

function smokeways(s: Solids) {
  const { plate, turned, pipe, halfPipe, rivet, within, nut } = s,
    { from, to, radius, floor, step } = smokebox,
    middle = kettle.axis,
    at = chimney.at;
  // The smokebox is sawn; its front, across the engine, is whole.
  within({ at: [0, middle, 0] }, () => {
    // Its top is open where the chimney goes through.
    for (const [a, b, wide] of [
      [from, at - 0.35, 0],
      [at - 0.35, at + 0.35, 0.35],
      [at + 0.35, to, 0],
    ]) {
      turned(drum(a, b, radius - 0.03, radius), M.SOOTY, {
        from: PI,
        to: 2 * PI - Math.asin(wide / radius),
        steps: 48,
      });
    }
    turned(drum(to - 0.05, to + 0.03, 0.8, radius + 0.03), M.SOOTY, { steps: 56 });
    const dish = (dx: number, most: number): Point[] =>
      Array.from({ length: 8 }, (_, k): Point => {
        const r = (most * k) / 7;
        return [to + 0.03 + dx + 0.15 * (1 - (r / 0.86) ** 2), r];
      });
    turned([...dish(0, 0.84), ...dish(0.03, 0.86).toReversed()], M.SOOTY, { steps: 48 });
    for (let k = 0; k < 16; k++) {
      const a = (2 * PI * (k + 0.5)) / 16;
      within(
        {
          at: [to + 0.05, 0.89 * Math.cos(a), 0.89 * Math.sin(a)],
          x: [0, -Math.cos(a), -Math.sin(a)],
          y: [1, 0, 0],
        },
        () => plate(oblong(-0.05, 0.09, -0.02, 0.04), -0.025, 0.025, M.STEEL),
      );
    }
    for (let k = 0; k < 30; k++) {
      const a = (2 * PI * k) / 30;
      rivet(
        [to + 0.03, (radius - 0.04) * Math.cos(a), (radius - 0.04) * Math.sin(a)],
        [1, 0, 0],
        0.014,
        M.SOOTY,
        5,
      );
    }
  });
  for (const [a, b, z] of [
    [step, at - 0.2, 0],
    // The exhaust pipe comes up through it.
    [at - 0.2, at + 0.34, -0.2],
    [at + 0.34, to, 0],
  ]) {
    plate(oblong(a, b, floor - 0.03, floor), -0.72, z, M.SOOTY);
  }
  plate(oblong(step, step + 0.03, bottom, floor - 0.03), -0.5, 0, M.SOOTY);
  // The plate that turns the smoke down before it may rise.
  plate(
    band(pairs(from + 0.42, 3.36, from + 0.42, 2.8, 15.0, 2.52, 15.28, 2.8), 0.012),
    -0.95,
    -0.3,
    M.FORGED,
  );
  // Chimney, with the bell that hangs from it.
  within({ at: [at, 0, 0], ...upright }, () => {
    const { bell, bellRadius, choke, chokeRadius, top, topRadius } = chimney;
    turned(
      pairs(
        bell,
        bellRadius,
        mix(bell, choke, 0.5),
        mix(bellRadius, chokeRadius, 0.68),
        choke,
        chokeRadius,
        top,
        topRadius,
        top,
        topRadius + 0.07,
        top - 0.05,
        topRadius + 0.075,
        top - 0.09,
        topRadius + 0.04,
        4.27,
        0.325,
        4.2,
        0.37,
        4.13,
        0.52,
        4.1,
        0.52,
        choke,
        chokeRadius + 0.03,
        mix(bell, choke, 0.5),
        mix(bellRadius, chokeRadius, 0.68) + 0.03,
        bell,
        bellRadius + 0.03,
      ),
      M.SOOTY,
      { ...farUp, steps: 36 },
    );
    turned(
      pairs(
        nozzle.foot,
        bores.exhaust,
        nozzle.y,
        nozzle.radius,
        nozzle.y,
        nozzle.radius + 0.03,
        2.27,
        0.2,
        2.2,
        0.2,
        2.2,
        0.17,
      ),
      M.CAST,
      { ...farUp, steps: 24 },
    );
    // Its bore, which shows the steam as the pipe's does.
    turned(
      pairs(
        nozzle.foot,
        bores.exhaust - 0.002,
        nozzle.y,
        nozzle.radius - 0.002,
        nozzle.y,
        nozzle.radius,
        nozzle.foot,
        bores.exhaust,
      ),
      M.SPENT,
      { ...farUp, steps: 24 },
    );
  });
  // Steam's way: from the dome through the regulator and the dry pipe to the header, down to the rear cylinders.
  const { ways, saddle } = locoSizes,
    [hx, hy] = ways.dry[3];
  halfPipe(bentWay('dry'), bores.dry, bores.dry + 0.02, M.STEEL, 12, M.LIVE);
  plate(oblong(hx - 0.2, hx + 0.24, hy - 0.3, hy + 0.12, 0.05), -0.9, 0, M.CAST, {
    holes: [oblong(hx - 0.16, hx + 0.2, hy - 0.26, hy + 0.08, 0.03)],
    back: false,
  });
  plate(oblong(hx - 0.18, hx + 0.22, hy - 0.28, hy + 0.1), -0.2, -0.17, M.LIVE);
  // Where one comes into a cylinder's casting, that goes on as its wall (model/loco-motion.ts).
  halfPipe(mouth('live').above, bores.live, bores.live + 0.022, M.PAINTED, 14, M.LIVE);
  within({ at: [9.5, 0, 0], ...upright }, () =>
    turned(
      pairs(4.34, 0.09, 4.42, 0.09, 4.42, 0.14, 4.45, 0.16, 4.45, 0.18, 4.37, 0.18, 4.34, 0.14),
      M.BRASS,
      { ...farUp, steps: 24 },
    ),
  );
  within({ group: G.ADMITS }, () => {
    plate(oblong(9.6, 9.67, 4.26, 4.42, 0.008, 2), -0.05, 0.012, M.STEEL, { bevel: 0.004 });
    pipe(triples(9.635, 4.03, -0.02, 9.635, 4.3, -0.02), 0.01, M.STEEL, 8);
  });
  pipe(triples(1.72, 4.03, -0.02, 9.66, 4.03, -0.02), 0.014, M.STEEL, 8);
  // The receiver, over the front unit's wheels from the rear cylinders to the front ones; the exhaust back to the nozzle.
  halfPipe(mouth('receiver').above, bores.receiver, bores.receiver + 0.022, M.PAINTED, 14, M.BETWEEN);
  halfPipe(
    [
      ...mouth('exhaust').above.filter(([x, y]) => x > at + 0.01 || y < nozzle.foot - 0.02),
      ways.exhaust.at(-1)!,
    ],
    bores.exhaust,
    bores.exhaust + 0.022,
    M.PAINTED,
    14,
    M.SPENT,
  );
  // With boost the rear's steam goes from the valve's chamber by a pipe of its own, between the frames, to the smokebox.
  pipe(
    bent(
      [
        [saddle.out, 1.2, rear.z - 0.05],
        [saddle.out, 1.11, rear.z - 0.05],
        [saddle.out, 1.11, 0.42],
        [13.9, 1.11, 0.42],
        [14.15, 2.1, 0.25],
      ],
      0.1,
      6,
    ),
    0.045,
    M.PAINTED,
    12,
  );
  // Joints: flanges with their bolts.
  const flange = (x: number, y: number, z: number, r: number) =>
    within({ at: [x, y, z] }, () => {
      turned(drum(-0.028, 0.028, r + 0.01, r + 0.075), M.CAST, { ...far, steps: 24 });
      for (let k = 0; k < 7; k++) {
        const a = PI + (PI * (k + 0.5)) / 7;
        nut([0.028, (r + 0.045) * Math.cos(a), (r + 0.045) * Math.sin(a)], [1, 0, 0], 0.014, M.STEEL);
      }
    });
  for (const x of [10.62, 10.7, 14.12, 14.2]) {
    flange(x, 1.61, 0.55, bores.receiver);
  }
  for (const x of [12.35, 12.43]) {
    flange(x, 2.31, rear.z, bores.live);
  }
  for (const x of [9.72, 9.8]) {
    flange(x, 2.02, rear.z, bores.live);
  }
}

function cab(s: Solids) {
  const { plate, turned, pipe, rivet, within } = s,
    { wall, roof: eaves, floor, half } = house,
    line = pairs(eaves[0], 4.2, eaves[0] + 0.04, 4.4, 0.4, house.top, 1.6, house.top, eaves[1], 4.37),
    high = (x: number) => {
      const k = Math.max(
        1,
        line.findIndex(([at]) => at >= x),
      );
      return mix(line[k - 1][1], line[k][1], (x - line[k - 1][0]) / (line[k][0] - line[k - 1][0]));
    },
    pane = oblong(0.42, 0.82, 2.95, 3.66, 0.05),
    other = oblong(0.88, 1.28, 2.95, 3.66, 0.05);
  // The far side with its window, a drip over it, seams; the walls before and behind; the bent roof.
  plate(
    [
      ...pairs(wall, 1.28, 1.32, 1.28, 1.9, 3.9),
      ...[1.9, 1.6, 0.4, wall].map((x): Point => [x, high(x) - 0.23]),
    ],
    -half - 0.012,
    -half,
    M.PAINTED,
    { holes: [pane, other] },
  );
  plate(oblong(0.38, 1.32, 2.91, 3.7, 0.05), -half, -half + 0.02, M.WOOD, {
    holes: [pane, other],
    bevel: 0.005,
  });
  plate(oblong(0.3, 1.4, 2.8, 2.86), -half, -half + 0.16, M.WOOD, { bevel: 0.01 });
  for (const [x0, x1, y0, y1] of [
    [wall, 1.75, 2.5, 2.55],
    [wall + 0.02, wall + 0.07, 1.85, 4.2],
    [1.42, 1.47, 1.85, 4.2],
  ] as const) {
    plate(oblong(x0, x1, y0, y1), -half, -half + 0.012, M.PAINTED);
  }
  for (let y = 1.95; y < 4.15; y += 0.09) {
    for (const x of [wall + 0.045, 1.445]) {
      rivet([x, y, -half + 0.012], [0, 0, 1], 0.011, M.PAINTED, 5);
    }
  }
  within({ at: [wall, 0, 0], ...across }, () =>
    plate(
      pairs(-half, 1.8, -0.75, 1.8, -0.75, 4.1, 0, 4.1, 0, high(wall) - 0.01, -half, high(wall) - 0.23),
      -0.007,
      0.007,
      M.PAINTED,
    ),
  );
  within({ at: [1.86, 0, 0], ...across }, () =>
    plate(
      [
        ...pairs(-half, 1.3, -1.4, 1.3),
        ...round(0, 3, 1.38, 10, PI, PI / 2),
        ...pairs(0, high(1.86) - 0.01, -half, high(1.86) - 0.23),
      ],
      -0.007,
      0.007,
      M.PAINTED,
    ),
  );
  s.sheet(
    Array.from({ length: 9 }, (_, k) =>
      Array.from({ length: 25 }, (_, n): Place => {
        const x = mix(eaves[0], eaves[1], n / 24),
          z = (-(half + 0.09) * k) / 8;
        return [x, high(x) - 0.1 * z * z, z];
      }),
    ),
    M.PAINTED,
  );
  edge(s, line, M.PAINTED, 0.016);
  // Its hatch, open a hand's breadth.
  plate(oblong(0.62, 1.34, house.top + 0.05, house.top + 0.075), -0.85, -0.06, M.PAINTED, { bevel: 0.008 });
  for (const x of [0.68, 1.28]) {
    plate(oblong(x - 0.012, x + 0.012, house.top - 0.01, house.top + 0.05), -0.8, -0.1, M.PAINTED);
  }
  for (const x of [-0.4, 0.5, 1.4]) {
    within({ at: [x, 0, 0], ...across }, () =>
      plate(
        band(
          Array.from({ length: 7 }, (_, k): Point => [
            (-half * k) / 6,
            high(x) - 0.035 - 0.1 * ((half * k) / 6) ** 2,
          ]),
          0.05,
        ),
        -0.02,
        0.02,
        M.PAINTED,
      ),
    );
  }
  // Floor of boards, a seat, what carries them.
  for (let k = 0; k < 10; k++) {
    plate(oblong(-0.25, 1.12, floor - 0.05, floor), -0.15 * k - 0.148, -0.15 * k, M.WOOD, {
      bevel: k ? 0.003 : 0,
    });
  }
  plate(oblong(-0.2, 1.1, 1.7, 1.775), -half, -0.2, M.PAINTED);
  plate(oblong(0.3, 0.85, floor, 2.5, 0.02), -half + 0.05, -half + 0.5, M.PAINTED, { bevel: 0.01 });
  plate(oblong(0.26, 0.89, 2.5, 2.6, 0.04), -half + 0.03, -half + 0.54, M.WOOD, { bevel: 0.02 });
  plate(oblong(0.24, 0.32, 2.6, 3.05, 0.03), -half + 0.05, -half + 0.52, M.WOOD, { bevel: 0.02 });

  // ---- What the crew uses, on and before the boiler's back
  const facing = (x: number, y: number, z: number, r: number) =>
    within({ at: [x, y, z], x: [-0.55, 0, 0.83], y: [0, 1, 0] }, () => {
      turned(pairs(-0.05, 0, 0, 0, 0, r - 0.016, 0.012, r - 0.016, 0.014, r, -0.05, r), M.BRASS, {
        steps: 28,
      });
      turned(pairs(0, 0, 0.002, 0, 0.002, r - 0.015, 0, r - 0.015), M.DIAL, { steps: 28 });
    });
  within({ at: [...(hands.gauge as Point), -0.12], x: [0, 0, 1], y: [0, 1, 0] }, () => {
    turned(pairs(-0.06, 0, 0, 0, 0, 0.09, 0.014, 0.09, 0.016, 0.11, -0.06, 0.11), M.BRASS, { steps: 36 });
    turned(pairs(0, 0, 0.002, 0, 0.002, 0.092, 0, 0.092), M.DIAL, { steps: 36 });
  });
  within({ group: G.POINTS, at: [0, 0, -0.112] }, () =>
    plate(pairs(-0.02, -0.006, 0.075, -0.002, 0.075, 0.002, -0.02, 0.006), 0, 0.004, M.RUSTY),
  );
  facing(1.44, 3.36, -0.35, 0.09);
  facing(1.4, 3.6, -0.5, 0.09);
  facing(1.36, 3.34, -0.72, 0.075);
  pipe(
    bent(triples(1.47, 3.5, -0.15, 1.47, 3.3, -0.15, shellBack(3.2), 3.2, -0.15), 0.05),
    0.01,
    M.COPPER,
    7,
  );
  // A turret with its valves and the pipes that go down from it.
  pipe(triples(1.56, 3.98, -0.2, 1.56, 3.98, -0.95), 0.04, M.BRASS, 14);
  for (const z of [-0.3, -0.48, -0.66, -0.84]) {
    pipe(triples(1.56, 3.98, z, 1.42, 3.98, z), 0.013, M.BRASS, 8);
    within({ at: [1.41, 3.98, z] }, () =>
      turned(pairs(-0.012, 0.035, 0.008, 0.035, 0.008, 0.05, -0.012, 0.05), M.RED, { steps: 14 }),
    );
    pipe(
      bent(triples(1.56, 3.95, z, 1.5, 3.2, z - 0.05, 1.2, 2.2, z - 0.1, 1.12, 1.84, z - 0.1), 0.1, 4),
      0.012,
      M.COPPER,
      7,
    );
  }
  // The water's glass between its cocks.
  for (const y of kettle.glass) {
    pipe(triples(shellBack(y), y, -0.06, shellBack(3.68) - 0.12, y, -0.06), 0.016, M.BRASS, 10);
    within({ at: [shellBack(3.68) - 0.12, y, -0.06], ...upright }, () =>
      turned(pairs(-0.025, 0, 0.025, 0, 0.025, 0.026, -0.025, 0.026), M.BRASS, { steps: 12 }),
    );
  }
  within({ at: [shellBack(3.68) - 0.12, 0, -0.06], ...upright }, () =>
    turned(drum(kettle.glass[0], kettle.glass[1], 0.013, 0.015), M.GLASS, { from: 0, to: PI, steps: 10 }),
  );
  const lever = (group: number, z: number, long: number, thick_: number) =>
    within({ group, at: [0, 0, z] }, () => {
      plate(
        pairs(-0.03, -thick_, long * 0.75, -0.7 * thick_, long * 0.75, 0.7 * thick_, -0.03, thick_),
        -0.008,
        0.008,
        M.STEEL,
        { bevel: 0.002 },
      );
      pipe(triples(long * 0.72, 0, 0, long, 0, 0), 0.02, M.RED, 10);
    });
  lever(G.OPENS, -0.03, 0.6, 0.016);
  lever(G.SHIFTS, -0.42, 0.95, 0.024);
  lever(G.BRAKES, -0.27, 0.26, 0.012);
  // The reversing lever's sector, the brake's stand, the whistle's cord.
  plate(
    band(round(hands.lever[0], hands.lever[1], 0.52, 14, 0.62, PI - 0.62), 0.045),
    -0.4,
    -0.385,
    M.STEEL,
    { bevel: 0.003 },
  );
  plate(
    oblong(hands.lever[0] - 0.32, hands.lever[0] + 0.32, floor, floor + 0.07, 0.01, 2),
    -0.47,
    -0.37,
    M.CAST,
    { bevel: 0.008 },
  );
  pipe(triples(hands.brake[0], floor, -0.3, hands.brake[0], hands.brake[1], -0.3), 0.024, M.COPPER, 10);
  within({ at: [hands.brake[0], hands.brake[1], -0.3], ...upright }, () =>
    turned(pairs(-0.09, 0, 0.05, 0, 0.05, 0.04, 0.02, 0.07, -0.05, 0.07, -0.09, 0.03), M.BRASS, {
      steps: 18,
    }),
  );
  within({ group: G.CALLS, at: [0, 0, -0.05] }, () => {
    pipe(triples(0, 0, 0, 0, 0.36, 0), 0.005, M.WOOD, 5);
    pipe(triples(-0.07, 0, 0, 0.07, 0, 0), 0.016, M.RED, 10);
  });
  // The stoker: its screw lies open in a trough, a pipe takes the coal up to the door.
  const { y, from, to } = locoSizes.stoker;
  s.halfPipe(
    bent(triples(from, y, 0, to, y, 0, 0.72, 1.76, 0, shellBack(2.3) + 0.03, 2.33, 0), 0.2),
    0.105,
    0.13,
    M.FORGED,
    12,
    M.SOOTY,
  );
  for (const x of [-0.42, 0.24, 0.78]) {
    within({ at: [x, x > 0.5 ? 1.8 : y, 0] }, () =>
      turned(drum(-0.025, 0.025, 0.128, 0.17), M.CAST, { ...far, steps: 16 }),
    );
  }
  within({ group: G.FEEDS }, () => {
    pipe(triples(from, 0, 0, to, 0, 0), 0.02, M.STEEL, 8);
    const turns = Math.round((to - from) / 0.2);
    s.sheet(
      Array.from({ length: 12 * turns + 1 }, (_, k) => {
        const a = (2 * PI * k) / 12;
        return [0.018, 0.092].map((r): Place => [
          from + (k / (12 * turns)) * (to - from),
          r * Math.cos(a),
          r * Math.sin(a),
        ]);
      }),
      M.STEEL,
    );
  });
}

/** Everything before the smokebox: pumps, bell, deck with its lamp, beam, coupler, rails and steps. */
function nose(s: Solids) {
  const { plate, turned, pipe, within, nut } = s,
    { long } = locoSizes;
  for (const side of [-1, 1]) {
    // Air pumps, two columns each: steam above, air with its cooling ribs below.
    plate(oblong(15.45, 15.66, 2.62, 3.4, 0.03), 0.52 * side - 0.05, 0.52 * side + 0.05, M.CAST, {
      bevel: 0.01,
    });
    for (const z of [0.36, 0.7]) {
      within({ at: [15.87, 0, z * side], ...upright }, () => {
        turned(
          pairs(
            2.86,
            0,
            3.52,
            0,
            3.52,
            0.07,
            3.49,
            0.08,
            3.49,
            0.17,
            3.46,
            0.175,
            3.44,
            0.155,
            3.1,
            0.155,
            3.08,
            0.175,
            3.04,
            0.175,
            3.02,
            0.06,
            2.86,
            0.06,
          ),
          M.PAINTED,
          { steps: 28 },
        );
        turned(
          [
            [2.28, 0],
            [2.88, 0],
            [2.88, 0.18],
            [2.83, 0.18],
            ...Array.from({ length: 6 }, (_, k) =>
              pairs(
                2.8 - 0.075 * k,
                0.15,
                2.8 - 0.075 * k,
                0.185,
                2.775 - 0.075 * k,
                0.185,
                2.775 - 0.075 * k,
                0.15,
              ),
            ).flat(),
            [2.33, 0.18],
            [2.28, 0.17],
          ],
          M.CAST,
          { steps: 28 },
        );
        turned(pairs(3.52, 0, 3.66, 0, 3.66, 0.05, 3.52, 0.06), M.BRASS, { steps: 14 });
        // Bands on the lagging, bolts round the heads, the rods that hold both cylinders together.
        for (const y of [3.16, 3.38]) {
          turned(drum(y - 0.012, y + 0.012, 0.15, 0.163), M.STEEL, { steps: 28 });
        }
        for (let k = 0; k < 8; k++) {
          const a = (2 * PI * (k + 0.5)) / 8,
            [y, z_] = [0.15 * Math.cos(a), 0.15 * Math.sin(a)];
          nut([3.49, y, z_], [1, 0, 0], 0.017, M.STEEL);
          pipe(triples(2.86, y, z_, 3.06, y, z_), 0.011, M.STEEL, 6);
        }
      });
    }
    pipe(
      bent(triples(15.7, 3.62, 0.52 * side, 15.7, 3.95, 0.6 * side, 14.9, 4.0, 0.62 * side), 0.12),
      0.026,
      M.PAINTED,
      9,
    );
    pipe(
      bent(
        triples(
          15.95,
          2.32,
          0.7 * side,
          15.98,
          2.15,
          0.7 * side,
          16.3,
          1.9,
          0.72 * side,
          16.3,
          1.32,
          0.72 * side,
        ),
        0.12,
      ),
      0.03,
      M.PAINTED,
      9,
    );
    // Rail from the beam over the deck up to the smokebox, its posts.
    pipe(
      bent(
        triples(
          17.48,
          1.36,
          1.2 * side,
          17.48,
          2.1,
          1.2 * side,
          16.55,
          2.1,
          1.12 * side,
          15.75,
          2.75,
          0.98 * side,
          15.5,
          2.75,
          0.98 * side,
        ),
        0.08,
      ),
      0.017,
      M.STEEL,
      9,
    );
    pipe(triples(16.62, 1.36, 1.12 * side, 16.62, 2.1, 1.12 * side), 0.015, M.STEEL, 8);
    // Steps down from the beam.
    for (const x of [17.3, 17.56]) {
      within({ at: [x, 0, 1.28 * side] }, () =>
        plate(oblong(-0.012, 0.012, 0.3, 0.9), -0.03, 0.03, M.PAINTED),
      );
    }
    for (const y of [0.32, 0.6]) {
      plate(oblong(17.27, 17.6, y, y + 0.025), 1.2 * side - 0.12, 1.2 * side + 0.12, M.PAINTED, {
        bevel: 0.004,
      });
    }
    pipe(
      bent(
        triples(
          17.62,
          0.95,
          0.42 * side,
          17.78,
          0.92,
          0.42 * side,
          17.82,
          0.6,
          0.42 * side,
          17.76,
          0.42,
          0.42 * side,
        ),
        0.1,
      ),
      0.026,
      M.SOOTY,
      9,
    );
  }
  // On the smokebox door: a rail to hold on to, its two hinges; beside it the small lamps for the train's class.
  pipe(
    round(0, kettle.axis, 0.98, 20, 0.25 * PI, 0.75 * PI).map(([z, y]): Place => [smokebox.to + 0.14, y, z]),
    0.015,
    M.STEEL,
    8,
  );
  for (const y of [kettle.axis - 0.38, kettle.axis + 0.38]) {
    plate(oblong(smokebox.to + 0.04, smokebox.to + 0.19, y - 0.035, y + 0.035), -0.92, 0.2, M.SOOTY, {
      bevel: 0.01,
    });
  }
  for (const z of [-0.8, 0.8]) {
    plate(oblong(smokebox.to - 0.1, smokebox.to + 0.1, 3.76, 3.79), z - 0.06, z + 0.06, M.CAST);
    within({ at: [smokebox.to - 0.09, 3.88, z] }, () => {
      turned(pairs(0, 0, 0, 0.075, 0.19, 0.085, 0.19, 0), M.PAINTED, { steps: 20 });
      turned(pairs(0.19, 0, 0.215, 0, 0.205, 0.066, 0.19, 0.07), M.LAMP, { steps: 16 });
    });
  }
  // A chest for tools on the deck, the lever that opens the coupler along the beam, the brake's hose beside it.
  plate(oblong(16.98, 17.36, 1.34, 1.6, 0.012), 0.42, 1.0, M.PAINTED, { bevel: 0.01 });
  plate(oblong(16.96, 17.38, 1.6, 1.635, 0.01), 0.4, 1.02, M.PAINTED, { bevel: 0.008 });
  for (const x of [17.06, 17.28]) {
    plate(oblong(x - 0.016, x + 0.016, 1.52, 1.63), 1.0, 1.025, M.STEEL, { bevel: 0.003 });
  }
  pipe(bent(triples(17.68, 1.12, -1.3, 17.68, 1.12, 1.34, 17.7, 0.86, 1.36), 0.06), 0.016, M.STEEL, 8);
  // Bell in its yoke.
  within({ at: [15.72, 0, 0], ...upright }, () =>
    turned(pairs(3.98, 0, 3.98, 0.17, 4.0, 0.17, 4.05, 0.125, 4.17, 0.1, 4.24, 0.07, 4.26, 0), M.BRASS, {
      steps: 28,
    }),
  );
  within({ at: [15.72, 0, 0], ...across }, () =>
    plate(band(pairs(-0.24, 3.86, -0.22, 4.22, 0, 4.3, 0.22, 4.22, 0.24, 3.86), 0.035), -0.02, 0.02, M.CAST, {
      bevel: 0.005,
    }),
  );
  plate(oblong(15.42, 15.76, 3.84, 3.88), -0.28, 0.28, M.CAST);
  // Deck, beam, and the pilot's bars that end over the rail.
  plate(oblong(16.12, 17.56, 1.3, 1.34), -1.32, 1.32, M.PAINTED, { bevel: 0.014 });
  for (const z of [-1.3, 1.3]) {
    plate(oblong(16.12, 17.56, 1.2, 1.3), z - 0.012, z + 0.012, M.PAINTED);
  }
  plate(oblong(17.4, 17.62, 0.74, 1.3, 0.02), -1.38, 1.38, M.PAINTED, { bevel: 0.012 });
  for (let k = 0; k <= 16; k++) {
    const z = 1.28 * (k / 8 - 1),
      ahead = 0.42 * (1 - Math.abs(z) / 1.35);
    within({ at: [0, 0, z] }, () =>
      plate(
        pairs(17.6, 0.8, 17.58, 0.7, 17.66 + ahead, 0.16, 17.72 + ahead, 0.16, 17.66, 0.8),
        -0.022,
        0.022,
        M.PAINTED,
        { bevel: 0.004 },
      ),
    );
  }
  for (const y of [0.17, 0.72]) {
    const ahead = y < 0.5 ? 0.42 : 0.05;
    s.swept(
      triples(17.68, y, -1.3, 17.69 + ahead, y, 0, 17.68, y, 1.3),
      oblong(-0.03, 0.03, -0.03, 0.03),
      M.PAINTED,
    );
  }
  // The coupler's jaw, seen from above in this frame.
  within({ at: [long, 0.76, 0], x: [1, 0, 0], y: [0, 0, -1] }, () => {
    plate(
      pairs(
        -0.62,
        -0.09,
        -0.24,
        -0.09,
        -0.16,
        -0.2,
        -0.02,
        -0.2,
        0,
        -0.13,
        -0.09,
        -0.07,
        -0.1,
        0.02,
        -0.03,
        0.06,
        -0.02,
        0.15,
        -0.14,
        0.2,
        -0.24,
        0.13,
        -0.62,
        0.09,
      ),
      0,
      0.25,
      M.RUSTY,
      { bevel: 0.02 },
    );
  });
  pipe(triples(long - 0.09, 0.7, 0.12, long - 0.09, 1.07, 0.12), 0.03, M.STEEL, 10);
  // The lamp on its foot.
  plate(oblong(16.62, 16.92, 1.34, 1.42, 0.01), -0.14, 0.14, M.CAST, { bevel: 0.01 });
  within({ at: [16.55, 1.64, 0] }, () => {
    turned(
      pairs(0, 0, 0.02, 0.13, 0.08, 0.19, 0.4, 0.205, 0.46, 0.215, 0.46, 0.18, 0.4, 0.17, 0.4, 0),
      M.PAINTED,
      { steps: 28 },
    );
    turned(pairs(0.4, 0, 0.44, 0, 0.42, 0.178, 0.4, 0.178), M.LAMP, { steps: 24 });
    turned(drum(0.44, 0.475, 0.175, 0.222), M.BRASS, { steps: 28 });
  });
  for (let k = 0; k < 9; k++) {
    nut([17.62, 0.8 + 0.42 * (k % 2), -1.2 + 0.3 * k], [1, 0, 0], 0.022, M.PAINTED);
  }
}

/** Coal alight on the grate. Its own group sinks as it burns away. */
export function fire(s: Solids) {
  const { lump, random, within } = s;
  within({ group: G.BURNS }, () => {
    for (let k = 0; k < 760; k++) {
      const x = firebox.back + 0.09 + (firebox.front - firebox.back - 0.13) * random(),
        before = k < 430,
        size = 0.03 + 0.035 * random(),
        z = before ? -0.02 - 0.07 * random() : -0.1 - 1.05 * random(),
        up = before ? random() : 0.8 + 0.2 * random();
      lump([x, grate(x) - 0.02 + 0.2 * up, z - size * 0.5], size * 1.25, M.EMBER);
    }
  });
}

export function body(s: Solids) {
  s.within({ cut: 0 }, () => {
    boiler(s);
    smokeways(s);
    cab(s);
  });
  nose(s);
}
