// Growth by the dielectric breakdown model (runtime/grid-solvers/growth.ts): lightning and crystals. The grown cells
// hold the seed's potential 1 and the ground 0; a slice solves the field between them (fields/poisson-solve.wgsl,
// composed before this file, warm-started) and lets cells beside the grown ones join with a chance that rises as the
// field across them to the exponent. A cell remembers the neighbour it grew from, so the path from the ground back to
// the seed is known when a tip lands.
//
// What grows lives in `scalars` (the runtime's accumulator, which Restart clears and slices do not rotate): plane 0 is
// the solve's sums and, in the slots it leaves free, the numbers below; plane 1 the tick a cell grew at (0 empty),
// plane 2 the neighbour it grew from (1 to 8 in reading order), plane 3 whether it lies on the struck path.

// growth_key() once these numbers belong to this grid; a resample or Restart leaves another. Negative where the growth is given
// (runtime/bolt-grid.ts): then no slice runs, plane 0 past these numbers holds the potential, and the ticks may lie ahead.
const GROWTH_KEY = 8u;
const GROWTH_TICK = 9u; // slices since this growth began, from 1
const GROWTH_LANDED = 10u; // the tick a tip reached the ground, 0 before
const GROWTH_ROUND = 11u; // growths so far, which seeds the chances: every bolt is another, and Restart replays them
const GROWTH_STRIKE = 12u; // the ground cell that was reached, + 1; negative once the next growth is asked for
const GROWTH_PEAK = 13u; // the strongest field beside the growth in this slice, 0 to grow nothing
const GROWTH_ORIGIN = 14u; // where growth left the seed, + 1; negative in the slice it does
const GROWTH_FRAMES = 15u; // advances since the last landing

// Slices the solve gets to settle before anything grows.
const GROWTH_SETTLE = 16.0;
const GROWTH_RATE = 120.0; // slices a scene second
// A frame at 120 a second: flashes stay a second apart however fast the scene runs.
const GROWTH_FLASH_FRAMES = 120.0;

struct GrowthSlice { index: u32, pad0: u32, pad1: u32, pad2: u32, }
@group(0) @binding(9) var<uniform> slice: GrowthSlice;

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return false;
}

@compute @workgroup_size(8, 8)
fn growth_poke(@builtin(global_invocation_id) id: vec3u) {
}

fn growth_grown(i: u32) -> bool {
  return scalars[ps_n() + i] > 0.0;
}

fn growth_seed(i: u32) -> bool {
  return medium[2u * ps_n() + i] > 0.0;
}

fn growth_ground(i: u32) -> bool {
  return medium[3u * ps_n() + i] > 0.0;
}

fn ps_held(i: u32) -> bool {
  return growth_grown(i) || growth_seed(i) || growth_ground(i);
}

fn ps_ground(i: u32) -> f32 {
  return 0.0;
}

fn ps_held_value(i: u32) -> f32 {
  return select(0.0, 1.0, growth_grown(i) || growth_seed(i));
}

fn growth_key() -> f32 {
  return f32(4096u * (ps.shape.nodes.x & 1023u) + ps.shape.nodes.y);
}

// The step to neighbour 1 to 8, in reading order around the cell.
fn growth_step(code: u32) -> vec2i {
  let k = i32(code) - select(1, 0, code > 4u);
  return vec2i(k % 3 - 1, k / 3 - 1);
}

fn growth_inside(p: vec2i) -> bool {
  return all(p >= vec2i(0)) && all(p < vec2i(ps.shape.nodes));
}

fn growth_index(p: vec2i) -> u32 {
  return u32(p.y) * ps.shape.nodes.x + u32(p.x);
}

// Two uniform draws in (0, 1] for a cell in this slice (pcg3d, Jarzynski and Olano, JCGT 9(3), 2020).
fn growth_draw(p: vec2u) -> vec2f {
  let tick = u32(scalars[GROWTH_TICK]) + 65536u * u32(scalars[GROWTH_ROUND]);
  var v = vec3u(p, tick) * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  return (vec2f(v.xy >> vec2u(8u)) + 1.0) / 16777216.0;
}

// Whether growths follow each other by themselves.
fn growth_storm() -> bool {
  return ps.b.y > 0.0;
}

