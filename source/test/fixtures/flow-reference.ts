/** Test-only Number reference, ported from the accepted Flow experiment's core.js
 * (flow report, 2026-11-02). Value noise/derivatives and four prescribed velocity
 * equations are retained; the consumer maps an isotropic [-1,1]^2 local chart.
 * No production module imports this reference.
 */
export type ReferencePoint = Readonly<{ x: number; y: number }>;
export type ReferenceVelocity = Readonly<{
  kernel: 'uniform' | 'vortex' | 'dipole' | 'curl';
  strength: number;
  scale: number;
  seed: number;
}>;
function lattice(x: number, y: number, seed: number): number {
  let hash = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ (seed >>> 0);
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
  return (((hash ^ (hash >>> 16)) >>> 0) / 4294967295) * 2 - 1;
}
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
  const u = smooth(tx),
    v = smooth(ty);
  const a = lattice(ix, iy, seed),
    b = lattice(ix + 1, iy, seed),
    c = lattice(ix, iy + 1, seed),
    d = lattice(ix + 1, iy + 1, seed);
  return {
    value: (1 - v) * (a + (b - a) * u) + v * (c + (d - c) * u),
    dx: derivative(tx) * ((b - a) * (1 - v) + (d - c) * v),
    dy: derivative(ty) * ((c - a) * (1 - u) + (d - b) * u),
  };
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
    case 'curl': {
      const noise = referenceNoise(x * 1.5 + 7.23, y * 1.5 - 3.17, config.seed);
      return { x: (k * 0.48 * noise.dy) / scale, y: (-k * 0.48 * noise.dx) / scale };
    }
  }
}
export function referenceRk4(p: ReferencePoint, dt: number, config: ReferenceVelocity): ReferencePoint {
  const a = referenceVelocity(p.x, p.y, config);
  const b = referenceVelocity(p.x + (a.x * dt) / 2, p.y + (a.y * dt) / 2, config);
  const c = referenceVelocity(p.x + (b.x * dt) / 2, p.y + (b.y * dt) / 2, config);
  const d = referenceVelocity(p.x + c.x * dt, p.y + c.y * dt, config);
  return {
    x: p.x + (dt * (a.x + 2 * b.x + 2 * c.x + d.x)) / 6,
    y: p.y + (dt * (a.y + 2 * b.y + 2 * c.y + d.y)) / 6,
  };
}
