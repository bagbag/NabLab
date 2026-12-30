import { townHouses, townLamps } from './plant-town';
import { assemblies as nodes } from './reactor-nodes';
import { createSolids, oblong, round, type Place, type Point, type Solids } from './solid-shapes';

/**
 * A pressurised water reactor and what it drives, as solid parts in metres: x to the right, y up from the lowest place of
 * the reactor vessel, z toward the eye, 0 in the vessel's axis. A general textbook design in true proportions; what is
 * nearer together than in a real plant, or coarser, says so.
 *
 * The vessel is opened by a wedge toward the eye, the buildings and most machines along an upright plane.
 */
export const plantMaterials = [
  'CONCRETE',
  'CONCRETE_CUT',
  'FLOOR',
  'LINER',
  'STEEL',
  'STAINLESS',
  'FORGED',
  'SAWN',
  'CLADDING',
  'HOOD',
  'HOOD_IN',
  'BLADE',
  'ROTOR',
  'COPPER',
  'CORE_IRON',
  'BEAM',
  'RAIL',
  'GRATING',
  'DOOR',
  'FUEL',
  'GRID',
  'NOZZLE',
  'ABSORBER',
  'DRIVE',
  'COIL',
  'TUBE',
  'WINDOW',
  'LAMP',
  'EARTH',
  'CERAMIC',
  'SECONDARY',
  'CRANE',
  'TOWN',
] as const;
const M = Object.fromEntries(plantMaterials.map((name, k) => [name, k])) as Record<
  (typeof plantMaterials)[number],
  number
>;
const { PI, cos, sin, sqrt } = Math,
  upright = { x: [0, 1, 0] as Place, y: [1, 0, 0] as Place },
  /** The half of an upright turned piece behind its axis. */
  behind = { from: 0, to: PI },
  /** The half of a lying turned piece behind its axis. */
  back = { from: PI, to: 2 * PI };

// ---- The vessel and its core
/** Side by side in a real core with a millimetre between them; here a finger's width, so that each is seen as one. */
export const fuel = {
  pitch: 0.226,
  wide: 0.214,
  across: 15,
  bottom: 3,
  top: 7.06,
  /** Where the fuel itself begins and ends. */
  from: 3.2,
  to: 6.86,
  /** The core stands askew to the eye, so that each assembly shows two sides. */
  askew: 0.62,
} as const;
export const vessel = {
  inner: 2.2,
  wall: 0.22,
  round: 2.36,
  flange: 10.4,
  top: 12.95,
  /** Its opening, to both sides of the way to the eye. */
  open: 1.24,
} as const;
const [turnSin, turnCos] = [sin(fuel.askew), cos(fuel.askew)];
/** The assemblies in the order of the calculation, with their places here. */
export const assemblies = nodes.map(({ x: i, y: j, group }) => {
  const [u, v] = [i, j].map((n) => (n - 7) * fuel.pitch);
  return { i, j, group, x: u * turnCos + v * turnSin, z: v * turnCos - u * turnSin };
});
/** Those that are shown: a part of the near side is left out, in steps, so that one sees into the middle. */
export const shownAssemblies = assemblies.filter(({ i, j }) => !(i <= 6 && j >= 9));
export const clusters = shownAssemblies.filter((one) => one.group >= 0);
const guided = clusters.filter(({ z }) => z < -0.35);

/** Where the copies of a group stand: x, y, z and how far each is turned about the upright; for rods their group instead. */
export const plantGroups = {
  FIXED: [[0, 0, 0, 0]],
  ASSEMBLIES: shownAssemblies.map(({ x, z }) => [x, fuel.bottom, z, fuel.askew]),
  CLUSTERS: clusters.map((one) => [one.x, fuel.top, one.z, one.group]),
  GUIDES: guided.map(({ x, z }) => [x, fuel.top + 0.12, z, fuel.askew]),
  DRIVES: clusters.map(({ x, z }) => [x, vessel.top - 0.2, z, 0]),
  SPINS: [[0, 0, 0, 0]],
  LAMPS: townLamps,
} as const satisfies Record<string, readonly (readonly number[])[]>;
type Group = keyof typeof plantGroups;
const names = Object.keys(plantGroups) as Group[],
  G = Object.fromEntries(names.map((name, k) => [name, k])) as Record<Group, number>;

const ringOf = (low: number, high: number, inner: number, outer: number): Point[] => [
    [low, inner],
    [high, inner],
    [high, outer],
    [low, outer],
  ],
  arc = (middle: number, r: number, squash: number, from: number, to: number, steps = 12): Point[] =>
    Array.from({ length: steps + 1 }, (_, k) => {
      const a = from + ((to - from) * k) / steps;
      return [middle + squash * r * sin(a), r * cos(a)];
    }),
  /** From here to there round the back of the vessel, its opening toward the eye. */
  wedge = (open: number) => ({ from: -PI / 2 + open, to: 1.5 * PI - open });

/** A handrail along a path of corners at floor height. */
function handrail(s: Solids, path: readonly Place[], high = 1.1) {
  for (const y of [high, high / 2]) {
    s.pipe(
      path.map(([x, floor, z]): Place => [x, floor + y, z]),
      y === high ? 0.028 : 0.02,
      M.RAIL,
      6,
    );
  }
  for (let k = 0; k + 1 < path.length; k++) {
    const [a, b] = [path[k], path[k + 1]],
      long = Math.hypot(b[0] - a[0], b[2] - a[2]),
      count = Math.max(1, Math.round(long / 1.4));
    for (let n = 0; n <= count; n++) {
      const [x, y, z] = [0, 1, 2].map((c) => a[c] + ((b[c] - a[c]) * n) / count);
      s.pipe(
        [
          [x, y, z],
          [x, y + high, z],
        ],
        0.024,
        M.RAIL,
        6,
      );
    }
  }
  s.swept(
    path.map(([x, y, z]): Place => [x, y + 0.08, z]),
    oblong(-0.006, 0.006, -0.07, 0.07),
    M.RAIL,
  );
}

