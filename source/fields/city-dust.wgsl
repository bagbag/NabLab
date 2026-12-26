// The dust in the air round the pieces: carried by an incompressible flow that the pieces drag along. `air` holds the
// flow, the dust, and how much of the sky's light comes down through the dust.
struct Air { dt: f32, offset: u32, nodes: vec2u, scale: f32, ground: f32, pad: vec2f, }
@group(0) @binding(0) var<uniform> air: Air;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var to: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var<storage, read_write> stirred: array<i32>;
@group(0) @binding(4) var<storage, read_write> press: array<vec2f>;
@group(0) @binding(5) var smooth_clamp: sampler;
// Fallen pieces: how much of the place they fill, and how much of that is brick.
@group(0) @binding(6) var heap: texture_storage_2d<rgba16float, write>;
@group(1) @binding(0) var<storage, read_write> outputs: array<f32>;

fn at(c: vec2i) -> i32 { return c.y * DUST.x + c.x; }
fn flow(c: vec2i) -> vec2f { return textureLoad(source, clamp(c, vec2i(0), DUST - 1), 0).xy; }
fn curl(c: vec2i) -> f32 {
  return 0.5 * (flow(c + vec2i(1, 0)).y - flow(c - vec2i(1, 0)).y - flow(c + vec2i(0, 1)).x + flow(c - vec2i(0, 1)).x);
}
fn spline(f: f32) -> vec4f {
  let g = 1.0 - f;
  return vec4f(g * g * g, 3.0 * f * f * f - 6.0 * f * f + 4.0, 3.0 * g * g * g - 6.0 * g * g + 4.0, f * f * f) / 6.0;
}

@compute @workgroup_size(8, 8)
fn dust_carry(@builtin(global_invocation_id) id: vec3u) {
  let c = vec2i(id.xy);
  if (any(c >= DUST)) { return; }
  let size = vec2f(DUST);
  let here = textureLoad(source, c, 0);
  // Where the air came from, by the speed halfway there.
  let half_way = textureSampleLevel(source, smooth_clamp, (vec2f(c) + 0.5 - 0.5 * here.xy * air.dt / DUST_CELL) / size, 0.0).xy;
  let back = vec2f(c) + 0.5 - half_way * air.dt / DUST_CELL;
  var next = textureSampleLevel(source, smooth_clamp, back / size, 0.0);
  // The dust itself sinks through the air.
  next.z = textureSampleLevel(source, smooth_clamp, (back + vec2f(0.0, 0.35 * air.dt / DUST_CELL)) / size, 0.0).z;
  // Outside the picture the air is still and clean: flow let back in through an open side would drive itself.
  if (back.x < 0.0 || back.x > size.x || back.y > size.y) { next = vec4f(0.0, 0.0, 0.0, next.w); }
  // What the pieces stirred, on cells twice as wide, spread softly over two metres.
  let p = (vec2f(c) + 0.5) * DUST_CELL / STIR_CELL - 0.5;
  let corner = floor(p);
  let wx = spline(p.x - corner.x);
  let wy = spline(p.y - corner.y);
  var felt = vec4f(0.0);
  var fallen = vec2f(0.0);
  for (var k = 0; k < 16; k++) {
    let q = clamp(vec2i(corner) + vec2i(k & 3, k >> 2u) - 1, vec2i(0), STIR - 1);
    let slot = 6 * (q.y * STIR.x + q.x);
    let share = wx[k & 3] * wy[k >> 2u] / 1024.0;
    fallen += share * vec2f(f32(stirred[slot + 4]), f32(stirred[slot + 5]));
    felt += share * vec4f(f32(stirred[slot]), f32(stirred[slot + 1]), f32(stirred[slot + 2]), f32(stirred[slot + 3]));
  }
  textureStore(heap, c, vec4f(fallen, 0.0, 0.0));
  if (felt.x > 0.001) {
    next = vec4f(mix(next.xy, felt.yz / felt.x, min(felt.x, 1.0) * (1.0 - exp(-14.0 * air.dt))), next.zw);
  }
  next.z = min(next.z + 2.6 * felt.w, 9.0);
  // Small eddies, which the grid would smear out, get back some of their spin; the strong ones no more than that, or they would grow.
  let slope = 0.5 * vec2f(abs(curl(c + vec2i(1, 0))) - abs(curl(c - vec2i(1, 0))), abs(curl(c + vec2i(0, 1))) - abs(curl(c - vec2i(0, 1))));
  let way = slope / (length(slope) + 1e-3);
  next = vec4f(next.xy + 0.22 * vec2f(way.y, -way.x) * clamp(curl(c), -0.4, 0.4) * min(air.dt * 60.0, 1.0), next.zw);
  // Dusty air is heavy: it falls and runs out along the street.
  next.y -= 2.2 * min(next.z, 4.0) * air.dt;
  next = vec4f(next.xy * exp(-air.dt * 0.5), next.z * exp(-air.dt * 0.03), next.w);
  textureStore(to, c, next);
}

