// The dust in the air round the pieces: carried by an incompressible flow that the pieces drag along. Beside the dust
// `haze` holds how much light of the sky and of the low sun on the left comes through it, and how its billows face that sun.
struct Air { dt: f32, offset: u32, nodes: vec2u, scale: f32, ground: f32, time: f32, pad: f32, }
@group(0) @binding(0) var<uniform> air: Air;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var to: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var<storage, read_write> stirred: array<i32>;
@group(0) @binding(4) var<storage, read_write> press: array<vec2f>;
@group(0) @binding(5) var smooth_clamp: sampler;
// Fallen pieces: how much of the place they fill, and how much of that is brick.
@group(0) @binding(6) var heap: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var haze: texture_2d<f32>;
@group(0) @binding(8) var haze_to: texture_storage_2d<rgba16float, write>;
// Per cell the dust on the way of four rays of light.
@group(0) @binding(9) var<storage, read_write> rays: array<f32>;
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
  // Outside the picture the air is still: flow let back in through an open side would drive itself.
  if (back.x < 0.0 || back.x > size.x || back.y > size.y) { next = vec4f(0.0); }
  // What the pieces stirred, on cells twice as wide, spread softly over two metres.
  let p = (vec2f(c) + 0.5) * DUST_CELL / STIR_CELL - 0.5;
  let corner = floor(p);
  let wx = spline(p.x - corner.x);
  let wy = spline(p.y - corner.y);
  var felt = vec3f(0.0);
  var fallen = vec2f(0.0);
  for (var k = 0; k < 16; k++) {
    let q = clamp(vec2i(corner) + vec2i(k & 3, k >> 2u) - 1, vec2i(0), STIR - 1);
    let slot = 6 * (q.y * STIR.x + q.x);
    let share = wx[k & 3] * wy[k >> 2u] / 1024.0;
    fallen += share * vec2f(f32(stirred[slot + 4]), f32(stirred[slot + 5]));
    felt += share * vec3f(f32(stirred[slot]), f32(stirred[slot + 1]), f32(stirred[slot + 2]));
  }
  textureStore(heap, c, vec4f(fallen, 0.0, 0.0));
  if (felt.x > 0.001) {
    next = vec4f(mix(next.xy, felt.yz / felt.x, min(felt.x, 1.0) * (1.0 - exp(-14.0 * air.dt))), next.zw);
  }
  // Small eddies, which the grid would smear out, get back some of their spin; the strong ones no more than that, or they would grow.
  let slope = 0.5 * vec2f(abs(curl(c + vec2i(1, 0))) - abs(curl(c - vec2i(1, 0))), abs(curl(c + vec2i(0, 1))) - abs(curl(c - vec2i(0, 1))));
  let way = slope / (length(slope) + 1e-3);
  next = vec4f(next.xy + 0.22 * vec2f(way.y, -way.x) * clamp(curl(c), -0.4, 0.4) * min(air.dt * 60.0, 1.0), next.zw);
  // Dusty air is heavy: it falls and runs out along the street.
  next.y -= 2.2 * min(textureSampleLevel(haze, smooth_clamp, (vec2f(c) + 0.5) / size, 0.0).x, 4.0) * air.dt;
  textureStore(to, c, vec4f(next.xy * exp(-air.dt * 0.5), 0.0, 0.0));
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

// Takes the pressure's push off the flow.
@compute @workgroup_size(8, 8)
fn dust_part(@builtin(global_invocation_id) id: vec3u) {
  let c = vec2i(id.xy);
  if (any(c >= DUST)) { return; }
  let own = press[at(c)].x;
  let push = 0.5 * vec2f(held(c + vec2i(1, 0), own) - held(c - vec2i(1, 0), own), held(c + vec2i(0, 1), own) - held(c - vec2i(0, 1), own));
  textureStore(to, c, vec4f(flow(c) - push, 0.0, 0.0));
}

fn hazy(c: vec2i) -> f32 { return textureLoad(haze, clamp(c, vec2i(0), DUST - 1), 0).x; }
/** The flow at a cell, without the part that swings from one cell to the next: the pressure cannot see that one. */
fn steady(p: vec2f) -> vec2f {
  var sum = vec2f(0.0);
  for (var k = 0; k < 4; k++) {
    let side = vec2f(f32(k & 1), f32(k >> 1u)) - 0.5;
    sum += textureSampleLevel(source, smooth_clamp, (p + side) / vec2f(DUST), 0.0).xy;
  }
  return 0.25 * sum;
}

fn hash(p: vec2f) -> vec2f { return fract(sin(vec2f(dot(p, vec2f(12.9898, 78.233)), dot(p, vec2f(39.346, 11.135)))) * 43758.5453); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i).x, hash(i + vec2f(1.0, 0.0)).x, w.x), mix(hash(i + vec2f(0.0, 1.0)).x, hash(i + 1.0).x, w.x), w.y);
}

// Carries the dust, which sinks through the air, and adds what breaks and knocks make.
@compute @workgroup_size(8, 8)
fn dust_drift(@builtin(global_invocation_id) id: vec3u) {
  let c = vec2i(id.xy);
  if (any(c >= DUST)) { return; }
  let size = vec2f(DUST);
  let step = air.dt / DUST_CELL;
  let half_way = textureSampleLevel(source, smooth_clamp, (vec2f(c) + 0.5 - 0.5 * step * flow(c)) / size, 0.0).xy;
  let back = vec2f(c) + 0.5 - step * half_way;
  var dust = textureSampleLevel(haze, smooth_clamp, (back + vec2f(0.0, 0.35 * step)) / size, 0.0).x * exp(-air.dt * 0.03);
  if (back.x < 0.0 || back.x > size.x || back.y > size.y) { dust = 0.0; }
  let p = (vec2f(c) + 0.5) * DUST_CELL / STIR_CELL - 0.5;
  let corner = floor(p);
  let wx = spline(p.x - corner.x);
  let wy = spline(p.y - corner.y);
  for (var k = 0; k < 16; k++) {
    let q = clamp(vec2i(corner) + vec2i(k & 3, k >> 2u) - 1, vec2i(0), STIR - 1);
    dust += 2.6 * wx[k & 3] * wy[k >> 2u] / 1024.0 * f32(stirred[6 * (q.y * STIR.x + q.x) + 3]);
  }
  textureStore(haze_to, c, vec4f(min(dust, 9.0), 0.0, 0.0, 0.0));
}

