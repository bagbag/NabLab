import { carburettor } from './carburettor';
import { dieselGap } from './diesel-engine';
import { boosting } from './engine-boost';
import { pistonAt } from './engine-crank';
import { layDirect, layInjectorBody, layNeedle, needleLift, nozzleOf } from './engine-injector-parts';
import { coilCount } from './engine-load';
import { machines, sizesOf, turboBuilt, turboStart, wankel, type Machine, type MachineName, type TurboBuilt } from './engine-machine'; // prettier-ignore
import { exhaustStart, type ExhaustShape, type ExhaustSizes } from './exhaust-line';
import { gapOf } from './petrol-engine';
import type { PetrolShown } from './petrol-shown';
import { band, createSolids, oblong, round, type Place, type Point } from './solid-shapes';
import { fitted, valveSeats, type Camshaft } from './valve-train';

/**
 * The petrol engine or the diesel as solid bodies, sawn open in the plane z = 0, on its bench in a workshop. In DECIMETRES, so that the
 * light, its shadows and marks (fields/solid-light.wgsl) fall as on a machine of a man's size; y up from the crankshaft.
 *
 * Every engine is laid out in HEAD UNITS, decimetres as of the small engine, and drawn `unit` times larger: its bore over the
 * small one's. So one head serves both, with the machine's own stroke, rod, valves and ports; the gas's flow and the shaders
 * reckon in head units too.
 */
export const petrolMaterials = [
  'steel', 'forged', 'iron', 'cast', 'bright', 'brass', 'copper', 'rubber', 'bed', 'red', 'china', 'roof', 'hot', 'sawn',
  'sawn_steel', 'glow', 'wood', 'wall', 'floor', 'pane', 'dial', 'white', 'inside', 'petrol', 'leather', 'concrete', 'gasoil', 'coil', 'shut', 'shut_grip', 'open', 'open_grip', 'turbine', 'hotbulb', 'hotcut', 'rust', 'bare', 'duct', 'backing', 'wool',
] as const; // prettier-ignore
export const petrolGroups = [
  'fixed', 'head', 'piston', 'rod', 'crank', 'intake', 'exhaust', 'intake_spring', 'exhaust_spring', 'intake_cam',
  'exhaust_cam', 'throttle', 'choke', 'float', 'needle', 'pool', 'tap', 'intake_rocker', 'exhaust_rocker', 'intake_push',
  'exhaust_push', 'pintle', 'dynamo', 'lace',
  // Of a boosted engine (model/petrol-boost-parts.ts), placed by `boostPlaces`.
  'turbo', 'blades', 'smear', 'flap', 'push', 'lobe', 'other', 'joint',
] as const; // prettier-ignore
export const of = Object.fromEntries(petrolMaterials.map((name, k) => [name, k])) as Record<
    (typeof petrolMaterials)[number],
    number
  >,
  { PI, sin, cos, sqrt } = Math;
export const by = Object.fromEntries(petrolGroups.map((name, k) => [name, k])) as Record<
  (typeof petrolGroups)[number],
  number
>;
/** In head units: how far up the valves' stems the overhead cams turn and their base circle's radius. */
const camAt = 1.1,
  camRound = 0.16,
  /** Pushrod engines, in head units: where the rockers touch the stems, where their pivots stand from the middle, and how
   * high over the crankshaft the camshafts lie (set). */
  tipAt = 1.05,
  pivotAt = 0.8,
  camHigh = 1.2;
/** What a saw's cut through each material shows. */
export const petrolSawn: Readonly<Record<number, number>> = {
    [of.cast]: of.sawn, [of.iron]: of.sawn, [of.bright]: of.sawn_steel, [of.steel]: of.sawn_steel, [of.forged]: of.sawn_steel,
    [of.hot]: of.sawn_steel, [of.inside]: of.sawn, [of.roof]: of.sawn, [of.rubber]: of.rubber, [of.bed]: of.sawn, [of.turbine]: of.sawn, [of.hotbulb]: of.hotcut, [of.rust]: of.sawn, [of.duct]: of.sawn, [of.wool]: of.wool,
  }; // prettier-ignore

/**
 * The flywheel, the belt and the dynamo's pulley, in world decimetres. The wheel is an iron rim (7200 kg/m³) whose moment
 * of inertia is the set one, so its radius goes as the fifth root; hub and spokes are not counted. The small engine's rim
 * is 0.2 of its radius deep and wide, the big one's 0.15 deep and 0.14 wide (set). The pulley stands beside it (set), and
 * a flat belt joins the two.
 */
export function driveOf({ unit, gear }: EngineShape, inertia: number) {
  const big = gear === 'pushrods',
    share = big ? 0.14 : 0.2,
    /** Of its radius, inside the rim. */
    inner = big ? 0.85 : 0.8,
    radius = 10 * (inertia / ((PI / 2) * 7200 * share * (1 - inner ** 4))) ** 0.2,
    wide = share * radius,
    pulley = big ? 1.7 : 0.6,
    thick = big ? 0.12 : 0.05,
    y = big ? -7.6 : -0.62,
    // Far enough for the belt to pass from the one to the other, however large the wheel.
    x = Math.max(big ? 9.5 : 3.7, sqrt(Math.max(0, (radius + pulley + 0.4) ** 2 - y * y))),
    /** The wheel's middle behind the cut: its front stays behind what turns there. */
    z = -(big ? 1.2 * unit : 1.13) - wide / 2,
    lean = Math.atan2(y, x),
    apart = Math.hypot(x, y),
    half = Math.acos((radius - pulley) / apart),
    straight = apart * sin(half),
    around = radius * 2 * (PI - half),
    over = pulley * 2 * half,
    long = around + over + 2 * straight,
    /** The place `s` along the belt, against the way it runs, and `off` outside the wheels; and the way outward there. */
    at = (s: number, off = 0): Readonly<{ p: Point; out: Point }> => {
      let left = ((s % long) + long) % long;
      const on = (cx: number, cy: number, r: number, a: number) => ({
          p: [cx + (r + off) * cos(a), cy + (r + off) * sin(a)] as Point,
          out: [cos(a), sin(a)] as Point,
        }),
        line = (from: ReturnType<typeof on>, to: ReturnType<typeof on>, share: number) => ({
          p: [from.p[0] + share * (to.p[0] - from.p[0]), from.p[1] + share * (to.p[1] - from.p[1])] as Point,
          out: from.out,
        });
      if (left < around) {
        return on(0, 0, radius, lean + half + left / radius);
      }
      left -= around;
      if (left < straight) {
        return line(on(0, 0, radius, lean - half), on(x, y, pulley, lean - half), left / straight);
      }
      left -= straight;
      if (left < over) {
        return on(x, y, pulley, lean - half + left / pulley);
      }
      return line(on(x, y, pulley, lean + half), on(0, 0, radius, lean + half), (left - over) / straight);
    };
  return { radius, inner, wide, pulley, thick, x, y, z, long, around, straight, over, at };
}

/** `Placed` for each group: its middle, and where its own x points, as long as that is stretched. */
export function petrolPlaces(
  shape: EngineShape,
  {
    angle,
    lifts,
    turned,
    flywheel,
    hands,
    gap,
    carburettor: mixes,
    diesel,
    direct,
  }: Pick<
    PetrolShown,
    'angle' | 'lifts' | 'turned' | 'flywheel' | 'hands' | 'gap' | 'carburettor' | 'diesel' | 'direct'
  >,
) {
  const { top, stems, plateAt, unit, throwing, rodLong, machine, mixer } = shape,
    rim = top + (10 * gap) / unit,
    [s, c] = [sin(angle), cos(angle)],
    pin = [throwing * s, throwing * c] as const,
    high = pin[1] + sqrt(rodLong * rodLong - pin[0] * pin[0]),
    valve = (name: 'intake' | 'exhaust') => {
      const { way, at } = stems[name],
        open = (10 * lifts[name]) / unit,
        { opens, shuts } = machine[name],
        // A diesel's lie flush with its head.
        [x, y] = at((shape.kind === 'diesel' ? valveSeats.face : 0) - open),
        [u, v] = at(0.5),
        // At the middle of its lift a cam's nose points at what it works.
        turn = (angle - (opens + shuts) / 2) / 2,
        spring = [u, v + rim, way[0] * (1 - open / 0.36), way[1] * (1 - open / 0.36)];
      if (shape.gear === 'overhead') {
        const [a, b] = at(camAt),
          nose = [-way[0] * cos(turn) - way[1] * sin(turn), -way[1] * cos(turn) + way[0] * sin(turn)];
        return { valve: [x, y + rim, ...way], spring, cam: [a, b + rim, ...nose], rocker: none, push: none };
      }
      const { pivot, end, arm } = rockerOf(shape, name),
        tilt = Math.asin(open / arm),
        side = Math.sign(end[0] - pivot[0]),
        low = camHigh + camRound + open;
      return {
        valve: [x, y + rim, ...way],
        spring,
        // Gears turn the camshafts against the crank.
        cam: [end[0], camHigh, -sin(turn), cos(turn)],
        rocker: [pivot[0], pivot[1] + rim, cos(tilt), side * sin(tilt)],
        push: [end[0], low, 0, pivot[1] + rim - camHigh - camRound],
      };
    },
    none = [0, 0, 1, 0],
    [inlet, outlet] = [valve('intake'), valve('exhaust')],
    plate = 0.12 + 1.4 * hands.throttle,
    /** Of the choke's plate from upright; petrol in the bowl, and what is missing there. */
    choke = 1.5 - 1.4 * (mixes?.choke ?? 0),
    level = (10 * (mixes?.level ?? 0)) / unit,
    sinks = mixer.full - level,
    /** The float hangs on its arm and comes to lie on the floor. */
    hangs = -Math.asin(Math.min(0.62, sinks / mixer.arm)),
    drive = driveOf(shape, flywheel),
    // The belt runs clockwise as the crank does, without slip; `turned` never wraps.
    spun = (turned * drive.radius) / drive.pulley,
    { p: lace, out } = drive.at(-turned * drive.radius, drive.thick);
  const places = [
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
    inlet.rocker,
    outlet.rocker,
    inlet.push,
    outlet.push,
    pintle(shape, (diesel ?? direct)?.lift ?? 0, rim),
  ];
  // All of these are in head units; the dynamo's pulley and the belt's joint stand in the world's.
  return Float32Array.from(
    [
      ...places.map(([x, y, u, v]) => [unit * x!, unit * y!, u!, v!]),
      [drive.x, drive.y, sin(spun), cos(spun)],
      [lace[0], lace[1], -out[1], out[0]],
    ].flat(),
  );
}
/** Where the needle of an injector in the head stands: up its injector by what the eye sees of its lift. */
function pintle({ kind, roof }: EngineShape, lift: number, rim: number) {
  if (kind !== 'direct' && kind !== 'diesel') {
    return [0, 0, 1, 0];
  }
  const { at, back } = nozzleOf(kind, roof),
    up = needleLift * lift;
  return [at[0] + up * back[0], rim + at[1] + up * back[1], ...back];
}
/** A pushrod engine's rocker: its pivot and the end over its pushrod in the head's frame, and the arm to either end. */
function rockerOf({ stems }: Pick<EngineShape, 'stems'>, name: 'intake' | 'exhaust') {
  const tip = stems[name].at(tipAt),
    pivot: Point = [Math.sign(tip[0]) * pivotAt, tip[1] + 0.045],
    end: Point = [2 * pivot[0] - tip[0], tip[1]];
  return { pivot, end, arm: Math.abs(pivot[0] - tip[0]) };
}
/**
 * The carburettor in the head's frame: from the trumpet on the choke's plate, the throat with the main jet's mouth in its
 * floor, the throttle's plate, and behind that the idle jet's hole. Below, the bowl; its petrol stands `lip` under the
 * mouth. Throat and bowl have the sizes of `model/carburettor.ts` as the machine grows them.
 */
