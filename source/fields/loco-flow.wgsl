// The steam inside as one flow: in each unit pipes, chest, ways, cylinder, the valve's hollow and chest ends are one volume
// with one velocity field, and one set of dots goes through all of it and along the pipes between. Openings follow from the
// walls and the moving metal (loco-rooms.wgsl).
// The flow is flat, in the cut: faces hold the speeds (m/s of the engine's time), cells the push that keeps the steam's
// volume. How fast the volume of each room's steam grows comes from the engine: its kg and the piston; what goes through each
// opening between rooms, and through the seams into the pipes, follows from that. Farther along the pipes the dots follow the middle
// lines. runtime/loco-flow.ts puts the sizes, loco-rooms.wgsl, loco-ways.wgsl and the grid's constants in front.
/** `turning`: rad/s of both units' wheels. `simple`: the intercepting valve is shut; `boost`: the rear's steam goes straight to the chimney. */
struct Asked { seconds: f32, anew: f32, rate: f32, turn: u32, turning: vec2f, simple: f32, boost: f32, steps: f32, shutter: f32 }
struct Placed { at: vec2f, x: vec2f }
/**
 * Where it is, its place, for its pipe the m `along` and -1 to 1 `across`, how much of it is there, `flags`, the share of its
 * pipe's length; the way it is on, newest first, and how much deeper (z) that begins.
 */
struct Dot { at: vec3f, place: u32, along: f32, across: f32, out_: f32, flags: u32, share: f32, deep: f32, trail: array<vec2f, TRAIL> }
struct Unit {
  /** Piston and valve from the cylinder's middle: at the last picture, at this one, at this step; and m/s. */
  before: vec2f, now: vec2f, metal: vec2f, speed: vec2f,
  /** Of the new steam's room, the spent one's, the head's and the crank's end: kg, and the share it grows by in a second. */
  kg: vec4f, grows: vec4f,
  /** `grows` averaged once. */
  first: vec4f,
  /** The rear's: as in `saddle_metal`. */
  saddle: vec4f,
  /** 1/s by which the volume of a room's steam grows, as ROOM_…; m/s through the valve's hollow; m²/s of live steam that go on to the receiver. */
  swells: array<f32, 6>, hollow: f32, feeds: f32, step: u32,
  /** `hollow` as the trails show it. */
  trails: f32,
}
@group(0) @binding(0) var<uniform> asked: Asked;
@group(0) @binding(1) var<storage, read> places: array<Placed>;
@group(0) @binding(2) var<storage, read> seen: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> units: array<Unit, 2>;
/** The planes of numbers below, one after the other. */
@group(0) @binding(4) var<storage, read_write> grid: array<f32>;
@group(0) @binding(5) var<storage, read_write> crowds: array<atomic<u32>, 2 * CROWDS>;
@group(0) @binding(6) var<storage, read_write> dots: array<Dot>;
/** `seen` averaged over the eye's exposure, so that nothing jumps in the picture; after it the rear's `saddle`. */
@group(0) @binding(8) var<storage, read_write> eased: array<vec4f>;

const CELL = 0.01;
/** Both units side by side: where each begins, and how wide it is. */
const SIZE = vec2u(256u, 216u);
const FIRST_COLUMN = array<u32, 2>(0u, 144u);
const WIDE = array<u32, 2>(144u, 112u);
const SEAT_ROW = 104u;
/** The chest's rows end here. */
const TOP_ROW = 135u;
const CELLS = 55296u;
/** All levels of cells together: each half as fine as the one before. */
const ALL = 72576u;
const LEVEL = array<u32, 3>(0u, 55296u, 69120u);
const PUSH = 0u; // of the steam, times s and over m
const OWES = ALL; // what flows out of a cell too much
const OPEN_X = 2u * ALL; // free part of each cell's left face
const OPEN_Y = 3u * ALL; // and of its lower one
const ROOM = 4u * ALL; // free part of the cell
const SPEED = 5u * ALL; // through left faces, then lower ones
const CARRIED = SPEED + 2u * CELLS; // the same on its way
const STILL = CARRIED + 2u * CELLS; // OPEN_X, OPEN_Y and ROOM without piston and valve
const BEFORE = STILL + 3u * CELLS; // SPEED at the last picture
const TRAILS = BEFORE + 2u * CELLS; // SPEED as the trails show it (`linger`)
const SEAMS = TRAILS + 2u * CELLS; // what goes through each seam (`join`), at the last picture, at this one, and for the trails

const ROOM_LIVE = 0u;
const ROOM_AHEAD = 1u; // the chest's end at the exhaust
const ROOM_BEHIND = 2u; // its other end
const ROOM_HEAD = 3u;
const ROOM_CRANK = 4u;
const ROOM_NONE = 5u; // it only passes on
/** m² in the flat cut for a cylinder's 1 m² across: what the engine's volumes are here. */
fn flat_of(u: u32) -> f32 { return 1.0 / (0.5 * 3.14159265 * BODIES[u].bore); }

fn size_of(level: u32) -> vec2u { return vec2u(SIZE.x >> level, SIZE.y >> level); }
fn spot(c: vec2u) -> u32 { return c.y * SIZE.x + c.x; }
fn unit_of(column: u32) -> u32 { return u32(column >= FIRST_COLUMN[1]); }
/** A unit's corner: the cylinder's middle lies between two columns, the valve's seat between two rows, on every level. */
fn low_of(u: u32) -> vec2f { return vec2f(-0.56, BODIES[u].seat - 1.04); }
/** A place of a unit in cells of the whole grid. */
fn cells_at(u: u32, p: vec2f) -> vec2f { return (p - low_of(u)) / CELL + vec2f(f32(FIRST_COLUMN[u]), 0.0); }
fn corner_of(u: u32, c: vec2u) -> vec2f { return low_of(u) + vec2f(f32(c.x - FIRST_COLUMN[u]), f32(c.y)) * CELL; }
fn middle_of(u: u32, c: vec2u) -> vec2f { return corner_of(u, c) + 0.5 * CELL; }
/** Beyond the seams, where it is not solved. */
fn past_seam(c: vec2u, level: u32) -> bool {
  let x = c.x << level;
  let y = c.y << level;
  if (x >= FIRST_COLUMN[1]) { return (y >= 148u && y < 180u && x < SEAM_COLUMN[2]) || (y >= 180u && x < SEAM_COLUMN[3]); }
  // Live pipe, receiver, and the way out that boost opens.
  return (y < 170u && x >= SEAM_COLUMN[1]) || (y >= 170u && x >= SEAM_COLUMN[0]) || (y < 100u && x >= 108u);
}
/** Faster steam is shown slower: as it is up to the piston's highest speed, then only a little faster for each doubling. */
fn shown(v: vec2f) -> vec2f {
  let calm = max(1.2, max(abs(asked.turning.x), abs(asked.turning.y)) * 0.5 * LOCO_STROKE);
  let fast = length(v);
  return select(v * (calm * (1.0 + log(max(fast, calm) / calm)) / max(fast, 1e-6)), v, fast <= calm);
}
/** m of a trail from one of its places to the next, at most. */
const MARK_LONG = 0.02;
/** `when` for the trails: 0 is the last picture, 1 this one. */
const LINGERS = 2.0;
/**
 * A trail is what the eye adds up over its exposure, not the flow of one moment: where a valve shuts that is gone within a
 * picture. Speeds count as far as a trail can show them, or what is much too fast would come at once and go late.
 */
fn trailed(v: vec2f) -> vec2f {
  let s = shown(v);
  return s * min(1.0, MARK_LONG / (MARK * asked.rate) / max(length(s), 1e-6));
}
fn lingers() -> f32 { return select(1.0 - exp(-asked.seconds / max(asked.shutter, 1e-4)), 1.0, asked.anew > 0.0); }

