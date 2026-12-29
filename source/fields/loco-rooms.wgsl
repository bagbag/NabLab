// The steam's rooms in the cut, unit 0 the rear one and 1 the front one: in each its pipes, chest, ways, cylinder and chest
// ends are one volume. Its picture, its flow and its dots all go by these walls. x from the unit's cylinder, y from the rail;
// model/loco-rooms.ts puts IN_LINE and OUT_LINE, the middle lines of the drawn pipes, in front.
/** x of its cylinder, z of the saw; the bore's roof, the valve's seat and middle, the chest's roof; half of bore and of the pipe with new steam; from the valve's middle to where a way and its heads begin. */
struct Body { middle: f32, z: f32, roof: f32, seat: f32, valve: f32, top: f32, bore: f32, pipe: f32, way: f32, head: f32 }
const BODIES = array<Body, 2>(
  Body(LOCO_REAR_CYLINDER, LOCO_REAR_Z, LOCO_AXIS + 0.5 * LOCO_REAR_BORE, LOCO_REAR_VALVE_Y - 0.5 * LOCO_VALVE_BORE, LOCO_REAR_VALVE_Y,
    LOCO_REAR_VALVE_Y + 0.5 * LOCO_VALVE_BORE, 0.5 * LOCO_REAR_BORE, LOCO_BORES_LIVE, LOCO_VALVE_PORT - LOCO_REAR_VALVE_PORT, LOCO_VALVE_PORT - LOCO_REAR_VALVE_PORT - LOCO_REAR_VALVE_LAP),
  Body(LOCO_FRONT_CYLINDER, LOCO_FRONT_Z, LOCO_AXIS + 0.5 * LOCO_FRONT_BORE, LOCO_FRONT_VALVE_Y - 0.5 * LOCO_VALVE_BORE, LOCO_FRONT_VALVE_Y,
    LOCO_FRONT_VALVE_Y + 0.5 * LOCO_VALVE_BORE, 0.5 * LOCO_FRONT_BORE, LOCO_BORES_RECEIVER, LOCO_VALVE_PORT - LOCO_FRONT_VALVE_PORT, LOCO_VALVE_PORT - LOCO_FRONT_VALVE_PORT - LOCO_FRONT_VALVE_LAP));
const COVER = 0.5 * (LOCO_STROKE + LOCO_PISTON) + LOCO_CLEARANCE;
/** From the valve's middle to where its heads end; half of the hole through it, and of its hollow body. */
const HEAD_END = LOCO_VALVE_PORT + 0.004;
const HOLE = 0.05;
const TUBE = 0.066;
/** Of the intercepting valve in the rear's casting, from the rear cylinder. */
const SADDLE_SEAT = LOCO_SADDLE_SEAT - LOCO_REAR_CYLINDER;
const SADDLE_DOWN = LOCO_SADDLE_DOWN - LOCO_REAR_CYLINDER;
const SADDLE_OUT = LOCO_SADDLE_OUT - LOCO_REAR_CYLINDER;
/** The reducing valve's middle and half its height, and those of the one that boost opens. */
const REDUCER = vec2f(LOCO_REAR_VALVE_Y + LOCO_BORES_RECEIVER + 0.035, 0.014);
const PARTER = vec2f(LOCO_REAR_VALVE_Y - LOCO_BORES_RECEIVER - 0.012, 0.012);

