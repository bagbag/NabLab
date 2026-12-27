// Two plates that are pushed past each other (model/fault.ts, whose steps these are; runtime/fault-grid.ts sets the
// constants). The ground is the staggered grid of grid-elastic.wgsl: node (i, j) holds the speed along the fault at its
// east face and the one across at its south face, the squeezes at the node and the shear at the corner between. Speeds
// and stresses are updated in turn, each from the other, so both stay in place. The columns form a ring.
struct Params {
  jolt: vec2f, // km from the middle
  loads: f32, // MPa a slice that the plates add
  years: f32, // of one slice; 0 while nothing pushes
  rough: f32,
  water: f32, // share of the squeeze that it takes off in the end
  fold: f32, // MPa to take out of the load
}
struct Spot {
  rough: f32, sticks: f32,
  loose: f32, rest: f32, // slip since it last held, and seconds at rest
  speed: f32, slipped: f32, // now, and in this quake
}
struct Clock {
  fastest: atomic<u32>, // the bits of the fastest slip in the last slice
  slices: u32, // in which years passed
  quakes: u32,
  calm: f32, // seconds since the last quake
  load: f32, wet: f32, offset: f32,
  pad: f32,
  shakes: vec2f, // how fast the ground moves on the left and on the right, which fades slowly
  log: array<vec4f, LOG>, // the latest quakes: slices, length and mean slip, and where its middle is in km
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read_write> speeds: array<vec4f>; // now, and a little ahead of it
@group(0) @binding(2) var<storage, read_write> stress: array<vec4f>; // along, across, shear
@group(0) @binding(3) var<storage, read_write> moved: array<vec4f>; // metres along and across, what a step leaves of a speed
@group(0) @binding(4) var<storage, read_write> spots: array<Spot>;
@group(0) @binding(5) var<storage, read_write> clock: Clock;
@group(0) @binding(6) var<storage, read> profile: array<vec2f>; // stress and lag per MPa of load, by row
@group(0) @binding(7) var<storage, read_write> marks: array<vec2f>; // where each node was when the roads were laid, before and now

fn node(i: u32, j: u32) -> u32 { return j * COLUMNS + i; }
fn east(i: u32) -> u32 { return select(i + 1u, 0u, i == COLUMNS - 1u); }
fn west(i: u32) -> u32 { return select(i - 1u, COLUMNS - 1u, i == 0u); }
fn inside(id: vec3u) -> bool { return id.x < COLUMNS && id.y > 0u && id.y < ROWS - 1u; }

/** Seconds, years and load go on; the years only while there is no quake. A quake that is over is written down. */
@compute @workgroup_size(1)
fn fault_clock() {
  let fastest = bitcast<f32>(atomicExchange(&clock.fastest, 0u));
  let before = clock.calm;
  clock.calm = select(before + STEP, 0.0, fastest >= QUAKE);
  let left = node(COLUMNS / 3u, ROW - 32u);
  let right = node(COLUMNS - COLUMNS / 3u, ROW - 32u);
  clock.shakes = max(clock.shakes * exp(-STEP / 7.0), vec2f(length(speeds[left].xy), length(speeds[right].xy)));
  if (clock.calm < CALM) { return; }
  if (before < CALM) {
    var count = 0.0;
    var slip = 0.0;
    var place = 0.0;
    for (var i = 0u; i < COLUMNS; i++) {
      if (spots[i].sticks == 1.0 && spots[i].slipped > 0.02) {
        count += 1.0;
        slip += spots[i].slipped;
        place += f32(i);
      }
    }
    if (count > 1.0) {
      clock.log[clock.quakes % LOG] = vec4f(f32(clock.slices), count * CELL, slip / count, (place / count + 1.0) * CELL - 0.5 * WIDE);
      clock.quakes++;
    }
  }
  if (params.years > 0.0) {
    clock.slices++;
    clock.load += params.loads;
    let soaks = SOAKS * params.years;
    clock.wet += clamp(params.water - clock.wet, -soaks, soaks);
  }
}

@compute @workgroup_size(8, 8)
fn fault_speeds(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id)) { return; }
  let k = node(id.x, id.y);
  let here = stress[k];
  let before = speeds[k].xy;
  let rest = moved[k];
  let pull = vec2f(
    stress[node(east(id.x), id.y)].x - here.x + here.z - stress[k - COLUMNS].z,
    here.z - stress[node(west(id.x), id.y)].z + stress[k + COLUMNS].y - here.y);
  let now = rest.z * (before + PUSH * pull - BACK * rest.xy);
  speeds[k] = vec4f(now, now + AHEAD * (now - before));
  moved[k] = vec4f(rest.xy + STEP * now, rest.zw);
}