/** Live steam's passage to the receiver is counted in a row over the reducing valve, in these columns. */
const PASSES_ROW = 140u;
const PASSES = vec2u(125u, 134u);
/**
 * Faces whose flow is known beforehand (`swell`), left ones or lower ones (`k` 1): the ways into the cylinder at the valve's
 * seat, live steam's passage, and the seams. To the solver they are shut, so each room is a small task of its own and comes
 * out right however far it gets.
 */
fn is_known(c: vec2u, k: u32) -> bool {
  if (k == 1u) {
    if (c.y == SEAT_ROW) { return c.x - FIRST_COLUMN[unit_of(c.x)] < 112u; }
    return (c.y == PASSES_ROW && c.x >= PASSES.x && c.x < PASSES.y) || (c.y == 100u && past_seam(vec2u(c.x, 99u), 0u));
  }
  return c.x > 0u && past_seam(c, 0u) != past_seam(c - vec2u(1u, 0u), 0u);
}

// ---- The walls
@compute @workgroup_size(8, 8) fn walls(@builtin(global_invocation_id) id: vec3u) {
  let c = id.xy;
  let i = spot(c);
  let u = unit_of(c.x);
  let corner = corner_of(u, c);
  var left = 0.0;
  var below = 0.0;
  var free = 0.0;
  // The face at a pipe's end is open also where the pipe lies to its right.
  let past = past_seam(c, 0u);
  if (!past || (c.x > FIRST_COLUMN[u] && !past_seam(c - vec2u(1u, 0u), 0u))) {
    for (var k = 0; k < 16; k++) {
      let t = (f32(k) + 0.5) / 16.0 * CELL;
      left += select(0.0, 1.0 / 16.0, walls_at(u, corner + vec2f(0.0, t)) < 0.0);
      below += select(0.0, 1.0 / 16.0, walls_at(u, corner + vec2f(t, 0.0)) < 0.0);
      free += select(0.0, 1.0 / 16.0, walls_at(u, corner + (vec2f(vec2i(k & 3, k >> 2u)) + 0.5) * 0.25 * CELL) < 0.0);
    }
  }
  grid[STILL + i] = left;
  grid[STILL + CELLS + i] = select(below, 0.0, c.y == 0u || past);
  grid[STILL + 2u * CELLS + i] = select(free, 0.0, past);
}
/** The part of a stretch from `a` on, a cell long, that a body from `from_` to `to` covers. */
fn covered(a: f32, from_: f32, to: f32) -> f32 { return saturate((min(a + CELL, to) - max(a, from_)) / CELL); }
/** The same by piston or valve, on a row at height `y`. */
fn metal_on(u: u32, a: f32, y: f32) -> f32 {
  let b = BODIES[u];
  let metal = units[u].metal;
  if (y < b.roof) {
    let corner = slant_at(b, vec2f(a + 0.5 * CELL, y)) > -0.025;
    return select(covered(a, metal.x - 0.5 * LOCO_PISTON, metal.x + 0.5 * LOCO_PISTON), 0.0, corner);
  }
  if (y < b.seat - 0.001 || y > b.top + 0.5 * CELL) { return 0.0; }
  return covered(a, metal.y - HEAD_END, metal.y - b.head) + covered(a, metal.y + b.head, metal.y + HEAD_END);
}
/** m/s of the metal that shuts an upright face: of the steam in the valve's hollow where that opens. */
fn metal_speed(u: u32, at: vec2f) -> f32 {
  let b = BODIES[u];
  if (abs(at.x) > LOCO_VALVE_CHEST + 0.001) { return 0.0; }
  if (at.y < b.seat) { return units[u].speed.x; }
  // Half a cell past the head's middle, so that no cell of the new steam's room counts it as its own.
  let in_hole = abs(at.y - b.valve) < HOLE && abs(at.x - units[u].metal.y) > head_mid(b) + 0.5 * CELL;
  return select(units[u].speed.y, units[u].hollow, in_hole);
}
@compute @workgroup_size(8, 8) fn shape(@builtin(global_invocation_id) id: vec3u) {
  let c = id.xy;
  let i = spot(c);
  let u = unit_of(c.x);
  let b = BODIES[u];
  let at = middle_of(u, c);
  let left = at.x - 0.5 * CELL;
  if (u == 0u && at.x > LOCO_VALVE_CHEST) {
    // Beyond the chest lies the intercepting valve.
    var open = vec3f(0.0);
    for (var k = 0; k < 4; k++) {
      let t = (f32(k) - 1.5) * 0.25 * CELL;
      let free = vec3f(saddle_metal(vec2f(left, at.y + t), units[0].saddle), saddle_metal(vec2f(at.x + t, at.y - 0.5 * CELL), units[0].saddle), saddle_metal(at + vec2f(t, t), units[0].saddle));
      open += select(vec3f(0.0), vec3f(0.25), free > vec3f(0.0));
    }
    grid[OPEN_X + i] = grid[STILL + i] * open.x;
    grid[OPEN_Y + i] = grid[STILL + CELLS + i] * open.y;
    grid[ROOM + i] = grid[STILL + 2u * CELLS + i] * open.z;
    return;
  }
  // An upright face is either in the metal or free.
  let metal = units[u].metal;
  var inside = piston_at(b, vec2f(left, at.y), metal) < 0.0;
  if (at.y > b.seat) { inside = abs(abs(left - metal.y) - head_mid(b)) < 0.5 * (HEAD_END - b.head) && at.y < b.top; }
  grid[OPEN_X + i] = select(grid[STILL + i], 0.0, inside);
  let below = grid[STILL + CELLS + i] * (1.0 - metal_on(u, left, at.y - 0.5 * CELL));
  grid[OPEN_Y + i] = select(below, 0.0, below < 0.02);
  grid[ROOM + i] = grid[STILL + 2u * CELLS + i] * (1.0 - metal_on(u, left, at.y));
}
fn halve(level: u32, c: vec2u) {
  if (any(c >= size_of(level + 1u))) { return; }
  let wide = size_of(level).x;
  let i = LEVEL[level] + 2u * c.y * wide + 2u * c.x;
  let to = LEVEL[level + 1u] + c.y * size_of(level + 1u).x + c.x;
  let fine = level == 0u;
  grid[OPEN_X + to] = select(0.5 * (grid[OPEN_X + i] + grid[OPEN_X + i + wide]), 0.0, fine && is_known(2u * c, 0u));
  grid[OPEN_Y + to] = select(0.5 * (grid[OPEN_Y + i] + grid[OPEN_Y + i + 1u]), 0.0, fine && is_known(2u * c, 1u));
  grid[ROOM + to] = 0.25 * (grid[ROOM + i] + grid[ROOM + i + 1u] + grid[ROOM + i + wide] + grid[ROOM + i + wide + 1u]);
}
@compute @workgroup_size(8, 8) fn halve_0(@builtin(global_invocation_id) id: vec3u) { halve(0u, id.xy); }
@compute @workgroup_size(8, 8) fn halve_1(@builtin(global_invocation_id) id: vec3u) { halve(1u, id.xy); }

