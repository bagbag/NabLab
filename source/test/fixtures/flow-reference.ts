/** Test-only Number reference, ported from the accepted Flow experiment's core.js
 * (flow report, 2026-11-02). Seeded gradient noise (curl kernel) and four prescribed velocity
 * equations are retained; the consumer maps an isotropic [-1,1]^2 local chart.
 * No production module imports this reference.
 */
import { createNoiseEvaluator } from '../../field';

export type ReferencePoint = Readonly<{ x: number; y: number }>;
export type ReferenceVelocity = Readonly<{
  kernel: 'uniform' | 'vortex' | 'dipole' | 'curl' | 'point-vortex' | 'doublet';
  strength: number;
  scale: number;
  seed: number;
}>;
// Retuned once so the median curl speed equals the former value-noise kernel's (gain 0.48; see the test).
export const CURL_GAIN = 0.44;
const gradients = createNoiseEvaluator(1).gradient;
// ni_gradient's xy part on the z = seed plane, through the production CPU twin.
function gradientXY(ix: number, iy: number, seed: number): [number, number] {
  const packed = gradients(ix, iy, seed),
    a = packed & 1 ? -1 : 1,
    b = packed & 2 ? -1 : 1;
  const axis = packed >>> 2;
  return axis === 0 ? [0, a] : axis === 1 ? [a, 0] : [a, b];
}
/** Seeded 2D gradient noise: value and analytic derivative. */
export function referenceNoise(
  x: number,
  y: number,
  seed: number,
): Readonly<{ value: number; dx: number; dy: number }> {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    tx = x - ix,
    ty = y - iy;
  const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const derivative = (t: number) => 30 * t * t * (t - 1) * (t - 1);
  const wx = [1 - smooth(tx), smooth(tx)],
    wy = [1 - smooth(ty), smooth(ty)],
    dwx = [-derivative(tx), derivative(tx)],
    dwy = [-derivative(ty), derivative(ty)];
  let value = 0,
    dx = 0,
    dy = 0;
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 2; i++) {
      const [gx, gy] = gradientXY(ix + i, iy + j, seed),
        corner = gx * (tx - i) + gy * (ty - j);
      value += corner * wx[i] * wy[j];
      dx += (gx * wx[i] + corner * dwx[i]) * wy[j];
      dy += (gy * wy[j] + corner * dwy[j]) * wx[i];
    }
  }
  return { value, dx, dy };
}
export function referenceVelocity(x: number, y: number, config: ReferenceVelocity): ReferencePoint {
  const k = config.strength,
    scale = config.scale;
  x /= scale;
  y /= scale;
  switch (config.kernel) {
    case 'uniform':
      return { x: k, y: 0 };
    case 'vortex': {
      const r = Math.sqrt(x * x + y * y + 0.04);
      return { x: (-k * y) / r, y: (k * x) / r };
    }
    case 'dipole': {
      let vx = 0,
        vy = 0;
      for (const [a, sign] of [
        [-0.6, 1],
        [0.6, -1],
      ]) {
        const xx = x - a,
          radius = Math.pow(xx * xx + y * y + 0.08, 1.5);
        vx += (sign * xx) / radius;
        vy += (sign * y) / radius;
      }
      return { x: 0.15 * k * vx, y: 0.15 * k * vy };
    }
    case 'point-vortex': {
      const radiusSquared = x * x + y * y;
      return radiusSquared <= 1
        ? { x: -k * y, y: k * x }
        : { x: (-k * y) / radiusSquared, y: (k * x) / radiusSquared };
    }
    case 'doublet': {
      const radiusSquared = x * x + y * y;
      return radiusSquared <= 1
        ? { x: k * (x * x + 3 * y * y - 2), y: -2 * k * x * y }
        : {
            x: (k * (y * y - x * x)) / (radiusSquared * radiusSquared),
            y: (-2 * k * x * y) / (radiusSquared * radiusSquared),
          };
    }
    case 'curl': {
      const noise = referenceNoise(x * 1.5 + 7.23, y * 1.5 - 3.17, config.seed);
      return { x: (k * CURL_GAIN * noise.dy) / scale, y: (-k * CURL_GAIN * noise.dx) / scale };
    }
  }
}
