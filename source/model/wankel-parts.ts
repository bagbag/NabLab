/**
 * The Wankel as solid bodies, sawn across its shaft in the plane z = 0 (model/solid-shapes.ts), in DECIMETRES of the
 * world: the shaft at the origin, the plug on the right, both ports on the left. The room, the load bank, the flywheel,
 * belt and dynamo and the bench are the small engine's (model/petrol-parts.ts).
 *
 * The model's plane (model/wankel-geometry.ts: the long axis x, the plug up) is turned a quarter to the right for this,
 * here and nowhere else (`seen`). The shaft's angle is the first chamber's: 0 where it is smallest at the plug.
 */
import { wankel } from './engine-machine';
import {
  by,
  driveOf,
  layBank,
  layBed,
  layPlug,
  layRoom,
  of,
  petrolGroups,
  petrolSawn,
  soft,
  tankRadius,
  toothed,
  type EngineShape,
} from './petrol-parts';
import type { PetrolShown } from './petrol-shown';
import { createSolids, oblong, round, type Place, type Point } from './solid-shapes';
import { housing } from './wankel-geometry';

const { PI, cos, sin, sqrt, hypot, atan2, max, min } = Math,
  R = 10 * wankel.radius,
  e = 10 * wankel.eccentricity,
  half = 5 * wankel.width,
  seen = (x: number, y: number): Point => [y, -x],
  /** The housing's bore at this angle of the trochoid, and which way out of it there. */
  wall = (a: number) => {
    const at = (b: number) => {
        const [x, y] = housing(b);
        return seen(10 * x, 10 * y);
      },
      [p, q] = [at(a - 1e-4), at(a + 1e-4)],
      long = hypot(q[0] - p[0], q[1] - p[1]),
      out: Point = [(q[1] - p[1]) / long, -(q[0] - p[0]) / long];
    return { at: at(a), out };
  },
  /** A place so far outside the bore. */
  beyond = (a: number, far: number): Point => {
    const { at, out } = wall(a);
    return [at[0] + far * out[0], at[1] + far * out[1]];
  },
  /** The ring of the wall between two angles, from `near` to `far` outside the bore. */
  ring = (from: number, to: number, near: number, far: number, steps = 60): Point[] => {
    const angles = Array.from({ length: steps + 1 }, (_, k) => from + ((to - from) * k) / steps);
    return [...angles.map((a) => beyond(a, near)), ...angles.toReversed().map((a) => beyond(a, far))];
  },
  radians = (degrees: number) => (degrees * PI) / 180,
  { ports } = wankel,
  opening = (port: Readonly<{ at: number; half: number }>) =>
    [radians(port.at - port.half), radians(port.at + port.half)] as const,
  /** Where the plug's thread goes through the wall (set: its width). */
  plugAt = radians(wankel.plug),
  plugHalf = 0.055 / R;

/** The pipes' ways, from their port outward; both leave to the left. */
const way = (port: Readonly<{ at: number }>, level: number, bend: number): Point[] => {
    const a = radians(port.at),
      start = beyond(a, -0.02),
      out = beyond(a, 0.42);
    return [start, out, [bend, level], [-3.3, level]];
  },
  exhaustWay = way(ports.exhaust, 0.98, -1.95),
  intakeWay = way(ports.intake, -0.9, -1.75),
  /** Half the width of each pipe. */
  intakeWide = 5 * wankel.pipes.intake.bore,
  exhaustWide = 5 * wankel.pipes.exhaust.bore,
  /** The throttle's plate, 2 dm of pipe from the port (`pipes.intake.behind`). */
  plateX = -2.45,
  /** With a turbo the exhaust goes up into its turbine instead, from below and left of the housing: where it turns upright. */
  risesAt = -1.62,
  turboWay: Point[] = [
    ...exhaustWay.slice(0, 2),
    ...soft([[-1.36, 0.852], [-1.5, 0.93], [-1.6, 1.06], [risesAt, 1.22], [risesAt, 1.42]]), // prettier-ignore
  ],
  /** The wall's thickness: liner, water, casting. */
  liner = 0.07,
  water = 0.17,
  casting = 0.29;