// ---- What the engine says
@compute @workgroup_size(1) fn hear() {
  let anew = asked.anew > 0.0;
  let behind = vec2f(LOCO_REAR_BEHIND, LOCO_FRONT_BEHIND);
  for (var u = 0u; u < 2u; u++) {
    let unit = &units[u];
    let moves = u * MOVES;
    let now = vec2f(places[BY_CROSSES + moves].at.x + behind[u], places[BY_VALVES + moves].at.x + LOCO_GEAR_LEVER) - BODIES[u].middle;
    (*unit).before = select((*unit).now, now, anew);
    (*unit).now = now;
    (*unit).speed = (now - (*unit).before) / max(asked.seconds, 1e-5);
    let f = i32(u);
    let kg = vec4f(seen[(STRIP_REAR_CHEST + f) * SAMPLES].w, seen[(STRIP_REAR_UNDER + f) * SAMPLES].w,
      seen[(STRIP_REAR_HEAD + 2 * f) * SAMPLES].w, seen[(STRIP_REAR_CRANK + 2 * f) * SAMPLES].w);
    let was = select((*unit).kg, kg, anew);
    let grows = 2.0 * (kg - was) / max(kg + was, vec4f(1e-6)) / max(asked.seconds, 1e-5);
    // The steam swings many times a second, also in an engine that stands: the eye gets what goes through, not each
    // swing. The cylinder's ports open and shut with the wheels, so there it is over three degrees of a turn at most.
    // Twice averaged, a swing is all but gone and what is over is soon forgotten.
    let long = 0.15 * asked.rate;
    let over = vec4f(vec2f(long), vec2f(min(long, 0.025 / max(abs(asked.turning[u]), 1e-3))));
    let follows = select(1.0 - exp(-asked.seconds / over), vec4f(1.0), anew);
    (*unit).first += (grows - (*unit).first) * follows;
    (*unit).grows += ((*unit).first - (*unit).grows) * follows;
    (*unit).kg = kg;
    (*unit).step = 0u;
    let feeds = pipe_flat(2u, 0.0) * 2.0 * LOCO_BORES_RECEIVER * seen[STRIP_RECEIVER * SAMPLES + 1].w;
    (*unit).feeds = select(mix((*unit).feeds, feeds, 1.0 - exp(-asked.seconds / long)), feeds, anew);
    let to = vec4f(LOCO_SADDLE_LIFTS * (1.0 - asked.simple), asked.simple, asked.boost, 0.0);
    (*unit).saddle = select(mix((*unit).saddle, to, 1.0 - exp(-asked.seconds / 0.07)), to, anew);
  }
  let follows = lingers();
  let strips = arrayLength(&eased) - 1u;
  for (var i = 0u; i < strips; i++) { eased[i] = mix(eased[i], seen[i], follows); }
  eased[strips] = units[0].saddle;
}
@compute @workgroup_size(8, 8) fn keep(@builtin(global_invocation_id) id: vec3u) {
  let i = spot(id.xy);
  grid[BEFORE + i] = grid[SPEED + i];
  grid[BEFORE + CELLS + i] = grid[SPEED + CELLS + i];
}
@compute @workgroup_size(1) fn move_metal() {
  for (var u = 0u; u < 2u; u++) {
    units[u].step++;
    units[u].metal = mix(units[u].before, units[u].now, f32(units[u].step) / asked.steps);
  }
}
fn room_of(u: u32, row: u32, at: vec2f) -> u32 {
  if (row >= TOP_ROW || abs(at.x) > LOCO_VALVE_CHEST + 0.005) { return ROOM_NONE; }
  let metal = units[u].metal;
  if (row < SEAT_ROW) { return select(ROOM_CRANK, ROOM_HEAD, at.x > select(metal.x, 0.0, at.y > BODIES[u].roof)); }
  let off = at.x - metal.y;
  return select(select(ROOM_BEHIND, ROOM_AHEAD, off > 0.0), ROOM_LIVE, abs(off) < head_mid(BODIES[u]));
}
/** m/s that metal takes along through a cell's left face, by the part of it that it shuts. */
fn swept(c: vec2u) -> f32 {
  let i = spot(c);
  let u = unit_of(c.x);
  return (grid[STILL + i] - grid[OPEN_X + i]) * metal_speed(u, corner_of(u, c) + vec2f(0.0, 0.5 * CELL));
}
struct Sums { cells: array<f32, 6>, swept_: array<f32, 6>, ways: vec2f, goes: vec2f, hole: f32 }
var<workgroup> rows: array<Sums, TOP_ROW>;
/**
 * How fast each room's steam swells, so that every room that is shut comes out even to the last cell. What goes through each way
 * into the cylinder, and through live steam's passage, is known with that, and set here (`is_known`). One group for each unit.
 */
