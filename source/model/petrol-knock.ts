import { pistonAt } from './engine-crank';
import { sizesOf } from './engine-machine';
import { gapOf, ignitesAfter, petrol, pockets, type PetrolEngine } from './petrol-engine';

/**
 * The gas in the chamber seen from above, once its rest ignites by itself: pressure is then no longer even, and the wave
 * runs from wall to wall and rings. The chamber is far wider than high, so each cell is a column with the height that roof
 * and piston leave it. Second order (MUSCL-Hancock), HLLC between cells; walls throw back. The ring is even about the
 * plane in which the engine is cut, so only half of the disc is worked out.
 *
 * Columns run from the inlet's side to the exhaust's; row 0 lies at the cut. Metres, seconds, pascals.
 */
export const knockCells = 64;
const { fresh, burnt } = petrol,
  wide = knockCells,
  deep = wide / 2,
  /** With a rim of two cells all round. */
  across = wide + 4,
  count = across * (deep + 4),
  /** Seconds in which a place burns once it has ignited by itself (set). */
  takes = 5e-5,
  { PI } = Math;
const cv = (own: number) =>
    own * (burnt.gas / (burnt.gamma - 1)) + (1 - own) * (fresh.gas / (fresh.gamma - 1)),
  gasOf = (own: number) => own * burnt.gas + (1 - own) * fresh.gas;