// The clock: the next slice of this growth, or the first of a new one after the pause or once one is asked for. Until
// the first is, it stands.
@compute @workgroup_size(1)
fn growth_clock() {
  if (scalars[GROWTH_KEY] != growth_key()) {
    for (var k = GROWTH_KEY; k <= GROWTH_FRAMES; k++) {
      scalars[k] = 0.0;
    }
    scalars[GROWTH_KEY] = growth_key();
  }
  if (slice.index == 0u) {
    scalars[GROWTH_FRAMES] += 1.0;
  }
  let landed = scalars[GROWTH_LANDED];
  let asked = slice.index == 0u && ps.a.y < 0.5 / GROWTH_RATE;
  if (asked && landed > 0.0) {
    scalars[GROWTH_STRIKE] = -abs(scalars[GROWTH_STRIKE]);
  }
  let over = scalars[GROWTH_STRIKE] < 0.0 || (growth_storm() && scalars[GROWTH_TICK] - landed >= ps.b.y);
  let due = landed > 0.0 && over && scalars[GROWTH_FRAMES] >= GROWTH_FLASH_FRAMES;
  if (!asked && !growth_storm() && scalars[GROWTH_TICK] == 0.0) {
    return;
  }
  if (due || (asked && landed == 0.0 && scalars[GROWTH_TICK] > 0.0)) {
    scalars[GROWTH_TICK] = 0.0;
    scalars[GROWTH_LANDED] = 0.0;
    scalars[GROWTH_STRIKE] = 0.0;
    scalars[GROWTH_ORIGIN] = 0.0;
    scalars[GROWTH_ROUND] += 1.0;
  }
  scalars[GROWTH_TICK] += 1.0;
}

@compute @workgroup_size(8, 8)
fn growth_clear(@builtin(global_invocation_id) id: vec3u) {
  if (ps_outside(id) || scalars[GROWTH_TICK] != 1.0) {
    return;
  }
  let i = ps_node(id);
  for (var plane = 1u; plane < 4u; plane++) {
    scalars[plane * ps_n() + i] = 0.0;
  }
}

var<workgroup> growth_best: array<vec2f, 64>;

// The field across a cell that may grow, into z's scratch, and the neighbour it would grow from, into r's. A workgroup
// leaves its strongest and that cell in the partial sums.
@compute @workgroup_size(8, 8)
fn growth_weigh(
  @builtin(global_invocation_id) id: vec3u,
  @builtin(local_invocation_index) li: u32,
  @builtin(workgroup_id) wg: vec3u,
  @builtin(num_workgroups) nwg: vec3u,
) {
  var field = 0.0;
  if (!ps_outside(id) && scalars[GROWTH_LANDED] == 0.0 && scalars[GROWTH_TICK] > GROWTH_SETTLE) {
    let i = ps_node(id);
    let draw = growth_draw(id.xy);
    let ground = growth_ground(i);
    var parent = 0u;
    if (!growth_grown(i) && !growth_seed(i)) {
      var near = 0u;
      var closest = 9.0;
      for (var code = 1u; code <= 8u; code++) {
        let step = growth_step(code);
        let q = vec2i(id.xy) + step;
        if (!growth_inside(q)) {
          continue;
        }
        let j = growth_index(q);
        let grown = growth_grown(j);
        near += u32(grown);
        // The nearest neighbour is the parent, a grown one before the seed, and chance picks among equals.
        let far = length(vec2f(step)) + select(0.3, 0.0, grown) + 0.1 * fract(draw.y * f32(code) * 7.13);
        if ((grown || growth_seed(j)) && far < closest) {
          closest = far;
          parent = code;
        }
      }
      // A cell with more grown neighbours lies beside a branch, not ahead of one: leaving it out keeps branches thin.
      if (parent > 0u && (near <= 2u || ground)) {
        let from_seed = growth_seed(growth_index(vec2i(id.xy) + growth_step(parent)));
        field = max(1.0 - third[4u * i], 0.0) / length(vec2f(growth_step(parent)));
        field *= select(1.0, ps.b.w, from_seed && scalars[GROWTH_ORIGIN] != 0.0);
      }
    }
    third[4u * i + 1u] = f32(parent);
    third[4u * i + 2u] = field;
    // The first cell to leave the seed is the strongest with some luck, so bolts start at different places.
    if (scalars[GROWTH_ORIGIN] == 0.0) {
      field *= 0.6 + 0.8 * draw.x;
    }
    growth_best[li] = vec2f(field, f32(i));
  } else {
    growth_best[li] = vec2f(0.0);
  }
  workgroupBarrier();
  for (var s = 32u; s > 0u; s >>= 1u) {
    if (li < s && growth_best[li + s].x > growth_best[li].x) {
      growth_best[li] = growth_best[li + s];
    }
    workgroupBarrier();
  }
  if (li == 0u) {
    let at = PS_PART + 2u * (wg.y * nwg.x + wg.x);
    scalars[at] = growth_best[0].x;
    scalars[at + 1u] = growth_best[0].y;
  }
}