function shells(s: Solids) {
  const { turned, within } = s,
    { inner, wall, round: low, flange, open } = vessel,
    outer = inner + wall;
  within({ ...upright }, () => {
    const sector = { ...wedge(open), steps: 72, ends: M.SAWN };
    turned(
      [
        ...arc(low, low, 1, -PI / 2, 0, 16),
        [low, outer],
        [7.5, outer],
        [7.75, outer + 0.1],
        [9.35, outer + 0.1],
        [9.75, outer + 0.32],
        [flange, outer + 0.32],
        [flange, inner],
        ...arc(low, inner, 1, 0, -PI / 2, 16),
      ],
      M.FORGED,
      sector,
    );
    // Stainless steel inside.
    turned(
      [
        ...arc(low, inner, 1, -PI / 2, 0, 16),
        [flange, inner],
        [flange, inner - 0.02],
        ...arc(low, inner - 0.02, 1, 0, -PI / 2, 16),
      ],
      M.STAINLESS,
      sector,
    );
    // The head, bolted on.
    turned(
      [
        [flange + 0.015, inner],
        [flange + 0.015, outer + 0.32],
        [flange + 0.62, outer + 0.32],
        [flange + 0.78, outer + 0.05],
        ...arc(flange + 0.5, outer + 0.0, 0.85, 0.12, PI / 2, 14),
        ...arc(flange + 0.35, inner, 0.85, PI / 2, 0, 14),
      ],
      M.FORGED,
      sector,
    );
    // The barrel round the core, and the plates it stands on and is held down by.
    turned(ringOf(2.6, 9.55, 1.88, 1.93), M.STAINLESS, { ...wedge(open + 0.36), steps: 64, ends: M.SAWN });
    turned(ringOf(2.66, 2.98, 0, 1.86), M.STAINLESS, { steps: 72 });
    turned(ringOf(2.1, 2.22, 0, 1.25), M.STAINLESS, { steps: 48 });
    turned(ringOf(9.4, 9.72, 0, 1.86), M.STAINLESS, {
      ...behind,
      from: 0.24,
      to: PI - 0.24,
      steps: 48,
      ends: M.SAWN,
    });
  });
  for (let k = 0; k < 40; k++) {
    const ring = k < 14 ? 1.05 : 1.6,
      a = 2 * PI * (k < 14 ? k / 14 : (k - 14) / 26) + 0.1;
    s.pipe(
      [
        [ring * cos(a), k < 14 ? 1.2 : 1.5, ring * sin(a)],
        [ring * cos(a), 2.68, ring * sin(a)],
      ],
      0.045,
      M.STAINLESS,
      8,
    );
  }
  // Studs round the flange, where it is.
  for (let k = 0; k < 54; k++) {
    const a = (2 * PI * k) / 54,
      from = Math.abs(((a - PI / 2 + 3 * PI) % (2 * PI)) - PI);
    if (from > open + 0.03) {
      const [x, z] = [2.58 * cos(a), 2.58 * sin(a)];
      s.pipe(
        [
          [x, 9.85, z],
          [x, flange + 0.95, z],
        ],
        0.075,
        M.STEEL,
        10,
      );
      s.pipe(
        [
          [x, flange + 0.62, z],
          [x, flange + 0.82, z],
        ],
        0.125,
        M.STEEL,
        6,
      );
    }
  }
  // The upper plate lies on the assemblies; its near part is left out.
  const edge = sqrt(1.86 ** 2 - 0.3 ** 2),
    from = Math.atan2(0.3, edge);
  within({ at: [0, fuel.top + 0.02, 0], x: [1, 0, 0], y: [0, 0, -1] }, () =>
    s.plate(round(0, 0, 1.86, 40, from, PI - from), 0, 0.09, M.STAINLESS),
  );
}

/** One of them, drawn as often as there are: nozzles, spacer grids and two boxes whose rods the shader draws. */
function assembly(s: Solids) {
  const { plate, within } = s,
    half = fuel.wide / 2,
    lying = { x: [1, 0, 0] as Place, y: [0, 0, -1] as Place },
    { bottom, top } = fuel,
    layer = (from: number, to: number, r: number, material: number, bevel = 0, holes: Point[][] = []) =>
      within({ at: [0, from - bottom, 0], ...lying }, () =>
        plate(oblong(-r, r, -r, r), 0, to - from, material, { bevel, holes }),
      );
  within({ group: G.ASSEMBLIES }, () => {
    // Below: a plate on four feet.
    layer(bottom + 0.075, bottom + 0.1, half, M.NOZZLE);
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        within({ at: [x * (half - 0.022), 0, z * (half - 0.022)], ...lying }, () =>
          plate(oblong(-0.022, 0.022, -0.022, 0.022), 0, 0.075, M.NOZZLE),
        );
      }
    }
    layer(bottom + 0.1, 6.92, half - 0.004, M.FUEL);
    for (let k = 0; k < 8; k++) {
      const y = 3.16 + k * 0.522;
      layer(y, y + 0.055, half, M.GRID);
    }
    // Above: a frame with springs, open in the middle for the control rods.
    layer(6.95, 6.97, half - 0.004, M.NOZZLE);
    layer(6.97, top - 0.03, half - 0.006, M.NOZZLE, 0, [oblong(-0.085, 0.085, -0.085, 0.085)]);
    for (const [x, z] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      within({ at: [x * (half - 0.016), top - 0.03, z * (half - 0.016)], ...lying }, () =>
        plate(x ? oblong(-0.012, 0.012, -0.07, 0.07) : oblong(-0.07, 0.07, -0.012, 0.012), 0, 0.028, M.STEEL),
      );
    }
  });
}
/** Where the 24 rods of a cluster go down among the 17 by 17 places of an assembly. */
const fingers = [
  [2, 5],
  [2, 8],
  [2, 11],
  [3, 3],
  [3, 13],
  [5, 2],
  [5, 5],
  [5, 8],
  [5, 11],
  [5, 14],
  [8, 2],
  [8, 5],
  [8, 11],
  [8, 14],
  [11, 2],
  [11, 5],
  [11, 8],
  [11, 11],
  [11, 14],
  [13, 3],
  [13, 13],
  [14, 5],
  [14, 8],
  [14, 11],
].map(([i, j]): Point => [(i - 8) * 0.0126, (j - 8) * 0.0126]);
/** 0 lies on the assembly's top: how far a cluster is drawn out, the shader adds. */
function cluster(s: Solids) {
  const { pipe, within } = s;
  within({ group: G.CLUSTERS }, () => {
    for (const [x, z] of fingers) {
      pipe(
        [
          [x, -3.7, z],
          [x, 0.06, z],
        ],
        0.0055,
        M.ABSORBER,
        6,
      );
      // The spider's arms.
      pipe(
        [
          [0, 0.09, 0],
          [x, 0.06, z],
        ],
        0.007,
        M.STEEL,
        5,
      );
    }
    pipe(
      [
        [0, 0.02, 0],
        [0, 0.2, 0],
      ],
      0.026,
      M.STEEL,
      10,
    );
    pipe(
      [
        [0, 0.2, 0],
        [0, 6.2, 0],
      ],
      0.022,
      M.STEEL,
      8,
    );
  });
}
function guide(s: Solids) {
  const { plate, pipe, within } = s,
    lying = { x: [1, 0, 0] as Place, y: [0, 0, -1] as Place };
  within({ group: G.GUIDES }, () => {
    within(lying, () => plate(oblong(-0.095, 0.095, -0.095, 0.095, 0.02, 2), 0, 1.35, M.STAINLESS));
    within({ at: [0, 1.35, 0], ...lying }, () =>
      plate(oblong(-0.125, 0.125, -0.125, 0.125), 0, 0.05, M.STAINLESS),
    );
    pipe(
      [
        [0, 1.4, 0],
        [0, 2.25, 0],
      ],
      0.1,
      M.STAINLESS,
      14,
    );
  });
}
/** A drive on the head: its housing with three coils that hold and lift the shaft. */
function drive(s: Solids) {
  const { pipe, within } = s;
  within({ group: G.DRIVES }, () => {
    pipe(
      [
        [0, -1.0, 0],
        [0, 1.0, 0],
      ],
      0.055,
      M.STAINLESS,
      10,
    );
    for (const y of [1.0, 1.42, 1.84]) {
      pipe(
        [
          [0, y, 0],
          [0, y + 0.36, 0],
        ],
        0.13,
        M.COIL,
        12,
      );
    }
    pipe(
      [
        [0, 2.2, 0],
        [0, 5.3, 0],
      ],
      0.05,
      M.DRIVE,
      10,
    );
  });
}

