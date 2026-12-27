// The bowl of a wine glass as small stiff cells joined along their sides (runtime/wine-grid.ts, model/wine-glass-break.ts),
// in metres, kilograms and seconds. A joint stretches, slides, bends and twists like the wall does, and tears where the wall
// is pulled harder than it bears.
struct Params { slice: f32, cells: u32, joints: u32, }
struct Place { at: vec3f, area: f32, out: vec3f, mass: f32, first: u32, fixed_: u32, }
struct Side { corner: u32, joint: i32, cell: u32, spare: u32, }
struct Joint {
  from_a: vec3f, long: f32,
  from_b: vec3f, side: f32,
  across: vec3f, wall: f32,
  along: vec3f, bears: f32,
  a: u32, b: u32, ends: vec2u, // the corners that it runs between
}
struct Cell { off: vec3f, vel: vec3f, turned: vec4f, spin: vec3f, }
/** What cell `a` feels of a joint; `b` feels the opposite force. `open` is the share that has torn, and once it is through 1
 * and the steps since then. */
struct Bond { force: vec3f, open: f32, turn_a: vec3f, turn_b: vec3f, }

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> places: array<Place>;
@group(0) @binding(2) var<storage, read> sides: array<Side>;
@group(0) @binding(3) var<storage, read> joints: array<Joint>;
@group(0) @binding(4) var<storage, read_write> cells: array<Cell>;
@group(0) @binding(5) var<storage, read_write> bonds: array<Bond>;
/** 1 for a corner that a crack has reached. */
@group(0) @binding(6) var<storage, read_write> cracked: array<atomic<u32>>;
/** Millimetres of crack in each strip of the bowl from its left, in thousandths. */
@group(0) @binding(7) var<storage, read_write> torn: array<atomic<u32>>;

fn swung(q: vec4f, v: vec3f) -> vec3f { return 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

@compute @workgroup_size(64) fn wine_joints(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x;
  if (k >= params.joints) { return; }
  if (bonds[k].open >= 1.0) {
    bonds[k].open += 1.0;
    return;
  }
  let joint = joints[k];
  let a = cells[joint.a];
  let b = cells[joint.b];
  let arm_a = joint.from_a + swung(a.turned, joint.from_a);
  let arm_b = joint.from_b + swung(b.turned, joint.from_b);
  // The change alone, not two places a bowl apart: those would lose the small stretch of stiff glass.
  let gap = b.off - a.off + swung(b.turned, joint.from_b) - swung(a.turned, joint.from_a);
  let mean = normalize(a.turned + b.turned);
  let across = joint.across + swung(mean, joint.across);
  let along = joint.along + swung(mean, joint.along);
  let out = cross(along, across);
  // How far b has turned against a.
  let p = b.turned;
  let q = a.turned;
  let bend = 2.0 * (q.w * p.xyz - p.w * q.xyz - cross(p.xyz, q.xyz));
  let bent = dot(bend, along);
  let pull = ACROSS * (dot(gap, across) + 0.5 * joint.wall * abs(bent)) / joint.long;
  var open = bonds[k].open;
  let tip = atomicLoad(&cracked[joint.ends.x]) + atomicLoad(&cracked[joint.ends.y]) > 0u;
  let bears = select(joint.bears, min(joint.bears, TOUGH * sqrt(2.0 / (PI * joint.long))), tip);
  if (pull > bears) {
    // The nearer to what it withstands, the slower a crack runs.
    open += params.slice * FASTEST * (1.0 - bears * bears / (pull * pull)) / joint.side;
  }
  if (open >= 1.0) {
    bonds[k] = Bond(vec3f(0.0), 1.0, vec3f(0.0), vec3f(0.0));
    atomicStore(&cracked[joint.ends.x], 1u);
    atomicStore(&cracked[joint.ends.y], 1u);
    return;
  }
  let parts = b.vel - a.vel + cross(b.spin, arm_b) - cross(a.spin, arm_a);
  let pulled = gap + CALM * parts;
  let per = joint.wall * joint.side / joint.long * (1.0 - open);
  let thin = joint.wall * joint.wall / 12.0;
  let force = per * (ACROSS * dot(pulled, across) * across + ALONG * (dot(pulled, along) * along + dot(pulled, out) * out));
  let turning = per * (ACROSS * thin * bent * along + ALONG * thin * dot(bend, across) * across
    + ACROSS * joint.side * joint.side / 12.0 * dot(bend, out) * out);
  bonds[k] = Bond(force, open, cross(arm_a + 0.5 * gap, force) + turning, -cross(arm_b - 0.5 * gap, force) - turning);
}

@compute @workgroup_size(64) fn wine_cells(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.cells || places[i].fixed_ > 0u) { return; }
  let place = places[i];
  var cell = cells[i];
  var force = vec3f(0.0);
  var turning = vec3f(0.0);
  for (var s = place.first; s < places[i + 1u].first; s++) {
    if (sides[s].joint < 0) { continue; }
    let k = u32(sides[s].joint);
    let bond = bonds[k];
    let first = joints[k].a == i;
    force += select(-bond.force, bond.force, first);
    turning += select(bond.turn_b, bond.turn_a, first);
  }
  // A flat disc of its area turns twice as hard in its plane as out of it.
  let wide = place.area / PI;
  let wall = place.mass / (DENSITY * place.area);
  let tilts = params.slice / (place.mass * (0.25 * wide + wall * wall / 12.0));
  let spins = params.slice / (place.mass * 0.5 * wide);
  let out = place.out + swung(cell.turned, place.out);
  cell.spin += tilts * turning + (spins - tilts) * dot(turning, out) * out;
  cell.vel += params.slice / place.mass * force;
  cell.off += params.slice * cell.vel;
  let w = 0.5 * params.slice * cell.spin;
  cell.turned = normalize(cell.turned + vec4f(w * cell.turned.w + cross(w, cell.turned.xyz), -dot(w, cell.turned.xyz)));
  cells[i] = cell;
}

