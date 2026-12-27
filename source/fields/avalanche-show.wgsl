// Once a frame, after the steps of avalanche.wgsl: what the picture reads (fields/field-avalanche.wgsl), and what stirs the powder
// in the air (fields/city-dust.wgsl).
/** Per column of nodes: how high the snow or the bare ground is, where it lay along the slope, how loose and how fast it is. */
@group(1) @binding(0) var<storage, read_write> tops: array<vec4f>;
// Per cell of the air what fields/city-dust.wgsl reads, STIRRED numbers; behind all of those per cell the snow's share of the
// place, its motion along x and y, and how much powder the wind of its own way tears off it.
@group(1) @binding(1) var<storage, read_write> stirred: array<atomic<i32>>;
@group(1) @binding(2) var filled_to: texture_storage_2d<rgba16float, write>;
@group(1) @binding(3) var origin_to: texture_storage_2d<rgba16float, write>;
@group(1) @binding(4) var relief_to: texture_storage_2d<rgba16float, write>;
@group(1) @binding(5) var haze: texture_2d<f32>;

const SHARES = 65536.0;
const FULLY = 1024.0;

@compute @workgroup_size(64)
fn show_spread(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= snow.count) { return; }
  let p = points[id.x];
  if (p.state == WAITS || lost(p.at)) { return; }
  let q = p.at / snow.cell;
  let corner = floor(q - 0.5);
  let f = q - corner;
  let wx = weights(f.x);
  let wy = weights(f.y);
  let share = snow.volume / (snow.cell * snow.cell) * SHARES;
  let loose = f32(p.state == BROKEN);
  for (var j = 0; j < 3; j++) {
    for (var i = 0; i < 3; i++) {
      let w = share * wx[i] * wy[j];
      let n = LANES * node(vec2i(corner) + vec2i(i, j));
      atomicAdd(&sums[n], i32(w));
      if (p.kind == 1u) { atomicAdd(&sums[n + 1u], i32(w)); }
      if (loose > 0.0) { atomicAdd(&sums[n + 2u], i32(w)); }
      atomicAdd(&sums[n + 3u], i32(w * length(p.vel)));
      atomicAdd(&sums[n + 4u], i32(w * p.from_.x));
      atomicAdd(&sums[n + 5u], i32(w * p.from_.y));
    }
  }
}
fn share_at(x: u32, y: u32, lane: u32) -> f32 { return f32(atomicLoad(&sums[LANES * (y * snow.nodes.x + x) + lane])) / SHARES; }

@compute @workgroup_size(64)
fn show_tops(@builtin(global_invocation_id) id: vec3u) {
  let x = id.x;
  if (x >= snow.nodes.x) { return; }
  // Up from the ground, over gaps of up to half a metre: what flies higher is not the surface.
  var low = 0u;
  while (low < snow.nodes.y - 1u && ground[low * snow.nodes.x + x].x > 0.0) { low++; }
  let g = ground[low * snow.nodes.x + x];
  let bare = f32(low) * snow.cell + g.x / max(g.z, 0.05);
  var out = vec4f(bare, (snow.slope.w - f32(x) * snow.cell) * 1.2, 0.0, 0.0);
  var gap = 0u;
  var top = 0u;
  for (var y = max(low, 1u) - 1u; y < snow.nodes.y - 1u && gap < 6u; y++) {
    if (share_at(x, y, 0u) >= ISO) { top = y; gap = 0u; } else { gap++; }
  }
  if (top > 0u) {
    let here = share_at(x, top, 0u);
    let next = share_at(x, top + 1u, 0u);
    var sum = vec3f(0.0);
    for (var k = 0u; k < 4u && k < top; k++) { sum += vec3f(share_at(x, top - k, 0u), share_at(x, top - k, 2u), share_at(x, top - k, 3u)); }
    out = vec4f(max(bare, (f32(top) + clamp((here - ISO) / max(here - next, 1e-4), 0.0, 1.0)) * snow.cell),
      share_at(x, top, 4u) / here, sum.y / sum.x, sum.z / sum.x);
  }
  // A cover thinner than a few cells is as high as what lies there would be if packed: the grid would cut it into steps.
  var thin = 0.0;
  for (var y = max(low, 1u) - 1u; y < min(low + 5u, snow.nodes.y); y++) { thin += share_at(x, y, 0u) * snow.cell; }
  out.x = mix(bare + min(thin, 0.5), out.x, smoothstep(0.3, 0.6, out.x - bare));
  tops[x] = out;
}

