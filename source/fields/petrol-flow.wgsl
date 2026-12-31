// The gas as one flow: from the air before the trumpet past the throttle, through the open valves and the cylinder to the end
// of the sawn pipe it is one volume with one field of speeds, and one set of dots goes through all of it. Where it can go
// follows from the walls and from the metal that moves.
// The flow is flat, in the cut, in head units of the head's frame (model/petrol-parts.ts) and seconds before the eye: faces hold the speeds, cells the
// push that keeps the gas's volume. How much comes and leaves, and how the cylinder's gas swells and is pressed together, are
// the engine's (model/petrol-run.ts); ways, jets, tumbling and mixing are worked out here. runtime/petrol-flow.ts puts sizes in front.
struct Asked {
  /** s since the last picture; grid steps in it; counts pictures; begins afresh. */
  seconds: f32, steps: f32, turn: u32, anew: f32,
  /** Piston's crown and how far the valves are open: at the last picture, and now. */
  crown: vec2f, lifts_in: vec2f, lifts_out: vec2f,
  /** Along the throttle's plate. */
  plate: vec2f,
  /** dm²/s that come in, and that leave the cylinder in all; 1/s by which what has not burnt swells; the flame's ball. */
  comes: f32, leaves: f32, swells: f32, radius: f32,
  /** 1: all in the cylinder has burnt. K of the burnt gas there, and as it leaves. Its density over the air's. */
  burnt: f32, heat: f32, out_heat: f32, dense: f32,
  /** The density behind the throttle; drops of petrol that the injector sprays in a second; s the eye adds up. */
  thin: f32, sprays: f32, shutter: f32,
  /** 0 to 1 while what is unburnt in the exhaust burns there. */
  bang: f32,
  /** The diesel's jets: how far they reach, how fast their tips fly, how much they widen, how strongly they drive. */
  jet: vec4f,
  /** 0 to 1: how black the diesel's fire leaves the gas. */
  soot: f32,
  /** Drops a second out of a carburettor's idle hole and its pump's spout (`sprays` then leave its main jet); its choke's plate, radians from upright. */
  idles: f32, pumps: f32, choke: f32,
  /** dm²/s by which more leaves than comes: in the intake before the throttle, behind it, and in the exhaust; and the exhaust's density over the room's. */
  gives: vec3f, thin_out: f32,
  /** s before the eye that a drop of a direct injector lasts, and dm that it flies in that time. */
  life: f32, throws: f32,
  /** dm/s up to which gas is shown as fast as it is. */
  calm: f32,
  /** The Wankel's three chambers. First three: dm²/s that leave by its ports, 1/s by which what has not burnt swells, and
   * where it burns, from and to as shares of the way from its trailing end. Next three: K of its gas, its density over
   * the air's, in the first of these also dm²/s that stream on where the drawn exhaust ends, and last the share of its
   * gas that has burnt. */
  chambers: array<vec4f, 6>,
}
/** `state`: 0 is no more there, 1 gas, 2 burnt gas, 3 petrol as drops, 4 petrol on metal. `petrol`: how much of it is in the air there, 1 where it just burns up. `trail`: the way it is on, newest first. `from_`: where a drop came from. */
struct Dot { at: vec2f, state: u32, there: f32, heat: f32, goes: f32, petrol: f32, depth: f32, speed: vec2f, from_: vec2f, trail: array<vec2f, TRAIL> }
/** `mixed`: the petrol in the cylinder's air, all in all. */
struct Now { step: u32, crown: f32, lift_in: f32, lift_out: f32, rises: f32, swells: f32, swells_burnt: f32, mixed: f32, falls: f32, share: f32, pipes: vec3f, ends: vec2f, sums: array<vec2f, SIZE.y>, rooms: array<vec4f, 3> }
@group(0) @binding(0) var<uniform> asked: Asked;
@group(0) @binding(1) var<storage, read_write> now: Now;
@group(0) @binding(2) var<storage, read_write> grid: array<f32>;
@group(0) @binding(3) var<storage, read_write> crowds: array<atomic<u32>, 2 * CROWDS>;
@group(0) @binding(4) var<storage, read_write> dots: array<Dot>;

fn size_of(level: u32) -> vec2u { return vec2u(SIZE.x >> level, SIZE.y >> level); }
fn spot(c: vec2u) -> u32 { return c.y * SIZE.x + c.x; }
fn cells_at(p: vec2f) -> vec2f { return (p - LOW) / CELL; }
fn place_of(cells: vec2f) -> vec2f { return LOW + cells * CELL; }
// The two-stroke (model/hot-bulb-parts.ts) lies on its side: its piston goes along x, and where the four-strokes' fire
// begins at the plug, its own begins in the bulb.
const PLUG = select(vec2f(0.0, ROOF - 0.03), HOT_AT.xy, HOT_BULB);
/** Where the two-stroke's pipes end: the room that its intake draws from, and where its exhaust leaves. */
fn hb_intake(p: vec2f) -> bool { return p.x > HB_FROM.x && p.y > HB_FROM.y; }
fn hb_sink(p: vec2f) -> bool { return p.y > HB_SINK && p.x < -3.0; }
fn in_exhaust(p: vec2f) -> bool {
  if (HOT_BULB) { return p.y > HB_HALF && p.x < -3.0; }
  // The Wankel's leaves to the upper left, outside its bore.
  if (WANKEL) { return p.y > 0.0 && !wk_inside(p); }
  return p.x > 0.0;
}
/** Where the Wankel's drawn exhaust ends. */
fn wk_sink(p: vec2f) -> bool { return p.y > 0.0 && p.x < LOW.x + 0.1; }

