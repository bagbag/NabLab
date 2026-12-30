/**
 * Neutrons of a reactor's core by diffusion: two groups (fast and slow) in upright boxes, one for each fuel assembly and
 * height, and six groups of neutrons that come late. General textbook physics; lengths in cm, times in seconds.
 *
 * Every step solves the equations at its end (backward Euler), with the late neutrons put in, so no step is too long to
 * be stable. The boxes are swept a few times by over-relaxation from the last state; how much of all there is, which such
 * sweeps find only slowly, comes from the balance of the whole core. In it stands how the balance changes with the
 * power, so that a strong feedback cannot make a step overshoot.
 */

/** Keepin's six groups for uranium 235 split by slow neutrons: their shares, 0.65 % together, and how fast they come, 1/s. */
export const lateShares = [0.000215, 0.001424, 0.001274, 0.002568, 0.000748, 0.000273] as const,
  lateRates = [0.0124, 0.0305, 0.111, 0.301, 1.14, 3.01] as const,
  allLate = lateShares.reduce((sum, share) => sum + share, 0);
/** cm/s of either group in water of 300 degrees. */
export const speeds = [1.6e7, 4e5] as const;

export type Boxes = Readonly<{
  /** Boxes from left to right, front to back, and from the bottom up; those on the map have fuel. */
  nx: number;
  ny: number;
  nz: number;
  fuel: (x: number, y: number) => boolean;
  wide: number;
  high: number;
  /** So far beyond the outermost box the flux would fall to nothing: what the water round the core sends back. */
  beyond: number;
}>;