// ---- The loop
const legs = 8.42,
  generator = { x: 10.6, z: -2.2, low: 9.1 },
  pumpAt = { x: 6.35, z: 1.25 };
const bend = (from: Place, over: Place, to: Place, steps = 8): Place[] =>
  Array.from({ length: steps + 1 }, (_, k) => {
    const t = k / steps;
    return [0, 1, 2].map(
      (c) => (1 - t) ** 2 * from[c] + 2 * t * (1 - t) * over[c] + t * t * to[c],
    ) as unknown as Place;
  });
function loop(s: Solids) {
  const { pipe, turned, within, plate } = s,
    aim = (x: number, z: number) => {
      const long = Math.hypot(x, z);
      return [x / long, z / long] as const;
    };
  // Stubs all round, two for each loop, so that it is seen where the others would go.
  for (const a of [PI * 0.93, PI * 1.07, PI * 1.38, PI * 1.62]) {
    const [x, z] = [cos(a), sin(a)];
    pipe(
      [
        [2.3 * x, legs, 2.3 * z],
        [7.4 * x, legs, 7.4 * z],
      ],
      0.46,
      M.CLADDING,
      24,
    );
    pipe(
      [
        [2.3 * x, legs, 2.3 * z],
        [3.0 * x, legs, 3.0 * z],
      ],
      0.56,
      M.FORGED,
      24,
    );
  }
  const [hx, hz] = aim(generator.x - 1.2, generator.z),
    [cx, cz] = aim(pumpAt.x, pumpAt.z);
  // Hot, to the steam generator.
  pipe(
    [
      [2.3 * hx, legs, 2.3 * hz],
      [8.1 * hx, legs, 8.1 * hz],
      ...bend([8.2 * hx, legs, 8.2 * hz], [9.4, legs, generator.z], [9.75, legs + 1.15, generator.z]),
    ],
    0.48,
    M.CLADDING,
    24,
  );
  // Cold, from the pump.
  pipe(
    [
      [2.3 * cx, legs, 2.3 * cz],
      [5.5 * cx, legs, 5.5 * cz],
    ],
    0.46,
    M.CLADDING,
    24,
  );
  for (const [x, z] of [
    [hx, hz],
    [cx, cz],
  ]) {
    pipe(
      [
        [2.3 * x, legs, 2.3 * z],
        [3.0 * x, legs, 3.0 * z],
      ],
      0.58,
      M.FORGED,
      24,
    );
  }
  // From the generator down, along and up into the pump.
  pipe(
    [
      [11.45, 8.0, generator.z],
      [11.45, 6.6, generator.z],
      ...bend([11.45, 6.4, generator.z], [11.4, 5.1, generator.z], [10.3, 5.1, generator.z + 0.7]),
      [7.7, 5.1, 0.55],
      ...bend([7.6, 5.1, 0.6], [pumpAt.x, 5.1, pumpAt.z], [pumpAt.x, 6.3, pumpAt.z]),
      [pumpAt.x, 7.4, pumpAt.z],
    ],
    0.5,
    M.CLADDING,
    24,
  );
  // Where it leaves the generator, opened as that is.
  within({ at: [11.45, 0, generator.z], ...upright, cut: generator.z }, () =>
    turned(ringOf(7.9, 9.45, 0.42, 0.6), M.FORGED, { ...behind, steps: 24 }),
  );
  // The pump: its casing, and the motor upright on it.
  within({ at: [pumpAt.x, 0, pumpAt.z], ...upright }, () => {
    turned(
      [
        [7.2, 0],
        [7.2, 0.55],
        [7.5, 0.95],
        [8.1, 1.12],
        [8.75, 1.05],
        [9.05, 0.8],
        [9.05, 1.0],
        [9.35, 1.0],
        [9.35, 0.55],
        [9.7, 0.5],
        [9.7, 0],
      ],
      M.FORGED,
      { steps: 40 },
    );
    turned(
      [
        [9.7, 0],
        [9.7, 0.85],
        [10.9, 0.85],
        [10.9, 1.05],
        [11.15, 1.12],
        [11.15, 1.02],
        [13.6, 1.02],
        [13.6, 1.16],
        [13.95, 1.16],
        [14.05, 0.75],
        [14.7, 0.7],
        [14.8, 0],
      ],
      M.HOOD,
      { steps: 40 },
    );
  });
  for (let k = 0; k < 20; k++) {
    const a = (2 * PI * k) / 20,
      [x, z] = [pumpAt.x + 0.92 * cos(a), pumpAt.z + 0.92 * sin(a)];
    pipe(
      [
        [x, 9.0, z],
        [x, 9.55, z],
      ],
      0.05,
      M.STEEL,
      6,
    );
    // Cooling ribs of the motor.
    within(
      { at: [pumpAt.x + 1.06 * cos(a), 11.2, pumpAt.z + 1.06 * sin(a)], ...upright, y: [cos(a), 0, sin(a)] },
      () => plate(oblong(0, 2.3, -0.07, 0.07), -0.012, 0.012, M.HOOD),
    );
  }
  for (const a of [0.6, 2.7, 4.7]) {
    pipe(
      [
        [pumpAt.x + 1.0 * cos(a), 7.7, pumpAt.z + 1.0 * sin(a)],
        [pumpAt.x + 1.5 * cos(a), 1, pumpAt.z + 1.5 * sin(a)],
      ],
      0.24,
      M.BEAM,
      16,
    );
    box(
      s,
      [pumpAt.x + 1.5 * cos(a) - 0.45, pumpAt.x + 1.5 * cos(a) + 0.45],
      [1, 1.12],
      [pumpAt.z + 1.5 * sin(a) - 0.45, pumpAt.z + 1.5 * sin(a) + 0.45],
      M.BEAM,
    );
  }

  steamGenerator(s);
}
/** 21 m high, opened along its axis: 5600 tubes in a real one, here 26 bends of thicker ones in three rows. */
function steamGenerator(s: Solids) {
  const { turned, within, pipe, plate } = s,
    { x, z, low } = generator;
  within({ at: [x, 0, z], ...upright, cut: z }, () => {
    const far = { ...behind, steps: 48 };
    turned(
      [
        ...arc(low + 1.62, 1.75, 0.92, -PI / 2, 0, 12),
        [low + 12.2, 1.75],
        [low + 14.0, 2.28],
        [low + 18.6, 2.28],
        ...arc(low + 18.7, 2.28, 0.95, 0.05, 1.42, 10),
        [low + 21.6, 0.42],
        [low + 21.6, 0.32],
        ...arc(low + 18.7, 2.18, 0.95, 1.42, 0, 10),
        [low + 14.05, 2.18],
        [low + 12.25, 1.65],
        [low + 1.62, 1.6],
        ...arc(low + 1.62, 1.58, 0.92, 0, -PI / 2, 12),
      ],
      M.HOOD_IN,
      far,
    );
    // The thick plate that all tubes are set in, and the shroud round them.
    turned(ringOf(low + 1.62, low + 2.2, 0, 1.62), M.FORGED, far);
    turned(ringOf(low + 2.6, low + 12.0, 1.46, 1.5), M.STAINLESS, far);
    // Above: what takes the drops out of the steam.
    turned(ringOf(low + 13.1, low + 13.25, 0, 1.75), M.STAINLESS, far);
    turned(ringOf(low + 16.6, low + 16.7, 0, 2.17), M.STAINLESS, far);
    for (let k = 0; k < 8; k++) {
      turned(ringOf(low + 3.2 + k * 0.98, low + 3.23 + k * 0.98, 0, 1.46), M.STEEL, far);
    }
  });
  within({ cut: z }, () => {
    // Between the hot and the cold side.
    plate(
      [
        [x - 0.04, low + 0.02],
        [x + 0.04, low + 0.02],
        [x + 0.04, low + 1.62],
        [x - 0.04, low + 1.62],
      ],
      z - 1.5,
      z,
      M.FORGED,
    );
  });
  for (const [row, deep] of [-0.03, -0.42, -0.85].entries()) {
    const widest = sqrt(1.42 ** 2 - deep ** 2),
      count = row ? 14 : 26;
    for (let k = 0; k < count; k++) {
      const r = 0.1 + ((widest - 0.1) * (k + (row % 2) / 2)) / (count - (row ? 0.5 : 1)),
        shoulder = low + 10.35;
      if (r < widest + 0.001) {
        pipe(
          [
            [x - r, low + 2.2, z + deep],
            [x - r, shoulder, z + deep],
            ...Array.from({ length: 13 }, (_, n): Place => {
              const a = PI - (PI * (n + 0.5)) / 13;
              return [x + r * cos(a), shoulder + r * sin(a), z + deep];
            }),
            [x + r, shoulder, z + deep],
            [x + r, low + 2.2, z + deep],
          ],
          0.017,
          M.TUBE,
          6,
          false,
        );
      }
    }
  }
  for (let k = 0; k < 9; k++) {
    const a = (PI * ((k % 5) + 0.5)) / 5,
      r = k < 5 ? 1.45 : 0.75;
    within({ at: [x + r * cos(a), low + 13.25, z - 0.05 - r * sin(a) * 0.9], ...upright }, () =>
      turned(ringOf(0, 2.2, 0.0, 0.26), M.STAINLESS, { steps: 18 }),
    );
  }
  for (let k = 0; k < 24; k++) {
    // The drier's folded plates.
    const u = -1.95 + (3.9 * k) / 23;
    plate(
      oblong(x + u - 0.012, x + u + 0.012, low + 17.0, low + 18.7),
      z - sqrt(2.05 ** 2 - u * u),
      z - 0.05,
      M.STAINLESS,
    );
  }
  // It hangs in a ring and stands on four legs.
  for (const a of [0.5, 2.64, 3.7, 5.7]) {
    pipe(
      [
        [x + 1.55 * cos(a), low + 0.9, z + 1.55 * sin(a)],
        [x + 1.75 * cos(a), 1, z + 1.75 * sin(a)],
      ],
      0.2,
      M.BEAM,
      12,
    );
  }
}

