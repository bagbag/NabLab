import { carburettor } from './carburettor';
import { dieselGap } from './diesel-engine';
import { pistonAt } from './engine-crank';
import { valveLift } from './engine-gas';
import { machines } from './engine-machine';
import { gapOf } from './petrol-engine';
import type { PetrolShown } from './petrol-shown';
import { band, createSolids, oblong, round, type Place, type Point } from './solid-shapes';

/**
 * The petrol engine or the diesel as solid bodies, sawn open in the plane z = 0, on its bench in a workshop. In DECIMETRES, so that the
 * light, its shadows and marks (fields/solid-light.wgsl) fall as on a machine of a man's size; y up from the crankshaft.
 */
export const petrolMaterials = [
  'steel', 'forged', 'iron', 'cast', 'bright', 'brass', 'copper', 'rubber', 'bed', 'red', 'china', 'roof', 'hot', 'sawn',
  'sawn_steel', 'glow', 'wood', 'wall', 'floor', 'pane', 'dial', 'white', 'inside', 'petrol',
] as const; // prettier-ignore
export const petrolGroups = [
  'fixed', 'head', 'piston', 'rod', 'crank', 'intake', 'exhaust', 'intake_spring', 'exhaust_spring', 'intake_cam',
  'exhaust_cam', 'throttle', 'choke', 'float', 'needle', 'pool', 'tap',
] as const; // prettier-ignore
const of = Object.fromEntries(petrolMaterials.map((name, k) => [name, k])) as Record<
    (typeof petrolMaterials)[number],
    number
  >,
  by = Object.fromEntries(petrolGroups.map((name, k) => [name, k])) as Record<
    (typeof petrolGroups)[number],
    number
  >,
  { PI, sin, cos, sqrt } = Math,
  /** The engine that is drawn. */
  machine = machines.small,
  /** Of the bore. */
  half = 5 * machine.bore,
  throwing = 10 * machine.crank.radius,
  rodLong = 10 * machine.crank.rod,
  /** How far up the valves' stems the cams turn. */
  camAt = 1.1,
  camRound = 0.16;
/** `Placed` for each group: its middle, and where its own x points, as long as that is stretched. */
export function petrolPlaces(
  { top, stems, plateAt }: EngineShape,
  { angle, hands, gap, carburettor: mixes }: Pick<PetrolShown, 'angle' | 'hands' | 'gap' | 'carburettor'>,
) {
  const rim = top + 10 * gap,
    [s, c] = [sin(angle), cos(angle)],
    pin = [throwing * s, throwing * c] as const,
    high = pin[1] + sqrt(rodLong * rodLong - pin[0] * pin[0]),
    valve = (name: 'intake' | 'exhaust') => {
      const { way, at } = stems[name],
        open = 10 * valveLift(machine[name], angle),
        { opens, shuts } = machine[name],
        [x, y] = at(-open),
        [u, v] = at(0.5),
        [a, b] = at(camAt),
        // At the middle of its lift a cam's nose points down the stem.
        turn = (angle - (opens + shuts) / 2) / 2,
        nose = [-way[0] * cos(turn) - way[1] * sin(turn), -way[1] * cos(turn) + way[0] * sin(turn)];
      return {
        valve: [x, y + rim, ...way],
        spring: [u, v + rim, way[0] * (1 - open / 0.36), way[1] * (1 - open / 0.36)],
        cam: [a, b + rim, ...nose],
      };
    },
    [inlet, outlet] = [valve('intake'), valve('exhaust')],
    plate = 0.12 + 1.4 * hands.throttle,
    /** Of the choke's plate from upright; dm of petrol in the bowl, and what is missing there. */
    choke = 1.5 - 1.4 * (mixes?.choke ?? 0),
    level = 10 * (mixes?.level ?? 0),
    sinks = 10 * carburettor.bowl.full - level,
    /** The float hangs on its arm and comes to lie on the floor. */
    hangs = -Math.asin(Math.min(0.62, sinks / mixer.arm));
  return Float32Array.from(
    [
      [0, 0, 1, 0],
      [0, rim, 1, 0],
      [0, high, 1, 0],
      [0, high, pin[0] / rodLong, (pin[1] - high) / rodLong],
      [0, 0, s, c],
      inlet.valve,
      outlet.valve,
      inlet.spring,
      outlet.spring,
      inlet.cam,
      outlet.cam,
      [plateAt, rim + 0.5, sin(plate), cos(plate)],
      [mixer.choke, rim + 0.5, sin(choke), cos(choke)],
      [mixer.hinge[0], rim + mixer.hinge[1], cos(hangs), sin(hangs)],
      [Math.min(0.02, sinks), rim, 1, 0],
      [0, rim + mixer.floor + level, 1, 0],
      [mixer.tap[0], rim + mixer.tap[1], ...(mixes?.tap === false ? ([0, 1] as const) : ([1, 0] as const))],
    ].flat(),
  );
}
/**
 * The carburettor in the head's frame, dm: from the trumpet on the choke's plate, the throat with the main jet's mouth in
 * its floor, the throttle's plate, and behind that the idle jet's hole. Below, the bowl; its petrol stands `lip` under the mouth.
 */
export const mixer = {
  choke: -2.24,
  throat: -1.88,
  plate: -1.5,
  hole: -1.42,
  /** The bowl's left, right, floor, ceiling, and how far it reaches back. */
  left: -2.15,
  right: -1.6,
  floor: 0.5 - 5 * carburettor.throat + 0.01 - 10 * (carburettor.bowl.lip + carburettor.bowl.full),
  ceiling: 0.312,
  deep: 0.2,
  /** Where the float's arm turns, and how long it is. */
  hinge: [-2.09, 0.17],
  arm: 0.34,
  tap: [-2.62, 0.13],
} as const;
/** The piston's crown over the crankshaft. */
export const petrolCrown = ({ top }: EngineShape, angle: number) => top - 10 * pistonAt(machine.crank, angle);

export const petrolWords = ({ kind, roof, ball, crown, stems, bowl, plateAt }: EngineShape) =>
  [
    ...petrolMaterials.map((name, k) => `const OF_${name.toUpperCase()} = ${k}u;`),
    ...petrolGroups.map((name, k) => `const BY_${name.toUpperCase()} = ${k}u;`),
    `const GROUPS = ${petrolGroups.length}u;`,
    `const CROWN = ${crown.toFixed(4)}; const HALF = ${half.toFixed(4)}; const ROOF = ${roof.toFixed(4)}; const BALL = ${ball.toFixed(4)};`,
    ...(['intake', 'exhaust'] as const).map(
      (name) =>
        `const ${name.toUpperCase()}_WAY = vec2f(${stems[name].way.map((v) => v.toFixed(5)).join(', ')}); const ${name.toUpperCase()}_WIDE = ${(5 * machine[name].head).toFixed(4)};`,
    ),
    `const DIESEL = ${kind === 'diesel'}; const MIXER = ${kind === 'carburettor'}; const PLATE_AT = ${plateAt.toFixed(3)};`,
    `const CHOKE_AT = ${mixer.choke}; const THROAT_AT = ${mixer.throat}; const HOLE_AT = ${mixer.hole}; const MOUTH = ${(0.5 - 5 * carburettor.throat + 0.012).toFixed(4)};`,
    `const TANK = vec4f(${[mixer.left, mixer.right, mixer.floor, mixer.ceiling].map((v) => v.toFixed(4)).join(', ')});`,
    // How deep the bowl in the piston's crown is, so far from its middle.
    `fn bowl_at(r: f32) -> f32 {`,
    ...bowl.slice(1).map(([r, deep], k) => {
      const [from, was] = bowl[k]!;
      return `  if (r < ${r.toFixed(4)}) { return mix(${was.toFixed(5)}, ${deep.toFixed(5)}, (r - ${from.toFixed(4)}) / ${(r - from).toFixed(4)}); }`;
    }),
    '  return 0.0;',
    '}',
  ].join('\n');

