import { boosting } from './engine-boost';
import { sizesOf } from './engine-machine';
import { gapOf } from './petrol-engine';
import {
  of,
  by,
  offLine,
  petrolWalls,
  sawnTo,
  soft,
  outward,
  petrolSawn,
  type EngineShape,
} from './petrol-parts';
/**
 * What stands beside a boosted engine, sawn open in the same plane as the engine (model/petrol-parts.ts): a turbo between
 * header and silencer, or a Roots blower that a belt from the crank turns, and the steel tank from which the charge goes
 * on to the throttle. In the world's decimetres. Wheels, rotors and tank have the sizes of the model
 * (model/engine-machine.ts); housings, pipes and how all of it is laid out are drawn.
 */
import type { PetrolShown } from './petrol-shown';
import { band, createSolids, oblong, round, type Place, type Point, type Solids } from './solid-shapes';

const { PI, sin, cos, sqrt, cbrt } = Math;
export type BoostShown = NonNullable<PetrolShown['boost']>;
/** Of `outward`: where a turbine's header turns down into its scroll. */
const turnsAt = 22;

export function boostLayout(
  shape: EngineShape,
  gap = gapOf(shape.machine.begins.compression, shape.machine),
) {
  const { unit, machine, ports } = shape,
    begins = gapOf(machine.begins.compression, machine),
    /** The head's rim, which the compression moves; all that hangs from the head goes with it. */
    top = shape.top + (10 * gap) / unit;
  const { wheel, turbine, belt } = machine.boost,
    /** World dm of so many head units from the crank along x, and from the head's rim along y. */
    at = (x: number, y: number) => [unit * x, unit * (top + y)] as const,
    exhaust = unit * ports.pipe,
    bore = unit * ports.in,
    /** Radii of the compressor's and the turbine's wheel, and of the Roots rotors. */
    compressor = 5 * wheel.exducer,
    driven = 5 * turbine.wheel,
    lobe = cbrt((1000 * belt.turn) / (3 * PI)),
    [hx, hy] = at(...outward[turnsAt]!),
    /** The turbo's shaft and its wheels' middles; the radius round the shaft of each scroll's middle line, and the
     * scroll's middle along the shaft. */
    hot = hx + 0.22 * unit,
    around = driven + 0.85 * exhaust,
    shaft = hy - around - 1.25 * exhaust,
    cold = hot - compressor - driven - 2.3 * exhaust,
    volute = compressor + 0.55 * exhaust,
    inflow = hot - 0.1 * driven,
    outflow = cold + 0.15 * compressor,
    /** The blower: its middle, the rotors' distance from it, and how deep they reach behind the cut. */
    blower = [(hot + cold) / 2 - 0.1 * unit, shaft - 0.38 * unit] as const,
    apart = 0.8 * lobe,
    deep = 2 * lobe,
    pulley = 1.65 * lobe,
    radius = cbrt((1000 * boosting.tank * sizesOf(machine).swept) / (5.5 * PI)),
    /** What the engine stands on. */
    floor = unit > 1 ? -11 : -1.4,
    // So far out that a bend leads from its top straight into the intake.
    tankX = -3.15 * unit,
    // It hangs from the head's pipe, so that with that all of the gas's walls go up and down as one.
    low = (unit > 1 ? unit : floor + 0.05) + 10 * (gap - begins),
    high = Math.min(low + 5.5 * radius, unit * (top - 0.4)),
    under = shaft - volute - 0.75 * unit;
  return {
    at,
    exhaust,
    bore,
    compressor,
    driven,
    lobe,
    hot,
    cold,
    shaft,
    around,
    volute,
    inflow,
    outflow,
    blower,
    apart,
    deep,
    pulley,
    floor,
    /** Radius of the belt's pulley on the crank. */
    crank: pulley * belt.ratio,
    /** The flange of the throttle's body, which the charge's pipe is bolted to. */
    flange: at(-2.1, 0.5),
    tank: { x: tankX, radius, low, high },
    /** The wastegate's hinge, its lever's length, and where its outlet housing begins and ends. */
    gate: {
      hinge: [hot + 0.55 * driven + 1.75 * exhaust, shaft + around + 0.05 * exhaust] as const,
      lever: 1.2 * exhaust,
      from: hot + 0.55 * driven,
      to: hot + 0.55 * driven + 2.3 * exhaust,
      top: shaft + around + 0.3 * exhaust,
    },
    /** How low the charge's pipe goes, and how far behind the cut it crosses to the tank. */
    under,
    behind: -0.95 * unit,
    /** Behind the belt, where a blower's charge crosses. */
    hidden: -1.6 * unit,
  };
}
type Layout = ReturnType<typeof boostLayout>;

/** The belt's way round both pulleys, `off` outside them. */
function beltLoop({ blower: [x, y], apart, crank, pulley }: Layout, off: number): Point[] {
  const to = [x, y - apart] as const,
    lean = Math.atan2(to[1], to[0]),
    half = Math.acos((crank - pulley) / Math.hypot(to[0], to[1]));
  return [
    ...round(0, 0, crank + off, 48, lean + half, lean - half + 2 * PI),
    ...round(to[0], to[1], pulley + off, 32, lean - half, lean + half),
  ];
}

type Spot = readonly [number, number, number, number];
/** A way that gas goes, for its pipes: places with the radius there. */
type Way = readonly Spot[];
/** Bends a way's corners round: each is cut off by a curve as long as its shorter arm allows, at most `r`. */
function bent(way: Way, r: number): Spot[] {
  const mix = (a: Spot, b: Spot, t: number) => a.map((v, k) => v + (b[k]! - v) * t) as unknown as Spot,
    long = (a: Spot, b: Spot) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  return way.flatMap((p, k) => {
    const a = way[k - 1],
      b = way[k + 1];
    if (!a || !b) {
      return [p];
    }
    const from = mix(p, a, Math.min(0.48, r / long(a, p))),
      to = mix(p, b, Math.min(0.48, r / long(p, b))),
      turns =
        [0, 1, 2].reduce((sum, n) => sum + (p[n]! - a[n]!) * (b[n]! - p[n]!), 0) / long(a, p) / long(p, b);
    // What turns less than some 30 degrees is round enough.
    if (!(turns < 0.86)) {
      return [p];
    }
    return Array.from({ length: 9 }, (_, n) => mix(mix(from, p, n / 8), mix(p, to, n / 8), n / 8));
  });
}

