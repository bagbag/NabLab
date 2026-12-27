// A pane of glass as irregular cells joined along their sides (runtime/glass-grid.ts, model/glass-pane.ts), in millimetres
// and microseconds. Every cell and joint is there twice, first in the core and then in the skin of both faces: at 2 i and
// 2 i + 1. Stresses are shares of the glass's stiffness.
struct Params {
  slice: f32,
  tension: f32, // pull in the core, 0 for a plain pane
  settling: f32, // 1 while the glass comes to rest, which breaks nothing and damps much
  cells: u32,
  joints: u32,
  offset: u32, // of the outputs
  nodes: vec2u,
  blow: vec2f, // where
}
struct Slot { push: f32, time: f32, } // of the blow in this slice, over the glass's density; the pane's clock
struct Place { at: vec2f, area: f32, first: u32, }
struct Side { corner: vec2f, joint: i32, cell: u32, }
struct Joint { a: u32, b: u32, middle: vec2f, normal: vec2f, long: f32, side: f32, sound: f32, uneven: f32, }
struct Cell { off: vec2f, vel: vec2f, turn: f32, spin: f32, cracked: f32, pad: f32, }
/** What cell `a` feels of a joint; `b` feels the opposite force. `open` is the share that has torn, or once it is broken
 * minus the distance of the two cells at which they touch; `born` is when that was. */
struct Bond { force: vec2f, turn_a: f32, turn_b: f32, open: f32, born: f32, }

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<uniform> slot: Slot;
@group(0) @binding(2) var<storage, read> places: array<Place>;
@group(0) @binding(3) var<storage, read> sides: array<Side>;
@group(0) @binding(4) var<storage, read> joints: array<Joint>;
@group(0) @binding(5) var<storage, read_write> cells: array<Cell>;
@group(0) @binding(6) var<storage, read_write> bonds: array<Bond>;
/** Per cell the stress through the whole pane, as xx, yy and xy, and the mean pull in its core. */
@group(0) @binding(7) var<storage, read_write> stress: array<vec4f>;
/** The cell at each of the grid's nodes, or -1. */
@group(0) @binding(8) var<storage, read> owners: array<i32>;
@group(1) @binding(0) var<storage, read_write> outputs: array<f32>;

/** How far a turn takes `v`. Exact for the smallest ones too. */
fn swung(v: vec2f, angle: f32) -> vec2f {
  let less = 2.0 * sin(0.5 * angle) * sin(0.5 * angle);
  let s = sin(angle);
  return vec2f(-less * v.x - s * v.y, s * v.x - less * v.y);
}
fn cross2(a: vec2f, b: vec2f) -> f32 { return a.x * b.y - a.y * b.x; }

struct Strain { bond: Bond, contact: f32, breaks: bool, }
/** A joint in one layer: springs across, along and against bending, which tear once they carry more than the glass bears. */
fn strained(k: u32, layer: u32) -> Strain {
  let joint = joints[k];
  let a = cells[2u * joint.a + layer];
  let b = cells[2u * joint.b + layer];
  var out: Strain;
  out.bond.open = bonds[2u * k + layer].open;
  out.bond.born = bonds[2u * k + layer].born;
  let apart = places[joint.b].at - places[joint.a].at + b.off - a.off;
  if (out.bond.open < 0.0) {
    // Broken: the two only push each other.
    let far = length(apart);
    let way = apart / far;
    let near = (far + out.bond.open) / joint.long;
    if (near < 0.0) { out.bond.force = way * min(0.0, near + DAMP * dot(b.vel - a.vel, way) / joint.long) * joint.side; }
    return out;
  }
  let arm_a = joint.middle - places[joint.a].at;
  let arm_b = joint.middle - places[joint.b].at;
  let swing_a = swung(arm_a, a.turn);
  let swing_b = swung(arm_b, b.turn);
  let gap = b.off - a.off + swing_b - swing_a;
  let across = joint.normal + swung(joint.normal, 0.5 * (a.turn + b.turn));
  let along = vec2f(-across.y, across.x);
  // The stretch each layer froze with: the skin set first and is pressed by the core, which shrank after it.
  let frozen = params.tension * (select(-1.0, 2.0, layer == 1u) + UNEVEN * joint.uneven);
  var pull = dot(gap, across) / joint.long - frozen;
  var slide = SLIDE * dot(gap, along) / joint.long;
  let lever = 0.5 * joint.side / joint.long;
  var bend = (b.turn - a.turn) * lever;
  out.contact = length(apart) - min(pull, 0.0) * joint.long;
  if (params.settling == 0.0) {
    let whole = select(WHOLE, SCRATCHED, layer == 1u);
    let bears = select(whole, min(whole, CRACKED), a.cracked + b.cracked > 0.0) * (1.0 + SPREAD * (2.0 * joint.sound - 1.0));
    let load = length(vec2f(max(pull + abs(bend), 0.0), max(0.5 * (abs(slide) + min(pull, 0.0)), 0.0)));
    if (load > bears) { out.bond.open += params.slice * CRACK / joint.side; }
    out.breaks = out.bond.open >= 1.0;
    let left = max(1.0 - out.bond.open, 0.0);
    pull *= select(1.0, left, pull > 0.0);
    slide *= left;
    bend *= left;
    if (out.breaks) {
      out.bond.force = across * min(pull, 0.0) * joint.side;
      return out;
    }
  }
  let speed = b.vel - a.vel + b.spin * vec2f(-(arm_b + swing_b).y, (arm_b + swing_b).x) - a.spin * vec2f(-(arm_a + swing_a).y, (arm_a + swing_a).x);
  let force = joint.side * (across * (pull + DAMP * dot(speed, across) / joint.long) + along * (slide + SLIDE * DAMP * dot(speed, along) / joint.long));
  let twist = (bend + DAMP * (b.spin - a.spin) * lever) * joint.side * joint.side / 6.0;
  out.bond.force = force;
  out.bond.turn_a = cross2(arm_a + swing_a + 0.5 * gap, force) + twist;
  out.bond.turn_b = -cross2(arm_b + swing_b - 0.5 * gap, force) - twist;
  return out;
}
@compute @workgroup_size(64) fn glass_joints(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x;
  if (k >= params.joints) { return; }
  var core = strained(k, 0u);
  var skin = strained(k, 1u);
  // A crack goes through the whole pane.
  if (core.breaks || skin.breaks) {
    core.bond = Bond(core.bond.force, 0.0, 0.0, -core.contact, slot.time);
    skin.bond = Bond(skin.bond.force, 0.0, 0.0, -skin.contact, slot.time);
  }
  bonds[2u * k] = core.bond;
  bonds[2u * k + 1u] = skin.bond;
}

