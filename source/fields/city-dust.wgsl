// The dust and the fire in the air round the pieces: carried by an incompressible flow that the pieces drag along. Beside the dust
// `haze` holds how much light of the sky and of the low sun on the left comes through it, and how its billows face that sun.
// The air's texture holds the flow, the heat of a fire, and the light that charges throw past what stands.
struct Air { dt: f32, offset: u32, nodes: vec2u, scale: f32, ground: f32, time: f32, street: f32,
  /** 0 where nothing hides the pieces: neither dust nor smoke. */
  dusty: vec4f, charges: array<vec4f, CHARGES>, }
@group(0) @binding(0) var<uniform> air: Air;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var to: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var<storage, read_write> stirred: array<i32>;
@group(0) @binding(4) var<storage, read_write> press: array<vec2f>;
@group(0) @binding(5) var smooth_clamp: sampler;
// Fallen pieces: how much of the place they fill, and how much of that is brick; then how much soil fills.
@group(0) @binding(6) var heap: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var haze: texture_2d<f32>;
@group(0) @binding(8) var haze_to: texture_storage_2d<rgba16float, write>;
// Per cell the dust on the way of four rays of light.
@group(0) @binding(9) var<storage, read_write> rays: array<f32>;
// What a charge does to the air: pressure, wind and density (city-air.wgsl), on the same cells but AIR_GROUND rows lower.
@group(0) @binding(10) var blast: texture_2d<f32>;
@group(1) @binding(0) var<storage, read_write> outputs: array<f32>;

fn dust_cells() -> vec2i { return vec2i(textureDimensions(source)); }
fn stir_cells() -> vec2i { return dust_cells() / 2; }
fn at(c: vec2i) -> i32 { return c.y * dust_cells().x + c.x; }
fn flow(c: vec2i) -> vec2f { return textureLoad(source, clamp(c, vec2i(0), dust_cells() - 1), 0).xy; }
fn curl(c: vec2i) -> f32 {
  return 0.5 * (flow(c + vec2i(1, 0)).y - flow(c - vec2i(1, 0)).y - flow(c + vec2i(0, 1)).x + flow(c - vec2i(0, 1)).x);
}
/** What of a charge does not change: its reach in metres, how long it burns in seconds, and its own three chances. */
struct Charge { reach: f32, life: f32, luck: vec3f, }
fn charge_of(c: vec4f) -> Charge {
  let size = pow(c.z / 2600.0, 0.33);
  // From its place and time, so that a replay burns alike and the next charge does not.
  let luck = vec3f(hash(c.xy * 3.7 + c.w * 11.3), hash(c.yx * 5.1 - c.w * 17.9).x);
  return Charge(8.0 * size, pow(size, 1.5) * (0.8 + 0.5 * luck.x), luck);
}
/** Seconds since charge `k` went off; below 0 before it, and once it has burnt out. */
fn burning(k: u32) -> f32 {
  let c = air.charges[k];
  let t = air.time - c.w;
  return select(-1.0, t, c.z > 0.0 && t <= 4.0 * charge_of(c).life);
}
/** Whether a place lies where fire can reach, so that the air there feels each wall. */
fn fiery(p: vec2f) -> bool {
  for (var k = 0u; k < CHARGES && air.charges[k].z > 0.0; k++) {
    if (burning(k) >= 0.0 && distance(p, air.charges[k].xy) < 2.5 * charge_of(air.charges[k]).reach) { return true; }
  }
  return false;
}
fn middle(c: vec2i) -> vec2f { return (vec2f(c) + 0.5) * DUST_CELL + vec2f(DUST_LEFT, 0.0); }
fn stir_slot(p: vec2f) -> i32 {
  let q = clamp(vec2i(floor((p - vec2f(DUST_LEFT, 0.0)) / STIR_CELL)), vec2i(0), stir_cells() - 1);
  return STIRRED * (q.y * stir_cells().x + q.x);
}
fn solid(p: vec2f) -> bool { return p.y > 0.0 && stirred[stir_slot(p) + 6] > 600; }
/** How many metres of wall lie between two places, but for the first and last `spare`. */
fn walls(a: vec2f, b: vec2f, spare: f32) -> f32 {
  let far = distance(a, b);
  let steps = min(48, i32(ceil(2.5 * far)));
  var sum = 0.0;
  for (var k = 0; k < steps; k++) {
    let s = (f32(k) + 0.5) / f32(steps);
    if (min(s, 1.0 - s) * far > spare && solid(mix(a, b, s))) { sum += far / f32(steps); }
  }
  return sum;
}
/** Whether nothing stands between a charge and a place, but for the wall that it may lie in. */
fn lights(charge: vec2f, p: vec2f) -> bool {
  let far = distance(charge, p);
  let steps = i32(ceil(4.0 * far));
  var inside = true;
  for (var k = 0; k < steps; k++) {
    let s = (f32(k) + 0.5) / f32(steps);
    let stands = solid(mix(charge, p, s));
    inside = inside && stands && s * far < 0.8;
    if (stands && !inside) { return false; }
  }
  return true;
}
fn spline(f: f32) -> vec4f {
  let g = 1.0 - f;
  return vec4f(g * g * g, 3.0 * f * f * f - 6.0 * f * f + 4.0, 3.0 * g * g * g - 6.0 * g * g + 4.0, f * f * f) / 6.0;
}