type Box = readonly [left: number, low: number, right: number, high: number];
/** Whether a place is outside (above 0) a box or round an axis along x a body of this outline; how far, but for corners. */
const offBox = ([left, low, right, high]: Box, x: number, y: number) =>
  Math.max(left - x, x - right, low - y, y - high);
/** The radius there of a body turned about an axis along x, by its outline's places; 0 beyond its ends. */
function radiusAt(outline: readonly Point[], x: number) {
  const k = outline.findIndex(([at]) => at >= x);
  if (k <= 0) {
    return 0;
  }
  const [[a, r], [b, s]] = [outline[k - 1]!, outline[k]!];
  return r + ((x - a) / (b - a || 1)) * (s - r);
}

/**
 * All the gas of a boosted engine as one room in the cut: from the mouth through compressor or blower, tank, throttle,
 * cylinder and header to the turbine and the silencer, wherever its metal is sawn open. In head units of the head's frame,
 * with the head where it began; everything but what stands on the floor goes with the head.
 * Where the gas leaves the cut, into a closed pipe or round a scroll behind it, there is a door, and where it comes back
 * another: `doors` of `gasDoors`.
 */
export function boostGas(shape: EngineShape) {
  const l = boostLayout(shape),
    { unit } = shape,
    turbo = shape.boost === 'turbo',
    rim = shape.top + (10 * gapOf(shape.machine.begins.compression, shape.machine)) / unit,
    u = (v: number) => v / unit,
    h = (v: number) => v / unit - rim,
    thick = 0.03 / sqrt(unit),
    [wide, e, hot, cold, c, d, around, volute] = [l.bore, l.exhaust, l.hot, l.cold, l.compressor, l.driven, l.around, l.volute].map(u) as [number, number, number, number, number, number, number, number], // prettier-ignore
    shaft = h(l.shaft),
    line = (way: Way): Point[] => way.map(([x, y]) => [x, y]),
    // ---- The tank and its two pipes.
    { x, r, low, high } = { x: u(l.tank.x), r: u(l.tank.radius), low: h(l.tank.low), high: h(l.tank.high) },
    inlet = h(l.under),
    stub = x + r + 0.25 - 0.05 / unit,
    dome = 0.45 * r,
    inner = r - 1.3 * thick,
    feed = line(bent([[x, high - 0.05, 0, 0], [x, 0.5, 0, 0], [-2.1, 0.5, 0, 0]], 0.3)), // prettier-ignore
    tank = (px: number, py: number) => {
      const end = Math.max(0, low + dome - py, py - high + dome);
      return Math.min(
        Math.max((Math.hypot((px - x) / inner, end / (dome - 1.3 * thick)) - 1) * inner, low - py, py - high),
        offBox([x, inlet - wide, stub, inlet + wide], px, py),
        offLine(feed, px, py) - wide,
      );
    },
    // ---- The turbo: compressor, turbine and what follows it.
    [inflow, outflow] = [u(l.inflow), u(l.outflow)],
    bell: Point[] = [[0.3, 1.3], [0.16, 1.1], [0, 1.0], [-0.1, 1.0]].map(([on, wider]) => [cold - 0.7 * c - on!, 1.04 * c * wider!]), // prettier-ignore
    hubs = {
      cold: [[-0.701, 0], [-0.7, 0.13], [-0.55, 0.2], [-0.2, 0.27], [0.12, 0.5], [0.27, 0.98], [0.5, 0.98]].map(([on, out]): Point => [cold + on! * c, out! * c]), // prettier-ignore
      hot: [[-0.45, 0.95], [-0.35, 0.95], [-0.2, 0.45], [0.3, 0.25], [0.55, 0.2], [0.551, 0]].map(([on, out]): Point => [hot + on! * d, out! * d]), // prettier-ignore
    },
    pipeEnd = inlet + 0.3,
    [from, to, top] = [u(l.gate.from), u(l.gate.to), h(l.gate.top)],
    /** Where the gas passes the wheel by the wastegate. */
    by_ = from + 1.05 * e,
    up = shaft + around + 1.55 * e,
    past = line(bent([[inflow + 0.5 * e, up - 0.15 * e, 0, 0], [by_, up, 0, 0], [by_, top - thick, 0, 0]], 0.5 * e)), // prettier-ignore
    header_ = line(header(shape, l, sawnTo - 1)).map(([px, py]): Point => [px / unit, py / unit - rim]),
    tail = hot + 3,
    turbine = (px: number, py: number) => {
      const q = Math.abs(py - shaft),
        over = (at: readonly [number, number], tube: number) => Math.hypot(px - at[0], py - at[1]) - tube,
        shroud = (along: number, inside: number) => Math.min(along, inside + thick - q);
      return Math.min(
        // The bell, the wheel's room between hub and shroud, and the gap all round into the scroll, sawn twice.
        Math.max(q - radiusAt(bell, px), radiusAt(hubs.cold, px) - q),
        Math.max(offBox([cold - 0.71 * c, shaft - 1.04 * c, cold + 0.34 * c, shaft + 1.04 * c], px, py), radiusAt(hubs.cold, px) - q), // prettier-ignore
        Math.max(Math.abs(px - outflow) - 0.19 * c, c - 0.02 - q, q - volute),
        // (Each scroll's tube ends at the shroud that it lies round.)
        Math.max(over([outflow, shaft + volute], 0.3 * e), shroud(cold - 0.04 * c - px, 1.04 * c)),
        Math.max(over([outflow, shaft - volute], wide), shroud(cold - 0.04 * c - px, 1.04 * c)),
        offBox([outflow - wide, pipeEnd, outflow + wide, shaft - volute], px, py),
        // The header down into its scroll, the wheel's room, and the housing behind it with the way past the wheel.
        offLine(header_, px, py) - e,
        offLine(past, px, py) - 0.42 * e,
        Math.max(over([inflow, shaft + around], e), px - from, shroud(px - hot - 0.25 * d, 1.06 * d)),
        over([inflow, shaft - around], 0.45 * e),
        Math.max(offBox([hot - 0.45 * d, shaft - 1.06 * d, from + thick, shaft + 1.06 * d], px, py), radiusAt(hubs.hot, px) - q), // prettier-ignore
        Math.max(Math.abs(px - inflow) - 0.35 * d, 0.9 * d - q, q - around),
        offBox([from + thick, shaft - e, to - thick, top - thick], px, py),
        offBox([to - 2 * thick, shaft - e, tail, shaft + e], px, py),
      );
    },
    // ---- The blower: its casing round both rotors, and its two mouths.
    [bx, by__] = [u(l.blower[0]), h(l.blower[1])],
    [lobe, apart] = [u(l.lobe), u(l.apart)],
    room = lobe + 0.012 / unit,
    mouth: Point[] = [[0.49, 1], [0.66, 1.1], [0.8, 1.3], [0.801, 0]].map(([on, out]) => [bx + room + on!, out! * wide]), // prettier-ignore
    blower = (px: number, py: number) =>
      Math.min(
        Math.hypot(px - bx, Math.max(0, Math.abs(py - by__) - apart)) - room,
        offBox([bx - lobe - 0.14, by__ - wide, bx + room + 0.5, by__ + wide], px, py),
        Math.abs(py - by__) - (radiusAt(mouth, px) || -1),
      ),
    exhaustEnd = outward[sawnTo]![0],
    /** In the order of `gasDoors`. */
    doors: readonly (Box | undefined)[] = [
      [stub - 0.1, inlet - wide, stub, inlet + wide],
      turbo
        ? [cold - 0.7 * c - 0.3, shaft - 2 * c, cold - 0.7 * c - 0.16, shaft + 2 * c]
        : [bx + room + 0.66, by__ - 2 * wide, bx + room + 0.81, by__ + 2 * wide],
      turbo
        ? [outflow - wide, pipeEnd, outflow + wide, pipeEnd + 0.1]
        : [bx - lobe - 0.14, by__ - wide, bx - lobe - 0.07, by__ + wide],
      ...(turbo
        ? ([
            [outflow - 0.3 * e, shaft + volute, outflow + 0.3 * e, shaft + volute + 0.3 * e],
            [outflow - wide, shaft - volute - 0.5 * wide, outflow + wide, shaft - volute + 0.5 * wide],
            [inflow - e, shaft + around - 0.5 * e, inflow - 0.4 * e, shaft + around + 0.5 * e],
            [inflow - 0.45 * e, shaft - around - 0.45 * e, inflow + 0.45 * e, shaft - around + 0.1 * e],
            [tail - 0.15, shaft - e, tail, shaft + e],
          ] as const)
        : [undefined, undefined, undefined, undefined, [exhaustEnd - 0.1, -1, exhaustEnd + 0.3, 0.6] as const]), // prettier-ignore
    ],
    right = (turbo ? tail : Math.max(bx + room + 0.8, exhaustEnd + 0.25)) + 0.03,
    left = x - r - 0.03,
    floor = low - 0.03,
    cell = unit > 1 ? 0.0128 : 0.01,
    vec = (values: readonly number[]) => `vec4f(${values.map((v) => v.toFixed(4)).join(', ')})`,
    nowhere: Box = [9, 9, -9, -9];
  return {
    grid: {
      // Whole tiles on every level.
      size: [right - left, 0.95 - floor].map((long) => 32 * Math.ceil(long / cell / 32)) as [number, number],
      low: [left, floor] as const,
      cell,
      dense: unit > 1 ? 1400 : 2100,
    },
    doors,
    walls: (px: number, py: number) =>
      Math.min(petrolWalls(shape, px, py), tank(px, py), (turbo ? turbine : blower)(px, py)),
    /** For the shaders, which have the same names of every engine. */
    words: [
      `const BOOST = ${turbo ? 1 : 2}u; const DOOR = array<vec4f, 8>(${doors.map((box) => vec(box ?? nowhere)).join(', ')});`,
      // Below and right of here is what stands beside the engine; the tank.
      `const ASIDE = ${vec(turbo ? [cold - 0.7 * c - 0.31, (cold + hot) / 2, shaft + volute + 0.35 * e, hot] : [bx - lobe - 0.15, 9, by__ + apart + lobe + 0.03, 9])}; const STORED = ${vec([x, r, high, 0])};`,
      // The shaft's height, and how far the compressor's wheel and the turbine's shroud reach; where the wheel ends, and the turbine's housing begins.
      `const TURNS_AT = ${vec([shaft, c, 1.06 * d, from])}; const WHEEL_TO = ${(cold + 0.34 * c).toFixed(4)};`,
      `const GATE = ${vec([u(l.gate.hinge[0]), h(l.gate.hinge[1]), u(l.gate.hinge[0]) - by_, e])};`,
      `const ROTORS = ${vec([bx, by__, apart, lobe])};`,
    ].join('\n'),
    lobe,
  };
}
/** The same for an engine without. */
export const unboosted = `const BOOST = 0u; const DOOR = array<vec4f, 8>(); const ASIDE = vec4f(9.0); const STORED = vec4f(); const TURNS_AT = vec4f(); const WHEEL_TO = 0.0; const GATE = vec4f(); const ROTORS = vec4f();`;