@compute @workgroup_size(64) fn glass_cells(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.cells) { return; }
  let place = places[i];
  let gap = cells[2u * i + 1u].off - cells[2u * i].off;
  let slow = exp(-params.slice * select(DRAG, 0.3, params.settling > 0.0));
  for (var layer = 0u; layer < 2u; layer++) {
    var cell = cells[2u * i + layer];
    var force = vec2f(0.0);
    var turning = 0.0;
    for (var s = place.first; s < places[i + 1u].first; s++) {
      let k = sides[s].joint;
      if (k < 0) { continue; }
      let bond = bonds[2u * u32(k) + layer];
      let first = joints[k].a == i;
      force += select(-bond.force, bond.force, first);
      turning += select(bond.turn_b, bond.turn_a, first);
      if (bond.open < 0.0) { cell.cracked = 1.0; }
    }
    // The skin is half as thick as the core.
    var push = force / place.area + COUPLE * gap * select(0.75, -1.5, layer == 1u);
    if (layer == 1u) {
      let away = place.at + cell.off - params.blow;
      let far = length(away);
      push += slot.push * max(0.0, 1.0 - far * far / (BLOW * BLOW)) * away / (far + 1e-6);
    }
    cell.vel = (cell.vel + params.slice * STIFF * push) * slow;
    cell.spin = (cell.spin + params.slice * STIFF * turning * 6.2 / (place.area * place.area)) * slow;
    cell.off += params.slice * cell.vel;
    cell.turn += params.slice * cell.spin;
    cells[2u * i + layer] = cell;
  }
}

/** What the picture needs, once a frame. */
@compute @workgroup_size(64) fn glass_stress(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.cells) { return; }
  var sum = vec3f(0.0);
  var pull = 0.0;
  for (var s = places[i].first; s < places[i + 1u].first; s++) {
    let k = sides[s].joint;
    if (k < 0) { continue; }
    let sign = select(-1.0, 1.0, joints[k].a == i);
    for (var layer = 0u; layer < 2u; layer++) {
      let arm = joints[k].middle - places[i].at;
      let r = arm + swung(arm, cells[2u * i + layer].turn);
      let own = sign * bonds[2u * u32(k) + layer].force;
      let f = own * select(2.0, 1.0, layer == 1u) / 3.0;
      if (layer == 0u) { pull += 0.5 * dot(r, own); }
      sum += vec3f(r.x * f.x, r.y * f.y, 0.5 * (r.x * f.y + r.y * f.x));
    }
  }
  stress[i] = vec4f(sum, pull) / places[i].area;
}
@compute @workgroup_size(8, 8) fn glass_publish(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= params.nodes)) { return; }
  let k = id.y * params.nodes.x + id.x;
  let i = owners[k];
  var load = 0.0;
  if (i >= 0) { load = MEGAPASCALS * length(vec2f(stress[i].x - stress[i].y, 2.0 * stress[i].z)); }
  outputs[params.offset + k] = load;
}

/** Millimetres of crack in each strip of the pane from its left, in thousandths. */
@group(0) @binding(9) var<storage, read_write> torn: array<atomic<u32>>;
@compute @workgroup_size(64) fn glass_torn(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x;
  if (k >= params.joints || bonds[2u * k].open >= 0.0) { return; }
  let strip = clamp((joints[k].middle.x + WIDE) / (2.0 * WIDE) * STRIPS, 0.0, STRIPS - 1.0);
  atomicAdd(&torn[u32(strip)], u32(1000.0 * joints[k].side));
}
