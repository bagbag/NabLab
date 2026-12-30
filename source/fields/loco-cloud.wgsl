// The exhaust as it is seen, from the tubes' ends to the sky: one sum along each line of sight through one density, lit by one
// sun and one sky. In smokebox and chimney and just over the rim it is that of fields/loco-chimney.wgsl, farther on that of
// fields/loco-exhaust.wgsl, and in the free air between the one passes into the other (`in_stack`).
@group(0) @binding(25) var shown: texture_3d<f32>;
@group(0) @binding(26) var<storage, read> stream: Stream;
@group(0) @binding(27) var lights: texture_3d<f32>; // how much stands between a place and the sun, and between it and the sky
@group(0) @binding(29) var eddies: texture_3d<f32>;
@group(0) @binding(32) var stacked: texture_3d<f32>; // of smokebox and chimney: what a metre stops by drops and by soot, what stands before the sun and what before the sky
/** Between which blocks, of 4 of the box's cells each, the air holds anything (`Work` in fields/loco-exhaust.wgsl). */
struct Reach { groups: array<u32, 3>, low: array<i32, 3>, high: array<i32, 3> }
@group(0) @binding(33) var<storage, read> reach: Reach;
const AIR_SIZE = AIR_CELLS;
const BORE_STEP = 0.04; // m between two looks into smokebox and chimney, whose swirls are small

fn upright_place(p: vec3f) -> vec3f { return vec3f(PIVOT, 0.0, 0.0) + upright_way(p - vec3f(PIVOT, 0.0, 0.0)); }
/** Where the box is read: at its ends, never round to the other side. */
fn boxed(p: vec3f) -> vec3f { return clamp(air_cell(p), vec3f(1.0), AIR_SIZE - 1.0) / AIR_SIZE; }
/** What a metre stops at a place, by drops and by soot, and what stands between it and the sun, and it and the sky. */
struct Veil { thick: vec2f, far: vec2f }
/** `piped`: a pipe in the smokebox stands before it. They lie on the plane of the saw, before its gas. */
fn seen_at(p: vec3f, piped: bool) -> Veil {
  let inside = in_stack(p);
  var out = Veil();
  if (inside < 1.0) {
    // Beside the chimney's rim the cells over it do not count, or the plume would lie on the metal.
    let beside_ = p.y < MOUTH.y && length(p.xz - MOUTH.xz) < 1.8 * OPENING;
    let air = textureSampleLevel(shown, evenly, boxed(vec3f(p.x, select(p.y, min(p.y, MOUTH.y - 0.25 * AIR_FINE), beside_), p.z)), 0.0);
    out.thick = air.xy;
    out.far = textureSampleLevel(lights, evenly, boxed(p), 0.0).xy + vec2f(air.w, 0.0);
  }
  if (inside > 0.0) {
    let last = 0.5 / STACK_CELLS;
    let stack = textureSampleLevel(stacked, evenly, clamp(stack_cell(p) / STACK_CELLS, last, 1.0 - last), 0.0);
    let free = uncut(p) * select(1.0, 0.0, piped && p.y < SMOKEBOX.w);
    out.thick = mix(out.thick, free * stack.xy, inside);
    out.far = mix(out.far, stack.zw, inside);
  }
  return out;
}
/** White at dusk: the low sun warms only what it meets first; deeper in, the light has lost its color, and in the shade the
 * violet sky is left. */
