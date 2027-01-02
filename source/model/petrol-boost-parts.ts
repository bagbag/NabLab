import { acrossOf, exhaustPieces, scrollOf } from './exhaust-line';
import { offLine } from './off-line';
import { gapOf } from './petrol-engine';
import {
  of,
  by,
  nearest,
  petrolWalls,
  sawnTo,
  soft,
  outward,
  petrolSawn,
  tankRadius,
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
import { wankelAt, wankelTurbo, wankelWalls } from './wankel-parts';

const { PI, sin, cos, sqrt, cbrt } = Math;
export type BoostShown = NonNullable<PetrolShown['boost']>;
/** Of `outward`: where a turbine's scroll has its middle above the shaft, straight on from the header. */
const turnsAt = 24;

/** What is the engine's own of it: where its exhaust comes from and its charge goes. */
function siteOf(shape: EngineShape, gap: number) {
  const { unit, machine, ports } = shape,
    radius = tankRadius(shape),
    /** What the engine stands on. */
    floor = unit > 1 ? -11 : -1.4;
  if (shape.kind === 'wankel') {
    const { header, exhaust, bore, tank, under, high } = wankelTurbo,
      low = floor + 0.05;
    return {
      // Its gas has the world's own measures.
      rim: 0,
      floor,
      exhaust: exhaust * shape.chosen.width,
      bore,
      header,
      /** The header comes up into the turbine from below. */
      rises: true,
      gasHigh: high,
      /** Heights at which pipes meet the tank's side; and where the throttle's leaves at its top. */
      tank: { x: tank, radius, low, high: low + 5.5 * radius, sides: [wankelAt.level, under], flange: undefined, strap: -0.45 }, // prettier-ignore
      under,
      /** All of the charge's pipe is in the cut. */
      behind: 0,
      /** The lift-off valve hangs under the bend of that pipe; where its hose goes, to the pipe behind the throttle. */
      valve: { x: undefined, up: -1, hose: [[-2.2, wankelAt.level + bore + 0.05]] },
      /** Where the charge's pipe turns toward the tank, before it goes behind the cut. */
      turns: undefined,
      /** Of what has no bounds below: how low compressor and turbine reach. */
      least: { cold: under + 0.27, hot: header.at(-1)![1] + 0.24 },
      /** The bearings' oil, from and to the engine, the Wankel's at the back of its side housing: on from above and below the middle of their housing at `x`. */
      oil: (x: number, high: number, low: number): readonly [Way, Way] => [
        [[x, high, -0.05, 0], [x, high, -0.95, 0], [x, 0.5, -0.95, 0], [-0.85, 0.5, -0.95, 0], [-0.85, 0.5, -0.5, 0]],
        [[x, low, -0.05, 0], [x, 0.25, -0.05, 0], [x, 0.25, -0.72, 0], [-0.95, 0.25, -0.72, 0], [-0.95, 0.25, -0.5, 0]],
      ], // prettier-ignore
    };
  }
  const begins = gapOf(machine.begins.compression, machine),
    /** The head's rim, which the compression moves; all that hangs from the head goes with it. */
    top = shape.top + (10 * gap) / unit,
    /** World dm of so many head units from the crank along x, and from the head's rim along y. */
    at = (x: number, y: number): Point => [unit * x, unit * (top + y)],
    // It hangs from the head's pipe, so that with that all of the gas's walls go up and down as one.
    low = (unit > 1 ? unit : floor + 0.05) + 10 * (gap - begins);
  return {
    rim: top,
    floor,
    exhaust: unit * ports.pipe,
    bore: unit * ports.in,
    header: outward.slice(sawnTo - 1, turnsAt + 1).map(([x, y]) => at(x, y)),
    rises: false,
    gasHigh: 0.95,
    // So far out that a bend leads from its top straight into the intake, to the flange of the throttle's body.
    tank: { x: -3.15 * unit, radius, low, high: Math.min(low + 5.5 * radius, unit * (top - 0.4)), sides: undefined, flange: at(-2.1, 0.5), strap: undefined }, // prettier-ignore
    under: undefined,
    behind: -0.95 * unit,
    valve: { x: -1.5 * unit, up: 1, hose: [[-1.5 * unit, unit * (top + 0.5)]] },
    turns: 1.05 * unit,
    least: { cold: -99, hot: -99 },
    oil: (x: number, high: number, low: number): readonly [Way, Way] => {
      const d = 5 * machine.boost.turbine.wheel;
      return [
        [[x, high, -0.05, 0], [x - d, high + 0.4 * d, -0.55 * unit, 0], [0.7 * unit, high + 0.4 * d, -0.55 * unit, 0]],
        [[x, low, -0.05, 0], [x - 0.2 * unit, low - 0.5 * d, -0.7 * unit, 0]],
      ]; // prettier-ignore
    },
  };
}

/** Of a scroll where the saw met it: along the shaft and out from it to its middle, and its radius. */
type Section = readonly [x: number, out: number, radius: number];
export function boostLayout(
  shape: EngineShape,
  gap = gapOf(shape.machine.begins.compression, shape.machine),
) {
  const { unit, machine } = shape,
    { wheel, turbine, belt } = machine.boost,
    site = siteOf(shape, gap),
    { exhaust, bore } = site,
    /** Radii of the compressor's and the turbine's wheel, and of the Roots rotors. */
    compressor = 5 * wheel.exducer,
    driven = 5 * turbine.wheel,
    lobe = cbrt((1000 * belt.turn) / (3 * PI)),
    [inflow, hy] = site.header.at(-1)!,
    hot = inflow + 0.1 * driven,
    // (With larger wheels or a wider pipe they stand no further apart: there is no more room between engine and turbine.)
    cold = hot - (compressor + driven) / shape.built.wheels - (2.1 * exhaust) / shape.chosen.width,
    /** How far from the shaft both scrolls begin: so much is left round each wheel for its slot. */
    turbineScroll = scrollOf(driven, exhaust, shape.built.nozzle),
    ring = { hot: turbineScroll.ring, cold: 1.04 * compressor + 0.38 * bore },
    /** Where the compressor's wheel ends. */
    air = cold + 0.34 * compressor,
    section = (r: number, from: number, x: number) => [x, from + r, r] as const,
    /** Each scroll where the saw met it, above the shaft and below: its middle along the shaft and out from it, and its
     * radius. The compressor's lies over its inlet, so that the air comes in at its side. */
    entry = section(exhaust, ring.hot, inflow),
    narrow = section(turbineScroll.narrow, ring.hot, inflow),
    scrolls: Readonly<Record<'hot' | 'cold', readonly [Section, Section]>> = {
      hot: site.rises ? [narrow, entry] : [entry, narrow],
      cold: [
        section(0.3 * exhaust, ring.cold, air - 0.225 * exhaust),
        section(bore, ring.cold, air - 0.75 * bore),
      ],
    },
    around = entry[1],
    volute = scrolls.cold[1][1],
    outflow = scrolls.cold[1][0],
    shaft = site.rises ? hy + around : hy - around,
    /** Behind the turbine: the middle and the radius of the room that the wastegate opens into. */
    chamber = [inflow + 1.91 * exhaust, 0.62 * exhaust] as const,
    flap = 0.8 * exhaust,
    /** Where the exhaust's pipe is bolted to the turbine's housing, whose walls are so thick. */
    wall = 0.21 * exhaust,
    bolted = chamber[0] + chamber[1] + 1.5 * wall,
    /** The blower: its middle, the rotors' distance from it, and how deep they reach behind the cut. */
    blower = [(hot + cold) / 2 - 0.1 * unit, shaft - 0.38 * unit] as const,
    apart = 0.8 * lobe,
    deep = 2 * lobe,
    pulley = 1.65 * lobe,
    /** How low the charge's pipe goes. */
    under = site.under ?? shaft - volute - 0.65 * unit,
    { fittings } = machine.boost,
    lets = 5 * fittings.valve,
    rear = behindTurbine(shape, exhaust, bolted + 0.1 * unit);
  return {
    ...site,
    /** The lift-off valve: where it stands on the charge's pipe, which way from there, and its hole's radius. */
    lets: {
      at: [site.valve.x ?? outflow, under + site.valve.up * bore, site.behind] as Place,
      up: site.valve.up,
      r: lets,
    },
    /** The wastegate's own pipe: its radius, and how long it is. */
    aside: { r: 5 * acrossOf(1.35 * turbine.gate), long: 10 * fittings.gatePipe },
    compressor,
    driven,
    lobe,
    hot,
    cold,
    shaft,
    around,
    volute,
    outflow,
    ring,
    scrolls,
    chamber,
    wall,
    bolted,
    rear,
    /** Where the pipe behind the silencer ends, and the mouths of compressor and blower. */
    leaves: [rear.at(-1)!.to + 1.2 * unit, shaft + 14, -0.9] as Place,
    mouths: { turbo: cold - 0.7 * compressor - 0.13 * unit, belt: blower[0] + lobe + 0.012 + 0.5 * unit },
    blower,
    apart,
    deep,
    pulley,
    /** Radius of the belt's pulley on the crank. */
    crank: pulley * belt.ratio,
    /** The wastegate's hinge above its hole, its flap's length, and its lever's. */
    gate: {
      hinge: [
        chamber[0] - chamber[1] + 0.145 * flap,
        shaft + around - (site.rises ? 0.55 : 0.35) * exhaust + 0.65 * flap,
      ] as const,
      flap,
      lever: 0.8 * exhaust,
    },
    /** Both wheels' hubs, from the front to the back: along the shaft and out from it. */
    hubs: {
      cold: [[-0.55, 0.2], [-0.2, 0.27], [0.12, 0.5], [0.27, 0.98], [0.34, 0.98]].map(([on, out]): Point => [cold + on! * compressor, out! * compressor]), // prettier-ignore
      hot: [[-0.45, 0.95], [-0.35, 0.95], [-0.2, 0.45], [0.3, 0.25], [0.55, 0.2]].map(([on, out]): Point => [hot + on! * driven, out! * driven]), // prettier-ignore
    },
    under,
    /** The turbine's scroll where the header comes into it, and across from there. */
    entry,
    narrow,
    /** Behind the belt, where a blower's charge crosses. */
    hidden: -1.6 * unit,
  };
}
type Layout = ReturnType<typeof boostLayout>;
/** What follows the turbine, as the gas line has it (`exhaustPieces`), from `x` on along the shaft: where each piece begins
 * and ends, its radius, and the radius of the wool round it. Pipes are drawn as wide beside the header as they are (the
 * Wankel's is drawn narrower than it is), cans as they are. */
function behindTurbine({ sizes, chosen, machine }: EngineShape, header: number, x: number) {
  const slice = machine.pipes.slice.exhaust,
    { silencer } = exhaustPieces(sizes, chosen, slice),
    bore = sizes.bore * chosen.width;
  let from = x;
  return silencer.map(({ slices, wide, wool }) => ({
    from,
    to: (from += 10 * slices * slice),
    r: wide > bore ? 5 * wide : (header * wide) / bore,
    wool: wool && 5 * wool,
  }));
}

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

/**
 * The rooms in a turbo's two housings, both for the gas and for the metal round them (`layHousing`): how far a place is
 * outside each, below 0 in it. What lies round the shaft is one outline of (along it, out from it); the scroll round that
 * goes from its section above the shaft behind the cut to the one below.
 */
function turboRooms(shape: EngineShape, l: Layout) {
  const { unit } = shape,
    { hot, cold, shaft, driven: d, compressor: c, exhaust: e, bore, ring, scrolls, chamber: [gate, wide] } = l, // prettier-ignore
    long = (a: number, b: number) => sqrt(a * a + b * b),
    scroll = ([above, below]: Layout['scrolls']['hot'], x: number, y: number, z: number, out: number) => {
      const t = Math.atan2(Math.abs(z), y - shaft) / PI,
        part = (k: 0 | 1 | 2) => above[k] + t * (below[k] - above[k]);
      return long(x - part(0), out - part(1)) - part(2);
    },
    [middle] = l.entry,
    /** The height of the wastegate's hole. */
    hole = l.gate.hinge[1] - 0.65 * l.gate.flap,
    // Plate, slot into the scroll, and the shroud along the blades' edges to where the exhaust goes on.
    behind: Point[] = [
      ...[[-0.45, 0], [-0.45, 1.06], [-0.43, 1.1]].map(([on, out]): Point => [hot + on! * d, out! * d]), // prettier-ignore
      [hot - 0.48 * d, ring.hot + 0.2 * e], [hot + 0.3 * d, ring.hot + 0.2 * e],
      ...[[0.16, 1.12], [0.18, 1.02], [0.27, 0.95], [0.55, 0.8], [0.7, 0.81]].map(([on, out]): Point => [hot + on! * d, out! * d]), // prettier-ignore
      [gate - 0.5 * wide, e], [l.rear[0]!.from + 0.05 * unit, e], [l.rear[0]!.from + 0.05 * unit, 0],
    ], // prettier-ignore
    before: Point[] = [
      ...[[-0.3, 1.35], [-0.16, 1.12], [-0.06, 0.97]].map(([on, out]): Point => [cold - 0.7 * c + on! * unit, out! * c]), // prettier-ignore
      ...[[-0.66, 0.84], [-0.5, 0.82], [-0.42, 0.87], [-0.2, 0.96], [-0.06, 1.05], [-0.04, 1.12]].map(([on, out]): Point => [cold + on! * c, out! * c]), // prettier-ignore
      [cold - 0.04 * c, ring.cold + 0.3 * e], [cold + 0.34 * c, ring.cold + 0.3 * e], [cold + 0.34 * c, 0],
    ]; // prettier-ignore
  before.unshift([before[0]![0], 0]);
  const [offBehind, offBefore] = [behind, before].map((one) => offLine(one, true)) as [Off, Off],
    header = offLine(l.header),
    bled = offLine([[middle, hole], [gate - wide, hole]]), // prettier-ignore
    chambered = offLine([[gate, shaft], [gate, hole + 0.5 * e]]), // prettier-ignore
    leaves = offLine([[l.outflow, shaft - l.volute], [l.outflow, l.under]]); // prettier-ignore
  const /** What holds all of these rooms where they meet the cut. */
    within = (
      outline: readonly Point[],
      sections: readonly Section[],
      lines: readonly (readonly [Point, number])[],
    ): Box => {
      // prettier-ignore
      const boxes = [
        ...outline.map(([a, r]): Box => [a, shaft - r, a, shaft + r]),
        ...sections.map(([at, out, r], k): Box => {
          const y = k ? shaft - out : shaft + out;
          return [at - r, y - r, at + r, y + r];
        }),
        ...lines.map(([[a, b], r]): Box => [a - r, b - r, a + r, b + r]),
      ];
      return [0, 1, 2, 3].map((k) => (k < 2 ? Math.min : Math.max)(...boxes.map((one) => one[k]!))) as unknown as Box; // prettier-ignore
    };
  return {
    within: {
      hot: within(behind, scrolls.hot, [
        ...l.header.map((p) => [p, e] as const),
        [[middle, hole], e],
        [[gate - wide, hole], e],
        [[gate, shaft], wide],
        [[gate, hole + 0.5 * e], wide],
      ]),
      cold: within(before, scrolls.cold, [[[l.outflow, shaft - l.volute], bore], [[l.outflow, l.under], bore]]), // prettier-ignore
    },
    hot: (x: number, y: number, z = 0) => {
      const out = long(y - shaft, z);
      return [
        offBehind(x, out),
        scroll(scrolls.hot, x, y, z, out),
        long(header(x, y), z) - e,
        // The wastegate's hole, and the room behind it.
        long(bled(x, y), z) - 0.3 * e,
        long(chambered(x, y), z) - wide,
      ];
    },
    cold: (x: number, y: number, z = 0) => {
      const out = long(y - shaft, z);
      return [
        offBefore(x, out),
        scroll(scrolls.cold, x, y, z, out),
        Math.max(long(leaves(x, y), z) - bore, l.under + 0.3 * unit - y),
      ];
    },
  };
}

type Off = ReturnType<typeof offLine>;
type Box = readonly [left: number, low: number, right: number, high: number];
/** Whether a place is outside (above 0) a box or round an axis along x a body of this outline; how far, but for corners. */
const offBox = (box: Box, x: number, y: number) => Math.max(box[0] - x, x - box[2], box[1] - y, y - box[3]);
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
    engine = shape.kind === 'wankel' ? wankelWalls(true, shape.chosen.width) : petrolWalls(shape),
    turbo = shape.boost === 'turbo',
    { rim } = l,
    u = (v: number) => v / unit,
    h = (v: number) => v / unit - rim,
    thick = 0.03 / sqrt(unit),
    [wide, e, hot, cold, c, d, around] = [l.bore, l.exhaust, l.hot, l.cold, l.compressor, l.driven, l.around].map(u) as [number, number, number, number, number, number, number], // prettier-ignore
    shaft = h(l.shaft),
    line = (way: Way): Point[] => way.map(([x, y]) => [x, y]),
    // ---- The tank and its two pipes.
    { x, r, low, high } = { x: u(l.tank.x), r: u(l.tank.radius), low: h(l.tank.low), high: h(l.tank.high) },
    inlet = h(l.under),
    stub = x + r + 0.25 - 0.05 / unit,
    dome = 0.45 * r,
    inner = r - 1.3 * thick,
    piped: Box = [x, inlet - wide, stub, inlet + wide],
    // (One that leaves at its side is the engine's own pipe.)
    feed = l.tank.flange && offLine(line(bent([[x, high - 0.05, 0, 0], [x, 0.5, 0, 0], [-2.1, 0.5, 0, 0]], 0.3))), // prettier-ignore
    tank = (px: number, py: number) => {
      const across = (px - x) / inner,
        end = Math.max(0, low + dome - py, py - high + dome) / (dome - 1.3 * thick);
      return Math.min(
        Math.max((sqrt(across * across + end * end) - 1) * inner, low - py, py - high),
        offBox(piped, px, py),
        feed ? feed(px, py) - wide : Infinity,
      );
    },
    // ---- The turbo: what is round its wheels' hubs.
    rooms = turboRooms(shape, l),
    /** That or what else is `near`, whichever is nearer. */
    turbine = (px: number, py: number, near: number) => {
      const [x, y] = [unit * px, unit * (py + rim)],
        [body, hub, box] = x > (l.hot + l.cold) / 2 ? [rooms.hot, l.hubs.hot, rooms.within.hot] : [rooms.cold, l.hubs.cold, rooms.within.cold]; // prettier-ignore
      // Most places are far from it and close to something else.
      return u(offBox(box, x, y)) > near
        ? near
        : Math.min(near, u(Math.max(Math.min(...body(x, y)), radiusAt(hub, x) - Math.abs(y - l.shaft))));
    },
    /** Behind it, each piece a little way into the next wider one, so that no wall is left between them. */
    laps = 0.05,
    rear = l.rear.map(({ from, to, r }): Box => {
      const lap = u(r) > 1.01 * e ? 0 : laps;
      return [u(from) - lap, shaft - u(r), u(to) + lap, shaft + u(r)];
    }),
    silencer = (px: number, py: number) => {
      let near = Infinity;
      for (const box of rear) {
        near = Math.min(near, offBox(box, px, py));
      }
      return near;
    },
    // Where each scroll goes behind the cut, or comes back.
    [small, large] = l.scrolls.cold,
    { narrow } = l,
    outflow = u(l.outflow),
    inflow = u(narrow[0]),
    tail = hot + 3,
    pipeEnd = inlet + 0.3,
    // ---- The blower: its casing round both rotors, and its two mouths.
    [bx, by__] = [u(l.blower[0]), h(l.blower[1])],
    [lobe, apart] = [u(l.lobe), u(l.apart)],
    room = lobe + 0.012 / unit,
    mouth: Point[] = [[0.49, 1], [0.66, 1.1], [0.8, 1.3], [0.801, 0]].map(([on, out]) => [bx + room + on!, out! * wide]), // prettier-ignore
    mouths: Box = [bx - lobe - 0.14, by__ - wide, bx + room + 0.5, by__ + wide],
    blower = (px: number, py: number) =>
      Math.min(
        Math.hypot(px - bx, Math.max(0, Math.abs(py - by__) - apart)) - room,
        offBox(mouths, px, py),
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
            [u(small[0] - small[2]), h(l.shaft + small[1]), u(small[0] + small[2]), h(l.shaft + small[1] + small[2])],
            [outflow - wide, h(l.shaft - large[1]) - 0.5 * wide, outflow + wide, h(l.shaft - large[1]) + 0.5 * wide],
            ...(l.rises
              ? ([
                  [inflow - 0.3 * e, shaft - around - 0.8 * e, inflow + 0.6 * e, shaft - around],
                  [inflow - u(narrow[2]), h(l.shaft + narrow[1] - 0.2 * narrow[2]), inflow + u(narrow[2]), h(l.shaft + narrow[1] + narrow[2])],
                ] as const)
              : ([
                  [inflow - 0.3 * e, shaft + around, inflow + 0.6 * e, shaft + around + 0.8 * e],
                  [inflow - u(narrow[2]), h(l.shaft - narrow[1] - narrow[2]), inflow + u(narrow[2]), h(l.shaft - narrow[1] + 0.2 * narrow[2])],
                ] as const)),
            [tail - 0.15, shaft - e, tail, shaft + e],
          ] as const)
        : [undefined, undefined, undefined, undefined, [exhaustEnd - 0.1, -1, exhaustEnd + 0.3, 0.6] as const]), // prettier-ignore
    ],
    right = (turbo ? tail : Math.max(bx + room + 0.8, exhaustEnd + 0.25)) + 0.03,
    left = x - r - 0.03,
    floor = low - 0.03,
    cell = unit > 1 ? 0.0128 : 0.01,
    nowhere: Box = [9, 9, -9, -9];
  return {
    grid: {
      // Whole tiles on every level.
      size: [right - left, l.gasHigh - floor].map((long) => 32 * Math.ceil(long / cell / 32)) as [
        number,
        number,
      ],
      low: [left, floor] as const,
      cell,
      dense: unit > 1 ? 1400 : 2100,
    },
    doors,
    walls: (px: number, py: number) => {
      const near = Math.min(engine(px, py), tank(px, py));
      return turbo ? turbine(px, py, Math.min(near, silencer(px, py))) : Math.min(near, blower(px, py));
    },
    /** `Boosted` of the shaders. */
    numbers: [
      ...doors.flatMap((box) => box ?? nowhere),
      ...(turbo ? [cold - 0.7 * c - 0.31, (cold + hot) / 2, h(l.shaft + small[1] + small[2]) + 0.02, hot] : [bx - lobe - 0.15, 9, by__ + apart + lobe + 0.03, 9]),
      x, r, high, low,
      shaft, c, 1.06 * d, inflow + e + 0.02,
      u(l.gate.hinge[0]), h(l.gate.hinge[1]), 0.65 * u(l.gate.flap), u(l.gate.flap),
      bx, by__, apart, lobe,
      l.cold, l.compressor, l.hot, l.driven,
      l.least.cold, l.least.hot, cold + 0.34 * c, l.shaft,
    ], // prettier-ignore
    lobe,
  };
}
/**
 * What the shaders have of what boosts an engine: which it is, and a uniform with its measures, so that the same shader
 * serves whatever the pipes and wheels measure.
 */