// ---- The houses
export const hall = {
  left: 21.2,
  right: 84,
  floor: 14.2,
  ground: 2.6,
  front: 7.5,
  back: -20,
  eaves: 33,
  shaft: 15.7,
  axis: -4.5,
} as const;
const box = (s: Solids, x: Point, y: Point, z: Point, material: number, bevel = 0) =>
  s.plate(oblong(x[0], x[1], y[0], y[1]), z[0], z[1], material, { bevel });
function reactorHouse(s: Solids) {
  const { turned, within, pipe } = s,
    middle = 4.6,
    inner = 14.2;
  within({ cut: 0 }, () => {
    // The shield round the vessel, with room between them.
    within(upright, () => turned(ringOf(-2.2, 7.3, 2.95, 5.2), M.CONCRETE, { ...behind, steps: 48 }));
    // In its cut two of the bores in which counters hang that see the core's neutrons.
    for (const x of [-3.75, 3.75]) {
      within({ at: [x, 0, 0.012], ...upright }, () => {
        turned(ringOf(1.6, 7.3, 0.09, 0.125), M.STEEL, { ...behind, steps: 12 });
        turned(ringOf(1.6, 7.3, 0.085, 0.088), M.ABSORBER, { ...behind, steps: 12 });
      });
      pipe(
        [
          [x, 3.3, 0.02],
          [x, 4.7, 0.02],
        ],
        0.06,
        M.STAINLESS,
        12,
      );
      pipe(
        [
          [x, 5.3, 0.02],
          [x, 6.7, 0.02],
        ],
        0.06,
        M.STAINLESS,
        12,
      );
      pipe(
        [
          [x, 1.8, 0.02],
          [x, 8.1, 0.02],
        ],
        0.014,
        M.COPPER,
        6,
      );
    }
    // Its floors to both sides.
    box(s, [-9.6, -5.2], [-2.2, 7.3], [-14, 0], M.CONCRETE);
    box(s, [5.2, 18.8], [-0.2, 1], [-14, 0], M.CONCRETE);
    // Under it all.
    box(s, [-12.0, 21.2], [-5.4, -2.2], [-15, 0], M.CONCRETE);
    box(s, [5.2, 21.2], [-2.2, -0.2], [-15, 0], M.CONCRETE);
    // The house: a wall and a dome.
    within({ at: [middle, 0, 0], ...upright }, () => {
      turned(
        [
          [-2.2, inner],
          [27, inner],
          ...arc(27, inner, 0.82, 0.05, PI / 2, 24),
          ...arc(27, inner + 1.05, 0.85, PI / 2, 0, 24),
          [-2.2, inner + 1.05],
        ],
        M.LINER,
        { ...behind, steps: 72 },
      );
    });
  });
  // The far part of the shield stands higher, and so do the walls of the generator's room.
  box(s, [-9.6, 5.6], [7.3, 13.4], [-8.2, -7.2], M.CONCRETE);
  box(s, [5.6, 6.4], [1, 19], [-9, -4.6], M.CONCRETE);
  box(s, [6.4, 16.5], [1, 19], [-9, -8.2], M.CONCRETE);
  // A door and what a man needs.
  box(s, [-7.2, -6.2], [7.3, 9.35], [-7.2, -7.14], M.DOOR);
  handrail(s, [
    [-9.4, 7.3, -0.12],
    [-5.3, 7.3, -0.12],
    ...round(0, 0, 3.12, 20, PI, 2 * PI).map(([x, z]): Place => [x, 7.3, z]),
  ]);
  handrail(s, [
    [-9.4, 13.4, -7.3],
    [5.5, 13.4, -7.3],
  ]);
  // A ladder.
  for (const x of [-4.95, -4.5]) {
    pipe(
      [
        [x, 7.3, -7.05],
        [x, 14.4, -7.05],
      ],
      0.03,
      M.RAIL,
      6,
    );
  }
  for (let y = 7.6; y < 13.6; y += 0.3) {
    pipe(
      [
        [-4.95, y, -7.05],
        [-4.5, y, -7.05],
      ],
      0.016,
      M.RAIL,
      5,
    );
  }
}

const shaft = {
  high: { from: 26.4, to: 31.4 },
  low: [34.6, 44.9, 55.2].map((from) => ({ from, to: from + 8.6 })),
  power: { from: 66.6, to: 77.4 },
  end: 81.2,
} as const;
/** The rows of blades of one flow, from its middle outward: place, foot and tip. */
const flow = (long: number, first: number, last: number, foot: number, rows_: number) =>
  Array.from({ length: rows_ }, (_, k) => {
    const t = k / (rows_ - 1);
    return {
      at: 0.45 + (long - 0.45) * t ** 1.05,
      foot: foot - 0.12 * t,
      tip: first + (last - first) * t ** 1.5,
    };
  });