// ---- Metal
/** m into the still metal; below 0 where gas can be. */
fn walls_at(p: vec2f) -> f32 {
  let at = clamp(cells_at(p) - 0.5, vec2f(0.0), vec2f(SIZE) - 1.001);
  let i = spot(vec2u(at));
  let f = fract(at);
  return mix(mix(grid[WALLS + i], grid[WALLS + i + 1u], f.x), mix(grid[WALLS + i + SIZE.x], grid[WALLS + i + SIZE.x + 1u], f.x), f.y);
}
/** A valve's head that is open so far: to its metal, below 0 in it. Its stem is left out: in the flat cut it would part the channel, where the gas goes round it. */
fn valve_at(p: vec2f, way: vec2f, r: f32, lift: f32) -> f32 {
  let q = p - (way * (BALL - lift) + vec2f(0.0, ROOF - BALL));
  let t = dot(q, way);
  let s = abs(q.x * way.y - q.y * way.x);
  let wide = select(mix(r, 0.6 * r, saturate((t - 0.024) / 0.026)), r, t < 0.024);
  return max(max(-0.014 - t, t - 0.05), 0.8 * (s - wide));
}
fn plate_at(q: vec2f, along_: vec2f) -> f32 { return max(abs(dot(q, along_)) - PLATE_LONG, abs(q.x * along_.y - q.y * along_.x) - 0.012); }
fn throttle_at(p: vec2f) -> f32 {
  return plate_at(p - vec2f(PLATE_AT, 0.5), asked.plate);
}
/** To what moves, below 0 in it. */
fn metal_at(p: vec2f) -> f32 {
  if (WANKEL) {
    if (p.x < WK_PLATE.x + 0.4) {
      let q = p - WK_PLATE;
      return max(abs(dot(q, asked.plate)) - WK_PIPE + 0.008, abs(q.x * asked.plate.y - q.y * asked.plate.x) - 0.012);
    }
    return wk_rotor(p, now.crown);
  }
  if (HOT_BULB) {
    // The piston with the nose on its crown, and the two air flaps while nothing comes through them.
    let along_ = p.x - now.crown;
    let piston = max(max(-along_, along_ - HB_LONG), abs(p.y) - HB_HALF - 0.002);
    let nose = max(max(along_ + 0.0, -along_ - 0.3), max(p.y + 0.3 + 0.6 * max(0.0, -along_), -0.82 - p.y));
    let flaps = max(abs(p.x) - 0.52, abs(p.y - HB_AROUND - 0.12) - 0.05);
    return min(min(piston, nose), select(flaps, 1.0, now.lift_in > 0.5));
  }
  if (MIXER && p.x < THROAT_AT) { return plate_at(p - vec2f(CHOKE_AT, 0.5), vec2f(sin(asked.choke), cos(asked.choke))); }
  if (p.x < -1.2) { return select(throttle_at(p), 1.0, DIESEL); }
  let valves = min(valve_at(p, INTAKE_WAY, INTAKE_WIDE, now.lift_in), valve_at(p, EXHAUST_WAY, EXHAUST_WIDE, now.lift_out));
  return min(valves, select(1.0, p.y - now.crown + bowl_at(abs(p.x)), abs(p.x) < HALF + 0.02));
}
@compute @workgroup_size(1) fn move_metal() {
  now.step += 1u;
  let share = f32(now.step) / asked.steps;
  now.crown = mix(asked.crown.x, asked.crown.y, share);
  now.lift_in = mix(asked.lifts_in.x, asked.lifts_in.y, share);
  now.lift_out = mix(asked.lifts_out.x, asked.lifts_out.y, share);
  now.rises = (asked.crown.y - asked.crown.x) / max(asked.seconds, 1e-4);
}
fn in_piston(p: vec2f) -> bool {
  if (WANKEL) { return wk_inside(p) && wk_rotor(p, now.crown) < 0.0; }
  if (HOT_BULB) { return abs(p.y) < HB_HALF && p.x > now.crown && p.x < now.crown + HB_LONG; }
  return abs(p.x) < HALF && p.y < now.crown - bowl_at(abs(p.x));
}
@compute @workgroup_size(8, 8) fn shape(@builtin(global_invocation_id) id: vec3u) {
  let i = spot(id.xy);
  let low = place_of(vec2f(id.xy));
  var open = vec3f(grid[STILL + i], grid[STILL + CELLS + i], grid[STILL + 2u * CELLS + i]);
  // The Wankel's rotor is dear to ask: a cell's width from it, its middle answers for all of the cell.
  var off = 0.0;
  if (WANKEL && low.x >= WK_PLATE.x + 0.4 && any(open > vec3f(0.0))) { off = wk_rotor(low + 0.5 * CELL, now.crown); }
  if (off < -CELL) { open = vec3f(0.0); }
  if (any(open > vec3f(0.0)) && off <= CELL) {
    var free = vec3f(0.0);
    for (var k = 0; k < 4; k++) {
      let t = (f32(k) + 0.5) * 0.25 * CELL;
      let s = (f32((k * 2 + 1) & 3) + 0.5) * 0.25 * CELL;
      free += select(vec3f(0.0), vec3f(0.25), vec3f(metal_at(low + vec2f(0.0, t)), metal_at(low + vec2f(t, 0.0)), metal_at(low + vec2f(t, s))) > vec3f(0.0));
    }
    open *= free;
  }
  // A lower face is either in the piston or free, an upright one by its middle, so what it pushes comes out even.
  let below = off <= CELL && in_piston(low + vec2f(0.5 * CELL, 0.0));
  let left = off <= CELL && in_piston(low + vec2f(0.0, 0.5 * CELL));
  if (below) { open.y = 0.0; }
  if (left) { open.x = 0.0; }
  // What the Wankel's rotor takes along through the two faces, asked for by `swept` and `swept_along` many times a step.
  if (WANKEL) {
    grid[MOVED + i] = select(0.0, grid[STILL + i] * wk_moves(low + vec2f(0.0, 0.5 * CELL)).x, left);
    grid[MOVED + CELLS + i] = select(0.0, grid[STILL + CELLS + i] * wk_moves(low + vec2f(0.5 * CELL, 0.0)).y, below);
    // And which chamber the cell's middle is in and how far along it, for the same reason.
    var at = vec2f(-1.0, 0.0);
    if (grid[STILL + 2u * CELLS + i] > 0.0) { at = wk_chamber(low + 0.5 * CELL, now.crown); }
    grid[MOVED + 2u * CELLS + i] = at.x;
    grid[MOVED + 3u * CELLS + i] = at.y;
  }
  grid[OPEN_X + i] = select(open.x, 0.0, open.x < 0.02);
  grid[OPEN_Y + i] = select(open.y, 0.0, open.y < 0.02);
  grid[ROOM + i] = open.z;
}
/** The open parts of the coarser cells' faces, and of the cells. */
fn halve(level: u32, c: vec2u) {
  let size = size_of(level + 1u);
  if (any(c >= size)) { return; }
  let wide = size.x * 2u;
  let a = LEVEL[level] + 2u * c.y * wide + 2u * c.x;
  let i = LEVEL[level + 1u] + c.y * size.x + c.x;
  grid[OPEN_X + i] = 0.5 * (grid[OPEN_X + a] + grid[OPEN_X + a + wide]);
  grid[OPEN_Y + i] = 0.5 * (grid[OPEN_Y + a] + grid[OPEN_Y + a + 1u]);
  grid[ROOM + i] = 0.25 * (grid[ROOM + a] + grid[ROOM + a + 1u] + grid[ROOM + a + wide] + grid[ROOM + a + wide + 1u]);
}
@compute @workgroup_size(8, 8) fn halve_0(@builtin(global_invocation_id) id: vec3u) { halve(0u, id.xy); }
@compute @workgroup_size(8, 8) fn halve_1(@builtin(global_invocation_id) id: vec3u) { halve(1u, id.xy); }
@compute @workgroup_size(8, 8) fn halve_2(@builtin(global_invocation_id) id: vec3u) { halve(2u, id.xy); }

