// The air round the chimney, moved in steps of the same length: what is carried rides with the wind (BFECC), warm
// exhaust rises, then the pressure keeps the air from piling up. The speeds are those over the ground, at a cell's left,
// lower and far face, so that the air stays as it is when the train changes its speed; the box rides with the engine.
// What the air carries lies in cells half as wide. Smokebox and chimney have finer cells of their own
// (fields/loco-chimney.wgsl), from which the stream comes in at the rim. `Machine`, fields/loco-stream.wgsl and
// fields/loco-pressure.wgsl stand in front.
struct Asked { ago: f32, fresh: f32, share: f32, time: f32 } // s from the step's end to now; how far between the last two steps; s
const FOLDS = 0.3; // s that a drawn fold lasts
/** How many groups the smoke's work takes: 8 for each busy block. And the first and the last block along each axis with anything to see. */
struct Work { each: u32, blocks: atomic<u32>, deep: u32, low: array<atomic<i32>, 3>, high: array<atomic<i32>, 3> }
@group(0) @binding(0) var<uniform> asked: Asked;
@group(0) @binding(1) var<storage, read> machine: Machine;
@group(0) @binding(2) var<storage, read> puffs: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> streaming: Stream;
@group(0) @binding(4) var<storage, read> stream: Stream;
@group(0) @binding(9) var ending: sampler;
@group(0) @binding(10) var wind: texture_3d<f32>;
@group(0) @binding(12) var smoke: texture_3d<f32>;
@group(0) @binding(13) var smoke_rode: texture_3d<f32>;
@group(0) @binding(14) var smoke_before: texture_3d<f32>;
@group(0) @binding(16) var eddies: texture_3d<f32>;
@group(0) @binding(17) var evenly: sampler;
@group(0) @binding(18) var near: texture_3d<f32>; // how much exhaust there is at most in and round each block of 8 by 8 by 8 of its cells: as far as a step reaches, and next to it
@group(0) @binding(19) var<storage, read_write> work: Work;
@group(0) @binding(20) var<storage, read_write> busy: array<u32>; // the blocks that hold exhaust, one after the other
@group(0) @binding(21) var<storage, read_write> rests: array<u32>; // for how many steps a block still counts as one

@group(0) @binding(22) var stack_wind: texture_3d<f32>; // of the chimney's cells, as the engine sees it
@group(0) @binding(23) var stack_smoke: texture_3d<f32>;
@group(0) @binding(26) var<storage, read_write> tiles: array<u32>; // of each 4 by 4 by 4 of the smoke's cells: the most a metre stops there, by 1000, after the last step and the one before

const SIZE_F = AIR_CELLS;
const N = vec3i(SIZE_F);
const RIM_J = i32(AIR_RIM.y);
/** The ring's samples lie this far apart, and one that is not over yet is not known: the stream runs that much late. */
const LATE = 1.5 * PUFF_TIME;

/** Of the air as the engine sees it. A wind across would be added here. */
fn drift() -> vec3f { return vec3f(-machine.speed, 0.0, 0.0); }

// ---- What the engine sends up. Only this part knows where the numbers come from.
/** Steam and flue gas, kg/s; the steam's temperature; m3 that a kg of both together fills; how black the gas is, 0 to 1. */
struct Sent { steam: f32, gas: f32, celsius: f32, fills: f32, soot: f32 }
const AIR_HEAVY = 1.28; // kg/m3
const KINDLES = 11.2; // kg of coal that lie on the fire and are not alight yet while the stoker runs full
/** A good fire that the stoker feeds is nearly clear. Dark comes from coal thrown on beside that, from a dull fire and from
 * too little air for what burns. */