@compute @workgroup_size(64) fn wine_torn(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x;
  if (k >= params.joints || bonds[k].open < 1.0) { return; }
  let strip = clamp((places[joints[k].a].at.x / WIDE * 0.5 + 0.5) * STRIPS, 0.0, STRIPS - 1.0);
  atomicAdd(&torn[u32(strip)], u32(1e6 * joints[k].side));
}

// ---- The course of the cracks ----
// Joints tear along the borders of cells, so a crack is only known to about a cell. It is drawn as the smoothest course near
// them: the corners of the cells themselves are moved, so that what lies on both sides of a crack still fits together.
/** Angle and radians along the wall, in which nothing is skewed; the corners that joints lead to, or -1; 1 at the rim, 2 at the stem. */
struct Corner { at: vec2f, edge: u32, spare: u32, to: vec3i, joint: vec3i, }
struct Spot { at: vec3f, out: vec3f, }
@group(0) @binding(8) var<storage, read> corners: array<Corner>;
@group(0) @binding(9) var<storage, read_write> shifts: array<vec2f>;
@group(0) @binding(10) var<storage, read_write> spots: array<Spot>;
/** Radius, height, and the way out of the wall at even steps along it. */
@group(0) @binding(11) var<storage, read> line: array<vec4f>;

/** How many of the joints that end at a corner have torn. */
fn cracks_at(i: u32) -> u32 {
  var count = 0u;
  for (var k = 0u; k < 3u; k++) {
    let joint = corners[i].joint[k];
    if (joint >= 0) { count += select(0u, 1u, bonds[joint].open >= 1.0); }
  }
  return count;
}
@compute @workgroup_size(64) fn wine_course(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&corners)) { return; }
  let corner = corners[i];
  if (corner.edge == 2u) { return; }
  var cracks = 0u;
  var young = 0u;
  var onto = 0u;
  var least = 1e30;
  var all = vec2f(0.0);
  var links = 0.0;
  var course = array<vec2f, 3>();
  for (var k = 0u; k < 3u; k++) {
    if (corner.to[k] < 0) { continue; }
    let by = shifts[corner.to[k]];
    all += by;
    links += 1.0;
    let open = bonds[corner.joint[k]].open;
    if (open < 1.0) { continue; }
    var way = corners[corner.to[k]].at - corner.at;
    way.x -= 2.0 * PI * round(way.x / (2.0 * PI));
    course[cracks] = way + by;
    onto = u32(corner.to[k]);
    if (open < least) { least = open; young = cracks; }
    cracks++;
  }
  // The wall beside a crack goes along with it, less and less.
  var shift = 0.97 * all / links;
  if (corner.edge == 1u) {
    shift.y = 0.0;
  } else if (cracks >= 2u) {
    // A crack goes straight on, and where three meet the last to come ends at the other two.
    if (cracks == 3u) { course[young] = course[2]; }
    shift = 0.5 * (course[0] + course[1]) / (1.0 + HOLDS);
  } else if (cracks == 1u && cracks_at(onto) == 3u) {
    // A side branch that stopped after a single joint is shorter than the cells can tell: it goes back into its crack.
    shift = course[0];
  }
  shifts[i] = shift;
}
@compute @workgroup_size(64) fn wine_spots(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&corners)) { return; }
  let at = corners[i].at + shifts[i];
  let last = arrayLength(&line) - 1u;
  let step = clamp(at.y / END, 0.0, 1.0) * f32(last);
  let k = min(u32(step), last - 1u);
  let wall = mix(line[k], line[k + 1u], step - f32(k));
  let turned = vec2f(cos(at.x), sin(at.x));
  spots[i] = Spot(vec3f(wall.x * turned, wall.y), vec3f(wall.z * turned, wall.w));
}
