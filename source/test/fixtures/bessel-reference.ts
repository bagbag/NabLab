// Independent f64 J0 and Y0: power series below 18, the DLMF 10.17.3 Hankel asymptotic expansion above.
// Shares nothing with the A&S fit under test (.scratch/ui-v2/phase-1/r25/research/bessel.mjs).
const euler = 0.5772156649015329;

function asymptotic(x: number): readonly [number, number] {
  let p = 0,
    q = 0,
    term = 1;
  for (let k = 0; k < 30; k++) {
    if (k > 0) {
      term *= (2 * k - 1) ** 2 / (k * 8 * x);
    }
    const sign = k % 4 < 2 ? 1 : -1;
    if (k % 2 === 0) {
      p += sign * term;
    } else {
      q -= sign * term;
    }
    if (term < 1e-17) {
      break;
    }
  }
  const w = x - Math.PI / 4,
    f = Math.sqrt(2 / (Math.PI * x));
  return [f * (p * Math.cos(w) - q * Math.sin(w)), f * (p * Math.sin(w) + q * Math.cos(w))];
}

function j0(x: number): number {
  let sum = 0,
    term = 1;
  for (let k = 0; k < 80; k++) {
    if (k > 0) {
      term *= -(x * x) / 4 / (k * k);
    }
    sum += term;
  }
  return sum;
}

/** H0⁽¹⁾(x) = J0(x) + i·Y0(x) for x > 0. */
export function hankel0Reference(x: number): readonly [number, number] {
  if (x >= 18) {
    return asymptotic(x);
  }
  let sum = 0,
    term = 1,
    harmonic = 0;
  for (let k = 1; k < 80; k++) {
    term *= -(x * x) / 4 / (k * k);
    harmonic += 1 / k;
    sum -= term * harmonic;
  }
  const j = j0(x);
  return [j, (2 / Math.PI) * ((Math.log(x / 2) + euler) * j + sum)];
}
