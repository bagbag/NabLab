/** Test-only angular/finite-series oracle, deliberately separate from Cartesian GLSL. */
export type OrbitalPoint = readonly [number, number, number];
export type OrbitalState = readonly [number, number, number];
export function factorial(n: number): number {
  let result = 1;
  for (let k = 2; k <= n; k++) {
    result *= k;
  }
  return result;
}
function laguerre(degree: number, alpha: number, x: number): number {
  let sum = 0;
  for (let k = 0; k <= degree; k++) {
    const choose = factorial(degree + alpha) / (factorial(degree - k) * factorial(alpha + k));
    sum += (choose * (-x) ** k) / factorial(k);
  }
  return sum;
}
function associatedLegendre(l: number, m: number, cosine: number): number {
  let diagonal = 1;
  for (let k = 1; k <= m; k++) {
    diagonal *= -(2 * k - 1) * Math.sqrt(Math.max(0, 1 - cosine * cosine));
  }
  if (l === m) {
    return diagonal;
  }
  let previous = diagonal,
    value = (2 * m + 1) * cosine * diagonal;
  for (let k = m + 1; k < l; k++) {
    const next = ((2 * k + 1) * cosine * value - (k + m) * previous) / (k - m + 1);
    previous = value;
    value = next;
  }
  return value;
}
export function orbitalReference([x, y, z]: OrbitalPoint, [n, l, m]: OrbitalState): [number, number] {
  const r = Math.hypot(x, y, z),
    k = Math.abs(m),
    scale = 2 / n;
  if (r === 0 && l > 0) {
    return [0, 0];
  }
  const radial =
    Math.sqrt((scale ** 3 * factorial(n - l - 1)) / (2 * n * factorial(n + l))) *
    Math.exp(-r / n) *
    (scale * r) ** l *
    laguerre(n - l - 1, 2 * l + 1, scale * r);
  const angular =
    Math.sqrt((((2 * l + 1) / (4 * Math.PI)) * factorial(l - k)) / factorial(l + k)) *
    associatedLegendre(l, k, r === 0 ? 1 : z / r);
  const phi = Math.atan2(y, x),
    re = radial * angular * Math.cos(k * phi),
    im = radial * angular * Math.sin(k * phi);
  return m < 0 ? [(k % 2 ? -1 : 1) * re, (k % 2 ? 1 : -1) * im] : [re, im];
}
export const orbitalStates: OrbitalState[] = [];
for (let n = 1; n <= 4; n++) {
  for (let l = 0; l < n; l++) {
    for (let m = -l; m <= l; m++) {
      orbitalStates.push([n, l, m]);
    }
  }
}
