// The exhaust in smokebox and chimney, in small cells and short steps of its own: steam shoots out of the nozzle, tears the
// gas from the tubes along and mixes with it on the way to the rim. Told are only the kg that come in; walls and pressure do
// the rest. The first metre over the rim is carried here too, in the wind of fields/loco-exhaust.wgsl, so that the stream
// passes to the wide cells in free air. Speeds are as the engine sees them, at a cell's left, lower and far face.
// Composed like that shader, after fields/loco-pressure.wgsl.
struct Asked { ago: f32, fresh: f32, share: f32, time: f32 } // share: how far the moment shown lies between the last two steps
@group(0) @binding(0) var<uniform> asked: Asked;
@group(0) @binding(1) var<storage, read> machine: Machine;
@group(0) @binding(4) var<storage, read> stream: Stream;
@group(0) @binding(9) var ending: sampler;
@group(0) @binding(10) var wind: texture_3d<f32>;
@group(0) @binding(12) var smoke: texture_3d<f32>;
@group(0) @binding(13) var smoke_rode: texture_3d<f32>;
@group(0) @binding(14) var smoke_before: texture_3d<f32>;
@group(0) @binding(16) var eddies: texture_3d<f32>;
@group(0) @binding(17) var evenly: sampler;
@group(0) @binding(18) var air_wind: texture_3d<f32>; // over the ground
@group(0) @binding(19) var air_smoke: texture_3d<f32>;
@group(0) @binding(20) var air_lights: texture_3d<f32>;
@group(0) @binding(26) var<storage, read> bricks: array<u32>; // of 8 by 4 by 4 cells, those that are not all metal: for the flow, then for what it carries
@group(0) @binding(27) var<storage, read_write> bricking: array<u32>;
@group(0) @binding(28) var<storage, read_write> counted: array<atomic<u32>>;

@group(0) @binding(29) var<storage, read_write> ways: array<u32>; // m from each place of a brick: where what is there came from in a step, and where it goes; six halves in three

const N = STACK_WIND;
const WIND = vec3f(STACK_WIND);
/** How much of the steam comes out of the nozzle as drops. They form as it does work in the cylinders: what a standing engine lets
 * go is dry and turns white only where it meets the air. */
fn wet() -> f32 { return 0.006 * smoothstep(0.02, 0.4, stream.mean); }
/** How strong the told eddies are, by the speed's difference over a tenth of a metre: set, so that the jet frays as jets do. */
const GUSTS = 0.4;
/** 0.0161 in a free jet (Schlichting). Set higher for one between walls, so that it fills the chimney. */
const MIXING = 0.045;