fn air_cells() -> vec2u { return textureDimensions(haze); }
fn stir_cells() -> vec2u { return air_cells() / 2u; }
@compute @workgroup_size(64)
fn show_stir(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= snow.count) { return; }
  let p = points[id.x];
  if (p.state == WAITS || lost(p.at)) { return; }
  let c = vec2u(p.at / STIR_CELL);
  if (any(c >= stir_cells())) { return; }
  let slot = STIRRED * stir_cells().x * stir_cells().y + 4u * (c.y * stir_cells().x + c.x);
  let share = FULLY * snow.volume / (STIR_CELL * STIR_CELL);
  atomicAdd(&stirred[slot], i32(share));
  atomicAdd(&stirred[slot + 1u], i32(round(share * p.vel.x)));
  atomicAdd(&stirred[slot + 2u], i32(round(share * p.vel.y)));
  // Only from snow with open air above it.
  let over = vec2u((p.at + vec2f(0.0, 0.5)) / snow.cell);
  let open = 1.0 - smoothstep(0.1, 0.5, share_at(over.x, min(over.y, snow.nodes.y - 1u), 0u));
  atomicAdd(&stirred[slot + 3u], i32(share * open * max(0.0, length(p.vel) - LIFTS)));
}
// What stands still in the air, and grains that jump off the running snow in bursts and drag the air along.
@compute @workgroup_size(8, 8)
fn show_throw(@builtin(global_invocation_id) id: vec3u) {
  let size = stir_cells();
  if (any(id.xy >= size)) { return; }
  let raw = STIRRED * size.x * size.y + 4u * (id.y * size.x + id.x);
  let slot = STIRRED * (id.y * size.x + id.x);
  let mid = (vec2f(id.xy) + 0.5) * STIR_CELL;
  let n = node(min(vec2i(mid / snow.cell), vec2i(snow.nodes) - 1));
  let still = clamp(ground[n].x / STIR_CELL + 0.5, 0.0, 1.0);
  let share = f32(atomicLoad(&stirred[raw]));
  let along = f32(atomicLoad(&stirred[raw + 1u]));
  let up = f32(atomicLoad(&stirred[raw + 2u]));
  atomicAdd(&stirred[slot], i32(share + FULLY * still));
  atomicAdd(&stirred[slot + 1u], i32(along));
  atomicAdd(&stirred[slot + 2u], i32(up));
  let torn = f32(atomicLoad(&stirred[raw + 3u]));
  if (torn < 1.0) { return; }
  let v = vec2f(along, up) / max(share, 1.0);
  let burst = noise(vec2f(mid.x * 0.42 + 2.1 * snow.time, snow.time * 0.9));
  let strong = min(1.0, torn / FULLY / 1.5);
  let powder = LIFT * torn * snow.passed;
  atomicAdd(&stirred[slot + 3u], i32(powder));
  let thrown = vec2f(v.x * AHEAD, length(v) * (THROW * burst - 0.8));
  for (var k = 1u; k <= 9u && id.y + k < size.y; k++) {
    let part = 0.4 * FULLY * strong * (1.0 - f32(k) / 14.0);
    let to = slot + STIRRED * size.x * k;
    atomicAdd(&stirred[to], i32(part));
    atomicAdd(&stirred[to + 1u], i32(part * thrown.x));
    atomicAdd(&stirred[to + 2u], i32(part * thrown.y));
    atomicAdd(&stirred[to + 3u], i32(0.12 * powder));
  }
}

@compute @workgroup_size(8, 8)
fn show_fill(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= snow.nodes)) { return; }
  let n = LANES * node(vec2i(id.xy));
  var s: array<f32, 6>;
  for (var k = 0u; k < LANES; k++) { s[k] = f32(atomicExchange(&sums[n + k], 0)) / SHARES; }
  textureStore(filled_to, id.xy, vec4f(s[0], s[1], s[2], s[3]));
  textureStore(origin_to, id.xy, vec4f(s[4], s[5], 0.0, 0.0));
}

fn turned(p: vec2f, a: f32) -> vec2f { return vec2f(cos(a) * p.x - sin(a) * p.y, sin(a) * p.x + cos(a) * p.y); }
/** Lumps on the surface: soft drifts on lying snow, clods on loose snow. They ride along: `along` is where the snow once lay. */
fn lumps(along: f32, z: f32, loose: f32) -> f32 {
  let q = vec2f(along, z);
  // Ripples the wind left, across its way, on soft drifts.
  let slant = turned(q, 0.45);
  let bent = turned(q, 0.8) + 1.1 * vec2f(noise(slant * 0.6 + 20.0), noise(slant * 0.5 + 50.0));
  let drift = 0.36 * (noise(slant * vec2f(0.33, 0.42)) - 0.5) + 0.14 * (noise(bent * vec2f(1.05, 0.6) + 4.0) - 0.5) + 0.026 * (noise(turned(bent, 0.5) * vec2f(3.7, 1.5) + 4.0) - 0.5);
  let clods = 0.55 * (noise(turned(q, 0.3) * 0.9 + 9.0) - 0.5) + 0.42 * (noise(turned(q, 0.7) * 2.1) - 0.5) + 0.20 * (noise(turned(q, 1.9) * 4.7) - 0.5);
  return mix(drift, clods, loose);
}
// The surface behind the cut: across as the nodes but twice as fine, up from the cut to the far edge. Its height, how loose it
// is, and where it lay.
@compute @workgroup_size(8, 8)
fn show_relief(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(relief_to);
  if (any(id.xy >= size)) { return; }
  let x = (f32(id.x) + 0.5) * snow.slope.w / f32(size.x);
  let deep = f32(id.y) / f32(size.y - 1u);
  let at = clamp(x / snow.cell, 0.0, f32(snow.nodes.x) - 1.01);
  // Thin loose snow is ragged at the cut and has evened out behind it.
  let wide = 1.0 + 9.0 * deep * tops[u32(at)].z;
  var sum = vec4f(0.0);
  for (var k = -4; k <= 4; k++) {
    let q = clamp(at + 0.25 * f32(k) * wide, 0.0, f32(snow.nodes.x) - 1.01);
    sum += mix(tops[u32(q)], tops[u32(q) + 1u], fract(q)) / 9.0;
  }
  // At the cut the lumps end where the snow itself does.
  let high = sum.x + lumps(sum.y, deep * DEEP, sum.z) * smoothstep(0.0, 0.12, deep);
  textureStore(relief_to, id.xy, vec4f(high, sum.z, sum.y, 0.0));
}

// Powder settles on what stands in it.
@compute @workgroup_size(STANDS)
fn show_whiten(@builtin(global_invocation_id) id: vec3u) {
  let foot = u32(stands[id.x].x / DUST_CELL);
  var sum = 0.0;
  for (var k = 0u; k < 28u; k++) { sum += textureLoad(haze, vec2u(foot, 20u + k), 0).x / 28.0; }
  stands[id.x].white = min(1.0, stands[id.x].white + 0.12 * sum * snow.passed);
}