@compute @workgroup_size(1)
fn growth_peak() {
  let groups = (ps.shape.nodes + vec2u(7u)) / vec2u(8u);
  var best = vec2f(0.0);
  for (var g = 0u; g < groups.x * groups.y; g++) {
    let at = vec2f(scalars[PS_PART + 2u * g], scalars[PS_PART + 2u * g + 1u]);
    best = select(best, at, at.x > best.x);
  }
  scalars[GROWTH_PEAK] = best.x;
  if (best.x > 0.0 && scalars[GROWTH_ORIGIN] == 0.0) {
    scalars[GROWTH_ORIGIN] = -best.y - 1.0;
  }
}

// How long a cell would take to grow, into p's scratch: exponential with the rate (field / strongest)^exponent, so the
// shortest wins with the chance the model gives it. A slice lasts 1.
@compute @workgroup_size(8, 8)
fn growth_race(@builtin(global_invocation_id) id: vec3u) {
  if (ps_outside(id)) {
    return;
  }
  let i = ps_node(id);
  let field = third[4u * i + 2u];
  var wait = 1e30;
  if (scalars[GROWTH_PEAK] > 0.0 && field > 0.0) {
    if (scalars[GROWTH_ORIGIN] < 0.0) {
      wait = select(1e30, 0.0, f32(i) == -scalars[GROWTH_ORIGIN] - 1.0);
    } else {
      wait = -log(growth_draw(id.xy).x) / (ps.a.w * pow(field / scalars[GROWTH_PEAK], ps.a.z) + 1e-30);
    }
  }
  third[4u * i + 3u] = wait;
}

// A cell grows if it is done within the slice and before every other within two cells, so a tip stays one cell wide.
@compute @workgroup_size(8, 8)
fn growth_grow(@builtin(global_invocation_id) id: vec3u) {
  if (ps_outside(id)) {
    return;
  }
  let i = ps_node(id);
  let wait = third[4u * i + 3u];
  if (wait >= 1.0) {
    return;
  }
  for (var y = -2; y <= 2; y++) {
    for (var x = -2; x <= 2; x++) {
      let q = vec2i(id.xy) + vec2i(x, y);
      if ((x != 0 || y != 0) && growth_inside(q)) {
        let j = growth_index(q);
        let other = third[4u * j + 3u];
        if (other < wait || (other == wait && j < i)) {
          return;
        }
      }
    }
  }
  scalars[ps_n() + i] = scalars[GROWTH_TICK];
  scalars[2u * ps_n() + i] = third[4u * i + 1u];
  if (growth_ground(i)) {
    // Two tips landing in one slice race here, and either will do.
    scalars[GROWTH_STRIKE] = f32(i + 1u);
  }
}

// Once a tip has landed, marks the path back to the seed.
@compute @workgroup_size(1)
fn growth_trace() {
  scalars[GROWTH_ORIGIN] = abs(scalars[GROWTH_ORIGIN]);
  if (scalars[GROWTH_STRIKE] == 0.0 || scalars[GROWTH_LANDED] > 0.0) {
    return;
  }
  scalars[GROWTH_LANDED] = scalars[GROWTH_TICK];
  scalars[GROWTH_FRAMES] = 0.0;
  var i = u32(scalars[GROWTH_STRIKE]) - 1u;
  for (var walked = 0u; walked < 16384u && growth_grown(i); walked++) {
    scalars[3u * ps_n() + i] = 1.0;
    let nx = ps.shape.nodes.x;
    let q = vec2i(i32(i % nx), i32(i / nx)) + growth_step(u32(scalars[2u * ps_n() + i]));
    if (!growth_inside(q)) {
      return;
    }
    i = growth_index(q);
  }
}

// The published block at word `offset` of the shared `gridOutputs`: Light, Age and Potential, then their strands
// (`fp_strands` in runtime/field-wgsl.ts reads them).
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

fn growth_strand(parent: f32, halfWidth: f32, light: f32) -> f32 {
  return parent + 16.0 * clamp(round(32.0 * halfWidth), 1.0, 31.0) + clamp(light, 0.0, 0.998);
}

// Seconds since the last stroke, and how strong it was. The struck path often flashes again, twice at most: that and
// GROWTH_FLASH_FRAMES keep it at three flashes a second. Gentle motion takes one.
fn growth_stroke(since: f32) -> vec2f {
  let draw = fract((scalars[GROWTH_ROUND] + 1.0) * vec2f(0.61803, 0.75488));
  let last = select(floor(3.0 * draw.x), 0.0, ps.b.z > 0.0);
  let gap = 0.25 + 0.15 * draw.y;
  let stroke = clamp(floor(since / gap), 0.0, last);
  return vec2f(since - gap * stroke, select(1.0, 0.75, stroke > 0.0));
}