function mixerOf({ carburettor: { grown } }: Machine, unit: number) {
  const throat = (5 * carburettor.throat * grown) / unit,
    full = (10 * carburettor.bowl.full) / unit,
    floor = 0.5 - throat + 0.01 - (10 * carburettor.bowl.lip) / unit - full;
  return {
    choke: -2.24,
    throat: -1.88,
    plate: -1.5,
    hole: -1.42,
    /** The throat's radius, the petrol's height in the full bowl, and the height of the main jet's mouth. */
    narrow: throat,
    full,
    mouth: 0.5 - throat + 0.012,
    /** The bowl's left, right, floor, ceiling, and how far it reaches back. */
    left: -2.15,
    right: -1.6,
    floor,
    ceiling: floor + full + 0.007,
    deep: 0.2,
    /** Where the float's arm turns, and how long it is. */
    hinge: [-2.09, floor + full - 0.135],
    arm: 0.34,
    tap: [-2.62, floor + full - 0.175],
  } as const;
}
/** The piston's crown over the crankshaft, in head units. */
export const petrolCrown = ({ top, machine, unit }: EngineShape, angle: number) =>
  top - (10 * pistonAt(machine.crank, angle)) / unit;

export const petrolWords = ({
  kind,
  roof,
  ball,
  crown,
  stems,
  bowl,
  bowlAcross,
  plateAt,
  unit,
  half,
  intake,
  exhaust,
  ports,
  mixer,
  gear,
}: EngineShape) => {
  const bank = bankOf({ gear, kind }),
    vec = (at: Place) => `vec3f(${at.map((v) => v.toFixed(3)).join(', ')})`;
  return [
    ...petrolMaterials.map((name, k) => `const OF_${name.toUpperCase()} = ${k}u;`),
    ...petrolGroups.map((name, k) => `const BY_${name.toUpperCase()} = ${k}u;`),
    `const GROUPS = ${petrolGroups.length}u;`,
    `const UNIT = ${unit.toFixed(5)};`,
    `const BULB_R = ${bank.bulb.r}; const BULB_AT = ${vec(bank.bulb.at)};`,
    `const COIL_AT = ${vec(bank.coil)}; const COIL_PITCH = ${bank.pitch};`,
    `const CROWN = ${crown.toFixed(4)}; const HALF = ${half.toFixed(4)}; const ROOF = ${roof.toFixed(4)}; const BALL = ${ball.toFixed(4)};`,
    ...(['intake', 'exhaust'] as const).map(
      (name) =>
        `const ${name.toUpperCase()}_WAY = vec2f(${stems[name].way.map((v) => v.toFixed(5)).join(', ')}); const ${name.toUpperCase()}_WIDE = ${(name === 'intake' ? intake : exhaust).toFixed(4)};`,
    ),
    // The two-stroke's injector sprays into its bulb as a direct one does.
    `const DIRECT = ${kind === 'direct' || kind === 'bulb'};`,
    `const HOT_BULB = ${kind === 'bulb'};`,
    `const WANKEL = ${kind === 'wankel'};`,
    `const DIESEL = ${kind === 'diesel'}; const MIXER = ${kind === 'carburettor'}; const PLATE_AT = ${plateAt.toFixed(3)};`,
    `const PLATE_LONG = ${(ports.in - 0.008).toFixed(4)}; const BOWL_ACROSS = ${bowlAcross.toFixed(4)};`,
    `const CHOKE_AT = ${mixer.choke}; const THROAT_AT = ${mixer.throat}; const HOLE_AT = ${mixer.hole}; const MOUTH = ${mixer.mouth.toFixed(4)};`,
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
};

/** Where the load bank and the bulb stand, in the world's decimetres: the big engine's on the wall behind it, the small
 * one's at the front of its bench. `coil` is the middle of the first coil, the others follow at `pitch` along x; `half`
 * and `round` are a coil's half length and radius, `wire` its wire's; the knife switches' hinge and jaw are at `hinge`
 * and `jaw`, the frame reaches from `left` to `right` and `bottom` to `top`. */
/** The two-stroke's stands on the wall over its wheel, where the desk's panels leave it to be seen. */
export function bankOf({ gear, kind }: Pick<EngineShape, 'gear'> & { kind?: EngineShape['kind'] }) {
  const bank = wallBank(gear);
  if (kind !== 'bulb' && kind !== 'wankel') {
    return bank;
  }
  // The two-stroke's stands far off to the left. The Wankel's hangs before the bench, below the engine, where it is
  // seen whole and neither a part of the engine nor the desk is before it.
  const [across, down, forward] = kind === 'bulb' ? [-10, -5.8, 0] : [1.45, -1.52, 0.5],
    moved = ([x, y, z]: Place): Place => [x + across, y + down, z + forward];
  return {
    ...bank,
    coil: moved(bank.coil),
    hinge: bank.hinge + down,
    jaw: bank.jaw + down,
    left: bank.left + across,
    right: bank.right + across,
    bottom: bank.bottom + down,
    top: bank.top + down,
    bulb: { at: moved(bank.bulb.at), r: bank.bulb.r },
  };
}
function wallBank(gear: EngineShape['gear']) {
  return gear === 'pushrods'
    ? {
        coil: [6.2, 13.1, -16.15] as Place,
        pitch: 0.54,
        half: 0.9,
        round: 0.19,
        wire: 0.04,
        hinge: 11.0,
        jaw: 11.55,
        left: 5.8,
        right: 11.45,
        bottom: 10.6,
        top: 14.35,
        iron: 0.22,
        bulb: { at: [12.0, 13.2, -16.05] as Place, r: 0.3 },
      }
    : {
        coil: [-3.09, -0.34, 0.7] as Place,
        pitch: 0.155,
        half: 0.41,
        round: 0.055,
        wire: 0.013,
        hinge: -1.18,
        jaw: -0.98,
        left: -3.22,
        right: -1.56,
        bottom: -1.4,
        top: 0.16,
        iron: 0.055,
        bulb: { at: [-1.32, -0.55, 0.8] as Place, r: 0.2 },
      };
}

/** Bends through these places, softly. */
export const soft = (through: readonly Point[], steps = 8): Point[] =>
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
const beside = (line: readonly Point[], far: number | ((x: number) => number)) =>
  line.map((p, k): Point => {
    const off = typeof far === 'number' ? far : far(Math.abs(p[0])),
      a = line[Math.max(0, k - 1)],
      b = line[Math.min(line.length - 1, k + 1)],
      long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [p[0] - (off * (b[1] - a[1])) / long, p[1] + (off * (b[0] - a[0])) / long];
  });
const flat = (line: readonly Point[], z = 0): Place[] => line.map(([x, y]) => [x, y, z]);
/** A wheel with teeth. */
export const toothed = (r: number, high: number, teeth: number) =>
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
/** Middle lines of the channels in the head, from the valves outward, and the exhaust pipe's. */
const port = (one: Stem, side: -1 | 1, out: number): Point[] => [
  ...soft([one.at(0), one.at(0.13), [side * 0.52, 0.36], [side * 0.8, out]]),
  [side * 0.86, out],
];
/** The exhaust pipe's middle line, on from the valve's channel. */
export const outward = soft([[0.86, 0.44], [0.95, 0.44], [1.2, 0.4], [1.75, 0.17], [2.35, -0.35], [2.9, -0.72], [3.6, -0.8], [5.2, -0.8], [10, -0.8]], 7); // prettier-ignore
/** Of its places: where the exhaust is no longer sawn open, unless a turbine takes it before. */
export const sawnTo = 21;
/** The diesel's bowl: how deep below the crown at such places from its middle, all of it by as much as gives its volume. */
function dieselBowl({ bowl }: Machine, unit: number) {
  const wide = (5 * bowl.across) / unit,
    drawn = [[0, 0.05], [0.1, 0.0515], [0.22, 0.059], [0.36, 0.078], [0.5, 0.098], [0.62, 0.109], [0.72, 0.112], [0.81, 0.107], [0.89, 0.094], [0.95, 0.074], [0.985, 0.048], [1, 0.022], [1.004, 0]].map(([r, deep]): Point => [r! * wide, deep!]), // prettier-ignore
    // Each ring between two places holds what its mean depth gives, a little more where it deepens outward.
    holds = drawn.slice(1).reduce((sum, [r, deep], k) => {
      const [from, was] = drawn[k]!;
      return sum + (PI * (r - from) * (was * (2 * from + r) + deep * (from + 2 * r))) / 3;
    }, 0),
    by_ = (1000 * bowl.volume) / unit ** 3 / holds;
  return drawn.map(([r, deep]): Point => [r, deep * by_]);
}
/** What differs in shape between the engines: the head with its valves and channels, and the piston. All in head units. */
function shapeOf(
  name: MachineName,
  kind: 'petrol' | 'direct' | 'carburettor' | 'diesel' | 'bulb' | 'wankel',
) {
  const machine = machines[name],
    petrols = kind !== 'diesel',
    unit = machine.bore / machines.small.bore,
    units = (metres: number) => (10 * metres) / unit,
    half = units(machine.bore / 2),
    big = machine.gear === 'pushrods',
    /** Height of the roof over the rim, and radius of the ball that it is cut from; the diesel's head is all but flat. */
    roof = petrols ? units(machine.roof) : 0.004,
    ball = (half * half) / 2 / roof + roof / 2,
    /** From the gudgeon pin to the crown, and on down to the skirt's end: a slow engine's piston is long (set). */
    crown = (petrols ? 0.3 : 0.42) + (big ? 0.2 : 0),
    skirt = big ? 0.45 : 0.12,
    throwing = units(machine.crank.radius),
    rodLong = units(machine.crank.rod),
    /** From a valve's seat up along its stem, in the head's frame. */
    stem = (x: number): Stem => {
      const lean = x / ball,
        way: Point = [lean, sqrt(1 - lean * lean)];
      return { way, at: (t) => [way[0] * (ball + t), way[1] * (ball + t) + roof - ball] };
    },
    stems = { intake: stem(valveSeats.intake), exhaust: stem(valveSeats.exhaust) },
    intake = units(machine.intake.head / 2),
    exhaust = units(machine.exhaust.head / 2);
  return {
    machine,
    name,
    kind,
    /** Fed from a tank that a turbo or a blower fills: a closed pipe leads to its throttle, and no trumpet. */
    boost: 'none' as 'none' | 'turbo' | 'belt',
    gear: machine.gear,
    unit,
    half,
    roof,
    ball,
    crown,
    skirt,
    throwing,
    rodLong,
    /** How far down the liner goes from the rim, and the radius of the crankcase. */
    barrel: 2 * throwing + (big ? 0.5 : 0.3) + skirt + 0.03,
    around: throwing + 0.435,
    top: throwing + rodLong + crown,
    stems,
    /** Radii of the valves' heads. */
    intake,
    exhaust,
    /** Radii of the channels: the intake's, the exhaust's behind its valve, and the exhaust pipe's. */
    ports: {
      in: units(machine.pipes.intake.port / 2),
      out: 0.84 * exhaust,
      pipe: units(machine.pipes.exhaust.bore / 2),
    },
    /** Where the throttle's plate turns. */
    plateAt: kind === 'carburettor' ? -1.5 : -1.72,
    mixer: mixerOf(machine, unit),
    wayIn: port(stems.intake, -1, 0.5),
    wayOut: port(stems.exhaust, 1, 0.44),
    /** What its exhaust is made of, and how it is chosen (`withExhaust`). */
    sizes: machine.pipes.exhaust as ExhaustSizes,
    chosen: exhaustStart,
    /** Its turbo as one has built it (`withTurbo`). */
    built: turboStart,
    bowlAcross: units(machine.bowl.across / 2),
    bowl: petrols ? [] : dieselBowl(machine, unit),
  };
}
export type EngineShape = ReturnType<typeof shapeOf>;
/** The same engine with another camshaft in it. */
export const withCamshaft = (shape: EngineShape, cam: Camshaft): EngineShape => {
  const { intake, exhaust } = fitted(shape.name, cam);
  return { ...shape, machine: { ...shape.machine, intake, exhaust } };
};
/** The same engine with another exhaust: wider or narrower pipes, another silencer. */
export const withExhaust = (shape: EngineShape, chosen: ExhaustShape): EngineShape => ({
  ...shape,
  chosen,
  ports: { ...shape.ports, pipe: shape.ports.pipe * (chosen.width / shape.chosen.width) },
});
/** The same engine with its turbo built otherwise. */
export const withTurbo = (shape: EngineShape, built: TurboBuilt): EngineShape => ({
  ...shape,
  built,
  machine: { ...shape.machine, boost: turboBuilt(shape.machine.boost, built) },
});
/** What of the exhaust a picture of it shows: how wide the pipe is, and behind a turbine the silencer, too. */
export const exhaustSeen = ({ silencer, size, width }: ExhaustShape, boost: EngineShape['boost']) =>
  boost === 'turbo' ? `${width} ${silencer} ${size}` : `${width}`;
/** And of its turbo. (The airbox is not drawn: between compressor and engine is no room for it.) */
export const turboSeen = ({ wheels, nozzle, liftOff, gatePipe }: TurboBuilt) =>
  `${wheels} ${nozzle} ${liftOff} ${gatePipe}`;
/** dm of radius that a boosted engine's air tank has. */
export const tankRadius = ({ machine }: EngineShape) =>
  Math.cbrt((1000 * boosting.tank * sizesOf(machine).swept) / (5.5 * PI));
/** The cells that the gas in a head's cut is worked out on (runtime/petrol-flow.ts): how many, where the corner is in
 * head units and how wide one is, and dots to a square head unit of air as in the room. A long stroke needs room far
 * below the head, in coarser cells. */
export const headGrids = {
  pushrods: { size: [384, 240], low: [-2.72, -2.5], cell: 0.0145, dense: 1400 },
  overhead: { size: [480, 192], low: [-2.72, -0.93], cell: 0.01, dense: 2100 },
} as const;
/** m of exhaust that the cut shows: from the port on the ball of the roof to the grid's right end. */
export function drawnExhaust({ gear, unit, ball, stems }: EngineShape) {
  const { size, low, cell } = headGrids[gear === 'pushrods' ? 'pushrods' : 'overhead'];
  return ((low[0] + size[0] * cell - stems.exhaust.way[0] * ball) * unit) / 10;
}
const shapesOf = (name: MachineName) => ({
  petrol: shapeOf(name, 'petrol'),
  direct: shapeOf(name, 'direct'),
  carburettor: shapeOf(name, 'carburettor'),
  diesel: shapeOf(name, 'diesel'),
  // The two-stroke (model/hot-bulb-parts.ts) stands in the big engine's place; its numbers are the world's own.
  bulb: { ...shapeOf(name, 'petrol'), kind: 'bulb' as const, unit: 1 },
  // The Wankel (model/wankel-parts.ts) stands in the small engine's place, with its bench, wheel and dynamo.
  wankel: {
    ...shapeOf(name, 'petrol'),
    kind: 'wankel' as const,
    machine: { ...machines[name], boost: wankel.boost },
    sizes: wankel.pipes.exhaust,
  },
});
export const engineShapes = { small: shapesOf('small'), big: shapesOf('big') };
/** How wide the exhaust's channel is at x: from behind the valve to the pipe's. */
const outWide = ({ ports }: EngineShape, x: number) =>
  ports.out + (ports.pipe - ports.out) * Math.max(0, Math.min(1, (x - 0.5) / 0.36));
/** The throat's narrowing: how wide the way is there, by how far from its middle. */
const throatAt = ({ mixer, ports }: EngineShape, x: number) => {
  const off = x - mixer.throat,
    t = Math.min(1, Math.max(0, Math.abs(off) - 0.02) / (off < 0 ? 0.13 : 0.2));
  return mixer.narrow + (ports.in + 0.012 - mixer.narrow) * (0.5 - 0.5 * cos(PI * t));
};
/** Metres between the piston's crown at its top and the rim of the head. */
export const engineGap = (kind: EngineShape['kind'], compression: number, name: MachineName) =>
  kind === 'diesel' ? dieselGap(compression, machines[name]) : gapOf(compression, machines[name]);

/** How far from a line. */
export const offLine = (line: readonly Point[], x: number, y: number) => {
  let near = Infinity;
  for (let k = 1; k < line.length; k++) {
    const [a, b] = [line[k - 1], line[k]],
      [u, v] = [b[0] - a[0], b[1] - a[1]],
      t = Math.max(0, Math.min(1, ((x - a[0]) * u + (y - a[1]) * v) / (u * u + v * v || 1)));
    near = Math.min(near, Math.hypot(x - a[0] - t * u, y - a[1] - t * v));
  }
  return near;
};
/** The least of these distances, with its corners rounded off by about `r`. */
export const nearest = (all: readonly number[], r: number) =>
  -r * Math.log(all.reduce((sum, off) => sum + Math.exp(-off / r), 0));
/** The still walls round the gas in the cut, in the head's frame: to them, below 0 where gas can be. */
export function petrolWalls(shape: EngineShape, x: number, y: number) {
  const { kind, boost, roof, ball, wayIn, wayOut, half, ports } = shape,
    boosted = boost !== 'none',
    wide =
      kind === 'carburettor' && x > -2.05 && x < -1.6
        ? throatAt(shape, x)
        : x > -1.3
          ? ports.in
          : x > -2.1 || boosted
            ? ports.in + 0.012
            : ports.in + 0.022 + 0.155 * Math.max(0, Math.min(1, (-2.38 - x) / 0.18)) ** 1.5;
  return Math.min(
    // Cylinder and roof.
    Math.max(Math.abs(x) - half, y < 0 ? y : Math.hypot(x, y - roof + ball) - ball),
    offLine([...wayIn, [boosted ? -2.1 : -2.58, 0.5]], x, y) - wide,
    offLine([...wayOut, ...outward.slice(1, boosted ? sawnTo + 1 : undefined)], x, y) - outWide(shape, x),
    // The room before the trumpet. What a boosted engine has instead: `boostGas`.
    boosted ? Infinity : Math.max(x + 2.57, Math.abs(y - 0.5) - 0.44),
  );
}
/** Where the injector's tip is, and which way it sprays: at the back of the intake's valve. */
export const petrolSpray = { at: [-0.572, 0.547], way: [0.617, -0.787] } as const;

/** The diesel's six jets: at what height of the head's frame they leave the nozzle, and which way in the cut (set: 15° down). */
export const petrolJets = 'const NOZZLE = -0.02; const JET = vec2f(0.9659, -0.2588);';

export function layPetrol(shape: EngineShape) {
  const { kind, roof, ball, crown, top, stems, plateAt, wayIn, wayOut, bowl, unit, half, ports, mixer, throwing, rodLong, machine, barrel, around, skirt, gear } = shape, // prettier-ignore
    big = gear === 'pushrods';
  const burnsByItself = kind === 'diesel',
    mixes = kind === 'carburettor',
    solids = createSolids(petrolSawn),
    /** What the big engine's body is cast of and painted, and the small one's. */
    body = big ? of.iron : of.cast,
    coat = big ? of.bed : of.cast,
    /** Where the big one's fuel lines end, in the head's frame: inside the tank of `laySupply`. */
    floor = -4 / unit - shape.top - 0.5,
    /** How far behind the cut a fuel line goes at x: a boosted engine's round the back of its air tank. */
    round_ = (x: number) => {
      const t = Math.max(0, Math.min(1, (-1.0 - x) / 1.2));
      return shape.boost === 'none' ? 0 : t * t * (3 - 2 * t) * (tankRadius(shape) / unit + 0.1);
    },
    { plate, turned, within, pipe, halfPipe, nut } = solids,
    /** Round an axis along z, or one that stands upright with only its half behind the cut. */
    spun = (at: Place, profile: readonly Point[], material: number, steps = 32) =>
      within({ at, x: [0, 0, 1], y: [0, 1, 0] }, () => turned(profile, material, { steps })),
    halved = (profile: readonly Point[], material: number, steps = 40) =>
      within({ x: [0, 1, 0], y: [1, 0, 0] }, () => turned(profile, material, { from: 0, to: PI, steps })),
    /** A hollow behind the cut: its sides and its back. All of its outline is seen from `middle`. */
    hollow = (
      outline: readonly Point[],
      deep: number,
      material: number,
      around = 0.03,
      middle: readonly number[] = [0, 1].map(
        (i) => outline.reduce((sum, q) => sum + q[i]!, 0) / outline.length,
      ),
    ) => {
      const grown = outline.map(([x, y]): Point => {
        const [u, v] = [x - middle[0]!, y - middle[1]!],
          more = 1 + around / (Math.hypot(u, v) || 1);
        return [middle[0]! + more * u, middle[1]! + more * v];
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
    const { left, right, floor, ceiling, deep, throat, hole, mouth } = mixer,
      thick = 0.035,
      idle = right + 0.05,
      steps = Array.from({ length: 25 }, (_, k) => -2.025 + (0.36 * k) / 24);
    // The throat's ring, sawn along the pipe.
    within(
      { at: [0, 0.5, 0], x: [-1, 0, 0], y: [0, 1, 0] },
      () =>
      turned([...steps.map((x): Point => [-x, throatAt(shape, x)]), [1.665, ports.in + 0.014], [2.025, ports.in + 0.014]], body, { from: 0, to: PI, steps: 36 }), // prettier-ignore
    );
    // The bowl: its walls in the cut, and its back.
    plate(oblong(left - thick, right + thick, floor - thick, ceiling + 0.012, 0.03), -deep, 0, body, { holes: [oblong(left, right, floor, ceiling, 0.02)] }); // prettier-ignore
    plate(oblong(left - thick, right + thick, floor - thick, ceiling, 0.03), -deep - thick, -deep, body);
    plate(
      oblong(left - 0.055, right + 0.055, mixer.hinge[1] - 0.01, mixer.hinge[1] + 0.03),
      -deep - 0.02,
      -deep + 0.05,
      body,
      {
        bevel: 0.01,
      },
    );
    // The main jet and the tube that it feeds, up to the throat's floor.
    halfPipe([[throat, floor + 0.03, 0.002], [throat, mouth, 0.002]], 0.014, 0.03, of.brass, 14); // prettier-ignore
    halfPipe([[throat, floor + 0.012, 0.002], [throat, floor + 0.04, 0.002]], 0.0085, 0.05, of.brass, 6); // prettier-ignore
    pipe([[throat, floor + 0.01, -0.001], [throat, mouth, -0.001]], 0.0125, of.petrol, 10); // prettier-ignore
    // The idle jet's own way: up beside the bowl and under the pipe to its hole behind the throttle.
    const path = [[idle, floor + 0.05, 0.002], [idle, Math.max(0.2, floor + 0.06), 0.002], [idle + 0.02, 0.235, 0.002], [hole - 0.02, 0.245, 0.002], [hole, 0.27, 0.002], [hole, 0.335, 0.002]] satisfies Place[]; // prettier-ignore
    plate(oblong(right, hole + 0.06, floor, 0.31, 0.02), -0.14, 0, body, { bevel: 0.006 });
    pipe(path.map(([x, y]): Place => [x, y, -0.002]), 0.012, of.petrol, 8); // prettier-ignore
    halfPipe([[right - 0.012, floor + 0.05, 0.002], [idle + 0.012, floor + 0.05, 0.002]], 0.01, 0.018, of.brass, 8); // prettier-ignore
    pipe([[right - 0.012, floor + 0.05, -0.001], [idle, floor + 0.05, -0.001]], 0.009, of.petrol, 8); // prettier-ignore
    // The pump's thin spout over the throat.
    pipe([[throat - 0.03, 0.76, -0.03], [throat - 0.03, 0.655, -0.03], [throat - 0.01, 0.625, -0.03]], 0.012, of.brass, 8); // prettier-ignore
    spun([throat - 0.03, 0.8, -0.05], [[-0.1, 0], [-0.1, 0.06], [0.03, 0.06], [0.03, 0]], of.brass, 20); // prettier-ignore
    pipe(soft([[throat - 0.03, 0.8], [throat - 0.2, 0.78], [left - 0.14, 0.5], [left - 0.1, mixer.hinge[1] + 0.01], [left, floor + 0.085]]).map(([x, y]): Place => [x, y, -0.27]), 0.014, of.copper, 8); // prettier-ignore
    // Where petrol comes in: the needle's seat, the tap, the tank over it.
    const way = mixer.tap[1];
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

  /** Over an overhead engine's head: the cams' house, its lid held by screws, and the chain to them behind. */
  function layCamHouse(deck: number) {
    const { intake, exhaust } = stems;
    // Over it the cams' house, its lid held by screws.
    const [a, b] = [intake.at(camAt), exhaust.at(camAt)],
      // As wide as the head, whatever lies in it.
      [left, right] = [
        engineShapes.small.petrol.stems.intake.at(camAt),
        engineShapes.small.petrol.stems.exhaust.at(camAt),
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
  }

  /** The exhaust channel's inner face behind the cut, which widens from the valve to the pipe. */
  function lining(way: readonly Point[]) {
    const around_ = (k: number, a: number) => {
      const [before, at, after] = [way[Math.max(0, k - 1)]!, way[k]!, way[Math.min(way.length - 1, k + 1)]!],
        long = Math.hypot(after[0] - before[0], after[1] - before[1]),
        n = [-(after[1] - before[1]) / long, (after[0] - before[0]) / long] as const,
        r = outWide(shape, at[0]) + 0.004;
      return {
        place: [at[0] + r * cos(a) * n[0], at[1] + r * cos(a) * n[1], r * sin(a) - 0.004] as Place,
        look: [-cos(a) * n[0], -cos(a) * n[1], -sin(a)] as Place,
      };
    };
    for (let k = 0; k + 1 < way.length; k++) {
      for (let j = 0; j < 14; j++) {
        const [u, v] = [PI * (1 + j / 14), PI * (1 + (j + 1) / 14)],
          corners = [around_(k, u), around_(k + 1, u), around_(k + 1, v), around_(k, v)];
        solids.leaf(corners.map((one) => one.place), corners.map((one) => one.look), of.inside); // prettier-ignore
      }
    }
  }

  /** The injector at the intake's port, and its fuel line. */
  function layInjector() {
    within({ at: [-0.8, 0.838, 0], x: [0.617, -0.787, 0], y: [0.787, 0.617, 0] }, () => {
      turned([[0.34, 0], [0.34, 0.03], [0.2, 0.034], [0.2, 0.062], [-0.05, 0.062], [-0.05, 0.05], [-0.2, 0.05], [-0.2, 0]], of.brass, { steps: 18 }); // prettier-ignore
      turned([[0.17, 0.05], [0.17, 0.075], [0.0, 0.075], [0.0, 0.05]], of.rubber, { steps: 18 }); // prettier-ignore
    });
    const down: readonly Point[] = big
      ? [
          [-3.6, -0.2],
          [-3.8, -2.5],
          [-3.8, floor],
        ]
      : [
          [-3.6, -0.2],
          [-4.1, -1.5],
          [-4.3, -2.9],
        ];
    pipe(soft([[-0.92, 0.995], [-1.15, 1.19], [-1.75, 1.2], [-2.7, 0.75], ...down]).map(([x, y], k): Place => [x, y, (big ? Math.max(-0.035 * k, -0.235) : -0.035 * k) - round_(x)]), 0.035, big ? of.copper : of.rubber, 10); // prettier-ignore
  }

  // ---- Head: three pieces of its section between the channels, what they enclose, its walls.
  const out = (x: number) => outWide(shape, x);
  const engine = (group: number, cut: number, work: () => void) => within({ group, cut, scale: unit }, work);
  engine(by.head, 0, () => {
    const { intake, exhaust } = stems,
      // Left of a line that runs out to the left lies its lower wall.
      [inLow, inHigh] = [beside(wayIn, ports.in), beside(wayIn, -ports.in)],
      [outHigh, outLow] = [beside(wayOut, out), beside(wayOut, (x) => -out(x))],
      under = (x: number) => sqrt(ball * ball - x * x) - ball + roof,
      arc = (from: number, to: number, steps = 12): Point[] =>
        Array.from({ length: steps + 1 }, (_, k) => {
          const x = from + ((to - from) * k) / steps;
          return [x, under(x)];
        }),
      edge = 0.86,
      deck = 0.8,
      well = (one: typeof intake): Point[] => {
        const [a, b] = [one.at(0.52), one.at(0.72)],
          [x, y] = [one.way[1] * 0.14, -one.way[0] * 0.14];
        return [[a[0] - x, a[1] - y], [a[0] + x, a[1] + y], [b[0] + x, b[1] + y], [b[0] - x, b[1] - y]];
      }, // prettier-ignore
      plugWell = oblong(-0.085, 0.095, 0.32, 0.76),
      away = (line: readonly Point[], r: number) => (x: number, y: number) => offLine(line, x, y) - r,
      nozzle = nozzleOf('direct', roof),
      /** What no water may come near, beside the head's faces and the gas: how far from each. */
      dry = [
        away([[0, 0], [0, 0.5]], 0.05),
        ...[plugWell, well(intake), well(exhaust)].map((one) => away([...one, one[0]!], 0)),
        ...([[intake, shape.intake], [exhaust, shape.exhaust]] as const).flatMap(([{ at, way: [u, v] }, r]) => {
          const [x, y] = at(0.028);
          return [away([at(0.2), at(0.55)], 0.062), away([[x - v * r, y + u * r], [x + v * r, y - u * r]], 0.03)];
        }),
        ...(kind === 'petrol' ? [away([petrolSpray.at, [-0.92, 0.995]], 0.07)] : []),
        ...(kind === 'direct' ? [away([nozzle.at, [nozzle.at[0] + 0.6 * nozzle.back[0], nozzle.at[1] + 0.6 * nozzle.back[1]]], 0.05)] : []),
      ], // prettier-ignore
      /** How far on to where water may no longer be: the same thickness for all walls (set). */
      room = (x: number, y: number) =>
        nearest([edge - Math.abs(x), y + 0.02, deck + (big ? 0 : 0.015) - y, petrolWalls(shape, x, y), ...dry.map((off) => off(x, y))], 0.012) - 0.045, // prettier-ignore
      /** The water's rooms, each all that is seen from a place in it, where the engine leaves it any. */
      water = (...from: readonly Point[]) =>
        from
          .filter(([x, y]) => room(x, y) > 0.01)
          .map(([x, y]) => ({
            middle: [x, y],
            outline: round(0, 0, 1, 120).map(([u, v]): Point => {
              let far = 0;
              for (let on = 1; on > 5e-4; far += on) {
                on = Math.max(0, room(x + far * u, y + far * v));
              }
              return [x + far * u, y + far * v];
            }),
          })),
      [left, right, over] = [
        water(kind === 'direct' ? [-0.77, 0.22] : [-0.7, 0.15]),
        water([0.7, 0.14]),
        water([-0.63, 0.73], [0.62, 0.71], [-0.15, 0.5], [0.16, 0.5]),
      ];
    plate([...inLow, [-edge, -0.004], [-half, -0.004], ...arc(-half, inLow[0][0] - 0.02)], -0.012, 0, body, { holes: left.map((one) => one.outline) }); // prettier-ignore
    plate([...outLow, [edge, -0.004], [half, -0.004], ...arc(half, outLow[0][0] + 0.02)], -0.012, 0, body, {
      holes: right.map((one) => one.outline),
    });
    plate(
      [...inHigh.toReversed(), ...arc(inHigh[0][0] + 0.004, outHigh[0][0] - 0.004), ...outHigh, [edge, deck], [-edge, deck]],
      -0.012, 0, body, { holes: [well(intake), well(exhaust), plugWell, ...over.map((one) => one.outline)] },
    ); // prettier-ignore
    for (const { outline, middle } of [...left, ...right, ...over]) {
      hollow(outline, 0.22, of.inside, 0.03, middle);
    }
    hollow(well(intake), 0.17, of.inside, 0.01);
    hollow(well(exhaust), 0.17, of.inside, 0.01);
    hollow(plugWell, 0.12, of.inside);
    // A hair behind the head's own face.
    halfPipe(flat(wayIn, -0.004), ports.in, ports.in + 0.02, of.bright, 14);
    lining(wayOut);
    // The roof over the bore, open where the valves sit (fields/petrol-look.wgsl leaves those out).
    halved(
      [...arc(0, half, 14).map(([x, y]): Point => [y, x]), ...arc(half, 0, 14).map(([x, y]): Point => [y + 0.012, x])],
      of.roof, 48,
    ); // prettier-ignore
    for (const [one, r] of [
      [stems.intake, shape.intake],
      [stems.exhaust, shape.exhaust],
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
      const [middle, r] = s < 0 ? [0.5, ports.in] : [0.44, ports.pipe],
        side = (low: number, high: number, near: number) =>
          plate(
            oblong(s * (edge - 0.015) - 0.015, s * (edge - 0.015) + 0.015, low, high),
            -0.62,
            near,
            body,
            { back: false },
          );
      side(0, middle - r, -0.012);
      side(middle - r, middle + r, -r - 0.02);
      side(middle + r, deck, -0.012);
      plate(oblong(s * 0.69 - 0.17, s * 0.69 + 0.17, 0, 0.03), -0.62, -0.012, body, { back: false });
    }
    plate(oblong(-edge, edge, deck - 0.03, deck), -0.62, -0.012, body, { back: false });
    plate(oblong(-edge, edge, 0, deck), -0.64, -0.6, coat);
    if (!big) {
      layCamHouse(deck);
    } else {
      // The rockers' posts and their shafts.
      for (const name of ['intake', 'exhaust'] as const) {
        const [px, py] = rockerOf(shape, name).pivot;
        plate([[px - 0.11, deck], [px + 0.11, deck], [px + 0.06, py], [px - 0.06, py]], -0.3, -0.13, of.iron, { bevel: 0.012 }); // prettier-ignore
        spun([px, py, 0], [[-0.32, 0], [-0.32, 0.035], [0.05, 0.035], [0.05, 0]], of.steel, 18); // prettier-ignore
        nut([px, py, 0.05], [0, 0, 1], 0.045, of.steel);
      }
    }

    // Cylinder: liner, water, wall.
    const end = -barrel;
    halved([[end + 0.01, half], [0, half], [0, half + 0.045], [end + 0.01, half + 0.045]], of.iron, 56); // prettier-ignore
    halved([[end + 0.14, 0.63], [-0.05, 0.63], [-0.05, 0.69], [end + 0.14, 0.69]], coat, 40); // prettier-ignore
    halved([[-0.05, half + 0.045], [0, half + 0.045], [0, 0.86], [-0.05, 0.86]], body, 40); // prettier-ignore
    halved([[end, half + 0.045], [end + 0.14, half + 0.045], [end + 0.14, 0.86], [end, 0.86]], body, 40); // prettier-ignore
    halved([[end + 0.15, half + 0.05], [-0.06, half + 0.05], [-0.06, half + 0.055], [end + 0.15, half + 0.055]], of.inside, 40); // prettier-ignore
    for (const x of [-0.77, 0.77]) {
      nut([x, end + 0.14, -0.2], [0, 1, 0], 0.055, of.steel);
      pipe([[x, end + 0.14, -0.2], [x, 0, -0.2]], 0.022, of.steel, 8); // prettier-ignore
    }
    const lead = soft([[0.0, roof + 0.78], [0.0, 1.3], [0.02, 1.7], [0.16, 1.95], [0.42, 1.86], [0.6, 1.4], [0.66, 0.6]]).map(([x, y], k): Place => [x, y, -Math.max(0, k - 10) * 0.032]); // prettier-ignore
    if (burnsByItself) {
      // Injector: sawn open, its line of thick steel from above. Behind it the glow plug's tip looks into the bowl.
      layInjectorBody(solids, of, nozzleOf('diesel', roof), of.gasoil, lead);
      within({ at: [0.075, 0, -0.15], x: [0, 1, 0], y: [0, 0, 1] }, () =>
        turned([[-0.085, 0], [-0.08, 0.01], [-0.07, 0.014], [0.02, 0.014], [0.02, 0]], of.glow, { steps: 14 }),
      ); // prettier-ignore
    } else {
      // Plug: whole, before its well.
      within({ at: [0.005, roof + 0.0, 0.0], x: [0, 1, 0], y: [0, 0, 1] }, () => layPlug(solids));
      pipe([[0.052, roof, 0], [0.052, roof - 0.045, 0], [-0.004, roof - 0.049, 0]], 0.010, of.steel, 8); // prettier-ignore
      pipe(lead, 0.032, of.rubber, 10);
    }
    // ---- Air: a rubber neck, the throttle sawn open, a trumpet with its filter. The injector looks into the channel.
    within({ at: [0, 0.5, 0] }, () => {
      const tube = (from: number, to: number, r: number, thick: number, material: number) => halfPipe([[from, 0, 0], [to, 0, 0]], r, r + thick, material, 18); // prettier-ignore
      tube(-0.86, -0.94, ports.in, 0.13, body);
      tube(-0.94, -1.3, ports.in + 0.007, 0.035, big ? of.iron : of.rubber);
      tube(-1.0, -1.05, ports.in + 0.042, 0.012, of.steel);
      tube(-1.2, -1.25, ports.in + 0.042, 0.012, of.steel);
      tube(-1.3, -2.1, ports.in + 0.012, 0.055, body);
      tube(-1.36, -1.42 + (mixes ? 0.03 : 0), ports.in + 0.067, 0.05, body);
      if (!mixes) {
        tube(-2.02, -2.1, ports.in + 0.067, 0.05, body);
      }
      if (!burnsByItself) {
        spun([plateAt, 0, 0], [[-0.36, 0], [-0.36, 0.022], [0.02, 0.022], [0.02, 0]], of.brass, 12); // prettier-ignore
        spun([plateAt, 0, 0], [[-0.40, 0], [-0.40, 0.11], [-0.27, 0.11], [-0.27, 0]], of.brass, 20); // prettier-ignore
      }
      if (shape.boost === 'none') {
        within({ at: [-2.1, 0, 0], x: [-1, 0, 0], y: [0, 1, 0] }, () => {
          turned([[0, 0.17], [0.3, 0.18], [0.42, 0.25], [0.46, 0.33], [0.45, 0.345], [0.40, 0.265], [0.28, 0.2], [0, 0.19]].map(([a, r]): Point => [a!, r! + ports.in - 0.158]), mixes || big ? body : of.bright, mixes ? { from: 0, to: PI, steps: 40 } : { steps: 40 }); // prettier-ignore
        });
      }
    });
    if (mixes) {
      layMixer();
    } else if (kind === 'direct') {
      layDirect(solids, of, roof, of.petrol, round_, big ? floor : undefined);
    } else if (!burnsByItself) {
      layInjector();
    }

    // ---- Exhaust: flange, a pipe sawn open as far as its bend, then whole.
    const place = flat(outward),
      r = ports.pipe;
    halfPipe([[0.86, 0.44, 0], [0.93, 0.44, 0]], r, r + 0.142, of.steel, 18); // prettier-ignore
    halfPipe(place.slice(0, 22), r + 0.004, r + 0.027, of.hot, 18);
  });

  // ---- What moves.
  engine(by.piston, 0, () => {
    /** The bowl's deepest place. */
    const deepest = Math.max(0, ...bowl.map(([, deep]) => deep)),
      groove = (y: number, thick: number): Point[] => [[y + thick, half - 0.004], [y + thick, half - 0.04], [y, half - 0.04], [y, half - 0.004]], // prettier-ignore
      side: Point[] = [[crown, half - 0.004], ...groove(crown - 0.075, 0.018), ...groove(crown - 0.13, 0.018), ...groove(crown - 0.19, 0.03), [-skirt, half - 0.003]]; // prettier-ignore
    halved([...side, [-skirt, half - 0.04], [crown - 0.23, half - 0.07], ...(burnsByItself ? [[crown - 0.2, half - 0.1], [crown - deepest - 0.055, half - 0.2], [crown - deepest - 0.05, 0]] satisfies Point[] : [[crown - 0.09, half - 0.13], [crown - 0.065, 0], [crown, 0]] satisfies Point[]), ...bowl.map(([r, deep]): Point => [crown - deep, r])], of.bright, 56); // prettier-ignore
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
    plate([[-0.17, 0], [0.17, 0], [0.24, crown - 0.08 - deepest], [-0.24, crown - 0.08 - deepest]], -0.4, -0.13, of.bright); // prettier-ignore
    spun([0, 0, 0], [[-0.38, 0.055], [0.1, 0.055], [0.1, 0.1], [-0.38, 0.1]], of.steel, 28); // prettier-ignore
  });
  engine(by.rod, Number.NaN, () => {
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
  engine(by.crank, Number.NaN, () => {
    const balance = around - 0.18,
      web: Point[] = [...round(throwing, 0, 0.235, 14, -1.35, 1.35), ...round(0, 0, balance, 22, 1.95, 4.33)];
    plate(web, -0.36, -0.16, of.forged, { bevel: 0.025 });
    spun([throwing, 0, 0], [[-0.2, 0.06], [0.16, 0.06], [0.16, 0.2], [-0.2, 0.2]], of.steel, 32); // prettier-ignore
    spun([0, 0, 0], [[-0.75, 0], [-0.75, 0.17], [-0.36, 0.17], [-0.36, 0]], of.steel, 32); // prettier-ignore
    if (big) {
      // The pinion that turns both camshafts, each with a wheel of twice its teeth.
      within({ at: [0, 0, -0.95] }, () => plate(toothed(Math.hypot(rockerOf(shape, 'intake').end[0], camHigh) / 3, 0.03, 32), 0, 0.1, of.steel)); // prettier-ignore
    }
  });
  for (const name of ['intake', 'exhaust'] as const) {
    const r = shape[name],
      /** Where the stem ends: under a cam's cup, or at the rocker. */
      tall = big ? tipAt : camAt - camRound - 0.03,
      { opens, shuts, lift } = machine[name],
      long = (shuts - opens) / 2,
      /** A cam's outline, its nose along x. */
      lobe = Array.from({ length: 72 }, (_, k): Point => {
        const a = (2 * PI * k) / 72,
          from = Math.abs(a > PI ? a - 2 * PI : a) / (long / 2),
          off = camRound + (from < 1 ? ((10 * lift) / unit) * cos((PI / 2) * from) ** 2 : 0);
        return [off * cos(a), off * sin(a)];
      });
    engine(by[name], Number.NaN, () => {
      turned([[-valveSeats.face, 0], [-valveSeats.face, r - valveSeats.rim], [0.006, r], [0.024, r - 0.004], [0.05, r * 0.62], [0.1, r * 0.33], [0.19, 0.034], [0.28, 0.028], [tall, 0.028], [tall, 0]], of[name === 'intake' ? 'steel' : 'hot'], { steps: 36 }); // prettier-ignore
      turned([[0.78, 0.03], [0.84, 0.03], [0.84, 0.13], [0.81, 0.14], [0.78, 0.075]], of.steel, { steps: 24 }); // prettier-ignore
      if (!big) {
        turned([[0.775, 0.148], [camAt - camRound - 0.02, 0.148], [camAt - camRound - 0.02, 0], [camAt - camRound, 0], [camAt - camRound, 0.158], [0.775, 0.158]], of.steel, { from: PI / 2 - 1.7, to: PI / 2 + 1.7 + PI, steps: 40 }); // prettier-ignore
      }
    });
    engine(by[`${name}_spring`], Number.NaN, () =>
      within({ x: [0, 1, 0], y: [0, 0, 1] }, () => {
        // Its axis is this frame's z, the group's x.
        const turns = 5.5,
          coil = Array.from({ length: 111 }, (_, k): Place => {
            const a = (2 * PI * turns * k) / 110;
            return [0.112 * cos(a), 0.112 * sin(a), 0.015 + (0.27 * k) / 110];
          });
        pipe(coil, 0.0165, of.steel, 8);
      }),
    );
    engine(by[`${name}_cam`], Number.NaN, () => {
      if (!big) {
        plate(lobe, -0.09, 0.09, of.steel, { bevel: 0.012 });
        return;
      }
      const wheel = (2 * Math.hypot(rockerOf(shape, name).end[0], camHigh)) / 3;
      plate(lobe, -0.4, -0.24, of.steel, { bevel: 0.012 });
      spun([0, 0, 0], [[-0.95, 0], [-0.95, 0.07], [-0.22, 0.07], [-0.22, 0]], of.steel, 20); // prettier-ignore
      // Its wheel behind the engine, lightened by six holes.
      plate(toothed(wheel, 0.03, 64), -0.95, -0.85, of.forged, {
        holes: Array.from({ length: 6 }, (_, k) => round(0.55 * wheel * cos((PI * k) / 3), 0.55 * wheel * sin((PI * k) / 3), 0.11 * wheel, 16)), // prettier-ignore
      });
    });
    if (big) {
      const { pivot, arm } = rockerOf(shape, name);
      engine(by[`${name}_rocker`], Number.NaN, () => {
        plate([[-arm - 0.06, -0.035], [-0.08, -0.075], [0.08, -0.075], [arm + 0.06, -0.035], [arm + 0.06, 0.03], [0.08, 0.075], [-0.08, 0.075], [-arm - 0.06, 0.03]], -0.11, 0.03, of.forged, { bevel: 0.015 }); // prettier-ignore
        nut([0, 0, 0.03], [0, 0, 1], 0.05, of.steel);
        // The pin over the pushrod, which lies further back.
        const far = -Math.sign(pivot[0]) * -arm;
        spun([far, 0, 0], [[-0.34, 0], [-0.34, 0.035], [-0.05, 0.035], [-0.05, 0]], of.steel, 14); // prettier-ignore
      });
      engine(by[`${name}_push`], Number.NaN, () => pipe([[0, 0, -0.3], [1, 0, -0.3]], 0.04, of.steel, 10)); // prettier-ignore
    }
  }
  engine(by.throttle, Number.NaN, () => {
    plate(round(0, 0, 0.001, 3), -0.001, 0, of.brass);
    // A diesel takes all the air it can get.
    if (burnsByItself) {
      return;
    }
    within({ x: [1, 0, 0], y: [0, 0, 1] }, () =>
      plate(
        round(0, 0, ports.in + 0.01, 40).filter(([, y]) => y <= 0.001),
        -0.012,
        0.012,
        of.brass,
      ),
    );
  });

  if (kind === 'direct' || kind === 'diesel') {
    engine(by.pintle, Number.NaN, () => layNeedle(solids, of));
  }

  if (mixes) {
    const { left, right, hinge, deep } = mixer;
    engine(by.choke, Number.NaN, () =>
      within(
        { x: [1, 0, 0], y: [0, 0, 1] },
        () =>
        plate(round(0, 0, ports.in + 0.01, 40).filter(([, y]) => y <= 0.001), -0.008, 0.008, of.steel), // prettier-ignore
      ),
    );
    // A hollow drum of brass on an arm; the arm's short end pushes the needle.
    engine(by.float, Number.NaN, () => {
      const lies = mixer.full + mixer.floor - hinge[1];
      plate(oblong(0.05, right - hinge[0] - 0.025, lies - 0.085, lies + 0.035, 0.03), -deep + 0.015, -0.04, of.brass, { bevel: 0.015 }); // prettier-ignore
      plate(oblong(-0.02, 0.12, -0.008, 0.008), -0.06, -0.045, of.steel);
      plate(oblong(-0.03, 0.0, -0.045, 0.01), -0.05, -0.02, of.steel);
      spun([0, 0, 0], [[-0.09, 0], [-0.09, 0.012], [-0.01, 0.012], [-0.01, 0]], of.steel, 12); // prettier-ignore
    });
    engine(by.needle, Number.NaN, () =>
      within({ at: [left, mixer.tap[1], -0.004], x: [1, 0, 0], y: [0, 1, 0] }, () =>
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
      ),
    );
    engine(by.pool, Number.NaN, () =>
      within(
        { x: [1, 0, 0], y: [0, 0, 1] },
        () =>
        plate(oblong(left, right, -deep, -0.003), 0, 0.002, of.petrol), // prettier-ignore
      ),
    );
    engine(
      by.tap,
      Number.NaN,
      () =>
      plate(oblong(-0.03, 0.17, -0.02, 0.02, 0.015), 0.05, 0.075, of.red, { bevel: 0.006 }), // prettier-ignore
    );
  }

  // ---- Crankcase and what it stands on.
  engine(by.fixed, 0, () => {
    const neck = around - 0.035,
      shell = (r: number, up: number): Point[] => [
        [-r * 0.95, up], [-r, up - 0.12], ...round(0, 0, r, 24, PI - 0.12, 2 * PI + 0.12), [r, up - 0.12], [r * 0.95, up],
      ]; // prettier-ignore
    plate(shell(around, neck), -0.62, 0, coat, { holes: [shell(around - 0.095, neck - 0.02)] });
    plate(shell(around - 0.01, neck), -0.66, -0.56, coat);
    for (const s of [-1, 1]) {
      const x = s * (around + 0.02);
      plate(oblong(x - 0.07, x + 0.07, neck - 0.07, neck, 0.012), -0.7, -0.02, coat);
    }
    if (big) {
      layColumn(neck);
    }
    plate(round(0, 0, 0.3, 36), -0.56, -0.44, coat, { holes: [round(0, 0, 0.175, 28)], bevel: 0.02 });
    plate(round(0, 0, 0.215, 32), -0.56, -0.41, of.copper, { holes: [round(0, 0, 0.175, 28)] });
    bolts(
      Array.from({ length: 6 }, (_, k): Point => [0.255 * cos(k * 1.047), 0.255 * sin(k * 1.047)]),
      -0.44,
      0.03,
    );
    // Oil in its foot.
    const level = around - 0.245,
      reach = sqrt((around - 0.098) ** 2 - level ** 2),
      low = Math.atan2(-level, reach);
    plate([[-reach, -level], [reach, -level], ...round(0, 0, around - 0.098, 16, low, -PI - low)], -0.55, -0.02, of.dial); // prettier-ignore
    // Feet.
    const foot = around - 0.16;
    for (const s of [-1, 1]) {
      plate([[s * foot, -around + 0.28], [s * (around + 0.27), -around + 0.16], [s * (around + 0.27), -around + 0.04], [s * (foot - 0.22), -around + 0.04]], -0.6, -0.08, coat, { bevel: 0.02 }); // prettier-ignore
      nut([s * (around + 0.15), -around + 0.14, -0.25], [0, 1, 0], 0.07, of.steel);
    }
  });
  if (big) {
    layPlinth();
  } else {
    layBed(solids);
  }
  layRoom(solids, big);
  layBank(solids, shape);
  if (big && !mixes && !burnsByItself) {
    laySupply();
  }
  return solids.done();

  /** The tank on its post, where the injector's fuel lines end; the pump in it is not drawn. */
  function laySupply() {
    within({ at: [-3.8 * unit, 0, -0.45 - unit * round_(-3.8)], x: [0, 1, 0], y: [1, 0, 0] }, () => {
      turned(
        [
          [-11, 0],
          [-11, 0.6],
          [-10.8, 0.6],
          [-10.8, 0.14],
          [-5.3, 0.14],
          [-5.3, 0],
        ],
        of.steel,
        { steps: 20 },
      );
      turned([[-5.3, 0], [-5.3, 0.55], [-5.15, 0.62], [-3.45, 0.62], [-3.2, 0.3], [-3.0, 0.22], [-3.0, 0]], of.brass, { steps: 32 }); // prettier-ignore
    });
  }

  /** The big engine's column: it carries the cylinder over the crankcase, open in front, and the pushrods' guides. */
  function layColumn(neck: number) {
    const rim = top + (10 * gapOf(machine.begins.compression, machine)) / unit,
      high = rim - barrel + 0.02;
    for (const s of [-1, 1]) {
      plate([[s * (around - 0.2), neck - 0.05], [s * (around + 0.06), neck - 0.05], [s * 0.86, high], [s * 0.62, high]], -0.62, 0, coat, { bevel: 0.02 }); // prettier-ignore
    }
    plate([[-around, neck - 0.05], [around, neck - 0.05], [0.84, high], [-0.84, high]], -0.66, -0.6, coat, { holes: [oblong(-0.5, 0.5, neck + 0.2, high - 0.25, 0.3)] }); // prettier-ignore
    plate(oblong(-0.92, 0.92, high - 0.02, high + 0.08, 0.02), -0.66, -0.02, coat);
    // The camshafts' bearings and the guides in which the pushrods' followers run.
    for (const name of ['intake', 'exhaust'] as const) {
      const x = rockerOf(shape, name).end[0];
      spun([x, camHigh, 0], [[-0.8, 0.07], [-0.66, 0.07], [-0.66, 0.16], [-0.8, 0.16]], coat, 20); // prettier-ignore
      plate(oblong(x - 0.09, x + 0.09, camHigh + 0.4, camHigh + 0.62, 0.03), -0.4, -0.2, coat, { bevel: 0.015 }); // prettier-ignore
      plate(
        band(
          [
            [x, camHigh + 0.5],
            [Math.sign(x) * 0.8, camHigh + 0.7],
          ],
          0.12,
        ),
        -0.5,
        -0.4,
        coat,
      );
      pipe([[x, camHigh + 0.16, -0.3], [x, camHigh + 0.5, -0.3]], 0.065, of.steel, 12); // prettier-ignore
    }
  }

  /** The big engine stands on a foundation of concrete, as high as a man's knee and more. */
  function layPlinth() {
    const under = -around * unit + 0.08;
    plate(oblong(-3.6, 3.6, -11, under, 0.1), -1.5, 0.6, of.concrete, { bevel: 0.12 });
    plate(oblong(-4.4, 4.4, -11, -9.6, 0.1), -2.0, 1.4, of.concrete, { bevel: 0.12 });
    for (const x of [-2.9, 2.9]) {
      nut([x, under, -0.4], [0, 1, 0], 0.22, of.steel);
    }
  }
}

/** A sparking plug, whole: its thread's end at this frame's origin, its cap along x. */
export function layPlug({ turned }: ReturnType<typeof createSolids>) {
  turned([[-0.005, 0], [-0.005, 0.045], [0.19, 0.05], [0.19, 0.075], [0.21, 0.075], [0.21, 0]], of.steel, { steps: 20 }); // prettier-ignore
  turned([[0.21, 0], [0.21, 0.092], [0.31, 0.092], [0.33, 0.06], [0.33, 0]], of.steel, { steps: 6 }); // prettier-ignore
  turned([[0.33, 0], [0.33, 0.052], [0.56, 0.042], [0.56, 0]], of.china, { steps: 18 }); // prettier-ignore
  turned([[0.52, 0], [0.52, 0.062], [0.72, 0.07], [0.80, 0.05], [0.80, 0]], of.rubber, { steps: 18 }); // prettier-ignore
  turned([[-0.028, 0], [-0.028, 0.009], [0, 0.012], [0, 0]], of.steel, { steps: 8 }); // prettier-ignore
}

/** The bench under the small engine: a cast table with slots, its blocks, and the boxes that its leads end in.
 * `blocks`: the two that carry a crankcase's feet. */
export function layBed({ plate, nut }: ReturnType<typeof createSolids>, blocks = true) {
  for (const s of blocks ? [-1, 1] : []) {
    plate(oblong(s * 0.86 - 0.3, s * 0.86 + 0.3, -1.4, -0.74, 0.03), -0.72, 0.05, of.bed, { bevel: 0.03 });
  }
  /** A slab across the table, with a slot where the flywheel dips into it, however large. */
  const slab = (low: number, high: number, from: number, to: number, slot: boolean, bevel: number) => {
    for (const [a, b] of slot
      ? [
          [-6, -3.4],
          [3.4, 6],
        ]
      : [[-6, 6]]) {
      plate(oblong(a!, b!, low, high), from, to, of.bed, { bevel });
    }
  };
  for (const z of [0.95, 0.15, -0.95, -2.05, -3.15, -4.25]) {
    slab(-1.62, -1.4, z - 0.88, z, z === -0.95, 0.015);
  }
  slab(-2.4, -1.66, -5.0, -1.65, false, 0.04);
  slab(-2.4, -1.66, -1.65, -1.05, true, 0.02);
  slab(-2.4, -1.66, -1.05, 0.8, false, 0.04);
  for (const [x, z] of [
    [-4.3, -1.6],
    [4.4, -1.95],
  ] as const) {
    plate(oblong(x - 0.5, x + 0.5, -1.4, -0.75, 0.04), z - 0.35, z + 0.35, of.bed, { bevel: 0.03 });
    nut([x + 0.3, -0.75, z + 0.1], [0, 1, 0], 0.06, of.steel);
  }
}

/** The load bank, an open rack: coils of resistance wire between china insulators in a frame of angle iron, a knife
 * switch under each and two terminals; beside it the bulb's socket. The switches are laid both shut and open, and the
 * shader draws the one that each is (fields/petrol-look.wgsl). The bulb's clear glass is drawn over the picture. */
export function layBank(solids: ReturnType<typeof createSolids>, shape: Pick<EngineShape, 'gear' | 'kind'>) {
  const { plate, turned, within, pipe, nut } = solids,
    big = shape.gear === 'pushrods',
    bank = bankOf(shape),
    [x0, mid, z] = bank.coil,
    { pitch, half, round: wide, wire, hinge, jaw, left, right, top, iron, bulb } = bank,
    /** The frame's face, behind the coils. */
    face = z - 1.3 * wide,
    low = mid - half - 0.14 * pitch,
    high = mid + half + 0.14 * pitch,
    /** An angle iron along x or y: its web on the frame's face, its flange standing back from it. */
    angle = (x1: number, x2: number, y1: number, y2: number) => {
      plate(oblong(x1, x2, y1, y2), face - 0.25 * iron, face, of.iron, { bevel: 0.08 * iron });
      const across = x2 - x1 > y2 - y1;
      plate(across ? oblong(x1, x2, y2 - 0.25 * iron, y2) : oblong(x2 - 0.25 * iron, x2, y1, y2), face - iron, face - 0.25 * iron, of.iron); // prettier-ignore
    };
  for (const x of [left, right - iron]) {
    angle(x, x + iron, bank.bottom, top);
  }
  for (const y of [high + 0.16 * pitch, low - 0.16 * pitch - iron, hinge - 0.5 * iron]) {
    angle(left, right, y, y + iron);
  }
  for (let k = 0; k < coilCount; k++) {
    const x = x0 + k * pitch;
    for (const [y, way] of [
      [high, 1],
      [low, -1],
    ] as const) {
      // A spool of porcelain on its stud.
      pipe([[x, y + way * 0.2 * pitch, face], [x, y, z]], 0.07 * pitch, of.steel, 8); // prettier-ignore
      within({ at: [x, y, z], x: [0, 1, 0], y: [1, 0, 0] }, () => {
        turned([[-0.2 * pitch, 0], [-0.2 * pitch, 0.3 * pitch], [-0.09 * pitch, 0.32 * pitch], [-0.05 * pitch, 0.16 * pitch], [0.05 * pitch, 0.16 * pitch], [0.09 * pitch, 0.32 * pitch], [0.2 * pitch, 0.3 * pitch], [0.2 * pitch, 0]], of.china, { steps: 14 }); // prettier-ignore
      });
    }
    const turns = 14,
      helix = Array.from({ length: turns * 10 + 1 }, (_, i): Place => {
        const at = (2 * PI * i) / 10;
        return [x + wide * cos(at), mid - half + (2 * half * i) / (turns * 10), z + wide * sin(at)];
      });
    pipe([[x, low, z], ...helix, [x, high, z]], wire, of.coil, 6);
    // Down to its switch: a porcelain base, the jaw, and the blade with its grip, shut upward or thrown open downward.
    const lead = jaw - 0.04 * (jaw - hinge);
    pipe([[x, low, z], [x, low - 0.2 * pitch, face + 0.1 * pitch], [x, lead, face + 0.2 * pitch]], 0.6 * wire, of.copper, 6); // prettier-ignore
    plate(oblong(x - 0.3 * pitch, x + 0.3 * pitch, hinge - 0.16 * pitch, jaw + 0.16 * pitch, 0.06 * pitch), face, face + 0.25 * pitch, of.china, { bevel: 0.05 * pitch }); // prettier-ignore
    const on = face + 0.25 * pitch;
    for (const y of [hinge, jaw]) {
      plate(oblong(x - 0.16 * pitch, x + 0.16 * pitch, y - 0.08 * pitch, y + 0.08 * pitch), on, on + 0.28 * pitch, of.brass, { bevel: 0.03 * pitch }); // prettier-ignore
    }
    const long = jaw - hinge;
    for (const [blade, grip, way, out] of [
      [of.shut, of.shut_grip, 1, 0.3],
      [of.open, of.open_grip, -0.75, 0.9],
    ] as const) {
      const end: Place = [x, hinge + way * long, on + out * pitch];
      pipe([[x, hinge, on + 0.2 * pitch], end], 0.08 * pitch, blade, 6);
      pipe([end, [x, end[1] + way * 0.3 * long, end[2] + (out - 0.2) * 0.5 * pitch]], 0.15 * pitch, grip, 10);
    }
    pipe([[x, hinge - 0.1 * pitch, on], [x, hinge - 0.45 * pitch, face + 0.1 * pitch]], 0.6 * wire, of.copper, 6); // prettier-ignore
  }
  // The bus bar under the switches and the two terminals that the generator's cable ends on.
  plate(oblong(x0 - 0.3 * pitch, right - iron, hinge - 0.55 * pitch, hinge - 0.4 * pitch), face, face + 0.12 * pitch, of.copper); // prettier-ignore
  for (const y of [hinge - 0.47 * pitch, high]) {
    nut([right - 0.5 * iron, y, face], [0, 0, 1], 0.45 * iron, of.brass);
  }
  // The bulb: a brass screw socket on a porcelain foot, on an arm from the frame or on a post from the bench.
  const [bx, by_, bz] = bulb.at,
    r = bulb.r,
    // The Wankel's hangs from the bench, its socket above the glass: a rod from below would have to pass through it.
    way = shape.kind === 'wankel' ? -1 : 1,
    seat = by_ - way * 1.35 * r;
  within({ at: [bx, seat, bz], x: [0, way, 0], y: [1, 0, 0] }, () => {
    turned([[-0.6 * r, 0], [-0.5 * r, 0.4 * r], [-0.42 * r, 0.5 * r], [-0.2 * r, 0.42 * r], [-0.12 * r, 0.5 * r], [0.05 * r, 0.48 * r], [0.05 * r, 0]], of.brass, { steps: 18 }); // prettier-ignore
    turned(
      [
        [-1.1 * r, 0],
        [-1.1 * r, 0.72 * r],
        [-0.55 * r, 0.66 * r],
        [-0.55 * r, 0],
      ],
      of.china,
      { steps: 18 },
    );
  });
  pipe(
    big
      ? [
          [right - 0.5 * iron, seat - 0.85 * r, face],
          [bx, seat - 0.85 * r, bz],
        ]
      : [
          [bx, -1.4, bz],
          [bx, seat - way * r, bz],
        ],
    big ? 0.07 : 0.025,
    of.steel,
    8,
  );
}

/** The workshop: a wall with a bench along it and a tall window; what hangs and lies there. */
export function layRoom(solids: ReturnType<typeof createSolids>, big: boolean) {
  const { plate, turned, within, pipe, rivet } = solids,
    spun = (at: Place, profile: readonly Point[], material: number, steps = 32) =>
      within({ at, x: [0, 0, 1], y: [0, 1, 0] }, () => turned(profile, material, { steps }));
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
  if (!big) {
    for (let k = 0; k < 60; k++) {
      rivet([-5.9 + 0.2 * k, -1.52, 0.952], [0, 0, 1], 0.018, of.steel);
    }
  } else {
    // A door of 2 m beside the engine: what a man's size is.
    plate(oblong(15.2, 24.8, -11, 10), back, back + 0.3, of.bed);
    plate(oblong(15.8, 24.2, -11, 9.4), back + 0.3, back + 0.55, of.wood, { bevel: 0.08 });
    for (const y of [-7.5, 0.5]) {
      plate(oblong(17, 23, y, y + 6.5), back + 0.55, back + 0.7, of.wood, { bevel: 0.14 });
    }
    spun([16.6, -0.8, back], [[0.55, 0], [0.55, 0.16], [1.0, 0.16], [1.0, 0.28], [1.25, 0.24], [1.25, 0]], of.brass, 18); // prettier-ignore
  }
}

/** The flywheel on the crankshaft, the flat belt and the dynamo that it drives: what is laid anew as the flywheel is
 * changed. */
export function layDrive(shape: EngineShape, inertia: number) {
  const solids = createSolids(petrolSawn),
    { plate, turned, within, pipe, nut } = solids,
    drive = driveOf(shape, inertia),
    { radius, wide, pulley, thick, x, y, z } = drive,
    big = shape.gear === 'pushrods',
    spun = (at: Place, profile: readonly Point[], material: number, steps = 32) =>
      within({ at, x: [0, 0, 1], y: [0, 1, 0] }, () => turned(profile, material, { steps })),
    [back, front] = [z - wide / 2, z + wide / 2];
  /** A wheel of so many spokes, which are wider at the hub, from the rim's inner radius in. */
  const spokes = (rim: number, hub: number, count: number, low: number, high: number, material: number) => {
    for (let k = 0; k < count; k++) {
      const a = (2 * PI * k) / count,
        turn = ([u, v]: Point): Point => [u * cos(a) - v * sin(a), u * sin(a) + v * cos(a)];
      plate(([[hub * 0.8, -0.13 * rim], [rim * 1.03, -0.065 * rim], [rim * 1.03, 0.065 * rim], [hub * 0.8, 0.13 * rim]] satisfies Point[]).map(turn), low, high, material, { bevel: 0.03 * rim }); // prettier-ignore
    }
  };
  within({ group: by.crank }, () => {
    const axle = big ? 0.3 : 0.14,
      inner = drive.inner * radius,
      hub = (big ? 0.19 : 0.24) * radius;
    spun([0, 0, 0], [[back - 0.06, 0], [back - 0.06, axle], [big ? -1.3 : -0.7, axle], [big ? -1.3 : -0.7, 0]], of.steel, 28); // prettier-ignore
    plate(round(0, 0, radius, 96), back, front, of.iron, {
      holes: [round(0, 0, inner, 96)],
      bevel: 0.06 * wide,
    });
    spokes(inner, 0.2 * radius, 6, z - 0.22 * wide, z + 0.22 * wide, of.iron);
    plate(round(0, 0, hub, 40), back, front + 0.02, of.iron, { bevel: 0.08 * wide });
    nut([0, 0, front + 0.02], [0, 0, 1], axle * 0.8, of.steel);
    if (big) {
      // The rim's face, turned bright; the hub, split and drawn up on its shaft by two bolts, with its key.
      plate(round(0, 0, 0.985 * radius, 96), front, front + 0.012, of.forged, { holes: [round(0, 0, 0.93 * radius, 96)] }); // prettier-ignore
      for (const side of [-1, 1]) {
        nut([0, side * 0.7 * hub, front + 0.02], [0, 0, 1], 0.09 * hub, of.steel);
      }
      plate(oblong(-0.07, 0.07, axle * 0.7, axle * 1.25), front, front + 0.06, of.steel);
    }
    // A chalk mark, by which one sees it turn.
    plate(
      oblong(0.82 * radius, 0.98 * radius, -0.02 * radius, 0.02 * radius),
      front,
      front + 0.015,
      of.white,
    );
    if (!big) {
      // The starter's ring.
      plate(toothed(radius + 0.06, 0.05, 110), back + 0.02, back + 0.12, of.forged, { holes: [round(0, 0, radius - 0.03, 64)] }); // prettier-ignore
    }
  });
  if (!big) {
    // Starter, beside the flywheel, on its bracket.
    const at: Point = [(radius + 0.26) * cos(2.55), (radius + 0.26) * sin(2.55)];
    within({ at: [at[0], at[1], back + 0.02], x: [0, 0, 1], y: [0, 1, 0] }, () => {
      turned([[-0.04, 0], [-0.04, 0.17], [0.1, 0.17], [0.1, 0]], of.steel, { steps: 14 }); // prettier-ignore
      turned([[0.1, 0], [0.1, 0.21], [0.16, 0.24], [0.78, 0.24], [0.84, 0.2], [0.84, 0.06], [0.9, 0.05], [0.9, 0]], of.iron, { steps: 36 }); // prettier-ignore
    });
    plate(band([[at[0], at[1]], [at[0] * 0.3, at[1] * 0.3]], 0.3), back - 0.16, back - 0.06, of.cast, { bevel: 0.02 }); // prettier-ignore
  }
  // ---- The belt round both wheels, and its laced joint.
  const loop = (off: number): Point[] => Array.from({ length: 160 }, (_, k) => drive.at((drive.long * k) / 160, off).p); // prettier-ignore
  plate(loop(thick), z - 0.4 * wide, z + 0.4 * wide, of.leather, { holes: [loop(0.004)] });
  within({ group: by.lace }, () => {
    plate(oblong(-2.5 * thick, 2.5 * thick, -0.6 * thick, 0.35 * thick), z - 0.4 * wide - 0.01, z + 0.4 * wide + 0.01, of.brass, { bevel: 0.2 * thick }); // prettier-ignore
  });
  layDynamo();
  return solids.done();

  /** A belt-driven dynamo of about 1910, its pulley in front: the commutator with its brushes shows through the pulley's
   * spokes, behind it the yoke with four field coils, on top the terminals from which a cable runs to the load bank. */
  function layDynamo() {
    const size = pulley / 0.6,
      floor = big ? -11 : -1.4,
      house = back - 0.15,
      /** Its own measure: the yoke is 0.95 of this across the middle, as far as it clears what it stands on. */
      r = Math.min(size, (y - floor - (big ? 0.6 : 0.05)) / 0.95);
    within({ group: by.dynamo, at: [0, 0, 0] }, () => {
      plate(round(0, 0, pulley, 64), z - 0.42 * wide, z + 0.42 * wide, of.iron, { holes: [round(0, 0, 0.82 * pulley, 48)], bevel: 0.03 * size }); // prettier-ignore
      spokes(0.82 * pulley, 0.25 * pulley, 4, z - 0.15 * wide, z + 0.15 * wide, of.iron);
      plate(round(0, 0, 0.24 * pulley, 28), z - 0.45 * wide, z + 0.45 * wide + 0.02, of.iron, {
        bevel: 0.02 * size,
      });
      nut([0, 0, z + 0.45 * wide + 0.02], [0, 0, 1], 0.1 * size, of.steel);
      spun([0, 0, 0], [[house - 1.7 * r, 0], [house - 1.7 * r, 0.11 * size], [z, 0.11 * size], [z, 0]], of.steel, 20); // prettier-ignore
      // The commutator: copper bars with mica between them.
      const bars = house - 0.14 * r;
      plate(round(0, 0, 0.36 * r, 48), house - 0.42 * r, bars, of.copper, { bevel: 0.015 * r });
      for (let k = 0; k < 20; k++) {
        const a = (PI * k) / 10;
        plate(band([[0.16 * r * cos(a), 0.16 * r * sin(a)], [0.355 * r * cos(a), 0.355 * r * sin(a)]], 0.022 * r), bars, bars + 0.006, of.rubber); // prettier-ignore
      }
      // The armature in its slots.
      plate(toothed(0.5 * r, 0.07 * r, 18), house - 1.4 * r, house - 0.55 * r, of.forged);
    });
    within({ at: [x, y, house] }, () => {
      // The yoke, open in front, with its pole shoes and field coils.
      plate(round(0, 0, 0.95 * r, 72), -1.45 * r, -0.5 * r, of.bed, { holes: [round(0, 0, 0.76 * r, 72)], bevel: 0.06 * r }); // prettier-ignore
      plate(round(0, 0, 0.78 * r, 56), -1.62 * r, -1.45 * r, of.bed, { bevel: 0.04 * r });
      for (let k = 0; k < 4; k++) {
        const a = PI / 4 + (PI / 2) * k;
        within({ at: [0, 0, 0], x: [cos(a), sin(a), 0], y: [-sin(a), cos(a), 0] }, () => {
          plate(oblong(0.54 * r, 0.6 * r, -0.24 * r, 0.24 * r, 0.02 * r), -1.35 * r, -0.55 * r, of.iron);
          plate(oblong(0.6 * r, 0.77 * r, -0.19 * r, 0.19 * r, 0.05 * r), -1.35 * r, -0.52 * r, of.copper, { bevel: 0.04 * r }); // prettier-ignore
          for (let turn = 0; turn < 3; turn++) {
            const at = (0.63 + 0.045 * turn) * r;
            plate(oblong(at, at + 0.012 * r, -0.19 * r, 0.19 * r), -0.53 * r, -0.515 * r, of.rubber);
          }
        });
      }
      // The front bearing on three arms.
      for (const a of [-PI / 2, PI / 6, (5 * PI) / 6]) {
        plate(band([[0.1 * r * cos(a), 0.1 * r * sin(a)], [0.86 * r * cos(a), 0.86 * r * sin(a)]], 0.14 * r), -0.04 * r, 0.04 * r, of.bed, { bevel: 0.03 * r }); // prettier-ignore
      }
      plate(round(0, 0, 0.17 * r, 28), -0.08 * r, 0.1 * r, of.bed, { bevel: 0.04 * r });
      // The brushes in their holders, with their leads.
      for (const a of [0.2 * PI, 0.8 * PI]) {
        within({ at: [0, 0, 0], x: [cos(a), sin(a), 0], y: [-sin(a), cos(a), 0] }, () => {
          plate(oblong(0.36 * r, 0.44 * r, -0.05 * r, 0.05 * r), -0.34 * r, -0.2 * r, of.rubber);
          plate(oblong(0.42 * r, 0.62 * r, -0.08 * r, 0.08 * r, 0.02 * r), -0.38 * r, -0.16 * r, of.brass, { bevel: 0.015 * r }); // prettier-ignore
        });
        pipe([[0.55 * r * cos(a), 0.55 * r * sin(a), -0.16 * r], [0.3 * r * Math.sign(cos(a)), 0.98 * r, -0.5 * r], [0.2 * r * Math.sign(cos(a)), 1.2 * r, -0.85 * r]], 0.028 * r, of.rubber, 8); // prettier-ignore
      }
      // The terminal board on top.
      plate(oblong(-0.34 * r, 0.34 * r, 0.9 * r, 1.14 * r, 0.04 * r), -1.15 * r, -0.62 * r, of.wood, { bevel: 0.03 * r }); // prettier-ignore
      for (const side of [-1, 1]) {
        nut([side * 0.2 * r, 1.14 * r, -0.85 * r], [0, 1, 0], 0.07 * r, of.brass);
      }
      // Feet on two slide rails, by which the belt is drawn tight; the big one's on a block of concrete.
      const down = floor - y,
        rails = down + (big ? 0.6 : 0.04);
      plate([[-0.85 * r, rails], [-0.45 * r, -0.66 * r], [0.45 * r, -0.66 * r], [0.85 * r, rails]], -1.4 * r, -0.5 * r, of.bed, { bevel: 0.05 * r }); // prettier-ignore
      plate(oblong(-1.3 * r, 1.3 * r, rails - 0.06 * r, rails + 0.06 * r), -1.2 * r, -0.7 * r, of.steel);
      if (big) {
        plate(oblong(-1.25 * r, 1.25 * r, down, rails - 0.06 * r, 0.05), -1.7 * r, -0.2 * r, of.concrete, { bevel: 0.08 }); // prettier-ignore
      }
    });
    /** Where the cable climbs the wall, beside the big engine's load bank. */
    const bankEnd = bankOf(shape).right + 0.45;
    // The cable to the load bank, over the bench's front for the big one, along the bench behind the small one.
    const from: Place = [x, y + 1.14 * r, house - 0.85 * r];
    pipe(
      big
        ? [from, [x + 0.3, -3.4, -6], [bankEnd, -0.6, -10], [bankEnd, 5, -16.6], [bankEnd - 0.56, bankOf(shape).hinge - 0.25, -16.35]]
        : [from, [x - 0.5, -0.2, -2.2], [x - 1.2, -1.36, -2.7], [-3.3, -1.36, -2.7], [-3.3, -1.36, 0.5], [-1.62, -1.25, 0.66]], // prettier-ignore
      big ? 0.09 : 0.03,
      of.rubber,
      10,
    );
  }
}