// ---- How the cylinder's gas swells
/** dm/s that the piston takes along through a cell's lower face, by the part of it that it shuts. */
/** dm/s of the rotor's metal at a place: with the eccentric, and about its own middle at a third of the shaft. */
fn wk_moves(p: vec2f) -> vec2f {
  let from_ = p - wk_middle(now.crown);
  return now.rises * (WK_E * vec2f(-sin(now.crown), cos(now.crown)) + vec2f(-from_.y, from_.x) / 3.0);
}
fn swept(c: vec2u) -> f32 {
  if (HOT_BULB) { return 0.0; }
  if (WANKEL) { return grid[MOVED + CELLS + spot(c)]; }
  let i = spot(c);
  return select(0.0, grid[STILL + CELLS + i] * now.rises, in_piston(place_of(vec2f(c) + vec2f(0.5, 0.0))));
}
/** The same through its left face, where the piston lies on its side. */
fn swept_along(c: vec2u) -> f32 {
  if ((!HOT_BULB && !WANKEL) || c.x >= SIZE.x) { return 0.0; }
  if (WANKEL) { return grid[MOVED + spot(c)]; }
  let i = spot(c);
  return select(0.0, grid[STILL + i] * now.rises, in_piston(place_of(vec2f(c) + vec2f(0.0, 0.5))));
}
fn in_chamber(p: vec2f) -> bool {
  if (WANKEL) { return wk_inside(p); }
  if (HOT_BULB) { return (abs(p.y) <= HB_HALF && p.x < now.crown && p.x > HB_HEAD) || distance(p, HOT_AT.xy) < HOT_R - 0.15 || (abs(p.y) < HB_NECK && p.x > HOT_AT.x && p.x <= HB_HEAD); }
  return abs(p.x) < HALF && distance(p, vec2f(0.0, ROOF - BALL)) < BALL;
}
/** The Wankel's flame runs both ways from where the plug's place in the chamber is, and never reaches its trailing end. */
fn wk_burns(at: vec2f) -> bool {
  if (at.x < 0.0) { return false; }
  let span = asked.chambers[u32(at.x)].zw;
  return span.y > span.x && at.y >= span.x && at.y <= span.y;
}
/** `wk_chamber` of a cell's middle, as `shape` left it. */
fn wk_at(i: u32) -> vec2f { return vec2f(grid[MOVED + 2u * CELLS + i], grid[MOVED + 3u * CELLS + i]); }
fn in_flame(p: vec2f) -> bool {
  if (WANKEL) { return wk_burns(wk_chamber(p, now.crown)); }
  return asked.burnt > 0.0 || distance(p, PLUG) < asked.radius;
}
var<workgroup> rows: array<vec4f, SIZE.y>;
var<workgroup> rows_case: array<f32, SIZE.y>;
var<workgroup> rows_in: array<f32, SIZE.y>;
var<workgroup> rows_out: array<f32, SIZE.y>;
var<workgroup> ways: array<vec3f, SIZE.y>;
/** Of the pipes: 0 before the throttle, 1 behind it, 2 the exhaust. The two-stroke's: 0 its crankcase with the passage,
 * 1 its intake, 2 its exhaust. */
fn pipe_at(p: vec2f) -> u32 {
  if (HOT_BULB) { return select(select(0u, 1u, p.y > HB_AROUND + 0.1 && p.x > -1.0), 2u, in_exhaust(p)); }
  if (WANKEL) { return select(select(1u, 0u, p.x < WK_PLATE.x), 2u, p.y > 0.0); }
  return select(select(1u, 0u, p.x < PLATE_AT), 2u, p.x > 0.0);
}
/** Of each chamber in a row: room not burnt, room burnt, what the rotor takes. Of the pipes there: their three parts' room,
 * and the cells where the exhaust ends. */
var<workgroup> wk_rows: array<vec4f, 3u * SIZE.y>;
var<workgroup> wk_ways: array<vec4f, SIZE.y>;
/** As `swell`, for three chambers: each comes out even with what the rotor takes and what passes its ports. */
@compute @workgroup_size(SIZE.y) fn swell_rotor(@builtin(local_invocation_index) row: u32) {
  var own = array<vec4f, 3>();
  var way = vec4f(0.0);
  for (var x = 0u; x < SIZE.x; x++) {
    let c = vec2u(x, row);
    let p = place_of(vec2f(c) + 0.5);
    let room = grid[ROOM + spot(c)];
    var takes = 0.0;
    if (row + 1u < SIZE.y) { takes = swept(c + vec2u(0u, 1u)) - swept(c) + swept_along(c + vec2u(1u, 0u)) - swept_along(c); }
    let at = wk_at(spot(c));
    if (at.x < 0.0) {
      way[pipe_at(p)] += room;
      if (wk_sink(p)) { way.w += room; }
      continue;
    }
    // A cell that the rotor covers still counts what it pushes out.
    let k = u32(at.x);
    if (wk_burns(at)) { own[k].y += room; } else { own[k].x += room; }
    own[k].z += takes;
  }
  for (var k = 0u; k < 3u; k++) { wk_rows[3u * row + k] = own[k]; }
  wk_ways[row] = way;
  workgroupBarrier();
  if (row != 0u) { return; }
  var ways = vec4f(0.0);
  for (var y = 0u; y < SIZE.y; y++) { ways += wk_ways[y]; }
  now.pipes = asked.gives / max(ways.xyz, vec3f(1.0)) / CELL / CELL;
  now.ends = vec2f(0.0, asked.chambers[3].z) / max(ways.w, 1.0) / CELL / CELL;
  for (var k = 0u; k < 3u; k++) {
    var all = vec4f(0.0);
    for (var y = 0u; y < SIZE.y; y++) { all += wk_rows[3u * y + k]; }
    let out = asked.chambers[k].x / CELL + all.z;
    let room = max(1.0, all.x + all.y);
    var swells = vec2f(out / room / CELL);
    if (all.x >= 30.0 && all.y >= 30.0) { swells = vec2f(asked.chambers[k].y, (out - asked.chambers[k].y * CELL * all.x) / all.y / CELL); }
    now.rooms[k] = vec4f(swells, 0.0, 0.0);
  }
}
/** The burnt gas swells by just as much as makes the cylinder come out even with what the piston takes and what leaves. */
@compute @workgroup_size(SIZE.y) fn swell(@builtin(local_invocation_index) row: u32) {
  var own = vec4f(0.0);
  var way = vec3f(0.0);
  rows_case[row] = 0.0;
  rows_in[row] = 0.0;
  rows_out[row] = 0.0;
  for (var x = 0u; x < SIZE.x; x++) {
    let c = vec2u(x, row);
    let p = place_of(vec2f(c) + 0.5);
    let room = grid[ROOM + spot(c)];
    if (!in_chamber(p)) {
      way[pipe_at(p)] += room;
      // What the piston takes from its crankcase, and the cells that its pipes end in.
      if (HOT_BULB) {
        if (pipe_at(p) == 0u) { rows_case[row] += swept_along(c + vec2u(1u, 0u)) - swept_along(c); }
        if (hb_intake(p)) { rows_in[row] += room; }
        if (hb_sink(p)) { rows_out[row] += room; }
      }
      continue;
    }
    own.w += room * grid[PETROL + spot(c)];
    if (in_flame(p)) { own.y += room; } else { own.x += room; }
    if (row + 1u < SIZE.y) { own.z += swept(c + vec2u(0u, 1u)) - swept(c) + swept_along(c + vec2u(1u, 0u)) - swept_along(c); }
  }
  rows[row] = own;
  ways[row] = way;
  workgroupBarrier();
  if (row != 0u) { return; }
  var all = vec4f(0.0);
  var pipes = vec3f(0.0);
  for (var k = 0u; k < SIZE.y; k++) { all += rows[k]; pipes += ways[k]; }
  now.pipes = asked.gives / max(pipes, vec3f(1.0)) / CELL / CELL;
  if (HOT_BULB) {
    var case_ = 0.0;
    var ends = vec2f(0.0);
    for (var k = 0u; k < SIZE.y; k++) { case_ += rows_case[k]; ends += vec2f(rows_in[k], rows_out[k]); }
    // The pipes keep their room; the crankcase gives what goes up the passage less what comes through the flaps, and takes what the piston does.
    now.pipes = vec3f((asked.gives.x / CELL + case_) / max(pipes.x, 1.0) / CELL, 0.0, 0.0);
    now.ends = vec2f(asked.comes, asked.jet.x) / max(ends, vec2f(1.0)) / CELL / CELL;
  }
  now.mixed = all.w / max(1.0, all.x + all.y);
  let out = asked.leaves / CELL + all.z;
  // With a flame of a few cells only, or none, all swells alike.
  if (all.y < 30.0 || all.x < 30.0) { now.swells = out / max(1.0, all.x + all.y) / CELL; now.swells_burnt = now.swells; return; }
  now.swells = asked.swells;
  now.swells_burnt = (out - asked.swells * CELL * all.x) / all.y / CELL;
}