export const boostWords = ({
  boost,
}: EngineShape) => `const BOOST = ${['none', 'turbo', 'belt'].indexOf(boost)}u;
/** In head units of the head's frame, but for the wheels and the shaft. */
struct Boosted {
  /** Left, low, right and high of each door (gasDoors). */
  door: array<vec4f, 8>,
  /** Left and right, and above what presses the charge together, and right of where the turbine is. */
  aside: vec4f,
  /** The tank's middle, radius, top and bottom. */
  stored: vec4f,
  /** The shaft's height, how far the compressor's wheel and the turbine's shroud reach, and right of its scroll. */
  turns_at: vec4f,
  /** The wastegate's hinge, its hole's way from there, and the flap's length. */
  gate: vec4f,
  /** The blower's middle, its rotors' distance from it, and their radius. */
  rotors: vec4f,
  /** World dm: where the turbo's compressor and turbine are on the shaft and how far out each reaches. */
  wheels: vec4f,
  /** How low compressor and turbine reach. */
  least_at: vec2f,
  /** Where the compressor's wheel ends; the shaft's height in world dm. */
  wheel_to: f32, shaft: f32,
}`;
/** `Boosted` of this engine; of one without all that is asked of it lies beside the picture. */
export const boostNumbers = (shape: EngineShape) =>
  Float32Array.from(
    shape.boost === 'none' ? Array.from({ length: 60 }, (_, k) => (k >= 32 && k < 36 ? 9 : 0)) : boostGas(shape).numbers,
  ); // prettier-ignore