const BODY = vec3f(1.02, 1.03, 1.08);
const WARM = vec3f(0.62, 0.20, -0.14);
const SHADE = vec3f(0.120, 0.135, 0.300);
/** In the smokebox or the chimney. */
fn indoors(p: vec3f) -> bool { return p.y < MOUTH.y && in_stack(p) > 0.0; }
/** How much the train stands between a place and the low sun, 0 to 1: on the far side, and under the boiler. */
fn train_shades(p: vec3f) -> f32 {
  if (p.z > 0.0 || indoors(p)) { return 0.0; }
  let past = p - SUN_WAY * (p.z / SUN_WAY.z);
  // The deck before the smokebox shades too.
  let top = max(train_top(past.x), select(-9.0, 1.7, past.x > 15.0 && past.x < 17.4));
  return smoothstep(0.5, -0.5, past.y - top);
}
/** `far`: how much stands between the place and the sun, and between it and the sky. */
fn light_in(p: vec3f, thick: vec2f, far: vec2f) -> vec3f {
  let shade = train_shades(p);
  let deep = far.x + 9.0 * shade;
  // Light that has been turned many times goes farther and is weaker.
  let direct = 0.80 * exp(-deep) + 0.15 * exp(-0.3 * deep) + 0.05 * exp(-0.07 * deep);
  // Behind it most of the sky is hidden too.
  let open_ = (0.25 + 0.75 * exp(-0.3 * far.y)) * (1.0 - 0.72 * shade);
  // Soot takes the light in; drops only turn it.
  let sooty = 1.0 - pow(thick.x / max(thick.x + thick.y, 1e-3), 3.0);
  // From the open firebox comes its glow on what hangs low.
  let glow_ = p - vec3f(0.5 * (LOCO_FIREBOX_BACK + LOCO_FIREBOX_FRONT), LOCO_FIREBOX_DOOR, 0.6);
  let from_fire = EMBERS * blaze() * 4.5 * (1.0 - 0.8 * shade) * exp(-0.3 * (far.x + far.y)) / (2.0 + dot(glow_, glow_));
  var out = mix(vec3f(0.80), vec3f(0.092, 0.094, 0.10), sooty) * (BODY * direct + WARM * exp(-3.0 * deep) + SHADE * open_ + from_fire);
  // Into the smokebox light comes only through the cut, from all the lit things before it: less, and with hardly a color.
  let inside_ = select(0.0, smoothstep(MOUTH.y, BELL_AT, p.y), indoors(p));
  let plain = vec3f(dot(out, vec3f(0.3, 0.55, 0.15))) * mix(0.9, 0.55, sooty) * exp(2.0 * min(p.z, 0.0));
  out = mix(out, plain * vec3f(1.10, 0.98, 0.88), inside_);
  return out;
}
struct Whole { @builtin(position) at: vec4f }
@vertex fn cloud_vertex(@builtin(vertex_index) i: u32) -> Whole {
  return Whole(vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0));
}
/** How much the first metres of safety valves and whistle on the plane of `p` stop there: clear at the valve, then white. */
fn outlets_at(p: vec3f) -> f32 {
  var sum = 0.0;
  for (var k = 0; k < 2; k++) {
    let its = stream.outlets[k];
    let d = p - its.place;
    let along_ = dot(d, its.way);
    if (its.much < 1e-3 || abs(d.z) > 0.1 || along_ < 0.0 || along_ > 1.7 * its.long) { continue; }
    let on = along_ / its.long;
    let aside = (d.x * its.way.y - d.y * its.way.x) / (0.015 + 0.17 * along_);
    let rolls = noise(vec2f(aside * 1.3 + f32(k), along_ * 6.0 - 11.0 * view.time)) * 0.6 + noise(vec2f(aside * 3.2 + 7.0, along_ * 17.0 - 23.0 * view.time)) * 0.4;
    sum += 8.0 * sqrt(its.much) * exp(-2.0 * aside * aside) * (0.3 + 1.4 * rolls) * smoothstep(0.04, 0.3, on) * smoothstep(1.7, 0.9, on);
  }
  return sum;
}
/** Steam only a hand wide, 1 where it is thickest: a few grams a second are far too little for the space's cells, so it is only
 * drawn. It rises ever slower, the train's wind takes it along, and it is gone after some 1.5 m. Second, how long ago what is
 * there came out, s. */