@compute @workgroup_size(8, 8)
fn dust_gap(@builtin(global_invocation_id) id: vec3u) {
  let c = vec2i(id.xy);
  if (any(c >= DUST)) { return; }
  // The ground sends back what comes down.
  let below = select(flow(c - vec2i(0, 1)).y, -flow(c).y, c.y == 0);
  press[at(c)].y = 0.5 * (flow(c + vec2i(1, 0)).x - flow(c - vec2i(1, 0)).x + flow(c + vec2i(0, 1)).y - below);
}

fn held(c: vec2i, own: f32) -> f32 {
  if (c.y < 0) { return own; }
  if (c.x < 0 || c.x >= DUST.x || c.y >= DUST.y) { return 0.0; }
  return press[at(c)].x;
}
fn relax(c: vec2i) {
  if (any(c >= DUST)) { return; }
  let own = press[at(c)];
  let around = held(c + vec2i(1, 0), own.x) + held(c - vec2i(1, 0), own.x) + held(c + vec2i(0, 1), own.x) + held(c - vec2i(0, 1), own.x);
  press[at(c)].x = mix(own.x, 0.25 * (around - own.y), 1.7);
}
@compute @workgroup_size(8, 8)
fn dust_even(@builtin(global_invocation_id) id: vec3u) { relax(vec2i(i32(2u * id.x + (id.y & 1u)), i32(id.y))); }
@compute @workgroup_size(8, 8)
fn dust_odd(@builtin(global_invocation_id) id: vec3u) { relax(vec2i(i32(2u * id.x + 1u - (id.y & 1u)), i32(id.y))); }

// Takes the pressure's push off the flow, and follows the light down each column.
@compute @workgroup_size(16)
fn dust_part(@builtin(global_invocation_id) id: vec3u) {
  let x = i32(id.x);
  if (x >= DUST.x) { return; }
  var above = 0.0;
  for (var y = DUST.y - 1; y >= 0; y--) {
    let c = vec2i(x, y);
    let v = textureLoad(source, c, 0);
    let own = press[at(c)].x;
    let push = 0.5 * vec2f(held(c + vec2i(1, 0), own) - held(c - vec2i(1, 0), own), held(c + vec2i(0, 1), own) - held(c - vec2i(0, 1), own));
    above = above * 0.985 + v.z * DUST_CELL;
    textureStore(to, c, vec4f(v.xy - push, v.z, exp(-0.16 * above)));
  }
}

@compute @workgroup_size(8, 8)
fn dust_publish(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= air.nodes)) { return; }
  let metre = vec2f((f32(id.x) + 0.5) * air.scale, (f32(air.nodes.y) - f32(id.y) - 0.5) * air.scale - air.ground);
  let uv = (metre - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(DUST));
  outputs[air.offset + id.y * air.nodes.x + id.x] = select(textureSampleLevel(source, smooth_clamp, uv, 0.0).z, 0.0, metre.y < 0.0);
}