@compute @workgroup_size(TOP_ROW) fn swell(@builtin(local_invocation_index) row: u32, @builtin(workgroup_id) group: vec3u) {
  let u = group.x;
  let b = BODIES[u];
  let first = FIRST_COLUMN[u];
  var own = Sums();
  for (var x = first; x + 1u < first + WIDE[u]; x++) {
    let c = vec2u(x, row);
    let at = middle_of(u, c);
    let room = room_of(u, row, at);
    if (room == ROOM_NONE) { continue; }
    own.cells[room] += grid[ROOM + spot(c)];
    // The hollow's own share is found below.
    let in_hole = row >= SEAT_ROW && abs(at.y - b.valve) < HOLE;
    if (!in_hole || room == ROOM_LIVE) { own.swept_[room] += swept(c + vec2u(1u, 0u)) - swept(c); }
    if (in_hole && x == first + 56u) { own.hole += 1.0; }
    if (row == SEAT_ROW) {
      let side = u32(at.x < 0.0);
      own.ways[side] += grid[OPEN_Y + spot(c)];
      own.goes[side] += grid[OPEN_Y + spot(c)] * grid[CARRIED + CELLS + spot(c)];
    }
  }
  rows[row] = own;
  workgroupBarrier();
  if (row != 0u) { return; }
  var all = Sums();
  for (var k = 0u; k < TOP_ROW; k++) {
    for (var r = 0u; r < ROOM_NONE; r++) { all.cells[r] += rows[k].cells[r]; all.swept_[r] += rows[k].swept_[r]; }
    all.ways += rows[k].ways;
    all.goes += rows[k].goes;
    all.hole += rows[k].hole;
  }
  let unit = &units[u];
  let metal = (*unit).metal;
  // The engine's volumes, m² of the cut: of the chest, its ends, and each end of the cylinder with what its cover leaves.
  let under = select(LOCO_STEAM_UNDER_REAR, LOCO_STEAM_UNDER_FRONT, u == 1u);
  let chest = flat_of(u) * LOCO_STEAM_CHEST_AREA * 2.0 * LOCO_VALVE_CHEST;
  let ends = flat_of(u) * under.x * under.y;
  let fresh = -(*unit).grows.x * chest / CELL;
  (*unit).swells[ROOM_LIVE] = (all.swept_[ROOM_LIVE] + fresh) / (all.cells[ROOM_LIVE] * CELL);
  var leaves = vec2f(0.0);
  for (var k = 0u; k < 2u; k++) {
    let side = 1.0 - 2.0 * f32(k);
    let long = 0.5 * LOCO_STROKE - side * metal.x + LOCO_STEAM_SPARE * LOCO_STROKE;
    // Shut, it only grows with its room.
    leaves[k] = select(-(*unit).grows[2u + k] * long * 2.0 * b.bore / CELL, 0.0, all.ways[k] < 0.25);
    let room = ROOM_HEAD + k;
    (*unit).swells[room] = (all.swept_[room] + leaves[k]) / max(1.0, all.cells[room]) / CELL;
  }
  // One end of the cylinder has its way to new steam, the other to the chest's ends.
  let used = select(leaves.x, leaves.y, metal.y > 0.0);
  let from_crank = select(0.0, leaves.y, metal.y > 0.0);
  let lifted = (*unit).saddle.x > 0.004;
  let parted = (*unit).saddle.z > 0.1;
  // With no way out the chest's ends hold what the cylinder gives them.
  let spent = select(-(*unit).grows.y * ends / CELL, -used, u == 0u && !lifted && !parted);
  // What the end behind gives and gets goes through the hollow.
  let part = all.cells[ROOM_BEHIND] / (all.cells[ROOM_BEHIND] + all.cells[ROOM_AHEAD]);
  (*unit).hollow = (part * spent + from_crank) / all.hole;
  (*unit).swells[ROOM_BEHIND] = (part * spent + all.swept_[ROOM_BEHIND]) / (all.cells[ROOM_BEHIND] * CELL);
  (*unit).swells[ROOM_AHEAD] = ((1.0 - part) * spent + all.swept_[ROOM_AHEAD]) / (all.cells[ROOM_AHEAD] * CELL);
  let more = (leaves - all.goes) / max(all.ways, vec2f(1e-3));
  for (var x = 0u; x < 112u; x++) {
    let i = spot(vec2u(first + x, SEAT_ROW));
    let side = u32(x < 56u);
    grid[CARRIED + CELLS + i] = select(0.0, grid[CARRIED + CELLS + i] + more[side], grid[OPEN_Y + i] > 0.0 && all.ways[side] > 0.02);
  }
  // Out of the unit through its seams: what the chest gives back, less what goes to the receiver; and the spent steam.
  let feeds = select(0.0, (*unit).feeds / CELL, u == 0u && (*unit).saddle.y > 0.1);
  let aside = select(0.0, select(1.0, 0.5, lifted), u == 0u && parted);
  let gives = vec2f(fresh + leaves.x + leaves.y - used - feeds, (spent + used) * (1.0 - aside) + feeds);
  // The rear's pipes lie to the right of its seams, the front's to the left.
  set_seam(SEAM_COLUMN[2u * u], select(gives.x, -gives.x, u == 1u));
  set_seam(SEAM_COLUMN[2u * u + 1u], select(gives.y, -gives.y, u == 1u));
  if (u == 1u) { return; }
  set_row(PASSES_ROW, PASSES, -feeds);
  set_row(100u, vec2u(108u, 124u), -(spent + used) * aside);
}
/** Has a seam let through so much. */
fn set_seam(column: u32, goes: f32) {
  var open = 0.0;
  var has = 0.0;
  for (var y = 0u; y < SIZE.y; y++) {
    let i = spot(vec2u(column, y));
    if (is_known(vec2u(column, y), 0u)) { open += grid[OPEN_X + i]; has += grid[OPEN_X + i] * grid[CARRIED + i]; }
  }
  for (var y = 0u; y < SIZE.y; y++) {
    if (is_known(vec2u(column, y), 0u)) { grid[CARRIED + spot(vec2u(column, y))] += (goes - has) / max(open, 1e-3); }
  }
}
/** Has the lower faces of a row let through so much. */
fn set_row(row: u32, columns: vec2u, goes: f32) {
  var open = 0.0;
  var has = 0.0;
  for (var x = columns.x; x < columns.y; x++) {
    let i = spot(vec2u(x, row));
    open += grid[OPEN_Y + i];
    has += grid[OPEN_Y + i] * grid[CARRIED + CELLS + i];
  }
  for (var x = columns.x; x < columns.y; x++) { grid[CARRIED + CELLS + spot(vec2u(x, row))] += (goes - has) / max(open, 1e-3); }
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
/** m/s at a place, in cells from the grid's corner. */
fn speeds_at(plane: u32, at: vec2f) -> vec2f { return vec2f(between(plane, at - vec2f(0.0, 0.5)), between(plane + CELLS, at - vec2f(0.5, 0.0))); }
fn flow_at(at: vec2f) -> vec2f { return speeds_at(SPEED, at); }
fn is_free(at: vec2f) -> bool {
  let c = vec2u(max(at, vec2f(0.0)));
  return all(c < SIZE) && grid[ROOM + spot(min(c, SIZE - 1u))] > 0.02;
}
/** Cells that the steam at a place goes in so long. */
fn moved(at: vec2f, seconds: f32) -> f32 { return length(shown(flow_at(at))) * seconds / CELL; }
/** Where the steam that is at a place now was a step ago. It carries its swing as fast as it is shown, so swirls and dots go together. */
fn came_from(at: vec2f, seconds: f32) -> vec2f {
  var p = at;
  let parts = clamp(ceil(0.5 * moved(at, seconds)), 1.0, 8.0);
  for (var k = 0.0; k < parts; k += 1.0) {
    let half_ = p - 0.5 * seconds / parts / CELL * shown(flow_at(p));
    let next = p - seconds / parts / CELL * shown(flow_at(half_));
    if (!is_free(next)) { break; }
    p = next;
  }
  return p;
}
/**
 * The mean of what is round a place, wider the more cells the steam `goes`: swirls too small for the cells die out over the
 * same way at any speed, or fast steam would fold its swing into zigzags from cell to cell.
 */
fn smeared(plane: u32, at: vec2f, goes: f32) -> f32 {
  let wide = sqrt(0.6 * goes);
  var sum = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) { sum += f32((2 - abs(x)) * (2 - abs(y))) * between(plane, at + wide * vec2f(vec2i(x, y))); }
  }
  return sum / 16.0;
}
fn eased_swing(v: f32, at: vec2f) -> f32 {
  let all = flow_at(at);
  return v * sqrt(length(shown(all)) / max(length(all), 1e-3));
}
@compute @workgroup_size(8, 8) fn carry(@builtin(global_invocation_id) id: vec3u) {
  let c = id.xy;
  let i = spot(c);
  let seconds = asked.seconds / asked.steps;
  // It calms down by itself.
  let keeps = select(exp(-seconds / CALMS), 0.0, asked.anew > 0.0);
  let left = came_from(vec2f(c) + vec2f(0.0, 0.5), seconds);
  let below = came_from(vec2f(c) + vec2f(0.5, 0.0), seconds);
  // And its swing is what is shown: a jet's hundreds of m/s would whirl on in a room long after it.
  grid[CARRIED + i] = keeps * eased_swing(smeared(SPEED, left - vec2f(0.0, 0.5), moved(left, seconds)), left);
  grid[CARRIED + CELLS + i] = keeps * eased_swing(smeared(SPEED + CELLS, below - vec2f(0.5, 0.0), moved(below, seconds)), below);
}
@compute @workgroup_size(8, 8) fn owe(@builtin(global_invocation_id) id: vec3u) {
  let c = id.xy;
  let i = spot(c);
  if (asked.anew > 0.0) { grid[PUSH + i] = 0.0; }
  var out = 0.0;
  if (c.x + 1u < SIZE.x) { out += grid[OPEN_X + i + 1u] * grid[CARRIED + i + 1u] + swept(c + vec2u(1u, 0u)); }
  if (c.y + 1u < SIZE.y) { out += grid[OPEN_Y + i + SIZE.x] * grid[CARRIED + CELLS + i + SIZE.x]; }
  out -= grid[OPEN_X + i] * grid[CARRIED + i] + swept(c) + grid[OPEN_Y + i] * grid[CARRIED + CELLS + i];
  let u = unit_of(c.x);
  let room = room_of(u, c.y, middle_of(u, c));
  // The pipes only pass on.
  if (room != ROOM_NONE) { out -= units[u].swells[room] * grid[ROOM + i] * CELL; }
  // What lies in the metal owes nothing.
  let r = round_(0u, c);
  grid[OWES + i] = select(0.0, out, dot(r.open, vec4f(1.0)) > 1e-4);
}
/** The openings round a cell, left, right, below, above, and the pushes behind them. */
struct Round { open: vec4f, push_: vec4f }
fn round_(level: u32, c: vec2u) -> Round {
  let size = size_of(level);
  let i = LEVEL[level] + c.y * size.x + c.x;
  var r = Round();
  let fine = level == 0u;
  if (c.x > 0u && !(fine && is_known(c, 0u))) { r.open.x = grid[OPEN_X + i]; r.push_.x = grid[PUSH + i - 1u]; }
  if (c.x + 1u < size.x && !(fine && is_known(c + vec2u(1u, 0u), 0u))) { r.open.y = grid[OPEN_X + i + 1u]; r.push_.y = grid[PUSH + i + 1u]; }
  if (c.y > 0u && !(fine && is_known(c, 1u))) { r.open.z = grid[OPEN_Y + i]; r.push_.z = grid[PUSH + i - size.x]; }
  if (c.y + 1u < size.y && !(fine && is_known(c + vec2u(0u, 1u), 1u))) { r.open.w = grid[OPEN_Y + i + size.x]; r.push_.w = grid[PUSH + i + size.x]; }
  return r;
}
fn smooth_(level: u32, odd: u32, id: vec2u) {
  let c = vec2u(2u * id.x + ((id.y + odd) & 1u), id.y);
  let size = size_of(level);
  if (any(c >= size) || past_seam(c, level)) { return; }
  let i = LEVEL[level] + c.y * size.x + c.x;
  let r = round_(level, c);
  let open = dot(r.open, vec4f(1.0));
  if (open > 1e-4) { grid[PUSH + i] = (dot(r.open, r.push_) - grid[OWES + i]) / open; }
}
fn left_over(level: u32, c: vec2u) -> f32 {
  if (past_seam(c, level)) { return 0.0; }
  let i = LEVEL[level] + c.y * size_of(level).x + c.x;
  let r = round_(level, c);
  return grid[OWES + i] - dot(r.open, r.push_ - grid[PUSH + i]);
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
  if (any(c >= size) || past_seam(c, level)) { return; }
  grid[PUSH + LEVEL[level] + c.y * size.x + c.x] += grid[PUSH + LEVEL[level + 1u] + (c.y / 2u) * (size.x / 2u) + c.x / 2u];
}
@compute @workgroup_size(8, 8) fn smooth_0_0(@builtin(global_invocation_id) id: vec3u) { smooth_(0u, 0u, id.xy); }
@compute @workgroup_size(8, 8) fn smooth_0_1(@builtin(global_invocation_id) id: vec3u) { smooth_(0u, 1u, id.xy); }
@compute @workgroup_size(8, 8) fn smooth_1_0(@builtin(global_invocation_id) id: vec3u) { smooth_(1u, 0u, id.xy); }
@compute @workgroup_size(8, 8) fn smooth_1_1(@builtin(global_invocation_id) id: vec3u) { smooth_(1u, 1u, id.xy); }
@compute @workgroup_size(8, 8) fn coarser_0(@builtin(global_invocation_id) id: vec3u) { coarser(0u, id.xy); }
@compute @workgroup_size(8, 8) fn coarser_1(@builtin(global_invocation_id) id: vec3u) { coarser(1u, id.xy); }
@compute @workgroup_size(8, 8) fn finer_0(@builtin(global_invocation_id) id: vec3u) { finer(0u, id.xy); }
@compute @workgroup_size(8, 8) fn finer_1(@builtin(global_invocation_id) id: vec3u) { finer(1u, id.xy); }
/** The coarsest level, 36 × 54 cells of the rear or 28 × 54 of the front, in one go: a group for each. */
var<workgroup> held: array<f32, 1944>;
@compute @workgroup_size(243) fn coarsest(@builtin(local_invocation_index) own: u32, @builtin(workgroup_id) group: vec3u) {
  let wide = WIDE[group.x] / 4u;
  let first = LEVEL[2] + FIRST_COLUMN[group.x] / 4u;
  let count = wide * 54u;
  for (var k = own; k < 1944u; k += 243u) { held[k] = 0.0; }
  workgroupBarrier();
  for (var n = 0u; n < SWEEPS; n++) {
    for (var k = own; k < count; k += 243u) {
      let c = vec2u(k % wide, k / wide);
      if (((c.x + c.y + n) & 1u) == 1u || past_seam(c + vec2u(FIRST_COLUMN[group.x] / 4u, 0u), 2u)) { continue; }
      let i = first + c.y * 64u + c.x;
      var open = grid[OPEN_X + i] + grid[OPEN_Y + i];
      var sum = -grid[OWES + i];
      if (c.x > 0u) { sum += grid[OPEN_X + i] * held[k - 1u]; }
      if (c.y > 0u) { sum += grid[OPEN_Y + i] * held[k - wide]; }
      if (c.x + 1u < wide) { open += grid[OPEN_X + i + 1u]; sum += grid[OPEN_X + i + 1u] * held[k + 1u]; }
      if (c.y < 53u) { open += grid[OPEN_Y + i + 64u]; sum += grid[OPEN_Y + i + 64u] * held[k + wide]; }
      if (open > 1e-4) { held[k] = mix(held[k], sum / open, RELAX); }
    }
    workgroupBarrier();
  }
  for (var k = own; k < count; k += 243u) { grid[PUSH + first + (k / wide) * 64u + k % wide] = held[k]; }
}
@compute @workgroup_size(8, 8) fn drive(@builtin(global_invocation_id) id: vec3u) {
  let c = id.xy;
  let i = spot(c);
  let r = round_(0u, c);
  let own = grid[PUSH + i];
  let u = unit_of(c.x);
  if (is_known(c, 0u)) { grid[SPEED + i] = grid[CARRIED + i]; }
  else { grid[SPEED + i] = select(sign(grid[STILL + i]) * metal_speed(u, corner_of(u, c) + vec2f(0.0, 0.5 * CELL)), clamp(grid[CARRIED + i] - (own - r.push_.x), -400.0, 400.0), r.open.x > 0.0); }
  if (is_known(c, 1u)) { grid[SPEED + CELLS + i] = grid[CARRIED + CELLS + i]; return; }
  grid[SPEED + CELLS + i] = select(0.0, clamp(grid[CARRIED + CELLS + i] - (own - r.push_.z), -400.0, 400.0), r.open.z > 0.0);
}
/** Along a wall the steam slides: the faces in it take the speed beside them. */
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

