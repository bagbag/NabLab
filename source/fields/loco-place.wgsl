// Where every part of the locomotive is at this moment, from the solver's own numbers. model/loco-parts.ts puts materials
// and groups in front. The engine's frame: metres, x from its rear buffers forward, y up from the rail, z toward the eye;
// against the world it is tilted with the track, round PIVOT.
fn leaned(p: vec3f, t: f32) -> vec3f {
  let a = vec2f(p.x - PIVOT, p.y);
  return vec3f(vec2f(a.x - t * a.y, a.y + t * a.x) / sqrt(1.0 + t * t) + vec2f(PIVOT, 0.0), p.z);
}
/** A group's place: its middle, and where its own x points, as long as that is stretched. */
struct Placed { at: vec2f, x: vec2f }
/** Once a picture for each group, and last (`LEAN`) the slope under the engine. */
@group(0) @binding(5) var<storage, read> places: array<Placed, LEAN + 1>;
@group(0) @binding(13) var<storage, read_write> placing: array<Placed, LEAN + 1>;
@compute @workgroup_size(1) fn loco_place() {
  for (var k = 0u; k < LEAN; k++) { placing[k] = placed(k); }
  placing[LEAN] = Placed(vec2f(tilt(), 0.0), vec2f(0.0));
}
fn from_to(a: vec2f, b: vec2f, long: f32) -> Placed { return Placed(a, (b - a) / long); }
fn placed(group: u32) -> Placed {
  let angle = machine.angle;
  let spin = vec2f(cos(angle), -sin(angle));
  let pin = at_pin(FIRST, CRANK, angle);
  let pin_far = at_pin(FIRST, CRANK, angle + 1.5707963);
  let cross_ = vec2f(cross_at(), AXIS);
  // The far piston: its rod's length from the far crank.
  let low = pin_far.y - AXIS;
  let cross_far = vec2f(pin_far.x + sqrt(ROD * ROD - low * low), AXIS);
  let ecc = at_pin(FIRST, 0.135, angle + 1.5707963);
  let hang = vec2f(5.84, 0.985);
  let lean = clamp((ecc.x - FIRST) / 0.33, -0.6, 0.6);
  let down = vec2f(sin(lean), -cos(lean));
  let die = hang + 0.150 * machine.gear * down;
  let slides = vec2f(6.93 + block_at(), 0.909);
  let valve = vec2f(valve_mid() - 0.59, 0.985);
  let foot = vec2f(6.93 + piston_mid() - NEAR_AT, 0.300);
  let lift = vec2f(6.12, 1.24 - 0.06 * machine.gear);
  let rolled = machine.gone / 0.475;
  let rolls = vec2f(cos(rolled), -sin(rolled));
  let level_ = vec2f(1.0, 0.0);
  switch group {
    case BY_LEADS: { return Placed(vec2f(FRONT, 0.475), rolls); }
    case BY_TRAILS: { return Placed(vec2f(REAR, 0.475), rolls); }
    case BY_COACHES: { return Placed(vec2f(-1.75, 0.475), rolls); }
    case BY_DRIVES: { return Placed(vec2f(FIRST, AXIS), spin); }
    case BY_DRIVES_SECOND: { return Placed(vec2f(SECOND, AXIS), spin); }
    case BY_DRIVES_THIRD: { return Placed(vec2f(THIRD, AXIS), spin); }
    case BY_COUPLES: { return Placed(pin, level_); }
    case BY_FAR_COUPLES: { return Placed(pin_far, level_); }
    case BY_PUSHES: { return from_to(pin, cross_, ROD); }
    case BY_FAR_PUSHES: { return from_to(pin_far, cross_far, ROD); }
    case BY_CROSSES: { return Placed(cross_, level_); }
    case BY_FAR_CROSSES: { return Placed(cross_far, level_); }
    case BY_THROWS: { return from_to(ecc, hang + 0.33 * down, 1.0); }
    case BY_LINKS: { return Placed(hang, down); }
    case BY_SLIDES: { return from_to(die, slides, 1.0); }
    case BY_COMBINES: { return from_to(foot, valve, 1.0); }
    case BY_JOINS: { return from_to(vec2f(cross_.x + 0.02, 0.300), foot, 1.0); }
    case BY_VALVES: { return Placed(vec2f(valve_mid(), CHEST_FOOT), level_); }
    case BY_LIFTS: { return from_to(vec2f(5.42, 1.215), lift, 1.0); }
    case BY_HANGS: { return from_to(lift, mix(die, slides, 0.26), 1.0); }
    case BY_OPENS: { let a = 1.30 - 1.15 * machine.throttle; return Placed(vec2f(2.42, 2.975), -vec2f(sin(a), cos(a))); }
    case BY_BRAKES: { let b = 2.5 - 1.3 * machine.brake; return Placed(vec2f(2.20, 2.47), normalize(vec2f(cos(b), 0.35 + 0.2 * sin(b)))); }
    case BY_POINTS: { let g = 3.93 - 4.71 * (machine.bar - 1.0) / 16.0; return Placed(vec2f(2.44, 3.30), vec2f(cos(g), sin(g))); }
    case BY_CALLS: { return Placed(vec2f(2.02, 3.20 - 0.10 * machine.whistle), level_); }
    case BY_ADMITS: { return Placed(vec2f(0.0, -0.10 * machine.throttle), level_); }
    case BY_STEERS: { return Placed(vec2f(1.86, 2.05), level_); }
    case BY_BLOCKS: { return Placed(vec2f(0.012 * (1.0 - machine.brake), 0.0), level_); }
    case BY_BURNS: { return Placed(vec2f(0.0, 0.0022 * (machine.bed + machine.fresh) - 0.075), level_); }
    default: { return Placed(vec2f(0.0), level_); }
  }
}
struct Corner { @location(0) at: vec3f, @location(1) normal: vec4f, @location(2) word: u32 }
/** Copies go on to both sides in turn: 0, 1, -1, 2, -2 and so on. */
fn aside(copy: f32) -> f32 { return ceil(0.5 * copy) * (1.0 - 2.0 * f32(u32(copy) % 2u == 0u)); }
struct Part { q: vec3f, n: vec3f }
fn part_of(corner: Corner, copy: f32) -> Part {
  let group = (corner.word >> 8u) & 255u;
  var p = corner.at;
  var n = corner.normal.xyz;
  if (group == BY_TRACK) {
    p.x += PIVOT + aside(copy) * TRACK_LONG - fract(machine.gone / TRACK_LONG) * TRACK_LONG;
    return Part(p, n);
  }
  if (group == BY_POLES) {
    p.x += aside(copy) * POLE_APART - fract(machine.gone / POLE_APART) * POLE_APART;
    return Part(p, n);
  }
  if (group == BY_STEERS) {
    let a = 4.0 * machine.gear;
    let turned_ = mat2x2f(cos(a), sin(a), -sin(a), cos(a));
    p = vec3f(p.x, turned_ * p.yz);
    n = vec3f(n.x, turned_ * n.yz);
  }
  let place = places[group];
  let along_ = normalize(place.x);
  let up = vec2f(-along_.y, along_.x);
  return Part(vec3f(place.at + p.x * place.x + p.y * up, p.z), vec3f(n.x * along_ + n.y * up, n.z));
}
struct Seen { @builtin(position) at: vec4f, @location(0) world: vec3f, @location(1) q: vec3f, @location(2) own: vec3f, @location(3) n: vec3f, @location(4) @interpolate(flat) word: u32 }
@vertex fn solid_vertex(corner: Corner, @builtin(instance_index) copy: u32) -> Seen {
  let part = part_of(corner, f32(copy));
  let t = places[LEAN].at.x;
  let world = leaned(part.q, t);
  let n = leaned(part.n + vec3f(PIVOT, 0.0, 0.0), t) - vec3f(PIVOT, 0.0, 0.0);
  return Seen(shown_at(world), world, part.q, corner.at, n, corner.word);
}
@vertex fn shadow_vertex(corner: Corner, @builtin(instance_index) copy: u32) -> @builtin(position) vec4f {
  return vec4f(shadow_at(leaned(part_of(corner, f32(copy)).q, places[LEAN].at.x)), 1.0);
}
