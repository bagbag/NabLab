/** What every sound worked out here needs: repeatable chance, a Fourier transform and the loss in air. */

/** Repeatable chance. */
export function draws(seed: number) {
  let s = seed >>> 0;
  const even = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return {
    even,
    between: (a: number, b: number) => a + (b - a) * even(),
    log: (a: number, b: number) => a * (b / a) ** even(),
    bell: () => Math.sqrt(-2 * Math.log(1 - even())) * Math.cos(2 * Math.PI * even()),
  };
}
export type Draws = ReturnType<typeof draws>;

export function fft(re: Float64Array, im: Float64Array, sign: 1 | -1) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  const cosines = Float64Array.from({ length: n / 2 }, (_, k) => Math.cos((2 * Math.PI * k) / n)),
    sines = Float64Array.from({ length: n / 2 }, (_, k) => sign * Math.sin((2 * Math.PI * k) / n));
  for (let half = 1; half < n; half *= 2) {
    for (let from = 0, step = n / 2 / half; from < n; from += 2 * half) {
      for (let k = 0, a = from, b = from + half; k < half; k++, a++, b++) {
        const c = cosines[k * step],
          s = sines[k * step],
          x = re[b] * c - im[b] * s,
          y = re[b] * s + im[b] * c;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}

/** Decibels a metre at 20 °C and 70% humidity (ISO 9613-1). */
export function airLoss(f: number) {
  const kelvin = 293.15,
    vapour = 70 * 10 ** (-6.8346 * (273.16 / kelvin) ** 1.261 + 4.6151),
    oxygen = 24 + (4.04e4 * vapour * (0.02 + vapour)) / (0.391 + vapour),
    nitrogen = 9 + 280 * vapour;
  return (
    8.686 *
    f ** 2 *
    (1.84e-11 +
      (0.01275 * Math.exp(-2239.1 / kelvin)) / (oxygen + f ** 2 / oxygen) +
      (0.1068 * Math.exp(-3352 / kelvin)) / (nitrogen + f ** 2 / nitrogen))
  );
}

/**
 * One of the two rising `marks` a value lies between, the nearer more often: no tone then ends at a mark. A share for each
 * would send one sound through two filters, and the two would cancel tones between them.
 */
export function markNear(marks: readonly number[], value: number, chance: Draws): number {
  const next = marks.findIndex((mark) => value < mark);
  if (next < 1) {
    return next < 0 ? marks.length - 1 : 0;
  }
  const part = (value - marks[next - 1]) / (marks[next] - marks[next - 1]);
  return chance.even() < part ? next : next - 1;
}

/** Adds a wave to a track, its first sample at `at`, `speed` times as fast. */
export function put(into: Float64Array, wave: Float64Array, at: number, gain: number, speed = 1) {
  const from = Math.floor(at);
  for (let i = Math.max(0, -from); i * speed < wave.length - 1 && from + i < into.length; i++) {
    const p = i * speed,
      k = Math.floor(p);
    into[from + i] += gain * (wave[k] + (p - k) * (wave[k + 1] - wave[k]));
  }
}

/** What several sounds share is worked out once. */
export function once<Key, Value>(make: (key: Key) => Value) {
  const known = new Map<Key, Value>();
  return (key: Key) => {
    if (!known.has(key)) {
      known.set(key, make(key));
    }
    return known.get(key)!;
  };
}