/** The exhaust's way from its `from`th place on to the top of the turbine's scroll, which it enters from above. */
function header(shape: EngineShape, l: Layout, from: number): Spot[] {
  const { unit } = shape,
    spots = outward.slice(from, turnsAt + 1).map(([x, y]): Spot => [...l.at(x, y), 0, l.exhaust]),
    [x, y] = spots.at(-1)!,
    top = l.shaft + l.around;
  return [
    ...spots.slice(0, -1),
    ...bent(
      [
        spots.at(-2)!,
        [x, y, 0, l.exhaust],
        [l.inflow, y - 0.12 * unit, 0, l.exhaust],
        [l.inflow, top, 0, l.exhaust],
      ],
      0.22 * unit,
    ).slice(1),
  ];
}

/** `Placed` of the groups that only a boosted engine has, in `petrolGroups`' order from `turbo` on. */
export function boostPlaces(shape: EngineShape, shown: PetrolShown['boost'], gap: number) {
  const l = boostLayout(shape, gap),
    angle = shown?.angle ?? 0,
    [c, s] = [cos(angle), sin(angle)],
    open = 0.9 * (shown?.gate ?? 0),
    [x, y] = l.blower,
    { hinge, lever } = l.gate,
    // The belt's joint, clockwise round the pulleys as the crank turns.
    loop = beltLoop(l, 0.03 * shape.unit),
    steps = loop.map((p, k) => {
      const q = loop[(k + 1) % loop.length]!;
      return Math.hypot(q[0] - p[0], q[1] - p[1]);
    }),
    long = steps.reduce((sum, one) => sum + one, 0);
  let left = long - (((((angle / shape.machine.boost.belt.ratio) * l.crank) % long) + long) % long),
    k = 0;
  while (left > steps[k]! && k < loop.length - 1) {
    left -= steps[k++]!;
  }
  const [p, q] = [loop[k]!, loop[(k + 1) % loop.length]!],
    t = left / (steps[k] || 1),
    lean = Math.atan2(q[1] - p[1], q[0] - p[0]);
  return new Float32Array([
    0, l.shaft, c, s,
    0, l.shaft, c, s,
    0, 0, 1, 0,
    ...hinge, cos(open), sin(open),
    // The rod goes with the lever's end.
    -lever * sin(open), lever * (cos(open) - 1), 1, 0,
    // The rotors turn against each other, a quarter apart.
    x, y - l.apart, c, -s,
    x, y + l.apart, -s, c,
    // What shows of the rotors once they are too fast to follow stands at the blower's middle.
    x, y, 1, 0,
    p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), cos(lean), sin(lean),
  ]); // prettier-ignore
}