export const wankelAt = { plate: plateX, level: -0.9 } as const;
/** What the turbo's own layout (`boostLayout`, model/petrol-boost-parts.ts) has to know of this engine: the exhaust's way
 * from before its flange to the middle of the turbine's scroll, which stands so high that the silencer clears the housing, the pipes' widths, and where the tank stands, which the
 * throttle's pipe leaves at its side. */
export const wankelTurbo = {
  header: [[risesAt, 1.32], [risesAt, 1.42], [risesAt, 2.15]] as Point[],
  /** At the pipe's own width. */
  exhaust: exhaustWide,
  bore: intakeWide,
  tank: -3.69,
  /** Where the charge's pipe goes into the tank. */
  under: 0.5,
  /** Up to where there is gas: the largest silencer's top. */
  high: 3.8,
} as const; // prettier-ignore

/** Where the eccentric's middle and the rotor stand, and which way the rotor's first apex points. */
export const rotorAt = (angle: number) => ({
  middle: [e * cos(angle), e * sin(angle)] as const,
  turn: angle / 3 - PI / 3,
});

/** The rotor's flank as an arc about a middle on the far side: its radius, and how far that middle is from the rotor's. */
const flankRound = (() => {
  const chord = sqrt(3) * R,
    rise = 10 * wankel.flank.rise,
    radius = (chord * chord) / 8 / rise + rise / 2;
  return { radius, back: radius - rise - R / 2 };
})();

/** dm that the recess goes into the drawn flank, so that the chamber is as small as the model's (set from it). */
const recess = 0.015;

/** `Placed` for each of the petrol's groups (model/petrol-parts.ts) as this engine uses them. */
export function wankelPlaces(
  shape: EngineShape,
  { angle, turned, flywheel, hands }: Pick<PetrolShown, 'angle' | 'turned' | 'flywheel' | 'hands'>,
) {
  const { middle, turn } = rotorAt(angle),
    drive = driveOf(shape, flywheel),
    spun = (turned * drive.radius) / drive.pulley,
    { p: lace, out } = drive.at(-turned * drive.radius, drive.thick),
    plate = 0.12 + 1.4 * hands.throttle,
    places = new Float32Array(4 * petrolGroups.length),
    put = (group: number, x: number, y: number, u: number, v: number) => places.set([x, y, u, v], 4 * group);
  put(by.fixed, 0, 0, 1, 0);
  put(by.piston, middle[0], middle[1], cos(turn), sin(turn));
  put(by.crank, 0, 0, cos(angle), sin(angle));
  put(by.throttle, plateX, -0.9, sin(plate), cos(plate));
  put(by.dynamo, drive.x, drive.y, sin(spun), cos(spun));
  put(by.lace, lace[0], lace[1], -out[1], out[0]);
  return places;
}

