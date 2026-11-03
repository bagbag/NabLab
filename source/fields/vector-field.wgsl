// Prescribed analytic velocity, not a fluid solver or observation-grid lookup.
// Compose after native/native-influence.wgsl (read-only dependency): ni_fade,
// ni_lattice. No module loader, uniforms, bindings, entry point or renderer.
// Coordinates: world [0,1]^2 x-right/y-down; local [-1,1]^2 x-right/y-up.
// World velocities are normalized world units / scene second.
// Caller validates kernel 0..3, strength 0..3, scale .25..2.5, u32 seed.
// Kernels extend outside the square for RK stages; boundary policy is external.
// The accepted seeded VALUE noise is stationary: there is no noise clock input.

fn fv_hash(input: u32) -> u32 {
  let h = (input ^ (input >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}
fn fv_lattice(cell: vec2<f32>, seed: u32) -> f32 {
  // Integer-valued cell coordinates. Reuse native's signed wrapping conversion,
  // but keep the distinct accepted value-noise hash and signed lattice weights.
  let h = (ni_lattice(cell.x)*374761393u) ^ (ni_lattice(cell.y)*668265263u) ^ seed;
  return f32(fv_hash(h)) / 4294967295.0 * 2.0 - 1.0;
}
// Returns (value, d/dx, d/dy) in the noise input chart; no finite differences.
fn fv_noiseValueGradient(p: vec2<f32>, seed: u32) -> vec3<f32> {
  let cell = floor(p);
  let t = p-cell;
  let u = vec2<f32>(ni_fade(t.x),ni_fade(t.y));
  let d = 30.0*t*t*(t-vec2<f32>(1.0))*(t-vec2<f32>(1.0));
  let a = fv_lattice(cell,seed);
  let b = fv_lattice(cell+vec2<f32>(1.0,0.0),seed);
  let c = fv_lattice(cell+vec2<f32>(0.0,1.0),seed);
  let e = fv_lattice(cell+vec2<f32>(1.0,1.0),seed);
  let value = (1.0-u.y)*(a+(b-a)*u.x) + u.y*(c+(e-c)*u.x);
  let derivative = d*vec2<f32>((b-a)*(1.0-u.y)+(e-c)*u.y,(c-a)*(1.0-u.x)+(e-b)*u.x);
  return vec3<f32>(value,derivative);
}
fn fv_noiseDerivative(p: vec2<f32>, seed: u32) -> vec2<f32> {
  return fv_noiseValueGradient(p,seed).yz;
}
fn fv_worldToLocal(world: vec2<f32>) -> vec2<f32> {
  return vec2<f32>((world.x-0.5)*2.0,(0.5-world.y)*2.0);
}
fn fv_localToWorld(local: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(local.x*0.5+0.5,0.5-local.y*0.5);
}
fn fv_localVelocityToWorld(localVelocity: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(localVelocity.x*0.5,-localVelocity.y*0.5);
}
// Local-coordinate units / scene second. Scale changes the input chart, not
// observation resolution. The curl's extra /scale is part of the accepted math.
fn fv_localVelocity(local: vec2<f32>, kernel: u32, strength: f32, scale: f32, seed: u32) -> vec2<f32> {
  let p = local/scale;
  if (kernel == 0u) { return vec2<f32>(strength,0.0); }
  if (kernel == 1u) { return strength*vec2<f32>(-p.y,p.x)/sqrt(dot(p,p)+0.04); }
  if (kernel == 2u) {
    var v = vec2<f32>(0.0);
    for (var i = 0u; i < 2u; i++) {
      let signValue = select(-1.0,1.0,i == 0u);
      let q = p-vec2<f32>(select(0.6,-0.6,i == 0u),0.0);
      let r = dot(q,q)+0.08;
      v += signValue*q/(r*sqrt(r));
    }
    return v*(0.15*strength);
  }
  let derivative = fv_noiseDerivative(p*1.5+vec2<f32>(7.23,-3.17),seed);
  return strength*0.48*vec2<f32>(derivative.y,-derivative.x)/scale;
}
fn fv_velocity(world: vec2<f32>, kernel: u32, strength: f32, scale: f32, seed: u32) -> vec2<f32> {
  return fv_localVelocityToWorld(fv_localVelocity(fv_worldToLocal(world),kernel,strength,scale,seed));
}
// One externally scheduled RK4 substep; no state, dt policy or boundary handling.
fn fv_rk4(world: vec2<f32>, dt: f32, kernel: u32, strength: f32, scale: f32, seed: u32) -> vec2<f32> {
  let a = fv_velocity(world,kernel,strength,scale,seed);
  let b = fv_velocity(world+a*dt*0.5,kernel,strength,scale,seed);
  let c = fv_velocity(world+b*dt*0.5,kernel,strength,scale,seed);
  let d = fv_velocity(world+c*dt,kernel,strength,scale,seed);
  return world+dt*(a+2.0*b+2.0*c+d)/6.0;
}