export type KnockField = ReturnType<typeof createKnockField>;
/** `gives`: J a kg of what is unburnt. `front`: the flame goes on at this speed through the unburnt gas, m/s. */
export function createKnockField(
  engine: PetrolEngine,
  gives: number,
  front: () => number,
  unevenly: boolean = true,
) {
  /** Of each cell a cubic metre: mass, both momenta, energy, burnt mass. */
  const now = Array.from({ length: 5 }, () => new Float64Array(count)),
    next = Array.from({ length: 5 }, () => new Float64Array(count)),
    /** Density, both speeds, pressure, burnt share, and their halves of a slope along x and y. */
    plain = Array.from({ length: 5 }, () => new Float64Array(count)),
    alongX = Array.from({ length: 5 }, () => new Float64Array(count)),
    alongY = Array.from({ length: 5 }, () => new Float64Array(count)),
    near = new Float64Array(count),
    warmer = new Float64Array(count),
    /** Roof over the bore's rim. */
    roof = new Float64Array(count),
    inside = new Uint8Array(count),
    at = (i: number, j: number) => (j + 2) * across + i + 2;
  let time = 0,
    angle = engine.angle;
  const { machine } = engine,
    { bore, plug } = machine,
    { ball } = sizesOf(machine),
    cell = bore / wide,
    turns = (engine.hands.speed * PI) / 30,
    gap = gapOf(engine.hands.compression, machine),
    under = () => gap + pistonAt(machine.crank, angle),
    { gas, flame, rest, hands } = engine;
  for (let j = 0; j < deep; j++) {
    for (let i = 0; i < wide; i++) {
      const c = at(i, j),
        x = (i + 0.5 - wide / 2) * cell,
        y = (j + 0.5) * cell,
        far = Math.hypot(x, y);
      if (far > bore / 2) {
        continue;
      }
      inside[c] = 1;
      roof[c] = Math.sqrt(ball * ball - far * far) - ball + machine.roof;
      warmer[c] = (unevenly ? 2 * x : 0) / bore;
      // How much of the column the ball of flame has.
      const high = roof[c]! + under(),
        top = machine.roof - plug,
        half = Math.sqrt(Math.max(0, flame.radius ** 2 - far * far)),
        own = Math.max(0, Math.min(roof[c]!, top + half) - Math.max(-under(), top - half)) / high,
        cold = rest.heat + petrol.uneven * warmer[c]!,
        burntIs = gas.pressure / (burnt.gas * flame.heat),
        coldIs = gas.pressure / (gasOf(gas.stale) * cold),
        density = own * burntIs + (1 - own) * coldIs,
        share = (own * burntIs) / density;
      now[0]![c] = density;
      now[3]![c] =
        (gas.pressure * cv(share + (1 - share) * gas.stale)) / gasOf(share + (1 - share) * gas.stale);
      now[4]![c] = density * share;
      const place = (1 - warmer[c]!) * 0.5 * pockets.length - 0.5,
        low = Math.max(0, Math.min(pockets.length - 2, Math.floor(place)));
      near[c] = rest.near[low]! + (rest.near[low + 1]! - rest.near[low]!) * (place - low);
    }
  }
  const kind = (c: number) => Math.min(1, Math.max(0, now[4]![c]! / now[0]![c]!)),
    /** Burnt share of a cell to its make-up: what was stale counts as burnt. */
    made = (share: number) => share + (1 - share) * gas.stale;

  function look() {
    for (let j = 0; j < deep; j++) {
      for (let i = 0; i < wide; i++) {
        const c = at(i, j);
        if (!inside[c]) {
          continue;
        }
        const mass = now[0]![c]!,
          u = now[1]![c]! / mass,
          v = now[2]![c]! / mass,
          own = made(kind(c)),
          inner = now[3]![c]! - 0.5 * mass * (u * u + v * v);
        plain[0]![c] = mass;
        plain[1]![c] = u;
        plain[2]![c] = v;
        plain[3]![c] = Math.max(1e4, (inner * gasOf(own)) / cv(own));
        plain[4]![c] = kind(c);
      }
    }
  }
  const limited = (a: number, b: number) =>
    a * b <= 0 ? 0 : Math.sign(a) * Math.min(Math.abs(a), Math.abs(b), 0.25 * Math.abs(a + b));
  const left = new Float64Array(5),
    right = new Float64Array(5),
    flux = new Float64Array(5);
  /** HLLC; `n` is the speed across, 1 or 2. */
  function between(n: 1 | 2) {
    const gammaL = 1 + gasOf(made(left[4]!)) / cv(made(left[4]!)),
      gammaR = 1 + gasOf(made(right[4]!)) / cv(made(right[4]!)),
      [rl, , , pl] = left as unknown as number[],
      [rr, , , pr] = right as unknown as number[],
      ul = left[n]!,
      ur = right[n]!,
      cl = Math.sqrt((gammaL * pl!) / rl!),
      cr = Math.sqrt((gammaR * pr!) / rr!),
      sl = Math.min(ul - cl, ur - cr),
      sr = Math.max(ul + cl, ur + cr),
      mid = (pr! - pl! + rl! * ul * (sl - ul) - rr! * ur * (sr - ur)) / (rl! * (sl - ul) - rr! * (sr - ur)),
      side = mid > 0 ? left : right,
      [r, u, p, s, gamma] = mid > 0 ? [rl!, ul, pl!, sl, gammaL] : [rr!, ur, pr!, sr, gammaR],
      still = 3 - n,
      energy = p / (gamma - 1) + 0.5 * r * (side[1]! ** 2 + side[2]! ** 2),
      outside = mid > 0 ? sl > 0 : sr < 0,
      thick = outside ? r : (r * (s - u)) / (s - mid),
      put = [0, 0, 0, 0, 0];
    put[0] = thick;
    put[n] = thick * (outside ? u : mid);
    put[still] = thick * side[still]!;
    put[3] = outside ? energy : thick * (energy / r + (mid - u) * (mid + p / (r * (s - u))));
    put[4] = thick * side[4]!;
    const own = [r, 0, 0, energy, r * side[4]!];
    own[n] = r * u;
    own[still] = r * side[still]!;
    for (let k = 0; k < 5; k++) {
      flux[k] = own[k]! * u + (k === n ? p : k === 3 ? p * u : 0) + (outside ? 0 : s * (put[k]! - own[k]!));
    }
  }
  /** Seconds that a step may take. */
  function pace() {
    let fastest = 0;
    for (let c = 0; c < count; c++) {
      if (inside[c]) {
        const own = made(plain[4]![c]!);
        fastest = Math.max(
          fastest,
          Math.hypot(plain[1]![c]!, plain[2]![c]!) +
            Math.sqrt(((1 + gasOf(own) / cv(own)) * plain[3]![c]!) / plain[0]![c]!),
        );
      }
    }
    return (0.4 * cell) / fastest;
  }
  look();
  function step(seconds = pace()) {
    const low = under();
    angle += turns * seconds;
    const sinks = (under() - low) / seconds;
    for (let j = -1; j <= deep; j++) {
      for (let i = -1; i <= wide; i++) {
        const c = at(i, j);
        if (!inside[c]) {
          continue;
        }
        for (let k = 0; k < 5; k++) {
          const w = plain[k]!,
            here = w[c]!,
            // Behind a wall lies the same gas, thrown back.
            behind = (other: number, turns: boolean) => (inside[other] ? w[other]! : turns ? -here : here);
          alongX[k]![c] = limited(here - behind(c - 1, k === 1), behind(c + 1, k === 1) - here);
          alongY[k]![c] = limited(here - behind(c - across, k === 2), behind(c + across, k === 2) - here);
        }
      }
    }
    // Half a step on, from each cell's own slopes.
    const share = seconds / cell;
    for (let j = -1; j <= deep; j++) {
      for (let i = -1; i <= wide; i++) {
        const c = at(i, j),
          [r, u, v, p] = [plain[0]![c]!, plain[1]![c]!, plain[2]![c]!, plain[3]![c]!],
          own = made(plain[4]![c]!),
          gamma = 1 + gasOf(own) / cv(own),
          spread = alongX[1]![c]! + alongY[2]![c]!;
        if (!inside[c]) {
          continue;
        }
        const d = plain.map((_, k) => u * alongX[k]![c]! + v * alongY[k]![c]!);
        next[0]![c] = r - share * (d[0]! + r * spread);
        next[1]![c] = u - share * (d[1]! + alongX[3]![c]! / r);
        next[2]![c] = v - share * (d[2]! + alongY[3]![c]! / r);
        next[3]![c] = p - share * (d[3]! + gamma * p * spread);
        next[4]![c] = plain[4]![c]! - share * d[4]!;
      }
    }
    for (let k = 0; k < 5; k++) {
      plain[k]!.set(next[k]!);
      next[k]!.set(now[k]!);
    }
    const passesOn = (a: number, b: number, n: 1 | 2) => {
      if (!inside[a] && !inside[b]) {
        return;
      }
      const slopes = n === 1 ? alongX : alongY;
      for (let k = 0; k < 5; k++) {
        left[k] = plain[k]![a]! + slopes[k]![a]!;
        right[k] = plain[k]![b]! - slopes[k]![b]!;
      }
      if (!inside[a]) {
        left.set(right);
        left[n] = -right[n]!;
      } else if (!inside[b]) {
        right.set(left);
        right[n] = -left[n]!;
      }
      between(n);
      // As high as the lower of both columns; the rest of the higher one's side is wall.
      const high = Math.min(inside[a] ? roof[a]! : Infinity, inside[b] ? roof[b]! : Infinity) + low;
      for (const [c, sign] of [
        [a, -1],
        [b, 1],
      ] as const) {
        if (inside[c]) {
          const own = roof[c]! + low;
          for (let k = 0; k < 5; k++) {
            next[k]![c]! +=
              (sign * share * (flux[k]! * high + (k === n ? plain[3]![c]! * (own - high) : 0))) / own;
          }
        }
      }
    };
    for (let j = -1; j < deep; j++) {
      for (let i = -1; i < wide; i++) {
        const c = at(i, j);
        passesOn(c, c + 1, 1);
        passesOn(c, c + across, 2);
      }
    }
    const runs = front();
    for (let j = 0; j < deep; j++) {
      for (let i = 0; i < wide; i++) {
        const c = at(i, j);
        if (!inside[c]) {
          continue;
        }
        const high = roof[c]! + low,
          pressure = plain[3]![c]!;
        // The piston sinks: the same gas in a higher column, which gives the piston its work.
        const thins = high / (high + sinks * seconds);
        next[3]![c]! -= (pressure * sinks * seconds) / high;
        for (let k = 0; k < 5; k++) {
          now[k]![c] = next[k]![c]! * thins;
        }
        // The flame goes on, and what has waited long enough ignites by itself.
        const share4 = kind(c);
        if (share4 < 0.9999) {
          const x = Math.max(share4, plain[4]![c + 1]!, plain[4]![c - 1]!) - share4,
            y = Math.max(share4, plain[4]![c + across]!, plain[4]![c - across]!) - share4,
            cold = pressure / (gasOf(gas.stale) * coldDensity(c, pressure));
          near[c]! += seconds / ignitesAfter(hands.octane, cold, pressure);
          const more = Math.min(
            1 - share4,
            ((runs * Math.hypot(x, y)) / cell) * seconds +
              (near[c]! >= 1 ? (1 - share4) * Math.min(1, seconds / takes) : 0),
          );
          burns(c, more);
        }
      }
    }
    time += seconds;
    look();
  }
  /** kg/m³ of a cell's unburnt gas: it was squeezed evenly from where it began. */
  function coldDensity(c: number, pressure: number) {
    const start = begun / (gasOf(gas.stale) * (coldBegun + petrol.uneven * warmer[c]!));
    const gamma = 1 + gasOf(gas.stale) / cv(gas.stale);
    return start * (pressure / begun) ** (1 / gamma);
  }
  const begun = gas.pressure,
    coldBegun = rest.heat;
  function burns(c: number, more: number) {
    const mass = now[0]![c]!,
      turned = more * mass * (1 - gas.stale);
    now[3]![c]! += turned * (gives + (cv(1) - cv(0)) * 298);
    now[4]![c]! += more * mass;
  }
  return {
    step,
    pace,
    plain,
    inside,
    at,
    roof,
    get time() {
      return time;
    },
    get angle() {
      return angle;
    },
    /** Its mean pressure by room, the lowest and the highest; burnt share by mass; all its heat, motion and mass (whole disc). */
    sums() {
      let room = 0,
        push = 0,
        mass = 0,
        own = 0,
        energy = 0,
        lowest = Infinity,
        highest = 0;
      for (let c = 0; c < count; c++) {
        if (inside[c]) {
          const size = 2 * cell * cell * (roof[c]! + under());
          room += size;
          push += size * plain[3]![c]!;
          mass += size * now[0]![c]!;
          own += size * now[4]![c]!;
          energy += size * now[3]![c]!;
          lowest = Math.min(lowest, plain[3]![c]!);
          highest = Math.max(highest, plain[3]![c]!);
        }
      }
      return { mean: push / room, lowest, highest, mass, burnt: own / mass, energy, room };
    },
  };
}