fn smoking() -> f32 {
  let burning = smoothstep(500.0, 900.0, machine.fire) * (1.0 - machine.plug);
  return burning * (0.012 + 0.9 * smoothstep(3.0, 25.0, machine.fresh - KINDLES * machine.stoker)
    + 0.22 * (1.0 - smoothstep(900.0, 1100.0, machine.fire)) + 0.4 * smoothstep(0.1, 0.4, machine.burns) * smoothstep(12.0, 7.0, machine.draught / max(machine.burns, 0.02))
    // A hard blast also tears cinders and ash off the fire.
    + 0.02 * min(machine.blast / 5000.0, 1.0));
}
/** What leaves the nozzle and the tubes `ago` s ago: the steam from the solver's ring, the rest as it is now. */
fn sent(ago: f32) -> Sent {
  let back = max(0.0, (ago - machine.mark) / PUFF_TIME - 0.5);
  let k = i32(back);
  let head = i32(machine.head) + 2 * PUFFS;
  let blown = mix(puffs[(head - k) % PUFFS], puffs[(head - k - 1) % PUFFS], fract(back));
  // Standing, a warm engine still lets a little steam go, and its chimney draws a little by itself.
  let steam = max(0.0, blown.x) + 0.009 * smoothstep(1.2, 3.0, machine.bar);
  let gas = max(machine.draught + machine.burns, 0.07);
  let mixed = (2.0 * steam * blown.y + gas * machine.smoke) / (2.0 * steam + gas);
  return Sent(steam, gas, clamp(blown.y, 100.0, 130.0), (287.0 + 174.0 * steam / (steam + gas)) * (273.0 + mixed) / 101325.0, smoking());
}
/** Of what the cocks on the near side blow, the part that is let out: all of it would hide the engine, which is cut open there. */
const NEAR_BLOWS = 0.02;
const JET_FAST = 450.0; // m/s, as fast as steam can leave a hole
/** The other places where steam comes out, in the order of `outlets` in runtime/loco-exhaust.ts. */
fn outlet(k: i32) -> Outlet {
  let place = OUTLET_PLACES[k];
  let up = vec3f(0.0, 1.0, 0.0);
  let near_ = place.z > 0.0;
  switch k {
    // Safety valves and whistle.
    case 0: { return Outlet(place, max(0.8, 1.8 * sqrt(machine.safety)), up, machine.safety, JET_FAST); }
    case 1: {
      let much = 0.032 * machine.whistle * max(0.0, machine.bar - 1.0);
      return Outlet(place, max(0.8, 1.8 * sqrt(much)), vec3f(-0.18, 0.98, 0.0), much, JET_FAST);
    }
    // The injector's overflow under the cab.
    case 2: { return Outlet(place, 0.2, vec3f(0.0, -1.0, 0.0), machine.overflow_blows, 60.0); }
    // The glands of the piston rods leak with what is behind the piston there.
    case 3, 4, 5, 6: {
      let bars = vec4f(machine.rear_crank, machine.rear_far_crank, machine.front_crank, machine.front_far_crank);
      return Outlet(place, 0.1, vec3f(-1.0, 0.0, 0.0), 1e-4 * max(0.0, bars[k - 3] - 1.0), 60.0);
    }
    // Cock and relief valve at each end of the cylinders blow aside onto the ballast.
    default: {
      let blows = array<f32, 8>(machine.rear_head_blows, machine.rear_crank_blows, machine.rear_far_head_blows, machine.rear_far_crank_blows,
        machine.front_head_blows, machine.front_crank_blows, machine.front_far_head_blows, machine.front_far_crank_blows);
      let end = select(-0.25, 0.25, (k & 1) == 1);
      return Outlet(place, 0.5, vec3f(end, -0.55, select(-0.80, 0.80, near_)), blows[k - 7] * select(1.0, NEAR_BLOWS, near_), JET_FAST);
    }
  }
}
/** The speed of the chimney's cells through a wide one's lower face, from the rim down. */
fn mouth_speed(p: vec3f) -> f32 {
  var sum = 0.0;
  for (var n = 0; n < 4; n++) {
    let aside = 0.25 * AIR_FINE * vec3f(f32(2 * (n & 1) - 1), 0.0, f32(2 * (n >> 1u) - 1));
    sum += 0.25 * stack_speed(vec3f(p.x, min(p.y, MOUTH.y), p.z) + aside, 1);
  }
  return sum;
}
/** Once for each of the chimney's shorter steps, before it. */
@compute @workgroup_size(1) fn stream_on() {
  let now = sent(asked.ago + LATE);
  let steam = now.steam;
  let gas = now.gas;
  if (asked.fresh > 0.0) {
    streaming.hot = now.celsius;
    streaming.mean = steam;
  }
  // The chimney's cells still blow what the last step told.
  var through = 0.0;
  for (var n = 0; n < 144; n++) {
    let q = AIR_RIM + vec3f(f32(n % 12) - 5.5, 0.0, f32(n / 12) - 5.5);
    let p = air_place(q);
    let wide = air_place(q + vec3f(0.5, 0.0, 0.5)) - air_place(q - vec3f(0.5, 0.0, 0.5));
    if (length(p.xz - MOUTH.xz) < OPENING) { through += wide.x * wide.z * mouth_speed(p); }
  }
  streaming.fill = clamp(streaming.speed * 3.14159 * OPENING * OPENING / max(through, 1e-3), 0.9, 1.2);
  streaming.hot += (now.celsius - streaming.hot) * STACK_STEP / 0.5;
  // The flow knows air of one weight only. Of the light exhaust's volume and push it can have but one right: the push, which
  // sets the trail's path. So the stream is slower than the true one by the root of their densities.
  streaming.heavy = 1.0 / sqrt(now.fills * AIR_HEAVY);
  streaming.steam = steam / (steam + gas);
  streaming.soot = now.soot;
  streaming.speed = (steam + gas) * now.fills * streaming.heavy / (3.14159 * OPENING * OPENING);
  // And what lifts it is the same in all: less air pushed aside, but in less of a stream.
  streaming.lift = 9.81 * (1.0 - streaming.heavy * streaming.heavy) / streaming.heavy;
  streaming.mean += (steam - streaming.mean) * STACK_STEP / 0.5;
  for (var k = 0; k < OUTLETS; k++) { streaming.outlets[k] = outlet(k); }
}