// ---- The flow
fn face(plane: u32, x: i32, y: i32) -> f32 {
  let c = clamp(vec2i(x, y), vec2i(0), vec2i(SIZE) - 1);
  return grid[plane + u32(c.y) * SIZE.x + u32(c.x)];
}
fn between(plane: u32, at: vec2f) -> f32 {
  let i = vec2i(floor(at));
  let f = fract(at);
  return mix(mix(face(plane, i.x, i.y), face(plane, i.x + 1, i.y), f.x), mix(face(plane, i.x, i.y + 1), face(plane, i.x + 1, i.y + 1), f.x), f.y);
}
/** dm/s at a place, in cells from the grid's corner. */
fn speeds_at(plane: u32, at: vec2f) -> vec2f { return vec2f(between(plane, at - vec2f(0.0, 0.5)), between(plane + CELLS, at - vec2f(0.5, 0.0))); }
/** Faster gas is shown slower: as it is up to `calm`, then only a little faster for each doubling. */
fn shown(v: vec2f) -> vec2f {
  let fast = length(v);
  let calm = asked.calm;
  return select(v * (calm * (1.0 + log(max(fast, calm) / calm)) / max(fast, 1e-6)), v, fast <= calm);
}
fn is_free(at: vec2f) -> bool {
  let c = vec2u(max(at, vec2f(0.0)));
  return all(c < SIZE) && grid[ROOM + spot(min(c, SIZE - 1u))] > 0.02;
}
fn moved(at: vec2f, seconds: f32) -> f32 { return length(shown(speeds_at(SPEED, at))) * seconds / CELL; }
/** Where the gas that is at a place now was a step ago. It carries its swing as fast as it is shown, so swirls and dots go together. */
fn came_from(at: vec2f, seconds: f32) -> vec2f {
  var p = at;
  let parts = clamp(ceil(0.5 * moved(at, seconds)), 1.0, 8.0);
  for (var k = 0.0; k < parts; k += 1.0) {
    let half_ = p - 0.5 * seconds / parts / CELL * shown(speeds_at(SPEED, p));
    let next = p - seconds / parts / CELL * shown(speeds_at(SPEED, half_));
    if (!is_free(next)) { break; }
    p = next;
  }
  return p;
}
/** The mean of what is round a place, wider the more cells the gas `goes`: swirls too small for the cells die out over the same way at any speed. */
fn smeared(plane: u32, at: vec2f, goes: f32) -> f32 {
  let wide = sqrt(SMEARS * goes);
  var sum = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) { sum += f32((2 - abs(x)) * (2 - abs(y))) * between(plane, at + wide * vec2f(vec2i(x, y))); }
  }
  return sum / 16.0;
}
fn eased_swing(v: f32, at: vec2f) -> f32 {
  let all = speeds_at(SPEED, at);
  return v * sqrt(length(shown(all)) / max(length(all), 1e-3));
}
/** The two of the diesel's jets that lie in the cut: the speed they give the gas here, and how firmly. */
fn jet_at(p: vec2f) -> vec3f {
  let q = vec2f(abs(p.x), p.y - NOZZLE);
  let s = dot(q, JET);
  let off = abs(q.x * JET.y - q.y * JET.x);
  let wide = 0.012 + s * asked.jet.z;
  let firm = asked.jet.w * step(0.0, s) * step(s, asked.jet.x) * smoothstep(1.2 * wide, 0.4 * wide, off);
  return vec3f(vec2f(select(-1.0, 1.0, p.x > 0.0) * JET.x, JET.y) * asked.jet.y / (1.0 + s / 0.1), firm);
}
@compute @workgroup_size(8, 8) fn carry(@builtin(global_invocation_id) id: vec3u) {
  let c = id.xy;
  let i = spot(c);
  let seconds = asked.seconds / asked.steps;
  if (asked.anew > 0.0) {
    grid[CARRIED + i] = 0.0;
    grid[CARRIED + CELLS + i] = 0.0;
    grid[PETROL + CELLS + i] = 0.0;
    return;
  }
  let keeps = exp(-seconds / CALMS);
  let left = came_from(vec2f(c) + vec2f(0.0, 0.5), seconds);
  let below = came_from(vec2f(c) + vec2f(0.5, 0.0), seconds);
  grid[CARRIED + i] = keeps * eased_swing(smeared(SPEED, left - vec2f(0.0, 0.5), moved(left, seconds)), left);
  grid[CARRIED + CELLS + i] = keeps * eased_swing(smeared(SPEED + CELLS, below - vec2f(0.5, 0.0), moved(below, seconds)), below);
  if (DIESEL && asked.jet.w > 0.0) {
    let a = jet_at(place_of(vec2f(c) + vec2f(0.0, 0.5)));
    let b = jet_at(place_of(vec2f(c) + vec2f(0.5, 0.0)));
    grid[CARRIED + i] = mix(grid[CARRIED + i], a.x, a.z);
    grid[CARRIED + CELLS + i] = mix(grid[CARRIED + CELLS + i], b.y, b.z);
  }
  // The air's petrol goes along and burns; in a diesel it is soot that goes along, and comes from the fire. In the cylinder whirls too small for the flat cut mix it through.
  let was = came_from(vec2f(c) + 0.5, seconds);
  let p = place_of(vec2f(c) + 0.5);
  var petrol = between(PETROL, was - 0.5);
  // The Wankel's is the share of burnt gas, as the two-stroke's: fire makes it, only fresh gas comes in, and what a chamber
  // holds of it is the run's. (Its mixture is the controller's and is not told from air.)
  if (WANKEL) {
    let at = wk_at(i);
    if (at.x >= 0.0) {
      petrol = select(mix(asked.chambers[3u + u32(at.x)].w, petrol, exp(-seconds / 0.1)), 1.0, wk_burns(at));
    } else if (p.x < LOW.x + 0.1 && p.y < 0.0) { petrol = 0.0; }
  }
  if (in_chamber(p) && !HOT_BULB && !WANKEL) { petrol = select(mix(now.mixed, petrol, exp(-seconds / MIXES)), select(0.0, asked.soot, DIESEL), in_flame(p)); }
  // The two-stroke's is the share of burnt gas: fire makes it, and only air comes in.
  if (HOT_BULB) { petrol = select(select(petrol, 1.0, in_chamber(p) && in_flame(p)), 0.0, hb_intake(p)); }
  // Too fast to see single strokes: what leaves has the burnt share of the run's whole cycle.
  if (HOT_BULB && asked.soot > 0.0 && (in_chamber(p) || in_exhaust(p))) { petrol = asked.soot; }
  grid[PETROL + CELLS + i] = select(petrol, 0.0, grid[ROOM + i] <= 0.0);
}
/** What comes in from the room goes in evenly. */
fn enters(c: vec2u) -> f32 {
  // The Wankel's exhaust ends at the left edge too, above the middle.
  return select(0.0, asked.comes / ENTRY, !HOT_BULB && grid[STILL + spot(c)] > 0.0 && (!WANKEL || place_of(vec2f(c) + 0.5).y < 0.0));
}
@compute @workgroup_size(8, 8) fn owe(@builtin(global_invocation_id) id: vec3u) {
  let c = id.xy;
  let i = spot(c);
  grid[PETROL + i] = grid[PETROL + CELLS + i];
  grid[PUSH + i] = 0.0;
  grid[SUM + i] = 0.0;
  grid[WAY + i] = 0.0;
  if (c.x == 0u) { grid[CARRIED + i] = enters(c); }
  var out = 0.0;
  if (c.x + 1u < SIZE.x) { out += grid[OPEN_X + i + 1u] * grid[CARRIED + i + 1u] + swept_along(c + vec2u(1u, 0u)); } else { out += grid[ROOM + i] * grid[CARRIED + i]; }
  if (c.y + 1u < SIZE.y) { out += grid[OPEN_Y + i + SIZE.x] * grid[CARRIED + CELLS + i + SIZE.x] + swept(c + vec2u(0u, 1u)); }
  out -= grid[OPEN_X + i] * select(grid[CARRIED + i], enters(c), c.x == 0u) + swept(c) + swept_along(c) + grid[OPEN_Y + i] * grid[CARRIED + CELLS + i];
  let p = place_of(vec2f(c) + 0.5);
  var at = vec2f(-1.0, 0.0);
  if (WANKEL) { at = wk_at(i); }
  if (at.x >= 0.0) {
    let swells = now.rooms[u32(at.x)].xy;
    out -= select(swells.x, swells.y, wk_burns(at)) * grid[ROOM + i] * CELL;
  } else if (in_chamber(p)) { out -= select(now.swells, now.swells_burnt, in_flame(p)) * grid[ROOM + i] * CELL; } else { out -= now.pipes[pipe_at(p)] * grid[ROOM + i] * CELL; }
  if (HOT_BULB) {
    if (hb_intake(p)) { out -= now.ends.x * grid[ROOM + i] * CELL; }
    if (hb_sink(p)) { out += now.ends.y * grid[ROOM + i] * CELL; }
  }
  if (WANKEL && wk_sink(p)) { out += now.ends.y * grid[ROOM + i] * CELL; }
  grid[OWES + i] = select(0.0, out, dot(round_(0u, c).open, vec4f(1.0)) > 1e-4);
}
/** The openings round a cell, left, right, below, above, and the pushes behind them. At the right end the pipe is open: no push. */
struct Round { open: vec4f, push_: vec4f }
fn round_(level: u32, c: vec2u) -> Round {
  let size = size_of(level);
  let i = LEVEL[level] + c.y * size.x + c.x;
  var r = Round();
  if (c.x > 0u) { r.open.x = grid[OPEN_X + i]; r.push_.x = grid[PUSH + i - 1u]; }
  if (c.x + 1u < size.x) { r.open.y = grid[OPEN_X + i + 1u]; r.push_.y = grid[PUSH + i + 1u]; } else { r.open.y = grid[ROOM + i]; }
  if (c.y > 0u) { r.open.z = grid[OPEN_Y + i]; r.push_.z = grid[PUSH + i - size.x]; }
  if (c.y + 1u < size.y) { r.open.w = grid[OPEN_Y + i + size.x]; r.push_.w = grid[PUSH + i + size.x]; }
  return r;
}
fn smooth_(level: u32, odd: u32, id: vec2u) {
  let c = vec2u(2u * id.x + ((id.y + odd) & 1u), id.y);
  let size = size_of(level);
  if (any(c >= size)) { return; }
  let i = LEVEL[level] + c.y * size.x + c.x;
  let r = round_(level, c);
  let open = dot(r.open, vec4f(1.0)) + GIVES;
  if (open > 1e-4) { grid[PUSH + i] = (dot(r.open, r.push_) - grid[OWES + i]) / open; }
}
fn left_over(level: u32, c: vec2u) -> f32 {
  let i = LEVEL[level] + c.y * size_of(level).x + c.x;
  let r = round_(level, c);
  return grid[OWES + i] - dot(r.open, r.push_ - grid[PUSH + i]) + GIVES * grid[PUSH + i];
}
fn coarser(level: u32, c: vec2u) {
  let size = size_of(level + 1u);
  if (any(c >= size)) { return; }
  let i = LEVEL[level + 1u] + c.y * size.x + c.x;
  grid[OWES + i] = left_over(level, 2u * c) + left_over(level, 2u * c + vec2u(1u, 0u)) + left_over(level, 2u * c + vec2u(0u, 1u)) + left_over(level, 2u * c + 1u);
  grid[PUSH + i] = 0.0;
}
fn finer(level: u32, c: vec2u) {
  let size = size_of(level);
  if (any(c >= size)) { return; }
  grid[PUSH + LEVEL[level] + c.y * size.x + c.x] += grid[PUSH + LEVEL[level + 1u] + (c.y / 2u) * (size.x / 2u) + c.x / 2u];
}
@compute @workgroup_size(8, 8) fn smooth_0_0(@builtin(global_invocation_id) id: vec3u) { smooth_(0u, 0u, id.xy); }
@compute @workgroup_size(8, 8) fn smooth_0_1(@builtin(global_invocation_id) id: vec3u) { smooth_(0u, 1u, id.xy); }
@compute @workgroup_size(8, 8) fn smooth_1_0(@builtin(global_invocation_id) id: vec3u) { smooth_(1u, 0u, id.xy); }
@compute @workgroup_size(8, 8) fn smooth_1_1(@builtin(global_invocation_id) id: vec3u) { smooth_(1u, 1u, id.xy); }
@compute @workgroup_size(8, 8) fn smooth_2_0(@builtin(global_invocation_id) id: vec3u) { smooth_(2u, 0u, id.xy); }
@compute @workgroup_size(8, 8) fn smooth_2_1(@builtin(global_invocation_id) id: vec3u) { smooth_(2u, 1u, id.xy); }
@compute @workgroup_size(8, 8) fn coarser_0(@builtin(global_invocation_id) id: vec3u) { coarser(0u, id.xy); }
@compute @workgroup_size(8, 8) fn coarser_1(@builtin(global_invocation_id) id: vec3u) { coarser(1u, id.xy); }
@compute @workgroup_size(8, 8) fn coarser_2(@builtin(global_invocation_id) id: vec3u) { coarser(2u, id.xy); }
@compute @workgroup_size(8, 8) fn finer_0(@builtin(global_invocation_id) id: vec3u) { finer(0u, id.xy); }
@compute @workgroup_size(8, 8) fn finer_1(@builtin(global_invocation_id) id: vec3u) { finer(1u, id.xy); }
@compute @workgroup_size(8, 8) fn finer_2(@builtin(global_invocation_id) id: vec3u) { finer(2u, id.xy); }
/** The coarsest level in one go. */
const COARSE = vec2u(SIZE.x / 8u, SIZE.y / 8u);
const HELD = COARSE.x * COARSE.y;
var<workgroup> held: array<f32, HELD>;
/** What does not change over the sweeps: a cell's openings left, below, right and above, all of them with the pipe's end, and what it owes. */
struct Tied { k: u32, open: vec4f, all: f32, owes: f32 }
const THREADS = 240u;
/** Each thread's cells: as many of one colour of the chessboard as of the other, so that none waits. */
const EACH = HELD / THREADS / 2u;
const_assert HELD % (2u * THREADS) == 0u && COARSE.x % 2u == 0u;
var<private> tied: array<Tied, 2u * EACH>;
@compute @workgroup_size(THREADS) fn coarsest(@builtin(local_invocation_index) own: u32) {
  for (var m = 0u; m < 2u * EACH; m++) {
    let j = own + THREADS * (m % EACH);
    let y = j / (COARSE.x / 2u);
    let c = vec2u(2u * (j % (COARSE.x / 2u)) + ((y + m / EACH) & 1u), y);
    let k = c.y * COARSE.x + c.x;
    let i = LEVEL[3] + k;
    var t = Tied(k, vec4f(0.0), GIVES, grid[OWES + i]);
    if (c.x > 0u) { t.open.x = grid[OPEN_X + i]; t.all += t.open.x; }
    if (c.y > 0u) { t.open.y = grid[OPEN_Y + i]; t.all += t.open.y; }
    if (c.x + 1u < COARSE.x) { t.open.z = grid[OPEN_X + i + 1u]; t.all += t.open.z; } else { t.all += grid[ROOM + i]; }
    if (c.y + 1u < COARSE.y) { t.open.w = grid[OPEN_Y + i + COARSE.x]; t.all += t.open.w; }
    tied[m] = t;
    held[k] = 0.0;
  }
  workgroupBarrier();
  for (var n = 0u; n < SWEEPS; n++) {
    for (var m = 0u; m < EACH; m++) {
      let t = tied[(n & 1u) * EACH + m];
      // A neighbour that is not there has no opening.
      let sum = -t.owes + t.open.x * held[max(t.k, 1u) - 1u] + t.open.y * held[max(t.k, COARSE.x) - COARSE.x]
        + t.open.z * held[min(t.k + 1u, HELD - 1u)] + t.open.w * held[min(t.k + COARSE.x, HELD - 1u)];
      if (t.all > 1e-4) { held[t.k] = mix(held[t.k], sum / t.all, 1.8); }
    }
    workgroupBarrier();
  }
  for (var m = 0u; m < 2u * EACH; m++) { grid[PUSH + LEVEL[3] + tied[m].k] = held[tied[m].k]; }
}
// The levels alone hardly get through a valve's narrow gap. So each round over them only proposes a way, straight to all ways
// before it, and the push goes along that as far as it helps (conjugate gradients).
const ROW_HALF = SIZE.x / 2u;
var<workgroup> part: array<vec2f, ROW_HALF>;
fn row_sum(own: u32, row: u32, value: vec2f) {
  part[own] = value;
  workgroupBarrier();
  if (own != 0u) { return; }
  var sum = vec2f(0.0);
  for (var k = 0u; k < ROW_HALF; k++) { sum += part[k]; }
  now.sums[row] = sum;
}
@compute @workgroup_size(ROW_HALF) fn weigh(@builtin(local_invocation_index) own: u32, @builtin(workgroup_id) at: vec3u) {
  let i = at.y * SIZE.x + 2u * own;
  let push_ = vec2f(grid[PUSH + i], grid[PUSH + i + 1u]);
  row_sum(own, at.y, vec2f(dot(push_, vec2f(grid[OWES + i], grid[OWES + i + 1u])), dot(push_, vec2f(grid[DOES + i], grid[DOES + i + 1u]))));
}
fn total() -> vec2f {
  var sum = vec2f(0.0);
  for (var k = 0u; k < SIZE.y; k++) { sum += now.sums[k]; }
  return sum;
}
@compute @workgroup_size(1) fn begin() { now.falls = 0.0; }
@compute @workgroup_size(1) fn turn_way() {
  let all = total();
  now.share = select(0.0, -now.share * all.y / now.falls, abs(now.falls) > 1e-12);
  now.falls = all.x;
}
@compute @workgroup_size(8, 8) fn head(@builtin(global_invocation_id) id: vec3u) {
  let i = spot(id.xy);
  grid[WAY + i] = grid[PUSH + i] + now.share * grid[WAY + i];
}
/** What a way does to the balance of a cell. */
fn does(i: u32, c: vec2u) -> f32 {
  let own = grid[WAY + i];
  var sum = -GIVES * own;
  if (c.x > 0u) { sum += grid[OPEN_X + i] * (grid[WAY + i - 1u] - own); }
  if (c.x + 1u < SIZE.x) { sum += grid[OPEN_X + i + 1u] * (grid[WAY + i + 1u] - own); } else { sum -= grid[ROOM + i] * own; }
  if (c.y > 0u) { sum += grid[OPEN_Y + i] * (grid[WAY + i - SIZE.x] - own); }
  if (c.y + 1u < SIZE.y) { sum += grid[OPEN_Y + i + SIZE.x] * (grid[WAY + i + SIZE.x] - own); }
  return sum;
}
@compute @workgroup_size(ROW_HALF) fn try_way(@builtin(local_invocation_index) own: u32, @builtin(workgroup_id) at: vec3u) {
  let i = at.y * SIZE.x + 2u * own;
  let a = does(i, vec2u(2u * own, at.y));
  let b = does(i + 1u, vec2u(2u * own + 1u, at.y));
  grid[DOES + i] = a;
  grid[DOES + i + 1u] = b;
  row_sum(own, at.y, vec2f(a * grid[WAY + i] + b * grid[WAY + i + 1u], 0.0));
}
@compute @workgroup_size(1) fn how_far() {
  let does_ = total().x;
  now.share = select(0.0, now.falls / does_, abs(does_) > 1e-12);
}
@compute @workgroup_size(8, 8) fn go_way(@builtin(global_invocation_id) id: vec3u) {
  let i = spot(id.xy);
  grid[SUM + i] += now.share * grid[WAY + i];
  grid[OWES + i] -= now.share * grid[DOES + i];
  grid[PUSH + i] = 0.0;
}
@compute @workgroup_size(8, 8) fn drive(@builtin(global_invocation_id) id: vec3u) {
  let c = id.xy;
  let i = spot(c);
  let r = round_(0u, c);
  let own = grid[SUM + i];
  grid[SPEED + i] = select(select(swept_along(c), clamp(grid[CARRIED + i] - (own - grid[SUM + i - 1u]), -400.0, 400.0), r.open.x > 0.0), enters(c), c.x == 0u);
  grid[SPEED + CELLS + i] = select(swept(c), clamp(grid[CARRIED + CELLS + i] - (own - grid[SUM + i - SIZE.x]), -400.0, 400.0), r.open.z > 0.0);
}
/** Along a wall the gas slides: the faces in it take the speed beside them. */
@compute @workgroup_size(8, 8) fn slide(@builtin(global_invocation_id) id: vec3u) {
  let c = id.xy;
  if (any(c == vec2u(0u)) || any(c + 1u >= SIZE)) { return; }
  let i = spot(c);
  for (var k = 0u; k < 2u; k++) {
    let open = select(OPEN_X, OPEN_Y, k == 1u);
    let beside = select(SIZE.x, 1u, k == 1u);
    let a = grid[open + i - beside];
    let b = grid[open + i + beside];
    if (grid[open + i] <= 0.0 && a + b > 0.0) {
      grid[SPEED + k * CELLS + i] = (a * grid[SPEED + k * CELLS + i - beside] + b * grid[SPEED + k * CELLS + i + beside]) / (a + b);
    }
  }
}
/**
 * A trail is what the eye adds up over its exposure, not the flow of one moment. Speeds count as far as a trail can show them,
 * or what is much too fast would come at once and go late.
 */