@compute @workgroup_size(8, 8)
fn dust_carry(@builtin(global_invocation_id) id: vec3u) {
  let c = vec2i(id.xy);
  if (any(c >= dust_cells())) { return; }
  let size = vec2f(dust_cells());
  let here = textureLoad(source, c, 0);
  // Where the air came from, by the speed halfway there.
  let half_way = textureSampleLevel(source, smooth_clamp, (vec2f(c) + 0.5 - 0.5 * here.xy * air.dt / DUST_CELL) / size, 0.0).xy;
  let back = vec2f(c) + 0.5 - half_way * air.dt / DUST_CELL;
  let world = middle(c);
  let hot = fiery(world);
  var origin = back;
  if (hot) {
    // Not through a wall: what comes from there comes from its face.
    for (var k = 1; k <= 6; k++) {
      let way = mix(vec2f(c) + 0.5, back, f32(k) / 6.0);
      if (solid(way * DUST_CELL + vec2f(DUST_LEFT, 0.0))) { origin = mix(vec2f(c) + 0.5, back, f32(k - 1) / 6.0); break; }
    }
  }
  var next = textureSampleLevel(source, smooth_clamp, origin / size, 0.0);
  // Outside the picture the air is still: flow let back in through an open side would drive itself.
  if (back.x < 0.0 || back.x > size.x || back.y > size.y) { next = vec4f(0.0); }
  // What the pieces stirred, on cells twice as wide, spread softly over two metres.
  let p = (vec2f(c) + 0.5) * DUST_CELL / STIR_CELL - 0.5;
  let corner = floor(p);
  let wx = spline(p.x - corner.x);
  let wy = spline(p.y - corner.y);
  var felt = vec3f(0.0);
  var fallen = vec2f(0.0);
  var stops = 0.0;
  for (var k = 0; k < 16; k++) {
    let q = clamp(vec2i(corner) + vec2i(k & 3, k >> 2u) - 1, vec2i(0), stir_cells() - 1);
    let slot = STIRRED * (q.y * stir_cells().x + q.x);
    let share = wx[k & 3] * wy[k >> 2u] / 1024.0;
    fallen += share * vec2f(f32(stirred[slot + 4]), f32(stirred[slot + 5]));
    stops += share * f32(stirred[slot + 6]);
    felt += share * vec3f(f32(stirred[slot]), f32(stirred[slot + 1]), f32(stirred[slot + 2]));
  }
  textureStore(heap, c, vec4f(fallen, select(0.0, stops, world.y < air.street), 0.0));
  if (felt.x > 0.001) {
    next = vec4f(mix(next.xy, felt.yz / felt.x, min(select(felt.x, stops, hot), 1.0) * (1.0 - exp(-14.0 * air.dt))), next.zw);
  }
  // Small eddies, which the grid would smear out, get back some of their spin; the strong ones no more than that, or they would grow.
  let slope = 0.5 * vec2f(abs(curl(c + vec2i(1, 0))) - abs(curl(c - vec2i(1, 0))), abs(curl(c + vec2i(0, 1))) - abs(curl(c - vec2i(0, 1))));
  let way = slope / (length(slope) + 1e-3);
  next = vec4f(next.xy + 0.22 * vec2f(way.y, -way.x) * clamp(curl(c), -0.4, 0.4) * min(air.dt * 60.0, 1.0), next.zw);
  // Dusty air is heavy: it falls and runs out along the street.
  next.y -= DUST_WEIGHT * min(textureSampleLevel(haze, smooth_clamp, (vec2f(c) + 0.5) / size, 0.0).x, 4.0) * air.dt;
  if (hot) { next = burn(next, world); }
  // The charges' light of the last steps, for `dust_part` to go on from.
  var light = 0.0;
  for (var k = 0; k < 4; k++) {
    light += 0.25 * textureSampleLevel(source, smooth_clamp, (vec2f(c) + vec2f(f32(k & 1), f32(k >> 1u)) * 2.6 - 0.8) / size, 0.0).w;
  }
  textureStore(to, c, vec4f(next.xy * exp(-air.dt * 0.5), cooled(next.z), light));
}