// ---- The ride. Places are in cells of the wind.
fn wind_at(c: vec3f) -> vec3f {
  return vec3f(textureSampleLevel(wind, ending, (c + vec3f(0.5, 0.0, 0.0)) / SIZE_F, 0.0).x,
    textureSampleLevel(wind, ending, (c + vec3f(0.0, 0.5, 0.0)) / SIZE_F, 0.0).y,
    textureSampleLevel(wind, ending, (c + vec3f(0.0, 0.0, 0.5)) / SIZE_F, 0.0).z);
}
/** Where the air at a place, with the wind `u` there, was `s` seconds before, by the speed half way there. */
fn came(p: vec3f, u: vec3f, s: f32) -> vec3f {
  return air_cell(p - s * (drift() + wind_at(air_cell(p - 0.5 * s * (drift() + u)))));
}
/** What the chimney's cells hold at a place. */
fn stack_load(p: vec3f) -> vec4f { return textureSampleLevel(stack_smoke, ending, stack_cell(p) / vec3f(textureDimensions(stack_smoke)), 0.0); }
fn stack_speed(p: vec3f, k: i32) -> f32 {
  return textureSampleLevel(stack_wind, ending, (stack_cell(p) + 0.5 - face_of(k)) / vec3f(textureDimensions(stack_wind)), 0.0)[k];
}
/** Where in the chimney the air was that came from `p` in or under it. A hard blast comes from farther down in a step than the
 * bore is long: then it is what stood at the waist. */
fn up_bore(p: vec3f) -> vec3f {
  if (p.y >= MOUTH.y || length(p.xz - MOUTH.xz) >= OPENING) { return p; }
  let y = max(p.y, WAIST_AT + STACK_FINE);
  return vec3f(MOUTH.x, y, MOUTH.z) + vec3f(p.x - MOUTH.x, 0.0, p.z - MOUTH.z) * (bore_at(y) / OPENING);
}
fn outside(c: vec3f) -> bool { return any(c < vec3f(0.0)) || any(c > SIZE_F); }
fn face_of(k: i32) -> vec3f { return vec3f(0.5) - 0.5 * vec3f(f32(k == 0), f32(k == 1), f32(k == 2)); }
/** The first part of the ride, with its own pressure: a single long ride across the lip can turn the blast down into its
 * own wake. A quarter keeps a hard blast liveliest; a weaker one needs even halves, or it draws smoke to the boiler.
 * Ease back to one step inside the little box. */
