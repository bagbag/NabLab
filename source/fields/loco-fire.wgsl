// The fire's gas in the firebox, computed in cubes of 4 cm and in depth too: air comes up through the bed as fast as the
// draught is, in jets between the coals; gas from the coal burns where it meets air, grows hot, rises and is drawn round
// the brick arch to the tubes. Speeds stand on the cells' left, lower and back faces, m/s. runtime/loco-fire.ts runs it.
struct Fire {
  /** Metres of gas that have come up through the grate: jets and flames are as long whatever the draught. */
  gone: f32,
  /** m/s over the grate now, and by how much more than a step ago. */
  draws: f32,
  more: f32,
  /** All the light of the flames: added up in a step, and its mean over a few steps. */
  sum: atomic<u32>,
  bright: f32,
  /** The mean of `draws` over some seconds: the coal's face follows it. */
  mean: f32,
}
@group(0) @binding(17) var fire_speed: texture_3d<f32>;
/** Shares of unburnt gas and of air in what is there; its temperature, thousands of kelvin; soot. */
@group(0) @binding(18) var fire_load: texture_3d<f32>;
@group(0) @binding(19) var<storage, read> fire_seen: array<f32, 6>;
@group(0) @binding(20) var<storage, read_write> fire_now: Fire;
@group(0) @binding(21) var next_speed: texture_storage_3d<rgba16float, write>;
@group(0) @binding(22) var next_load: texture_storage_3d<rgba16float, write>;
@group(0) @binding(23) var<storage, read_write> fire_pressure: array<f32>;
@group(0) @binding(24) var<storage, read_write> fire_lacks: array<f32>;
/** For each cell: bits 0 to 5, whether gas can go on to the left, right, down, up, back, ahead; bit 6, whether it is free itself. */
@group(0) @binding(25) var<storage, read_write> fire_ways: array<u32>;
/** The way of the draught alone: the flow round the arch for 1 m/s over the grate. */
@group(0) @binding(26) var drawn_speed: texture_3d<f32>;
@group(0) @binding(27) var fire_even: sampler;

/** kg in a cubic metre of what comes out of the bed. */
const HOT_GAS = 0.24;
/** How much of the coal over the grate lets no flame be seen, m. */
const BED_HIDES = 0.12;
/**
 * The tubes are seven metres long and narrow. To press the gas through takes far more than all its bends before them, so each
 * takes its share, the lowest too: pressure before them changes that by only so much of what it would in the open.
 */
const TUBES_GIVE = 0.1;
/** Cells that gas is followed back over in one stride: farther, and it leads through the crown's steps or the arch, and speeds grow without end. */
const FIRE_STRIDE = 3.0;
const IS_FREE = 0u;
const IS_WALL = 1u;
const IS_BED = 2u;
const IS_TUBE = 3u;
fn fire_place(c: vec3i) -> vec3f { return FIRE_LOW + FIRE_CELL * (vec3f(c) + 0.5); }
fn fire_kind(c: vec3i) -> u32 {
  if (c.x < 0 || any(c.yz >= FIRE_CELLS.yz) || c.z < 0) { return IS_WALL; }
  let p = fire_place(c);
  if (c.x >= FIRE_CELLS.x - 1) { return select(IS_WALL, IS_TUBE, c.x == FIRE_CELLS.x - 1 && p.y > TUBES_LOW && p.y < TUBES_HIGH); }
  if (!in_box(p.xy ) || line(p.xy, LOCO_FIREBOX_ARCH_FOOT, LOCO_FIREBOX_ARCH_TIP) < 0.5 * LOCO_FIREBOX_ARCH_THICK) { return IS_WALL; }
  return select(IS_FREE, IS_BED, p.x < LOCO_FIREBOX_FRONT && p.y < grate(p.x) + BED_HIDES);
}
/** m/s into the tubes at this height for 1 m/s over the grate. */
fn fire_takes(c: vec3i) -> f32 { return select(LARGE_TAKE, SMALL_TAKE, fire_place(c).y < TUBES_BETWEEN); }
fn fire_index(c: vec3i) -> i32 { return (c.z * FIRE_CELLS.y + c.y) * FIRE_CELLS.x + c.x; }
fn fire_none(id: vec3u) -> bool { return any(vec3i(id) >= FIRE_CELLS); }
/** kg/s through the bed: the boiler's own; before the engine is set off, what the warm chimney draws. */
fn fire_draught() -> f32 {
  return max(machine.draught, DRAWS * (0.05 + 0.95 * machine.damper) * sqrt(CHIMNEY) / sqrt(1.0 + (machine.bed + machine.fresh) / CHOKES_AIR));
}
/** Where jets come through the bed after so much gas, about 1 in the mean; and where the coal gives gas, 0 to 1. */
fn fire_jets(p: vec3f, gone: f32) -> vec2f {
  let q = vec3f(p.x, 0.45 * gone, p.z);
  let broad = noise3(q * vec3f(5.0, 6.0, 5.0));
  let small = noise3(q * vec3f(11.0, 12.0, 11.0) + 11.0);
  let gives = noise3(q * vec3f(6.0, 4.5, 6.0) + 31.0) * 0.6 + noise3(q * vec3f(13.0, 9.0, 13.0) + 47.0) * 0.4;
  return vec2f(0.15 + 1.1 * (broad + small) * small * 1.5, gives);
}