const lowRows = flow(3.35, 1.35, 2.45, 1.05, 6),
  highRows = flow(2.0, 0.78, 1.0, 0.55, 7);
/** A row of blades about the shaft: curved plates, twisted from foot to tip. */
function blades(
  s: Solids,
  at: number,
  foot: number,
  tip: number,
  count: number,
  wide: number,
  lean: number,
  span = 2 * PI,
  from = 0,
) {
  const parts = 3;
  for (let k = 0; k < count; k++) {
    const a = from + (span * (k + 0.5)) / count,
      corner = (n: number, side: number): Place => {
        const r = foot + ((tip - foot) * n) / parts,
          twist = lean * (0.5 + (0.75 * n) / parts),
          w = wide * (1 - (0.25 * n) / parts),
          along = side * w * cos(twist),
          round_ = side * w * sin(twist) + 0.18 * w * (1 - 4 * side * side);
        return [at + along, r * cos(a) - round_ * sin(a), r * sin(a) + round_ * cos(a)];
      };
    for (let n = 0; n < parts; n++) {
      for (const [one, other] of [
        [-0.5, 0],
        [0, 0.5],
      ]) {
        const corners = [corner(n, one), corner(n, other), corner(n + 1, other), corner(n + 1, one)],
          u = corners[1].map((v, c) => v - corners[0][c]),
          v = corners[3].map((w, c) => w - corners[0][c]),
          looks: Place = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        s.leaf(corners, [looks, looks, looks, looks], M.BLADE);
      }
    }
  }
}
/** What turns: the shaft along x at y = z = 0. */
function rotor(s: Solids) {
  const { turned, within } = s,
    disc = (at: number, r: number, half: number): Point[] => ringOf(at - half, at + half, 0, r);
  within({ group: G.SPINS, at: [0, hall.shaft, hall.axis] }, () => {
    turned(ringOf(shaft.high.from - 1.3, shaft.end, 0, 0.3), M.ROTOR, { steps: 24 });
    const middle = (shaft.high.from + shaft.high.to) / 2;
    turned(ringOf(middle - 2.15, middle + 2.15, 0, 0.55), M.ROTOR, { steps: 32 });
    for (const side of [-1, 1]) {
      for (const { at, foot, tip } of highRows) {
        blades(s, middle + side * at, foot, tip, 44, 0.12, side * 0.9);
        turned(disc(middle + side * at, foot + 0.02, 0.07), M.ROTOR, { steps: 32 });
      }
    }
    for (const { from, to } of shaft.low.slice(0, 2)) {
      const m = (from + to) / 2;
      turned(
        [
          [m - 3.6, 0],
          [m - 3.6, 0.62],
          [m - 3.2, 0.88],
          [m + 3.2, 0.88],
          [m + 3.6, 0.62],
          [m + 3.6, 0],
        ],
        M.ROTOR,
        { steps: 40 },
      );
      for (const side of [-1, 1]) {
        lowRows.forEach(({ at, foot, tip }, k) => {
          blades(s, m + side * at, foot, tip, k > 3 ? 52 : 64, 0.2 + 0.035 * k, side * 1.05);
          turned(disc(m + side * at, foot + 0.02, 0.1 + 0.012 * k), M.ROTOR, { steps: 40 });
        });
      }
    }
    // Couplings.
    for (const x of [33.0, 44.05, 54.35, 65.2]) {
      turned(disc(x, 0.62, 0.24), M.STEEL, { steps: 28 });
    }
    // The generator's rotor: copper in its slots, a ring over each end.
    const { from, to } = shaft.power;
    turned(ringOf(from + 1.7, to - 1.7, 0, 0.86), M.ROTOR, { steps: 40 });
    for (let k = 0; k < 36; k++) {
      const a = (2 * PI * k) / 36;
      if (Math.abs(sin(a)) < 0.8) {
        within({ x: [1, 0, 0], y: [0, cos(a), sin(a)] }, () =>
          s.plate(oblong(from + 1.7, to - 1.7, 0.82, 0.885), -0.022, 0.022, M.COPPER),
        );
      }
    }
    for (const x of [from + 1.35, to - 1.35]) {
      turned(disc(x, 0.93, 0.36), M.STEEL, { steps: 40 });
    }
  });
}
function turbines(s: Solids) {
  const { turned, within, pipe } = s,
    y = hall.shaft,
    z = hall.axis,
    deck = hall.floor,
    farHalf = { ...back, steps: 36 };
  within({ at: [0, y, z], cut: z }, () => {
    // High pressure: thick walls.
    const { from, to } = shaft.high,
      middle = (from + to) / 2;
    turned(
      [
        [from, 0.42],
        [from + 0.35, 0.42],
        [from + 0.5, 1.02],
        [middle - 0.4, 0.82],
        [middle - 0.3, 1.2],
        [middle + 0.3, 1.2],
        [middle + 0.4, 0.82],
        [to - 0.5, 1.02],
        [to - 0.35, 0.42],
        [to, 0.42],
        [to, 1.05],
        [to - 0.6, 1.62],
        [middle, 1.72],
        [from + 0.6, 1.62],
        [from, 1.05],
      ],
      M.HOOD,
      farHalf,
    );
    // Low pressure: an inner casing with the standing blades, in a hood that leads the steam down.
    for (const [n, low] of shaft.low.entries()) {
      const m = (low.from + low.to) / 2;
      if (n < 2) {
        for (const side of [-1, 1]) {
          const line = lowRows.map(({ at, tip }): Point => [m + side * at, tip + 0.05]);
          turned(
            [
              [m + side * 0.16, 1.45],
              ...line,
              [m + side * 3.9, 2.62],
              [m + side * 3.9, 2.74],
              [m + side * 2.6, 2.6],
              [m + side * 0.16, 2.45],
            ],
            M.HOOD_IN,
            farHalf,
          );
          lowRows
            .slice(1)
            .forEach(({ at, foot, tip }) =>
              blades(s, m + side * (at - 0.29), foot - 0.02, tip, 30, 0.2, -side * 0.8, PI, PI),
            );
        }
      }
    }
  });
  for (const [n, low] of shaft.low.entries()) {
    hood(s, low.from, low.to, n < 2);
    condenser(s, low.from, low.to, n === 0);
  }
  // The generator, opened likewise: iron, windings, and a stout housing round them.
  within({ at: [0, y, z], cut: z }, () => {
    const { from, to } = shaft.power;
    turned(ringOf(from + 1.9, to - 1.9, 0.98, 1.72), M.CORE_IRON, farHalf);
    turned(
      [
        [from, 0.5],
        [from + 0.25, 0.5],
        [from + 0.25, 2.0],
        [to - 0.25, 2.0],
        [to - 0.25, 0.5],
        [to, 0.5],
        [to, 2.18],
        [from, 2.18],
      ],
      M.HOOD,
      farHalf,
    );
    for (const x of [from + 2.6, from + 4.2, from + 5.8, from + 7.4]) {
      turned(ringOf(x, x + 0.08, 1.72, 2.0), M.HOOD_IN, farHalf);
    }
  });
  within({ at: [0, y, z] }, () => {
    const { from, to } = shaft.power;
    // Bars that leave the iron and lean over to their partners.
    for (const [x, side] of [
      [from + 1.9, -1],
      [to - 1.9, 1],
    ]) {
      for (let k = 0; k < 24; k++) {
        const a = PI + (PI * (k + 0.5)) / 24;
        for (const [r, lean] of [
          [1.12, 0.42],
          [1.3, -0.42],
        ]) {
          pipe(
            [0, 0.35, 0.7, 1].map((t): Place => {
              const b = Math.min(2 * PI - 0.03, Math.max(PI + 0.03, a + lean * t)),
                far = r + 0.32 * t;
              return [x + side * 1.15 * t, far * cos(b), far * sin(b)];
            }),
            0.034,
            M.COPPER,
            5,
          );
        }
      }
      turned(ringOf(x + side * 1.12 - 0.05, x + side * 1.12 + 0.05, 1.4, 1.68), M.COPPER, farHalf);
    }
    // The exciter, closed.
    turned(
      [
        [78.4, 0],
        [78.4, 0.95],
        [78.6, 1.05],
        [80.9, 1.05],
        [81.1, 0.95],
        [81.1, 0],
      ],
      M.HOOD,
      { steps: 40 },
    );
  });
  // Bearings on their feet.
  for (const x of [25.6, 32.3, 33.8, 43.7, 54.05, 64.7, 65.85, 77.95]) {
    within({ at: [x, y, z] }, () => turned(ringOf(-0.26, 0.26, 0.31, 0.72), M.HOOD, { steps: 28 }));
    box(s, [x - 0.3, x + 0.3], [deck, y - 0.35], [z - 0.85, z + 0.85], M.HOOD, 0.02);
  }
  box(s, [66.4, 77.6], [deck, y - 2.05], [z - 1.7, z + 0.2], M.CONCRETE, 0.03);
  box(s, [78.3, 81.2], [deck, y - 0.9], [z - 0.8, z + 0.8], M.CONCRETE, 0.03);
  // Steam from the generator over to the high pressure end, and over the top from there on.
  const high = (shaft.high.from + shaft.high.to) / 2,
    sg = generator.low + 21.6;
  pipe(
    [
      [generator.x, sg, generator.z],
      ...bend(
        [generator.x, sg + 0.5, generator.z],
        [generator.x, sg + 1.9, generator.z],
        [generator.x + 1.6, sg + 1.9, generator.z],
      ),
      ...bend(
        [19.2, sg + 1.9, generator.z],
        [20.5, sg + 1.9, generator.z],
        [20.5, sg + 0.4, generator.z - 0.4],
      ),
      ...bend([20.5, 23.4, z - 0.8], [20.5, 22, z - 1], [21.9, 22, z - 1]),
      ...bend([high - 1.4, 22, z - 1], [high, 22, z - 1], [high, 20.6, z - 0.7]),
      [high, y + 1.6, z - 0.4],
    ],
    0.42,
    M.CLADDING,
    22,
  );
  // Two long vessels behind that dry the steam and warm it again, and the wide pipes from them into the hoods.
  within({ at: [0, deck + 2.9, -13] }, () =>
    turned(
      [
        ...arc(35, 2.0, 0.5, -PI / 2, 0, 8).map(([a, b]): Point => [a, b]),
        ...arc(62.5, 2.0, 0.5, 0, PI / 2, 8),
      ],
      M.CLADDING,
      { steps: 40 },
    ),
  );
  for (const x of [38, 46, 54, 60]) {
    box(s, [x - 0.3, x + 0.3], [deck, deck + 1.6], [-14.6, -11.4], M.BEAM);
  }
  for (const low of shaft.low) {
    const m = (low.from + low.to) / 2;
    pipe(
      [
        [m, deck + 4.6, -13],
        [m, 22.6, -13],
        ...bend([m, 22.9, -13], [m, 24.6, -13], [m, 24.6, -11.4]),
        ...bend([m, 24.6, z - 1.7], [m, 24.6, z], [m, 22.9, z]),
        [m, y + 3.8, z],
      ],
      0.72,
      M.CLADDING,
      28,
    );
  }
}
/** The hood of a low pressure turbine: a half barrel on straight sides. Opened, its near half is gone. */
function hood(s: Solids, from: number, to: number, opened: boolean) {
  const { plate, within } = s,
    r = 3.55,
    y = hall.shaft,
    deck = hall.floor,
    outline = (k: number): Point[] => [
      [-k, deck - y],
      ...(opened ? ([[0, deck - y]] as Point[]) : ([[k, deck - y]] as Point[])),
      ...(opened ? round(0, 0, k, 14, PI / 2, PI) : round(0, 0, k, 28, 0, PI)),
    ],
    across = { x: [0, 0, 1] as Place, y: [0, 1, 0] as Place };
  // Across the shaft: outlines of (toward the eye, up), swept from left to right.
  within({ at: [0, y, hall.axis], cut: hall.axis }, () => {
    const skin = [
      ...round(0, 0, r, 20, opened ? PI / 2 : 0, PI),
      ...round(0, 0, r - 0.09, 20, PI, opened ? PI / 2 : 0),
    ];
    within({ at: [to, 0, 0], ...across }, () => {
      // x across, y up, so z runs to the left.
      plate(skin, 0, to - from, M.HOOD);
      plate(
        [
          [-r, deck - y],
          [-r + 0.09, deck - y],
          [-r + 0.09, 0],
          [-r, 0],
        ],
        0,
        to - from,
        M.HOOD,
      );
      if (!opened) {
        plate(oblong(r - 0.09, r, deck - y, 0), 0, to - from, M.HOOD);
      }
      for (const at of [0, to - from - 0.09]) {
        plate(outline(r - 0.02), at, at + 0.09, M.HOOD, {
          holes: [],
        });
      }
      // Ribs.
      for (let k = 1; k < 5; k++) {
        const at = ((to - from) * k) / 5;
        plate(
          [
            ...round(0, 0, r + 0.12, 20, opened ? PI / 2 : 0, PI),
            ...round(0, 0, r - 0.02, 20, PI, opened ? PI / 2 : 0),
          ],
          at - 0.05,
          at + 0.05,
          M.HOOD,
        );
      }
    });
  });
}
/** Under each low pressure turbine; one is opened and shows the ends of its tubes' rows. */
function condenser(s: Solids, from: number, to: number, opened: boolean) {
  const { plate, pipe } = s,
    z = hall.axis,
    [low, high] = [hall.ground + 0.6, hall.floor - 0.9],
    deep = z - 3.4,
    near = z + 2.6;
  if (!opened) {
    plate(oblong(from, to, low, high - 1.6), deep, near, M.HOOD, { bevel: 0.05 });
    plate(oblong(from + 0.5, to - 0.5, high - 1.6, high + 0.9), deep + 0.3, near - 0.5, M.HOOD);
    for (let k = 1; k < 6; k++) {
      const x = from + ((to - from) * k) / 6;
      plate(oblong(x - 0.06, x + 0.06, low, high - 1.6), near, near + 0.18, M.HOOD);
    }
    for (const x of [from + 2.1, to - 2.1]) {
      pipe(
        [
          [x, low + 1.7, near],
          [x, low + 1.7, near + 1.6],
          [x, low - 0.6, near + 2.2],
        ],
        0.75,
        M.HOOD,
        24,
      );
    }
    return;
  }
  s.within({ cut: z }, () => {
    plate(oblong(from, to, low, high + 0.9), deep, z, M.HOOD, {
      holes: [oblong(from + 0.1, to - 0.1, low + 0.1, high + 0.89)],
      back: false,
    });
    plate(oblong(from, to, low, high + 0.9), deep - 0.08, deep, M.HOOD_IN);
  });
  for (const m of [from + (to - from) * 0.27, from + (to - from) * 0.73]) {
    for (let j = 0; j < 15; j++) {
      for (let i = 0; i < 9; i++) {
        const x = m + (i - 4 + (j % 2) / 2 - 0.25) * 0.36,
          y = low + 1.1 + j * 0.36,
          // A bundle narrower at its top.
          fits = Math.abs(x - m) < 1.75 - 0.75 * (j / 14) ** 2;
        if (fits) {
          pipe(
            [
              [x, y, deep],
              [x, y, z - 0.05],
            ],
            0.1,
            M.TUBE,
            10,
          );
        }
      }
    }
  }
}