// ---- The dots
/** A dot's place: in a unit's solved part, in its valve's hollow, or in one of the pipes: dry, live, receiver, exhaust. */
const IN_CUT = 1u; // and 2 for the front
const IN_HOLLOW = 3u; // and 4
const IN_PIPE = 5u; // to 8
fn unit_in(place: u32) -> u32 { return (place - 1u) & 1u; }
fn in_cut(place: u32) -> bool { return place == 1u || place == 2u; }
/** m² that one dot has, and s that it lasts about and takes to come and go. */
const DOT_ROOM = 1.0 / DENSE;
const LASTS = 3.0;
const FADES = 0.1;
/** How far across a pipe its dots go, of half its bore. */
const ACROSS = 0.94;
const BORES = vec4f(LOCO_BORES_DRY, LOCO_BORES_LIVE, LOCO_BORES_RECEIVER, LOCO_BORES_EXHAUST);

/** In a flat cut a cylinder is not so much wider than its pipe, and all pipes but the live ones serve both sides: a pipe's speed there, for 1 m/s. */
fn pipe_flat(pipe: u32, share: f32) -> f32 {
  let unit = array<f32, 4>(0.0, 0.0, share, 1.0)[pipe];
  return select(0.5, 1.0, pipe == 1u) * mix(flat_of(0u), flat_of(1u), unit) * 0.5 * 3.14159265 * BORES[pipe];
}
/** Where a place in a pipe is, `across` -1 to 1. */
fn in_pipe(pipe: u32, along: f32, across: f32) -> vec3f { return beside(pipe, along / WAY_LONG[pipe], across); }
/**
 * Of a seam the mean m/s along its pipe, then in places across it: how much faster it goes there than evenly, what that adds up
 * to from the edge (m²/s), and the m/s across.
 */
