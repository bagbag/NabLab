export type Complex = readonly [re: number, im: number];
export const plus = (a: Complex, b: Complex): Complex => [a[0] + b[0], a[1] + b[1]],
  minus = (a: Complex, b: Complex): Complex => [a[0] - b[0], a[1] - b[1]],
  times = (a: Complex, b: Complex): Complex => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]],
  scaled = (a: Complex, by: number): Complex => [a[0] * by, a[1] * by],
  over = (a: Complex, b: Complex): Complex => {
    const size = b[0] ** 2 + b[1] ** 2;
    return [(a[0] * b[0] + a[1] * b[1]) / size, (a[1] * b[0] - a[0] * b[1]) / size];
  };

/** The square of |(m² - 1) / (m² + 2)|, by which a small ball of index m throws waves back. */
export function dielectric(index: Complex): number {
  const [a, b] = times(index, index);
  return Math.hypot(...over([a - 1, b], [a + 2, b])) ** 2;
}

/**
 * How a ball answers a flat wave: Mie's exact solution, with the recurrences of Bohren and Huffman (1983). `back` is the
 * root of the area by which it throws the wave back, with its phase, and `out` the area it takes out of the wave.
 * Lengths in one unit.
 */
export function mie(
  width: number,
  wavelength: number,
  index: Complex,
): Readonly<{ back: Complex; out: number }> {
  const k = (2 * Math.PI) / wavelength,
    x = (k * width) / 2,
    inside = scaled(index, x),
    terms = Math.ceil(x + 4 * Math.cbrt(x) + 4),
    from = Math.ceil(Math.max(terms, Math.hypot(...inside))) + 16,
    slopes: Complex[] = Array.from({ length: from + 1 }, () => [0, 0]);
  for (let n = from; n > 0; n--) {
    const at = over([n, 0], inside);
    slopes[n - 1] = minus(at, over([1, 0], plus(slopes[n], at)));
  }
  let [p0, p1, c0, c1] = [Math.cos(x), Math.sin(x), -Math.sin(x), Math.cos(x)],
    back: Complex = [0, 0],
    out = 0;
  for (let n = 1; n <= terms; n++) {
    const p = ((2 * n - 1) * p1) / x - p0,
      c = ((2 * n - 1) * c1) / x - c0,
      share = (slope: Complex): Complex => {
        const by = plus(slope, [n / x, 0]);
        return over([by[0] * p - p1, by[1] * p], minus(times(by, [p, -c]), [p1, -c1]));
      },
      a = share(over(slopes[n], index)),
      b = share(times(slopes[n], index));
    out += (2 * n + 1) * (a[0] + b[0]);
    back = plus(back, scaled(minus(a, b), (2 * n + 1) * (n % 2 ? -1 : 1)));
    [p0, p1, c0, c1] = [p1, p, c1, c];
  }
  return { back: scaled(back, Math.sqrt(Math.PI) / k), out: ((2 * Math.PI) / k ** 2) * out };
}