export function layWankel(shape: EngineShape) {
  const solids = createSolids(petrolSawn),
    { plate, turned, within, pipe, halfPipe, nut } = solids,
    steel = of.steel,
    disc = (at: Point, r: number, from: number, to: number, material: number, holes: Point[][] = []) =>
      plate(round(at[0], at[1], r, 48), from, to, material, { holes }),
    flat = (path: readonly Point[], z = 0): Place[] => path.map(([x, y]) => [x, y, z]),
    alone = shape.boost === 'none';

  solids.within({ cut: 0 }, layEngine);
  layBed(solids, false);
  layRoom(solids, false);
  layBank(solids, shape);
  return solids.done();

  function layEngine() {
    // ---- The housing: the liner that the seals slide on, water round it, the casting; open at ports and plug.
    const [inOpen, inShut] = opening(ports.intake),
      [exOpen, exShut] = opening(ports.exhaust),
      gaps = [
        [plugAt - plugHalf, plugAt + plugHalf],
        [exOpen, exShut],
        [inOpen, inShut],
      ] as const;
    gaps.forEach(([, shut], k) => {
      const next = gaps[(k + 1) % gaps.length]![0] + (k === gaps.length - 1 ? 2 * PI : 0),
        steps = Math.ceil((next - shut) * 24);
      plate(ring(shut, next, 0, liner, steps), -half, 0, of.iron);
      plate(ring(shut, next, liner + water, casting, steps), -half - 0.02, 0, of.cast, { bevel: 0.02 });
      // Water: seen deep in the casting's channel, stopped at both ends.
      plate(ring(shut, next, liner, liner + water, steps), -half, -half + 0.1, of.inside);
      for (const a of [shut, next - 0.05]) {
        plate(ring(a, a + 0.05, liner, liner + water, 3), -half, 0, of.cast);
      }
    });
    // The side of the housing behind the rotor, with the through bolts' heads round it.
    const whole = Array.from({ length: 180 }, (_, k) => beyond((2 * PI * k) / 180, casting));
    plate(whole, -half - 0.22, -half - 0.02, of.cast, { bevel: 0.05 });
    // Its face toward the chambers is dark with their burnt oil, so that the gas reads on it.
    plate(
      Array.from({ length: 180 }, (_, k) => beyond((2 * PI * k) / 180, 0.01)),
      -half - 0.02,
      -half - 0.012,
      of.backing,
    );
    for (let k = 0; k < 10; k++) {
      const [x, y] = beyond((2 * PI * (k + 0.5)) / 10, casting - 0.06);
      nut([x, y, 0], [0, 0, 1], 0.045, steel);
    }
    // Feet on the bench.
    for (const x of [-0.6, 0.6]) {
      plate([[x - 0.3, -1.4], [x + 0.3, -1.4], [x + 0.2, -1.12], [x - 0.2, -1.12]], -half - 0.25, -half - 0.02, of.cast, { bevel: 0.02 }); // prettier-ignore
      nut([x + (x < 0 ? -0.2 : 0.2), -1.4, -half - 0.1], [0, 1, 0], 0.07, steel);
    }

    // ---- The plug, screwed into the wall.
    const spark = wall(plugAt);
    within({ at: [spark.at[0], spark.at[1], 0], x: [spark.out[0], spark.out[1], 0], y: [0, 0, 1] }, () => {
      within({ at: [0.02, 0, 0] }, () => layPlug(solids));
    });
    const tip = spark.at[0] + 0.82 * spark.out[0];
    pipe([[tip, spark.at[1], 0], [tip + 0.2, 0, 0], [tip + 0.25, 0.5, -0.1], [tip + 0.1, 1.5, -0.7], [tip - 0.4, 2.1, -1.2]], 0.032, of.rubber, 10); // prettier-ignore

    // ---- The pipes: flange on the casting, sawn open as far as the picture goes, then whole.
    const pipeWide = exhaustWide * shape.chosen.width;
    for (const [port, path, wide, material] of [
      [ports.exhaust, alone ? exhaustWay : turboWay, pipeWide, of.hot],
      // (Out of the tank it begins at its wall.)
      [
        ports.intake,
        alone
          ? intakeWay
          : [
              ...intakeWay.slice(0, -1),
              [wankelTurbo.tank + tankRadius(shape) - 0.04, wankelAt.level] as Point,
            ],
        intakeWide,
        of.duct,
      ],
    ] as const) {
      const [from, to] = opening(port);
      // The duct through the wall.
      for (const [a, b] of [
        [from - 0.035, from],
        [to, to + 0.035],
      ] as const) {
        plate(ring(a, b, 0, casting + 0.08, 2), -half, 0, of.cast);
      }
      halfPipe(flat([beyond(radians(port.at), casting), ...path.slice(1)]), wide, wide + 0.05, material, 20);
      const flange = beyond(radians(port.at), casting + 0.04),
        { out } = wall(radians(port.at));
      within({ at: [flange[0], flange[1], 0], x: [out[0], out[1], 0], y: [-out[1], out[0], 0] }, () => {
        for (const side of [1, -1]) {
          plate(oblong(-0.04, 0.05, side * (wide + 0.04), side * (wide + 0.2)), -0.3, 0, steel);
          nut([0.05, side * (wide + 0.12), -0.12], [1, 0, 0], 0.05, steel);
        }
      });
    }
    // Where they go on: the exhaust up the wall, the intake down to its filter. What a turbo has instead: `layBoost`.
    if (alone) {
      pipe(flat([[-3.3, 0.98], [-3.9, 1.02], [-4.3, 1.4], [-4.4, 2.2], [-4.4, 12]], 0), pipeWide + 0.05, of.rust, 20); // prettier-ignore
      pipe(flat([[-3.3, -0.9], [-3.7, -0.9], [-4.05, -0.82], [-4.3, -0.6]], 0), intakeWide + 0.05, of.duct, 18); // prettier-ignore
      within(
        { at: [-4.3, -0.6, 0], x: [-0.6, 0.8, 0], y: [0.8, 0.6, 0] },
        () =>
      turned([[0, 0], [0, 0.45], [0.08, 0.5], [0.55, 0.5], [0.62, 0.42], [0.62, 0]], of.bed, { steps: 30 }), // prettier-ignore
      );
    }
    // The throttle's body and the lever on its spindle.
    for (const x of [plateX - 0.26, plateX + 0.2]) {
      halfPipe([[x, -0.9, 0], [x + 0.06, -0.9, 0]], intakeWide + 0.05, intakeWide + 0.11, steel, 20); // prettier-ignore
    }
    within({ group: by.throttle }, () => {
      within(
        { x: [1, 0, 0], y: [0, 0, 1] },
        () =>
        plate(round(0, 0, intakeWide - 0.008, 40).filter(([, y]) => y <= 0.001), -0.012, 0.012, of.brass), // prettier-ignore
      );
    });

    // ---- What stands still in the middle: the gear that the rotor rolls on, held to the side of the housing.
    within({ cut: Number.NaN }, () => {
      plate(toothed(0.28, 0.02, 24), -0.1, -0.02, of.bright, {
        holes: [round(0, 0, 0.14, 32)],
        bevel: 0.006,
      });
      for (const a of [PI / 2, (7 * PI) / 6, (11 * PI) / 6]) {
        nut([0.205 * cos(a), 0.205 * sin(a), -0.02], [0, 0, 1], 0.028, of.forged);
      }
    });

    // ---- The rotor: three flanks, a seal at each apex and along each side, the ring gear in its bore.
    within({ group: by.piston }, () => {
      const { radius } = flankRound,
        chord = sqrt(3) * R,
        rise = 10 * wankel.flank.rise,
        [from, to] = wankel.flank.recess,
        outline: Point[] = [],
        seals: Point[][] = [];
      for (let k = 0; k < 3; k++) {
        const a: Point = [R * cos((2 * PI * k) / 3), R * sin((2 * PI * k) / 3)],
          b: Point = [R * cos((2 * PI * (k + 1)) / 3), R * sin((2 * PI * (k + 1)) / 3)],
          n: Point = [cos(PI / 3 + (2 * PI * k) / 3), sin(PI / 3 + (2 * PI * k) / 3)],
          at = (t: number, inward = 0): Point => {
            const u = t * chord - chord / 2,
              dent = t > from && t < to ? recess * sin((PI * (t - from)) / (to - from)) : 0,
              high = sqrt(radius * radius - u * u) - (radius - rise) - dent - inward;
            return [a[0] + (b[0] - a[0]) * t + n[0] * high, a[1] + (b[1] - a[1]) * t + n[1] * high];
          };
        for (let i = 0; i < 48; i++) {
          outline.push(at(i / 48));
        }
        const strip = Array.from({ length: 33 }, (_, i) => 0.07 + (0.86 * i) / 32);
        seals.push([...strip.map((t) => at(t, 0.05)), ...strip.toReversed().map((t) => at(t, 0.072))]);
      }
      // Behind the bore the rotor is hollow, where oil cools it.
      const pockets = [0, 1, 2].map((k) => round(0.7 * cos((2 * PI * k) / 3), 0.7 * sin((2 * PI * k) / 3), 0.11, 24)); // prettier-ignore
      plate(outline, -half + 0.01, 0, of.bare, { holes: [round(0, 0, 0.52, 72), ...pockets] });
      for (const pocket of pockets) {
        plate(pocket, -half + 0.01, -half + 0.08, of.inside);
      }
      for (const seal of seals) {
        plate(seal, -0.01, 0.004, of.bright);
      }
      for (let k = 0; k < 3; k++) {
        const a = (2 * PI * k) / 3;
        within({ x: [cos(a), sin(a), 0], y: [-sin(a), cos(a), 0] }, () => {
          plate(oblong(R - 0.13, R + 0.006, -0.022, 0.022, 0.012), -half + 0.01, 0.006, of.bright);
          disc([R - 0.14, 0], 0.045, -half + 0.01, 0.005, steel);
        });
      }
      // The ring gear, its teeth inward: 36 of them on the 24 of the fixed one, each as wide.
      within({ cut: Number.NaN }, () => {
        const teeth = toothed(0.42, 0.02, 36).map(([x, y]): Point => [
          x * cos(PI / 36) - y * sin(PI / 36),
          x * sin(PI / 36) + y * cos(PI / 36),
        ]);
        plate(round(0, 0, 0.54, 72), -0.1, 0.008, of.forged, { holes: [teeth], bevel: 0.008 });
        for (let k = 0; k < 6; k++) {
          nut([0.49 * cos((PI * k) / 3), 0.49 * sin((PI * k) / 3), 0.008], [0, 0, 1], 0.022, steel);
        }
      });
    });

    // ---- The eccentric on its shaft, its middle marked, and the shaft's.
    within({ group: by.crank, cut: Number.NaN }, () => {
      disc([e, 0], 0.4, -0.3, -0.11, of.bright, [round(e, 0, 0.3, 32)]);
      disc([e, 0], 0.3, -0.3, -0.13, steel);
      disc([0, 0], 0.13, -1.3, 0.01, steel);
      plate(oblong(0, e, -0.014, 0.014), 0.01, 0.022, of.red);
      disc([0, 0], 0.045, 0.01, 0.028, of.white);
      disc([e, 0], 0.05, 0.01, 0.028, of.red);
      // The key, by which one sees it turn.
      plate(oblong(-0.14, -0.07, -0.022, 0.022), -0.05, 0.016, of.forged);
    });
  }
}