fn open_end(q: vec3i) -> bool { return q.y == N.y - 1; }
/** What is in a cell: 0 gas, 1 the nozzle, 2 metal, 3 the tubes' ends. */
fn solid(q: vec3i, base: i32) -> i32 {
  let p = vec3f(metres[base + q.x].w, metres[base + HIGH + q.y].w, metres[base + SIDE + q.z].w);
  let r = length(p.xz - MOUTH.xz);
  if (p.y > MOUTH.y) { return 0; }
  if (p.y > SMOKEBOX.w) { return select(2, 0, r < bore_at(p.y)); }
  if (p.y < NOZZLE_AT && r < 0.2) { return select(2, 1, r < JET); }
  // Its door too: past the last cells nothing would hold the gas back.
  if (p.x > SMOKEBOX.y - 1.5 * STACK_FINE || p.y < SMOKEBOX.z || length(vec2f(p.y - SMOKEBOX_MIDDLE, p.z)) > SMOKEBOX.w - SMOKEBOX_MIDDLE) { return 2; }
  if (p.x < SMOKEBOX.x + STACK_FINE) { return select(2, 3, p.y > STACK_COME.x && p.y < STACK_COME.y && abs(p.z) < STACK_COME.z); }
  let bore = bore_at(p.y);
  return select(0, 2, p.y > BELL_AT && r > bore && r < bore + 0.06);
}
// ---- Only where gas is: the metal and what lies behind it take a third of the box
const BRICK = vec3i(8, 4, 4);
/** Once at the start. What is carried has values some cells into the metal, for what is read across its face. */
@compute @workgroup_size(1) fn brick(@builtin(global_invocation_id) id: vec3u) {
  let from_ = BRICK * vec3i(id);
  var flows = false;
  var carries = from_.y + 5 >= N.y;
  for (var n = 0; n < 12 * 8 * 8; n++) {
    let c = vec3i(n % 12, (n / 12) % 8, n / 96) - 2;
    let q = from_ + c;
    if (any(q < vec3i(0)) || any(q >= N) || within(q) == 2) { continue; }
    carries = true;
    flows = flows || (all(c >= vec3i(0)) && all(c < BRICK));
  }
  let its = id.x | (id.y << 8u) | (id.z << 16u);
  if (flows) { bricking[atomicAdd(&counted[0], 1u)] = its; }
  if (carries) { bricking[STACK_BRICKS + atomicAdd(&counted[1], 1u)] = its; }
}
fn brick_at(k: u32) -> vec3u {
  let its = bricks[k];
  return vec3u(BRICK) * vec3u(its & 255u, (its >> 8u) & 255u, its >> 16u);
}
@compute @workgroup_size(8, 4, 4) fn pile_in(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) { pile_at(vec3i(brick_at(group.x) + own)); }
@compute @workgroup_size(4, 4, 4) fn sweep_in(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) {
  sweep_at(vec3i(brick_at(group.x)) + coloured(own, level.colour));
}
@compute @workgroup_size(4, 2, 2) fn gather_in(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) { gather_at(vec3i(brick_at(group.x) / 2u + own)); }
@compute @workgroup_size(4, 4, 4) fn spread_in(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) {
  spread_at(vec3i(brick_at(group.x)) + coloured(own, 0));
}
@compute @workgroup_size(8, 4, 4) fn still_in(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) { still_at(vec3i(brick_at(group.x) + own)); }

/** m³ a second of steam and of gas: what leaves the rim, shared by their kg. */
fn through() -> vec2f { return stream.speed * 3.14159 * OPENING * OPENING * vec2f(stream.steam, 1.0 - stream.steam); }
/** Chances that change in a hundredth of a second, as in a fast jet. */
fn stirred(p: vec3f) -> vec3f { return uneven(p * 9.0 + vec3f(0.0, 97.0 * asked.time, 0.0)); }
fn told(q: vec3i, u: vec3f) -> vec3f {
  var v = u;
  let here = within(q);
  let left = within(max(q - vec3i(1, 0, 0), vec3i(0)));
  let under_ = within(max(q - vec3i(0, 1, 0), vec3i(0)));
  let far = within(max(q - vec3i(0, 0, 1), vec3i(0)));
  let come = through();
  if (here > 0 || left > 0 || open_end(q)) { v.x = select(0.0, come.y / STACK_COME_AREA, here == 3 || left == 3); }
  if (here > 0 || far > 0 || open_end(q)) { v.z = 0.0; }
  if (here > 0 || under_ > 0) { v.y = 0.0; }
  if (here == 1 || under_ == 1) { v.y = come.x / JET_AREA * (1.0 + 0.2 * stirred(stack_place(vec3f(q) + face_of(1))).x); }
  return v;
}

