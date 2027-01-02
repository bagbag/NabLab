/**
 * Gas in a pipe whose width changes along its way: mass, momentum and energy in slices (Euler's equations in one
 * dimension), with the walls' friction and heat. Fluxes after Harten, Lax and van Leer, second order in space and time
 * (MUSCL-Hancock with van Leer's slopes). SI units; speeds and flows count from the first slice to the last.
 */
import { nozzle } from './engine-gas';

const { PI, abs, max, min, sqrt } = Math;

export type GasPipeShape = Readonly<{
  /** m of a slice, and m² of each. */
  slice: number;
  areas: readonly number[];
  /** J/(kg K) and the ratio of the specific heats, alike in the whole pipe. */
  gas: number;
  gamma: number;
  /** The still air that an open end meets, Pa and K; it also fills the pipe at the start. Read anew at each step. */
  outside: Readonly<{ pressure: number; heat: number }>;
  /** K of its walls; without, they are as warm as that air. */
  walls?: number;
  /** 1/s by which packing in a slice holds the gas back. */
  packing?: readonly number[];
  /** 1/s by which walls and packing brake sound in a slice beside that. */
  damps?: readonly number[];
}>;
/** Gas on one side of an opening: Pa, K, J/(kg K), ratio of the specific heats, m/s towards the opening; `area` m² of the
 * pipe that ends there, none for a room so large that no speed or wave comes back from it. */
export type GasSide = Readonly<{
  pressure: number;
  heat: number;
  gas: number;
  gamma: number;
  speed?: number;
  area?: number;
}>;
/** What crosses a pipe's end: kg/s along the pipe; K and the marked share of what comes in; none where it opens into still air. */
export type GasEnd = Readonly<{ flow: number; heat: number; share: number }> | undefined;

/** The most rounds of `gasThrough`'s search, far beyond what it takes. */
const rounds = 100;

/** Darcy's friction factor of a drawn pipe with some bends (set). */
const rubs = 0.03;
/** Only what swings faster than this, 1/s, is braked by `damps`: what streams on steadily has `rubs`. */
const calms = 2 * PI * 300;

/** A side as the wave of a flow meets it: kg/m³ and m/s of sound there, Pa while nothing flows, and how many Pa less
 * for each kg/s that leaves. */
export function gasWave(side: GasSide) {
  const density = side.pressure / (side.gas * side.heat),
    sound = sqrt(side.gamma * side.gas * side.heat);
  return {
    density,
    still: side.pressure + (side.area ? density * sound * (side.speed ?? 0) : 0),
    each: side.area ? sound / side.area : 0,
    gamma: side.gamma,
    area: side.area,
  };
}

/**
 * kg/s from `one` to `other` through an opening of so many m²: an ideal nozzle between the pressures that stand there while
 * just that much flows. What flows sends a wave into each pipe, which changes its pressure; so both are found together.
 */
export function gasThrough(area: number, one: GasSide, other: GasSide): number {
  if (area <= 0) {
    return 0;
  }
  const sides = [gasWave(one), gasWave(other)];
  const back = sides[0]!.still < sides[1]!.still,
    [from, to] = back ? [sides[1]!, sides[0]!] : [sides[0]!, sides[1]!],
    gives = (flow: number) => {
      const speed = from.area ? flow / from.density / from.area : 0,
        high = max(1e3, from.still - from.each * flow) + 0.5 * from.density * speed * speed,
        low = max(1e3, to.still + to.each * flow);
      return high > low ? area * nozzle((from.density * high) / from.still, high, low, from.gamma) : 0;
    };
  const open = gives(0);
  if (open <= 0) {
    return 0;
  }
  // A difference within the pressures' rounding drives nothing: the search would only chase that noise.
  if (from.still - to.still <= 1e-11 * from.still) {
    return 0;
  }
  // No more flows than what makes the two pressures meet: their waves take the difference up, less what the giver's
  // dynamic pressure adds again.
  const push = from.still - to.still,
    waves = from.each + to.each,
    adds = from.area ? 0.5 / (from.density * from.area * from.area) : 0,
    under = waves * waves - 4 * adds * push,
    meets = waves > 0 && under >= 0 ? (2 * push) / (waves + sqrt(under)) : Infinity;
  let low = 0,
    offLow = open,
    high = min(open, meets),
    offHigh = gives(high) - high,
    flow = high;
  // It flows the less the more flows already: one answer between nothing and that bound. The round limit is only a
  // guard: a search that stopped at it returned too much flow at small differences, and fed a swing that never died.
  for (let k = 0; k < rounds && offHigh < 0 && high - low > 1e-4 * high; k++) {
    flow = (low * offHigh - high * offLow) / (offHigh - offLow);
    const off = gives(flow) - flow;
    if (abs(off) < 1e-4 * flow) {
      break;
    }
    if (off > 0) {
      low = flow;
      offLow = off;
      offHigh *= 0.5;
    } else {
      high = flow;
      offHigh = off;
      offLow *= 0.5;
    }
  }
  return back ? -flow : flow;
}