const SEAM_WORDS = 1u + 3u * SEAM_PLACES;
fn seam_part(k: u32, when: u32) -> u32 { return SEAMS + (3u * k + when) * SEAM_WORDS; }
/** A pipe's own speed over its bore, for a mean of 1. */
fn even(across: f32) -> f32 { return 1.25 - 0.75 * across * across; }
/** Fills a seam's `to` from the solved speeds, or from those that the trails show. */
fn hand_over(k: u32, to: u32, trails: bool) {
  let speeds = select(SPEED, TRAILS, trails);
  let r = BORES[SEAM_PIPE[k]];
  let wide = 2.0 * r / f32(SEAM_PLACES - 1u);
  let middle = (in_pipe(SEAM_PIPE[k], SEAM_ALONG[k], 0.0).y - low_of(k / 2u).y) / CELL;
  var goes = 0.0;
  for (var y = u32(middle - r / CELL) - 1u; f32(y) < middle + r / CELL + 1.0; y++) {
    let i = spot(vec2u(SEAM_COLUMN[k], y));
    goes += grid[OPEN_X + i] * grid[speeds + i] * CELL;
  }
  let mean = SEAM_WAY[k] * goes / (2.0 * r);
  var sum = 0.0;
  var last = 0.0;
  for (var n = 0u; n < SEAM_PLACES; n++) {
    let across = 2.0 * f32(n) / f32(SEAM_PLACES - 1u) - 1.0;
    let v = SEAM_WAY[k] * speeds_at(speeds, vec2f(f32(SEAM_COLUMN[k]), middle + SEAM_WAY[k] * across * r / CELL));
    let more = v.x - mean * even(across);
    if (n > 0u) { sum += 0.5 * (last + more) * wide; }
    last = more;
    grid[to + 1u + n] = more;
    grid[to + 1u + SEAM_PLACES + n] = sum;
    grid[to + 1u + 2u * SEAM_PLACES + n] = v.y;
  }
  // Only what lies between the samples is left over: evenly off, so that nothing goes through the walls.
  for (var n = 0u; n < SEAM_PLACES; n++) {
    grid[to + 1u + n] -= sum / (2.0 * r);
    grid[to + 1u + SEAM_PLACES + n] -= sum * f32(n) / f32(SEAM_PLACES - 1u);
  }
  grid[to] = mean;
}
/** After `linger`. */
@compute @workgroup_size(4) fn join(@builtin(local_invocation_index) k: u32) {
  let was = seam_part(k, 0u);
  let now = seam_part(k, 1u);
  for (var i = 0u; i < SEAM_WORDS; i++) { grid[was + i] = grid[now + i]; }
  hand_over(k, now, false);
  hand_over(k, seam_part(k, 2u), true);
  if (k < 2u) { units[k].trails = mix(units[k].trails, trailed(vec2f(units[k].hollow, 0.0)).x, lingers()); }
}
@compute @workgroup_size(8, 8) fn linger(@builtin(global_invocation_id) id: vec3u) {
  let i = spot(id.xy);
  let at = vec2f(id.xy);
  let v = vec2f(trailed(flow_at(at + vec2f(0.0, 0.5))).x, trailed(flow_at(at + vec2f(0.5, 0.0))).y);
  let follows = lingers();
  grid[TRAILS + i] = mix(grid[TRAILS + i], v.x, follows);
  grid[TRAILS + CELLS + i] = mix(grid[TRAILS + CELLS + i], v.y, follows);
}
/** The seam's `i`th number then. */
fn seam_word(k: u32, i: u32, when: f32) -> f32 {
  if (when == LINGERS) { return grid[seam_part(k, 2u) + i]; }
  return mix(grid[seam_part(k, 0u) + i], grid[seam_part(k, 1u) + i], when);
}
fn seam_mean(k: u32, when: f32) -> f32 { return seam_word(k, 0u, when); }
fn seam_at(k: u32, kind: u32, across: f32, when: f32) -> f32 {
  let x = clamp(0.5 + 0.5 * across, 0.0, 1.0) * f32(SEAM_PLACES - 1u);
  let n = min(u32(x), SEAM_PLACES - 2u);
  let i = 1u + kind * SEAM_PLACES + n;
  return mix(seam_word(k, i, when), seam_word(k, i + 1u, when), x - f32(n));
}
/**
 * What a pipe's steam still has of the swirls at a seam, m/s along and across: at the seam the solved flow's own, in both parts,
 * and nothing a bore and a half on. In between it turns back as swirls do, so no steam comes from nothing.
 */
fn swirl_from(k: u32, along: f32, across: f32, when: f32) -> vec2f {
  let long = 3.0 * BORES[SEAM_PIPE[k]];
  let far = (along - SEAM_ALONG[k]) / long * SEAM_SIDE[k];
  if (far >= 1.0) { return vec2f(0.0); }
  let x = max(far, 0.0);
  let left = 1.0 - x;
  let r = BORES[SEAM_PIPE[k]];
  // The slope over the bore of the speed across, from two places beside.
  let e = 1.0 / 16.0;
  let low = max(across - e, -1.0);
  let high = min(across + e, 1.0);
  let bends = (seam_at(k, 2u, high, when) - seam_at(k, 2u, low, when)) / ((high - low) * r);
  return vec2f(
    left * left * (1.0 + 2.0 * x) * seam_at(k, 0u, across, when) - SEAM_SIDE[k] * long * x * left * left * bends,
    SEAM_SIDE[k] * 6.0 * x * left / long * seam_at(k, 1u, across, when) + left * (1.0 - 3.0 * x) * seam_at(k, 2u, across, when));
}
/**
 * m/s along a pipe and across. A pipe is one volume with its units: from what goes through a seam it goes over evenly, along all
 * of the pipe, into what goes through its other end, as if its steam swelled alike everywhere.
 */
fn pipe_flow(pipe: u32, along: f32, across: f32, when: f32) -> vec2f {
  let strip = array<i32, 4>(STRIP_DRY, STRIP_LIVE, STRIP_RECEIVER, STRIP_EXHAUST)[pipe];
  let flat_ = pipe_flat(pipe, along / WAY_LONG[pipe]);
  let far = select(flat_ * seen[strip * SAMPLES + 1].w, trailed(vec2f(flat_ * eased[strip * SAMPLES + 1].w, 0.0)).x, when == LINGERS);
  var mean = far;
  var swirl = vec2f(0.0);
  if (pipe == 1u) {
    mean = mix(far, seam_mean(0u, when), saturate(along / SEAM_ALONG[0]));
    swirl = swirl_from(0u, along, across, when);
  } else if (pipe == 2u) {
    mean = mix(seam_mean(1u, when), seam_mean(2u, when), saturate((along - SEAM_ALONG[1]) / (SEAM_ALONG[2] - SEAM_ALONG[1])));
    swirl = swirl_from(1u, along, across, when) + swirl_from(2u, along, across, when);
  } else if (pipe == 3u) {
    mean = mix(seam_mean(3u, when), far, saturate((along - SEAM_ALONG[3]) / (WAY_LONG[3] - SEAM_ALONG[3])));
    swirl = swirl_from(3u, along, across, when);
  }
  // Where the nozzle narrows it the same kg go through faster.
  let narrows = BORES[pipe] / way_at(pipe, along / WAY_LONG[pipe]).w;
  return vec2f(mean * narrows * narrows * even(across), 0.0) + swirl;
}
/** Crowds are counted in the coarsest cells, then in each 0.1 m of both hollows, and of each pipe in three rows. */
const CROWD_CELLS = 3456u;
const CROWD_WAY = 0.1;
fn crowd_at(place: u32, p: vec2f, along: f32, across: f32) -> u32 {
  if (in_cut(place)) {
    let u = unit_in(place);
    let c = vec2u(clamp(cells_at(u, p) / 4.0, vec2f(f32(FIRST_COLUMN[u] / 4u), 0.0), vec2f(63.0, 53.0)));
    return c.y * 64u + c.x;
  }
  if (place < IN_PIPE) { return CROWD_CELLS + 10u * unit_in(place) + u32(clamp((p.x + 0.5) / CROWD_WAY, 0.0, 9.0)); }
  return CROWD_CELLS + 20u + 3u * (90u * (place - IN_PIPE) + u32(clamp(along / CROWD_WAY, 1.0, 88.0))) + u32(clamp(1.5 + 1.5 * across, 0.0, 2.0));
}
/** Dots at the last picture over how many there should be, round about. */
fn crowded(place: u32, p: vec2f, along: f32, across: f32) -> f32 {
  let i = crowd_at(place, p, along, across);
  var count = 0.0;
  var room = 0.0;
  if (in_cut(place)) {
    let c = vec2i(i32(i % 64u), i32(i / 64u));
    for (var k = 0; k < 9; k++) {
      let n = c + vec2i(k % 3, k / 3) - 1;
      if (any(n < vec2i(0)) || any(n >= vec2i(64, 54))) { continue; }
      let j = u32(n.y * 64 + n.x);
      let near_ = select(1.0, 4.0, k == 4);
      count += near_ * f32(atomicLoad(&crowds[CROWDS + j]));
      room += near_ * grid[ROOM + LEVEL[2] + j] * 16.0 * CELL * CELL;
    }
  } else if (place < IN_PIPE) {
    count = f32(atomicLoad(&crowds[CROWDS + i]));
    room = CROWD_WAY * 2.0 * HOLE;
  } else {
    count = f32(atomicLoad(&crowds[CROWDS + i])) + 0.5 * f32(atomicLoad(&crowds[CROWDS + i - 3u]) + atomicLoad(&crowds[CROWDS + i + 3u]));
    room = 2.0 * CROWD_WAY * 2.0 * ACROSS * BORES[place - IN_PIPE] / 3.0;
  }
  return count * DOT_ROOM / max(room, 1e-4);
}
@compute @workgroup_size(64) fn count(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= CROWDS) { return; }
  atomicStore(&crowds[CROWDS + id.x], atomicLoad(&crowds[id.x]));
  atomicStore(&crowds[id.x], 0u);
}
/** m toward the eye: with the metal round it, which bends back along the receiver. */
fn depth_at(u: u32, p: vec2f) -> f32 {
  let b = BODIES[u];
  let back = select(max(0.0, p.x - 0.76) * step(p.y, b.top), max(0.0, -0.231 - p.x) * step(b.top, p.y) * step(p.y, 2.09), u == 1u);
  return b.z - 0.003 - 0.25 * back;
}

