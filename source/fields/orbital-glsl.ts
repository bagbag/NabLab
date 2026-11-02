/** Kernel admission only; this is not an authored orbital/document schema. */
export function validateOrbitalQuantumNumbers(n:number, l:number, m:number):void {
  if (![n,l,m].every(Number.isInteger) || n < 1 || n > 4 || l < 0 || l >= n || m < -l || m > l) {
    throw Error('Hydrogen orbital requires integer 1<=n<=4, 0<=l<n and -l<=m<=l');
  }
}

/** GLSL ES 3.00, caller-supplied highp float/int.
 * Normalized Z=1, nonrelativistic single electron, fixed point nucleus; no spin.
 * p is a right-handed mathematical XYZ position in Bohr radii (z quantization axis).
 * Return units: a0^-3/2; dot(psi,psi) is volume density a0^-3, even on a 2D slice.
 * Condon–Shortley convention: Y(l,-m)=(-1)^m*conj(Y(l,m)).
 * Caller applies slice/orientation pullback; no screen-y flip or slice normalization here.
 * n/l/m and complex coefficients may be uniforms. Invalid quantum numbers yield NaN.
 * Bounded practical coordinates/times are tested; no extreme-magnitude precision promise.
 * Sources: https://dlmf.nist.gov/18.39#E34 and https://dlmf.nist.gov/14.30
 */
export const orbitalGlsl = `
vec2 ho_multiply(vec2 a, vec2 b) {
  return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x);
}
float ho_density(vec2 psi) { return dot(psi, psi); }
// Unit phase cannot change density; GPU sin/cos approximations need not lie on the unit circle.
vec2 ho_phase(float radians) { return normalize(vec2(cos(radians), sin(radians))); }
float ho_energy(int n) { return -.5 / float(n*n); }

// r^l Y_l^m in Cartesian form: no azimuth/polar singularity at the origin or axes.
vec2 ho_solidHarmonic(vec3 p, int l, int m) {
  const float pi = 3.141592653589793;
  float r2 = dot(p,p), z2 = p.z*p.z;
  vec2 xy = p.xy;
  vec2 square = ho_multiply(xy,xy);
  vec2 value;
  int k = abs(m);
  if (l == 0) value = vec2(1. / sqrt(4.*pi), 0.);
  else if (l == 1) {
    if (k == 0) value = vec2(sqrt(3./(4.*pi))*p.z, 0.);
    else value = -sqrt(3./(8.*pi))*xy;
  } else if (l == 2) {
    if (k == 0) value = vec2(sqrt(5./(16.*pi))*(3.*z2-r2), 0.);
    else if (k == 1) value = -sqrt(15./(8.*pi))*p.z*xy;
    else value = sqrt(15./(32.*pi))*square;
  } else {
    if (k == 0) value = vec2(sqrt(7./(16.*pi))*p.z*(5.*z2-3.*r2), 0.);
    else if (k == 1) value = -sqrt(21./(64.*pi))*(5.*z2-r2)*xy;
    else if (k == 2) value = sqrt(105./(32.*pi))*p.z*square;
    else value = -sqrt(35./(64.*pi))*ho_multiply(square,xy);
  }
  if (m < 0) value = (k % 2 == 0 ? 1. : -1.)*vec2(value.x,-value.y);
  return value;
}
float ho_laguerre(int degree, int alpha, float x) {
  if (degree == 0) return 1.;
  float previous = 1., value = 1.+float(alpha)-x;
  for (int k=1; k<3; k++) {
    if (k >= degree) break;
    float next = ((float(2*k+alpha+1)-x)*value-float(k+alpha)*previous)/float(k+1);
    previous = value;
    value = next;
  }
  return value;
}
vec2 ho_amplitude(vec3 p, int n, int l, int m) {
  if (n < 1 || n > 4 || l < 0 || l >= n || m < -l || m > l) {
    return vec2(uintBitsToFloat(0x7fc00000u));
  }
  const float factorial[8] = float[8](1.,1.,2.,6.,24.,120.,720.,5040.);
  float scale = 2./float(n);
  float normalization = sqrt(scale*scale*scale*factorial[n-l-1]/(float(2*n)*factorial[n+l]));
  float scalePower = 1.;
  for (int k=0; k<3; k++) { if (k >= l) break; scalePower *= scale; }
  float radius = length(p);
  float radial = normalization*scalePower*exp(-radius/float(n))*ho_laguerre(n-l-1,2*l+1,scale*radius);
  return radial*ho_solidHarmonic(p,l,m);
}
`;