function turbineHall(s: Solids) {
  const { pipe } = s,
    { left, right, floor, ground, front, back: far, eaves, axis } = hall,
    columns = Array.from({ length: 8 }, (_, k) => left + 1.2 + (k * (right - left - 2.4)) / 7);
  // The ground it stands on, sawn in front.
  box(s, [left, right + 30], [ground - 1.4, ground], [far - 1, front], M.CONCRETE);
  box(s, [left - 0.02, 1400], [ground - 48, ground - 1.4], [-60, front - 0.6], M.EARTH);
  box(s, [-900, -12], [ground - 48, ground - 0.1], [-60, 70], M.EARTH);
  box(s, [-12, left], [ground - 48, -5.4], [-60, -0.02], M.EARTH);
  // Filled up round the reactor's house.
  s.within({ at: [4.6, 0, -0.02], ...upright }, () =>
    s.turned(ringOf(-5.4, ground - 0.1, 15.26, 27), M.EARTH, { ...behind, steps: 40 }),
  );
  // Fields behind the houses.
  box(s, [-900, 1400], [ground - 1.5, ground - 0.12], [-1500, -20.6], M.EARTH);
  // The deck with openings for what goes down.
  box(s, [left, 34.3], [floor - 0.9, floor], [far, front - 3.5], M.FLOOR);
  for (const [k, low] of shaft.low.entries()) {
    const next = shaft.low[k + 1]?.from ?? right - 0.4;
    box(s, [low.from, low.to], [floor - 0.9, floor], [far, axis - 3.6], M.FLOOR);
    if (k) {
      box(s, [low.from, low.to], [floor - 0.9, floor], [axis + 3.6, front - 3.5], M.FLOOR);
    }
    box(s, [low.to, next], [floor - 0.9, floor], [far, front - 3.5], M.FLOOR);
  }
  handrail(s, [
    [left + 0.4, floor, front - 3.6],
    [34.2, floor, front - 3.6],
  ]);
  handrail(s, [
    [shaft.low[0].to + 0.1, floor, front - 3.6],
    [right - 0.5, floor, front - 3.6],
  ]);
  // Stairs from the ground up to it, in two flights.
  for (const [n, [a, b]] of [
    [66, 73.4],
    [73.4, 66],
  ].entries()) {
    const low = ground + (n * (floor - ground)) / 2,
      high = low + (floor - ground) / 2,
      z = front - 2.6 + n * 1.3,
      steps = 29;
    for (const side of [-0.55, 0.55]) {
      const flight = [
        [a, low, z + side],
        [b, high, z + side],
      ] as const;
      s.swept(flight, oblong(-0.03, 0.03, -0.14, 0.14), M.BEAM);
      for (const up of [0.55, 1.1]) {
        s.pipe(
          flight.map(([x, y, w]): Place => [x, y + up, w]),
          0.024,
          M.RAIL,
          6,
        );
      }
      for (let k = 0; k <= 5; k++) {
        const x = a + ((b - a) * k) / 5,
          y = low + ((high - low) * k) / 5;
        s.pipe(
          [
            [x, y, z + side],
            [x, y + 1.1, z + side],
          ],
          0.022,
          M.RAIL,
          6,
        );
      }
    }
    for (let k = 0; k < steps; k++) {
      const x = a + ((b - a) * (k + 0.5)) / steps,
        y = low + ((high - low) * (k + 1)) / steps;
      box(s, [x - 0.14, x + 0.14], [y - 0.03, y], [z - 0.52, z + 0.52], M.BEAM);
    }
  }
  box(
    s,
    [73.4, 75.2],
    [(ground + floor) / 2 - 0.1, (ground + floor) / 2],
    [front - 3.2, front - 0.7],
    M.BEAM,
  );
  for (const [x, z] of [
    [75.1, front - 3.1],
    [75.1, front - 0.8],
  ]) {
    s.pipe(
      [
        [x, ground, z],
        [x, (ground + floor) / 2 + 1.1, z],
      ],
      0.08,
      M.BEAM,
      8,
    );
  }
  // Pillars, wall, windows.
  for (const x of columns) {
    for (const [w, d] of [
      [0.04, 0.6],
      [0.4, 0.05],
    ]) {
      if (w < 0.1) {
        box(s, [x - w / 2, x + w / 2], [ground, eaves], [far + 0.1, far + 0.1 + d], M.BEAM);
      } else {
        box(s, [x - w / 2, x + w / 2], [ground, eaves], [far + 0.05, far + 0.05 + d], M.BEAM);
        box(s, [x - w / 2, x + w / 2], [ground, eaves], [far + 0.65, far + 0.65 + d], M.BEAM);
      }
    }
    // The roof's trusses run toward the eye and are cut off where the picture opens.
    for (const y of [eaves - 0.1, eaves + 2.2]) {
      box(s, [x - 0.12, x + 0.12], [y - 0.12, y + 0.12], [far, front - 6], M.BEAM);
    }
    for (let k = 0; k < 7; k++) {
      const a = far + 0.3 + (k * (front - 6 - far)) / 7,
        b = a + (front - 6 - far) / 14;
      pipe(
        [
          [x, eaves - 0.1, a],
          [x, eaves + 2.2, b],
          [x, eaves - 0.1, 2 * b - a],
        ],
        0.12,
        M.BEAM,
        6,
      );
    }
  }
  box(s, [left, right], [ground, floor + 5.2], [far - 0.4, far], M.CONCRETE);
  box(s, [left, right], [eaves - 2.6, eaves + 0.2], [far - 0.4, far], M.CONCRETE);
  for (let k = 0; k + 1 < columns.length; k++) {
    const [a, b] = [columns[k], columns[k + 1]];
    for (let n = 0; n <= 6; n++) {
      const x = a + ((b - a) * n) / 6;
      box(s, [x - 0.04, x + 0.04], [floor + 5.2, eaves - 2.6], [far - 0.3, far - 0.14], M.BEAM);
    }
    for (let y = floor + 5.2; y < eaves - 2.5; y += 1.86) {
      box(s, [a, b], [y - 0.04, y + 0.04], [far - 0.28, far - 0.16], M.BEAM);
    }
  }
  s.within({ cut: front - 6 }, () => {
    box(s, [left, right], [eaves + 2.35, eaves + 2.75], [far - 0.4, front - 6], M.CONCRETE);
  });
  // Between the houses.
  box(s, [left - 0.6, left], [ground, eaves + 2.75], [far - 0.4, -14.5], M.CONCRETE);
  // The crane and its rail.
  box(s, [left, right], [eaves - 4.1, eaves - 3.4], [far + 0.8, far + 1.2], M.BEAM);
  for (const x of [70.2, 73.0]) {
    box(s, [x - 0.35, x + 0.35], [eaves - 3.3, eaves - 1.6], [far + 0.8, front - 6], M.CRANE, 0.03);
  }
  box(s, [70.0, 73.2], [eaves - 1.6, eaves - 0.7], [-9, -6], M.CRANE, 0.05);
  for (const z of [-7.8, -7.2]) {
    pipe(
      [
        [71.6, eaves - 1.6, z],
        [71.6, 24.6, z],
      ],
      0.035,
      M.STEEL,
      6,
    );
  }
  box(s, [71.2, 72.0], [23.7, 24.7], [-7.9, -7.1], M.CRANE, 0.08);
  // A door on the deck.
  for (const x of [28, 68]) {
    box(s, [x, x + 1.8], [floor, floor + 2.3], [far, far + 0.06], M.DOOR);
  }
}
/** Outside, at the end of the hall: the transformer, and the line that takes the power away. */
function transformer(s: Solids) {
  const { pipe, plate, turned, within } = s,
    { ground, shaft: y, axis: z } = hall;
  box(s, [87, 94], [ground + 0.5, ground + 4.7], [z - 1.9, z + 1.4], M.HOOD, 0.06);
  for (let k = 0; k < 17; k++) {
    const x = 87.4 + k * 0.39;
    plate(oblong(x - 0.03, x + 0.03, ground + 0.9, ground + 4.2), z + 1.5, z + 2.5, M.HOOD);
  }
  for (const [k, x] of [88.2, 90.4, 92.6].entries()) {
    within({ at: [x, 0, z - 0.4], ...upright }, () => {
      turned(
        Array.from({ length: 27 }, (_, n): Point => [
          ground + 4.7 + n * 0.12,
          n === 0 || n === 26 ? 0 : 0.14 + (n % 2 ? 0.13 : 0),
        ]),
        M.CERAMIC,
        { steps: 16 },
      );
      turned(ringOf(ground + 7.7, ground + 8.2, 0, 0.06), M.STEEL, { steps: 10 });
    });
    // From the generator down through the deck and out.
    pipe(
      [
        [70.5 + k * 1.3, y - 2, z - 0.3],
        [70.5 + k * 1.3, 11.6 - k * 1.2, z - 0.3],
        [x - 2.6 + 0.3 * k, 11.6 - k * 1.2, z - 0.3],
      ],
      0.3,
      M.CLADDING,
      18,
    );
  }
}