/** How far from a line. */
function offLine(line: readonly Point[], x: number, y: number) {
  let near = Infinity;
  for (let k = 1; k < line.length; k++) {
    const [a, b] = [line[k - 1]!, line[k]!],
      [u, v] = [b[0] - a[0], b[1] - a[1]],
      t = max(0, min(1, ((x - a[0]) * u + (y - a[1]) * v) / (u * u + v * v || 1)));
    near = min(near, hypot(x - a[0] - t * u, y - a[1] - t * v));
  }
  return near;
}

/** The bore as a polygon's corners. */
const bore = Array.from({ length: 360 }, (_, k) => wall((2 * PI * k) / 360).at),
  /** dm that the bore reaches from the shaft at `table` angles of the world. */
  table = 96,
  reaches = Array.from({ length: table }, (_, k) => {
    const want = (2 * PI * k) / table;
    let near = Infinity,
      reach = R;
    for (let i = 0; i < 4000; i++) {
      const [x, y] = wall((2 * PI * i) / 4000).at,
        off = Math.abs(atan2(sin(atan2(y, x) - want), cos(atan2(y, x) - want)));
      if (off < near) {
        near = off;
        reach = hypot(x, y);
      }
    }
    return reach;
  });

/** The ports' ducts through the housing's wall: a line along each side, with the gas on its left. */
const ducts = [ports.exhaust, ports.intake].map((port) => {
  const [from, to] = opening(port),
    line = (a: number, way: 1 | -1) => {
      const [p, q] = [beyond(a, 0), beyond(a, casting)],
        long = hypot(q[0] - p[0], q[1] - p[1]);
      return { p, out: [(way * (q[1] - p[1])) / long, (-way * (q[0] - p[0])) / long] as const };
    };
  return [line(from, 1), line(to, -1)];
});