fn wisp_at(d: vec2f, wind: f32) -> vec2f {
  let high = 1.5; // m that it rises at most, and s that this takes
  let slow = 0.4;
  if (d.y < 0.0 || d.y > 0.98 * high || d.x > 0.4 || d.x < -2.2) { return vec2f(0.0); }
  let ago = -slow * log(1.0 - d.y / high);
  let leans = wind * slow / (high - d.y);
  let gone = length(vec2f(wind * ago, d.y));
  let sway = 0.22 * gone * (noise(vec2f(2.5 * gone - 5.0 * view.time, 3.7)) - 0.5);
  let aside = ((d.x + wind * ago) / sqrt(1.0 + leans * leans) - sway) / (0.012 + 0.065 * gone);
  let rolls = noise(vec2f(1.2 * aside, 7.0 * gone - 14.0 * view.time)) * 0.6 + noise(vec2f(2.6 * aside + 7.0, 16.0 * gone - 26.0 * view.time)) * 0.4;
  return vec2f(exp(-aside * aside) * smoothstep(0.15, 0.85, rolls) * smoothstep(0.02, 0.2, gone) * smoothstep(1.6, 0.3, gone), ago);
}
/** The generator's steam, all the time while there is pressure. */
fn generator_at(p: vec3f) -> f32 { return 1.1 * smoothstep(3.0, 8.0, machine.bar) * wisp_at(p.xy - GENERATOR.xy, max(0.0, machine.speed)).x; }
/** The air pump's, half as large again: a puff for each stroke, as strong as the stroke was when it came out. */
fn pump_at(p: vec3f) -> f32 {
  let wisp = wisp_at((p.xy - PUMP.xy) / 1.5, max(0.0, machine.speed) / 1.5);
  let then = (machine.pump_stroke - wisp.y) / PUMP_BLOWS;
  return select(0.0, 1.3 * wisp.x * (1.0 - cos(6.2832 * then)), then > 0.0 && then < 1.0);
}
/** Where the steps are short: from the same plane on for all lines of sight, or an edge would show between two that begin apart. */
fn looks_close(p: vec3f) -> bool {
  let c = stack_cell(p);
  return p.z < 0.5 && all(c > vec3f(0.0)) && all(c < STACK_CELLS);
}
@fragment fn cloud_fragment(in: Whole) -> @location(0) vec4f { return cloud_at(stands_for(vec2i(in.at.xy))); }
/** From where to where a line of sight is in a box, counted in `way`; far off where it misses it. */
fn span(from_: vec3f, way: vec3f, low: vec3f, high: vec3f) -> vec2f {
  let a = (low - from_) / way;
  let b = (high - from_) / way;
  let near_ = min(a, b);
  let far_ = max(a, b);
  let on = vec2f(max(max(near_.x, near_.y), near_.z), min(min(far_.x, far_.y), far_.z));
  return select(vec2f(1e9, -1e9), on, on.x < on.y);
}
fn joined(a: vec2f, b: vec2f) -> vec2f { return vec2f(min(a.x, b.x), max(a.y, b.y)); }
/** From where to where there can be anything on a line of sight: smoke in the air, with a cell round its blocks for what is
 * read between cells; the back half of smokebox and chimney; the stream before it; the first metre over the rim; and the two
 * planes of what is drawn. */