fn first_step(id: vec3u) -> f32 {
  let d = air_place(vec3f(id) + 0.5) - MOUTH;
  let distance_ = max(length(d.xz), abs(d.y) * select(1.0, 4.0, d.y < 0.0));
  let part = mix(0.5, 0.25, smoothstep(4.5, 6.5, stream.mean));
  return part * AIR_STEP * (1.0 - smoothstep(1.0, 1.5, distance_));
}
/** The wind of a step ago at each face, out of `from_`; what comes from outside stands still. */
fn blown_from(from_: texture_3d<f32>, id: vec3u, held: bool, dt: f32) -> vec3f {
  var u = vec3f(0.0);
  for (var k = 0; k < 3; k++) {
    let here = vec3f(id) + face_of(k);
    let c = came(air_place(here), wind_at(here), dt);
    var from_bore = air_place(c);
    if (here.y >= AIR_RIM.y) { from_bore = up_bore(from_bore); }
    if (in_bore(from_bore)) {
      u[k] = stack_speed(from_bore, k) - drift()[k];
      continue;
    }
    if (outside(c)) { continue; }
    u[k] = textureSampleLevel(from_, ending, (c - face_of(k) + 0.5) / SIZE_F, 0.0)[k];
    if (held) {
      // Beyond the eight values it came from, the ride without the correction: cut off there instead, it would only ever add.
      let i = vec3i(floor(c - face_of(k)));
      var low = 1e9;
      var high = -1e9;
      for (var n = 0; n < 8; n++) {
        let v = textureLoad(wind, clamp(i + corner_of(n), vec3i(0), N - 1), 0)[k];
        low = min(low, v);
        high = max(high, v);
      }
      if (u[k] < low || u[k] > high) { u[k] = textureSampleLevel(wind, ending, (c - face_of(k) + 0.5) / SIZE_F, 0.0)[k]; }
    }
    // The outermost cells are the still air outside: did it keep its speed on the way in, it would come in ever faster.
    let rim = saturate(SIZE_F - c);
    u[k] *= rim.x * rim.y * rim.z;
  }
  return u;
}
@compute @workgroup_size(4, 4, 4) fn start_blast(@builtin(global_invocation_id) id: vec3u) {
  let i = vec3u(level.from_) + id;
  var u = vec3f(0.0);
  if (asked.fresh == 0.0) { u = blown_from(wind, i, false, first_step(i)); }
  textureStore(out, i, vec4f(told(vec3i(i), u), 0.0));
}
@compute @workgroup_size(4, 4, 4) fn wind_ride(@builtin(global_invocation_id) id: vec3u) {
  var u = vec3f(0.0);
  if (asked.fresh == 0.0 && !clear(2u * id)) { u = blown_from(wind, id, false, AIR_STEP - first_step(id)); }
  textureStore(out, id, vec4f(u, 0.0));
}
/** There and back shows what the ride blurs, twice. Half of it is put right before the ride proper. The air far from
 * the smoke hardly moves and does without. */
@compute @workgroup_size(4, 4, 4) fn wind_back(@builtin(global_invocation_id) id: vec3u) {
  var u = textureLoad(wind, id, 0).xyz;
  if (asked.fresh == 0.0 && !clear(2u * id)) {
    for (var k = 0; k < 3; k++) {
      let here = vec3f(id) + face_of(k);
      let went = came(air_place(here), wind_at(here), first_step(id) - AIR_STEP);
      // A hard blast travels about 1.4 m per step. Across the lip the return trip can sample
      // the other side of the jet, sharpening the downward flow in its wake.
      if (!outside(went) && length(air_place(here) - MOUTH) > 1.5) {
        u[k] += 0.5 * (u[k] - textureSampleLevel(rode, ending, (went - face_of(k) + 0.5) / SIZE_F, 0.0)[k]);
      }
    }
  }
  textureStore(out, id, vec4f(u, 0.0));
}
/** What the first so many of the other outlets give a place within a step: their push, m/s, and the steam of safety valves and whistle as a share of
 * the air. That of the outlets lower down goes in puffs of its own (fields/loco-low.wgsl). */