/** The still walls round the gas in the cut: to them, below 0 where gas can be. `wider`: of the exhaust's pipe. */
export function wankelWalls(x: number, y: number, boosted = false, wider = 1) {
  let near = Infinity,
    inside = false;
  for (let k = 0; k < bore.length; k++) {
    const [a, b] = [bore[k]!, bore[(k + 1) % bore.length]!],
      [u, v] = [b[0] - a[0], b[1] - a[1]],
      t = max(0, min(1, ((x - a[0]) * u + (y - a[1]) * v) / (u * u + v * v || 1)));
    near = min(near, (x - a[0] - t * u) ** 2 + (y - a[1] - t * v) ** 2);
    if (a[1] > y !== b[1] > y && x < a[0] + (u * (y - a[1])) / v) {
      inside = !inside;
    }
  }
  const off = (inside ? -1 : 1) * sqrt(near);
  return min(
    off,
    // Through the wall a duct as wide as its port, and from the casting on the pipe.
    ...ducts.map((sides) =>
      max(
        off - casting - 0.05,
        -off - 0.05,
        x,
        ...sides.map(({ p, out }) => (x - p[0]) * out[0] + (y - p[1]) * out[1]),
      ),
    ),
    max(offLine(boosted ? turboWay : exhaustWay, x, y) - exhaustWide * wider, casting - off),
    max(offLine(intakeWay, x, y) - intakeWide, casting - off),
  );
}

