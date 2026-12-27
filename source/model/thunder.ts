/**
 * Thunder from the shape of a bolt. Each short piece of the hot channel sends a pressure pulse shaped like an N, and
 * each ear hears their sum, every pulse as late as its way at the speed of sound (Few, J. Geophys. Res. 74, 6926, 1969;
 * Ribner and Roy, J. Acoust. Soc. Am. 72, 1911, 1982). On the way the air stretches the pulses, dulls them and, by its
 * turbulence, smears them, and what stands around the listener once more. Rock scatters the pulses on, from every place
 * that the picture shows them hit, and shades what lies behind it. Left out: wind, the bending of sound by warm air, and
 * the mirror that smooth ground is.
 */
import { distantEchoes } from './outdoors';
import { airLoss, fft } from './sound-tools';
import {
  landOutline,
  thunderSoundSpeed as soundSpeed,
  type Mountain,
  type ThunderPlaces,
} from './thunder-scene';

/**
 * Joules a metre of a return stroke. Published values run from about 1e3 to 2.3e5 (Krider, Dawson and Uman, J. Geophys.
 * Res. 73, 3335, 1968). This one gives the spectrum of recorded thunder; the highest makes it 10 to 15 dB too dull above
 * 1 kHz.
 */
const strokeEnergy = 2e4;
/** Few 1969: a pulse is loudest at 0.63 c √(P / E), here 486 Hz. An N of length T is loudest at 0.6626 / T. */
const pulseSeconds = 0.6626 / (0.63 * soundSpeed * Math.sqrt(101325 / strokeEnergy));
/**
 * The front of a strong pulse runs ahead of its tail, so its square of length grows with the logarithm of the distance
 * (weak shocks: Landau 1945). At 5.6 times the radius √(E / P) the air is still 3% over its pressure.
 */
const stretchFrom = 5.6 * Math.sqrt(strokeEnergy / 101325);
const stretchRate = (1.71 * 0.03 * stretchFrom) / (soundSpeed * pulseSeconds);
/**
 * Where the pulses add up they are strong together, and what is loud overtakes what is quiet: near by this makes steep
 * fronts, the crack. Seconds that a sound of one unit of `thunder` gains; one is about 6 kPa, as by the 3% above, which
 * gives 0.03 after 120 m.
 */
const overtakes = 0.035;
/**
 * Turbulent air: the speed of sound varies from parcel to parcel, by about 0.3% over 100 m on a windy day and 0.14% over
 * eddies of a metre. Both are from memory, not confirmed: the second after Daigle, Piercy and Embleton, J. Acoust. Soc.
 * Am. 74, 1505, 1983. It takes most of the roughness from the sound. Sound then arrives over many slightly bent ways
 * (Chernov, Wave Propagation in a Random Medium, 1960): what still comes straight fades with the distance and the
 * frequency squared, and the spread in arrival grows with the distance squared, to 2 ms after 900 m.
 */
const parcels = [
  { metres: 100, unevenness: 1e-5 },
  { metres: 1.1, unevenness: 2e-6 },
] as const;

/** Seconds of mean delay for a metre squared, and what a metre takes from the straight sound for a wavenumber squared. */
const bentLate = parcels.reduce(
  (sum, { metres, unevenness }) => sum + (Math.sqrt(Math.PI) * unevenness) / (3 * metres * soundSpeed),
  0,
);
const bentShare = parcels.reduce(
  (sum, { metres, unevenness }) => sum + (Math.sqrt(Math.PI) / 2) * unevenness * metres,
  0,
);

/**
 * The ground, trees and houses around the listener send back about as much as comes straight, spread out and dying away
 * with a mean delay of 40 ms (a guess). Every part of a channel lies in another direction, so finds other ones.
 */
const around = { share: 1, seconds: 0.04 } as const;

/** Half the way between the ears, in metres. */
const headRadius = 0.0875;
/**
 * Two ears tell a side by the time low tones arrive and by the strength of high ones, which the head shades (Rayleigh's
 * duplex theory; the crossover, 1.25 kHz, from Brown and Duda, IEEE Trans. Speech Audio Process. 6, 476, 1998). So low
 * tones get the ears' own delays and high ones only a level: what one ear loses the other gains, so the sum on a
 * single speaker loses at most about 3 dB in any tone.
 */
const shade = 0.9;
const crossover = soundSpeed / (Math.PI * headRadius);

