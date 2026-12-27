// Candidate scalar influences (formerly a GLSL library).
// Local p is already inverse-transformed, x right / y down. Raw output only:
// caller owns gain/offset, reduction, validation and any post-modifier limits.
// All entries share (p, clock, softness). Unused arguments intentionally remain.
// Supply finite practical Float32 inputs and positive softness (caller default .12).
// The four *Wave/wave entries and vortex take preparedWavePhase = f32(sceneTime % (2*Math.PI)),
// prepared in host double precision once per frame. Noise/fractal take raw sceneTime.
// No bindings, entry points, resource ownership, imports or library dependency.

fn ni_logistic(d: f32, softness: f32) -> f32 {
  return 1.0 / (1.0 + exp(d / softness));
}

// Preserve the accepted degree-13/12 polynomial instead of assuming native GPU
// trig meets the narrow-outline regression tolerance. GPU parity is still a gate.
fn ni_sincos(angle: f32) -> vec2<f32> {
  const pi: f32 = 3.141592653589793;
  const tau: f32 = 6.283185307179586;
  var x = angle - round(angle / tau) * tau;
  var signCos = 1.0;
  if (x > pi / 2.0) { x = pi - x; signCos = -1.0; }
  else if (x < -pi / 2.0) { x = -pi - x; signCos = -1.0; }
  let q = x * x;
  let s = x*(1.0+q*(-1.0/6.0+q*(1.0/120.0+q*(-1.0/5040.0+q*(1.0/362880.0+q*(-1.0/39916800.0+q/6227020800.0))))));
  let c = 1.0+q*(-1.0/2.0+q*(1.0/24.0+q*(-1.0/720.0+q*(1.0/40320.0+q*(-1.0/3628800.0+q/479001600.0)))));
  return vec2<f32>(s, signCos*c);
}
fn ni_sin(angle: f32) -> f32 { return ni_sincos(angle).x; }
fn ni_cos(angle: f32) -> f32 { return ni_sincos(angle).y; }

fn ni_fade(v: f32) -> f32 { return v*v*v*(10.0 + v*(6.0*v - 15.0)); }
fn ni_lattice(v: f32) -> u32 {
  // Magnitude conversion followed by unsigned negation retains negative cells.
  // WGSL % keeps the dividend sign; this operand is nonnegative.
  let magnitude = u32(abs(v) % 4294967296.0);
  return select(magnitude, 0u - magnitude, v < 0.0);
}
fn ni_gradient(cell: vec3<u32>) -> vec3<f32> {
  // Wrapping u32 arithmetic matches Math.imul / >>> in the CPU owner.
  var h = (cell.x*0x1f123bb5u) ^ (cell.y*0x5f356495u) ^ (cell.z*0x6c8e9cf5u);
  h = (h ^ (h >> 16u))*0x45d9f3bu;
  h = h ^ (h >> 16u);
  let axis = h % 3u;
  let a = select(1.0, -1.0, (h & 1u) != 0u);
  let b = select(1.0, -1.0, (h & 2u) != 0u);
  if (axis == 0u) { return vec3<f32>(0.0, a, b); }
  if (axis == 1u) { return vec3<f32>(a, 0.0, b); }
  return vec3<f32>(a, b, 0.0);
}
fn ni_noiseCell(p: vec3<f32>) -> f32 {
  let cell = floor(p);
  let f = p - cell;
  let lattice = vec3<u32>(ni_lattice(cell.x), ni_lattice(cell.y), ni_lattice(cell.z));
  let u = ni_fade(f.x);
  let v = ni_fade(f.y);
  let w = ni_fade(f.z);
  var sum = 0.0;
  for (var y = 0u; y < 2u; y++) {
    for (var x = 0u; x < 2u; x++) {
      let offset = vec2<f32>(f32(x), f32(y));
      let cornerCell = lattice + vec3<u32>(x, y, 0u);
      let a = ni_gradient(cornerCell);
      let b = ni_gradient(cornerCell + vec3<u32>(0u, 0u, 1u));
      let xy = a.xy*(1.0-w) + b.xy*w;
      let z = a.z*f.z*(1.0-w) + b.z*(f.z-1.0)*w;
      let corner = dot(xy, f.xy-offset) + z;
      sum += corner*select(u, 1.0-u, x == 0u)*select(v, 1.0-v, y == 0u);
    }
  }
  return sum;
}
// Fixed rotation (0.6 rad about x, then 0.4 rad about y) that takes the time axis off every lattice axis, so a
// scene second never slices through the lattice points where gradient noise is zero (a 12% contrast dip every
// 5 s otherwise). CPU twin: coherentNoise in field.ts.
fn ni_noiseAxes(v: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    dot(v, vec3<f32>(0.9210609940028851, 0.219882135986551, 0.3214008270064177)),
    dot(v, vec3<f32>(0.0, 0.8253356149096783, -0.5646424733950354)),
    dot(v, vec3<f32>(-0.3894183423086505, 0.5200701578014789, 0.7601844418546907)));
}
fn ni_coherent(p: vec2<f32>, sceneTime: f32, octaves: u32) -> f32 {
  // Unlike GLSL mod, WGSL remainder already has JavaScript's dividend sign.
  var q = ni_noiseAxes(vec3<f32>(p, sceneTime*0.2)) % vec3<f32>(4294967296.0);
  var sum = 0.0;
  var amplitude = 1.0;
  var normalization = 0.0;
  for (var octave = 0u; octave < octaves; octave++) {
    sum += amplitude*ni_noiseCell(q);
    normalization += amplitude;
    q *= 2.0;
    amplitude *= 0.5;
  }
  return 0.5 + sum/(4.0*normalization);
}