// ---- The ride. Places are m.
fn stack_wind(p: vec3f) -> vec3f {
  if (p.y > MOUTH.y) {
    let c = air_cell(p);
    // Down to the rim the air comes in from the sides as it does in the first wide cell over it, not as in the metal below:
    // or more would rise there than came out.
    let beside_ = vec3f(c.x, max(c.y, AIR_RIM.y + 0.5), c.z);
    return vec3f(textureSampleLevel(air_wind, ending, (beside_ + vec3f(0.5, 0.0, 0.0)) / AIR_CELLS, 0.0).x - machine.speed,
      textureSampleLevel(air_wind, ending, (c + vec3f(0.0, 0.5, 0.0)) / AIR_CELLS, 0.0).y,
      textureSampleLevel(air_wind, ending, (beside_ + vec3f(0.0, 0.0, 0.5)) / AIR_CELLS, 0.0).z);
  }
  let c = stack_cell(p);
  return vec3f(textureSampleLevel(wind, ending, (c + vec3f(0.5, 0.0, 0.0)) / WIND, 0.0).x,
    textureSampleLevel(wind, ending, (c + vec3f(0.0, 0.5, 0.0)) / WIND, 0.0).y,
    textureSampleLevel(wind, ending, (c + vec3f(0.0, 0.0, 0.5)) / WIND, 0.0).z);
}
/** Its part upward, for less. */
fn stack_up(p: vec3f) -> f32 {
  if (p.y > MOUTH.y) { return textureSampleLevel(air_wind, ending, (air_cell(p) + vec3f(0.0, 0.5, 0.0)) / AIR_CELLS, 0.0).y; }
  return textureSampleLevel(wind, ending, (stack_cell(p) + vec3f(0.0, 0.5, 0.0)) / WIND, 0.0).y;
}
/** m/s by which the stream's speed differs across a tenth of a metre. */
fn differs(p: vec3f) -> f32 {
  let d = 0.05;
  return length(vec2f(stack_up(p + vec3f(d, 0.0, 0.0)) - stack_up(p - vec3f(d, 0.0, 0.0)),
    stack_up(p + vec3f(0.0, 0.0, d)) - stack_up(p - vec3f(0.0, 0.0, d))));
}
/** The eddies of a jet are smaller than these cells where it is thin, and pass a place within a step. They are told, by how much
 * the speed differs from one side to the other: these fray the jet and carry
 * its steam aside, and `mixes` evens out its speed. */
fn gust(p: vec3f) -> vec3f {
  let q = p + vec3f(0.0, 97.0 * asked.time, 0.0);
  return GUSTS * differs(p) * (uneven(8.0 * q) + 0.6 * uneven(19.0 * q + 5.0));
}
/** How far to each side the eddies even out the speed within a step, m: in a round jet everywhere alike, by its push alone. */
fn mixes() -> f32 { return 2.0 * sqrt(MIXING * through().x / sqrt(JET_AREA) * STACK_STEP); }
/** Whether a place is in the jet or, `clear_` of its metal, in the bore that it comes to fill. */
fn in_jet(p: vec3f, clear_: f32) -> f32 {
  let r = length(p.xz - MOUTH.xz);
  if (p.y < NOZZLE_AT || p.y > MOUTH.y) { return 0.0; }
  if (p.y > WAIST_AT) { return f32(r < bore_at(p.y) - clear_); }
  return smoothstep(1.2, 0.8, r / stream_radius(p.y));
}
fn sideways(n: i32) -> vec3f { return select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), n > 1) * f32(1 - 2 * (n & 1)); }
/** Where what is at a place was `dt` before. A hard blast crosses tens of cells in a step: it is followed in shorter pieces, or
 * neighbours would come from ways that cross. */
