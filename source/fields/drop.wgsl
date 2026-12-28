// Prince Rupert's drop as irregular cells joined by springs (runtime/drop-grid.ts, model/glass-drop.ts), in millimetres,
// microseconds and N/mm². Each slice first works out all joints and then moves all cells. While the drop cools, a slice of
// the springs goes with each beat of the heat.
struct Params {
  slice: f32,
  keeps: f32, // share of its speed that a cell keeps over a slice
  beat: f32, // seconds of cooling in a slice, 0 once it is hard
  breaks: f32, // 1 while joints may tear
  cells: u32,
  joints: u32,
  fly: f32, // microseconds of flight in this frame
  floor: f32, // where the bench is, seen from the middle of the head
}
struct Slot { push: f32, time: f32, last: f32, } // newtons of the blow; the drop's clock; 1 in the slice that cools the hard drop down
struct Place { at: vec3f, volume: f32, outward: f32, stores: f32, blow: f32, first: u32, }
struct Joint { way: vec3f, long: f32, middle: vec3f, area: f32, a: u32, b: u32, bears: f32, weak: f32, through: f32, }
/** What cell `a` feels of a joint; `b` feels the opposite. `rest` is the stretch at which it neither pulls nor pushes, `warm`
 * its warmth so far, `open` the share that has torn, `born` when it was through, and `flow` the heat from `b` to `a`. */
struct Bond { force: vec3f, rest: f32, warm: f32, open: f32, born: f32, flow: f32, }
/** The mean stress is xx, yy, zz in `pull` and xy, xz, yz in `shear`. `frozen` is what is frozen in over what it takes to part
 * the cell from all others; `crack` is where the first crack reached it, and `torn` the share of its sides that is through. */
struct Cell { off: vec3f, heat: f32, vel: vec3f, frozen: f32, pull: vec3f, torn: f32, shear: vec3f, cracked: f32, crack: vec3f, spare: f32, }

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<uniform> slot: Slot;
@group(0) @binding(2) var<storage, read> places: array<Place>;
/** The joints of each cell in turn. */
@group(0) @binding(3) var<storage, read> sides: array<u32>;
@group(0) @binding(4) var<storage, read> joints: array<Joint>;
@group(0) @binding(5) var<storage, read_write> cells: array<Cell>;
@group(0) @binding(6) var<storage, read_write> bonds: array<Bond>;

@compute @workgroup_size(64) fn drop_joints(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x;
  if (k >= params.joints) { return; }
  let joint = joints[k];
  let a = cells[joint.a];
  let b = cells[joint.b];
  var bond = bonds[k];
  let by = b.off - a.off;
  let now = joint.way + by;
  let far = length(now);
  // The change alone, not a length less another: those would lose the small stretch of stiff glass.
  let stretch = dot(2.0 * joint.way + by, by) / ((far + joint.long) * joint.long);
  if (params.beat > 0.0) {
    let warm = 0.5 * (a.heat + b.heat);
    bond.rest += SHRINKS * (warm - bond.warm);
    bond.warm = warm;
    // Soft glass gives way to what pulls at it.
    bond.rest += (stretch - bond.rest) * (1.0 - exp(-params.beat * exp(min(50.0, (warm - SOFT) / SOFTER))));
    bond.flow = joint.through * (b.heat - a.heat);
  }
  if (slot.last > 0.0) {
    bond.rest += SHRINKS * (WATER - bond.warm);
    bond.warm = WATER;
  }
  var load = STIFF * (stretch - bond.rest);
  bond.force = vec3f(0.0);
  if (bond.open < 1.0 && params.breaks > 0.0) {
    // One spring says little, as it lies askew between irregular cells: what counts is the stress in both.
    let n = joint.way / joint.long;
    let pull = 0.5 * (a.pull + b.pull);
    let shear = 0.5 * (a.shear + b.shear);
    let pulled = dot(pull, n * n) + 2.0 * dot(shear, vec3f(n.x * n.y, n.x * n.z, n.y * n.z));
    let near = a.cracked + b.cracked > 0.0;
    // What has torn already bears nothing.
    let holds = select(joint.bears, joint.weak, near) * (1.0 - bond.open);
    // The nearer to what it takes, the slower a crack runs. With enough frozen in for crumbs finer than cells, it needs no pull.
    var pace = select(0.0, 1.0 - holds * holds / (pulled * pulled), pulled > holds);
    if (near) { pace = max(pace, 1.0 - 1.0 / max(1.0, max(a.frozen, b.frozen))); }
    if (pace > 0.0) {
      let start = select(b.crack, a.crack, a.cracked > 0.0);
      let reach = select(joint.long, max(0.1 * joint.long, distance(joint.middle, start)), near);
      bond.open += params.slice * FASTEST * pace / reach;
      if (bond.open >= 1.0) {
        bond.open = 1.0;
        bond.born = slot.time;
        bonds[k] = bond;
        return;
      }
    }
  }
  if (bond.open >= 1.0 && load >= 0.0) {
    // Broken: the two only push each other.
    bonds[k] = bond;
    return;
  }
  if (load > 0.0) { load *= 1.0 - bond.open; }
  load += STIFF * DAMP * dot(b.vel - a.vel, now) / (far * joint.long);
  bond.force = load * joint.area / far * now;
  bonds[k] = bond;
}