fn head_mid(b: Body) -> f32 { return 0.5 * (b.head + HEAD_END); }
/** m to the outer wall's slant, beyond it more than 0. */
fn slant_at(b: Body, p: vec2f) -> f32 {
  let join = b.roof - 0.055;
  let way = vec2f(b.seat - join, COVER - LOCO_VALVE_PORT);
  return dot(vec2f(abs(p.x) - COVER, p.y - join), way) / length(way);
}
fn piece(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let way = b - a;
  return length(p - a - way * clamp(dot(p - a, way) / dot(way, way), 0.0, 1.0));
}
fn box_(p: vec2f, low: vec2f, high: vec2f) -> f32 {
  let d = abs(p - 0.5 * (low + high)) - 0.5 * (high - low);
  return max(d.x, d.y);
}
fn line_in(p: vec2f, u: u32) -> f32 {
  var far = 1e3;
  for (var k = IN_FROM[u] + 1u; k < IN_FROM[u + 1u]; k++) { far = min(far, piece(p, IN_LINE[k - 1u], IN_LINE[k])); }
  return far;
}
fn line_out(p: vec2f, u: u32) -> f32 {
  var far = 1e3;
  for (var k = OUT_FROM[u] + 1u; k < OUT_FROM[u + 1u]; k++) { far = min(far, piece(p, OUT_LINE[k - 1u], OUT_LINE[k])); }
  return far;
}
/** From the rear chest's end: the valve's chamber, the hole in its seat, the receiver, live steam's passage, and the way out down. */
fn saddle_walls(p: vec2f) -> f32 {
  let y = LOCO_REAR_VALVE_Y;
  let r = LOCO_BORES_RECEIVER;
  let slot = LOCO_SADDLE_SLOT;
  var all = box_(p, vec2f(LOCO_VALVE_CHEST - 0.03, y - r), vec2f(SADDLE_SEAT - 0.022, y + r));
  all = min(all, box_(p, vec2f(SADDLE_SEAT - 0.04, y - LOCO_SADDLE_HOLE), vec2f(SADDLE_SEAT + 0.02, y + LOCO_SADDLE_HOLE)));
  all = min(all, max(line_out(p, 0u) - r, SADDLE_SEAT - p.x));
  all = min(all, box_(p, vec2f(0.0, LOCO_SADDLE_PASSAGE - slot), vec2f(SADDLE_DOWN + slot, LOCO_SADDLE_PASSAGE + slot)));
  all = min(all, box_(p, vec2f(SADDLE_DOWN - slot, y + r - 0.03), vec2f(SADDLE_DOWN + slot, LOCO_SADDLE_PASSAGE + slot)));
  return min(all, box_(p, vec2f(SADDLE_OUT - LOCO_SADDLE_OUT_HALF, y - r - 0.06), vec2f(SADDLE_OUT + LOCO_SADDLE_OUT_HALF, y - r + 0.03)));
}
/** m to the walls that stand still: less than 0 where steam can be. */
fn walls_at(u: u32, p: vec2f) -> f32 {
  let b = BODIES[u];
  let x = abs(p.x);
  let slant = slant_at(b, p);
  let bore = max(max(x - COVER, abs(p.y - LOCO_AXIS) - b.bore), slant);
  // The block between the ways; a way reaches a little into bore and chest, so that no line parts them.
  let block = vec2f(b.roof - b.seat, b.way - COVER + 0.06);
  let inner = dot(vec2f(x - COVER + 0.06, p.y - b.roof), block) / length(block);
  let way = max(max(slant, inner), max(p.y - b.seat - 0.06, b.roof - 0.06 - p.y));
  let chest = max(x - LOCO_VALVE_CHEST, abs(p.y - b.valve) - 0.5 * LOCO_VALVE_BORE);
  var all = min(min(bore, way), chest);
  if (p.y > b.seat) {
    all = min(all, line_in(p, u) - b.pipe);
  }
  if (u == 0u && p.x > 0.0 && (p.y > b.seat || p.x > 0.5)) { all = min(all, saddle_walls(p)); }
  if (u == 1u && p.y > b.seat) {
    // The way out narrows from the pipe to its mouth.
    let from_ = vec2f(LOCO_CASTING_MOUTH, b.top + LOCO_CASTING_LINER);
    let narrows = vec2f(LOCO_CASTING_LINER - LOCO_CASTING_NARROWS, OUT_LINE[OUT_FROM[1]].x - LOCO_BORES_EXHAUST - LOCO_CASTING_MOUTH);
    var leaves = max(line_out(p, 1u) - LOCO_BORES_EXHAUST, dot(p - from_, narrows) / length(narrows));
    if (p.y < from_.y) { leaves = max(leaves, LOCO_CASTING_MOUTH - p.x); }
    all = min(all, leaves);
  }
  return all;
}
/**
 * m to the piston with its middle at `metal.x`, less than 0 in it. At either end of its stroke it covers a way's mouth in the
 * flat cut; the steam gets there through the corner by the slant, which the real cover leaves free. The metal hides it.
 */
fn piston_at(b: Body, p: vec2f, metal: vec2f) -> f32 {
  return max(max(abs(p.x - metal.x) - 0.5 * LOCO_PISTON, p.y - b.roof), slant_at(b, p) + 0.025);
}
/** m to the valve's heads, its middle at `metal.y`. Its body is no wall: new steam goes round behind it. */
fn heads_at(b: Body, p: vec2f, metal: vec2f) -> f32 {
  let head = abs(abs(p.x - metal.y) - head_mid(b)) - 0.5 * (HEAD_END - b.head);
  return max(head, abs(p.y - b.valve) - 0.5 * LOCO_VALVE_BORE);
}
/**
 * m to the intercepting valve and its two small ones. `saddle`: m that it is off its seat, and how far open the reducing valve
 * and boost's way out are, 0 to 1; those two slide aside into the casting.
 */
fn saddle_metal(p: vec2f, saddle: vec4f) -> f32 {
  let up = abs(p.y - LOCO_REAR_VALVE_Y);
  let x = p.x - SADDLE_SEAT - saddle.x;
  // A disc with a slanting edge on a stem.
  let disc = max(abs(x - 0.5 * LOCO_SADDLE_VALVE) - 0.5 * LOCO_SADDLE_VALVE, up - LOCO_SADDLE_HOLE - 0.012 - 0.4 * x);
  let stem = max(abs(x - 0.5 * LOCO_SADDLE_VALVE - 0.0175) - 0.5 * LOCO_SADDLE_VALVE - 0.0175, up - 0.024);
  let slot = vec2f(LOCO_SADDLE_SLOT, LOCO_SADDLE_OUT_HALF) + 0.001;
  let lies = vec2f(SADDLE_DOWN, SADDLE_OUT) + 2.0 * slot * saddle.yz;
  let reducer = max(abs(p.x - lies.x) - slot.x, abs(p.y - REDUCER.x) - REDUCER.y);
  let parter = max(abs(p.x - lies.y) - slot.y, abs(p.y - PARTER.x) - PARTER.y);
  return min(min(disc, stem), min(reducer, parter));
}
/** m to all metal that moves. */
fn metal_at(u: u32, p: vec2f, metal: vec2f, saddle: vec4f) -> f32 {
  let b = BODIES[u];
  let own = min(piston_at(b, p, metal), heads_at(b, p, metal));
  return select(own, min(own, saddle_metal(p, saddle)), u == 0u && p.x > 0.5);
}