fn came(p: vec3f, dt: f32, gust_: vec3f, u: vec3f) -> vec3f {
  var q = p - dt * gust_;
  let pieces = clamp(ceil(abs(dt) * length(u) / (4.0 * STACK_FINE)), 1.0, 12.0);
  for (var k = 0.0; k < pieces; k += 1.0) { q -= dt / pieces * stack_wind(q - 0.5 * dt / pieces * stack_wind(q)); }
  return q;
}
/** Where what is at `p` was a step before and where what is at `here` goes: the ride finds both for the two passes after it. */
fn keep_ways(at: u32, p: vec3f, here: vec3f, gust_: vec3f) {
  var u = stack_wind(p);
  let from_ = came(p, STACK_STEP, gust_, u);
  if (any(p != here)) { u = stack_wind(here); }
  let to = came(here, -STACK_STEP, gust_, u);
  let a = from_ - here;
  let b = to - here;
  ways[at] = pack2x16float(a.xy);
  ways[at + 1u] = pack2x16float(vec2f(a.z, b.x));
  ways[at + 2u] = pack2x16float(b.yz);
}
fn way_from(at: u32, here: vec3f) -> vec3f { return here + vec3f(unpack2x16float(ways[at]), unpack2x16float(ways[at + 1u]).x); }
fn way_to(at: u32, here: vec3f) -> vec3f { return here + vec3f(unpack2x16float(ways[at + 1u]).y, unpack2x16float(ways[at + 2u])); }
/** Where the ways of a brick's cell begin, `each` numbers a cell. */
fn ways_of(group: vec3u, own: vec3u, each: u32) -> u32 { return each * (128u * group.x + 32u * own.z + 8u * own.y + own.x); }
fn face_of(k: i32) -> vec3f { return vec3f(0.5) - 0.5 * vec3f(f32(k == 0), f32(k == 1), f32(k == 2)); }
/** The wind of a step ago at each face, whose ways begin at `at`, out of `from_`. */
fn blown_from(from_: texture_3d<f32>, id: vec3u, at: u32, held: bool) -> vec3f {
  var u = vec3f(0.0);
  for (var k = 0; k < 3; k++) {
    let q = way_from(at + 3u * u32(k), stack_place(vec3f(id) + face_of(k)));
    // Air that is drawn in from over the rim was at rest: did it keep its speed, it would come in ever faster.
    if (q.y > MOUTH.y) { continue; }
    let c = stack_cell(q) - face_of(k) + 0.5;
    let middle = textureSampleLevel(from_, ending, c / WIND, 0.0)[k];
    u[k] = middle;
    if (held) {
      // Beyond the eight values it came from, the ride without the correction.
      let i = vec3i(floor(c - 0.5));
      var low = 1e9;
      var high = -1e9;
      for (var n = 0; n < 8; n++) {
        let v = textureLoad(wind, clamp(i + corner_of(n), vec3i(0), N - 1), 0)[k];
        low = min(low, v);
        high = max(high, v);
      }
      if (u[k] < low || u[k] > high) { u[k] = textureSampleLevel(wind, ending, c / WIND, 0.0)[k]; }
      // Each gives a neighbour as much as it takes. Beside the metal, whose cells would slow what is read, one only takes: the
      // pressure sees to it that no more goes up for that.
      let here = in_jet(q, 0.0);
      for (var n = 0; n < 4; n++) {
        let beside_ = q + mixes() * sideways(n);
        let share = 0.25 * here * in_jet(beside_, STACK_FINE);
        if (share > 0.0) { u[k] += share * (textureSampleLevel(from_, ending, (stack_cell(beside_) - face_of(k) + 0.5) / WIND, 0.0)[k] - middle); }
      }
    }
  }
  return u;
}
@compute @workgroup_size(8, 4, 4) fn wind_ride(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) {
  let id = brick_at(group.x) + own;
  var u = vec3f(0.0);
  if (asked.fresh == 0.0 && within(vec3i(id)) != 2) {
    let at = ways_of(group, own, 9u);
    let gust_ = gust(stack_place(vec3f(id) + 0.5));
    for (var k = 0; k < 3; k++) {
      let here = stack_place(vec3f(id) + face_of(k));
      keep_ways(at + 3u * u32(k), here, here, gust_);
    }
    u = blown_from(wind, id, at, false);
  }
  textureStore(out, id, vec4f(u, 0.0));
}
@compute @workgroup_size(8, 4, 4) fn wind_back(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) {
  let id = brick_at(group.x) + own;
  var u = textureLoad(wind, id, 0).xyz;
  if (asked.fresh == 0.0 && within(vec3i(id)) != 2) {
    for (var k = 0; k < 3; k++) {
      let c = stack_cell(way_to(ways_of(group, own, 9u) + 3u * u32(k), stack_place(vec3f(id) + face_of(k)))) - face_of(k) + 0.5;
      if (all(c > vec3f(0.5)) && all(c < WIND - 0.5)) { u[k] += 0.5 * (u[k] - textureSampleLevel(rode, ending, c / WIND, 0.0)[k]); }
    }
  }
  textureStore(out, id, vec4f(u, 0.0));
}
@compute @workgroup_size(8, 4, 4) fn wind_mend(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) {
  let id = brick_at(group.x) + own;
  let q = vec3i(id);
  var u = vec3f(0.0);
  if (asked.fresh == 0.0 && within(q) != 2) { u = blown_from(rode, id, ways_of(group, own, 9u), true); }
  // Rubbing along its walls, the chimney's stream becomes even: a blast is out before that, but beside a slow draught cold air
  // would sink in.
  let p = stack_place(vec3f(id) + 0.5);
  if (in_bore(p)) {
    let even = vec3f(0.0, stream.speed * pow(OPENING / bore_at(p.y), 2.0), 0.0);
    u = mix(even, u, exp(-STACK_STEP / 0.4));
  }
  textureStore(out, id, vec4f(told(q, u), 0.0));
}