/** Lights the charges, lets hot air rise and roll, and cools it. */
fn burn(was: vec4f, p: vec2f) -> vec4f {
  let slot = stir_slot(p);
  if (solid(p)) { return vec4f(vec2f(f32(stirred[slot + 1]), f32(stirred[slot + 2])) / f32(stirred[slot]), 0.0, 0.0); }
  var next = was;
  for (var k = 0u; k < CHARGES && air.charges[k].z > 0.0; k++) {
    let t = burning(k);
    if (t < 0.0) { continue; }
    let charge = air.charges[k];
    let own = charge_of(charge);
    let away = p - charge.xy;
    let r = length(away);
    if (r > 2.5 * own.reach) { continue; }
    // It starts as a lump with a few bulges, each thrown out in its own way.
    let turned = vec2f(cos(6.3 * own.luck.z), sin(6.3 * own.luck.z));
    let turn = mat2x2f(turned, vec2f(-turned.y, turned.x));
    let round = away / max(r, 0.01);
    let aim = turn * round;
    let bulge = noise(1.7 * aim + 90.0 * own.luck.xy) + 0.6 * noise(3.9 * aim + 70.0 * own.luck.yz) - 0.8;
    let start = own.reach * (0.21 + 0.16 * bulge);
    if (t < 0.045 && r < start && lights(charge.xy, p)) { next.z = 1.0; }
    let early = exp(-t / (0.07 * own.life + 0.03));
    // Rolls too small for the pressure to make.
    // On a slant, or the lattice of the noise shows as a cross.
    let q = turn * p * 0.45 + 60.0 * own.luck.zx + vec2f(0.0, -1.3 * t);
    let e = 0.3;
    let here = noise(q) + 0.6 * noise(2.3 * q + 7.0);
    let roll = vec2f(noise(q + vec2f(0.0, e)) + 0.6 * noise(2.3 * (q + vec2f(0.0, e)) + 7.0) - here,
      here - noise(q + vec2f(e, 0.0)) - 0.6 * noise(2.3 * (q + vec2f(e, 0.0)) + 7.0)) / e;
    let push = round * early * max(bulge, 0.0) * 4000.0 * min(r / own.reach, 1.0) + roll * turn * (26.0 * exp(-2.5 * t / own.life) + 6.0) * min(own.reach / 8.0, 1.0);
    next = vec4f(next.xy + push * next.z * air.dt, next.zw);
  }
  next.y += 13.0 * next.z * air.dt;
  return next;
}
/** The heat a step later: as slowly as the longest fire that burns. */
fn cooled(heat: f32) -> f32 {
  if (heat <= 0.0) { return 0.0; }
  var rate = 3.0;
  for (var k = 0u; k < CHARGES && air.charges[k].z > 0.0; k++) {
    if (burning(k) >= 0.0) { rate = min(rate, 0.95 / charge_of(air.charges[k]).life); }
  }
  return max(heat * exp(-rate * air.dt) - 0.05 * air.dt, 0.0);
}
/** How much hot air swells, a second. */
fn swelling(p: vec2f, heat: f32) -> f32 {
  if (heat < 0.02) { return 0.0; }
  var sum = 0.0;
  for (var k = 0u; k < CHARGES && air.charges[k].z > 0.0; k++) {
    let t = burning(k);
    if (t < 0.0) { continue; }
    let own = charge_of(air.charges[k]);
    let slow = 0.06 + 0.07 * own.luck.y;
    let far = distance(p, air.charges[k].xy) / own.reach;
    sum += 2.9 / slow * exp(-t / slow - 0.4 * far * far);
  }
  return sum * smoothstep(0.02, 0.5, heat);
}