fn holds(from_: vec3f, way: vec3f) -> vec2f {
  let drum = SMOKEBOX.w - SMOKEBOX_MIDDLE;
  let high = STACK_LOW + STACK_FINE * STACK_CELLS;
  let planes = (vec2f(0.0, PUMP.z) - from_.z) / way.z;
  var all_ = joined(planes, span(from_, way, vec3f(SMOKEBOX.x, SMOKEBOX_MIDDLE - drum, -drum), vec3f(SMOKEBOX.y, MOUTH.y, 0.0)));
  all_ = joined(all_, span(from_, way, vec3f(MOUTH.x - 1.1 * OPENING, NOZZLE_AT, 0.0), vec3f(MOUTH.x + 1.1 * OPENING, MOUTH.y, 1.1 * OPENING)));
  all_ = joined(all_, span(from_, way, vec3f(STACK_LOW.x, MOUTH.y, -high.z), high));
  if (reach.low[0] <= reach.high[0]) {
    let first = 4.0 * vec3f(f32(reach.low[0]), f32(reach.low[1]), f32(reach.low[2]));
    let last = 4.0 * vec3f(f32(reach.high[0]), f32(reach.high[1]), f32(reach.high[2])) + 4.0;
    all_ = joined(all_, span(from_, way, air_place(first - 1.0), air_place(last + 1.0)));
  }
  return all_;
}
fn cloud_at(at: vec2f) -> vec4f {
  let from_ = upright_place(eye.at.xyz);
  // On one metre ahead, so that ways are counted as the picture's depth is.
  let way = upright_way(sight(at));
  let low = air_place(vec3f(0.0));
  let high = air_place(AIR_SIZE);
  let a = (low - from_) / way;
  let b = (high - from_) / way;
  let held = holds(from_, way);
  let from_layer = air_place(vec3f(0.0, 0.0, ceil(air_cell(vec3f(0.0, 0.0, from_.z + way.z * held.x)).z - 0.5) + 1.5)).z;
  // It begins in clear air, on the layer before the first with anything.
  let enters = max((from_layer - from_.z) / way.z, max(max(min(a.x, b.x), min(a.y, b.y)), min(a.z, b.z)));
  let leaves = min(min(min(max(a.x, b.x), max(a.y, b.y)), max(a.z, b.z)), far_at(vec2i(at)));
  if (leaves <= enters) { return vec4f(0.0); }
  let metre = length(way);
  let cut = from_.xy - way.xy * from_.z / way.z;
  // Its own half behind the plane ends the line of sight there; past a pipe that has left the plane the gas goes on.
  let piped = cut.y < SMOKEBOX.w && from_.z + way.z * leaves > -1.5 * LOCO_BORES_EXHAUST && in_pipe(cut);
  let ahead = way / metre;
  // The steps lie in the middle of the box's layers for all lines of sight, so that nothing shows where one of them begins.
  var z = from_.z + way.z * enters;
  var light = vec3f(0.0);
  var free = 1.0;
  var before_ = 0.0;
  var far_ = vec2f(-1.0);
  var came_ = enters;
  for (var i = 0; i < 130 && free > 0.03; i++) {
    let now_ = from_ + way * (z - from_.z) / way.z;
    let next = air_place(vec3f(0.0, 0.0, ceil(air_cell(now_).z - 0.501) - 0.5)).z;
    z = min(select(next, max(next, now_.z - BORE_STEP), looks_close(now_)), z - 1e-3);
    let t = (z - from_.z) / way.z;
    let last = t > leaves;
    let p = from_ + way * min(t, leaves);
    let here = seen_at(p, piped);
    // What is only drawn lies on two planes: over the middle, and behind the chimney.
    for (var k = 0; k < 2; k++) {
      let plane = select(0.0, PUMP.z, k == 1);
      let meets = (plane - from_.z) / way.z;
      if (now_.z < plane || p.z >= plane || meets >= leaves) { continue; }
      let at_ = from_ + way * meets;
      var drawn = 0.0;
      if (k == 0) { drawn = outlets_at(at_) + generator_at(at_); } else { drawn = pump_at(at_); }
      let stops = 1.0 - exp(-drawn);
      if (stops > 0.002) { light += free * stops * light_in(at_, vec2f(8.0, 0.0), here.far + vec2f(0.5, 0.0)); free *= 1.0 - stops; }
    }
    let thick = here.thick;
    let all = (thick.x + thick.y) * (1.0 - 0.85 * view.heat * smoothstep(MOUTH.y + 0.3, MOUTH.y - 0.6, p.y) * f32(in_stack(p) > 0.0));
    let long = max(0.0, min(t, leaves) - came_) * metre;
    came_ = min(t, leaves);
    let stops = 1.0 - exp(-0.5 * (all + before_) * long);
    if (stops > 0.002) {
      // Most of what is seen of thick smoke lies where one e-fold is stopped, not on the step's plane.
      let seen = 2.0 / (long * before_ + sqrt(max(0.0, long * long * before_ * before_ + 2.0 * long * (all - before_))) + 1e-3);
      let on = min(1.0, seen);
      // The light too is that of where it is seen: that of the plane would draw each plane as a line, like a map's heights.
      light += free * stops * light_in(p - ahead * long * (1.0 - on), thick, mix(select(far_, here.far, far_.x < 0.0), here.far, on));
      free *= 1.0 - stops;
    }
    before_ = all;
    far_ = here.far;
    if (last || t > held.y) { break; }
  }
  let cover = 1.0 - free;
  if (cover < 0.004) { return vec4f(0.0); }
  // Where the sum was broken off, nothing shines through: a bright sky would draw the steps as lines.
  return vec4f(shone(light / cover), 1.0) * min(1.0, cover / 0.97);
}