/** The grid of its gas (runtime/petrol-flow.ts): cells of a millimetre over the bore and both pipes. */
export const wankelGrid = { size: [480, 256], low: [-3.2, -1.28], cell: 0.01, dense: 1300 } as const;
/** m of exhaust that the cut shows: along its way, as far as the grid has it. */
export const wankelDrawn = exhaustWay.slice(1).reduce((long, [x, y], k) => {
  const [a, b] = exhaustWay[k]!,
    inside = x >= wankelGrid.low[0] ? 1 : max(0, min(1, (a - wankelGrid.low[0]) / (a - x)));
  return long + inside * hypot(x - a, y - b);
}, 0) / 10; // prettier-ignore

/** Where its fire starts: at the plug, on the right of the bore. */
export const wankelPlug = [reaches[0]! - 0.02, 0] as const;

/** What the shaders need of its shape (fields/wankel-room.wgsl). */
export const wankelWords = (() => {
  const f = (value: number) => value.toFixed(5);
  return [
    `const WK_E = ${f(e)}; const WK_R = ${f(R)}; const WK_HALF = ${f(half)};`,
    `const WK_ROUND = ${f(flankRound.radius)}; const WK_BACK = ${f(flankRound.back)};`,
    `const WK_RECESS = vec3f(${f(recess)}, ${wankel.flank.recess.map(f).join(', ')});`,
    `const WK_ANGLES = ${table}u; const WK_REACH = array<f32, ${table}>(${reaches.map(f).join(', ')});`,
    `const WK_PLATE = vec2f(${f(plateX)}, -0.9); const WK_PIPE = ${f(intakeWide)};`,
  ].join('\n');
})();