struct Spot { place: u32, p: vec2f, along: f32, across: f32 }
/** Any place of all of it, each as likely; place 0 where the chance fell on metal. */
fn anywhere(n: u32) -> Spot {
  let r = vec3f(hash(n), hash(n + 1u), hash(n + 2u));
  let across = ACROSS * (2.0 * r.y - 1.0);
  var x = r.x * ANYWHERE;
  for (var k = 0u; k < 4u; k++) {
    let wide = 2.0 * BORES[k];
    let from_ = PIPE_FROM[k];
    let room = (PIPE_TO[k] - from_) * wide;
    if (x < room) { return Spot(IN_PIPE + k, vec2f(0.0), from_ + x / wide, across); }
    x -= room;
  }
  for (var u = 0u; u < 2u; u++) {
    let b = BODIES[u];
    let hole = 2.0 * HEAD_END * 2.0 * HOLE;
    if (x < hole) { return Spot(IN_HOLLOW + u, vec2f(units[u].now.y + (2.0 * x / hole - 1.0) * HEAD_END, b.valve + across * HOLE), 0.0, 0.0); }
    x -= hole;
    let cut = BOX_HIGH[u] - BOX_LOW[u];
    if (x >= cut.x * cut.y) { x -= cut.x * cut.y; continue; }
    let p = BOX_LOW[u] + cut * r.yz;
    let solid = past_seam(vec2u(cells_at(u, p)), 0u) || max(walls_at(u, p), -metal_at(u, p, units[u].now, units[0].saddle)) > -0.003;
    return Spot(select(IN_CUT + u, 0u, solid), p, 0.0, 0.0);
  }
  return Spot();
}
/** Out of the metal, or 0 where there is no place left. */
fn put_in(u: u32, p: vec2f) -> vec2f {
  var q = p;
  for (var k = 0; k < 2; k++) {
    let deep = walls_at(u, q) + 0.002;
    if (deep <= 0.0) { return q; }
    let e = 0.002;
    let up = vec2f(walls_at(u, q + vec2f(e, 0.0)) - walls_at(u, q - vec2f(e, 0.0)), walls_at(u, q + vec2f(0.0, e)) - walls_at(u, q - vec2f(0.0, e)));
    q -= up / max(length(up), 1e-6) * deep;
  }
  return q;
}
/** A dot after a stretch from `a.p` to `to`: kept out of the metal, and handed over where a pipe or the hollow begins. */
fn pass_on(a: Spot, to: vec2f, metal: vec2f) -> Spot {
  let u = unit_in(a.place);
  let body = BODIES[u];
  var b = a;
  var p = to;
  let level = p.y - body.valve;
  if (!in_cut(a.place)) {
    p.y = body.valve + clamp(level, -0.96 * HOLE, 0.96 * HOLE);
    if (abs(p.x - metal.y) >= HEAD_END) { b.place = IN_CUT + u; }
    b.p = p;
    return b;
  }
  if (p.y > body.seat && heads_at(body, p, metal) < 0.0) {
    let off = a.p.x - metal.y;
    let side = select(-1.0, 1.0, off > 0.0);
    let beyond = abs(off) > head_mid(body);
    if (beyond && abs(level) < HOLE) {
      b.place = IN_HOLLOW + u;
      b.p = p;
      return b;
    }
    // From below or above, or from the side.
    if (a.p.y < body.seat) { p.y = body.seat - 0.001; }
    else if (a.p.y > body.top) { p.y = body.top + 0.001; }
    else { p.x = metal.y + side * select(body.head - 0.001, HEAD_END + 0.001, beyond); }
  }
  if (piston_at(body, p, metal) < 0.0) {
    if (a.p.y > body.roof) { p.y = body.roof + 0.001; }
    else { p.x = metal.x + select(-1.0, 1.0, a.p.x > metal.x) * (0.5 * LOCO_PISTON + 0.001); }
  }
  if (u == 0u && p.x > LOCO_VALVE_CHEST && saddle_metal(p, units[0].saddle) < 0.0) { p = a.p; }
  // Within its own unit's columns, however far a step went past the seam.
  let columns = vec2f(vec2u(FIRST_COLUMN[u], select(FIRST_COLUMN[1], SIZE.x, u == 1u)));
  let place = cells_at(u, p);
  let c = vec2u(vec2f(clamp(place.x + 1e-3, columns.x, columns.y - 1.0), place.y));
  if (past_seam(c, 0u)) {
    for (var k = 2u * u; k < 2u * u + 2u; k++) {
      let pipe = SEAM_PIPE[k];
      let middle = in_pipe(pipe, SEAM_ALONG[k], 0.0);
      let r = BORES[pipe];
      if (abs(p.y - middle.y) > 1.1 * r) { continue; }
      b.place = IN_PIPE + pipe;
      b.along = clamp(SEAM_ALONG[k] + SEAM_WAY[k] * (p.x - SEAM_X[k]), PIPE_FROM[pipe], PIPE_TO[pipe]);
      b.across = clamp(SEAM_WAY[k] * (p.y - middle.y) / r, -ACROSS, ACROSS);
      b.p = p;
      return b;
    }
    // The way that boost opens goes on behind the metal.
    return Spot();
  }
  p = put_in(u, p);
  if (walls_at(u, p) > 0.0) { p = a.p; }
  b.p = p;
  return b;
}
/** m/s as shown, at a part of the picture's time or for the trails; in a pipe along it and across. */
fn speed_at(a: Spot, when: f32) -> vec2f {
  if (a.place == 0u) { return vec2f(0.0); }
  let trails = when == LINGERS;
  if (a.place >= IN_PIPE) {
    let v = pipe_flow(a.place - IN_PIPE, a.along, a.across, when);
    return select(shown(v), v, trails);
  }
  let u = unit_in(a.place);
  if (in_cut(a.place)) {
    let at = cells_at(u, a.p);
    if (trails) { return speeds_at(TRAILS, at); }
    return shown(mix(speeds_at(BEFORE, at), flow_at(at), when));
  }
  let off = (a.p.y - BODIES[u].valve) / HOLE;
  let over = 1.25 - 0.75 * off * off;
  return select(shown(vec2f(units[u].hollow * over, 0.0)), vec2f(units[u].trails * over, 0.0), trails);
}
fn onward(a: Spot, way: vec2f, metal: vec2f) -> Spot {
  if (a.place == 0u) { return a; }
  if (a.place < IN_PIPE) { return pass_on(a, a.p + way, metal); }
  var b = a;
  let pipe = a.place - IN_PIPE;
  b.along += way.x;
  b.across = clamp(b.across + way.y / BORES[pipe], -ACROSS, ACROSS);
  if (b.along >= PIPE_FROM[pipe] && b.along <= PIPE_TO[pipe]) { return b; }
  for (var k = 0u; k < 4u; k++) {
    if (SEAM_PIPE[k] != pipe || abs(b.along - SEAM_ALONG[k]) > 0.3) { continue; }
    // Past the seam it is in the solved part.
    let x = SEAM_X[k] + SEAM_WAY[k] * (b.along - SEAM_ALONG[k]);
    b.p = vec2f(x + select(2e-4, -2e-4, k < 2u), in_pipe(pipe, SEAM_ALONG[k], b.across).y);
    b.place = IN_CUT + k / 2u;
    return b;
  }
  return b;
}
/** One step of `dt` s on its way, by the speeds before the eye, of which `v` is that where it is. */
fn step_on(a: Spot, v: vec2f, dt: f32, later: f32, metal: vec2f) -> Spot {
  let half_ = onward(a, 0.5 * dt * v, metal);
  // From one place to the next the speeds are not told in the same directions.
  return onward(a, dt * select(v, speed_at(half_, later), half_.place == a.place), metal);
}
fn metal_of(a: Spot, when: f32) -> vec2f {
  if (a.place >= IN_PIPE || a.place == 0u) { return vec2f(0.0); }
  let u = unit_in(a.place);
  return mix(units[u].before, units[u].now, when);
}
fn drawn(a: Spot) -> vec3f {
  if (a.place >= IN_PIPE) { return in_pipe(a.place - IN_PIPE, a.along, a.across); }
  let u = unit_in(a.place);
  return vec3f(a.p.x + BODIES[u].middle, a.p.y, depth_at(u, a.p));
}
/** `flags`: it goes; it is in, or was last in, new steam, which passes behind the valve's body. */
const GOES = 1u;
const FRESH = 2u;
/** The dot that a thread carries: first all that show a whole trail, which take far longer, then the rest. Threads beside each
 * other wait for the longest of them. */