fn let_out(p: vec3f, first: i32) -> vec4f {
  var sum = vec4f(0.0);
  for (var k = 0; k < first; k++) {
    let its = stream.outlets[k];
    if (its.much < 1e-4) { continue; }
    let d = p - its.place - its.long * its.way;
    // As wide as a jet is there, but no less than about a cell, and a hard jet no less than two.
    let wide = max(select(0.2, 0.32, its.fast > 100.0), 0.12 * its.long);
    let far = dot(d, d) / (wide * wide);
    if (far > 6.0) { continue; }
    let kilos = AIR_STEP * its.much * 0.18 / (wide * wide * wide) * exp(-far) / AIR_HEAVY;
    sum += kilos * vec4f(its.fast * its.way, select(0.0, 1.0 / stream.heavy, k < 2));
  }
  return sum;
}
/** The ride proper, and what pushes the air. */
@compute @workgroup_size(4, 4, 4) fn wind_mend(@builtin(global_invocation_id) id: vec3u) {
  let q = vec3i(id);
  var u = vec3f(0.0);
  if (asked.fresh == 0.0) {
    let still_ = clear(2u * id);
    u = blown_from(rode, id, !still_, AIR_STEP - first_step(id));
    // Exhaust is lighter than the air around it.
    u.y += AIR_STEP * stream.lift * textureSampleLevel(smoke, ending, (vec3f(id) + face_of(1)) / SIZE_F, 0.0).x;
    u += let_out(air_place(vec3f(id) + 0.5), OUTLETS).xyz;
  }
  if (q.y == 0) { u.y = 0.0; }
  textureStore(out, id, vec4f(told(q, u), 0.0));
}
/** In the engine or the tender. */
fn aboard(p: vec3f) -> bool { return p.y < train_top(p.x) && abs(p.z) < 1.1 && length(p.xz - MOUTH.xz) > 1.2 * OPENING; }
/** What is in a cell of a grid whose `metres` begin at `base`: 0 air, 1 the chimney's stream, 2 the train, 3 the ground. The wind of the
 * last three is told, not worked out. */
fn solid(q: vec3i, base: i32) -> i32 {
  let p = vec3f(metres[base + q.x].w, metres[base + HIGH + q.y].w, metres[base + SIDE + q.z].w);
  if (p.y > MOUTH.y) { return 0; }
  if (p.y < ground_at(p.z)) { return 3; }
  if (p.y > MOUTH.y - 0.5 && length(p.xz - MOUTH.xz) < OPENING) { return 1; }
  return select(0, 2, aboard(p));
}
fn open_end(q: vec3i) -> bool { return any(q == N - 1); }
/** The chimney's faces have the speed that its own cells found, of which they take the middle over their width. */
fn told(q: vec3i, u: vec3f) -> vec3f {
  if (q.y > RIM_J) { return u; }
  var v = u;
  let here = within(q);
  let under_ = within(q - vec3i(0, 1, 0));
  let before_ = within(q - vec3i(1, 0, 0));
  // Along the train's top and sides the air slides: it is held back over centimetres only, not over a cell.
  if (here > 0 || before_ > 0) { v.x = select(-drift().x, 0.0, here == 2 && before_ == 2); }
  if (here > 0 || within(q - vec3i(0, 0, 1)) > 0) { v.z = -drift().z; }
  // The ground stands still.
  if (here == 3 || under_ == 3) { v.y = 0.0; }
  if (here == 3 || within(q - vec3i(0, 0, 1)) == 3) { v.z = 0.0; }
  if (here == 3 || before_ == 3) { v.x = 0.0; }
  if (here == 1 || under_ == 1) {
    let p = air_place(vec3f(q) + face_of(1));
    v.y = stream.fill * mouth_speed(p);
  } else if (here == 2 || under_ == 2) {
    v.y = 0.0;
  }
  return v;
}

