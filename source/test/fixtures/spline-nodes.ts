/**
 * The node values a published coefficient plane's cubic B-spline passes through (grid rows with `spline`): the [1 4 1]/6 stencil
 * along each axis, its taps folded past the ends as `fp_grid_at` folds them (a half-sample mirror, or periodic for
 * wrap). `at` maps a node index to the plane's word, which a multi-plane block or interleaved components offset.
 */
export function splineNodes(
  published: ArrayLike<number>,
  at: (node: number) => number,
  nx: number,
  ny: number,
  wrap = false,
): Float64Array {
  const fold = (p: number, n: number) =>
      wrap ? ((p % n) + n) % n : p < 0 ? -1 - p : p >= n ? 2 * n - 1 - p : p,
    stencil = [1, 4, 1];
  return Float64Array.from({ length: nx * ny }, (_, k) => {
    const [i, j] = [k % nx, Math.floor(k / nx)];
    let sum = 0;
    for (let b = -1; b <= 1; b++) {
      for (let a = -1; a <= 1; a++) {
        sum += (stencil[a + 1] * stencil[b + 1] * published[at(fold(i + a, nx) + nx * fold(j + b, ny))]) / 36;
      }
    }
    return sum;
  });
}