// ---- What it carries: exhaust, its water, its soot and what of the water is drops
/** Cells in the metal hold what is beside them in the gas, or the stream would be thin along its walls. */
fn off_wall(p: vec3f) -> vec3f {
  if (p.y > MOUTH.y - STACK_FINE || in_bore(p)) { return p; }
  if (p.y > BELL_AT) {
    let aside = p - vec3f(MOUTH.x, p.y, MOUTH.z);
    let r = length(aside);
    let bore = bore_at(p.y);
    if (r > bore && (p.y > SMOKEBOX.w || r < bore + 0.06)) { return p + aside * ((bore - 0.5 * STACK_FINE) / r - 1.0); }
  }
  let d = vec2f(p.y - SMOKEBOX_MIDDLE, p.z);
  let inward = d * min(1.0, (SMOKEBOX.w - SMOKEBOX_MIDDLE - 0.5 * STACK_FINE) / max(length(d), 1e-3));
  return vec3f(p.x, inward.x + SMOKEBOX_MIDDLE, inward.y);
}
/** The top of the rim's metal holds nothing, or there would be smoke on it. */
fn on_rim(p: vec3f) -> bool { return p.y < MOUTH.y && p.y > MOUTH.y - STACK_FINE && length(p.xz - MOUTH.xz) > OPENING; }
fn coming(p: vec3f) -> vec4f {
  if (p.y < NOZZLE_AT && length(p.xz - MOUTH.xz) < 0.2) { return vec4f(1.0, 1.0, 0.0, wet()); }
  // The fire smokes in swirls, and each tube brings what its part of the grate gave.
  let q = vec3f(3.0 * asked.time, p.yz * 3.0);
  return vec4f(1.0, 0.0, stream.soot * max(0.1, 1.0 + 1.3 * uneven(q).x + 0.8 * uneven(3.0 * q).y), 0.0);
}
fn borne(from_: texture_3d<f32>, here: vec3f, at: u32, held: bool) -> vec4f {
  let p = off_wall(here);
  var q = way_from(at, here);
  // Nothing comes up over the rim but through it, and just over the metal lies air.
  if (p.y > MOUTH.y && length(q.xz - MOUTH.xz) > OPENING) {
    if (q.y < MOUTH.y) { return vec4f(0.0); }
    q.y = max(q.y, MOUTH.y + 0.5 * STACK_FINE);
  }
  let c = stack_cell(q);
  if (p.y > MOUTH.y && (any(c < vec3f(0.5)) || any(c > STACK_CELLS - 0.5))) {
    return textureSampleLevel(air_smoke, ending, air_cell(q) / AIR_CELLS, 0.0);
  }
  if ((q.y < NOZZLE_AT && length(q.xz - MOUTH.xz) < JET) || c.x < 1.0) { return coming(q); }
  let load = textureSampleLevel(from_, ending, c / STACK_CELLS, 0.0);
  if (!held) { return load; }
  let i = vec3i(floor(c - 0.5));
  var low = vec4f(1e9);
  var high = vec4f(-1e9);
  for (var n = 0; n < 8; n++) {
    let v = textureLoad(smoke, clamp(i + corner_of(n), vec3i(0), vec3i(STACK_CELLS) - 1), 0);
    low = min(low, v);
    high = max(high, v);
  }
  return select(load, textureSampleLevel(smoke, ending, c / STACK_CELLS, 0.0), (load < low) | (load > high));
}
@compute @workgroup_size(8, 4, 4) fn smoke_ride(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) {
  let id = brick_at(STACK_BRICKS + group.x) + own;
  var load = vec4f(0.0);
  if (asked.fresh == 0.0) {
    let here = stack_place(vec3f(id) + 0.5);
    let at = ways_of(group, own, 3u);
    keep_ways(at, off_wall(here), here, gust(off_wall(here)));
    load = borne(smoke, here, at, false);
  }
  textureStore(out, id, load);
}
@compute @workgroup_size(8, 4, 4) fn smoke_back(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) {
  let id = brick_at(STACK_BRICKS + group.x) + own;
  var load = vec4f(0.0);
  if (asked.fresh == 0.0) {
    load = textureLoad(smoke, id, 0);
    let c = stack_cell(way_to(ways_of(group, own, 3u), stack_place(vec3f(id) + 0.5)));
    if (all(c > vec3f(0.5)) && all(c < STACK_CELLS - 0.5)) { load += 0.5 * (load - textureSampleLevel(smoke_rode, ending, c / STACK_CELLS, 0.0)); }
  }
  textureStore(out, id, load);
}
@compute @workgroup_size(8, 4, 4) fn smoke_mend(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) {
  let id = brick_at(STACK_BRICKS + group.x) + own;
  let p = stack_place(vec3f(id) + 0.5);
  var load = vec4f(0.0);
  if (asked.fresh == 0.0) {
    load = borne(smoke_rode, p, ways_of(group, own, 3u), true);
    load.w = settling(load, machine.smoke, STACK_STEP);
  } else if (p.y < MOUTH.y) {
    // It begins filled with gas, and the chimney with what the engine sends.
    load = vec4f(1.0, 0.0, stream.soot, 0.0);
    if (p.y > WAIST_AT) { load = vec4f(1.0, stream.steam, (1.0 - stream.steam) * stream.soot, 0.0); }
  }
  if (on_rim(p)) { load = vec4f(0.0); }
  textureStore(out, id, load);
}