@compute @workgroup_size(8, 8)
fn dust_gap(@builtin(global_invocation_id) id: vec3u) {
  let c = vec2i(id.xy);
  if (any(c >= dust_cells())) { return; }
  // The ground sends back what comes down.
  let below = select(flow(c - vec2i(0, 1)).y, -flow(c).y, c.y == 0);
  let p = middle(c);
  let hot = fiery(p);
  if (hot && solid(p)) { press[at(c)] = vec2f(0.0, WALL); return; }
  // In a closed room the push would grow without end.
  if (hot) { press[at(c)].x *= 0.93; }
  press[at(c)].y = 0.5 * (flow(c + vec2i(1, 0)).x - flow(c - vec2i(1, 0)).x + flow(c + vec2i(0, 1)).y - below);
  if (hot) { press[at(c)].y -= DUST_CELL * swelling(p, textureLoad(source, c, 0).z); }
}

// In place of the gap of a cell that a wall fills.
const WALL = 1e9;
fn held(c: vec2i, own: f32) -> f32 {
  if (c.y < 0) { return own; }
  if (c.x < 0 || c.x >= dust_cells().x || c.y >= dust_cells().y) { return 0.0; }
  let there = press[at(c)];
  return select(there.x, own, there.y == WALL);
}
fn relax(c: vec2i) {
  if (any(c >= dust_cells())) { return; }
  let own = press[at(c)];
  if (own.y == WALL) { return; }
  let around = held(c + vec2i(1, 0), own.x) + held(c - vec2i(1, 0), own.x) + held(c + vec2i(0, 1), own.x) + held(c - vec2i(0, 1), own.x);
  press[at(c)].x = mix(own.x, 0.25 * (around - own.y), 1.7);
}
@compute @workgroup_size(8, 8)
fn dust_even(@builtin(global_invocation_id) id: vec3u) { relax(vec2i(i32(2u * id.x + (id.y & 1u)), i32(id.y))); }
@compute @workgroup_size(8, 8)
fn dust_odd(@builtin(global_invocation_id) id: vec3u) { relax(vec2i(i32(2u * id.x + 1u - (id.y & 1u)), i32(id.y))); }

/** The light of the charges at a place: what stands between throws a shadow. */
fn flash(p: vec2f) -> f32 {
  var sum = 0.0;
  for (var k = 0u; k < CHARGES && air.charges[k].z > 0.0; k++) {
    let t = burning(k);
    if (t < 0.0) { continue; }
    let own = charge_of(air.charges[k]);
    let light = (10.0 * exp(-9.0 * t) + 1.8 * exp(-1.6 * t / own.life)) / (distance(p, air.charges[k].xy) + 6.0);
    // From another place in the fire each time, which over some steps makes the shadows' edges soft.
    let from_ = air.charges[k].xy + 0.2 * own.reach * (hash(p + 7.0 * fract(t * 13.0)) - 0.5);
    if (light > 0.004) { sum += light * (0.1 + 0.9 * exp(-1.4 * walls(p, from_, 0.8))); }
  }
  return sum;
}
// Takes the pressure's push off the flow.
@compute @workgroup_size(8, 8)
fn dust_part(@builtin(global_invocation_id) id: vec3u) {
  let c = vec2i(id.xy);
  if (any(c >= dust_cells())) { return; }
  let there = press[at(c)];
  let own = there.x;
  let push = 0.5 * vec2f(held(c + vec2i(1, 0), own) - held(c - vec2i(1, 0), own), held(c + vec2i(0, 1), own) - held(c - vec2i(0, 1), own));
  let air_now = select(flow(c) - push, flow(c), there.y == WALL);
  let was = textureLoad(source, c, 0);
  textureStore(to, c, vec4f(air_now, was.z, mix(was.w, flash(middle(c)), 0.2)));
}