/** The line that takes the power away over the fields: masts of 36 m, seen through the hall's windows. */
function line(s: Solids) {
  const masts = [
      [109, -58],
      [98, -170],
      [86, -300],
      [73, -440],
    ] as const,
    foot = hall.ground - 0.2,
    arms = [
      [20, 6.5],
      [26, 8.5],
      [32, 5.5],
    ] as const,
    bar = (a: Place, b: Place, r: number) => s.pipe([a, b], r, M.BEAM, 4),
    wire = (from: Place, to: Place, sag: number, r: number) =>
      s.swept(
        Array.from({ length: 15 }, (_, k): Place => {
          const t = k / 14,
            at = (c: 0 | 1 | 2) => from[c] + (to[c] - from[c]) * t;
          return [at(0), at(1) - 4 * sag * t * (1 - t), at(2)];
        }),
        round(0, 0, r, 4),
        M.BEAM,
        false,
      );
  for (const [n, [x, z]] of masts.entries()) {
    const at = (u: number, y: number, v = 0): Place => [x + u, foot + y, z + v],
      half = (y: number) => (y < 20 ? 3.2 - 0.115 * y : 0.9 - 0.05 * (y - 20)),
      thick = 0.09 + 0.05 * n,
      next = masts[n + 1] as (typeof masts)[number] | undefined;
    for (const v of [-1, 1]) {
      for (const u of [-1, 1]) {
        bar(at(u * half(0), 0, v * half(0)), at(u * half(20), 20, v * half(20)), thick);
        bar(at(u * half(20), 20, v * half(20)), at(0, 36), thick);
      }
      for (let y = 0; y < 19; y += 5) {
        bar(at(-half(y), y, v * half(y)), at(half(y + 5), y + 5, v * half(y + 5)), 0.6 * thick);
        bar(at(half(y), y, v * half(y)), at(-half(y + 5), y + 5, v * half(y + 5)), 0.6 * thick);
      }
    }
    for (const [y, wide] of arms) {
      bar(at(-wide, y), at(wide, y), 0.8 * thick);
      for (const side of [-1, 1]) {
        const low = at(side * wide, y - 2.6);
        bar(at(side * wide, y), at(0, y + 2.6), 0.6 * thick);
        bar(at(side * wide, y), low, 0.12);
        if (next) {
          wire(low, [next[0] + side * wide, low[1], next[1]], 7, 0.05 + 0.04 * n);
        }
      }
    }
  }
  // From the transformer up to the first of them.
  for (const [k, x] of [88.2, 90.4, 92.6].entries()) {
    const [y, wide] = arms[k];
    wire([x, hall.ground + 8.2, hall.axis - 0.4], [masts[0][0] - wide, foot + y - 2.6, masts[0][1]], 2, 0.05);
  }
}