export type GasPipe = ReturnType<typeof createGasPipe>;
export function createGasPipe({ slice, areas, gas, gamma, outside, walls, packing, damps }: GasPipeShape) {
  const count = areas.length,
    last = count - 1,
    faces = Float64Array.from({ length: count + 1 }, (_, i) =>
      min(areas[max(0, i - 1)]!, areas[min(last, i)]!),
    ),
    wide = areas.map((area) => sqrt((4 * area) / PI)),
    /** Where slopes may be taken: between slices of one width. */
    even = areas.map((area, i) => i > 0 && i < last && areas[i - 1] === area && areas[i + 1] === area),
    density = new Float64Array(count),
    momentum = new Float64Array(count),
    energy = new Float64Array(count),
    /** Of the mass, how much is marked: burnt gas, say. */
    share = new Float64Array(count),
    speeds = new Float64Array(count),
    /** The speeds without what swings fast. */
    calm = new Float64Array(count),
    pressures = new Float64Array(count),
    /** Density, speed and pressure at each slice's two faces, half a step on. */
    near = new Float64Array(3 * count),
    far = new Float64Array(3 * count),
    flux = new Float64Array(3 * (count + 1)),
    marked = new Float64Array(count + 1),
    slope = (of: Float64Array, i: number) => {
      const a = of[i]! - of[i - 1]!,
        b = of[i + 1]! - of[i]!;
      return a * b > 0 ? (2 * a * b) / (a + b) : 0;
    },
    /** `density`, `momentum`, `energy` and `share`, one after the other. */
    parts = [density, momentum, energy, share];
  /** All of it still, at such a pressure and heat. */
  function fill(still: number, warm: number, part = 0) {
    density.fill(still / gas / warm);
    momentum.fill(0);
    energy.fill(still / (gamma - 1));
    share.fill(part);
  }
  fill(outside.pressure, outside.heat);

  function read() {
    for (let i = 0; i < count; i++) {
      speeds[i] = momentum[i]! / density[i]!;
      pressures[i] = (gamma - 1) * (energy[i]! - 0.5 * momentum[i]! * speeds[i]!);
    }
  }
  /** Between slice i - 1 and i. */
  function cross(i: number) {
    const a = 3 * (i - 1),
      b = 3 * i,
      r = far[a]!,
      u = far[a + 1]!,
      p = far[a + 2]!,
      s = near[b]!,
      v = near[b + 1]!,
      q = near[b + 2]!,
      left = sqrt((gamma * p) / r),
      right = sqrt((gamma * q) / s),
      slow = min(u - left, v - right, 0),
      fast = max(u + left, v + right, 0),
      k = 1 / (fast - slow),
      one = p / (gamma - 1) + 0.5 * r * u * u,
      other = q / (gamma - 1) + 0.5 * s * v * v;
    flux[b] = k * (fast * r * u - slow * s * v + fast * slow * (s - r));
    flux[b + 1] = k * (fast * (r * u * u + p) - slow * (s * v * v + q) + fast * slow * (s * v - r * u));
    flux[b + 2] = k * (fast * u * (one + p) - slow * v * (other + q) + fast * slow * (other - one));
  }
  /** At an end; `side` is -1 at the first slice and 1 at the last. */
  function ends(i: number, side: -1 | 1, end: GasEnd) {
    const { pressure, heat } = outside,
      at = side < 0 ? 0 : 3 * count,
      r = density[i]!,
      p = pressures[i]!,
      u = speeds[i]!,
      sound = sqrt((gamma * p) / r);
    if (end) {
      // The pressure there is what the wave that answers this flow leaves.
      const each = end.flow / areas[i]!,
        inward = end.flow * side < 0,
        wall = max(0.05 * p, p + side * sound * (r * u - each)),
        warm = inward ? end.heat : p / r / gas,
        speed = (each * gas * warm) / wall;
      flux[at] = each;
      flux[at + 1] = wall + each * speed;
      flux[at + 2] = each * (((gamma * gas) / (gamma - 1)) * warm + 0.5 * speed * speed);
      marked[side < 0 ? 0 : count] = each * (inward ? end.share : share[i]!);
      return;
    }
    // Open: the air's pressure stands in its mouth, less what drawing it in from rest takes.
    let out = side * u + (p - pressure) / (r * sound),
      mouth = pressure,
      thick = r * (pressure / p) ** (1 / gamma);
    if (out < 0) {
      thick = pressure / gas / heat;
      out = max(-0.9 * sqrt(gamma * gas * heat), (out * r * sound) / (0.5 * r * sound + 0.5 * thick * sqrt(gamma * gas * heat))); // prettier-ignore
      mouth = pressure - 0.5 * thick * out * out;
    }
    const each = side * thick * out;
    flux[at] = each;
    flux[at + 1] = each * side * out + mouth;
    flux[at + 2] = side * out * ((gamma / (gamma - 1)) * mouth + 0.5 * thick * out * out);
    marked[side < 0 ? 0 : count] = out < 0 ? 0 : each * share[i]!;
  }

  return {
    count,
    density,
    momentum,
    share,
    areas,
    fill,
    /** Seconds that a step may last at most. */
    longest() {
      read();
      let fastest = 0;
      for (let i = 0; i < count; i++) {
        fastest = max(fastest, abs(speeds[i]!) + sqrt((gamma * pressures[i]!) / density[i]!));
      }
      return (0.7 * slice) / fastest;
    },
    /** The gas at an end, for `gasThrough`. */
    side(end: -1 | 1): GasSide & { share: number } {
      const i = end < 0 ? 0 : last,
        u = momentum[i]! / density[i]!,
        p = (gamma - 1) * (energy[i]! - 0.5 * momentum[i]! * u);
      return { pressure: p, heat: p / density[i]! / gas, gas, gamma, speed: end * u, area: areas[i]!, share: share[i]! }; // prettier-ignore
    },
    /** kg/s through slice `i`, and K of its gas. */
    at(i: number) {
      const u = momentum[i]! / density[i]!;
      return {
        flow: momentum[i]! * areas[i]!,
        heat: ((gamma - 1) * (energy[i]! / density[i]! - 0.5 * u * u)) / gas,
      };
    },
    /** kg/s that crossed each end in the last step, along the pipe, and W of enthalpy with it at the last. */
    flows: { first: 0, last: 0, power: 0 },
    step(seconds: number, first: GasEnd, end: GasEnd) {
      read();
      const half = (0.5 * seconds) / slice;
      for (let i = 0; i < count; i++) {
        const r = density[i]!,
          u = speeds[i]!,
          p = pressures[i]!,
          flat = !even[i],
          dr = flat ? 0 : slope(density, i),
          du = flat ? 0 : slope(speeds, i),
          dp = flat ? 0 : slope(pressures, i),
          ar = r - half * (u * dr + r * du),
          au = u - half * (u * du + dp / r),
          ap = p - half * (u * dp + gamma * p * du);
        near[3 * i] = ar - 0.5 * dr;
        near[3 * i + 1] = au - 0.5 * du;
        near[3 * i + 2] = ap - 0.5 * dp;
        far[3 * i] = ar + 0.5 * dr;
        far[3 * i + 1] = au + 0.5 * du;
        far[3 * i + 2] = ap + 0.5 * dp;
      }
      for (let i = 1; i < count; i++) {
        cross(i);
        marked[i] = flux[3 * i]! * share[flux[3 * i]! > 0 ? i - 1 : i]!;
      }
      ends(0, -1, first);
      ends(last, 1, end);
      this.flows.first = flux[0]! * faces[0]!;
      this.flows.last = flux[3 * count]! * faces[count]!;
      this.flows.power = flux[3 * count + 2]! * faces[count]!;
      for (let i = 0; i < count; i++) {
        const k = seconds / slice / areas[i]!,
          a = 3 * i,
          b = a + 3,
          one = faces[i]!,
          other = faces[i + 1]!,
          was = density[i]! * share[i]!,
          brakes = (0.5 * rubs * abs(speeds[i]!)) / wide[i]!,
          warm = pressures[i]! / density[i]! / gas,
          swings = speeds[i]! - calm[i]!;
        calm[i]! += min(1, seconds * calms) * swings;
        density[i]! -= k * (flux[b]! * other - flux[a]! * one);
        momentum[i] = (momentum[i]! - seconds * (damps?.[i] ?? 0) * density[i]! * swings - k * (flux[b + 1]! * other - flux[a + 1]! * one - pressures[i]! * (other - one))) / (1 + seconds * (brakes + (packing?.[i] ?? 0))); // prettier-ignore
        // Reynolds: what the wall takes of the momentum it takes of the heat, too.
        energy[i]! -=
          k * (flux[b + 2]! * other - flux[a + 2]! * one) +
          (seconds * brakes * density[i]! * gamma * gas * (warm - (walls ?? outside.heat))) / (gamma - 1);
        share[i] = (was - k * (marked[i + 1]! * other - marked[i]! * one)) / density[i]!;
      }
    },
    /** So many J more, spread evenly over the first `long` m. */
    heats(joules: number, long: number) {
      const until = min(count, max(1, Math.round(long / slice)));
      let room = 0;
      for (let i = 0; i < until; i++) {
        room += areas[i]! * slice;
      }
      for (let i = 0; i < until; i++) {
        energy[i]! += joules / room;
      }
    },
    /** kg of gas in it. */
    holds: () => density.reduce((sum, one, i) => sum + one * areas[i]! * slice, 0),
    /** What such a pipe held, slice by slice; where that was shorter, on with its last. */
    take(old: { parts: readonly Float64Array[]; count: number }) {
      parts.forEach((part, k) => {
        for (let i = 0; i < count; i++) {
          part[i] = old.parts[k]![min(i, old.count - 1)]!;
        }
      });
    },
    parts,
    /** All its state in one row of numbers, and from there. */
    save: () => parts.flatMap((part) => [...part]),
    load: (saved: readonly number[]) => parts.forEach((part, k) => part.set(saved.slice(k * count, (k + 1) * count))), // prettier-ignore
  };
}
