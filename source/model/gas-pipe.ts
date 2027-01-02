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
  /** 1/s by which the walls brake sound in a slice beside that. */
  damps?: readonly number[];
  /** Of a slice with a room round it, full of wool behind holes: its m³, the way into it, in m for each m² of it, Pa s/m²
   * by which a metre of the wool holds a flow back, and J/(m³ K) that its fibres hold: they are as warm as the gas there. */
  sides?: readonly (Readonly<{ room: number; way: number; drag: number; fibres: number }> | undefined)[];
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
  const first = gasWave(one),
    second = gasWave(other),
    back = first.still < second.still,
    from = back ? second : first,
    to = back ? first : second,
    /** kg/m³ for each Pa of the giver, and Pa of dynamic pressure for each (kg/s)² out of it. */
    thin = from.density / from.still,
    adds = from.area ? 0.5 / (from.density * from.area * from.area) : 0,
    gives = (flow: number) => {
      const high = max(1e3, from.still - from.each * flow) + adds * flow * flow,
        low = max(1e3, to.still + to.each * flow);
      return high > low ? area * nozzle(thin * high, high, low, from.gamma) : 0;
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
export function createGasPipe({ slice, areas, gas, gamma, outside, walls, damps, sides }: GasPipeShape) {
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
    /** Through each face, for each m² of it: mass, momentum and energy. */
    flux = new Float64Array(3 * (count + 1)),
    /** N at each face, on the slice before it and on the one after: they differ by what a step in the width holds. */
    pushes = new Float64Array(2 * (count + 1)),
    marked = new Float64Array(count + 1),
    /** What the walls brake in each slice, by the speed, and `damps`. */
    brakes = wide.map((across) => (0.5 * rubs) / across),
    calmed = Float64Array.from({ length: count }, (_, i) => damps?.[i] ?? 0),
    /** J/m³ for each Pa. */
    warms = 1 / (gamma - 1),
    /** The slices with a room beside them, and in those: density, J/m³ with the fibres' and the marked share; m³/s into each, and m/s on
     * to the next. */
    beside = areas.flatMap((area, i) => (sides?.[i] ? [{ i, own: area * slice, ...sides[i]! }] : [])),
    /** Those of them with the next one in the next slice. */
    joined = beside.flatMap(({ i }, k) => (beside[k + 1]?.i === i + 1 ? [k] : [])),
    aside = [0, 1, 2, 3, 4].map(() => new Float64Array(beside.length)),
    /** `density`, `momentum`, `energy` and `share`, one after the other, and what is in the rooms beside. */
    parts = [density, momentum, energy, share, ...aside];
  /** Whether `speeds`, `pressures` and the fastest wave, m/s, are those of the gas as it is now: all that changes it
   * says so. */
  let known = false,
    fastest = 0;
  /** Still gas in a room beside, of the walls' heat. */
  function stands(k: number, still: number, part: number) {
    const warm = walls ?? outside.heat;
    aside[0]![k] = still / gas / warm;
    aside[1]![k] = still / (gamma - 1) + beside[k]!.fibres * warm;
    aside[2]![k] = part;
    aside[3]![k] = aside[4]![k] = 0;
  }
  /** K in a room beside. */
  const warmth = (k: number) => aside[1]![k]! / ((aside[0]![k]! * gas) / (gamma - 1) + beside[k]!.fibres);
  /** All of it still, at such a pressure and heat. */
  function fill(still: number, warm: number, part = 0) {
    known = false;
    density.fill(still / gas / warm);
    momentum.fill(0);
    energy.fill(still / (gamma - 1));
    share.fill(part);
    beside.forEach((_, k) => stands(k, still, part));
  }
  fill(outside.pressure, outside.heat);

  const held = (of: Float64Array, which: 0 | 1) =>
    of.reduce((sum, one, i) => sum + one * areas[i]! * slice, 0) +
    beside.reduce((sum, { room }, k) => sum + aside[which]![k]! * room, 0);
  function read() {
    if (known) {
      return;
    }
    known = true;
    fastest = 0;
    for (let i = 0; i < count; i++) {
      const r = density[i]!,
        u = momentum[i]! / r,
        p = (gamma - 1) * (energy[i]! - 0.5 * momentum[i]! * u),
        goes = (u < 0 ? -u : u) + sqrt((gamma * p) / r);
      speeds[i] = u;
      pressures[i] = p;
      fastest = goes > fastest ? goes : fastest;
    }
  }
  /** Between slice i - 1 and i. */
  function cross(i: number) {
    const b = 3 * i,
      a = b - 3,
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
      both = fast * slow,
      m = r * u,
      n = s * v,
      one = p * warms + 0.5 * m * u,
      other = q * warms + 0.5 * n * v;
    flux[b] = k * (fast * m - slow * n + both * (s - r));
    flux[b + 1] = k * (fast * (m * u + p) - slow * (n * v + q) + both * (n - m));
    flux[b + 2] = k * (fast * u * (one + p) - slow * v * (other + q) + both * (other - one));
  }
  /**
   * Where the width jumps between slice i - 1 and i. Each side answers with its own wave, mass and energy go on whole, and
   * between the two sides stands what the flow there costs or gives back: into the wider pipe the momentum of its jet
   * (Borda and Carnot), into the narrower one what its speed takes and half of that again, by the widths, at the sharp
   * edge (Weisbach). (One pressure of the faces' mean on both made every step hold back a slow flow by more than half of
   * density times sound times speed.)
   */
  function jump(i: number) {
    const a = 3 * (i - 1),
      b = 3 * i,
      r = far[a]!,
      u = far[a + 1]!,
      p = far[a + 2]!,
      s = near[b]!,
      v = near[b + 1]!,
      q = near[b + 2]!,
      [wide, next] = [areas[i - 1]!, areas[i]!],
      left = sqrt((gamma * p) / r),
      right = sqrt((gamma * q) / s),
      drives = p + r * left * u - q + s * right * v,
      waves = left / wide + right / next,
      onward = drives > 0,
      widens = onward === next > wide,
      small = min(wide, next),
      part = small / max(wide, next),
      giver = onward ? r : s,
      costs = (widens ? -part * (1 - part) : 0.5 * (1 - part * part + 0.5 * (1 - part))) / (giver * small * small), // prettier-ignore
      // No faster than sound through the narrow side.
      most = giver * (onward ? left : right) * small,
      size = min(most, (2 * abs(drives)) / (waves + sqrt(max(0, waves * waves + 4 * costs * abs(drives))))),
      flow = onward ? size : -size,
      before = max(0.05 * p, p + left * (r * u - flow / wide)),
      after = max(0.05 * q, q - right * (s * v - flow / next)),
      thick = r + (before - p) / left / left,
      thin = s + (after - q) / right / right,
      speed = flow / thick / wide,
      goes = flow / thin / next;
    flux[b] = flow / small;
    flux[b + 2] = flux[b]! * (onward ? ((gamma / (gamma - 1)) * before) / thick + 0.5 * speed * speed : ((gamma / (gamma - 1)) * after) / thin + 0.5 * goes * goes); // prettier-ignore
    pushes[2 * i] = before * wide + flow * speed;
    pushes[2 * i + 1] = after * next + flow * goes;
  }
  /** m³ of the giver's gas with its mass, energy and marks from room `k` to room `k + 1` of the rooms beside. */
  function shifts(k: number, goes: number) {
    const [dense, warm, part] = aside as [Float64Array, Float64Array, Float64Array],
      giver = goes > 0 ? k : k + 1,
      kg = goes * dense[giver]!,
      joules = (kg * warmth(giver) * gamma * gas) / (gamma - 1),
      marks = kg * part[giver]!;
    for (const [at, way] of [
      [k, -1],
      [k + 1, 1],
    ] as const) {
      const { room } = beside[at]!,
        had = dense[at]! * part[at]!;
      dense[at]! += (way * kg) / room;
      warm[at]! += (way * joules) / room;
      part[at] = (had + (way * marks) / room) / dense[at]!;
    }
  }
  /** What the gas in the rooms beside does: pressed through the holes in and out, and along from one to the next, held back
   * by what fills them and by its own weight. */
  function seep(seconds: number) {
    const [dense, warm, part, through, along] = aside as [Float64Array, Float64Array, Float64Array, Float64Array, Float64Array]; // prettier-ignore
    for (let k = 0; k < beside.length; k++) {
      const { i, own, room, way, drag } = beside[k]!,
        speed = momentum[i]! / density[i]!,
        p = (gamma - 1) * (energy[i]! - 0.5 * momentum[i]! * speed),
        inside = warmth(k),
        q = dense[k]! * gas * inside,
        // m³/s, as the pressures will stand at the step's end: so it cannot overshoot.
        flow = (through[k]! * dense[k]! * way + seconds * (p - q)) / (way * (dense[k]! + seconds * drag) + seconds * seconds * ((gamma * p) / own + q / room)), // prettier-ignore
        goes = flow * seconds,
        into = goes > 0,
        kg = goes * (into ? density[i]! : dense[k]!),
        joules = into ? goes * (energy[i]! + p) : (kg * inside * gamma * gas) / (gamma - 1),
        marks = kg * (into ? share[i]! : part[k]!),
        was = density[i]! * share[i]!,
        had = dense[k]! * part[k]!;
      through[k] = flow;
      // What goes in leaves its speed behind it, and comes back with none.
      momentum[i]! -= into ? (kg * speed) / own : 0;
      density[i]! -= kg / own;
      energy[i]! -= joules / own;
      share[i] = (was - marks / own) / density[i]!;
      dense[k]! += kg / room;
      warm[k]! += joules / room;
      part[k] = (had + marks / room) / dense[k]!;
    }
    // All of it first gathers speed and then moves: taken one by one, it would swing itself up.
    for (const k of joined) {
      const thick = 0.5 * (dense[k]! + dense[k + 1]!);
      along[k] = (along[k]! * thick + (seconds * gas * (dense[k]! * warmth(k) - dense[k + 1]! * warmth(k + 1))) / slice) / (thick + seconds * beside[k]!.drag); // prettier-ignore
    }
    for (const k of joined) {
      shifts(k, (along[k]! * seconds * min(beside[k]!.room, beside[k + 1]!.room)) / slice);
    }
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
      known = false;
      const half = (0.5 * seconds) / slice;
      for (let i = 0; i < count; i++) {
        const r = density[i]!,
          u = speeds[i]!,
          p = pressures[i]!,
          j = 3 * i;
        // Van Leer's slopes. (Spelled out: this runs for every slice of every pipe in every short step.)
        let dr = 0,
          du = 0,
          dp = 0;
        if (even[i]) {
          const r1 = r - density[i - 1]!,
            r2 = density[i + 1]! - r,
            u1 = u - speeds[i - 1]!,
            u2 = speeds[i + 1]! - u,
            p1 = p - pressures[i - 1]!,
            p2 = pressures[i + 1]! - p;
          dr = r1 * r2 > 0 ? (2 * r1 * r2) / (r1 + r2) : 0;
          du = u1 * u2 > 0 ? (2 * u1 * u2) / (u1 + u2) : 0;
          dp = p1 * p2 > 0 ? (2 * p1 * p2) / (p1 + p2) : 0;
        }
        const ar = r - half * (u * dr + r * du),
          au = u - half * (u * du + dp / r),
          ap = p - half * (u * dp + gamma * p * du);
        near[j] = ar - 0.5 * dr;
        near[j + 1] = au - 0.5 * du;
        near[j + 2] = ap - 0.5 * dp;
        far[j] = ar + 0.5 * dr;
        far[j + 1] = au + 0.5 * du;
        far[j + 2] = ap + 0.5 * dp;
      }
      for (let i = 1; i < count; i++) {
        if (areas[i - 1] === areas[i]) {
          cross(i);
          pushes[2 * i] = pushes[2 * i + 1] = flux[3 * i + 1]! * areas[i]!;
        } else {
          jump(i);
        }
        marked[i] = flux[3 * i]! * share[flux[3 * i]! > 0 ? i - 1 : i]!;
      }
      ends(0, -1, first);
      ends(last, 1, end);
      pushes[1] = flux[1]! * areas[0]!;
      pushes[2 * count] = flux[3 * count + 1]! * areas[last]!;
      this.flows.first = flux[0]! * faces[0]!;
      this.flows.last = flux[3 * count]! * faces[count]!;
      this.flows.power = flux[3 * count + 2]! * faces[count]!;
      const by = seconds / slice,
        follows = min(1, seconds * calms),
        wall = walls ?? outside.heat;
      for (let i = 0; i < count; i++) {
        const k = by / areas[i]!,
          a = 3 * i,
          b = a + 3,
          one = faces[i]!,
          other = faces[i + 1]!,
          r = density[i]!,
          u = speeds[i]!,
          brake = seconds * brakes[i]! * abs(u),
          warm = pressures[i]! / r / gas,
          swings = u - calm[i]!,
          next = r - k * (flux[b]! * other - flux[a]! * one);
        calm[i]! += follows * swings;
        density[i] = next;
        momentum[i] = (momentum[i]! - seconds * calmed[i]! * next * swings - k * (pushes[2 * i + 2]! - pushes[2 * i + 1]!)) / (1 + brake); // prettier-ignore
        // Reynolds: what the wall takes of the momentum it takes of the heat, too.
        energy[i]! -=
          k * (flux[b + 2]! * other - flux[a + 2]! * one) +
          brake * next * gamma * gas * warms * (warm - wall);
        share[i] = (r * share[i]! - k * (marked[i + 1]! * other - marked[i]! * one)) / next;
      }
      seep(seconds);
    },
    /** So many J more, spread evenly over the first `long` m. */
    heats(joules: number, long: number) {
      known = false;
      const until = min(count, max(1, Math.round(long / slice)));
      let room = 0;
      for (let i = 0; i < until; i++) {
        room += areas[i]! * slice;
      }
      for (let i = 0; i < until; i++) {
        energy[i]! += joules / room;
      }
    },
    /** kg of gas in it, and J of it, with the rooms beside it. */
    holds: () => held(density, 0),
    stores: () => held(energy, 1),
    /** What such a pipe held, slice by slice; where that was shorter, on with its last. The rooms beside fill with still
     * gas of the pressure before them. */
    take(old: { parts: readonly Float64Array[]; count: number }) {
      known = false;
      for (let k = 0; k < 4; k++) {
        for (let i = 0; i < count; i++) {
          parts[k]![i] = old.parts[k]![min(i, old.count - 1)]!;
        }
      }
      beside.forEach(({ i }, k) => {
        const moves = (0.5 * momentum[i]! ** 2) / density[i]!;
        stands(k, (gamma - 1) * (energy[i]! - moves), share[i]!);
      });
    },
    parts,
    /** All its state in one row of numbers, and from there. */
    save: () => parts.flatMap((part) => [...part]),
    load(saved: readonly number[]) {
      known = false;
      let from = 0;
      for (const part of parts) {
        part.set(saved.slice(from, (from += part.length)));
      }
    },
  };
}