/** All of it: each piece with how often it is drawn. */
export function layPlant() {
  const make = (...parts: readonly ((s: Solids) => void)[]) => {
    const solids = createSolids({
      ...Object.fromEntries(
        [M.FORGED, M.STAINLESS, M.STEEL, M.HOOD, M.HOOD_IN, M.CORE_IRON].map((one) => [one, M.SAWN]),
      ),
      [M.CONCRETE]: M.CONCRETE_CUT,
      [M.LINER]: M.CONCRETE_CUT,
    });
    parts.forEach((part) => part(solids));
    return solids.done();
  };
  return {
    core: make(shells, loop, reactorHouse),
    assembly: make(assembly),
    cluster: make(cluster),
    guide: make(guide),
    drive: make(drive),
    rotor: make(rotor),
    hall: make(turbines, turbineHall, transformer, line, (s) => townHouses(s, M.TOWN)),
  };
}
export type PlantPart = keyof ReturnType<typeof layPlant>;
export const plantCopies: Readonly<Record<PlantPart, number>> = {
  core: 1,
  assembly: plantGroups.ASSEMBLIES.length,
  cluster: plantGroups.CLUSTERS.length,
  guide: plantGroups.GUIDES.length,
  drive: plantGroups.DRIVES.length,
  rotor: 1,
  hall: 1,
};
/** What the shaders know by name, and where each group's places begin in the list of all. */
export const plantSpots = new Float32Array(names.flatMap((name) => plantGroups[name].flat()));
let begin = 0;
export const plantWords = [
  ...plantMaterials.map((name, k) => `const OF_${name} = ${k}u;`),
  ...names.map((name, k) => `const BY_${name} = ${k}u;`),
  `const SPOTS_FROM = array(${names
    .map((name) => {
      const from = begin;
      begin += plantGroups[name].length;
      return `${from}u`;
    })
    .join(', ')});`,
  `const SHAFT_AT = vec3f(0.0, ${hall.shaft}, ${hall.axis});`,
  '',
].join('\n');