/** Bends through these places, softly. */
const soft = (through: readonly Point[], steps = 8): Point[] =>
  through.flatMap((b, k) => {
    const c = through[k + 1];
    if (!c) {
      return [b];
    }
    const a = through[k - 1] ?? b,
      d = through[k + 2] ?? c;
    return Array.from({ length: steps }, (_, n): Point => {
      const t = n / steps,
        mix = (i: 0 | 1) =>
          0.5 *
          (2 * b[i] +
            (c[i] - a[i]) * t +
            (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * t * t +
            (3 * b[i] - a[i] - 3 * c[i] + d[i]) * t ** 3);
      return [mix(0), mix(1)];
    });
  });
/** A line this far beside another, to its left. */
const beside = (line: readonly Point[], off: number) =>
  line.map((p, k): Point => {
    const a = line[Math.max(0, k - 1)],
      b = line[Math.min(line.length - 1, k + 1)],
      long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [p[0] - (off * (b[1] - a[1])) / long, p[1] + (off * (b[0] - a[0])) / long];
  });
const flat = (line: readonly Point[], z = 0): Place[] => line.map(([x, y]) => [x, y, z]);
/** A wheel with teeth. */
const toothed = (r: number, high: number, teeth: number) =>
  Array.from({ length: teeth * 4 }, (_, k): Point => {
    const a = (2 * PI * (k + 0.5)) / teeth / 4,
      out = k % 4 < 2 ? r : r - high;
    return [out * cos(a), out * sin(a)];
  });
/** Outline round both ends of a rod: two circles and what joins them. */
const bone = (long: number, one: number, other: number): Point[] => {
  const lean = Math.asin((one - other) / long);
  return [
    ...round(0, 0, one, 16, PI / 2 - lean, (3 * PI) / 2 + lean),
    ...round(long, 0, other, 16, -PI / 2 + lean, PI / 2 - lean),
  ];
};

type Stem = Readonly<{ way: Point; at: (t: number) => Point }>;
/** Middle lines of the channels in the head, from the valves outward, how wide they are, and the exhaust pipe's. */
const port = (one: Stem, side: -1 | 1, out: number): Point[] => [
    ...soft([one.at(0), one.at(0.13), [side * 0.52, 0.36], [side * 0.8, out]]),
    [side * 0.86, out],
  ],
  wide = { in: 0.158, out: 0.138 },
  outward = soft([[0.86, 0.44], [0.95, 0.44], [1.2, 0.4], [1.75, 0.17], [2.35, -0.35], [2.9, -0.72], [3.6, -0.8], [5.2, -0.8], [10, -0.8]], 7); // prettier-ignore
/** The diesel's bowl: how deep below the crown at such places from its middle, all of it by as much as gives its volume. */
const dieselBowl = (() => {
  const wide = 5 * machine.bowl.across,
    drawn = [[0, 0.05], [0.1, 0.0515], [0.22, 0.059], [0.36, 0.078], [0.5, 0.098], [0.62, 0.109], [0.72, 0.112], [0.81, 0.107], [0.89, 0.094], [0.95, 0.074], [0.985, 0.048], [1, 0.022], [1.004, 0]].map(([r, deep]): Point => [r! * wide, deep!]), // prettier-ignore
    // Each ring between two places holds what its mean depth gives, a little more where it deepens outward.
    holds = drawn.slice(1).reduce((sum, [r, deep], k) => {
      const [from, was] = drawn[k]!;
      return sum + (PI * (r - from) * (was * (2 * from + r) + deep * (from + 2 * r))) / 3;
    }, 0),
    by_ = (1000 * machine.bowl.volume) / holds;
  return drawn.map(([r, deep]): Point => [r, deep * by_]);
})();
/** What differs in shape between the engines: the head with its valves and channels, and the piston's crown. */
function shapeOf(kind: 'petrol' | 'carburettor' | 'diesel') {
  const petrols = kind !== 'diesel',
    /** Height of the roof over the rim, and radius of the ball that it is cut from; the diesel's head is all but flat. */
    roof = petrols ? 10 * machine.roof : 0.004,
    ball = (half * half) / 2 / roof + roof / 2,
    /** From the gudgeon pin to the crown. */
    crown = petrols ? 0.3 : 0.42,
    /** From a valve's seat up along its stem, in the head's frame. */
    stem = (x: number): Stem => {
      const lean = x / ball,
        way: Point = [lean, sqrt(1 - lean * lean)];
      return { way, at: (t) => [way[0] * (ball + t), way[1] * (ball + t) + roof - ball] };
    },
    stems = { intake: stem(-0.26), exhaust: stem(0.25) };
  return {
    kind,
    half,
    roof,
    ball,
    crown,
    top: throwing + rodLong + crown,
    stems,
    /** Where the throttle's plate turns. */
    plateAt: kind === 'carburettor' ? mixer.plate : -1.72,
    wayIn: port(stems.intake, -1, 0.5),
    wayOut: port(stems.exhaust, 1, 0.44),
    bowl: petrols ? [] : dieselBowl,
  };
}
export type EngineShape = ReturnType<typeof shapeOf>;
export const engineShapes = {
  petrol: shapeOf('petrol'),
  carburettor: shapeOf('carburettor'),
  diesel: shapeOf('diesel'),
};
/** The throat's narrowing: how wide the way is there, by how far from its middle. */
const throatAt = (x: number) => {
  const off = x - mixer.throat,
    t = Math.min(1, Math.max(0, Math.abs(off) - 0.02) / (off < 0 ? 0.13 : 0.2));
  return 5 * carburettor.throat + (0.17 - 5 * carburettor.throat) * (0.5 - 0.5 * cos(PI * t));
};
/** Metres between the piston's crown at its top and the rim of the head. */
export const engineGap = (kind: EngineShape['kind'], compression: number) =>
  kind === 'diesel' ? dieselGap(compression) : gapOf(compression);

/** How far from a line. */
const offLine = (line: readonly Point[], x: number, y: number) => {
  let near = Infinity;
  for (let k = 1; k < line.length; k++) {
    const [a, b] = [line[k - 1], line[k]],
      [u, v] = [b[0] - a[0], b[1] - a[1]],
      t = Math.max(0, Math.min(1, ((x - a[0]) * u + (y - a[1]) * v) / (u * u + v * v || 1)));
    near = Math.min(near, Math.hypot(x - a[0] - t * u, y - a[1] - t * v));
  }
  return near;
};
/** The still walls round the gas in the cut, in the head's frame: dm to them, below 0 where gas can be. */
export function petrolWalls({ kind, roof, ball, wayIn, wayOut }: EngineShape, x: number, y: number) {
  const trumpet =
    kind === 'carburettor' && x > -2.05 && x < -1.6
      ? throatAt(x)
      : x > -1.3
        ? wide.in
        : x > -2.1
          ? 0.17
          : 0.18 + 0.155 * Math.max(0, Math.min(1, (-2.38 - x) / 0.18)) ** 1.5;
  return Math.min(
    // Cylinder and roof.
    Math.max(Math.abs(x) - half, Math.hypot(x, y - roof + ball) - ball),
    offLine([...wayIn, [-2.58, 0.5]], x, y) - trumpet,
    offLine([...wayOut, ...outward.slice(1)], x, y) - wide.out,
    // The room before the trumpet.
    Math.max(x + 2.57, Math.abs(y - 0.5) - 0.44),
  );
}
/** Where the injector's tip is, and which way it sprays: at the back of the intake's valve. */
export const petrolSpray = { at: [-0.572, 0.547], way: [0.617, -0.787] } as const;

/** The diesel's six jets: at what height of the head's frame they leave the nozzle, and which way in the cut (set: 15° down). */
export const petrolJets = 'const NOZZLE = -0.02; const JET = vec2f(0.9659, -0.2588);';

export function layPetrol({
  kind,
  roof,
  ball,
  crown,
  top,
  stems,
  plateAt,
  wayIn,
  wayOut,
  bowl,
}: EngineShape) {
  const burnsByItself = kind === 'diesel',
    mixes = kind === 'carburettor',
    solids = createSolids({
      [of.cast]: of.sawn, [of.iron]: of.sawn, [of.bright]: of.sawn_steel, [of.steel]: of.sawn_steel, [of.forged]: of.sawn_steel,
      [of.hot]: of.sawn_steel, [of.inside]: of.sawn, [of.roof]: of.sawn, [of.rubber]: of.rubber,
    }), // prettier-ignore
    { plate, turned, within, pipe, halfPipe, nut, rivet } = solids,
    /** Round an axis along z, or one that stands upright with only its half behind the cut. */
    spun = (at: Place, profile: readonly Point[], material: number, steps = 32) =>
      within({ at, x: [0, 0, 1], y: [0, 1, 0] }, () => turned(profile, material, { steps })),
    halved = (profile: readonly Point[], material: number, steps = 40) =>
      within({ x: [0, 1, 0], y: [1, 0, 0] }, () => turned(profile, material, { from: 0, to: PI, steps })),
    /** A hollow behind the cut: its sides and its back. */
    hollow = (outline: readonly Point[], deep: number, material: number, around = 0.03) => {
      const grown = outline.map((p): Point => {
        const middle = [0, 1].map((i) => outline.reduce((sum, q) => sum + q[i], 0) / outline.length);
        const long = Math.hypot(p[0] - middle[0], p[1] - middle[1]) || 1;
        return [p[0] + (around * (p[0] - middle[0])) / long, p[1] + (around * (p[1] - middle[1])) / long];
      });
      plate(grown, -deep, -0.004, material, { holes: [outline], back: false });
      plate(grown, -deep - 0.02, -deep, material, { back: false });
    },
    bolts = (places: readonly Point[], z: number, r: number) => {
      for (const [x, y] of places) {
        nut([x, y, z], [0, 0, 1], r, of.steel);
      }
    };

  /** What the carburettor has beside the pipe: throat, bowl, jets, pump, tap and tank. It is sawn open like the rest. */
  function layMixer() {
    const { left, right, floor, ceiling, deep, throat, hole } = mixer,
      thick = 0.035,
      mouth = 0.5 - 5 * carburettor.throat + 0.012,
      idle = right + 0.05,
      steps = Array.from({ length: 25 }, (_, k) => -2.025 + (0.36 * k) / 24);
    // The throat's ring, sawn along the pipe.
    within(
      { at: [0, 0.5, 0], x: [-1, 0, 0], y: [0, 1, 0] },
      () =>
      turned([...steps.map((x): Point => [-x, throatAt(x)]), [1.665, 0.172], [2.025, 0.172]], of.cast, { from: 0, to: PI, steps: 36 }), // prettier-ignore
    );
    // The bowl: its walls in the cut, and its back.
    plate(oblong(left - thick, right + thick, floor - thick, ceiling + 0.012, 0.03), -deep, 0, of.cast, { holes: [oblong(left, right, floor, ceiling, 0.02)] }); // prettier-ignore
    plate(oblong(left - thick, right + thick, floor - thick, ceiling, 0.03), -deep - thick, -deep, of.cast);
    plate(oblong(left - 0.055, right + 0.055, 0.16, 0.2), -deep - 0.02, -deep + 0.05, of.cast, {
      bevel: 0.01,
    });
    // The main jet and the tube that it feeds, up to the throat's floor.
    halfPipe([[throat, floor + 0.03, 0.002], [throat, mouth, 0.002]], 0.014, 0.03, of.brass, 14); // prettier-ignore
    halfPipe([[throat, floor + 0.012, 0.002], [throat, floor + 0.04, 0.002]], 0.0085, 0.05, of.brass, 6); // prettier-ignore
    pipe([[throat, floor + 0.01, -0.001], [throat, mouth, -0.001]], 0.0125, of.petrol, 10); // prettier-ignore
    // The idle jet's own way: up beside the bowl and under the pipe to its hole behind the throttle.
    const path = [[idle, floor + 0.05, 0.002], [idle, 0.2, 0.002], [idle + 0.02, 0.235, 0.002], [hole - 0.02, 0.245, 0.002], [hole, 0.27, 0.002], [hole, 0.335, 0.002]] satisfies Place[]; // prettier-ignore
    plate(oblong(right, hole + 0.06, floor, 0.31, 0.02), -0.14, 0, of.cast, { bevel: 0.006 });
    pipe(path.map(([x, y]): Place => [x, y, -0.002]), 0.012, of.petrol, 8); // prettier-ignore
    halfPipe([[right - 0.012, floor + 0.05, 0.002], [idle + 0.012, floor + 0.05, 0.002]], 0.01, 0.018, of.brass, 8); // prettier-ignore
    pipe([[right - 0.012, floor + 0.05, -0.001], [idle, floor + 0.05, -0.001]], 0.009, of.petrol, 8); // prettier-ignore
    // The pump's thin spout over the throat.
    pipe([[throat - 0.03, 0.76, -0.03], [throat - 0.03, 0.655, -0.03], [throat - 0.01, 0.625, -0.03]], 0.012, of.brass, 8); // prettier-ignore
    spun([throat - 0.03, 0.8, -0.05], [[-0.1, 0], [-0.1, 0.06], [0.03, 0.06], [0.03, 0]], of.brass, 20); // prettier-ignore
    pipe(soft([[throat - 0.03, 0.8], [throat - 0.2, 0.78], [left - 0.14, 0.5], [left - 0.1, 0.18], [left, 0.05]]).map(([x, y]): Place => [x, y, -0.27]), 0.014, of.copper, 8); // prettier-ignore
    // Where petrol comes in: the needle's seat, the tap, the tank over it.
    const way = 0.13;
    halfPipe([[left - 0.14, way, 0.002], [left - 0.02, way, 0.002]], 0.016, 0.05, of.brass, 12); // prettier-ignore
    halfPipe([[left - 0.03, way, 0.002], [left + 0.012, way, 0.002]], 0.01, 0.04, of.brass, 12); // prettier-ignore
    pipe([[mixer.tap[0], way, 0], [left - 0.13, way, 0]], 0.028, of.rubber, 12); // prettier-ignore
    spun([mixer.tap[0], way, 0], [[-0.06, 0], [-0.06, 0.05], [0.05, 0.05], [0.05, 0]], of.brass, 20); // prettier-ignore
    pipe(soft([[mixer.tap[0], way], [mixer.tap[0] - 0.12, way + 0.02], [-2.95, 0.5], [-2.95, 1.2], [-2.8, 1.5]]).map(([x, y], k): Place => [x, y, -0.02 * k]), 0.028, of.rubber, 12); // prettier-ignore
    within({ at: [-3.1, 1.86, -0.62] }, () => {
      turned(
        [
          [0, 0],
          [0, 0.3],
          [0.03, 0.36],
          [1.07, 0.36],
          [1.1, 0.3],
          [1.1, 0],
        ],
        of.red,
        { steps: 40 },
      );
      turned(
        [
          [0.18, 0.361],
          [0.18, 0.37],
          [0.24, 0.37],
          [0.24, 0.361],
        ],
        of.steel,
        { steps: 40 },
      );
      turned(
        [
          [0.86, 0.361],
          [0.86, 0.37],
          [0.92, 0.37],
          [0.92, 0.361],
        ],
        of.steel,
        { steps: 40 },
      );
    });
    spun([-3, 1.5, -0.3], [[-0.05, 0], [-0.05, 0.05], [0.05, 0.05], [0.05, 0]], of.brass, 16); // prettier-ignore
    plate(oblong(-2.95, -2.15, 1.42, 1.5), -1.1, -0.7, of.steel);
    plate(oblong(-2.6, -2.5, -1.4, 1.42), -1.0, -0.9, of.steel);
  }

  // ---- Head: three pieces of its section between the channels, what they enclose, its walls.
  within({ group: by.head, cut: 0 }, () => {
    const { intake, exhaust } = stems,
      // Left of a line that runs out to the left lies its lower wall.
      [inLow, inHigh] = [beside(wayIn, wide.in), beside(wayIn, -wide.in)],
      [outHigh, outLow] = [beside(wayOut, wide.out), beside(wayOut, -wide.out)],
      under = (x: number) => sqrt(ball * ball - x * x) - ball + roof,
      arc = (from: number, to: number, steps = 12): Point[] =>
        Array.from({ length: steps + 1 }, (_, k) => {
          const x = from + ((to - from) * k) / steps;
          return [x, under(x)];
        }),
      edge = 0.86,
      deck = 0.8,
      well = (one: typeof intake): Point[] => {
        const [a, b] = [one.at(0.5), one.at(0.72)],
          [x, y] = [one.way[1] * 0.15, -one.way[0] * 0.15];
        return [[a[0] - x, a[1] - y], [a[0] + x, a[1] + y], [b[0] + x, b[1] + y], [b[0] - x, b[1] - y]];
      }, // prettier-ignore
      jackets: Point[][] = [oblong(-0.81, -0.63, 0.07, 0.2, 0.045), oblong(0.62, 0.81, 0.07, 0.19, 0.045)];
    plate([...inLow, [-edge, -0.004], [-half, -0.004], ...arc(-half, inLow[0][0] - 0.02)], -0.012, 0, of.cast, { holes: [jackets[0]] }); // prettier-ignore
    plate(
      [...outLow, [edge, -0.004], [half, -0.004], ...arc(half, outLow[0][0] + 0.02)],
      -0.012,
      0,
      of.cast,
      {
        holes: [jackets[1]],
      },
    );
    plate(
      [...inHigh.toReversed(), ...arc(inHigh[0][0] + 0.004, outHigh[0][0] - 0.004), ...outHigh, [edge, deck], [-edge, deck]],
      -0.012, 0, of.cast, { holes: [well(intake), well(exhaust), oblong(-0.085, 0.095, 0.32, 0.76)] },
    ); // prettier-ignore
    hollow(jackets[0], 0.22, of.inside);
    hollow(jackets[1], 0.22, of.inside);
    hollow(well(intake), 0.17, of.inside);
    hollow(well(exhaust), 0.17, of.inside);
    hollow(oblong(-0.085, 0.095, 0.32, 0.76), 0.12, of.inside);
    // A hair behind the head's own face.
    halfPipe(flat(wayIn, -0.004), wide.in, wide.in + 0.02, of.bright, 14);
    halfPipe(flat(wayOut, -0.004), wide.out, wide.out + 0.02, of.inside, 14);
    // The roof over the bore, open where the valves sit (fields/petrol-look.wgsl leaves those out).
    halved(
      [...arc(0, half, 14).map(([x, y]): Point => [y, x]), ...arc(half, 0, 14).map(([x, y]): Point => [y + 0.012, x])],
      of.roof, 48,
    ); // prettier-ignore
    for (const [one, r] of [
      [intake, 5 * machine.intake.head],
      [exhaust, 5 * machine.exhaust.head],
    ] as const) {
      // Seat and guide are pressed in.
      const [x, y] = one.at(0),
        ring = (from: number, to: number, a: number, b: number, material: number) =>
          // A hair before the head's own face.
          within({ at: [x, y, 0.002], x: [...one.way, 0], y: [one.way[1], -one.way[0], 0] }, () =>
            turned([[from, a], [to, a], [to, b], [from, b]], material, { from: 0, to: PI, steps: 24 }),
          ); // prettier-ignore
      ring(0.006, 0.05, r - 0.028, r + 0.012, of.steel);
      ring(0.26, 0.55, 0.03, 0.062, of.brass);
    }
    // Its walls: sides, deck, back, and what lies on the cylinder beside the bore.
    for (const s of [-1, 1]) {
      // Open where the channel comes out.
      const [middle, r] = s < 0 ? [0.5, wide.in] : [0.44, wide.out],
        side = (low: number, high: number, near: number) =>
          plate(
            oblong(s * (edge - 0.015) - 0.015, s * (edge - 0.015) + 0.015, low, high),
            -0.62,
            near,
            of.cast,
            { back: false },
          );
      side(0, middle - r, -0.012);
      side(middle - r, middle + r, -r - 0.02);
      side(middle + r, deck, -0.012);
      plate(oblong(s * 0.69 - 0.17, s * 0.69 + 0.17, 0, 0.03), -0.62, -0.012, of.cast, { back: false });
    }
    plate(oblong(-edge, edge, deck - 0.03, deck), -0.62, -0.012, of.cast, { back: false });
    plate(oblong(-edge, edge, 0, deck), -0.64, -0.6, of.cast);
    // Over it the cams' house, its lid held by screws.
    const [a, b] = [intake.at(camAt), exhaust.at(camAt)],
      // As wide as the head, whatever lies in it.
      [left, right] = [
        engineShapes.petrol.stems.intake.at(camAt),
        engineShapes.petrol.stems.exhaust.at(camAt),
      ],
      hood = (r: number, foot: number): Point[] => [
        ...round(right[0], a[1], r, 10, 0, PI / 2),
        ...round(left[0], a[1], r, 10, PI / 2, PI),
        [left[0] - r, foot],
        [right[0] + r, foot],
      ];
    plate(hood(0.38, deck), -0.62, 0, of.cast, { holes: [hood(0.335, deck + 0.04)] });
    plate(hood(0.37, deck), -0.64, -0.6, of.cast);
    for (const s of [-1, 1]) {
      plate(oblong(s * 0.885 - 0.055, s * 0.885 + 0.055, deck, deck + 0.07, 0.012), -0.66, -0.008, of.cast);
    }
    for (const x of [-0.88, 0.88]) {
      for (const z of [-0.12, -0.5]) {
        nut([x, deck + 0.07, z], [0, 1, 0], 0.045, of.steel);
      }
    }
    // Cylinder: liner, water, wall.
    halved([[-1.13, half], [0, half], [0, half + 0.045], [-1.13, half + 0.045]], of.iron, 56); // prettier-ignore
    halved([[-1.0, 0.63], [-0.05, 0.63], [-0.05, 0.69], [-1.0, 0.69]], of.cast, 40); // prettier-ignore
    halved([[-0.05, half + 0.045], [0, half + 0.045], [0, 0.86], [-0.05, 0.86]], of.cast, 40); // prettier-ignore
    halved([[-1.14, half + 0.045], [-1.0, half + 0.045], [-1.0, 0.86], [-1.14, 0.86]], of.cast, 40); // prettier-ignore
    halved([[-0.99, half + 0.05], [-0.06, half + 0.05], [-0.06, half + 0.055], [-0.99, half + 0.055]], of.inside, 40); // prettier-ignore
    for (const x of [-0.77, 0.77]) {
      nut([x, -1.0, -0.2], [0, 1, 0], 0.055, of.steel);
      pipe([[x, -1.0, -0.2], [x, 0, -0.2]], 0.022, of.steel, 8); // prettier-ignore
    }
    const lead = soft([[0.0, roof + 0.78], [0.0, 1.3], [0.02, 1.7], [0.16, 1.95], [0.42, 1.86], [0.6, 1.4], [0.66, 0.6]]).map(([x, y], k): Place => [x, y, -Math.max(0, k - 10) * 0.032]); // prettier-ignore
    if (burnsByItself) {
      // Injector: whole, before its well, its line of thick steel. Behind it the glow plug's tip looks into the bowl.
      within({ at: [0, roof, 0], x: [0, 1, 0], y: [0, 0, 1] }, () => {
        turned([[-0.032, 0], [-0.03, 0.008], [-0.014, 0.018], [0, 0.03], [0.17, 0.033], [0.17, 0]], of.steel, { steps: 18 }); // prettier-ignore
        turned([[0.17, 0], [0.17, 0.058], [0.36, 0.064], [0.38, 0.05], [0.38, 0]], of.bright, { steps: 20 }); // prettier-ignore
        turned([[0.38, 0], [0.38, 0.05], [0.68, 0.05], [0.68, 0]], of.forged, { steps: 18 }); // prettier-ignore
        turned([[0.68, 0], [0.68, 0.066], [0.77, 0.066], [0.77, 0]], of.brass, { steps: 6 }); // prettier-ignore
        turned([[0.77, 0], [0.77, 0.034], [0.83, 0.024], [0.83, 0]], of.brass, { steps: 14 }); // prettier-ignore
      });
      pipe(lead, 0.018, of.steel, 10);
      within({ at: [0.075, 0, -0.15], x: [0, 1, 0], y: [0, 0, 1] }, () =>
        turned([[-0.085, 0], [-0.08, 0.01], [-0.07, 0.014], [0.02, 0.014], [0.02, 0]], of.glow, { steps: 14 }),
      ); // prettier-ignore
    } else {
      // Plug: whole, before its well.
      within({ at: [0.005, roof + 0.0, 0.0], x: [0, 1, 0], y: [0, 0, 1] }, () => {
        turned([[-0.005, 0], [-0.005, 0.045], [0.19, 0.05], [0.19, 0.075], [0.21, 0.075], [0.21, 0]], of.steel, { steps: 20 }); // prettier-ignore
        turned([[0.21, 0], [0.21, 0.092], [0.31, 0.092], [0.33, 0.06], [0.33, 0]], of.steel, { steps: 6 }); // prettier-ignore
        turned([[0.33, 0], [0.33, 0.052], [0.56, 0.042], [0.56, 0]], of.china, { steps: 18 }); // prettier-ignore
        turned([[0.52, 0], [0.52, 0.062], [0.72, 0.07], [0.80, 0.05], [0.80, 0]], of.rubber, { steps: 18 }); // prettier-ignore
        turned([[-0.028, 0], [-0.028, 0.009], [0, 0.012], [0, 0]], of.steel, { steps: 8 }); // prettier-ignore
      });
      pipe([[0.052, roof, 0], [0.052, roof - 0.045, 0], [-0.004, roof - 0.049, 0]], 0.010, of.steel, 8); // prettier-ignore
      pipe(lead, 0.032, of.rubber, 10);
    }
    // Chain and its wheels, behind.
    const low = -(top + 0.03),
      back = -0.74,
      gear = Math.min(0.29, (b[0] - a[0]) / 2 - 0.01);
    for (const [x, y] of [a, b]) {
      within({ at: [x, y, back] }, () => plate(toothed(gear, 0.035, 30), -0.04, 0.0, of.steel, { holes: [0, 1, 2].map((k) => round(0.58 * gear * cos(2.1 * k), 0.58 * gear * sin(2.1 * k), 0.2 * gear, 12)) })); // prettier-ignore
      spun([x, y, 0], [[-0.76, 0], [-0.76, 0.1], [0.1, 0.1], [0.1, 0]], of.steel, 24); // prettier-ignore
    }
    solids.swept(
      flat([[-0.16, low], [a[0] - gear, a[1]], ...round(a[0], a[1], gear, 8, PI, PI / 2), ...round(b[0], b[1], gear, 8, PI / 2, 0), [0.16, low]], back - 0.02),
      [[-0.022, -0.035], [0.022, -0.035], [0.022, 0.035], [-0.022, 0.035]], of.forged,
    ); // prettier-ignore

    // ---- Air: a rubber neck, the throttle sawn open, a trumpet with its filter. The injector looks into the channel.
    within({ at: [0, 0.5, 0] }, () => {
      const tube = (from: number, to: number, r: number, thick: number, material: number) => halfPipe([[from, 0, 0], [to, 0, 0]], r, r + thick, material, 18); // prettier-ignore
      tube(-0.86, -0.94, 0.158, 0.13, of.cast);
      tube(-0.94, -1.3, 0.165, 0.035, of.rubber);
      tube(-1.0, -1.05, 0.2, 0.012, of.steel);
      tube(-1.2, -1.25, 0.2, 0.012, of.steel);
      tube(-1.3, -2.1, 0.17, 0.055, of.cast);
      tube(-1.36, -1.42 + (mixes ? 0.03 : 0), 0.225, 0.05, of.cast);
      if (!mixes) {
        tube(-2.02, -2.1, 0.225, 0.05, of.cast);
      }
      if (!burnsByItself) {
        spun([plateAt, 0, 0], [[-0.36, 0], [-0.36, 0.022], [0.02, 0.022], [0.02, 0]], of.brass, 12); // prettier-ignore
        spun([plateAt, 0, 0], [[-0.40, 0], [-0.40, 0.11], [-0.27, 0.11], [-0.27, 0]], of.brass, 20); // prettier-ignore
      }
      within({ at: [-2.1, 0, 0], x: [-1, 0, 0], y: [0, 1, 0] }, () => {
        turned([[0, 0.17], [0.3, 0.18], [0.42, 0.25], [0.46, 0.33], [0.45, 0.345], [0.40, 0.265], [0.28, 0.2], [0, 0.19]], mixes ? of.cast : of.bright, mixes ? { from: 0, to: PI, steps: 40 } : { steps: 40 }); // prettier-ignore
      });
    });
    if (mixes) {
      layMixer();
    } else if (!burnsByItself) {
      within({ at: [-0.8, 0.838, 0], x: [0.617, -0.787, 0], y: [0.787, 0.617, 0] }, () => {
        turned([[0.34, 0], [0.34, 0.03], [0.2, 0.034], [0.2, 0.062], [-0.05, 0.062], [-0.05, 0.05], [-0.2, 0.05], [-0.2, 0]], of.brass, { steps: 18 }); // prettier-ignore
        turned([[0.17, 0.05], [0.17, 0.075], [0.0, 0.075], [0.0, 0.05]], of.rubber, { steps: 18 }); // prettier-ignore
      });
      pipe(soft([[-0.92, 0.995], [-1.15, 1.19], [-1.75, 1.2], [-2.7, 0.75], [-3.6, -0.2], [-4.1, -1.5], [-4.3, -2.9]]).map(([x, y], k): Place => [x, y, -0.035 * k]), 0.035, of.rubber, 10); // prettier-ignore
    }

    // ---- Exhaust: flange, a pipe sawn open as far as its bend, then whole.
    const place = flat(outward);
    halfPipe([[0.86, 0.44, 0], [0.93, 0.44, 0]], 0.138, 0.28, of.steel, 18); // prettier-ignore
    halfPipe(place.slice(0, 22), 0.142, 0.165, of.hot, 18);
    pipe(place.slice(21), 0.165, of.hot, 22, false);
    halfPipe([place[20], place[21]], 0.165, 0.2, of.steel, 20);
    within({ at: [2.45, -0.22, -0.02], x: [0.62, 0.79, 0], y: [0.79, -0.62, 0] }, () => {
      turned([[-0.17, 0], [-0.17, 0.035], [0.02, 0.035], [0.02, 0.075], [0.12, 0.075], [0.12, 0.05], [0.4, 0.045], [0.4, 0]], of.steel, { steps: 18 }); // prettier-ignore
      turned([[0.36, 0], [0.36, 0.055], [0.5, 0.05], [0.5, 0]], of.rubber, { steps: 14 }); // prettier-ignore
    });
    pipe(soft([[2.76, 0.175], [2.95, 0.38], [3.3, 0.45], [3.9, 0.0], [4.3, -1.2], [4.4, -2.7]]).map(([x, y], k): Place => [x, y, -0.02 - 0.04 * k]), 0.02, of.rubber, 8); // prettier-ignore
  });

  // ---- What moves.
  within({ group: by.piston, cut: 0 }, () => {
    /** The bowl's deepest place. */
    const floor = Math.max(0, ...bowl.map(([, deep]) => deep)),
      groove = (y: number, thick: number): Point[] => [[y + thick, half - 0.004], [y + thick, half - 0.04], [y, half - 0.04], [y, half - 0.004]], // prettier-ignore
      side: Point[] = [[crown, half - 0.004], ...groove(crown - 0.075, 0.018), ...groove(crown - 0.13, 0.018), ...groove(crown - 0.19, 0.03), [-0.12, half - 0.003]]; // prettier-ignore
    halved([...side, [-0.12, half - 0.04], [crown - 0.23, half - 0.07], ...(burnsByItself ? [[crown - 0.2, half - 0.1], [crown - floor - 0.055, half - 0.2], [crown - floor - 0.05, 0]] satisfies Point[] : [[crown - 0.09, half - 0.13], [crown - 0.065, 0], [crown, 0]] satisfies Point[]), ...bowl.map(([r, deep]): Point => [crown - deep, r])], of.bright, 56); // prettier-ignore
    for (const [y, thick] of [
      [crown - 0.075, 0.016],
      [crown - 0.13, 0.016],
      [crown - 0.19, 0.028],
    ] as const) {
      // prettier-ignore
      halved([[y + 0.001, half - 0.034], [y + thick, half - 0.034], [y + thick, half - 0.0005], [y + 0.001, half - 0.0005]], of.steel, 56); // prettier-ignore
    }
    // The boss that carries the pin, behind the rod.
    plate(round(0, 0, 0.17, 28), -0.4, -0.13, of.bright, { holes: [round(0, 0, 0.1, 24)] });
    plate([[-0.17, 0], [0.17, 0], [0.24, crown - 0.08 - floor], [-0.24, crown - 0.08 - floor]], -0.4, -0.13, of.bright); // prettier-ignore
    spun([0, 0, 0], [[-0.38, 0.055], [0.1, 0.055], [0.1, 0.1], [-0.38, 0.1]], of.steel, 28); // prettier-ignore
  });
  within({ group: by.rod }, () => {
    const eye = (x: number, inner: number, outer: number, thick: number) =>
      plate(round(x, 0, outer, 32), -thick, thick, of.forged, {
        holes: [round(x, 0, inner, 28)],
        bevel: 0.012,
      });
    eye(0, 0.1, 0.15, 0.1);
    eye(rodLong, 0.2, 0.265, 0.11);
    plate(round(0, 0, 0.112, 24), -0.102, 0.102, of.brass, { holes: [round(0, 0, 0.099, 24)] });
    plate(round(rodLong, 0, 0.212, 28), -0.112, 0.112, of.copper, { holes: [round(rodLong, 0, 0.199, 28)] });
    plate([[0.13, -0.085], [rodLong - 0.23, -0.13], [rodLong - 0.23, 0.13], [0.13, 0.085]], -0.035, 0.035, of.forged); // prettier-ignore
    for (const s of [-1, 1]) {
      plate(band([[0.12, s * 0.088], [rodLong - 0.22, s * 0.135]], 0.045), -0.08, 0.08, of.forged, { bevel: 0.01 }); // prettier-ignore
      plate(oblong(rodLong - 0.14, rodLong + 0.14, s * 0.285 - 0.05, s * 0.285 + 0.05, 0.02), -0.09, 0.09, of.forged, { bevel: 0.012 }); // prettier-ignore
      nut([rodLong + 0.14, s * 0.29, 0], [1, 0, 0], 0.045, of.steel);
    }
  });
  within({ group: by.crank, cut: Number.NaN }, () => {
    const web: Point[] = [...round(throwing, 0, 0.235, 14, -1.35, 1.35), ...round(0, 0, 0.6, 22, 1.95, 4.33)];
    plate(web, -0.36, -0.16, of.forged, { bevel: 0.025 });
    spun([throwing, 0, 0], [[-0.2, 0.06], [0.16, 0.06], [0.16, 0.2], [-0.2, 0.2]], of.steel, 32); // prettier-ignore
    spun([0, 0, 0], [[-3.4, 0], [-3.4, 0.17], [-0.36, 0.17], [-0.36, 0]], of.steel, 32); // prettier-ignore
    // Flywheel with the starter's ring.
    const holes = Array.from({ length: 6 }, (_, k) =>
      round(0.62 * cos((PI * k) / 3), 0.62 * sin((PI * k) / 3), 0.16, 20),
    );
    within({ at: [0, 0, -1.3] }, () => {
      plate(round(0, 0, 0.9, 72), -0.1, 0.02, of.iron, { holes });
      plate(round(0, 0, 1.16, 96), -0.24, 0.12, of.steel, { holes: [round(0, 0, 0.86, 72)], bevel: 0.02 });
      plate(toothed(1.24, 0.05, 110), -0.12, 0.0, of.forged, { holes: [round(0, 0, 1.14, 60)] });
      plate(round(0, 0, 0.32, 36), -0.1, 0.16, of.iron, { bevel: 0.02 });
      for (let k = 0; k < 6; k++) {
        nut(
          [0.24 * cos((PI * (k + 0.5)) / 3), 0.24 * sin((PI * (k + 0.5)) / 3), 0.16],
          [0, 0, 1],
          0.04,
          of.steel,
        );
      }
      plate(oblong(0.98, 1.15, -0.012, 0.012), 0.115, 0.123, of.white);
    });
  });
  for (const name of ['intake', 'exhaust'] as const) {
    const r = 5 * machine[name].head;
    within({ group: by[name] }, () => {
      turned([[-0.014, 0], [-0.014, r - 0.02], [0.006, r], [0.024, r - 0.004], [0.05, r * 0.62], [0.1, r * 0.33], [0.19, 0.034], [0.28, 0.028], [camAt - camRound - 0.03, 0.028], [camAt - camRound - 0.03, 0]], of[name === 'intake' ? 'steel' : 'hot'], { steps: 36 }); // prettier-ignore
      turned([[0.78, 0.03], [0.84, 0.03], [0.84, 0.13], [0.81, 0.14], [0.78, 0.075]], of.steel, { steps: 24 }); // prettier-ignore
      turned([[0.775, 0.148], [camAt - camRound - 0.02, 0.148], [camAt - camRound - 0.02, 0], [camAt - camRound, 0], [camAt - camRound, 0.158], [0.775, 0.158]], of.steel, { from: PI / 2 - 1.7, to: PI / 2 + 1.7 + PI, steps: 40 }); // prettier-ignore
    });
    within({ group: by[`${name}_spring`], x: [0, 1, 0], y: [0, 0, 1] }, () => {
      // Its axis is this frame's z, the group's x.
      const turns = 5.5,
        coil = Array.from({ length: 111 }, (_, k): Place => {
          const a = (2 * PI * turns * k) / 110;
          return [0.112 * cos(a), 0.112 * sin(a), 0.015 + (0.27 * k) / 110];
        });
      pipe(coil, 0.0165, of.steel, 8);
    });
    within({ group: by[`${name}_cam`] }, () => {
      const { opens, shuts, lift } = machine[name],
        long = (shuts - opens) / 2,
        lobe = Array.from({ length: 72 }, (_, k): Point => {
          const a = (2 * PI * k) / 72,
            from = Math.abs(a > PI ? a - 2 * PI : a) / (long / 2),
            out = camRound + (from < 1 ? 10 * lift * cos((PI / 2) * from) ** 2 : 0);
          return [out * cos(a), out * sin(a)];
        });
      plate(lobe, -0.09, 0.09, of.steel, { bevel: 0.012 });
    });
  }
  within({ group: by.throttle }, () => {
    plate(round(0, 0, 0.001, 3), -0.001, 0, of.brass);
    // A diesel takes all the air it can get.
    if (burnsByItself) {
      return;
    }
    within({ x: [1, 0, 0], y: [0, 0, 1] }, () =>
      plate(
        round(0, 0, 0.168, 40).filter(([, y]) => y <= 0.001),
        -0.012,
        0.012,
        of.brass,
      ),
    );
  });

  if (mixes) {
    const { left, right, hinge, deep } = mixer;
    within(
      { group: by.choke, x: [1, 0, 0], y: [0, 0, 1] },
      () =>
      plate(round(0, 0, 0.168, 40).filter(([, y]) => y <= 0.001), -0.008, 0.008, of.steel), // prettier-ignore
    );
    // A hollow drum of brass on an arm; the arm's short end pushes the needle.
    within({ group: by.float }, () => {
      const lies = 10 * carburettor.bowl.full + mixer.floor - hinge[1];
      plate(oblong(0.05, right - hinge[0] - 0.025, lies - 0.085, lies + 0.035, 0.03), -deep + 0.015, -0.04, of.brass, { bevel: 0.015 }); // prettier-ignore
      plate(oblong(-0.02, 0.12, -0.008, 0.008), -0.06, -0.045, of.steel);
      plate(oblong(-0.03, 0.0, -0.045, 0.01), -0.05, -0.02, of.steel);
      spun([0, 0, 0], [[-0.09, 0], [-0.09, 0.012], [-0.01, 0.012], [-0.01, 0]], of.steel, 12); // prettier-ignore
    });
    within({ group: by.needle, at: [left, 0.13, -0.004], x: [1, 0, 0], y: [0, 1, 0] }, () =>
      turned(
        [
          [-0.004, 0],
          [0.012, 0.012],
          [0.045, 0.012],
          [0.045, 0],
        ],
        of.steel,
        { steps: 14 },
      ),
    );
    within(
      { group: by.pool, x: [1, 0, 0], y: [0, 0, 1] },
      () =>
      plate(oblong(left, right, -deep, -0.003), 0, 0.002, of.petrol), // prettier-ignore
    );
    within(
      { group: by.tap },
      () =>
      plate(oblong(-0.03, 0.17, -0.02, 0.02, 0.015), 0.05, 0.075, of.red, { bevel: 0.006 }), // prettier-ignore
    );
  }

  // ---- Crankcase and what it stands on.
  within({ group: by.fixed, cut: 0 }, () => {
    const neck = 0.745,
      shell = (r: number, up: number): Point[] => [
        [-r * 0.95, up], [-r, up - 0.12], ...round(0, 0, r, 24, PI - 0.12, 2 * PI + 0.12), [r, up - 0.12], [r * 0.95, up],
      ]; // prettier-ignore
    plate(shell(0.78, neck), -0.62, 0, of.cast, { holes: [shell(0.685, neck - 0.02)] });
    plate(shell(0.77, neck), -0.66, -0.56, of.cast);
    for (const s of [-1, 1]) {
      plate(oblong(s * 0.8 - 0.07, s * 0.8 + 0.07, neck - 0.07, neck, 0.012), -0.7, -0.02, of.cast);
    }
    plate(round(0, 0, 0.3, 36), -0.56, -0.44, of.cast, { holes: [round(0, 0, 0.175, 28)], bevel: 0.02 });
    plate(round(0, 0, 0.215, 32), -0.56, -0.41, of.copper, { holes: [round(0, 0, 0.175, 28)] });
    bolts(
      Array.from({ length: 6 }, (_, k): Point => [0.255 * cos(k * 1.047), 0.255 * sin(k * 1.047)]),
      -0.44,
      0.03,
    );
    // Oil in its foot.
    plate([[-0.42, -0.535], [0.42, -0.535], ...round(0, 0, 0.682, 12, -0.905, -2.236)], -0.55, -0.02, of.dial); // prettier-ignore
    for (const s of [-1, 1]) {
      // Feet and the blocks under them.
      plate([[s * 0.62, -0.5], [s * 1.05, -0.62], [s * 1.05, -0.74], [s * 0.4, -0.74]], -0.6, -0.08, of.cast, { bevel: 0.02 }); // prettier-ignore
      plate(oblong(s * 0.86 - 0.3, s * 0.86 + 0.3, -1.4, -0.74, 0.03), -0.72, 0.05, of.bed, { bevel: 0.03 });
      nut([s * 0.93, -0.64, -0.25], [0, 1, 0], 0.07, of.steel);
    }
    // Bed: a cast table with slots, on which all of it stands.
    for (const z of [0.95, 0.15, -0.95, -2.05, -3.15, -4.25]) {
      plate(oblong(-6, 6, -1.62, -1.4), z - 0.98 + 0.1, z, of.bed, { bevel: 0.015 });
    }
    plate(oblong(-6, 6, -2.4, -1.66), -5.0, 0.8, of.bed, { bevel: 0.04 });
    // Both leads end in the bench's boxes.
    for (const [x, z] of [
      [-4.3, -1.6],
      [4.4, -1.95],
    ]) {
      plate(oblong(x - 0.5, x + 0.5, -1.4, -0.75, 0.04), z - 0.35, z + 0.35, of.bed, { bevel: 0.03 });
      nut([x + 0.3, -0.75, z + 0.1], [0, 1, 0], 0.06, of.steel);
    }
    // The brake behind the flywheel: its house hangs in its bearings, and an arm holds it against the scale.
    within({ at: [0, 0, -3.2] }, () => {
      plate(round(0, 0, 1.45, 64), -1.1, 0.4, of.bed, { bevel: 0.08 });
      plate(round(0, 0, 1.05, 56), 0.38, 0.46, of.bed, { bevel: 0.03 });
      bolts(
        Array.from({ length: 12 }, (_, k): Point => [
          1.25 * cos((k * PI) / 6 + 0.26),
          1.25 * sin((k * PI) / 6 + 0.26),
        ]),
        0.4,
        0.06,
      );
      plate([[1.2, -0.16], [3.3, -0.09], [3.3, 0.09], [1.2, 0.16]], 0.1, 0.24, of.bed, { bevel: 0.02 }); // prettier-ignore
      pipe([[3.15, 0, 0.17], [3.15, -0.42, 0.17]], 0.045, of.steel); // prettier-ignore
      plate(oblong(2.95, 3.35, -0.85, -0.4, 0.05), 0.02, 0.32, of.bright, { bevel: 0.02 });
      pipe([[3.15, -0.85, 0.17], [3.15, -1.4, 0.17]], 0.06, of.steel); // prettier-ignore
      for (const s of [-1, 1]) {
        plate([[s * 0.5, -1.2], [s * 1.3, -1.45], [s * 0.2, -1.45]], -0.8, 0.2, of.bed); // prettier-ignore
      }
    });
    // Starter, beside the flywheel.
    within({ at: [1.28, 0.6, -1.36], x: [0, 0, 1], y: [0, 1, 0] }, () => {
      turned([[-0.06, 0], [-0.06, 0.17], [0.1, 0.17], [0.1, 0]], of.steel, { steps: 14 }); // prettier-ignore
      turned([[0.1, 0], [0.1, 0.21], [0.16, 0.24], [0.78, 0.24], [0.84, 0.2], [0.84, 0.06], [0.9, 0.05], [0.9, 0]], of.iron, { steps: 36 }); // prettier-ignore
    });
    plate(band([[0.62, 0.5], [1.32, 0.6]], 0.3), -0.92, -0.82, of.cast, { bevel: 0.02 }); // prettier-ignore

    // ---- Workshop: a wall with a bench along it and a tall window; what hangs and lies there.
    const back = -17;
    plate([[-34, -11], [34, -11], [34, 24], [-34, 24]], back - 0.5, back, of.wall, { holes: [oblong(-15.5, -5.2, -0.5, 15)] }); // prettier-ignore
    plate(oblong(-15.5, -5.2, -0.5, 15), back - 1.2, back - 1.1, of.pane);
    for (let k = 0; k <= 4; k++) {
      plate(
        oblong(-15.5 + 2.575 * k - 0.09, -15.5 + 2.575 * k + 0.09, -0.5, 15),
        back - 1.05,
        back - 0.75,
        of.rubber,
      );
      plate(oblong(-15.5, -5.2, 3.1 * k - 0.6, 3.1 * k - 0.42), back - 1.05, back - 0.8, of.rubber);
    }
    plate(oblong(-15.9, -4.8, -0.9, -0.5), back - 0.5, back + 0.5, of.wall, { bevel: 0.05 });
    within({ y: [0, 0, -1] }, () => plate([[-34, -30], [34, -30], [34, 30], [-34, 30]], -11.1, -11, of.floor)); // prettier-ignore
    plate(oblong(-18, 18, -2.5, -1.9), back + 0.05, back + 6.5, of.wood, { bevel: 0.08 });
    for (const x of [-16, -8, 0, 8, 16]) {
      plate(oblong(x - 0.4, x + 0.4, -11, -2.5), back + 5, back + 6, of.wood);
    }
    // Spanners on their board, from 8 to 32 mm.
    plate(oblong(4.4, 13.8, -1.5, 2.9), back, back + 0.25, of.wood, { bevel: 0.05 });
    for (let k = 0; k < 9; k++) {
      const long = 1.2 + 0.2 * k,
        jaw = 0.17 + 0.026 * k;
      within({ at: [5.2 + 0.95 * k, 2.4, back + 0.25], x: [0, -1, 0], y: [1, 0, 0] }, () => {
        plate(
          bone(long, jaw * 0.7, jaw * 0.7).map(([x, y]): Point => [x, y * 0.45]),
          0.05,
          0.13,
          of.steel,
          { bevel: 0.02 },
        );
        plate(round(0, 0, jaw * 1.25, 20), 0.03, 0.17, of.steel, {
          holes: [round(0, 0, jaw * 0.75, 6)],
          bevel: 0.02,
        });
        plate([...round(long, 0, jaw * 1.3, 18, 0.62, 5.66), [long + jaw * 0.1, -jaw * 0.6], [long + jaw * 0.1, jaw * 0.6]], 0.03, 0.17, of.steel, { bevel: 0.02 }); // prettier-ignore
      });
    }
    // Vice and oil can.
    within({ at: [7.2, -1.9, back + 5.2] }, () => {
      plate([[-1.0, 0], [1.0, 0], [0.7, 0.5], [0.7, 1.35], [-0.2, 1.35], [-0.3, 0.7], [-1.0, 0.4]], -0.7, 0.5, of.bed, { bevel: 0.06 }); // prettier-ignore
      plate(oblong(0.75, 1.15, 0.3, 1.35, 0.05), -0.7, 0.5, of.bed, { bevel: 0.05 });
      pipe([[-1.6, 0.8, -0.1], [2.1, 0.8, -0.1]], 0.16, of.steel, 16); // prettier-ignore
      pipe([[2.0, 0.1, -0.1], [2.0, 1.5, -0.1]], 0.06, of.steel); // prettier-ignore
    });
    within({ at: [-13.5, -1.9, back + 4.6], x: [0, 1, 0], y: [1, 0, 0] }, () => {
      turned([[0, 0], [0, 0.6], [0.7, 0.6], [1.15, 0.12], [1.3, 0.1], [1.3, 0]], of.copper, { steps: 30 }); // prettier-ignore
      pipe([[1.2, 0, 0], [1.9, 0.6, 0], [2.3, 1.2, 0]], 0.05, of.copper, 10); // prettier-ignore
    });
    for (let k = 0; k < 60; k++) {
      rivet([-5.9 + 0.2 * k, -1.52, 0.952], [0, 0, 1], 0.018, of.steel);
    }
  });
  return solids.done();
}