/** `Placed` of the groups that only a boosted engine has, in `petrolGroups`' order from `turbo` on. */
export function boostPlaces(shape: EngineShape, shown: PetrolShown['boost'], gap: number) {
  const l = boostLayout(shape, gap),
    angle = shown?.angle ?? 0,
    [c, s] = [cos(angle), sin(angle)],
    // With a pipe of its own the gas passes another valve, and this flap stays shut.
    open = shape.built.gatePipe ? 0 : 0.9 * (shown?.gate ?? 0),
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
    // The rotors turn against each other, a quarter apart; of a turbo the first is its lift-off valve's pin.
    ...(shown?.kind === 'turbo' ? [0, 1.5 * l.lets.up * l.lets.r * shown.lifts, 1, 0] : [x, y - l.apart, c, -s]),
    x, y + l.apart, -s, c,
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
 * A turbo's housing as the saw left it, inside `box`: cast round its `rooms`, `wall` thick and full where two of them are
 * close or in `web`. Its cut face lies between the rooms and that, and behind each room one sees as far back as it goes. Where
 * `begins` is above 0 is another piece.
 */
function layHousing(
  solids: Solids,
  rooms: (x: number, y: number, z?: number) => number[],
  [left, low, right, high]: Box,
  wall: number,
  lining: number,
  begins = (_x: number, _y: number) => -1,
  web: (x: number, y: number) => number = () => 1,
) {
  type Field = (x: number, y: number, z?: number) => number;
  const /** Neighbouring squares share their corners: each is asked once. */
    once = <T>(ask: (x: number, y: number) => T) => {
      const known = new Map<number, Map<number, T>>();
      return (x: number, y: number) => {
        const row = known.get(y) ?? new Map<number, T>(),
          one = row.get(x) ?? ask(x, y);
        known.set(y, row.set(x, one));
        return one;
      };
    },
    gas: Field = (x, y, z) => Math.min(...rooms(x, y, z)),
    edge = once(gas),
    skin = once((x, y) => Math.min(nearest(rooms(x, y), 0.7 * wall) - wall, web(x, y))),
    /** What of a face is in a field. */
    within = (face: readonly Point[], field: Field) =>
      face.flatMap((p, k): Point[] => {
        const q = face[(k + 1) % face.length]!,
          [a, b] = [field(...p), field(...q)],
          t = a / (a - b);
        return [...(a <= 0 ? [p] : []), ...(a * b < 0 ? [[p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])] as const] : [])]; // prettier-ignore
      }),
    wide = 0.5 * wall,
    tiny = 0.05 * wall,
    /** What the eye meets behind a place in a room, and which way that looks. */
    behind = once((x, y) => {
      let z = 0;
      for (let n = 0, off = edge(x, y); n < 200 && off < -0.02 * wall; off = gas(x, y, z), n++) {
        z += Math.min(off, -0.05 * wall);
      }
      const off = gas(x, y, z),
        look: Place = [off - gas(x + tiny, y, z), off - gas(x, y + tiny, z), off - gas(x, y, z + tiny)];
      return [[x, y, z] as Place, look] as const;
    });
  for (let y = low; y < high; y += wide) {
    for (let x = left; x < right; x += wide) {
      if (gas(x + wide / 2, y + wide / 2) < 3 * wall) {
        const square = within(oblong(x, Math.min(right, x + wide), y, Math.min(high, y + wide)), begins),
          open = within(square, edge).map((p) => behind(...p)),
          cast = within(within(square, (u, v) => -edge(u, v)), skin); // prettier-ignore
        if (open.length > 2) {
          solids.leaf(open.map(([at]) => at), open.map(([, look]) => look), lining, 0.5); // prettier-ignore
        }
        if (cast.length > 2) {
          solids.leaf(cast.map(([u, v]) => [u, v, 0]), cast.map(() => [0, 0, 1]), of.sawn, 0.5); // prettier-ignore
        }
      }
    }
  }
}