// Follows light through the dust, one ray an invocation: down, down to either side, and flatter from the sun on the left.
@compute @workgroup_size(64)
fn dust_shine(@builtin(global_invocation_id) id: vec3u) {
  let way = array(vec2i(0, 1), vec2i(1, 1), vec2i(-1, 1), vec2i(2, 1))[id.y];
  let long = DUST_CELL * length(vec2f(way)) / f32(max(way.x, 1));
  let wide = max(way.x, 1);
  var above = 0.0;
  for (var down = 0; down < DUST.y; down++) {
    // Rays start along the top edge, and beside it for those that slant in.
    let first = i32(id.x) * wide - max(way.x, 0) * DUST.y + way.x * down;
    for (var k = 0; k < wide; k++) {
      let c = vec2i(first + k, DUST.y - 1 - down);
      if (c.x < 0 || c.x >= DUST.x) { continue; }
      // Light that dust throws aside partly comes back within some metres.
      above = above * exp(-0.06 * long) + hazy(c) * long;
      rays[4 * (c.y * DUST.x + c.x) + i32(id.y)] = above;
    }
  }
}
fn ray(c: vec2i, k: i32) -> f32 {
  let q = clamp(c, vec2i(0), DUST - 1);
  return rays[4 * (q.y * DUST.x + q.x) + k];
}
/** Light left after so much dust: part of it goes far, thrown from grain to grain. */
fn through(dust: f32) -> f32 { return 0.55 * exp(-0.22 * dust) + 0.45 * exp(-0.045 * dust); }
/** The way to `p` from the middle of the round lump it lies on, in lumps. */
fn lump(p: vec2f) -> vec2f {
  let i = floor(p);
  var sum = vec3f(0.0);
  for (var k = 0; k < 9; k++) {
    let q = i + vec2f(f32(k % 3), f32(k / 3)) - 1.0;
    let away = p - q - hash(q);
    sum += exp(-7.0 * dot(away, away)) * vec3f(away, 1.0);
  }
  return sum.xy / max(sum.z, 1e-6);
}
/** How far billows of three sizes, the largest first, turn to the sun up on the left: 0.5 is neither to it nor away. */
fn billows(p: vec2f) -> f32 {
  let q = p + 3.0 * vec2f(noise(p * 0.23), noise(p * 0.23 + 40.0)) + vec2f(noise(p * 0.8 + 9.0), noise(p * 0.8 + 60.0));
  let sun = vec2f(-0.75, 0.66);
  // Each size lies on a lattice of its own slant, so that none shows.
  let big = mat2x2f(0.88, 0.48, -0.48, 0.88);
  let mid = mat2x2f(0.6, -0.8, 0.8, 0.6);
  let facing = 0.55 * dot(lump(big * q / 6.5), big * sun) + 0.3 * dot(lump(mid * q / 2.8 + 7.0), mid * sun) + 0.13 * dot(lump(q / 1.3 + 3.0), sun);
  return clamp(0.5 + 1.3 * facing, 0.0, 1.0);
}
@compute @workgroup_size(8, 8)
fn dust_shade(@builtin(global_invocation_id) id: vec3u) {
  let c = vec2i(id.xy);
  if (any(c >= DUST)) { return; }
  var sky = 0.0;
  var sun = 0.0;
  for (var k = -2; k <= 2; k++) {
    sky += through(ray(c + vec2i(2 * k, 0), 0)) + through(ray(c + vec2i(2 * k, 0), 1)) + through(ray(c + vec2i(2 * k, 0), 2));
    sun += through(ray(c + vec2i(0, 2 * k), 3));
  }
  let dust = hazy(c);
  var facing = 0.5;
  if (dust > 0.01) {
    // The billows drift with the air: two sets take turns, each starting afresh while unseen.
    let p = (vec2f(c) + 0.5) * DUST_CELL;
    // Not too far, or neighbours part and the billows are drawn out to stripes.
    let wind = steady(vec2f(c) + 0.5);
    let drift = wind * min(1.6, 1.2 / max(length(wind), 1e-3));
    let turn = air.time / 1.6;
    let a = fract(turn);
    let b = fract(turn + 0.5);
    facing = mix(billows(p - drift * (a - 0.5) + 31.0 * floor(turn)), billows(p - drift * (b - 0.5) + 31.0 * floor(turn + 0.5) + 13.0), abs(2.0 * a - 1.0));
  }
  textureStore(haze_to, c, vec4f(dust, sky / 15.0, sun / 5.0, facing));
}

@compute @workgroup_size(8, 8)
fn dust_publish(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= air.nodes)) { return; }
  let metre = vec2f((f32(id.x) + 0.5) * air.scale, (f32(air.nodes.y) - f32(id.y) - 0.5) * air.scale - air.ground);
  let uv = (metre - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(DUST));
  outputs[air.offset + id.y * air.nodes.x + id.x] = select(textureSampleLevel(haze, smooth_clamp, uv, 0.0).x, 0.0, metre.y < 0.0);
}