fn hazy(c: vec2i) -> f32 { return textureLoad(haze, clamp(c, vec2i(0), dust_cells() - 1), 0).x; }
/** The flow at a cell, without the part that swings from one cell to the next: the pressure cannot see that one. */
fn steady(p: vec2f) -> vec2f {
  var sum = vec2f(0.0);
  for (var k = 0; k < 4; k++) {
    let side = vec2f(f32(k & 1), f32(k >> 1u)) - 0.5;
    sum += textureSampleLevel(source, smooth_clamp, (p + side) / vec2f(dust_cells()), 0.0).xy;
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
  if (any(c >= dust_cells())) { return; }
  let size = vec2f(dust_cells());
  let step = air.dt / DUST_CELL;
  let half_way = textureSampleLevel(source, smooth_clamp, (vec2f(c) + 0.5 - 0.5 * step * flow(c)) / size, 0.0).xy;
  let wind = textureSampleLevel(blast, smooth_clamp, (vec2f(c) + 0.5 + vec2f(0.0, AIR_GROUND)) / size, 0.0).yz;
  let back = vec2f(c) + 0.5 - step * (half_way + wind);
  var dust = textureSampleLevel(haze, smooth_clamp, (back + vec2f(0.0, 0.35 * step)) / size, 0.0).x * exp(-air.dt * DUST_THINS);
  if (back.x < 0.0 || back.x > size.x || back.y > size.y) { dust = 0.0; }
  let p = (vec2f(c) + 0.5) * DUST_CELL / STIR_CELL - 0.5;
  let corner = floor(p);
  let wx = spline(p.x - corner.x);
  let wy = spline(p.y - corner.y);
  var filled = 0.0;
  for (var k = 0; k < 16; k++) {
    let q = clamp(vec2i(corner) + vec2i(k & 3, k >> 2u) - 1, vec2i(0), stir_cells() - 1);
    let slot = STIRRED * (q.y * stir_cells().x + q.x);
    let share = wx[k & 3] * wy[k >> 2u] / 1024.0;
    dust += 2.6 * share * f32(stirred[slot + 3]);
    filled += share * f32(stirred[slot]);
  }
  // None hangs in the soil.
  if (middle(c).y < air.street) { dust *= 1.0 - smoothstep(0.45, 0.75, filled); }
  // Fire that has nearly cooled is smoke.
  let heat = textureLoad(source, c, 0).z;
  dust += 1.3 * air.dt * smoothstep(0.02, 0.12, heat) * smoothstep(0.5, 0.15, heat);
  textureStore(haze_to, c, vec4f(air.dusty.x * min(dust, 9.0), 0.0, 0.0, 0.0));
}

// Follows light through the dust, one ray an invocation: down, down to either side, and flatter from the sun on the left.
@compute @workgroup_size(64)
fn dust_shine(@builtin(global_invocation_id) id: vec3u) {
  let way = array(vec2i(0, 1), vec2i(1, 1), vec2i(-1, 1), vec2i(2, 1))[id.y];
  let long = DUST_CELL * length(vec2f(way)) / f32(max(way.x, 1));
  let wide = max(way.x, 1);
  var above = 0.0;
  for (var down = 0; down < dust_cells().y; down++) {
    // Rays start along the top edge, and beside it for those that slant in.
    let first = i32(id.x) * wide - max(way.x, 0) * dust_cells().y + way.x * down;
    for (var k = 0; k < wide; k++) {
      let c = vec2i(first + k, dust_cells().y - 1 - down);
      if (c.x < 0 || c.x >= dust_cells().x) { continue; }
      // Light that dust throws aside partly comes back within some metres.
      above = above * exp(-0.06 * long) + hazy(c) * long;
      rays[4 * (c.y * dust_cells().x + c.x) + i32(id.y)] = above;
    }
  }
}
fn ray(c: vec2i, k: i32) -> f32 {
  let q = clamp(c, vec2i(0), dust_cells() - 1);
  return rays[4 * (q.y * dust_cells().x + q.x) + k];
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
  if (any(c >= dust_cells())) { return; }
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
  let uv = (metre - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(dust_cells()));
  outputs[air.offset + id.y * air.nodes.x + id.x] = select(textureSampleLevel(haze, smooth_clamp, uv, 0.0).x, 0.0, metre.y < 0.0);
}