/** A two-lobed Roots rotor's outline: cycloids of a pitch circle `0.8 * lobe`, so that two never cut into each other. */
function rotor(lobe: number): Point[] {
  const pitch = 0.8 * lobe,
    made = pitch / 4;
  return Array.from({ length: 96 }, (_, k): Point => {
    const t = (2 * PI * k) / 96,
      outer = sin(2 * t) >= 0,
      r = outer ? pitch + made : pitch - made,
      way = outer ? -1 : 1;
    const x = r * cos(t) + way * made * cos((r / made) * t),
      y = r * sin(t) - made * sin((r / made) * t);
    // Turned so that the lobes lie along x.
    return [(x + y) / sqrt(2), (y - x) / sqrt(2)];
  });
}

/**
 * Half a scroll behind the cut, round an axis along x: its tube is `from` wide above the axis and `to` below it. The
 * half of its wall that faces the axis is left away, so that one sees into it; and its cut face is left open above or
 * below (`opens`), where a pipe leads in.
 */
function layScroll(
  solids: Solids,
  x: number,
  y: number,
  around: number,
  from: number,
  to: number,
  material: number,
  opens: 'above' | 'below',
  lining: number = of.inside,
) {
  // prettier-ignore
  const steps = 32,
    ring = 32,
    wall = 0.035,
    place = (k: number, j: number, out: number) => {
      const a = (PI * k) / steps,
        tube = from + ((to - from) * k) / steps + out,
        b = (2 * PI * j) / ring,
        r = around + tube * cos(b);
      return {
        at: [x + tube * sin(b), y + r * cos(a), -r * sin(a)] as Place,
        look: [sin(b), cos(b) * cos(a), -cos(b) * sin(a)] as Place,
      };
    };
  for (const [out, skin, way] of [
    [0, lining, -1],
    [wall, material, 1],
  ] as const) {
    for (let k = 0; k < steps; k++) {
      for (let j = 0; j < ring; j++) {
        if (cos((2 * PI * (j + 0.5)) / ring) < -0.3) {
          continue;
        }
        const corners = [
          place(k, j, out),
          place(k + 1, j, out),
          place(k + 1, j + 1, out),
          place(k, j + 1, out),
        ];
        solids.leaf(
          corners.map((c) => c.at),
          corners.map((c) => c.look.map((v) => way * v) as unknown as Place),
          skin,
        );
      }
    }
  }
  // The sawn faces, above and below.
  for (const k of [0, steps]) {
    for (let j = 0; j < ring; j++) {
      // Away from the axis is where the pipe comes from.
      if ((k === 0) === (opens === 'above') && cos((2 * PI * (j + 0.5)) / ring) > 0.45) {
        continue;
      }
      const corners = [place(k, j, 0), place(k, j, wall), place(k, j + 1, wall), place(k, j + 1, 0)];
      solids.leaf(
        corners.map((c) => c.at),
        corners.map(() => [0, 0, 1] as Place),
        of.sawn,
      );
    }
  }
}