@compute @workgroup_size(64) fn drop_cells(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.cells) { return; }
  let place = places[i];
  var cell = cells[i];
  // Crushed loose, it carries the hammer no more.
  var force = vec3f(0.0, place.blow * slot.push * (1.0 - cell.torn), 0.0);
  var pull = vec3f(0.0);
  var shear = vec3f(0.0);
  var flow = place.outward * (WATER - cell.heat);
  var through = 0.0;
  var whole = 0.0;
  var first = 1e30;
  for (var s = place.first; s < places[i + 1u].first; s++) {
    let k = sides[s];
    let bond = bonds[k];
    let joint = joints[k];
    let sign = select(-1.0, 1.0, joint.a == i);
    force += sign * bond.force;
    flow += sign * bond.flow;
    let half = 0.5 * joint.way;
    pull += half * bond.force;
    shear += half.xxy * bond.force.yzz;
    whole += joint.area;
    if (bond.open >= 1.0) {
      through += joint.area;
      if (cell.cracked == 0.0 && bond.born < first) {
        first = bond.born;
        cell.crack = joint.middle;
      }
    }
  }
  if (first < 1e30) { cell.cracked = 1.0; }
  cell.torn = through / whole;
  cell.pull = pull / place.volume;
  cell.shear = shear / place.volume;
  if (params.beat > 0.0) { cell.heat += params.beat / place.stores * flow; }
  cell.vel = (cell.vel + params.slice / (DENSITY * place.volume) * force) * params.keeps;
  cell.off += params.slice * cell.vel;
  cells[i] = cell;
}

/** At rest: what is frozen in from now on. */
@compute @workgroup_size(64) fn drop_keep(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.cells) { return; }
  var around = 0.0;
  for (var s = places[i].first; s < places[i + 1u].first; s++) { around += 0.5 * joints[sides[s]].area; }
  let pull = cells[i].pull;
  let shear = cells[i].shear;
  let sum = pull.x + pull.y + pull.z;
  // Such springs thin by 1/4 of what they stretch.
  let stored = (1.25 * (dot(pull, pull) + 2.0 * dot(shear, shear)) - 0.25 * sum * sum) / STIFF;
  cells[i].frozen = stored * places[i].volume / (FACES * around);
  cells[i].vel = vec3f(0.0);
  cells[i].heat = WATER;
}

/** Crumbs that no longer touch: each flies on its own, held up by the air and thrown back by the bench. */
@compute @workgroup_size(64) fn drop_fly(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.cells) { return; }
  var cell = cells[i];
  let slice = params.fly / 4.0;
  for (var k = 0; k < 4; k++) {
    cell.vel /= 1.0 + slice * AIR * length(cell.vel);
    cell.vel.y -= slice * 9.81e-9;
    cell.off += slice * cell.vel;
    let at = places[i].at + cell.off;
    // Beside the bench's edge they fall on.
    let on = abs(at.x - BENCH_AT) < BENCH_X && abs(at.z) < BENCH_Z;
    if (on && at.y < params.floor && at.y > params.floor - 6.0) {
      cell.off.y += params.floor - at.y;
      cell.vel *= vec3f(0.6, -0.3, 0.6);
      // What hardly hops any more lies still.
      if (length(cell.vel) < 3e-5) { cell.vel = vec3f(0.0); }
    }
    if (at.y < params.floor - TABLE) {
      cell.off.y += params.floor - TABLE - at.y;
      cell.vel = vec3f(0.0);
    }
  }
  cells[i] = cell;
}

// ---- What the picture needs, once a frame ----
/** For each node of a net round the resting drop the cell nearest to it, or -1. */
@group(1) @binding(0) var<storage, read> owners: array<i32>;
/** Torn share, warmth over 1000, mean pull, and how much of the glass is still where it was. */
@group(1) @binding(1) var inside: texture_storage_3d<rgba16float, write>;
/** The stress across the view: xx less yy, and twice xy. */
@group(1) @binding(2) var across: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4, 4, 4) fn drop_stir(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(inside);
  if (any(id >= size)) { return; }
  let owner = owners[id.x + size.x * (id.y + size.y * id.z)];
  if (owner < 0) { return; }
  let spot = NET_LOW + (vec3f(id) + 0.5) * NET_STEP;
  // A smooth mean over the cell and those round it, so that no cell shows.
  var one = vec4f(0.0);
  var two = vec4f(0.0);
  var all = 0.0;
  let i = u32(owner);
  let first = places[i].first;
  for (var s = first; s <= places[i + 1u].first; s++) {
    var k = i;
    if (s > first) {
      let joint = joints[sides[s - 1u]];
      k = select(joint.a, joint.b, joint.a == i);
    }
    let cell = cells[k];
    let apart = spot - places[k].at;
    let weight = exp(-dot(apart, apart) / (1.2 * SIZE * SIZE));
    all += weight;
    one += weight * vec4f(cell.torn, cell.heat / 1000.0, (cell.pull.x + cell.pull.y + cell.pull.z) / 3.0, 1.0 - smoothstep(0.5, 1.6, length(cell.off) / SIZE));
    two += weight * vec4f(cell.pull.x - cell.pull.y, 2.0 * cell.shear.x, 0.0, 0.0);
  }
  textureStore(inside, id, one / all);
  textureStore(across, id, two / all);
}

/** Square millimetres of crack in each strip of the drop from its left, in thousandths. */
@group(0) @binding(7) var<storage, read_write> torn: array<atomic<u32>>;
@compute @workgroup_size(64) fn drop_torn(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x;
  if (k >= params.joints || bonds[k].open < 1.0) { return; }
  let strip = clamp((joints[k].middle.x + HEAD) / LENGTH * STRIPS, 0.0, STRIPS - 1.0);
  atomicAdd(&torn[u32(strip)], u32(1000.0 * joints[k].area));
}