fn dot_of(n: u32) -> u32 {
  let leading = arrayLength(&dots) / LEADS;
  if (n < leading) { return n * LEADS; }
  let rest = n - leading;
  return rest + rest / (LEADS - 1u) + 1u;
}
@compute @workgroup_size(64) fn ride(@builtin(global_invocation_id) id: vec3u) {
  let i = dot_of(id.x);
  let n = 16u * i + 1000003u * asked.turn;
  let anew = asked.anew > 0.0;
  // Seconds before the eye for one of the engine's.
  let eye = 1.0 / asked.rate;
  var a = Spot();
  var out_ = 1.0;
  var flags = 0u;
  if (anew || dots[i].place == 0u) {
    var least = 1e9;
    for (var k = 0u; k < select(4u, 1u, anew); k++) {
      let b = anywhere(n + 3u * k);
      if (b.place == 0u) { continue; }
      let much = select(crowded(b.place, b.p, b.along, b.across), 0.0, anew);
      if (much < least) { a = b; least = much; }
    }
    if (hash(n + 14u) >= select((1.0 - least) * COMES * asked.seconds * eye, FILL, anew)) { a.place = 0u; }
    out_ = f32(anew);
  } else {
    let d = dots[i];
    a = Spot(d.place, d.at.xy, d.along, d.across);
    if (a.place < IN_PIPE) { a.p.x -= BODIES[unit_in(a.place)].middle; }
    flags = d.flags;
    var left = asked.seconds;
    for (var k = 0; k < 48 && left > 1e-7 && a.place != 0u; k++) {
      let when = 1.0 - left / asked.seconds;
      let v = speed_at(a, when);
      let dt = select(min(left, 1.5 * CELL / max(length(v), 1e-3)), left, k == 47);
      left -= dt;
      a = step_on(a, v, dt, when + 0.5 * dt / asked.seconds, metal_of(a, 1.0 - left / asked.seconds));
    }
    let much = crowded(a.place, a.p, a.along, a.across);
    if (hash(n) < asked.seconds * eye * (1.0 / LASTS + 5.0 * max(0.0, much - 1.15))) { flags |= GOES; }
    let fades = asked.seconds * eye / FADES;
    out_ = saturate(d.out_ + select(fades, -fades, (flags & GOES) != 0u));
  }
  if (in_cut(a.place)) {
    let u = unit_in(a.place);
    // Between metal that closes there is no place left for it.
    if (metal_at(u, a.p, units[u].now, units[0].saddle) < -0.001) { a.place = 0u; }
    if (a.p.y > BODIES[u].seat) { flags = (flags & GOES) | select(0u, FRESH, abs(a.p.x - units[u].now.y) < head_mid(BODIES[u])); }
  } else if (a.place < IN_PIPE) {
    flags &= GOES;
  } else {
    let pipe = a.place - IN_PIPE;
    // Where a pipe comes from what is not solved, or goes there, its dots come and go.
    if (pipe < 2u) { out_ = min(out_, saturate(a.along / 0.12)); }
    if (pipe == 0u) { out_ = min(out_, saturate((WAY_LONG[pipe] - a.along) / 0.12)); }
    // The exhaust's go right to the nozzle's mouth, where the jet takes over.
    if (pipe == 3u) { out_ = min(out_, saturate((WAY_LONG[pipe] - a.along) / 0.03)); }
  }
  if (a.place == 0u || (out_ <= 0.0 && dots[i].place != 0u)) {
    dots[i].place = 0u;
    return;
  }
  var d = Dot();
  d.place = a.place;
  d.at = drawn(a);
  d.along = a.along;
  d.across = a.across;
  d.out_ = out_;
  d.flags = flags;
  if (a.place >= IN_PIPE) { d.share = saturate(a.along / WAY_LONG[a.place - IN_PIPE]); }
  atomicAdd(&crowds[crowd_at(a.place, a.p, a.along, a.across)], 1u);
  // The trail is the way that the flow of the eye's last moments leads to it: it bends with the steam and has no corner where that eases
  // or turns. Only one in a few shows much of it (loco-fluids.wgsl).
  var b = a;
  let last = drawn(a);
  let leads = i % LEADS == 0u;
  for (var k = 0u; k < TRAIL; k++) {
    if (b.place != 0u && (leads || k == 0u)) {
      let v = speed_at(b, LINGERS);
      let dt = min(MARK * asked.rate, MARK_LONG / max(length(v), 1e-3));
      b = step_on(b, v, -dt, LINGERS, metal_of(b, 1.0));
    }
    d.trail[k] = select(d.trail[max(k, 1u) - 1u], drawn(b).xy, b.place != 0u);
  }
  if (b.place != 0u) { d.deep = drawn(b).z - last.z; }
  dots[i] = d;
}
