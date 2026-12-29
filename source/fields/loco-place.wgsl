// Where every part of the locomotive is at this moment: two crank angles, both levers and the way gone. model/loco-stuff.ts puts
// materials and groups in front. The engine's frame: metres, x from its tender forward, y up from the rail, z toward the eye;
// against the world it is tilted with the track, round PIVOT.
fn leaned(p: vec3f, t: f32) -> vec3f {
  let a = vec2f(p.x - PIVOT, p.y);
  return vec3f(vec2f(a.x - t * a.y, a.y + t * a.x) / sqrt(1.0 + t * t) + vec2f(PIVOT, 0.0), p.z);
}
/** A group's place: its middle, and where its own x points. */
struct Placed { at: vec2f, x: vec2f }
/** Once a picture for each group, and last (`LEAN`) the slope under the engine. */
@group(0) @binding(5) var<storage, read> places: array<Placed, LEAN + 1>;
@group(0) @binding(13) var<storage, read_write> placing: array<Placed, LEAN + 1>;
@compute @workgroup_size(1) fn loco_place() {
  for (var k = 0u; k < LEAN; k++) { placing[k] = placed(k); }
  placing[LEAN] = Placed(vec2f(tilt(), 0.0), vec2f(0.0));
}
/** The crank of a unit, and where its lever is. */
fn crank_of(unit: u32) -> f32 { return select(machine.rear_angle, machine.front_angle, unit == 1u); }
fn gear_of(unit: u32) -> f32 { return select(machine.rear_gear, machine.front_gear, unit == 1u); }
/** From one pin toward the next. */
fn from_to(a: vec2f, b: vec2f) -> Placed { return Placed(a, normalize(b - a)); }
fn placed(group: u32) -> Placed {
  let level_ = vec2f(1.0, 0.0);
  if (group >= BY_ROLLS && group < BY_DRIVES) {
    var them = CARRYING;
    let one = them[group - BY_ROLLS];
    let a = machine.gone / one.y;
    return Placed(one, vec2f(cos(a), -sin(a)));
  }
  if (group >= BY_DRIVES) { return driven((group - BY_DRIVES) / MOVES, BY_DRIVES + (group - BY_DRIVES) % MOVES); }
  switch group {
    case BY_OPENS: { let a = 1.30 - 1.15 * machine.throttle; return Placed(LOCO_HANDS_REGULATOR, -vec2f(sin(a), cos(a))); }
    case BY_SHIFTS: { return Placed(LOCO_HANDS_LEVER, normalize(vec2f(0.5 * machine.rear_gear, 1.0))); }
    case BY_BRAKES: { let b = 2.5 - 1.3 * machine.brake; return Placed(LOCO_HANDS_BRAKE, normalize(vec2f(cos(b), 0.35 + 0.2 * sin(b)))); }
    case BY_POINTS: { let g = 3.93 - 4.71 * (machine.bar - 1.0) / 16.0; return Placed(LOCO_HANDS_GAUGE, vec2f(cos(g), sin(g))); }
    case BY_CALLS: { return Placed(LOCO_HANDS_CORD - vec2f(0.0, 0.10 * machine.whistle), level_); }
    case BY_ADMITS: { return Placed(vec2f(-0.10 * machine.throttle, 0.0), level_); }
    case BY_BLOCKS: { return Placed(vec2f(0.012 * (machine.brake - 1.0), 0.0), level_); }
    case BY_BURNS: { return Placed(vec2f(0.0, BED_RISES * (machine.bed + machine.fresh) - 0.075), level_); }
    case BY_FEEDS: { return Placed(vec2f(0.0, LOCO_STOKER_Y), level_); }
    case BY_WAGON: { return Placed(vec2f(LOCO_TENDER_END, 0.0), level_); }
    default: { return Placed(vec2f(0.0), level_); }
  }
}
fn driven(unit: u32, part: u32) -> Placed {
  let r = RODS[unit];
  let angle = crank_of(unit);
  let g = gear_at(r, angle, gear_of(unit));
  // The far side's crank is a quarter turn ahead.
  let far = gear_at(r, angle + 0.5 * PI, gear_of(unit));
  let level_ = vec2f(1.0, 0.0);
  switch part {
    case BY_DRIVES, BY_DRIVES_SECOND, BY_DRIVES_THIRD: {
      let axles = select(LOCO_AXLES_REAR, LOCO_AXLES_FRONT, unit == 1u);
      return Placed(vec2f(axles[part - BY_DRIVES], LOCO_WHEELS_DRIVER), vec2f(cos(angle), -sin(angle)));
    }
    case BY_COUPLES: { return Placed(g.pin, level_); }
    case BY_FAR_COUPLES: { return Placed(far.pin, level_); }
    case BY_PUSHES: { return from_to(g.pin, g.cross_); }
    case BY_FAR_PUSHES: { return from_to(far.pin, far.cross_); }
    case BY_CROSSES: { return Placed(g.cross_, level_); }
    case BY_FAR_CROSSES: { return Placed(far.cross_, level_); }
    case BY_THROWS: { return from_to(g.eccentric, g.foot); }
    case BY_LINKS: { return from_to(r.hang, g.foot); }
    case BY_SLIDES: { return from_to(g.block, g.radius); }
    case BY_COMBINES: { return from_to(g.lever_foot, g.radius); }
    case BY_JOINS: { return from_to(g.arm_foot, g.lever_foot); }
    case BY_VALVES: { return Placed(g.valve, level_); }
    case BY_LIFTS: { return from_to(r.shaft, g.tip); }
    default: { return from_to(g.tip, g.held); }
  }
}
struct Corner { @location(0) at: vec3f, @location(1) normal: vec4f, @location(2) word: u32 }
/** Copies go on to both sides in turn: 0, 1, -1, 2, -2 and so on. */
fn aside(copy: f32) -> f32 { return ceil(0.5 * copy) * (1.0 - 2.0 * f32(u32(copy) % 2u == 0u)); }
struct Part { q: vec3f, n: vec3f }
fn part_of(corner: Corner, copy: f32) -> Part {
  let group = (corner.word >> 8u) & 255u;
  var p = corner.at;
  let n = corner.normal.xyz;
  if (group >= BY_BUILT) { return built_part(corner, copy); }
  if (group == BY_TRACK) {
    p.x += PIVOT + aside(copy) * TRACK_LONG - fract(machine.gone / TRACK_LONG) * TRACK_LONG;
    p.x = on_bank(p.x, corner.word & 255u, p.x - corner.at.x);
    return Part(p, n);
  }
  if (group == BY_POLES) {
    let pole = aside(copy) * POLE_LAP - fract(machine.place / POLE_LAP) * POLE_LAP;
    p.x = p.x * (POLE_LAP / POLE_APART) + pole;
    if (!pole_stands(pole)) { p = vec3f(0.0, -100.0, 0.0); }
    return Part(p, n);
  }
  let place = places[group];
  let up = vec2f(-place.x.y, place.x.x);
  // The wagons follow one another behind the tender.
  let behind = select(0.0, copy * LOCO_WAGON, group == BY_WAGON || (group >= BY_WAGON_ROLLS && group < BY_DRIVES));
  return Part(vec3f(place.at + p.x * place.x + p.y * up - vec2f(behind, 0.0), p.z), vec3f(n.x * place.x + n.y * up, n.z));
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