fn trailed(v: vec2f) -> vec2f {
  let s = shown(v);
  return s * min(1.0, MARK_LONG / MARK / max(length(s), 1e-6));
}
@compute @workgroup_size(8, 8) fn linger(@builtin(global_invocation_id) id: vec3u) {
  let i = spot(id.xy);
  let at = vec2f(id.xy);
  let v = vec2f(trailed(speeds_at(SPEED, at + vec2f(0.0, 0.5))).x, trailed(speeds_at(SPEED, at + vec2f(0.5, 0.0))).y);
  let follows = select(1.0 - exp(-asked.seconds / asked.shutter), 1.0, asked.anew > 0.0);
  grid[TRAILS + i] = mix(grid[TRAILS + i], v.x, follows);
  grid[TRAILS + CELLS + i] = mix(grid[TRAILS + CELLS + i], v.y, follows);
}

// ---- The dots: the same gas all the way. They come where there are too few for its density, and leave with the exhaust.
const CROWD_WIDE = SIZE.x / 4u;
const CROWD_HIGH = SIZE.y / 4u;
fn crowd_at(p: vec2f) -> u32 {
  let c = vec2u(clamp(cells_at(p) / 4.0, vec2f(0.0), vec2f(f32(CROWD_WIDE) - 1.0, f32(CROWD_HIGH) - 1.0)));
  return c.y * CROWD_WIDE + c.x;
}
/** The gas's density over the air's. */
fn density_at(p: vec2f) -> f32 {
  if (WANKEL) {
    let at = wk_chamber(p, now.crown);
    if (at.x >= 0.0) { return asked.chambers[3u + u32(at.x)].y; }
    if (p.y > 0.0) { return asked.thin_out; }
    return mix(1.0, asked.thin, smoothstep(WK_PLATE.x - 0.14, WK_PLATE.x + 0.14, p.x));
  }
  if (in_chamber(p)) { return asked.dense; }
  if (HOT_BULB) { return select(asked.thin, asked.thin_out, in_exhaust(p)); }
  if (p.x > 0.0) { return 0.4; }
  if (p.x > 0.0) { return asked.thin_out; }
  return mix(1.0, asked.thin, smoothstep(PLATE_AT - 0.14, PLATE_AT + 0.14, p.x));
}
/** Dots at the last step over how many there should be, round about. */
fn crowded(p: vec2f) -> f32 {
  let i = crowd_at(p);
  let c = vec2i(i32(i % CROWD_WIDE), i32(i / CROWD_WIDE));
  let wide = CROWD_WIDE * CROWD_HIGH;
  var count = 0.0;
  var room = 0.0;
  for (var k = 0; k < 9; k++) {
    let n = c + vec2i(k % 3, k / 3) - 1;
    if (any(n < vec2i(0)) || any(n >= vec2i(i32(CROWD_WIDE), i32(CROWD_HIGH)))) { continue; }
    let j = u32(n.y) * CROWD_WIDE + u32(n.x);
    let near_ = select(1.0, 4.0, k == 4);
    count += near_ * f32(atomicLoad(&crowds[CROWDS + j]));
    room += near_ * grid[ROOM + LEVEL[2] + j] * 16.0 * CELL * CELL;
  }
  return count / max(room * DENSE * density_at(p), 1e-3);
}
@compute @workgroup_size(64) fn count(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= CROWDS) { return; }
  atomicStore(&crowds[CROWDS + id.x], atomicLoad(&crowds[id.x]));
  atomicStore(&crowds[id.x], 0u);
}
fn into(p: vec2f) -> f32 { return max(walls_at(p), -metal_at(p)); }
/** Out of the metal, or where it was. */
fn put_out(p: vec2f, was: vec2f) -> vec2f {
  var q = p;
  for (var k = 0; k < 3; k++) {
    let deep = into(q) + 0.002;
    if (deep <= 0.002) { return q; }
    let e = 0.003;
    let up = vec2f(into(q + vec2f(e, 0.0)) - into(q - vec2f(e, 0.0)), into(q + vec2f(0.0, e)) - into(q - vec2f(0.0, e)));
    q -= up / max(length(up), 1e-6) * deep;
  }
  return select(was, q, into(q) <= 0.0);
}
/** dm/s of its swing as shown, or for the trails. */
fn step_on(p: vec2f, seconds: f32, trails: bool) -> vec2f {
  if (trails) {
    let half_ = p + 0.5 * seconds * speeds_at(TRAILS, cells_at(p));
    return p + seconds * speeds_at(TRAILS, cells_at(half_));
  }
  let half_ = p + 0.5 * seconds * shown(speeds_at(SPEED, cells_at(p)));
  return p + seconds * shown(speeds_at(SPEED, cells_at(half_)));
}
/** K of the gas in the Wankel's chamber at a place. */
fn wk_heat(p: vec2f) -> f32 {
  return asked.chambers[3u + u32(max(0.0, wk_chamber(p, now.crown).x))].x;
}
@compute @workgroup_size(64) fn ride(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let n = 16u * i + 1000003u * (asked.turn * 8u + now.step);
  let seconds = asked.seconds / asked.steps;
  let anew = asked.anew > 0.0;
  var d = dots[i];
  if (anew) { d.state = 0u; }
  let drop = i >= GASES;
  if (d.state == 0u) {
    d = Dot();
    if (drop) {
      let pick = hash(n) * f32(DROPS) / max(seconds, 1e-6);
      if (pick >= asked.sprays + asked.idles + asked.pumps) { dots[i].state = 0u; return; }
      if (DIRECT || DIESEL) {
        // Out of an injector in the head: each flies as far as the run works out, in the time that it lasts. `heat` counts
        // its age and `goes` the time that it flies.
        var from_ = SPRAY.xy;
        var way = SPRAY.zw;
        if (DIESEL) {
          // The six holes, seen flat: those that point before or behind reach less far to the sides.
          from_ = vec2f(0.0, NOZZLE);
          way = vec2f(JET.x * cos(floor(6.0 * hash(n + 5u)) * 1.0471976), JET.y);
        }
        let wide = select(0.45, 0.09, DIESEL) * (hash(n + 1u) + hash(n + 2u) - 1.0);
        way = vec2f(way.x * cos(wide) - way.y * sin(wide), way.y * cos(wide) + way.x * sin(wide));
        d.goes = clamp(asked.life, 0.004, 2.0) * mix(0.7, 1.3, hash(n + 6u));
        // Of the diesel only what flies off the jets' tips is a drop by itself: it starts near there.
        var flown = mix(0.45, 1.0, hash(n + 3u));
        if (DIESEL) {
          from_ += way * asked.throws * mix(0.7, 0.95, hash(n + 4u));
          flown = mix(0.1, 0.35, hash(n + 3u));
        }
        d.speed = way * asked.throws * flown / d.goes;
        d.from_ = from_;
        d.heat = seconds * hash(n + 4u);
        d.at = from_ + d.speed * min(d.heat, d.goes);
        d.state = 3u;
        d.there = 1.0;
        dots[i] = d;
        return;
      }
      // A cone from the injector to the back of the valve; or out of the main jet's mouth, the idle hole or the pump's spout.
      var source = SPRAY;
      var fast = mix(3.4, 5.4, hash(n + 3u));
      if (MIXER) {
        fast = mix(0.5, 1.6, hash(n + 3u));
        source = vec4f(THROAT_AT, MOUTH + 0.012, 0.3, 0.954);
        if (pick >= asked.sprays) { source = vec4f(HOLE_AT, 0.345, 0.0, 1.0); fast *= 0.6; }
        if (pick >= asked.sprays + asked.idles) { source = vec4f(THROAT_AT - 0.01, 0.62, 0.6, -0.8); fast = 3.0; }
      }
      let wide = select(0.26, 0.5, MIXER) * (hash(n + 1u) + hash(n + 2u) - 1.0);
      let way = vec2f(source.z * cos(wide) - source.w * sin(wide), source.w * cos(wide) + source.z * sin(wide));
      d.speed = way * fast;
      d.at = source.xy + d.speed * seconds * hash(n + 4u);
      d.from_ = source.xy;
      d.state = 3u;
      d.there = 1.0;
      d.heat = 1.0;
    } else {
      var least = 1e9;
      for (var k = 0u; k < 4u; k++) {
        let p = LOW + vec2f(hash(n + 2u * k), hash(n + 2u * k + 1u)) * vec2f(SIZE) * CELL;
        if (into(p) > -0.004) { continue; }
        let much = select(crowded(p), hash(n + 9u), anew);
        if (much < least) { least = much; d.at = p; }
      }
      let comes = select((LEAST - least) * COMES * seconds, FILL, anew);
      if (least > 1e8 || hash(n + 14u) >= comes) { dots[i].state = 0u; return; }
      d.state = select(1u, 2u, select(in_exhaust(d.at) && !anew && !HOT_BULB, in_flame(d.at), in_chamber(d.at)));
      d.heat = select(300.0, select(asked.out_heat, asked.heat, in_chamber(d.at)), d.state == 2u);
      if (WANKEL && d.state == 2u && in_chamber(d.at)) { d.heat = wk_heat(d.at); }
      d.there = f32(anew);
    }
  } else if (drop && (DIRECT || DIESEL)) {
    // The spray is dense enough to hold its own way. What has flown is then seen as long as the eye adds up.
    let was = min(d.heat, d.goes);
    d.heat += seconds;
    let to = d.from_ + d.speed * min(d.heat, d.goes);
    if (into(to) > 0.0 && d.heat > seconds) { d.goes = was; } else { d.at = to; }
    d.there = saturate(1.0 - (d.heat - d.goes) / asked.shutter);
    if (d.there <= 0.0) { dots[i].state = 0u; return; }
    // While it flies it evaporates into the gas.
    let c = vec2u(clamp(cells_at(d.at), vec2f(2.0), vec2f(SIZE) - 3.0));
    let gives = max(0.0, min(d.heat, d.goes) - was) / d.goes * DRIES;
    for (var k = 0u; k < 9u; k++) { grid[PETROL + spot(c + vec2u(k % 3u, k / 3u) - 1u)] += gives / 9.0; }
  } else if (drop) {
    let flow = shown(speeds_at(SPEED, cells_at(d.at)));
    if (d.state == 3u) {
      // The gas takes it along.
      d.speed += (flow - d.speed) * (1.0 - exp(-seconds / 0.09));
      let to = d.at + seconds * d.speed;
      if (into(to) > 0.0) { d.at = put_out(to, d.at); d.state = 4u; } else { d.at = to; }
    } else {
      // On hot metal it creeps, is taken along with the valve, and dries.
      d.at = put_out(d.at + 0.05 * seconds * flow, d.at);
    }
    // Drops dry, and the air takes the petrol along.
    let dries = seconds / select(0.55, 0.4, d.state == 4u) * mix(0.6, 1.4, hash(i));
    d.heat -= dries;
    if (in_chamber(d.at) && in_flame(d.at)) { d.heat = 0.0; }
    if (d.heat <= 0.0 || d.at.x < LOW.x || d.at.x > 0.6) { dots[i].state = 0u; return; }
    let c = vec2u(clamp(cells_at(d.at), vec2f(2.0), vec2f(SIZE) - 3.0));
    let gives = dries * DRIES;
    for (var k = 0u; k < 9u; k++) { grid[PETROL + spot(c + vec2u(k % 3u, k / 3u) - 1u)] += gives / 9.0; }
  } else {
    var left = seconds;
    for (var k = 0; k < 24 && left > 1e-7; k++) {
      let v = length(shown(speeds_at(SPEED, cells_at(d.at))));
      let dt = select(min(left, 1.2 * CELL / max(v, 1e-3)), left, k == 23);
      left -= dt;
      d.at = put_out(step_on(d.at, dt, false), d.at);
    }
    let much = crowded(d.at);
    let most = select(1.45, 8.0, in_exhaust(d.at) && !in_chamber(d.at));
    if (hash(n) < seconds * (1.0 / LASTS + 5.0 * max(0.0, much - most))) { d.goes = 1.0; }
    if (into(d.at) > 0.003) { d.goes = 1.0; }
    d.there = saturate(d.there + seconds / FADES * select(1.0, -1.0, d.goes > 0.0));
    if (in_chamber(d.at)) {
      if (in_flame(d.at)) { d.state = 2u; }
      if (d.state == 2u) { d.heat = asked.heat; }
      if (WANKEL && d.state == 2u) { d.heat = wk_heat(d.at); }
    } else if (in_exhaust(d.at) && asked.bang > 0.0) {
      // From the valve on, where the hot gas meets it, the flame runs down the pipe.
      if (d.at.x < HALF + 1.6 * (1.0 - asked.bang)) { d.state = 2u; d.heat = 2300.0; }
    } else if (d.state == 2u) {
      // Out of the cylinder it cools on the pipe.
      d.heat += (min(asked.out_heat, d.heat) - 250.0 * select(d.at.x, 0.0, HOT_BULB || WANKEL) - d.heat) * (1.0 - exp(-seconds / 0.6));
      d.heat = max(d.heat, 500.0);
    }
    d.petrol = between(PETROL, cells_at(d.at) - 0.5);
    let ends = cells_at(d.at);
    if (d.there <= 0.0 || ends.x < 1.0 || ends.x > f32(SIZE.x) - 2.0 || (HOT_BULB && hb_sink(d.at) && d.at.y > HB_SINK + 0.25)) { dots[i].state = 0u; return; }
  }
  if (!drop) { atomicAdd(&crowds[crowd_at(d.at)], 1u); }
  dots[i] = d;
}
/** The way that the flow of the eye's last moments leads to each dot: it bends with the gas. */
@compute @workgroup_size(64) fn trace(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (dots[i].state == 0u) { return; }
  var p = dots[i].at;
  for (var k = 0u; k < TRAIL; k++) {
    // An injector's drop leaves its light along all that it flew while the eye adds up.
    if (i >= GASES && (DIRECT || DIESEL)) { p = dots[i].from_ + dots[i].speed * clamp(dots[i].heat - f32(k + 1u) * asked.shutter / f32(TRAIL), 0.0, dots[i].goes); }
    else if (i >= GASES) { p = dots[i].at - min(f32(k + 1u) * 0.002, distance(dots[i].at, dots[i].from_) / max(length(dots[i].speed), 1e-3)) * dots[i].speed * f32(dots[i].state == 3u); }
    else {
      let to = step_on(p, -MARK, true);
      p = select(p, to, into(to) < 0.0);
    }
    dots[i].trail[k] = p;
  }
}