/** Repeatable draws, evenly from −0.5 to 0.5: the same bolt always sounds the same. */
function randoms(seed = 1): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32 - 0.5;
  };
}

const block = 4096;
const size = 2 * block;
/** The room before a block for the first half of a pulse; the rest after it is for what arrives late. */
const lead = block / 8;
const turns = Array.from({ length: block }, (_, k) => (Math.PI * k) / block);
const cosines = Float64Array.from(turns, Math.cos),
  sines = Float64Array.from(turns, Math.sin);

/** In-place transform of `size` values; `sign` −1 forward, 1 back (unscaled). */
function transform(re: Float64Array, im: Float64Array, sign: 1 | -1): void {
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let half = 1; half < size; half *= 2) {
    for (let from = 0; from < size; from += 2 * half) {
      for (let k = 0, a = from, b = from + half, turn = 0; k < half; k++, a++, b++, turn += block / half) {
        const c = cosines[turn],
          s = sign * sines[turn];
        const x = re[b] * c - im[b] * s,
          y = re[b] * s + im[b] * c;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}

/**
 * Lets each value run ahead by `gain` samples times itself. Where one overtakes another a front is left, by the solution
 * of Burgers' equation without viscosity for its sum: the most of sum(s) − (t − s)² / 2 gain over all s (Hopf 1950).
 */
function steepen(values: Float32Array, gain: number): void {
  const sums = new Float64Array(values.length + 1);
  for (let i = 0; i < values.length; i++) {
    sums[i + 1] = sums[i] + values[i];
  }
  const source = values.slice(),
    reachOf = (from: number, to: number) =>
      Math.ceil(gain * source.subarray(from, to).reduce((most, value) => Math.max(most, Math.abs(value)), 0)),
    widest = reachOf(0, source.length);
  let before = 0;
  for (let from = 0; from <= values.length; from += block) {
    const to = Math.min(values.length + 1, from + block),
      reach = reachOf(Math.max(0, from - widest), to + widest);
    for (let t = from; t < to; t++) {
      let most = sums[t];
      for (let s = Math.max(0, t - reach); s <= Math.min(values.length, t + reach); s++) {
        most = Math.max(most, sums[s] - (t - s) ** 2 / (2 * gain));
      }
      if (t) {
        values[t - 1] = most - before;
      }
      before = most;
    }
  }
}

/** The share of the sound's energy that rock and trees send back. */
const sentBack = 0.8;
/** Metres of rock that scatter as one place. */
const patchLength = 12;
/** Metres above the ground under which rock is taken as ground: half a wave of the picture. */
const lowest = 15;
/** Metres between two patches that sound goes back and forth between: rock beside rock counts as one. */
const apart = 300;
/** Bolt pieces drawn by chance for each way over two patches of rock, of which there are very many. */
const drawn = 2;
/** Metres of extra way over a crest, sorted into these. */
const detours = [0, 2, 16, 128];
/** Seconds after the first sound; what comes later is too faint. */
const longest = 22;
/** Seconds of the direct sound that are worked out first. */
const first = 3;

/**
 * A thinner channel's pulse is shorter by the root of its energy, and weaker as that of a line source is in strong-shock
 * scaling (Few 1969). `thinness` sorts them by a quarter octave of length.
 */
const pulseOf = (energy: number) => ({
  thinness: Math.round(-2 * Math.log2(energy)),
  push: energy ** 0.375,
});
/**
 * Octaves that the energy varies by along a channel (a guess): 3.5e3 to 1.1e5 J/m in the main one, within the published
 * values. The strong pieces' long pulses give the bang its depth. Pulses of one length all lack the same tones, which
 * rings like a tin can.
 */
const uneven = 5;

type Place = readonly [x: number, y: number];
type Point = readonly [x: number, y: number, z: number];
/** A place of the rock, the way it faces and its length. */
type Patch = Readonly<{ at: Place; face: Place; long: number }>;
/** A straight piece of channel in space, and its length. */
type Part = Readonly<{ from: Point; to: Point; long: number }>;

const away = ([x, y]: Place, [u, v]: Place) => Math.hypot(x - u, y - v);
/** The cosine under which a patch sees a place. */
const cosine = ({ at, face: [x, y] }: Patch, to: Place) =>
  Math.max(0, ((to[0] - at[0]) * x + (to[1] - at[1]) * y) / away(at, to));

/** The land under sound: what stands in its way, and what throws it back. */
function survey(mountains: readonly Mountain[]) {
  const land = landOutline(mountains),
    step = land[1][0] - land[0][0];
  const under = (a: Place, b: Place) => {
    const [from, to] = a[0] < b[0] ? [a, b] : [b, a];
    return [
      from,
      ...land.slice(
        Math.max(0, Math.ceil((from[0] - land[0][0]) / step)),
        Math.max(0, Math.floor((to[0] - land[0][0]) / step) + 1),
      ),
      to,
    ];
  };
  /** The extra way over the crests between two places, or 0 where they see each other: a thread pulled tight. */
  const detour = (a: Place, b: Place): number => {
    const thread: Place[] = [];
    for (const next of under(a, b)) {
      for (let k = thread.length - 1; k > 0; k--) {
        const [x, y] = thread[k - 1],
          [u, v] = thread[k];
        if ((v - y) * (next[0] - x) > (next[1] - y) * (u - x)) {
          break;
        }
        thread.pop();
      }
      thread.push(next);
    }
    return thread.length > 2
      ? thread.slice(1).reduce((sum, at, k) => sum + away(at, thread[k]), 0) - away(a, b)
      : 0;
  };
  const sees = (a: Place, b: Place): boolean => {
    const slope = (b[1] - a[1]) / (b[0] - a[0] || 1e-9),
      low = Math.min(a[0], b[0]),
      high = Math.max(a[0], b[0]);
    for (
      let k = Math.max(0, Math.ceil((low - land[0][0]) / step));
      k < land.length && land[k][0] < high;
      k++
    ) {
      if (land[k][1] > a[1] + slope * (land[k][0] - a[0])) {
        return false;
      }
    }
    return true;
  };
  const patches: Patch[] = [];
  let from = land[0],
    long = 0;
  for (let k = 1; k < land.length; k++) {
    // A cliff between two points of the outline is many patches.
    const parts = Math.ceil(away(land[k - 1], land[k]) / patchLength);
    for (let part = 1; part <= parts; part++) {
      const share = part / parts,
        [x, y] = land[k - 1],
        to: Place = [x + share * (land[k][0] - x), y + share * (land[k][1] - y)];
      long = away(from, to);
      if (long < 0.75 * patchLength) {
        continue;
      }
      const face: Place = [(from[1] - to[1]) / long, (to[0] - from[0]) / long];
      if (Math.min(from[1], to[1]) > lowest) {
        // Off the rock, so that its own roughness does not hide it.
        patches.push({
          at: [0.5 * (from[0] + to[0]) + 4 * face[0], 0.5 * (from[1] + to[1]) + 4 * face[1]],
          face,
          long,
        });
      }
      from = to;
    }
  }
  let pairs: (readonly (readonly [first: number, between: number, facing: number])[])[] | undefined;
  return {
    detour,
    sees,
    patches,
    /** For each patch, those that sound reaches it from, how far away they are, and both cosines. */
    reached: () =>
      (pairs ??= patches.map((last) =>
        patches.flatMap((first, k) => {
          const between = away(first.at, last.at),
            facing = between > apart ? cosine(first, last.at) * cosine(last, first.at) : 0;
          return facing && sees(first.at, last.at) ? [[k, between, facing] as const] : [];
        }),
      )),
  };
}
let surveyed: Readonly<{ of: string; land: ReturnType<typeof survey> }> | undefined;
/** The last land is kept, as most strikes find it unchanged. */
function terrain(mountains: readonly Mountain[]) {
  const of = JSON.stringify(mountains);
  surveyed = surveyed?.of === of ? surveyed : { of, land: survey(mountains) };
  return surveyed.land;
}

/**
 * The pressure at the left and right ear, in units of the pulse a metre of the main stroke sends over 1 m. `delay` is
 * the seconds from the flash to the first sample, which comes just before the first sound. The listener looks into the
 * picture. `soon` gives the first seconds without echoes, in a tenth of the time.
 */
export function thunder(
  { strike, mountains, listener }: ThunderPlaces,
  rate: number,
  soon = false,
): Readonly<{ ears: readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]; delay: number }> {
  const random = randoms(),
    { detour, sees, patches, reached } = terrain(mountains);
  const binOf = (extra: number) =>
    extra &&
    Math.max(
      1,
      detours.findLastIndex((metres) => extra >= metres / 2),
    );
  const pieces = strike.pieces.flatMap(({ from: [x, y], to: [u, v], energy, after, way }) => {
    const at: Place = [0.5 * (x + u), Math.max(1, 0.5 * (y + v))],
      extra = detour(at, listener),
      piece = {
        at,
        extra,
        bin: binOf(extra),
        parts: crooked([x, y, 0], [u, v, 0], after > 0 ? 2 : 0.5, random),
        // Many ways over rock need no finer ones.
        coarse: crooked([x, y, 0], [u, v, 0], 12, random),
        echoes: energy > 0.1,
      },
      own = 2 ** (uneven * random());
    const stroke = (share: number, later: number) => ({ ...piece, after: later, ...pulseOf(share * own) });
    return way
      ? [stroke(energy, after)]
      : strike.strokes.map(([later, share]) => stroke(energy * share, after + later));
  });
  if (!pieces.length) {
    return { ears: [new Float32Array(1), new Float32Array(1)], delay: 0 };
  }
  type Piece = (typeof pieces)[number];
  const rocks = (soon ? [] : patches).map((patch) => {
    const extra = detour(patch.at, listener),
      metres = away(patch.at, listener);
    return {
      ...patch,
      bin: binOf(extra),
      metres: metres + extra,
      side: (patch.at[0] - listener[0]) / metres,
      seen: cosine(patch, listener),
      hears: pieces.filter(({ at, echoes: sent }) => sent && cosine(patch, at) > 0 && sees(patch.at, at)),
    };
  });
  /**
   * Ways over rock, once or twice: the pieces that go this way, the metres from the first rock on, and what comes
   * through. The picture is flat, so a mountain runs on for ever before and behind it. Summed along such ridges, the
   * energy of rough scattering is Π(rock) / (Π(ways) Σ(ways)), and all of it is taken to arrive in the picture's plane.
   */
  const echoes: Readonly<{
    from: Place;
    pieces: readonly Piece[];
    facing: (at: Place) => number;
    beyond: number;
    through: number;
    side: number;
    bin: number;
  }>[] = [];
  for (const [k, last] of rocks.entries()) {
    if (!last.seen) {
      continue;
    }
    const { side, bin, metres } = last,
      sends = (sentBack * last.long * last.seen) / metres;
    echoes.push({
      from: last.at,
      pieces: last.hears,
      facing: (at) => cosine(last, at),
      beyond: metres,
      through: sends,
      side,
      bin,
    });
    for (const [other, between, facing] of reached()[k]) {
      const first = rocks[other];
      if (!first.hears.length) {
        continue;
      }
      echoes.push({
        from: first.at,
        pieces: Array.from(
          { length: drawn },
          () => first.hears[Math.floor(first.hears.length * (0.5 + random()))],
        ),
        facing: (at) => cosine(first, at),
        beyond: between + metres,
        through: (((sentBack * first.long * facing) / between) * sends * first.hears.length) / drawn,
        side,
        bin,
      });
    }
  }
  const perMetre = rate / soundSpeed;
  // Not Math.hypot, which takes ten times as long, for millions of ways.
  const metresTo = ([x, y, z]: Point, [u, v]: Place) => Math.sqrt((x - u) ** 2 + (y - v) ** 2 + z * z);
  const start =
      Math.floor(
        pieces.reduce(
          (least, { extra, parts }) => Math.min(least, metresTo(parts[0].from, listener) + extra),
          Infinity,
        ) * perMetre,
      ) - block,
    total = block * Math.ceil(((soon ? first : longest) * rate) / block);
  const both = [new Float32Array(total), new Float32Array(total)] as const;
  /** Sound arriving at one time comes from one distance: how much longer its pulses are by then. */
  const stretch = (at: number) =>
    Math.sqrt(1 + stretchRate * Math.log(Math.max(1, (start + at) / perMetre / stretchFrom)));
  /** Gives each arrival its pulse, an N around it, and takes from high tones what a crest in the way does. */
  const pulses = (arrivals: Float64Array, into: Float32Array, thinness: number, detour: number) => {
    const seconds = pulseSeconds / 2 ** (thinness / 4);
    /** Leaves low tones and keeps a share of those far above `corner` hertz. */
    const shelf = (kept: number, corner: number) => {
      const ease = 1 - Math.exp((-2 * Math.PI * corner) / rate);
      let slow = 0;
      for (let i = 0; i < total; i++) {
        slow += ease * (arrivals[i] - slow);
        arrivals[i] = kept * arrivals[i] + (1 - kept) * slow;
      }
    };
    if (detour) {
      // Over a crest: 10 log₁₀(3 + 20 N) dB less, with N the extra way in half waves, at most about 30 (FHWA noise barrier
      // handbook after Maekawa). Shelves in steps of a decade follow its slope.
      const corner = (3 * soundSpeed) / (40 * detour);
      shelf(0.577 * 0.316, corner);
      shelf(0.316, 10 * corner);
      shelf(0.56, 100 * corner);
    }
    // Sums up to a moment, of the arrivals and of the arrivals times their moment, give a sloping line under any span.
    const sums = new Float64Array(total + 2),
      moments = new Float64Array(total + 2);
    for (let i = 0; i < total; i++) {
      sums[i + 1] = sums[i] + arrivals[i];
      moments[i + 1] = moments[i] + arrivals[i] * i;
    }
    const upTo = (sum: Float64Array, at: number) => {
      const i = Math.floor(at);
      return sum[i] + (at - i) * (sum[i + 1] - sum[i]);
    };
    for (let from = 0; from < total; from += 1024) {
      const longer = stretch(from),
        half = 0.5 * seconds * longer * rate;
      for (let k = from; k < Math.min(total, from + 1024); k++) {
        const a = Math.max(0, k + 0.5 - half),
          b = Math.min(total, k + 0.5 + half),
          line = upTo(moments, b) - upTo(moments, a) - k * (upTo(sums, b) - upTo(sums, a));
        into[k] += line / (longer * half);
      }
    }
  };
  // Two ears hear low tones each at its own time and high ones at one time, but not equally strong.
  const ease = 1 - Math.exp((-2 * Math.PI * crossover) / rate);
  for (const key of new Set(
    pieces.flatMap(({ thinness }) => detours.map((_, bin) => thinness * detours.length + bin)),
  )) {
    const bin = key % detours.length,
      thinness = (key - bin) / detours.length;
    const near = pieces.filter((piece) => piece.thinness === thinness && piece.bin === bin),
      far = echoes.filter((echo) => echo.bin === bin);
    if (!near.length && !far.length) {
      continue;
    }
    // Low tones at the left and the right ear, high ones, and high ones by how far right they come from.
    const tracks = Array.from({ length: 4 }, () => new Float64Array(total + 1));
    // A straight piece spreads evenly between the arrivals of its two ends: points along it would whistle at their
    // spacing. Written down as the rise at the first and the fall at the last, which a sum over time then fills.
    const arrive = (a: number, b: number, after: number, weight: number, side: number) => {
      const centre = 0.5 * (a + b) * perMetre + after * rate - start,
        half = Math.max(0.5, 0.5 * Math.abs(a - b) * perMetre),
        ear = headRadius * side * perMetre;
      if (centre + half + 2 > total) {
        return;
      }
      for (let k = 0; k < 4; k++) {
        const middle = centre + (k === 0 ? ear : k === 1 ? -ear : 0),
          high = ((k === 3 ? shade * side : 1) * weight) / (2 * half),
          track = tracks[k];
        for (let end = -1; end < 2; end += 2) {
          const at = middle + end * half,
            whole = Math.floor(at);
          track[whole] -= end * high * (whole + 1 - at);
          track[whole + 1] -= end * high * (at - whole);
        }
      }
    };
    for (const { parts, after, extra, push } of near) {
      for (const { from, to, long } of parts) {
        const a = metresTo(from, listener),
          b = metresTo(to, listener),
          metres = Math.max(5, 0.5 * (a + b));
        arrive(
          a + extra,
          b + extra,
          after,
          (push * long) / (metres + extra),
          (0.5 * (from[0] + to[0]) - listener[0]) / metres,
        );
      }
    }
    for (const { from: rock, pieces: own, facing, beyond, through, side } of far) {
      for (const { at, coarse, after, push, thinness: its } of own) {
        if (its !== thinness) {
          continue;
        }
        const metres = away(at, rock),
          strength = push * Math.sqrt((through * facing(at)) / (metres * (metres + beyond)));
        for (const { from, to, long } of coarse) {
          arrive(metresTo(from, rock) + beyond, metresTo(to, rock) + beyond, after, long * strength, side);
        }
      }
    }
    for (const track of tracks) {
      for (let i = 1; i < total; i++) {
        track[i] += track[i - 1];
      }
    }
    const [left, right, high, side] = tracks;
    [left, right].forEach((ear, k) => {
      let slow = 0,
        under = 0;
      for (let i = 0; i < total; i++) {
        slow += ease * (ear[i] - slow);
        const level = high[i] + (k ? side[i] : -side[i]);
        under += ease * (level - under);
        ear[i] = slow + level - under;
      }
      pulses(ear, both[k], thinness, detours[bin]);
    });
  }
  both.forEach((ear) => steepen(ear, overtakes * rate));
  const frequencies = Float64Array.from({ length: block + 1 }, (_, k) => (k * rate) / size);
  const absorption = frequencies.map((frequency) => (-Math.LN10 / 20) * airLoss(frequency));
  const ears = [new Float32Array(total), new Float32Array(total)] as const;
  const re = new Float64Array(size),
    im = new Float64Array(size),
    turnRe = new Float64Array(size),
    turnIm = new Float64Array(size),
    nearRe = new Float64Array(size),
    nearIm = new Float64Array(size),
    bentRe = new Float64Array(size),
    bentIm = new Float64Array(size);
  for (let from = 0; from + block <= total; from += block / 2) {
    if (!both[0].subarray(from, from + block).some(Boolean)) {
      continue;
    }
    const metres = Math.max(1, (start + from + block / 2) / perMetre);
    // The bent ways: chance pulses that thin out over the mean delay, their energies adding up to 1. They are new for every
    // block, as the same ones all along colour the whole thunder like a tin can.
    const late = bentLate * metres ** 2 * rate;
    const straight = bentShare * metres,
      chance = randoms(from);
    const spread = (into: Float64Array, over: Float64Array, delay: number) => {
      into.fill(0);
      over.fill(0);
      let energy = 0;
      for (let k = 0; k < Math.min(block - 2 * lead, 1 + 6 * delay); k++) {
        into[k] = chance() * Math.exp(-k / (2 * delay));
        energy += into[k] ** 2;
      }
      transform(into, over, -1);
      return 1 / Math.sqrt(energy);
    };
    const bentScale = spread(turnRe, turnIm, late),
      nearScale = around.share * spread(nearRe, nearIm, around.seconds * rate);
    re.fill(0);
    im.fill(0);
    bentRe.fill(0);
    bentIm.fill(0);
    for (let k = 0; k < block; k++) {
      // Two blocks add up to 1 where they meet: what comes straight in pressure, what is bent, as it differs, in energy.
      const root = Math.sin((Math.PI * (k + 0.5)) / block),
        window = root ** 2;
      re[k + lead] = window * both[0][from + k];
      im[k + lead] = window * both[1][from + k];
      bentRe[k + lead] = root * both[0][from + k];
      bentIm[k + lead] = root * both[1][from + k];
    }
    // Left in the real part, right in the imaginary. The way through the air is the same for both, so they stay apart.
    transform(re, im, -1);
    transform(bentRe, bentIm, -1);
    const pass = (k: number, plain: number, wayRe: number, wayIm: number) => {
      const x = bentRe[k],
        y = bentIm[k];
      re[k] = re[k] * plain + x * wayRe - y * wayIm;
      im[k] = im[k] * plain + x * wayIm + y * wayRe;
    };
    pass(0, 0, 0, 0);
    pass(block, 0, 0, 0);
    for (let k = 1; k < block; k++) {
      const top = Math.min(1, Math.max(0, (0.48 * rate - frequencies[k]) / (0.08 * rate)));
      const air = top * Math.exp(absorption[k] * metres);
      const plain = late < 2 ? 1 : Math.exp(-straight * ((2 * Math.PI * frequencies[k]) / soundSpeed) ** 2),
        bent = air * bentScale * Math.sqrt(1 - plain ** 2),
        back = air * nearScale,
        wayRe = bent * turnRe[k] + back * nearRe[k],
        wayIm = bent * turnIm[k] + back * nearIm[k];
      pass(k, air * plain, wayRe, wayIm);
      pass(size - k, air * plain, wayRe, -wayIm);
    }
    transform(re, im, 1);
    for (let k = Math.max(0, lead - from); k < size && from + k - lead < total; k++) {
      // What little is left at the ends of the block fades, or its edge would tick.
      const share = Math.min(1, k / (lead / 2), (size - 1 - k) / (lead / 2)) / size;
      ears[0][from + k - lead] += share * re[k];
      ears[1][from + k - lead] += share * im[k];
    }
  }
  return { ears, delay: start / rate };
}

/**
 * A crooked way from one point to another: kinks within kinks, each about 16° (Hill, J. Geophys. Res. 73, 1935, 1968).
 */
function crooked(from: Point, to: Point, finest: number, random: () => number): Part[] {
  const long = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  if (long <= finest) {
    return [{ from, to, long }];
  }
  const kink = (axis: 0 | 1 | 2) => 0.5 * (from[axis] + to[axis]) + 0.5 * long * random();
  const middle: Point = [kink(0), kink(1), kink(2)];
  return [...crooked(from, middle, finest, random), ...crooked(middle, to, finest, random)];
}

/** Metres that the land's answer is worked out for. */
const typical = 1000;
/**
 * Thunder with the roll that the country beyond the picture sends after it. Sound that comes from twice as far finds
 * twice as much of it, against its own strength.
 */
export function rolling(
  { ears, delay }: ReturnType<typeof thunder>,
  { strike }: ThunderPlaces,
  rate: number,
): ReturnType<typeof thunder> {
  const total = ears[0].length + 4 * rate,
    size = 2 ** Math.ceil(Math.log2(total)),
    seed = Math.round(1000 * strike.pieces[0].from[0]);
  /** Both ears as one complex sound. */
  const pack = (at: (ear: 0 | 1, i: number) => number, length: number) => {
    const re = new Float64Array(size),
      im = new Float64Array(size);
    for (let i = 0; i < length; i++) {
      re[i] = at(0, i);
      im[i] = at(1, i);
    }
    fft(re, im, -1);
    return { re, im };
  };
  const answer = distantEchoes(
      { metres: typical, hilly: 1, place: 5, seed },
      2 ** Math.floor(Math.log2(11 * rate)),
      rate,
    ),
    dry = pack((ear, i) => (ears[ear][i] * soundSpeed * (delay + i / rate)) / typical, ears[0].length),
    land = pack((ear, i) => answer[ear][i], answer[0].length),
    left = new Float64Array(size),
    right = new Float64Array(size);
  for (let k = 0; k < size; k++) {
    const j = (size - k) % size;
    // The left ear's part of each pair, then the right one's.
    const a = 0.5 * (dry.re[k] + dry.re[j]),
      b = 0.5 * (dry.im[k] - dry.im[j]),
      c = 0.5 * (dry.im[k] + dry.im[j]),
      d = 0.5 * (dry.re[j] - dry.re[k]),
      e = 0.5 * (land.re[k] + land.re[j]),
      f = 0.5 * (land.im[k] - land.im[j]),
      g = 0.5 * (land.im[k] + land.im[j]),
      h = 0.5 * (land.re[j] - land.re[k]);
    left[k] = a * e - b * f - c * h - d * g;
    right[k] = a * f + b * e + c * g - d * h;
  }
  fft(left, right, 1);
  const heard = (ear: 0 | 1, rolled: Float64Array) =>
    Float32Array.from({ length: total }, (_, i) => (ears[ear][i] ?? 0) + rolled[i] / size);
  return { ears: [heard(0, left), heard(1, right)], delay };
}

/** Samples a second of what is played; from afar the air leaves nothing above 10 kHz. */
export const soundRate = 24000;
/** The page's limit rounds the cracks of what this makes loud, as recordings have them rounded. */
const loudness = 4.8;

/**
 * A strike as it is played, its first sample at the flash. One gain for all of it, which halves the differences between
 * strikes in decibels, since one beside the house has some hundred times the pressure of one behind a mountain. Within a
 * strike nothing is evened out: recorded thunder fades just as this does.
 */
export function heardThunder(
  { ears, delay }: ReturnType<typeof thunder>,
  rate: number,
): readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  // The loudest half second.
  const long = Math.round(rate / 2),
    late = Math.round(delay * rate),
    total = ears[0].length;
  let most = 1e-12;
  for (let from = 0; from < total; from += long) {
    most = Math.max(
      most,
      ears.reduce(
        (sum, ear) => ear.subarray(from, from + long).reduce((all, value) => all + value ** 2, sum),
        0,
      ),
    );
  }
  const gain = (loudness * rate ** 0.25) / most ** 0.25;
  return ears.map((ear) => {
    const played = new Float32Array(Math.max(1, total + late));
    for (let i = Math.max(0, -late); i < total; i++) {
      // The last second fades out.
      played[i + late] = Math.min(1, (total - i) / rate) * gain * ear[i];
    }
    return played;
  }) as unknown as readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
}
