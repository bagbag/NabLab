// Prescribed analytic velocity, not a fluid solver or observation-grid lookup.
// Compose after native/native-influence.wgsl (read-only dependency): ni_fade,
// ni_lattice, ni_gradient. No module loader, uniforms, bindings, entry point or renderer.
// Coordinates: world [0,1]^2 x-right/y-down; local [-1,1]^2 x-right/y-up.
// World velocities are normalized world units / scene second.
// Caller validates kernel 0..5, family-specific strength, scale .25..2.5, u32 seed.
// Kernels extend analytically outside the square, so ribbons read them across the whole window.
// The seeded gradient noise is stationary: there is no noise clock input.

// Gradient of seeded 2D gradient noise (native's ni_gradient on the z = seed plane), analytic, no finite
// differences. Unlike value noise it is non-zero at lattice nodes, so curl ribbons do not stall on the grid.
fn fv_noiseDerivative(p: vec2<f32>, seed: u32) -> vec2<f32> {
  let cell = floor(p);
  let f = p-cell;
  let lattice = vec3<u32>(ni_lattice(cell.x),ni_lattice(cell.y),seed);
  let u = vec2<f32>(ni_fade(f.x),ni_fade(f.y));
  let du = 30.0*f*f*(f-vec2<f32>(1.0))*(f-vec2<f32>(1.0));
  var derivative = vec2<f32>(0.0);
  for (var y = 0u; y < 2u; y++) {
    for (var x = 0u; x < 2u; x++) {
      let offset = vec2<f32>(f32(x),f32(y));
      let g = ni_gradient(lattice+vec3<u32>(x,y,0u)).xy;
      let corner = dot(g,f-offset);
      let wx = select(u.x,1.0-u.x,x == 0u);
      let wy = select(u.y,1.0-u.y,y == 0u);
      let dwx = select(du.x,-du.x,x == 0u);
      let dwy = select(du.y,-du.y,y == 0u);
      derivative += vec2<f32>((g.x*wx+corner*dwx)*wy,(g.y*wy+corner*dwy)*wx);
    }
  }
  return derivative;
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
  if (kernel == 4u) {
    let radiusSquared = dot(p,p);
    if (radiusSquared <= 1.0) { return strength*vec2<f32>(-p.y,p.x); }
    return strength*vec2<f32>(-p.y,p.x)/radiusSquared;
  }
  if (kernel == 5u) {
    let radiusSquared = dot(p,p);
    if (radiusSquared <= 1.0) {
      return strength*vec2<f32>(p.x*p.x+3.0*p.y*p.y-2.0,-2.0*p.x*p.y);
    }
    return strength*vec2<f32>(p.y*p.y-p.x*p.x,-2.0*p.x*p.y)/(radiusSquared*radiusSquared);
  }
  let derivative = fv_noiseDerivative(p*1.5+vec2<f32>(7.23,-3.17),seed);
  return strength*0.44*vec2<f32>(derivative.y,-derivative.x)/scale;
}
fn fv_velocity(world: vec2<f32>, kernel: u32, strength: f32, scale: f32, seed: u32) -> vec2<f32> {
  return fv_localVelocityToWorld(fv_localVelocity(fv_worldToLocal(world),kernel,strength,scale,seed));
}