// ---- What the picture reads
fn load_thick(p: vec3f, load: vec4f) -> vec2f {
  // Up to the rim the hot gas is thin, and its soot with it.
  return thickness(load) * vec2f(1.0, mix(0.35, 1.0, smoothstep(NOZZLE_AT, MOUTH.y - 0.3, p.y)));
}
/** How much stands between a place and what lights it from `way`: through these cells, then through the air's. */
fn shaded(p: vec3f, way: vec3f) -> f32 {
  var sum = 0.0;
  var t = 0.5 * STACK_FINE;
  var long = STACK_FINE;
  for (var k = 0; k < 12; k++) {
    let at = p + (t + 0.5 * long) * way;
    let c = stack_cell(at);
    if (any(c < vec3f(0.0)) || any(c > STACK_CELLS)) { break; }
    let there = uncut(at);
    if (there > 0.0) { sum += there * long * dot(load_thick(at, textureSampleLevel(smoke, ending, c / STACK_CELLS, 0.0)), DIMS); }
    t += long;
    long *= 1.3;
  }
  let on = p + t * way;
  if (on.y > MOUTH.y) { sum += textureSampleLevel(air_lights, ending, air_cell(on) / AIR_CELLS, 0.0)[u32(way.x == 0.0)]; }
  return sum;
}
/** What a metre stops there, by drops and by soot, and what stands between it and the sun, and it and the sky. */
@compute @workgroup_size(8, 4, 4) fn show(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) own: vec3u) {
  let id = brick_at(STACK_BRICKS + group.x) + own;
  let p = stack_place(vec3f(id) + 0.5);
  // The sawn-away half is never seen, but for the stream.
  if (p.z > STACK_FINE && p.y < MOUTH.y - STACK_FINE && (p.y < NOZZLE_AT - STACK_FINE || length(p.xz - MOUTH.xz) > 1.03 * stream_radius(p.y) + 2.0 * STACK_FINE)) {
    textureStore(out, id, vec4f(0.0));
    return;
  }
  let u = stack_wind(p);
  let old = stack_cell(p - asked.share * STACK_STEP * u);
  let new_ = stack_cell(p + (1.0 - asked.share) * STACK_STEP * u);
  // Of four places round it: close up, single cells would show as little cubes.
  var load = vec4f(0.0);
  for (var k = 0u; k < 4u; k++) {
    let beside_ = 0.35 * vec3f(select(-1.0, 1.0, (k & 1u) == 1u), select(-1.0, 1.0, k > 1u), select(-1.0, 1.0, k == 1u || k == 2u));
    load += 0.25 * mix(textureSampleLevel(smoke_before, ending, (old + beside_) / STACK_CELLS, 0.0), textureSampleLevel(smoke, ending, (new_ + beside_) / STACK_CELLS, 0.0), asked.share);
  }
  if (on_rim(p)) { load = vec4f(0.0); }
  textureStore(out, id, vec4f(load_thick(p, load), shaded(p, SUN_WAY), shaded(p, vec3f(0.0, 0.94, 0.34))));
}