export function createNeutrons({ nx, ny, nz, fuel, wide, high, beyond }: Boxes) {
  const columns: { x: number; y: number }[] = [],
    name = new Map<number, number>();
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      if (fuel(x, y)) {
        name.set(y * nx + x, columns.length);
        columns.push({ x, y });
      }
    }
  }
  const wideAll = columns.length,
    count = wideAll * nz,
    field = () => new Float64Array(count),
    /** The six boxes round each: before and after it from left to right, from front to back and up; itself where none is. */
    near = new Int32Array(6 * count),
    fast = field().fill(1),
    slow = field().fill(0.2),
    late = lateRates.map(field),
    /** What the core fills in: cm of diffusion, and 1/cm of swallowing, slowing and neutrons born. */
    section = {
      spreadFast: field().fill(1.4),
      spreadSlow: field().fill(0.4),
      takesFast: field(),
      takesSlow: field(),
      slows: field(),
      bornFast: field(),
      bornSlow: field(),
    },
    /** For the balance: how the swallowing of either group and the slowing change with the logarithm of the power. */
    slope = { takesFast: field(), takesSlow: field(), slows: field() },
    fromFast = field(),
    fromSlow = field(),
    /** For each box and group, how much passes between it and each of the six, and what leaves it in all. */
    links = [new Float64Array(7 * count), new Float64Array(7 * count)] as const;
  for (let i = 0; i < count; i++) {
    const c = i % wideAll,
      { x, y } = columns[c],
      beside = (dx: number, dy: number) =>
        x + dx < 0 || x + dx >= nx ? i : i - c + (name.get((y + dy) * nx + x + dx) ?? c);
    near.set(
      [
        beside(-1, 0),
        beside(1, 0),
        beside(0, -1),
        beside(0, 1),
        i < wideAll ? i : i - wideAll,
        i + wideAll < count ? i + wideAll : i,
      ],
      6 * i,
    );
  }
  const across = 1 / wide ** 2,
    up = 1 / high ** 2;

  /** Couplings between boxes out of how far neutrons spread in both. */
  function connect(): void {
    for (let group = 0; group < 2; group++) {
      const d = group ? section.spreadSlow : section.spreadFast,
        link = links[group];
      for (let i = 0; i < count; i++) {
        const own = d[i];
        let out = 0;
        for (let side = 0; side < 6; side++) {
          const j = near[6 * i + side],
            size = side < 4 ? wide : high,
            pull =
              j === i
                ? own / (size * (size / 2 + beyond))
                : (2 * (side < 4 ? across : up) * own * d[j]) / (own + d[j]);
          out += pull;
          // What leaves the core does not come back.
          link[7 * i + side] = j === i ? 0 : pull;
        }
        link[7 * i + 6] = out;
      }
    }
  }
  /** One sweep over all boxes, both groups of a box at once. */
  function sweep(born: number, still: number, relax: number, backward: boolean): void {
    const { takesFast, takesSlow, slows, bornFast, bornSlow } = section,
      [linkFast, linkSlow] = links,
      stillFast = still / speeds[0],
      stillSlow = still / speeds[1];
    for (let k = 0; k < count; k++) {
      const i = backward ? count - 1 - k : k,
        l = 7 * i,
        n = 6 * i,
        a = stillFast + takesFast[i] + slows[i] + linkFast[l + 6] - born * bornFast[i],
        b = born * bornSlow[i],
        d = stillSlow + takesSlow[i] + linkSlow[l + 6],
        p =
          fromFast[i] +
          linkFast[l] * fast[near[n]] +
          linkFast[l + 1] * fast[near[n + 1]] +
          linkFast[l + 2] * fast[near[n + 2]] +
          linkFast[l + 3] * fast[near[n + 3]] +
          linkFast[l + 4] * fast[near[n + 4]] +
          linkFast[l + 5] * fast[near[n + 5]],
        q =
          fromSlow[i] +
          linkSlow[l] * slow[near[n]] +
          linkSlow[l + 1] * slow[near[n + 1]] +
          linkSlow[l + 2] * slow[near[n + 2]] +
          linkSlow[l + 3] * slow[near[n + 3]] +
          linkSlow[l + 4] * slow[near[n + 4]] +
          linkSlow[l + 5] * slow[near[n + 5]],
        // Boxes of a quarter of a metre lose far more to their neighbours than they have to spare: this only guards.
        one = (p * d + q * b) / Math.max(a * d - b * slows[i], 0.1 * a * d);
      fast[i] += relax * (one - fast[i]);
      slow[i] += relax * ((q + slows[i] * fast[i]) / d - slow[i]);
      if (fast[i] < 0) {
        fast[i] = 0;
      }
      if (slow[i] < 0) {
        slow[i] = 0;
      }
    }
  }
  const worth = () => {
    // How much more a slow neutron counts for the next generation than a fast one.
    let born = 0,
      takes = 0;
    for (let i = 0; i < count; i++) {
      born += section.bornSlow[i];
      takes += section.takesSlow[i];
    }
    return born / takes;
  };
  /** Weighted sums over the core: lost, born, held, given from before, and how the loss changes with the power. */
  function balance() {
    const { takesFast, takesSlow, slows, bornFast, bornSlow } = section,
      [linkFast, linkSlow] = links,
      more = worth();
    let lost = 0,
      born = 0,
      held = 0,
      given = 0,
      bends = 0;
    for (let i = 0; i < count; i++) {
      const l = 7 * i,
        n = 6 * i,
        w = fast[i],
        v = more * w,
        comesFast =
          linkFast[l] * fast[near[n]] +
          linkFast[l + 1] * fast[near[n + 1]] +
          linkFast[l + 2] * fast[near[n + 2]] +
          linkFast[l + 3] * fast[near[n + 3]] +
          linkFast[l + 4] * fast[near[n + 4]] +
          linkFast[l + 5] * fast[near[n + 5]],
        comesSlow =
          linkSlow[l] * slow[near[n]] +
          linkSlow[l + 1] * slow[near[n + 1]] +
          linkSlow[l + 2] * slow[near[n + 2]] +
          linkSlow[l + 3] * slow[near[n + 3]] +
          linkSlow[l + 4] * slow[near[n + 4]] +
          linkSlow[l + 5] * slow[near[n + 5]];
      lost +=
        w * ((takesFast[i] + slows[i] + linkFast[l + 6]) * fast[i] - comesFast) +
        v * ((takesSlow[i] + linkSlow[l + 6]) * slow[i] - comesSlow - slows[i] * fast[i]);
      born += w * (bornFast[i] * fast[i] + bornSlow[i] * slow[i]);
      held += (w * fast[i]) / speeds[0] + (v * slow[i]) / speeds[1];
      given += w * fromFast[i] + v * fromSlow[i];
      bends +=
        w * (slope.takesFast[i] + slope.slows[i]) * fast[i] +
        v * (slope.takesSlow[i] * slow[i] - slope.slows[i] * fast[i]);
    }
    return { lost, born, held, given, bends };
  }
  let before: readonly [Float64Array, Float64Array] = [field(), field()];
  return {
    columns,
    count,
    fast,
    slow,
    late,
    section,
    slope,
    connect,
    balance,
    worth,
    /** Remembers where a step begins. */
    begin(): void {
      before[0].set(fast);
      before[1].set(slow);
    },
    undo(): void {
      fast.set(before[0]);
      slow.set(before[1]);
    },
    /** Goes toward the end of a step of `dt`, with the present sections and the couplings of the last `connect`; may be called again after they changed. */
    solve(dt: number, source: number, sweeps: number, relax = 1.5): void {
      const still = 1 / dt;
      let born = 1 - allLate;
      const share = lateRates.map((rate, k) => {
        born += (lateShares[k] * rate * dt) / (1 + rate * dt);
        return rate / (1 + rate * dt);
      });
      for (let i = 0; i < count; i++) {
        fromFast[i] = source + (still * before[0][i]) / speeds[0];
        fromSlow[i] = (still * before[1][i]) / speeds[1];
      }
      late.forEach((one, k) => {
        for (let i = 0; i < count; i++) {
          fromFast[i] += share[k] * one[i];
        }
      });
      for (let k = 0; k <= sweeps; k++) {
        // First and last the whole core is balanced: s with bends s² + (net − bends) s = given.
        if (k === 0 || k === sweeps) {
          const all = balance(),
            net = all.lost - born * all.born + still * all.held,
            bends = Math.max(all.bends, 1e-9 * all.lost),
            half = (net - bends) / 2,
            root = Math.sqrt(half * half + bends * all.given),
            s = half > 0 ? all.given / (half + root) : (root - half) / bends,
            scale = Math.max(0.1, Math.min(10, s));
          for (let i = 0; i < count; i++) {
            fast[i] *= scale;
            slow[i] *= scale;
          }
        }
        if (k < sweeps) {
          sweep(born, still, relax, k % 2 === 1);
        }
      }
    },
    /** Ends the step: what was split leaves its late neutrons. */
    close(dt: number): void {
      const { bornFast, bornSlow } = section;
      late.forEach((one, k) => {
        const gain = dt * lateShares[k],
          fade = 1 / (1 + dt * lateRates[k]);
        for (let i = 0; i < count; i++) {
          one[i] = (one[i] + gain * (bornFast[i] * fast[i] + bornSlow[i] * slow[i])) * fade;
        }
      });
    },
    /** Late neutrons as after a long time at the present flux. */
    settleLate(): void {
      const { bornFast, bornSlow } = section;
      late.forEach((one, k) => {
        for (let i = 0; i < count; i++) {
          one[i] = (lateShares[k] / lateRates[k]) * (bornFast[i] * fast[i] + bornSlow[i] * slow[i]);
        }
      });
    },
    /** How many neutrons each one has in the next generation, with the flux that belongs to it. */
    multiplies(rounds = 400): number {
      connect();
      let k = 1;
      for (let n = 0; n < rounds; n++) {
        const { lost, born } = balance(),
          next = born / lost,
          size = count / fast.reduce((sum, one) => sum + one, 0);
        for (let i = 0; i < count; i++) {
          fast[i] *= size;
          slow[i] *= size;
        }
        fromFast.fill(0);
        fromSlow.fill(0);
        sweep(1 / next, 0, 1.5, n % 2 === 1);
        if (n > 20 && Math.abs(next - k) < 1e-9) {
          return next;
        }
        k = next;
      }
      return k;
    },
  };
}
export type Neutrons = ReturnType<typeof createNeutrons>;