// ---- What the air carries, in cells half as wide
/** The cell of the smoke that a group and its member work on. */
fn busy_at(group: vec3u, member: vec3u) -> vec3u {
  let block = busy[group.y];
  return 8u * vec3u(block & 255u, (block >> 8u) & 255u, block >> 16u) + 4u * vec3u(group.x & 1u, (group.x >> 1u) & 1u, group.x >> 2u) + member;
}
const TILES = vec3i(SIZE_F) / 2;
fn tile_at(t: vec3i) -> i32 { return (t.z * TILES.y + t.y) * TILES.x + t.x; }
var<workgroup> thickest: atomic<u32>;
/** In clear air there is nothing to do: most of the box. */
fn clear(id: vec3u) -> bool { return textureLoad(near, id / 8u, 0).x < 1e-4; }
@compute @workgroup_size(4, 4, 4) fn crowd(@builtin(global_invocation_id) id: vec3u) {
  var most = 0.0;
  for (var n = 0; n < 64; n++) {
    let c = 4.0 * vec3f(id) + vec3f(vec3i(n & 3, (n >> 2u) & 3, n >> 4u)) + 0.5;
    most = max(most, textureSampleLevel(smoke, ending, c / SIZE_F, 0.0).x);
  }
  // Where steam is let out, there is work in clear air too, first of all over the chimney.
  let mouth = air_place(4.0 * vec3f(id) + 2.0) - MOUTH;
  if (length(mouth.xz) < 1.0 && mouth.y > -0.5 && mouth.y < 1.5 + 1.5 * AIR_STEP * stream.speed) { most = max(most, 0.01); }
  for (var k = 0; k < 2; k++) {
    let its = stream.outlets[k];
    if (its.much > 1e-4 && distance(mouth + MOUTH, its.place + its.long * its.way) < 1.6) { most = max(most, 0.01); }
  }
  textureStore(out, id, vec4f(most));
}
@compute @workgroup_size(1) fn crowd_new() {
  work.each = 8u;
  atomicStore(&work.blocks, 0u);
  work.deep = 1u;
  for (var k = 0; k < 3; k++) {
    atomicStore(&work.low[k], 1000);
    atomicStore(&work.high[k], -1000);
  }
}
@compute @workgroup_size(4, 4, 4) fn crowd_near(@builtin(global_invocation_id) id: vec3u) {
  let last = vec3i(textureDimensions(near)) - 1;
  var most = vec2f(0.0);
  for (var n = 0; n < 125; n++) {
    let step_ = vec3i(n % 5, (n / 5) % 5, n / 25) - 2;
    let v = textureLoad(near, clamp(vec3i(id) + step_, vec3i(0), last), 0).x;
    most.x = max(most.x, v);
    if (all(abs(step_) < vec3i(2))) { most.y = max(most.y, v); }
  }
  // Only the blast gets farther than one block in a step.
  let mouth = air_place(4.0 * vec3f(id) + 2.0) - MOUTH;
  if (length(mouth.xz) > 3.0 || mouth.y > 12.0) { most.x = most.y; }
  textureStore(out, id, vec4f(most, 0.0, 0.0));
  if (most.y >= 1e-4) {
    for (var k = 0; k < 3; k++) {
      atomicMin(&work.low[k], i32(id[k]));
      atomicMax(&work.high[k], i32(id[k]));
    }
  }
  // A block that has emptied is written for some steps more, until none of the volumes that take turns holds anything there.
  let size = vec3u(last + 1);
  let i = (id.z * size.y + id.y) * size.x + id.x;
  if (most.x >= 1e-4 || asked.fresh > 0.0) { rests[i] = 8u; } else if (rests[i] > 0u) { rests[i] -= 1u; }
  if (rests[i] > 0u) { busy[atomicAdd(&work.blocks, 1u)] = id.x | (id.y << 8u) | (id.z << 16u); }
}
/** The load of a step ago for a cell, out of `rides`, or from the chimney's cells where it comes out of them. */
fn borne(rides: texture_3d<f32>, here: vec3f, held: bool) -> vec4f {
  let c = came(air_place(here), wind_at(here), AIR_STEP);
  if (outside(c)) { return vec4f(0.0); }
  var from_ = air_place(c);
  if (here.y > AIR_RIM.y) { from_ = up_bore(from_); }
  // From under the rim it comes only up through the chimney's mouth, not through its wall or that of the smokebox.
  let from_stack = select(f32(in_bore(from_) && here.y > AIR_RIM.y), in_stack(from_), from_.y > MOUTH.y);
  var load = vec4f(0.0);
  if (from_stack > 0.0) { load = stack_load(from_); }
  if (from_stack == 1.0) { return load; }
  var air = textureSampleLevel(rides, ending, c / SIZE_F, 0.0);
  if (held) {
    // Beyond the eight values it came from, the ride without the correction: cut off there instead, it would only ever add.
    let i = vec3i(floor(2.0 * c - 0.5));
    var low = vec4f(1e9);
    var high = vec4f(-1e9);
    for (var n = 0; n < 8; n++) {
      let v = textureLoad(smoke, clamp(i + corner_of(n), vec3i(0), 2 * N - 1), 0);
      low = min(low, v);
      high = max(high, v);
    }
    air = select(air, textureSampleLevel(smoke, ending, c / SIZE_F, 0.0), (air < low) | (air > high));
  }
  return mix(air, load, from_stack);
}
@compute @workgroup_size(4, 4, 4) fn smoke_ride(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) member: vec3u) {
  let id = busy_at(group, member);
  var load = vec4f(0.0);
  if (asked.fresh == 0.0 && !clear(id)) { load = borne(smoke, 0.5 * (vec3f(id) + 0.5), false); }
  textureStore(out, id, load);
}
@compute @workgroup_size(4, 4, 4) fn smoke_back(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) member: vec3u) {
  let id = busy_at(group, member);
  var load = vec4f(0.0);
  if (asked.fresh == 0.0 && !clear(id)) {
    load = textureLoad(smoke, id, 0);
    let c = 0.5 * (vec3f(id) + 0.5);
    let p = air_place(c);
    let went = came(p, wind_at(c), -AIR_STEP);
    if (!outside(went)) { load += 0.5 * (load - textureSampleLevel(smoke_rode, ending, went / SIZE_F, 0.0)); }
  }
  textureStore(out, id, load);
}
@compute @workgroup_size(4, 4, 4) fn smoke_mend(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) member: vec3u) {
  let id = busy_at(group, member);
  atomicMax(&thickest, u32(1000.0 * dot(mended(id), vec4f(0.0, 0.0, 70.0, 2700.0))));
  workgroupBarrier();
  if (all(member == vec3u(0u))) {
    let t = 2 * tile_at(vec3i(id / 4u));
    tiles[t + 1] = tiles[t];
    tiles[t] = atomicLoad(&thickest);
  }
}
/** Writes a cell's load and gives it. */
fn mended(id: vec3u) -> vec4f {
  let c = 0.5 * (vec3f(id) + 0.5);
  let p = air_place(c);
  // The outermost cells are the air outside: clean, so that air that comes in there brings no smoke back.
  let edge_ = any(c > SIZE_F - 1.0) || c.x < 1.0 || c.z < 1.0;
  if (clear(id) || edge_ || aboard(p) || (p.y < MOUTH.y && length(p.xz - MOUTH.xz) < 1.2 * OPENING) || p.y < ground_at(p.z) - 0.3) {
    textureStore(out, id, vec4f(0.0));
    return vec4f(0.0);
  }
  var load = vec4f(0.0);
  if (asked.fresh == 0.0) { load = borne(smoke_rode, c, true); }
  let more = min(let_out(p, 2).w, max(0.0, 1.0 - load.x));
  load += vec4f(more, more, 0.0, 0.0);
  load.w = settling(load, machine.smoke, AIR_STEP);
  textureStore(out, id, load);
  return load;
}

