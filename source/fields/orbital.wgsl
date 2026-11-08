// Exploratory port of source/fields/orbital-glsl.ts; no entry point/resources.
// Normalized Z=1, nonrelativistic spinless single electron, fixed point nucleus.
// Right-handed mathematical XYZ, z quantization; p in Bohr radii. No screen flip.
// Complex amplitude (re,im) has units a0^-3/2; density has units a0^-3.
// A 2D slice samples 3D volume density: no 2D renormalization or projection.
// Caller owns slice/orientation pullback, coefficients, and time in atomic units.
// Sum coherent amplitudes before density; density addition is a separate mode.
// Finite ordinary coordinates/phases only; no extreme-numerics guarantee.
// Admit integer 1<=n<=4, 0<=l<n, -l<=m<=l on host before dispatch.
// Invalid amplitude inputs return a NaN marker, NOT a portable GPU rejection
// guarantee: WGSL permits non-finite arithmetic assumptions. Host rejection is
// mandatory; do not use the marker as a device-side validity protocol.
// Condon–Shortley: Y(l,-m)=(-1)^m*conj(Y(l,m)).
// Reviewed reference correction: radial R is DLMF 18.39.37 (not rR in .34).
// Angular convention: DLMF 14.30.1/.6.
fn ho_multiply(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x);
}
fn ho_density(psi: vec2<f32>) -> f32 { return dot(psi, psi); }
// WGSL bounds sin/cos error only on [-pi, pi]: reduce first. Normalize to preserve
// stationary density despite approximate sin/cos norm.
fn ho_phase(radians: f32) -> vec2<f32> {
  let r = radians - 6.283185307179586 * round(radians * 0.15915494309189535);
  return normalize(vec2<f32>(cos(r), sin(r)));
}
// Caller applies ho_phase(-ho_energy(n)*timeAtomic).
fn ho_energy(n: i32) -> f32 { return -0.5 / f32(n*n); }

// r^l Y_l^m in Cartesian form; no polar/azimuth singularity at axes/origin.
// Internal basis helper: caller must supply 0<=l<=3 and |m|<=l.
fn ho_solidHarmonic(p: vec3<f32>, l: i32, m: i32) -> vec2<f32> {
  const pi = 3.141592653589793;
  let r2 = dot(p,p);
  let z2 = p.z*p.z;
  let xy = p.xy;
  let square = ho_multiply(xy,xy);
  var value: vec2<f32>;
  let k = abs(m);
  if (l == 0) { value = vec2<f32>(1.0 / sqrt(4.0*pi), 0.0); }
  else if (l == 1) {
    if (k == 0) { value = vec2<f32>(sqrt(3.0/(4.0*pi))*p.z, 0.0); }
    else { value = -sqrt(3.0/(8.0*pi))*xy; }
  } else if (l == 2) {
    if (k == 0) { value = vec2<f32>(sqrt(5.0/(16.0*pi))*(3.0*z2-r2), 0.0); }
    else if (k == 1) { value = -sqrt(15.0/(8.0*pi))*p.z*xy; }
    else { value = sqrt(15.0/(32.0*pi))*square; }
  } else {
    if (k == 0) { value = vec2<f32>(sqrt(7.0/(16.0*pi))*p.z*(5.0*z2-3.0*r2), 0.0); }
    else if (k == 1) { value = -sqrt(21.0/(64.0*pi))*(5.0*z2-r2)*xy; }
    else if (k == 2) { value = sqrt(105.0/(32.0*pi))*p.z*square; }
    else { value = -sqrt(35.0/(64.0*pi))*ho_multiply(square,xy); }
  }
  if (m < 0) { value = select(-1.0, 1.0, k % 2 == 0)*vec2<f32>(value.x,-value.y); }
  return value;
}
// Internal helper: degree 0..3, alpha=2*l+1.
fn ho_laguerre(degree: i32, alpha: i32, x: f32) -> f32 {
  if (degree == 0) { return 1.0; }
  var previous = 1.0;
  var value = 1.0+f32(alpha)-x;
  for (var k: i32 = 1; k < 3; k++) {
    if (k >= degree) { break; }
    let next = ((f32(2*k+alpha+1)-x)*value-f32(k+alpha)*previous)/f32(k+1);
    previous = value;
    value = next;
  }
  return value;
}
fn ho_amplitude(p: vec3<f32>, n: i32, l: i32, m: i32) -> vec2<f32> {
  if (n < 1 || n > 4 || l < 0 || l >= n || m < -l || m > l) {
    // A constant-expression NaN is rejected by WGSL; retain the source marker
    // as a runtime bitcast. Host admission remains mandatory.
    var invalidBits = 0x7fc00000u;
    return vec2<f32>(bitcast<f32>(invalidBits));
  }
  // Function-local var permits runtime indexing across WGSL implementations.
  var factorial = array<f32, 8>(1.0,1.0,2.0,6.0,24.0,120.0,720.0,5040.0);
  let scale = 2.0/f32(n);
  let normalization = sqrt(scale*scale*scale*factorial[n-l-1]/(f32(2*n)*factorial[n+l]));
  var scalePower = 1.0;
  for (var k: i32 = 0; k < 3; k++) { if (k >= l) { break; } scalePower *= scale; }
  let radius = length(p);
  let radial = normalization*scalePower*exp(-radius/f32(n))*ho_laguerre(n-l-1,2*l+1,scale*radius);
  return radial*ho_solidHarmonic(p,l,m);
}