/** A scroll's outside behind the cut, round an axis along x at `y`, from its section above that to the one below; none of
 * it stands in the `rooms` of its housing. */
function layScroll(
  solids: Solids,
  y: number,
  [above, below]: ReturnType<typeof boostLayout>['scrolls']['hot'],
  wall: number,
  material: number,
  rooms: (x: number, y: number, z: number) => number[],
) {
  const steps = 48,
    place = (k: number, j: number) => {
      const [a, b] = [(PI * k) / steps, (2 * PI * j) / steps],
        [x, around, tube] = above!.map((v, n) => v + (k / steps) * (below![n]! - v)) as [number, number, number], // prettier-ignore
        r = around + (tube + wall) * cos(b);
      return {
        at: [x + (tube + wall) * sin(b), y + r * cos(a), -r * sin(a)] as Place,
        look: [sin(b), cos(b) * cos(a), -cos(b) * sin(a)] as Place,
      };
    };
  for (let k = 0; k < steps; k++) {
    for (let j = 0; j < steps; j++) {
      const corners = [place(k, j), place(k + 1, j), place(k + 1, j + 1), place(k, j + 1)];
      if (corners.some(({ at }) => Math.min(...rooms(...at)) < 0.5 * wall)) {
        continue;
      }
      solids.leaf(
        corners.map((c) => c.at),
        corners.map((c) => c.look),
        material,
        0.5,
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
  // (The Wankel's, model/wankel-parts.ts.)
  const four = shape.kind !== 'wankel';
  within({ group: by.head, scale: unit }, () => {
    if (!four) {
      return;
    }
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
    const { under, shaft, outflow, volute, blower, lobe, turns } = l,
      turbo = kind === 'turbo',
      /** Where it leaves the compressor or blower, and where its first leg goes down. */
      x = turbo ? outflow : blower[0] - lobe - 0.14 * unit,
      near = tank.x + tank.radius + 0.25 * unit,
      joint = shaft - volute - bore - 0.035 * unit,
      hose = turbo ? joint - 0.14 * unit : blower[1],
      /** From where the plain tube goes: down and on to the left in the cut, or from a stub straight back. */
      back: Way = turbo
        ? [[outflow, under + 0.3 * unit, 0, bore], [outflow, under, 0, bore], ...(turns === undefined ? [] : [[turns, under, 0, bore], [turns, under, l.behind, bore], [near, under, l.behind, bore]] as const), [near, under, 0, bore], [near - 0.05, under, 0, bore]]
        : [[x, blower[1], 0, bore], [x - 0.08 * unit, blower[1], 0, bore], [x - 0.08 * unit, blower[1], l.hidden, bore], [x - 0.08 * unit, under, l.hidden, bore], [near, under, l.hidden, bore], [near, under, 0, bore], [near - 0.05, under, 0, bore]]; // prettier-ignore
    open(turbo ? [[outflow, joint, 0, bore], [outflow, under + 0.3 * unit, 0, bore]] : [[blower[0] - lobe, blower[1], 0, bore], [x, blower[1], 0, bore]], bore, of.cast); // prettier-ignore
    pipe(places(bent(back, 0.24 * unit)), bore + thick, of.cast, 28);
    // Its hose, held by two clamps, and its flange.
    const along = turbo ? 'y' : 'x',
      [hx, hy] = turbo ? [x, hose] : [x, blower[1]];
    collar(hx, hy, along, bore + 0.5 * thick, 0.2 * unit, of.rubber, 1.4 * thick);
    for (const side of [-1, 1]) {
      collar(hx + (turbo ? 0 : side * 0.07 * unit), hy + (turbo ? side * 0.07 * unit : 0), along, bore + 1.4 * thick, 0.03 * unit, of.steel, 1.4 * thick); // prettier-ignore
    }
    if (turbo) {
      collar(x, joint - 0.025 * unit, 'y', bore + 0.5 * thick, 0.05 * unit, of.steel);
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
    // Out of it and to the throttle.
    const { flange, sides } = tank;
    if (flange) {
      open(bent([[tank.x, neckAt(tank.radius - thick), 0, bore], [tank.x, flange[1], 0, bore], [flange[0], flange[1], 0, bore]], 0.3 * unit), bore, of.cast); // prettier-ignore
      collar(tank.x, tank.high + 0.03 * unit, 'y', bore + thick, 0.06 * unit, of.steel);
      collar(flange[0] - 0.035 * unit, flange[1], 'x', bore + thick, 0.07 * unit, of.steel);
    } else {
      collar(tank.x + tank.radius + 0.03 * unit, sides[0]!, 'x', bore + thick, 0.06 * unit, of.steel);
    }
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
          ...dome(high - 0.45 * R, 1, R_).filter(([, rr]) => rr > bore || !tank.flange),
          ...(tank.flange ? [[neckAt(R_), bore] as const] : []),
        ],
        /** Of such a shell what lies between two heights. */
        part = (r: number, from: number, to: number): Point[] => [
          ...(from > low ? [[from, r] as const] : []),
          ...shell(r).filter(([a]) => a > from && a < to),
          ...(to < high ? [[to, r] as const] : []),
        ];
      const sides = tank.sides ?? [l.under];
      for (const [from, to, hole] of [-Infinity, ...sides].flatMap((y, k) => [
        // A pipe meets it on the right, where the turn begins; and the tank from there to the next.
        ...(k > 0 ? [[y - bore, y + bore, Math.asin(bore / R)] as const] : []),
        [y + bore, (sides[k] ?? Infinity) - bore, 0] as const,
      ])) {
        const inner = part(R - thick, from, to),
          around = { from: hole, to: PI, steps: 40 };
        turned([...inner, ...part(R - 1.3 * thick, from, to).toReversed()], of.inside, around);
        turned([...part(R, from, to), ...inner.toReversed()], of.steel, { ...around, ends: of.sawn_steel });
      }
      for (const a of [tank.strap ?? low + 0.9 * R, high - 0.9 * R]) {
        turned([[a - 0.05 * unit, R], [a + 0.05 * unit, R], [a + 0.05 * unit, R + thick], [a - 0.05 * unit, R + thick]], of.bed, { from: 0, to: PI, steps: 40, ends: of.sawn }); // prettier-ignore
      }
      for (const side of [-1, 1]) {
        pipe([[low + 0.2 * R, side * 0.7 * R, -0.3 * R], [l.floor, side * 0.9 * R, -0.3 * R]], 0.05 * unit, of.bed, 8); // prettier-ignore
      }
    });
  }

  function layTurbo() {
    const { hot, cold, shaft, compressor: c, driven: d, scrolls } = l,
      e = exhaust,
      { hinge, lever, flap } = l.gate,
      rooms = turboRooms(shape, l),
      { wall, bolted: to, rear } = l,
      /** The wastegate has a pipe of its own. */
      apart = shape.built.gatePipe,
      /** Up to where the cut shows its gas. */
      ends = hot + 3 * unit,
      sleeve = (x: number, long: number, inner: number, outer: number, material: number) =>
        within(
          { at: [x, shaft, 0] },
          () =>
          turned([[0, inner], [long, inner], [long, outer], [0, outer]], material, { from: PI, to: 2 * PI, steps: 40, ends: petrolSawn[material] ?? material }), // prettier-ignore
        ),
      axle = 0.18 * d;
    // ---- Turbine: cast iron, bolted to the header's flange. The gas goes in at the rim and leaves along the shaft to the
    // right; beside that the wastegate's hole leads from the scroll straight into the room behind the wheel.
    const [[fx, fy], [gx, gy]] = l.header as [Point, Point];
    layHousing(
      solids,
      rooms.hot,
      l.rises
        ? [gx - 1.3 * e, gy, to, shaft + l.ring.hot + 2.3 * e]
        : [gx - 1.3 * e, shaft - scrolls.hot[1][1] - e, to, gy + 1.3 * e],
      wall,
      of.inside,
      (x, y) => (gx - x) * (gx - fx) + (gy - y) * (gy - fy),
      // Round a large wheel a hole would be left between scroll, wastegate and shroud.
      (x, y) =>
        shape.built.wheels > 1
          ? offBox([l.entry[0], shaft + 0.95 * d, l.chamber[0], hinge[1] - 0.65 * flap], x, y)
          : 1,
    );
    layScroll(solids, shaft, scrolls.hot, wall, of.turbine, rooms.hot);
    if (!four) {
      collar(gx, gy - 0.035, 'y', e + 0.5 * thick, 0.07, of.steel);
    }
    collar(to + 0.03 * unit, shaft, 'x', e + 0.5 * thick, 0.06 * unit, of.steel);
    // The flap on its arm, hinged over its hole: it swings away to let gas past.
    within({ group: by.flap }, () => {
      const arm = 0.65 * flap;
      plate(oblong(-0.145 * flap, 0.02 * flap, -arm - 0.5 * flap, -arm + 0.5 * flap, 0.03 * flap), -0.4 * e, 0.004, of.sawn_steel); // prettier-ignore
      plate(oblong(0, 0.15 * flap, -arm, 0), -0.1 * e, 0.006, of.steel);
      plate(round(0, 0, 0.13 * e, 16), 0, 0.08 * unit, of.steel, { bevel: 0.005 });
      if (apart) {
        return;
      }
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
      can = cold + 0.69 * c;
    if (!apart) {
      within({ group: by.push }, () => pipe([[can, high, 0.09 * unit], [hinge[0], high, 0.09 * unit]], 0.025 * unit, of.bright, 8)); // prettier-ignore
      within(
        { at: [cold - 0.1 * c, high, 0.09 * unit] },
        () =>
      turned([[0, 0], [0, 0.75 * e], [0.04 * unit, 1.05 * e], [0.45 * c, 1.05 * e], [0.45 * c + 0.03 * unit, 1.2 * e], [0.45 * c + 0.06 * unit, 1.05 * e], [0.8 * c, 0.6 * e], [0.8 * c, 0]], of.cast, { steps: 32 }), // prettier-ignore
      );
      plate(band([[cold + 0.2 * c, shaft + scrolls.cold[0][1] + 0.45 * e], [cold + 0.2 * c, high - 0.6 * e]], 0.3 * e), 0.02 * unit, 0.045 * unit, of.steel); // prettier-ignore
    } else {
      layAside();
    }
    if (shape.built.liftOff !== 'none') {
      layLiftOff();
    }
    // ---- Centre housing, sawn: two floating bearings, each in a boss of its end wall, and round them one room from which
    // the oil falls into a wide drain. It comes from above, through a web across the room, to both.
    const a = cold + 0.45 * c,
      long = hot - 0.55 * d - a,
      inner = 1.7 * axle,
      boss = 0.42 * d,
      radius = 1.02 * d,
      rim = 0.13 * d,
      drain = 0.07 * unit,
      middle = a + long / 2,
      /** From an end to the drain: the housing's outside, and the outline of its room, so much wider. */
      near = long / 2 - drain,
      outside: Point[] = [[0, inner], [0, 1.15 * d], [0.1 * long, 1.15 * d], [0.14 * long, radius], [near, radius]], // prettier-ignore
      room = (by_: number): Point[] => {
        const [end, past, out] = [0.055 * long - by_, 0.35 * long - by_, radius - rim + by_];
        return [[past, inner], [past, boss - by_], [end, boss - by_], [end, out - 0.12 * d], [end + 0.12 * d, out], [near, out]]; // prettier-ignore
      },
      /** Cast metal round a room, and the room's dark lining, this far round the shaft. */
      cast = (outer: readonly Point[], room_: (by_: number) => Point[], from: number, to: number, ends: number = of.sawn) => { // prettier-ignore
        const lined = room_(0.03 * d),
          how = { from, to, steps: 32, ends };
        turned([...outer, ...lined.toReversed()], of.cast, how);
        turned([...lined, ...room_(0).toReversed()], of.inside, how);
      },
      /** What is between both halves, over the drain. */
      strip = (out: number): Point[] => [[near, out], [long - near, out]]; // prettier-ignore
    within({ at: [a, shaft, 0] }, () => {
      cast(outside, room, PI, 2 * PI);
      cast(strip(radius), (by_) => strip(radius - rim + by_), 1.5 * PI, 2 * PI);
      cast(strip(radius), (by_) => strip(radius - rim + by_), PI + Math.asin(drain / radius), 1.5 * PI, of.inside); // prettier-ignore
    });
    within({ at: [a + long, shaft, 0], x: [-1, 0, 0] }, () => cast(outside, room, 0, PI));
    for (const x of [a + 0.08 * long, a + 0.66 * long]) {
      sleeve(x, 0.26 * long, 1.05 * axle, inner, of.brass);
    }
    // The oil's ways are drawn on the cut: from the top down the web to the middle of each bearing.
    const top = radius - 1.3 * rim,
      slope = (top - inner) / (0.29 * long),
      way = (line: readonly Point[]) => plate(band(line, 0.08 * d), 0.001, 0.002, of.inside, { back: false }),
      web = (low: number, off: number): Point[] => {
        const x = 0.29 * long - (low - inner - off) / slope;
        return [[middle - x, shaft + low], [middle, shaft + top + off], [middle + x, shaft + low]]; // prettier-ignore
      };
    plate([...web(boss, 0.13 * d), ...web(boss, -0.13 * d).toReversed()], -0.3 * d, 0, of.cast);
    way(web(inner, 0));
    way([[middle, shaft + top], [middle, shaft + radius]]); // prettier-ignore
    const [comes, goes] = l.oil(middle, shaft + 1.5 * d, shaft - 2 * d),
      neck = shaft - 1.5 * d;
    pipe(places(bent([[middle, shaft + radius, -0.05, 0], ...comes], 0.1 * unit)), 0.028 * unit, of.copper, 24); // prettier-ignore
    open([[middle, shaft - radius + rim, 0, drain], [middle, neck, 0, drain]], drain, of.cast); // prettier-ignore
    pipe(places(bent([[middle, neck, 0, 0], ...goes], 0.1 * unit)), drain + thick, of.rubber, 24); // prettier-ignore
    // ---- Compressor: cast aluminium, air in along the shaft from the left, out at the rim into its scroll.
    layHousing(
      solids,
      rooms.cold,
      [
        // (Just inside the mouth, where the gas's own room ends.)
        cold - 0.7 * c - 0.295 * unit,
        shaft - l.volute - bore - 0.035 * unit,
        cold + 0.5 * c + wall,
        shaft + 2 * l.volute,
      ],
      wall,
      of.inside,
    );
    layScroll(solids, shaft, scrolls.cold, wall, of.cast, rooms.cold);
    // ---- What goes out: a pipe sawn open through the silencer, as far as the cut shows its gas, and then whole.
    const around_ = { from: PI, to: 2 * PI, steps: 40 } as const,
      [first, last] = [rear[0]!, rear.at(-1)!],
      shell = Math.max(...rear.map(({ r, wool }) => wool ?? r)),
      /** Of a piece that the cut's end divides: its sawn part, and the rest. */
      parts = (from: number, end: number) => [
        ...(from < ends ? [{ from, end: Math.min(end, ends), open: true }] : []),
        ...(end > ends ? [{ from: Math.max(from, ends), end, open: false }] : []),
      ],
      /** A ring of it, from `inner` to `outer` out. */
      tube = (from: number, end: number, inner: number, outer: number, material: number) => {
        for (const part of parts(from, end)) {
          within({ at: [part.from, shaft, 0] }, () => {
            const long = part.end - part.from;
            turned([[0, inner], [0, outer], [long, outer], [long, inner]], material, { ...(part.open ? around_ : { steps: 40 }), ends: petrolSawn[material] ?? material }); // prettier-ignore
          });
        }
      };
    open([[to, shaft, 0, e], [first.from, shaft, 0, e]], e, of.hot); // prettier-ignore
    for (const { from, to: end, r, wool } of rear) {
      if (wool) {
        // A pipe full of holes: rings with gaps between them, and the wool behind.
        const apart = 0.11 * unit,
          count = Math.round((end - from) / apart);
        for (let k = 0; k < count; k++) {
          tube(from + k * apart, from + (k + 0.62) * apart, r, r + 0.5 * thick, of.hot);
        }
        tube(from, end, r + 0.5 * thick, wool, of.wool);
      } else if (r < 0.99 * shell || shell < 1.01 * e) {
        tube(from, end, r, r + thick, of.hot);
        if (from > first.from) {
          // Rooms end at walls, and this pipe leads through both.
          tube(from, from + thick, r + thick, shell, of.steel);
          tube(end - thick, end, r + thick, shell, of.steel);
        }
      }
    }
    if (shell > 1.01 * e) {
      tube(first.from - thick, last.to + thick, shell, shell + thick, of.steel);
      tube(first.from - thick, first.from, e + thick, shell, of.steel);
      tube(last.to, last.to + thick, e, shell, of.steel);
    }
    // Behind the silencer the pipe goes on whole, up the wall.
    pipe([[last.to, shaft, 0], [last.to + 0.7 * unit, shaft, -0.1], [last.to + 1.1 * unit, shaft + 0.15, -0.5], [l.leaves[0], shaft + 0.7, l.leaves[2]], l.leaves], e + thick, of.hot, 20); // prettier-ignore
    layWheels(axle);
  }

  /** A short piece of pipe that is open at its end, from `at` on that way. */
  function layEnd(at: Place, along: Place, r: number, long: number, wide: number, material: number) {
    const [ax, ay] = along,
      // Any way across it.
      flat = Math.hypot(ax, ay) > 0.5 ? Math.hypot(ax, ay) : 0,
      across: Place = flat ? [-ay / flat, ax / flat, 0] : [0, 1, 0],
      wall = 0.16 * r;
    within({ at, x: along, y: across }, () => {
      turned([[0, r + wall], [0.6 * long, r + wall], [long, wide * r + wall], [long, wide * r]], material, { steps: 28 }); // prettier-ignore
      turned(
        [
          [long, wide * r],
          [0.6 * long, r],
          [0.1 * long, r],
          [0.1 * long, 0],
        ],
        of.inside,
        { steps: 28 },
      );
    });
  }

  /** The lift-off valve: a round housing on the charge's pipe with a diaphragm's cover, from which a hose leads to the
   * pipe behind the throttle; its pin comes out as it opens. Its outlet is open, or a pipe leads back to the compressor's mouth. */
  function layLiftOff() {
    const { at, up, r } = l.lets,
      [x, y, z] = at,
      { shaft, compressor: c } = l,
      on = (along: number) => y + up * along * r,
      upright = { at, x: [0, up, 0], y: [1, 0, 0] } as const;
    within(upright, () => {
      turned([[-0.6 * r, 0], [-0.6 * r, 1.25 * r], [1.1 * r, 1.25 * r], [1.1 * r, 2.1 * r], [1.5 * r, 2.1 * r], [1.5 * r, 1.9 * r], [4 * r, 1.9 * r], [4 * r, 0]], of.cast, { steps: 32 }); // prettier-ignore
      turned([[4 * r, 0], [4 * r, 2.3 * r], [4.5 * r, 2.3 * r], [4.6 * r, 2 * r], [5.3 * r, 1.5 * r], [5.4 * r, 0]], of.steel, { steps: 32 }); // prettier-ignore
    });
    within({ group: by.lobe }, () => {
      within(upright, () => turned([[4.6 * r, 0], [4.6 * r, 0.3 * r], [5.75 * r, 0.3 * r], [5.8 * r, 0]], of.brass, { steps: 14 })); // prettier-ignore
    });
    const [hx, hy] = l.valve.hose[0]!,
      side = hx === x ? -1 : 1;
    pipe(places(bent([[x + side * 1.2 * r, on(4.9), z, 0], [x + side * 3.4 * r, on(4.9), z, 0], [side < 0 ? x - 3.4 * r : hx, hy, z, 0], [hx, hy, 0, 0]].filter((_, k) => k < 3 || z < 0) as unknown as Way, 2 * r)), 0.5 * r, of.rubber, 14); // prettier-ignore
    if (shape.built.liftOff === 'air') {
      layEnd([x, on(2.7), z], [up * -0.64, 0, 0.77], r, 3.6 * r, 1.5, of.bright);
      return;
    }
    // Behind engine or tank to the mouth, and in at its back.
    const mouth = l.mouths.turbo,
      deep = z || -0.8;
    pipe(places(bent([...(z ? [[x, on(2.7), z, 0]] : [[x, on(2.7), 0, 0], [x, on(2.7), deep, 0]]), [mouth, on(2.7), deep, 0], [mouth, shaft, deep, 0], [mouth, shaft, -1.15 * c, 0]] as unknown as Way, 3 * r)), 1.15 * r, of.cast, 20); // prettier-ignore
  }

  /** A wastegate beside the turbine, on its scroll behind the cut, and its pipe to the air, as long as it is. */
  function layAside() {
    const { shaft, entry, narrow } = l,
      { r, long } = l.aside,
      [from, out, tube] = entry.map((v, k) => (v + narrow[k]!) / 2) as [number, number, number],
      back = -(out + tube),
      z = back - 2.4 * r;
    within({ at: [from, shaft, back + 0.4 * tube], x: [0, 0, -1], y: [0, 1, 0] }, () => {
      const stub = 0.4 * tube;
      turned([[0, 0], [0, 1.3 * r], [stub + 0.9 * r, 1.3 * r], [stub + 0.9 * r, 1.8 * r], [stub + 3.9 * r, 1.8 * r], [stub + 3.9 * r, 2.5 * r], [stub + 4.5 * r, 2.5 * r], [stub + 5.6 * r, 1.7 * r], [stub + 5.6 * r, 0]], of.turbine, { steps: 32 }); // prettier-ignore
    });
    // Up over the turbine; the Wankel's then to the left over the tank, the others' to the right over the silencer.
    const way = l.rises ? -1 : 1,
      high = (l.rises ? 0.9 : 1.15) * unit,
      left = long - high,
      [dx, dy] = [0.97 * way, 0.24],
      begins: Spot = [from, shaft, z, 0],
      bend: Spot = [from, shaft + high, z, 0],
      mouth = 2.5 * r,
      end: Spot = [from + dx * (left - mouth), shaft + high + dy * (left - mouth), z, 0];
    pipe(places(bent([begins, bend, end], 0.3 * unit)), 1.16 * r, of.hot, 20);
    layEnd([end[0], end[1], z], [dx, dy, 0], r, mouth, 1.12, of.hot);
  }

  /** Shaft and both wheels, which turn, and what the eye makes of blades that pass too fast. */
  function layWheels(axle: number) {
    const { hot, cold, shaft, compressor: c, driven: d, hubs } = l;
    within({ group: by.turbo }, () => {
      turned([[cold - 0.7 * c, 0], [cold - 0.7 * c, 0.7 * axle], [cold - 0.55 * c, axle], [hot + 0.55 * d, axle], [hot + 0.55 * d, 0]], of.steel, { steps: 20 }); // prettier-ignore
      // Hubs: each swells toward its wheel's back. A nut holds the compressor's.
      turned([[hubs.cold[0]![0], 0], ...hubs.cold, [hubs.cold.at(-1)![0], 0]], of.bright, { steps: 32 }); // prettier-ignore
      turned([[hubs.hot[0]![0], 0], ...hubs.hot, [hubs.hot.at(-1)![0], 0]], of.hot, { steps: 32 }); // prettier-ignore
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
    bell(l.mouths.belt, y, 1, bore);
    for (const group of [by.lobe, by.other]) {
      within({ group }, () => {
        plate(rotor(lobe), -deep + 0.02, -0.004, of.bright, { bevel: 0.008, holes: [round(0, 0, 0.14 * lobe, 16)], back: false }); // prettier-ignore
        plate(round(0, 0, 0.14 * lobe, 16), -deep, 0.05 * unit, of.steel, { bevel: 0.006 });
      });
    }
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