// ---- What the picture reads: between the last two steps, each carried to the moment shown
@compute @workgroup_size(4, 4, 4) fn show(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) member: vec3u, @builtin(local_invocation_index) own_: u32) {
  let id = busy_at(group, member);
  // Whether there is smoke within 8 of its cells, about as far as the folds, the ride and the look toward the sun reach.
  for (var k = i32(own_); k < 125; k += 64) {
    let t = vec3i(id / 4u) + vec3i(k % 5, (k / 5) % 5, k / 25) - 2;
    if (all(t >= vec3i(0)) && all(t < TILES)) { atomicMax(&thickest, max(tiles[2 * tile_at(t)], tiles[2 * tile_at(t) + 1])); }
  }
  workgroupBarrier();
  // Less than 0.003 a metre shows nothing. Only the blast goes farther than that in a step: round the chimney all is worked out.
  if ((atomicLoad(&thickest) < 3u && distance(air_place(0.5 * (vec3f(id) + 0.5)), MOUTH) > 4.0) || textureLoad(near, id / 8u, 0).y < 1e-4) {
    textureStore(out, id, vec4f(0.0));
    return;
  }
  let c = 0.5 * (vec3f(id) + 0.5);
  let p = air_place(c);
  let u = wind_at(c) + drift();
  let a = asked.share;
  // Finer folds than the cells hold, everywhere by the same share: drawn, but each goes a while with the air where it is, and
  // passes over into another.
  let wide = air_wide(c);
  let turn_ = fract(vec2f(asked.time / FOLDS, asked.time / FOLDS + 0.5));
  let fresh_ = floor(vec2f(asked.time / FOLDS, asked.time / FOLDS + 0.5));
  var folds = vec3f(0.0);
  for (var k = 0; k < 2; k++) {
    let own = air_cell(p - (turn_[k] - 0.5) * FOLDS * u) / 2.4 + vec3f(3.7, 5.3, 7.1) * fresh_[k];
    folds += (1.0 - abs(2.0 * turn_[k] - 1.0)) * (uneven(own) + 0.6 * uneven(2.3 * own.yzx + 1.7).zxy);
  }
  // Close to the chimney the wind folds the smoke by itself; farther back it cannot in cells so wide.
  let q = p + mix(0.6, 1.3, smoothstep(0.1, 0.25, wide)) * wide * smoothstep(0.0, 1.2, max(p.y - MOUTH.y, length(p.xz - MOUTH.xz) - 1.0)) * folds;
  let old = air_cell(q - a * AIR_STEP * u);
  let new_ = air_cell(q + (1.0 - a) * AIR_STEP * u);
  // Of four places round it: close up, single cells would show as little cubes.
  var load = vec4f(0.0);
  for (var k = 0u; k < 4u; k++) {
    let beside_ = 0.22 * vec3f(select(-1.0, 1.0, (k & 1u) == 1u), select(-1.0, 1.0, k > 1u), select(-1.0, 1.0, k == 1u || k == 2u));
    load += 0.25 * mix(textureSampleLevel(smoke_before, ending, (old + beside_) / SIZE_F, 0.0), textureSampleLevel(smoke, ending, (new_ + beside_) / SIZE_F, 0.0), a);
  }
  // At the box's ends the thin parts go first, so that no edge shows.
  let low = air_place(vec3f(0.0));
  let high = air_place(SIZE_F);
  let left = smoothstep(0.1, 4.0, high.y - p.y) * smoothstep(0.1, 3.0, high.z - abs(p.z)) * smoothstep(0.1, 1.5, high.x - p.x) * smoothstep(0.1, 7.0, p.x - low.x) * smoothstep(0.0, 0.4, p.y - low.y)
    // What lies in the ground's own cells does not move.
    * smoothstep(-0.05, 0.2, p.y - ground_at(p.z));
  let thick = thickness(load);
  let ends = left * max(0.0, 1.0 - 8.0 * (1.0 - left) / max(thick.x + thick.y, 1e-3));
  let close = thickness(textureSampleLevel(smoke, ending, air_cell(q + 0.7 * wide * SUN_WAY) / SIZE_F, 0.0));
  textureStore(out, id, vec4f(thick * ends, load.x, 1.4 * wide * dot(close, DIMS) * ends));
}
/** How much stands between a place and the sun (from 10 cm on, as the picture looks up the rest) and between it and the sky. */
@compute @workgroup_size(4, 4, 4) fn light(@builtin(global_invocation_id) id: vec3u) {
  if (clear(2u * id)) {
    textureStore(out, id, vec4f(0.0));
    return;
  }
  let p = air_place(vec3f(id) + 0.5);
  var sum = vec2f(0.0);
  let wide = air_wide(vec3f(id) + 0.5);
  var t = 1.4 * wide;
  for (var k = 0; k < 9; k++) {
    let long = wide * pow(1.42, f32(k));
    let toward = air_cell(p + (t + 0.5 * long) * SUN_WAY) / SIZE_F;
    let up = air_cell(p + (t + 0.5 * long) * vec3f(0.0, 0.94, 0.34)) / SIZE_F;
    if (all(toward > vec3f(0.0)) && all(toward < vec3f(1.0))) { sum.x += long * dot(textureSampleLevel(smoke, ending, toward, 0.0).xy, DIMS); }
    if (all(up > vec3f(0.0)) && all(up < vec3f(1.0))) { sum.y += long * dot(textureSampleLevel(smoke, ending, up, 0.0).xy, DIMS); }
    t += long;
  }
  textureStore(out, id, vec4f(sum, 0.0, 0.0));
}