@compute @workgroup_size(1) fn fire_begin() {
  let draws = fire_draught() / (HOT_GAS * GRATE_AREA);
  fire_now.mean += (draws - fire_now.mean) * 0.01;
  fire_now.more = draws - fire_now.draws;
  fire_now.draws = draws;
  fire_now.gone += (0.3 + draws) * FIRE_STEP;
  let bright = f32(atomicExchange(&fire_now.sum, 0u)) / 1024.0 * FIRE_CELL * FIRE_CELL * FIRE_CELL * FIRE_SHARE;
  fire_now.bright += (bright - fire_now.bright) * 0.35;
}
/** The flow of 1 m/s over the grate before its pressure is known, and what stands where. */
@compute @workgroup_size(4, 4, 4) fn fire_draw(@builtin(global_invocation_id) id: vec3u) {
  if (fire_none(id)) { return; }
  let c = vec3i(id);
  let kind = fire_kind(c);
  var ways = u32(kind == IS_FREE) << 6u;
  for (var k = 0u; k < 6u; k++) {
    var to = vec3i(0);
    to[k >> 1u] = i32(k & 1u) * 2 - 1;
    let there = fire_kind(c + to);
    ways |= u32(kind == IS_FREE && (there == IS_FREE || there == IS_TUBE)) << k;
  }
  let i = fire_index(c);
  fire_ways[i] = ways;
  fire_pressure[i] = 0.0;
  let up = kind == IS_BED || (kind == IS_FREE && fire_kind(c - vec3i(0, 1, 0)) == IS_BED);
  textureStore(next_speed, c, vec4f(select(0.0, fire_takes(c), kind == IS_TUBE), f32(up), 0.0, 0.0));
  textureStore(next_load, c, vec4f(0.0, 0.3, 1.2, 0.0));
}
fn fire_uv(p: vec3f) -> vec3f { return clamp(p, vec3f(0.5), vec3f(FIRE_CELLS) - 0.5) / vec3f(FIRE_CELLS); }
/** m/s at a place in cells. */
fn fire_goes(p: vec3f) -> vec3f {
  return vec3f(textureSampleLevel(fire_speed, fire_even, fire_uv(p + vec3f(0.5, 0.0, 0.0)), 0.0).x,
    textureSampleLevel(fire_speed, fire_even, fire_uv(p + vec3f(0.0, 0.5, 0.0)), 0.0).y,
    textureSampleLevel(fire_speed, fire_even, fire_uv(p + vec3f(0.0, 0.0, 0.5)), 0.0).z);
}
/** Where what is at a place now was a step ago. At full work that is fifty cells back, round the arch's edge. */
fn fire_from(p: vec3f) -> vec3f {
  let long = length(fire_goes(p)) * FIRE_STEP / FIRE_CELL;
  let parts = clamp(ceil(long / FIRE_STRIDE), 2.0, 32.0);
  let k = FIRE_STEP / FIRE_CELL / parts;
  var q = p;
  for (var n = 0.0; n < parts; n += 1.0) { q -= k * fire_goes(q - 0.5 * k * fire_goes(q)); }
  return q;
}
fn fire_held(p: vec3f) -> vec4f { return textureSampleLevel(fire_load, fire_even, fire_uv(p), 0.0); }
/** Between cells with its edges kept: the mean of the places around counts against it, but never past any of them. */
fn fire_kept(p: vec3f) -> vec4f {
  let f = fract(p - 0.5);
  let w = 0.5 * f * (1.0 - f);
  let here = fire_held(p);
  var kept = here;
  var least = here;
  var most = here;
  for (var a = 0u; a < 3u; a++) {
    var to = vec3f(0.0);
    to[a] = 1.0;
    let low = fire_held(p - to);
    let high = fire_held(p + to);
    kept += w[a] * (2.0 * here - low - high);
    least = min(least, min(low, high));
    most = max(most, max(low, high));
  }
  return clamp(kept, least, most);
}
/** All is carried along; heat lifts; the draught pulls. */
@compute @workgroup_size(4, 4, 4) fn fire_carry(@builtin(global_invocation_id) id: vec3u) {
  if (fire_none(id)) { return; }
  let c = vec3i(id);
  let p = vec3f(c) + 0.5;
  let ways = fire_ways[fire_index(c)];
  let place = fire_place(c);
  var speed = vec3f(0.0);
  let more = fire_now.more * textureLoad(drawn_speed, c, 0).xyz;
  let steep = tilt();
  for (var a = 0u; a < 3u; a++) {
    if (((ways >> (2u * a)) & 1u) == 0u) { continue; }
    var at = p;
    at[a] -= 0.5;
    let from_ = fire_from(at);
    let warm = textureSampleLevel(fire_load, fire_even, fire_uv(from_), 0.0).z;
    speed[a] = fire_goes(from_)[a] + more[a] + 9.81 * FIRE_STEP * (warm / 1.4 - 1.0) * vec3f(steep, 1.0, 0.0)[a];
  }
  let kind = fire_kind(c);
  if (kind == IS_TUBE) { speed.x = fire_now.draws * fire_takes(c); }
  if (kind == IS_BED || (kind == IS_FREE && fire_kind(c - vec3i(0, 1, 0)) == IS_BED)) {
    speed.y = fire_now.draws * fire_jets(place, fire_now.gone).x;
  }
  textureStore(next_speed, c, vec4f(speed, 0.0));
  var load = textureLoad(fire_load, c, 0);
  if (kind == IS_FREE) { load = fire_kept(fire_from(p)); }
  textureStore(next_load, c, load);
}
@compute @workgroup_size(4, 4, 4) fn fire_lack(@builtin(global_invocation_id) id: vec3u) {
  if (fire_none(id)) { return; }
  let c = vec3i(id);
  let own = textureLoad(fire_speed, c, 0).xyz;
  var more = -own.x - own.y - own.z;
  if (c.x + 1 < FIRE_CELLS.x) { more += textureLoad(fire_speed, c + vec3i(1, 0, 0), 0).x; }
  if (c.y + 1 < FIRE_CELLS.y) { more += textureLoad(fire_speed, c + vec3i(0, 1, 0), 0).y; }
  if (c.z + 1 < FIRE_CELLS.z) { more += textureLoad(fire_speed, c + vec3i(0, 0, 1), 0).z; }
  let i = fire_index(c);
  fire_lacks[i] = more;
}
fn fire_sweep(id: vec3u, odd: i32, over: f32) {
  // Every other cell of a row, so that no hand is idle.
  var c = vec3i(id);
  c.x = 2 * c.x + ((c.y + c.z + odd) & 1);
  if (any(c >= FIRE_CELLS)) { return; }
  let i = fire_index(c);
  let ways = fire_ways[i];
  if ((ways & 63u) == 0u) { return; }
  let j = FIRE_CELLS.x;
  let k = FIRE_CELLS.x * FIRE_CELLS.y;
  let low = (vec3i(i32(ways)) >> vec3u(0u, 2u, 4u)) & vec3i(1);
  let high = (vec3i(i32(ways)) >> vec3u(1u, 3u, 5u)) & vec3i(1);
  let around_ = f32(low.x) * fire_pressure[i - low.x] + f32(high.x) * fire_pressure[i + high.x]
    + f32(low.y) * fire_pressure[i - low.y * j] + f32(high.y) * fire_pressure[i + high.y * j]
    + f32(low.z) * fire_pressure[i - low.z * k] + f32(high.z) * fire_pressure[i + high.z * k];
  let ways_ = f32(countOneBits(ways & 63u)) - select(0.0, 1.0 - TUBES_GIVE, high.x == 1 && c.x == FIRE_CELLS.x - 2);
  fire_pressure[i] += over * ((around_ - fire_lacks[i]) / ways_ - fire_pressure[i]);
}
@compute @workgroup_size(4, 4, 4) fn fire_even_cells(@builtin(global_invocation_id) id: vec3u) { fire_sweep(id, 0, 1.75); }
@compute @workgroup_size(4, 4, 4) fn fire_odd_cells(@builtin(global_invocation_id) id: vec3u) { fire_sweep(id, 1, 1.75); }
/** The last ones go no farther than they should: what those before leave from cell to cell would shake the flames. */
@compute @workgroup_size(4, 4, 4) fn fire_even_calm(@builtin(global_invocation_id) id: vec3u) { fire_sweep(id, 0, 1.0); }
@compute @workgroup_size(4, 4, 4) fn fire_odd_calm(@builtin(global_invocation_id) id: vec3u) { fire_sweep(id, 1, 1.0); }