fn ni_blob(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  return exp(-dot(p,p));
}
fn ni_ellipse(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  return exp(-(4.0*p.x*p.x+p.y*p.y));
}
fn ni_ring(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  let d = length(p)-1.0;
  return exp(-8.0*d*d);
}
fn ni_square(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  let q = p*p;
  return exp(-dot(q,q));
}
fn ni_diamond(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  let d = abs(p.x)+abs(p.y);
  return exp(-d*d);
}
fn ni_ripple(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  let envelope = exp(-dot(p,p)/2.0);
  if (envelope == 0.0) { return 0.0; }
  return envelope*(1.0+ni_cos(8.0*length(p)))/2.0;
}
fn ni_cone(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  return ni_logistic(length(p)-0.5, softness);
}
fn ni_heart(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  let scale = max(1.0, max(abs(p.x),abs(p.y)));
  let n = vec2<f32>(p.x,-p.y)/scale;
  let inverse = 1.0/scale;
  let root = pow(abs(p.x),1.0/3.0);
  let cusp = root*root/scale;
  let residual = dot(n,n)-inverse*inverse-cusp*n.y;
  return ni_logistic(residual/(length(n)+inverse)*scale, softness);
}
fn ni_bat(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  let outline = array<vec2<f32>,28>(
    vec2<f32>(0,-0.3),vec2<f32>(0.16,-0.65),vec2<f32>(0.24,-0.22),vec2<f32>(0.45,-0.22),
    vec2<f32>(0.75,-0.45),vec2<f32>(1.1,-0.5),vec2<f32>(1.5,-0.3),vec2<f32>(1.2,0),
    vec2<f32>(1.03,-0.05),vec2<f32>(0.96,0.18),vec2<f32>(0.75,0.03),vec2<f32>(0.62,0.34),
    vec2<f32>(0.4,0.16),vec2<f32>(0.2,0.45),vec2<f32>(0,0.72),vec2<f32>(-0.2,0.45),
    vec2<f32>(-0.4,0.16),vec2<f32>(-0.62,0.34),vec2<f32>(-0.75,0.03),vec2<f32>(-0.96,0.18),
    vec2<f32>(-1.03,-0.05),vec2<f32>(-1.2,0),vec2<f32>(-1.5,-0.3),vec2<f32>(-1.1,-0.5),
    vec2<f32>(-0.75,-0.45),vec2<f32>(-0.45,-0.22),vec2<f32>(-0.24,-0.22),vec2<f32>(-0.16,-0.65));
  var inside = false;
  // Finite sentinel exceeds every squared distance in the accepted ±32 domain.
  var squared = 3.4028234663852886e38f;
  for (var i = 0u; i < 28u; i++) {
    let a = outline[(i+27u)%28u];
    let b = outline[i];
    let d = b-a;
    let projection = clamp(dot(p-a,d)/dot(d,d),0.0,1.0);
    let delta = p-a-projection*d;
    squared = min(squared,dot(delta,delta));
    // Keep short circuit: horizontal edges never evaluate division by zero.
    if ((a.y > p.y) != (b.y > p.y)) {
      if (p.x < a.x+(p.y-a.y)*d.x/d.y) { inside = !inside; }
    }
  }
  let distance = sqrt(squared);
  return ni_logistic(select(distance,-distance,inside), softness);
}
fn ni_star(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  const pi: f32 = 3.141592653589793;
  let step = pi/5.0;
  var theta = 0.0;
  if (p.x != 0.0 || p.y != 0.0) { theta = atan2(p.y,p.x); }
  // Dividend is positive, so remainder equals the accepted GLSL mod here.
  let angle = (theta+pi/2.0+2.0*pi) % (2.0*pi);
  let sector = floor(angle/step);
  let local = angle-sector*step;
  let radiusFrom = select(0.5,1.2,(sector % 2.0) == 0.0);
  let radiusTo = select(1.2,0.5,(sector % 2.0) == 0.0);
  let boundary = radiusFrom*radiusTo*ni_sin(step)/(radiusTo*ni_sin(step-local)+radiusFrom*ni_sin(local));
  return ni_logistic(length(p)-boundary, softness);
}
fn ni_flower(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  var angle = 0.0;
  if (p.x != 0.0 || p.y != 0.0) { angle = atan2(p.y,p.x); }
  let boundary = 0.95+0.25*ni_cos(6.0*angle);
  return ni_logistic(length(p)-boundary, softness);
}
fn ni_noise(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  return ni_coherent(p,sceneTime,1u);
}
fn ni_fractal(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  return ni_coherent(p,sceneTime,3u);
}
fn ni_wave_phase(p: vec2<f32>, preparedWavePhase: f32) -> f32 {
  return 6.0*p.x-preparedWavePhase;
}
fn ni_radialWave_phase(p: vec2<f32>, preparedWavePhase: f32) -> f32 {
  return 6.0*length(p)-preparedWavePhase;
}
fn ni_reverseWave_phase(p: vec2<f32>, preparedWavePhase: f32) -> f32 {
  return -6.0*p.x-preparedWavePhase;
}
fn ni_verticalWave_phase(p: vec2<f32>, preparedWavePhase: f32) -> f32 {
  return 6.0*p.y-preparedWavePhase;
}
fn ni_wave(p: vec2<f32>, preparedWavePhase: f32, softness: f32) -> f32 {
  return 0.5+0.5*ni_sin(ni_wave_phase(p,preparedWavePhase));
}
fn ni_radialWave(p: vec2<f32>, preparedWavePhase: f32, softness: f32) -> f32 {
  return 0.5+0.5*ni_sin(ni_radialWave_phase(p,preparedWavePhase));
}
fn ni_reverseWave(p: vec2<f32>, preparedWavePhase: f32, softness: f32) -> f32 {
  return 0.5+0.5*ni_sin(ni_reverseWave_phase(p,preparedWavePhase));
}
fn ni_verticalWave(p: vec2<f32>, preparedWavePhase: f32, softness: f32) -> f32 {
  return 0.5+0.5*ni_sin(ni_verticalWave_phase(p,preparedWavePhase));
}
fn ni_sink(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  return 1.0/(1.0+dot(p,p)/0.12);
}
// Takes preparedWavePhase like the waves; time enters only as -t, so the wrapped clock is exact.
fn ni_vortex(p: vec2<f32>, preparedWavePhase: f32, softness: f32) -> f32 {
  let envelope = exp(-dot(p,p));
  if (envelope == 0.0) { return 0.0; }
  var angle = 0.0;
  if (p.x != 0.0 || p.y != 0.0) { angle = atan2(p.y,p.x); }
  return envelope*(0.35+0.65*ni_cos(3.0*angle+6.0*length(p)-preparedWavePhase));
}
fn ni_wall(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  // Sways by 0.25*sin(0.2*t) about its aimed angle; keep in step with wallWobble in field.ts.
  let dir = ni_sincos(0.25*ni_sin(0.2*sceneTime));
  let axis = vec2<f32>(dir.y,dir.x);
  let d = p-axis*clamp(dot(p,axis),-2.2,2.2);
  return exp(-dot(d,d)/0.1225);
}
// Flux function of a wire: 1 - ln(r/eps) softened as r^2+eps^2, eps^2 = 0.12. Keep in step with field.ts.
fn ni_wire(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  return 1.0-0.5*log(1.0+dot(p,p)/0.12);
}
// Flux function of a 2D dipole, m along local +x, extremes +-1 at (0, +-eps). Keep in step with field.ts.
fn ni_dipole(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  return 2.0*sqrt(0.12)*p.y/(dot(p,p)+0.12);
}
// Mass well: Newtonian potential times G = 0.02, Gadget-2 cubic spline softening with support = softness, exactly
// -0.02/r beyond it. Keep in step with field.ts (gravityConstant, splineForceKernel).
fn ni_well(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  let u = length(p)/softness;
  let u2 = u*u;
  var w = -1.0/max(u,1.0);
  if (u < 0.5) {
    w = (16.0/3.0)*u2-(48.0/5.0)*u2*u2+(32.0/5.0)*u2*u2*u-14.0/5.0;
  } else if (u < 1.0) {
    w = 1.0/(15.0*u)+(32.0/3.0)*u2-16.0*u2*u+(48.0/5.0)*u2*u2-(32.0/15.0)*u2*u2*u-16.0/5.0;
  }
  return 0.02*w/softness;
}
// Point charge: the mass well upside down. Keep in step with field.ts.
fn ni_charge(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  return -ni_well(p,sceneTime,softness);
}
fn ni_noiseBlob(p: vec2<f32>, sceneTime: f32, softness: f32) -> f32 {
  let envelope = exp(-dot(p,p));
  if (envelope == 0.0) { return 0.0; }
  return envelope*(0.2+0.8*ni_coherent(3.0*p+vec2<f32>(0.3,0.17)*sceneTime,sceneTime,2u));
}