export function layBoost(shape: EngineShape, kind: 'none' | 'turbo' | 'belt', gap: number) {
  const solids = createSolids(petrolSawn),
    { plate, turned, within, pipe, halfPipe, nut, leaf } = solids,
    { unit } = shape,
    l = boostLayout(shape, gap),
    exhaustPipe = outward.map(([x, y]): Place => [x, y, 0]),
    r = shape.ports.pipe,
    thick = 0.03 * sqrt(unit),
    { tank, bore, exhaust } = l;
  // The exhaust pipe beyond its cut, in the head's frame: whole to where it leaves the picture, unless a turbine
  // takes it.
  within({ group: by.head, scale: unit }, () => {
    if (kind !== 'turbo') {
      pipe(exhaustPipe.slice(sawnTo), r + 0.027, of.hot, 22, false);
    }
    halfPipe([exhaustPipe[sawnTo - 1]!, exhaustPipe[sawnTo]!], r + 0.027, r + 0.062, of.steel, 20);
    // A turbine stands where the small engine's probe and its lead would be.
    if (unit === 1 && kind !== 'turbo') {
      within({ at: [2.45, -0.22, -0.02], x: [0.62, 0.79, 0], y: [0.79, -0.62, 0] }, () => {
        turned([[-0.17, 0], [-0.17, 0.035], [0.02, 0.035], [0.02, 0.075], [0.12, 0.075], [0.12, 0.05], [0.4, 0.045], [0.4, 0]], of.steel, { steps: 18 }); // prettier-ignore
        turned([[0.36, 0], [0.36, 0.055], [0.5, 0.05], [0.5, 0]], of.rubber, { steps: 14 }); // prettier-ignore
      });
      pipe(soft([[2.76, 0.175], [2.95, 0.38], [3.3, 0.45], [3.9, 0.0], [4.3, -1.2], [4.4, -2.7]]).map(([x, y], k): Place => [x, y, -0.02 - 0.04 * k]), 0.02, of.rubber, 8); // prettier-ignore
    }
  });
  if (kind === 'none') {
    return solids.done();
  }
  const places = (way: Way) => way.map(([x, y, z]): Place => [x, y, z]),
    /** A pipe sawn open along its way, dark inside. */
    open = (way: Way, inner: number, material: number, wall = thick) =>
      halfPipe(places(way), inner, inner + wall, material, 28, of.inside),
    /** A ring round a sawn pipe at a place, along x or along y. */
    collar = (
      x: number,
      y: number,
      along: 'x' | 'y',
      inner: number,
      long: number,
      material: number,
      out = 2.2 * thick,
    ) =>
      within(
        { at: [x, y, 0], ...(along === 'y' && { x: [0, 1, 0], y: [1, 0, 0] }) },
        () =>
        turned([[-long / 2, inner], [long / 2, inner], [long / 2, inner + out], [-long / 2, inner + out]], material, along === 'y' ? { from: 0, to: PI, steps: 40 } : { from: PI, to: 2 * PI, steps: 40 }), // prettier-ignore
      ),
    /** An opening drawn over a wall's cut face where a pipe comes through it. */
    through = (left: number, right: number, low: number, high: number) =>
      plate(oblong(left, right, low, high), 0.001, 0.002, of.inside, { back: false }),
    /** An open mouth that faces along x. */
    bell = (x: number, y: number, way: 1 | -1, radius: number) =>
      within(
        { at: [x, y, 0] },
        () =>
        turned([[0, radius], [0, radius + thick], [way * 0.14 * unit, radius + 1.6 * thick], [way * 0.3 * unit, radius + 0.45 * radius], [way * 0.3 * unit, radius + 0.3 * radius], [way * 0.16 * unit, radius + 0.1 * radius]].map(([a, rr]): Point => [a!, rr!]), of.cast, { from: PI, to: 2 * PI, steps: 40, ends: of.sawn_steel }), // prettier-ignore
      );
  within({ cut: 0 }, () => {
    layCharge();
    layTank();
    if (kind === 'turbo') {
      layTurbo();
    } else {
      layBlower();
    }
  });
  return solids.done();

  /** The charge's pipe from compressor or blower to the tank and from there into the throttle. */
  function layCharge() {
    const { under, shaft, outflow, volute, blower, lobe, flange } = l,
      turbo = kind === 'turbo',
      /** Where it leaves the compressor or blower, and where its first leg goes down. */
      x = turbo ? outflow : blower[0] - lobe - 0.14 * unit,
      near = tank.x + tank.radius + 0.25 * unit,
      hose = turbo ? shaft - volute - 0.3 * unit : blower[1],
      /** From where the plain tube goes: down and on to the left in the cut, or from a stub straight back. */
      back: Way = turbo
        ? [[outflow, under + 0.3 * unit, 0, bore], [outflow, under, 0, bore], [1.05 * unit, under, 0, bore], [1.05 * unit, under, l.behind, bore], [near, under, l.behind, bore], [near, under, 0, bore], [near - 0.05, under, 0, bore]]
        : [[x, blower[1], 0, bore], [x - 0.08 * unit, blower[1], 0, bore], [x - 0.08 * unit, blower[1], l.hidden, bore], [x - 0.08 * unit, under, l.hidden, bore], [near, under, l.hidden, bore], [near, under, 0, bore], [near - 0.05, under, 0, bore]]; // prettier-ignore
    open(turbo ? [[outflow, shaft - volute, 0, bore], [outflow, under + 0.3 * unit, 0, bore]] : [[blower[0] - lobe, blower[1], 0, bore], [x, blower[1], 0, bore]], bore, of.cast); // prettier-ignore
    pipe(places(bent(back, 0.24 * unit)), bore + thick, of.cast, 28);
    // Its hose, held by two clamps, and its flange.
    const along = turbo ? 'y' : 'x',
      [hx, hy] = turbo ? [x, hose] : [x, blower[1]];
    collar(hx, hy, along, bore + 0.5 * thick, 0.2 * unit, of.rubber, 1.4 * thick);
    for (const side of [-1, 1]) {
      collar(hx + (turbo ? 0 : side * 0.07 * unit), hy + (turbo ? side * 0.07 * unit : 0), along, bore + 1.4 * thick, 0.03 * unit, of.steel, 1.4 * thick); // prettier-ignore
    }
    if (turbo) {
      collar(x, shaft - volute - 0.11 * unit, 'y', bore, 0.05 * unit, of.steel);
    }
    // Into the tank.
    open(
      [
        [near - 0.05, under, 0, bore],
        [tank.x + tank.radius - 0.06 * unit, under, 0, bore],
      ],
      bore,
      of.cast,
    );
    collar(tank.x + tank.radius + 0.03 * unit, under, 'x', bore + thick, 0.06 * unit, of.steel);
    // Out of its top and to the throttle.
    open(bent([[tank.x, neckAt(tank.radius - thick), 0, bore], [tank.x, flange[1], 0, bore], [flange[0], flange[1], 0, bore]], 0.3 * unit), bore, of.cast); // prettier-ignore
    collar(tank.x, tank.high + 0.03 * unit, 'y', bore + thick, 0.06 * unit, of.steel);
    collar(flange[0] - 0.035 * unit, flange[1], 'x', bore + thick, 0.07 * unit, of.steel);
  }

  /** Where the tank's upper dome, of this radius, is as wide as the pipe out of it. */
  function neckAt(r: number) {
    return tank.high - 0.45 * tank.radius + 0.45 * sqrt(r * r - bore * bore);
  }

  /** The tank: steel, sawn open, dark inside, with two straps and its legs, and open where its pipes come in and go out. */
  function layTank() {
    within({ at: [tank.x, 0, 0], x: [0, 1, 0], y: [1, 0, 0] }, () => {
      const { low, high, radius: R } = tank,
        dome = (end: number, way: number, rr: number): Point[] =>
          Array.from({ length: 9 }, (_, k) => [end + way * 0.45 * rr * sin((PI / 2) * (k / 8)), rr * cos((PI / 2) * (k / 8))]), // prettier-ignore
        shell = (R_: number): Point[] => [
          ...dome(low + 0.45 * R, -1, R_).toReversed(),
          ...dome(high - 0.45 * R, 1, R_).filter(([, rr]) => rr > bore),
          [neckAt(R_), bore],
        ],
        /** Of such a shell what lies between two heights. */
        part = (r: number, from: number, to: number): Point[] => [
          ...(from > low ? [[from, r] as const] : []),
          ...shell(r).filter(([a]) => a > from && a < to),
          ...(to < high ? [[to, r] as const] : []),
        ];
      for (const [from, to, hole] of [
        [-Infinity, l.under - bore, 0],
        // The pipe comes in on the right, where the turn begins.
        [l.under - bore, l.under + bore, Math.asin(bore / R)],
        [l.under + bore, Infinity, 0],
      ] as const) {
        const inner = part(R - thick, from, to),
          around = { from: hole, to: PI, steps: 40 };
        turned([...inner, ...part(R - 1.3 * thick, from, to).toReversed()], of.inside, around);
        turned([...part(R, from, to), ...inner.toReversed()], of.steel, { ...around, ends: of.sawn_steel });
      }
      for (const a of [low + 0.9 * R, high - 0.9 * R]) {
        turned([[a - 0.05 * unit, R], [a + 0.05 * unit, R], [a + 0.05 * unit, R + thick], [a - 0.05 * unit, R + thick]], of.bed, { from: 0, to: PI, steps: 40, ends: of.sawn }); // prettier-ignore
      }
      for (const side of [-1, 1]) {
        pipe([[low + 0.2 * R, side * 0.7 * R, -0.3 * R], [l.floor, side * 0.9 * R, -0.3 * R]], 0.05 * unit, of.bed, 8); // prettier-ignore
      }
    });
  }

  function layTurbo() {
    const { hot, cold, shaft, compressor: c, driven: d, around, volute, inflow, outflow } = l,
      e = exhaust,
      { hinge, lever, from, to, top } = l.gate,
      sleeve = (x: number, long: number, inner: number, outer: number, material: number) =>
        within(
          { at: [x, shaft, 0] },
          () =>
          turned([[0, inner], [long, inner], [long, outer], [0, outer]], material, { from: PI, to: 2 * PI, steps: 40, ends: petrolSawn[material] ?? material }), // prettier-ignore
        ),
      /** A wall in the cut, as deep as the pipes. */
      wall = (left: number, right: number, low: number, high: number) =>
        plate(oblong(left, right, low, high), -e - thick, 0, of.turbine),
      axle = 0.18 * d;
    // ---- The header, sawn open down into the turbine's scroll, with its flange.
    open(header(shape, l, sawnTo - 1), e + 0.004 * unit, of.hot, 0.023 * unit);
    collar(inflow, shaft + around + 1.02 * e, 'y', e + 0.02 * unit, 0.07 * unit, of.steel);
    // ---- Turbine: cast iron, the gas goes in at the rim and leaves along the shaft to the right.
    layScroll(solids, inflow, shaft, around, e + 0.004 * unit, 0.45 * e, of.turbine, 'above', of.turbine);
    sleeve(hot - 0.55 * d, thick, 1.7 * axle, d + 0.35 * e, of.turbine);
    sleeve(hot + 0.25 * d, from - hot - 0.25 * d, 1.06 * d, 1.06 * d + thick, of.turbine);
    // ---- Its outlet's housing, with the way past the wheel from the header and the wastegate's flap in it.
    const by_ = from + 1.05 * e,
      up = shaft + around + 1.55 * e;
    open(bent([[inflow + 0.5 * e, up - 0.15 * e, 0, 0], [by_, up, 0, 0], [by_, top - 0.05 * e, 0, 0]], 0.5 * e), 0.42 * e, of.turbine); // prettier-ignore
    wall(from, from + thick, shaft + 1.06 * d, top);
    wall(from, from + thick, shaft - e - thick, shaft - 1.06 * d);
    wall(to - thick, to, shaft + e, top);
    wall(from, to, shaft - e - thick, shaft - e);
    wall(from, by_ - 0.42 * e, top - thick, top);
    wall(by_ + 0.42 * e, to, top - thick, top);
    plate(oblong(from, to, shaft - e, top), -e - thick, -e, of.turbine);
    // The flap on its arm, hinged in the wall: it swings down to let gas past.
    within({ group: by.flap }, () => {
      const arm = hinge[0] - by_;
      plate(
        oblong(-arm - 0.5 * e, -arm + 0.5 * e, -0.05 * e, 0.14 * e, 0.04 * e),
        -0.6 * e,
        0.004,
        of.sawn_steel,
      );
      plate(oblong(-arm, 0, -0.2 * e, 0), -0.2 * e, 0.006, of.steel);
      plate(round(0, 0, 0.17 * e, 16), 0, 0.08 * unit, of.steel, { bevel: 0.005 });
      // Outside, its lever.
      plate(
        band(
          [
            [0, 0],
            [0, lever],
          ],
          0.17 * e,
        ),
        0.05 * unit,
        0.075 * unit,
        of.steel,
        { bevel: 0.005 },
      );
      nut([0, 0, 0.08 * unit], [0, 0, 1], 0.09 * e, of.brass);
      nut([0, lever, 0.075 * unit], [0, 0, 1], 0.09 * e, of.brass);
    });
    // The rod from the lever to the can, which a bracket holds on the compressor's housing.
    const high = hinge[1] + lever,
      can = outflow + 0.5 * c;
    within({ group: by.push }, () => pipe([[can, high, 0.09 * unit], [hinge[0], high, 0.09 * unit]], 0.025 * unit, of.bright, 8)); // prettier-ignore
    within(
      { at: [outflow - 0.2 * c, high, 0.09 * unit] },
      () =>
      turned([[0, 0], [0, 0.75 * e], [0.04 * unit, 1.05 * e], [0.45 * c, 1.05 * e], [0.45 * c + 0.03 * unit, 1.2 * e], [0.45 * c + 0.06 * unit, 1.05 * e], [0.8 * c, 0.6 * e], [0.8 * c, 0]], of.cast, { steps: 32 }), // prettier-ignore
    );
    plate(band([[outflow, shaft + volute + 0.25 * e], [outflow + 0.2 * c, high - 0.6 * e]], 0.3 * e), 0.02 * unit, 0.045 * unit, of.steel); // prettier-ignore
    // ---- Centre housing, sawn: two floating bearings, and the oil's way to them and out.
    const a = cold + 0.45 * c,
      b = hot - 0.55 * d,
      long = b - a,
      inner = 1.7 * axle;
    within(
      { at: [a, shaft, 0] },
      () =>
      turned([[0, inner], [0, 0.95 * d], [0.12 * long, 0.95 * d], [0.2 * long, 0.75 * d], [0.8 * long, 0.75 * d], [0.88 * long, 1.1 * d], [long, 1.1 * d], [long, inner]].map(([x, y]): Point => [x!, y!]), of.cast, { from: PI, to: 2 * PI, steps: 40, ends: of.sawn }), // prettier-ignore
    );
    for (const x of [a + 0.08 * long, b - 0.34 * long]) {
      sleeve(x, 0.26 * long, 1.05 * axle, inner, of.brass);
    }
    const oil = 0.045 * d,
      gallery = shaft + (inner + 0.75 * d) / 2,
      middle = (a + b) / 2;
    through(a + 0.2 * long, b - 0.2 * long, gallery - oil, gallery + oil);
    through(middle - oil, middle + oil, gallery, shaft + 0.75 * d);
    for (const x of [a + 0.21 * long, b - 0.21 * long]) {
      through(x - oil, x + oil, shaft + inner, gallery);
    }
    through(middle - 1.6 * oil, middle + 1.6 * oil, shaft - 0.75 * d, shaft - inner);
    pipe(places(bent([[middle, shaft + 0.75 * d, -0.05, 0], [middle, shaft + 1.5 * d, -0.05, 0], [middle - d, shaft + 1.9 * d, -0.7 * unit, 0]], 0.1 * unit)), 0.028 * unit, of.copper, 24); // prettier-ignore
    pipe(places(bent([[middle, shaft - 0.75 * d, -0.05, 0], [middle, shaft - 1.7 * d, -0.05, 0], [middle - 0.2 * unit, shaft - 2.2 * d, -0.7 * unit, 0]], 0.1 * unit)), 0.05 * unit, of.rubber, 24); // prettier-ignore
    // ---- Compressor: cast aluminium, air in along the shaft from the left, out at the rim into its scroll.
    layScroll(solids, outflow, shaft, volute, 0.3 * e, bore, of.cast, 'below');
    sleeve(cold + 0.36 * c, 0.09 * c, inner, c + 0.3 * e, of.cast);
    sleeve(cold - 0.7 * c, 0.66 * c, 1.04 * c, 1.04 * c + thick, of.cast);
    bell(cold - 0.7 * c, shaft, -1, 1.04 * c);
    // ---- What goes out: a pipe sawn open through the silencer.
    open(
      [
        [to - thick, shaft, 0, e],
        [hot + 3 * unit, shaft, 0, e],
      ],
      e,
      of.hot,
    );
    within({ at: [to + 0.45 * unit, shaft, 0] }, () => {
      const R = 2.3 * e,
        deep = 1.3 * unit,
        cone = 0.14 * unit;
      turned([[0, e + thick], [cone, R], [deep - cone, R], [deep, e + thick], [deep, e], [deep - cone, R - thick], [cone, R - thick], [0, e]].map(([x, y]): Point => [x!, y!]), of.steel, { from: PI, to: 2 * PI, steps: 40, ends: of.sawn_steel }); // prettier-ignore
    });
    layWheels(axle);
  }

  /** Shaft and both wheels, which turn, and what the eye makes of blades that pass too fast. */
  function layWheels(axle: number) {
    const { hot, cold, shaft, compressor: c, driven: d } = l;
    within({ group: by.turbo }, () => {
      turned([[cold - 0.7 * c, 0], [cold - 0.7 * c, 0.7 * axle], [cold - 0.55 * c, axle], [hot + 0.55 * d, axle], [hot + 0.55 * d, 0]], of.steel, { steps: 20 }); // prettier-ignore
      // Hubs: each swells toward its wheel's back. A nut holds the compressor's.
      turned([[cold - 0.55 * c, 0], [cold - 0.55 * c, 0.2 * c], [cold - 0.2 * c, 0.27 * c], [cold + 0.12 * c, 0.5 * c], [cold + 0.27 * c, 0.98 * c], [cold + 0.34 * c, 0.98 * c], [cold + 0.34 * c, 0]], of.bright, { steps: 32 }); // prettier-ignore
      turned([[hot - 0.45 * d, 0], [hot - 0.45 * d, 0.95 * d], [hot - 0.35 * d, 0.95 * d], [hot - 0.2 * d, 0.45 * d], [hot + 0.3 * d, 0.25 * d], [hot + 0.55 * d, 0.2 * d], [hot + 0.55 * d, 0]], of.hot, { steps: 32 }); // prettier-ignore
      turned([[cold - 0.7 * c, 0], [cold - 0.7 * c, 0.13 * c], [cold - 0.55 * c, 0.13 * c], [cold - 0.55 * c, 0]], of.brass, { steps: 6 }); // prettier-ignore
    });
    /** Blades from hub to shroud: along its way from the eye (0) to the back (1) each is at `x`, `inner` to `outer` out,
     * and turned by `twist` about the shaft. */
    const blades = (
      count: number,
      material: number,
      x: (s: number) => readonly [number, number],
      radii: (s: number) => readonly [number, number],
      twist: (s: number) => number,
      first = 0,
      start = 0,
    ) => {
      for (let k = 0; k < count; k++) {
        const around = first + (2 * PI * k) / count,
          point = (s: number, edge: 0 | 1): Place => {
            const a = around + twist(s),
              radius = radii(s)[edge];
            return [x(s)[edge], radius * cos(a), radius * sin(a)];
          };
        for (let n = 0; n < 8; n++) {
          const [u, v] = [start + ((1 - start) * n) / 8, start + ((1 - start) * (n + 1)) / 8],
            corners = [point(u, 0), point(v, 0), point(v, 1), point(u, 1)],
            [p, q, , t] = corners as [Place, Place, Place, Place],
            one = [q[0] - p[0], q[1] - p[1], q[2] - p[2]],
            two = [t[0] - p[0], t[1] - p[1], t[2] - p[2]],
            normal: Place = [one[1]! * two[2]! - one[2]! * two[1]!, one[2]! * two[0]! - one[0]! * two[2]!, one[0]! * two[1]! - one[1]! * two[0]!]; // prettier-ignore
          leaf(corners, [normal, normal, normal, normal], material);
        }
      }
    };
    const inducer = (count: number, first: number, start: number) =>
        blades(count, of.bright, (s) => [cold - 0.5 * c + 0.77 * c * s * s, cold - 0.52 * c + 0.64 * c * s ** 3], (s) => [(0.19 + 0.79 * s ** 3) * c, (0.74 + 0.26 * s ** 2) * c], (s) => 1.0 * (1 - s) ** 2 + 0.55 * s * s, first, start), // prettier-ignore
      exducer = (count: number) =>
        blades(count, of.hot, (s) => [hot + 0.5 * d - 0.85 * d * s ** 0.6, hot + 0.55 * d - 0.75 * d * s], (s) => [(0.18 + 0.75 * s ** 3) * d, (0.72 + 0.28 * s) * d], (s) => -0.9 * (1 - s) ** 2); // prettier-ignore
    within({ group: by.blades }, () => {
      // Six long blades and six that start further in, leaning back toward the rim.
      inducer(6, 0, 0);
      inducer(6, PI / 6, 0.42);
      exducer(10);
    });
    // Too fast to follow, a wheel is a smooth body inside what its blades' edges sweep, which the eye sees through
    // (fields/petrol-boost.wgsl, `veil_vertex`).
    within({ group: by.smear, at: [0, shaft, 0] }, () => {
      const share = 0.84,
        swept = (from: number, to: number) =>
          Array.from({ length: 9 }, (_, n) => from + ((to - from) * n) / 8),
        eye: Point[] = swept(0, 1).map((t) => [
          cold - 0.52 * c + 0.64 * c * t ** 3,
          share * (0.74 + 0.26 * t * t) * c,
        ]),
        out: Point[] = swept(1, 0).map((t) => [hot + 0.55 * d - 0.75 * d * t, share * (0.72 + 0.28 * t) * d]);
      turned([[cold - 0.52 * c, 0], ...eye, [cold + 0.3 * c, share * c], [cold + 0.3 * c, 0]], of.bright, { steps: 40 }); // prettier-ignore
      turned([[hot - 0.3 * d, 0], [hot - 0.3 * d, share * d], ...out, [hot + 0.55 * d, 0]], of.hot, { steps: 40 }); // prettier-ignore
    });
  }

  function layBlower() {
    const { blower: [x, y], lobe, apart, deep, pulley, crank } = l, // prettier-ignore
      room = lobe + 0.012,
      /** Round both rotors' chambers, so far from their axes. */
      casing = (rr: number) => [
        ...round(x, y - apart, rr, 24, PI, 2 * PI),
        ...round(x, y + apart, rr, 24, 0, PI),
      ];
    plate(casing(room + 0.06 * unit), -deep, -bore, of.cast, { holes: [casing(room)], back: false });
    // As deep as its mouths are, its wall is open between an upper and a lower half.
    for (const side of [1, -1]) {
      const half = (rr: number) =>
          round(x, y + side * apart, rr, 24, side > 0 ? 0 : PI, side > 0 ? PI : 2 * PI),
        edge = (rr: number): Point => [x + rr, y + side * bore];
      plate(
        [
          edge(side * (room + 0.06 * unit)),
          ...half(room + 0.06 * unit),
          edge(-side * (room + 0.06 * unit)),
          edge(-side * room),
          ...half(room).toReversed(),
          edge(side * room),
        ],
        -bore,
        0,
        of.cast,
        { bevel: 0.012, back: false },
      );
    }
    plate(casing(room + 0.06 * unit), -deep - 0.05 * unit, -deep, of.cast);
    plate(casing(room), -deep + 0.001, -deep + 0.002, of.inside, { back: false });
    // Its two mouths, and the open one that draws.
    for (const [side, long] of [
      [1, 0.5 * unit],
      [-1, 0.06 * unit],
    ] as const) {
      open(
        [
          [x + side * (room - 0.02), y, 0, bore],
          [x + side * (room + long), y, 0, bore],
        ],
        bore,
        of.cast,
      );
      collar(x + side * (room + 0.08 * unit), y, 'x', bore + thick, 0.05 * unit, of.steel);
    }
    bell(x + room + 0.5 * unit, y, 1, bore);
    for (const group of [by.lobe, by.other]) {
      within({ group }, () => {
        plate(rotor(lobe), -deep + 0.02, -0.004, of.bright, { bevel: 0.008, holes: [round(0, 0, 0.14 * lobe, 16)], back: false }); // prettier-ignore
        plate(round(0, 0, 0.14 * lobe, 16), -deep, 0.05 * unit, of.steel, { bevel: 0.006 });
      });
    }
    within({ group: by.still }, () => {
      for (const side of [-1, 1]) {
        plate(round(0, side * apart, lobe, 40), -0.5 * deep, -0.5 * deep + 0.02, of.cast);
      }
    });
    // ---- The belt behind, from a pulley on the crank to one on the lower rotor's shaft, and its joint.
    const z = -deep - 0.14 * unit,
      wide = 0.09 * unit;
    plate(beltLoop(l, 0.06 * unit), z - wide, z + wide, of.leather, { holes: [beltLoop(l, 0)] });
    within({ group: by.joint }, () => {
      plate(oblong(-0.07 * unit, 0.07 * unit, -0.045 * unit, 0.045 * unit), z - wide - 0.005, z + wide + 0.006, of.white); // prettier-ignore
    });
    within({ group: by.lobe }, () => {
      plate(round(0, 0, pulley, 40), z - wide, z + wide, of.bright, { bevel: 0.015 });
      plate(
        oblong(0.2 * pulley, 0.96 * pulley, -0.08 * pulley, 0.08 * pulley),
        z + wide,
        z + wide + 0.01,
        of.white,
      );
      pipe(
        [
          [0, 0, z],
          [0, 0, -deep],
        ],
        0.1 * lobe,
        of.steel,
        10,
      );
    });
    within({ group: by.crank }, () => {
      // A rim on a hub and four spokes, so what turns behind it shows.
      plate(round(0, 0, crank, 64), z - wide, z + wide, of.iron, { holes: [round(0, 0, 0.86 * crank, 64)], bevel: 0.012 }); // prettier-ignore
      plate(round(0, 0, 0.16 * crank, 24), z - wide, z + wide, of.iron);
      const arm = 0.04 * crank;
      plate(oblong(-0.88 * crank, 0.88 * crank, -arm, arm), z - 0.4 * wide, z + 0.4 * wide, of.iron);
      plate(oblong(-arm, arm, -0.88 * crank, 0.88 * crank), z - 0.4 * wide, z + 0.4 * wide, of.iron);
      nut([0, 0, z + wide], [0, 0, 1], 0.09 * unit, of.steel);
    });
    // Its bracket down to what the engine stands on.
    plate(oblong(x - 0.45 * lobe, x + 0.45 * lobe, l.floor, y - apart - room - 0.04 * unit), -0.7 * deep, -0.4 * deep, of.bed, { bevel: 0.02 }); // prettier-ignore
  }
}