@compute @workgroup_size(8, 8)
fn fault_stress(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id)) { return; }
  let k = node(id.x, id.y);
  let here = speeds[k].zw;
  let x = here.x - speeds[node(west(id.x), id.y)].z;
  let y = here.y - speeds[k - COLUMNS].w;
  let shear = speeds[k + COLUMNS].z - here.x + speeds[node(east(id.x), id.y)].w - here.y;
  stress[k] += vec4f(MODULUS * x + LAMBDA * y, LAMBDA * x + MODULUS * y, MU * shear, 0.0);
}

/** What friction does not hold slips. */
@compute @workgroup_size(64)
fn fault_slip(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= COLUMNS) { return; }
  let k = node(i, ROW);
  let e = node(east(i), ROW);
  var spot = spots[i];
  if (clock.calm >= CALM) { spot.slipped = 0.0; }
  let squeeze = 1.0 - (stress[k].y + stress[e].y + stress[k + COLUMNS].y + stress[e + COLUMNS].y) / (4.0 * SQUEEZED);
  let dry = 1.0 - clock.wet;
  let extra = dry * HOLD * spot.sticks * exp(params.rough * spot.rough);
  let most = max(0.0, squeeze) * (dry * MOVING + max(0.0, extra - WEAKENS * spot.loose));
  let now = clock.load + stress[k].z;
  let over = abs(now) - most;
  if (over > 0.0) {
    let by = over * CELL / SHEAR;
    stress[k].z -= sign(now) * over;
    spot.slipped += sign(now) * by;
    spot.loose += by;
    spot.rest = 0.0;
    spot.speed = by / STEP;
    if (spot.sticks == 1.0) { atomicMax(&clock.fastest, bitcast<u32>(spot.speed)); }
  } else {
    spot.speed = 0.0;
    spot.rest += STEP;
    if (spot.rest >= HEALS) { spot.loose = 0.0; }
  }
  spots[i] = spot;
}

/** A click: the ground on one side of it jumps ahead, on the other back. */
@compute @workgroup_size(8, 8)
fn fault_jolt(@builtin(global_invocation_id) id: vec3u) {
  if (all(id.xy == vec2u(0u))) { clock.calm = 0.0; }
  if (!inside(id)) { return; }
  let d = ((vec2f(id.xy) + vec2f(1.0, -f32(ROW) - 0.5) - vec2f(0.5 * f32(COLUMNS), 0.0)) * CELL - params.jolt) / JOLTWIDE;
  speeds[node(id.x, id.y)].x += JOLT * d.y * exp(0.5 * (1.0 - dot(d, d)));
}

/** Takes a part out of the load and gives it to the grid, so that the load stays a small number. Nothing moves. */
@compute @workgroup_size(8, 8)
fn fault_fold(@builtin(global_invocation_id) id: vec3u) {
  if (all(id.xy == vec2u(0u))) {
    clock.load -= params.fold;
    clock.offset += params.fold * PROFILE;
  }
  if (!inside(id)) { return; }
  let k = node(id.x, id.y);
  stress[k].z += params.fold * profile[id.y].x;
  moved[k].x += params.fold * profile[id.y].y;
}

/** New roads, straight across the plates as they lie now. */
@compute @workgroup_size(8, 8)
fn fault_mark(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= COLUMNS || id.y >= ROWS) { return; }
  let k = node(id.x, id.y);
  let side = select(-1.0, 1.0, id.y > ROW);
  marks[k] = vec2f(marks[k].y,
    clock.load * profile[id.y].y + moved[k].x + side * (clock.load * PROFILE + clock.offset));
}