// A soft flicker somewhere inside the seed every GROWTH_FLICKER seconds, between the strikes.
const GROWTH_FLICKER = 1.4;
fn growth_flicker(id: vec2u, phi: f32) -> f32 {
  let time = scalars[GROWTH_TICK] / (GROWTH_RATE * GROWTH_FLICKER);
  let beat = u32(scalars[GROWTH_ROUND]) * 64u + u32(time);
  let place = fract(f32(beat) * vec2f(0.61803, 0.75488));
  let nodes = vec2f(ps.shape.nodes);
  let far = (vec2f(id) - vec2f(0.15 + 0.7 * place.x, 0.03 + 0.09 * place.y) * nodes) / (0.13 * nodes.y);
  let swell = sin(3.14159265 * min(fract(time) / 0.6, 1.0));
  return swell * swell * exp(-dot(far, far)) * pow(max(phi, 0.0), 6.0);
}

@compute @workgroup_size(8, 8)
fn growth_output(@builtin(global_invocation_id) id: vec3u) {
  if (ps_outside(id)) {
    return;
  }
  let n = ps_n();
  let i = ps_node(id);
  let given = scalars[GROWTH_KEY] < 0.0;
  let phi = select(current[4u * i], select(1.0, scalars[i], i > 15u), given);
  let tick = scalars[GROWTH_TICK];
  let landed = scalars[GROWTH_LANDED];
  let since = (tick - landed) / GROWTH_RATE;
  // All of it fades just before the next growth, if one comes by itself. The cloud flickers until the last has landed.
  let left = select(1.0, smoothstep(0.0, 0.5, (landed + ps.b.y - tick) / GROWTH_RATE), landed > 0.0 && growth_storm());
  // A flash: a quick rise, a slow fall and an afterglow. Gentle motion takes a slower and weaker one.
  let gentle = ps.b.z > 0.0;
  let power = ps.b.x * select(1.0, 0.35, gentle);
  let rise = select(0.03, 0.2, gentle);
  let stroke = growth_stroke(since);
  let flash = select(0.0, stroke.y * power * (1.0 - exp(-stroke.x / rise)) * exp(-stroke.x / 0.3), landed > 0.0);

  var light = 0.0;
  var age = 0.0;
  if (growth_grown(i) && scalars[n + i] <= tick) {
    let born = scalars[n + i];
    let parent = scalars[2u * n + i];
    let old = (tick - born) / GROWTH_RATE;
    let leader = 0.3 + 0.55 * exp(-old / 0.15);
    if (landed == 0.0) {
      light = growth_strand(parent, 0.17, leader);
    } else if (scalars[3u * n + i] > 0.0) {
      light = growth_strand(parent, 0.2 + 0.2 * flash, mix(0.35, 1.0, power) * exp(-max(stroke.x - 0.3, 0.0) / 1.1) * left);
    } else {
      light = growth_strand(parent, 0.15, max(leader, 0.7 * power) * exp(-since / 0.35) * left);
    }
    age = growth_strand(parent, 0.34, (0.25 + 0.74 * born / select(tick, landed, landed > 0.0)) * left);
  }
  let at = output.offset + i;
  // The air glows around the channel, as the potential falls off from it. The cloud goes on past the grid, so the glow
  // dies away towards its sides and top: their straight edges would show in the sky.
  let nodes = vec2f(ps.shape.nodes);
  let inset = min(vec2f(id.xy), nodes - 1.0 - vec2f(id.xy)) / nodes.y;
  let open_sky = smoothstep(0.0, 0.5, inset.x) * smoothstep(0.0, 0.14, f32(id.y) / nodes.y);
  let flicker = select(growth_flicker(id.xy, phi), 0.0, landed > 0.0 && !growth_storm());
  gridOutputs[at] = (0.34 * flash * phi * phi + 0.3 * power * flicker) * open_sky;
  gridOutputs[at + n] = 0.0;
  gridOutputs[at + 2u * n] = phi;
  gridOutputs[at + 3u * n] = light;
  gridOutputs[at + 4u * n] = age;
  gridOutputs[at + 5u * n] = 0.0;
  // For the scene's picture (fields/field-lightning.wgsl): how bright a flash is, the struck path and the other branches once it
  // has landed, and how many seconds ago the bolt set out.
  if (i == 0u) {
    gridOutputs[at + 6u * n] = flash;
    gridOutputs[at + 6u * n + 1u] = select(0.0, mix(0.35, 1.0, power) * exp(-max(stroke.x - 0.3, 0.0) / 1.1) * left, landed > 0.0);
    gridOutputs[at + 6u * n + 2u] = select(0.0, max(0.3, 0.7 * power) * exp(-since / 0.35) * left, landed > 0.0);
    gridOutputs[at + 6u * n + 3u] = tick / GROWTH_RATE;
  }
}