/** °C of the coal's face: without air through the bed (`Fire.mean`) it darkens in seconds, though the bed's own heat lasts for minutes. */
fn face_celsius(air: f32) -> f32 { return machine.fire - 400.0 * exp(-air); }
/** What a cell of flame sends out: soot glows, far more so the hotter it is, from dull red over orange to yellow. */
fn fire_glow(t: f32) -> vec3f { return vec3f(1.0, 0.36, 0.075) * exp(-vec3f(16.0, 19.0, 23.5) * (1.0 / max(t, 0.3) - 1.0 / 1.75)); }
/** The rest of a step: the pressure's push, and the burning. */
@compute @workgroup_size(4, 4, 4) fn fire_burn(@builtin(global_invocation_id) id: vec3u) {
  if (fire_none(id)) { return; }
  let c = vec3i(id);
  let i = fire_index(c);
  let ways = fire_ways[i];
  var speed = textureLoad(fire_speed, c, 0).xyz;
  let own = fire_pressure[i];
  if ((ways & 1u) != 0u) { speed.x -= own - fire_pressure[i - 1]; }
  if ((ways & 4u) != 0u) { speed.y -= own - fire_pressure[i - FIRE_CELLS.x]; }
  if ((ways & 16u) != 0u) { speed.z -= own - fire_pressure[i - FIRE_CELLS.x * FIRE_CELLS.y]; }
  let kind = fire_kind(c);
  if (kind == IS_TUBE) { speed.x += TUBES_GIVE * fire_pressure[i - 1]; }
  textureStore(next_speed, c, vec4f(speed, 0.0));
  var load = textureLoad(fire_load, c, 0);
  if (kind == IS_BED) {
    let p = fire_place(c);
    let bed = (0.5 * (machine.fire + face_celsius(fire_now.mean)) + 273.0) / 1000.0 * (1.0 - 0.6 * machine.plug);
    let black = fresh_coal(p);
    let fresh = clamp(machine.fresh / GRATE_AREA / 4.3, 0.0, 1.0);
    let gives = fire_jets(p, fire_now.gone).y;
    // The less air goes through the bed, the more of it leaves as gas; fresh coal gives much, and chills what goes through it.
    let gas = smoothstep(0.57, 0.63, gives + 0.05 * exp(-fire_now.draws) + 0.08 * fresh + 0.12 * black) * smoothstep(0.75, 1.15, bed);
    load = vec4f(gas, 1.0 - gas, bed * (1.0 + 0.10 * gas) - 0.35 * black, gas * (0.45 + 0.4 * black));
  } else if (kind == IS_FREE) {
    let lit_ = smoothstep(0.75, 1.05, load.z);
    // The faster it goes, the faster both mix: only what is mixed burns.
    let mixes = 5.0 + 7.0 * fire_now.draws;
    let burns = min(load.x, load.y) * lit_ * (1.0 - exp(-FIRE_STEP * mixes));
    load.x -= burns;
    load.y -= burns;
    load.z += 1.7 * burns;
    // Soot forms in hot gas without air, and burns in air.
    let soot = load.w * load.y * lit_ * (1.0 - exp(-FIRE_STEP * mixes));
    load.w += FIRE_STEP * 5.0 * load.x * smoothstep(1.2, 1.7, load.z) - soot;
    load.z += 0.6 * soot;
    // It shines, and so it cools, though never below what bricks and bed send back.
    let hot = load.z * load.z;
    load.z -= FIRE_STEP * (hot * hot - 0.5) * (0.04 + 1.2 * min(load.w, 1.0));
    let light = fire_glow(load.z) * min(load.w, 1.0);
    atomicAdd(&fire_now.sum, u32(clamp(light.x + light.y, 0.0, 20.0) * 1024.0));
  }
  textureStore(next_load, c, max(load, vec4f(0.0)));
}
