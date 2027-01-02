// The gas as one flow: from the air before the trumpet past the throttle, through the open valves and the cylinder to the end
// of the sawn pipe it is one volume with one field of speeds, and one set of dots goes through all of it. Where it can go
// follows from the walls and from the metal that moves.
// The flow is flat, in the cut, in head units of the head's frame (model/petrol-parts.ts) and seconds before the eye: faces hold the speeds, cells the
// push that keeps the gas's volume. How much comes and leaves, and how the cylinder's gas swells and is pressed together, are
// the engine's (model/petrol-run.ts); ways, jets, tumbling and mixing are worked out here. runtime/petrol-flow.ts puts sizes in front.
/** A room of the gas as the run tells it: 0 the pipe before the throttle with the tank that fills it (the two-stroke's crankcase
 * with its passage), 1 the pipe behind it (its intake), 2 the exhaust, 3 the cylinder; the Wankel has a chamber each at 3, 4
 * and 5, the two-stroke its bulb at 4. After its chambers, from `AIR_ROOM` on, a boosted engine has the air before its compressor or blower, what
 * that has pressed together, and what is behind its turbine. */
const AIR_ROOM = select(4u, 6u, WANKEL);
struct Room {
  /** dm²/s by which more leaves it than comes, through its ports and where it is drawn no further. */
  gives: f32,
  /** 1/s by which all of it swells as its pressure falls. */
  swells: f32,
  /** The share of it, by room, that the fire now burning in it has had; 0 without one. How many times as dense as the rest
   * what has burnt in it then is. */
  fire: f32, thin: f32,
  /** The share of its gas that has burnt, by mass; and that share of what the fire has not yet reached. */
  burnt: f32, outside: f32,
  /** Its gas's density over the air's, and K of what of it has burnt. */
  dense: f32, heat: f32,
}
struct Asked {
  /** s since the last picture; grid steps in it; counts pictures; begins afresh. */
  seconds: f32, steps: f32, turn: u32, anew: f32,
  /** Piston's crown and how far the valves are open: at the last picture, and now. */
  crown: vec2f, lifts_in: vec2f, lifts_out: vec2f,
  /** Along the throttle's plate. */
  plate: vec2f,
  /** dm²/s that come in at the mouth, and that go on where the drawn exhaust ends. */
  comes: f32, onward: f32,
  /** Drops of petrol that the injector sprays in a second; s the eye adds up. */
  sprays: f32, shutter: f32,
  /** 0 to 1 while what is unburnt in the exhaust burns there. */
  bang: f32,
  /** Drops a second out of a carburettor's idle hole and its pump's spout (`sprays` then leave its main jet); its choke's plate, radians from upright, or of a turbo how far its wastegate is open. */
  idles: f32, pumps: f32, choke: f32,
  /** 0 to 1: how black the diesel's fire leaves the gas. */
  soot: f32,
  /** s before the eye that a drop of a direct injector lasts, and dm that it flies in that time. */
  life: f32, throws: f32,
  /** dm/s up to which gas is shown as fast as it is. */
  calm: f32,
  /** The diesel's jets: how far they reach, how fast their tips fly, how much they widen, how strongly they drive. */
  jet: vec4f,
  /** The two-stroke's crank: radians from x to its pin, at the last picture and now, and radians a second; 1 where it can be
   * followed. The same of a blower's rotors. */
  crank: vec4f,
  /** s in which the gas's picture comes up in the eye; 1 where single strokes are too fast for it; two free. */
  eye: vec4f,
  /** dm²/s that come in at each door (model/gas-asks.ts), below 0 what leaves there. */
  doors: array<vec4f, 2>,
  rooms: array<Room, ROOMS>,
  /** Of the walls: where in `tiles` each level's begin, how many the finest has, and where the coarsest level's cells
   * begin; dm of the mouth; and how many of four tries to find a free place for a dot shall count, which sets how many
   * dots there are. */
  tile_at: vec4u, tiles: u32, coarse_at: u32, entry: f32, fill: f32,
}
/** `state`: 0 is no more there, 1 gas, 2 burnt gas, 3 petrol as drops, 4 petrol on metal. `petrol`: how much of it is in the air there, 1 where it just burns up. `trail`: the way it is on, newest first. `from_`: where a drop came from. */
struct Dot { at: vec2f, state: u32, there: f32, heat: f32, goes: f32, petrol: f32, depth: f32, speed: vec2f, from_: vec2f, trail: array<vec2f, TRAIL> }
/** `mixed`: the petrol in the cylinder's air, all in all. Of each room: `rooms` the 1/s by which all of it swells, the mean
 * burnt share of its cells before and after the fire's step, and the one they are to have; `thinner` how many times as
 * dense as the rest its burnt gas is, as the eye has it; `reach` how many cells far its fire eats in a step, and `had` the
 * share it had at the last picture; `burns` what share of what it can reach it gets, what share of the rest that leaves, the 1/s by
 * which that swells, and what stays of the share it had; `free` its cells. */
struct Now { step: u32, crown: f32, lift_in: f32, lift_out: f32, rises: f32, mixed: f32, falls: f32, share: f32, doors: array<f32, 8>, rooms: array<vec4f, ROOMS>, thinner: array<f32, ROOMS>, reach: array<f32, ROOMS>, had: array<f32, ROOMS>, burns: array<vec4f, ROOMS>, free: array<f32, ROOMS>, sums: array<vec2f, CELLS / 64u> }
@group(0) @binding(0) var<uniform> asked: Asked;
@group(0) @binding(1) var<storage, read_write> now: Now;
@group(0) @binding(2) var<storage, read_write> grid: array<f32>;
@group(0) @binding(3) var<storage, read_write> crowds: array<atomic<u32>, 2 * CROWDS>;
@group(0) @binding(4) var<storage, read_write> dots: array<Dot>;
/** Of each level the tiles of eight by eight cells that gas can be in or beside: all work goes over these alone, so that
 * one grid can hold an engine with all its pipes, most of which is metal and room. */
@group(0) @binding(5) var<storage, read> tiles: array<u32>;
@group(0) @binding(6) var<uniform> boosted: Boosted;
fn tile_of(level: u32, k: u32) -> vec2u { let at = tiles[asked.tile_at[level] + k]; return 8u * vec2u(at & 65535u, at >> 16u); }

/** The trace that each cell lets go for a push on it, without which a sealed room that swells would have no answer. In the mean
 * of the strokes none is sealed, and over a tank's many cells as much would take what goes through the narrow valves. */
fn gives() -> f32 { return select(1e-6, 1e-8, asked.eye.y > 0.0); }
fn size_of(level: u32) -> vec2u { return vec2u(SIZE.x >> level, SIZE.y >> level); }
fn spot(c: vec2u) -> u32 { return c.y * SIZE.x + c.x; }
fn cells_at(p: vec2f) -> vec2f { return (p - LOW) / CELL; }
fn place_of(cells: vec2f) -> vec2f { return LOW + cells * CELL; }
/** Where the two-stroke's pipes end: the room that its intake draws from, and where its exhaust leaves. */
fn hb_intake(p: vec2f) -> bool { return p.x > HB_FROM.x && p.y > HB_FROM.y; }
fn hb_sink(p: vec2f) -> bool { return p.y > HB_SINK && p.x < -3.0; }
fn in_exhaust(p: vec2f) -> bool {
  if (HOT_BULB) { return p.y > HB_HALF && p.x < -3.0; }
  // The Wankel's leaves to the upper left, outside its bore.
  if (WANKEL) { return wk_out(p) && !wk_inside(p); }
  return p.x > 0.0 && !aside(p);
}
/** Of the Wankel's pipes those above the middle: the exhaust, which a turbo's compressor and tank are left of. */
fn wk_out(p: vec2f) -> bool { return p.y > 0.0 && (BOOST == 0u || p.x > boosted.aside.y); }
/** Where a boosted engine's compressor or blower is; and where its turbine's wheel is and all that the gas goes on to. */
fn aside(p: vec2f) -> bool { return BOOST > 0u && p.x > boosted.aside.x && p.x < boosted.aside.y && p.y < boosted.aside.z && p.y > boosted.least_at.x; }
fn after_turbine(p: vec2f) -> bool { return BOOST == 1u && p.x > boosted.aside.w && p.y > boosted.least_at.y; }
/** Where the Wankel's drawn exhaust ends without a turbo. */
fn wk_sink(p: vec2f) -> bool { return p.y > 0.0 && p.x < LOW.x + 0.1; }
/** The door at a place, 8 for none: where gas comes into the grid and leaves it, where that is not through its edges. */
fn door_at(p: vec2f) -> u32 {
  if (HOT_BULB) { return select(select(8u, 7u, hb_sink(p)), 0u, hb_intake(p)); }
  if (WANKEL && BOOST == 0u) { return select(8u, 7u, wk_sink(p)); }
  for (var k = 0u; BOOST > 0u && k < 8u; k++) { if (all(p > boosted.door[k].xy) && all(p < boosted.door[k].zw)) { return k; } }
  return 8u;
}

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
/** To a blower's lower or upper rotor, below 0 in it: two lobes, turned against the other's. */
fn rotor_at(p: vec2f, upper: bool) -> f32 {
  let q = p - boosted.rotors.xy - vec2f(0.0, select(-boosted.rotors.z, boosted.rotors.z, upper));
  let turned = mix(asked.crank.x, asked.crank.y, f32(now.step) / asked.steps);
  let c = cos(atan2(q.y, q.x) - select(-turned, turned + 1.5708, upper));
  return 0.85 * (length(q) - boosted.rotors.w * (0.6 + 0.4 * c * c));
}
/** dm/s of its metal there. */
fn rotor_moves(p: vec2f) -> vec2f {
  let upper = p.y > boosted.rotors.y;
  let q = p - boosted.rotors.xy - vec2f(0.0, select(-boosted.rotors.z, boosted.rotors.z, upper));
  return select(-1.0, 1.0, upper) * asked.crank.z * vec2f(-q.y, q.x);
}
/** To what moves, below 0 in it. */
fn metal_at(p: vec2f) -> f32 {
  if (after_turbine(p)) {
    // The wastegate's flap, which swings down about its hinge.
    let q = p - boosted.gate.xy;
    let turn = vec2f(cos(asked.choke), sin(asked.choke));
    let own = vec2f(dot(q, turn), dot(q, vec2f(-turn.y, turn.x))) + vec2f(boosted.gate.z, -0.045 * boosted.gate.w);
    return max(abs(own.x) - 0.5 * boosted.gate.w, abs(own.y) - 0.1 * boosted.gate.w - 0.5 * CELL);
  }
  if (aside(p)) { return select(1.0, min(rotor_at(p, false), rotor_at(p, true)), BOOST == 2u && asked.crank.w > 0.0); }
  if (WANKEL) {
    if (p.x < WK_PLATE.x + 0.4) {
      let q = p - WK_PLATE;
      return max(abs(dot(q, asked.plate)) - WK_PIPE + 0.008, abs(q.x * asked.plate.y - q.y * asked.plate.x) - 0.012);
    }
    return wk_rotor(p, now.crown);
  }
  if (HOT_BULB) {
    // The piston with the nose on its crown, and the two air flaps, each turned about its hinge.
    let along_ = p.x - now.crown;
    let hollow = min(along_ - HB_CROWN, HB_HALF - HB_SKIRT - abs(p.y));
    let piston = max(max(max(-along_, along_ - HB_LONG), abs(p.y) - HB_HALF - 0.002), hollow);
    let nose = max(max(along_ + 0.0, -along_ - 0.3), max(p.y + 0.3 + 0.6 * max(0.0, -along_), -0.82 - p.y));
    let turn = vec2f(cos(HB_TURNS * now.lift_in), -sin(HB_TURNS * now.lift_in));
    var flaps = 1.0;
    for (var k = 0u; k < 2u; k++) {
      let q = p - vec2f(HB_HINGES[k], HB_SEAT);
      let along_leaf = dot(q, turn);
      // (A little thicker than drawn, for the grid's cells to close.)
      flaps = min(flaps, max(max(-along_leaf, along_leaf - HB_LEAF.x), abs(q.y * turn.x - q.x * turn.y + 0.5 * HB_LEAF.y) - 0.5 * HB_LEAF.y - 0.012));
    }
    return min(min(piston, nose), flaps);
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
  if (BOOST == 2u && aside(p)) { return metal_at(p) < 0.0; }
  // Hollow behind its crown, open toward the crankcase.
  if (HOT_BULB) { return abs(p.y) < HB_HALF && p.x > now.crown && p.x < now.crown + HB_LONG && (p.x < now.crown + HB_CROWN || abs(p.y) > HB_HALF - HB_SKIRT); }
  return abs(p.x) < HALF && p.y < now.crown - bowl_at(abs(p.x));
}
@compute @workgroup_size(8, 8) fn shape(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) {
  let id = tile_of(0u, tile.x) + cell.xy;
  let i = spot(id);
  let low = place_of(vec2f(id));
  var open = vec3f(grid[STILL + i], grid[STILL + CELLS + i], grid[STILL + 2u * CELLS + i]);
  // The Wankel's rotor is dear to ask: a cell's width from it, its middle answers for all of the cell.
  var off = 0.0;
  if (WANKEL && low.x >= WK_PLATE.x + 0.4 && !after_turbine(low) && any(open > vec3f(0.0))) { off = wk_rotor(low + 0.5 * CELL, now.crown); }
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
  if (BOOST == 2u) {
    let blows = aside(low);
    grid[MOVED + i] = select(0.0, grid[STILL + i] * rotor_moves(low + vec2f(0.0, 0.5 * CELL)).x, left && blows);
    grid[MOVED + CELLS + i] = select(0.0, grid[STILL + CELLS + i] * rotor_moves(low + vec2f(0.5 * CELL, 0.0)).y, below && blows);
  }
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
@compute @workgroup_size(8, 8) fn halve_0(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { halve(0u, tile_of(1u, tile.x) + cell.xy); }
@compute @workgroup_size(8, 8) fn halve_1(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { halve(1u, tile_of(2u, tile.x) + cell.xy); }
@compute @workgroup_size(8, 8) fn halve_2(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { halve(2u, tile_of(3u, tile.x) + cell.xy); }

// ---- How the cylinder's gas swells
/** dm/s that the piston takes along through a cell's lower face, by the part of it that it shuts. */
/** dm/s of the rotor's metal at a place: with the eccentric, and about its own middle at a third of the shaft. */
fn wk_moves(p: vec2f) -> vec2f {
  let from_ = p - wk_middle(now.crown);
  return now.rises * (WK_E * vec2f(-sin(now.crown), cos(now.crown)) + vec2f(-from_.y, from_.x) / 3.0);
}
fn swept(c: vec2u) -> f32 {
  if (HOT_BULB || c.y >= SIZE.y) { return 0.0; }
  if (WANKEL) { return grid[MOVED + CELLS + spot(c)]; }
  let i = spot(c);
  if (BOOST == 2u && aside(place_of(vec2f(c)))) { return grid[MOVED + CELLS + i]; }
  return select(0.0, grid[STILL + CELLS + i] * now.rises, in_piston(place_of(vec2f(c) + vec2f(0.5, 0.0))));
}
/** The same through its left face, where the piston lies on its side. */
fn swept_along(c: vec2u) -> f32 {
  if ((!HOT_BULB && !WANKEL && BOOST != 2u) || c.x >= SIZE.x) { return 0.0; }
  if (BOOST == 2u) { return select(0.0, grid[MOVED + spot(c)], aside(place_of(vec2f(c)))); }
  if (WANKEL) { return grid[MOVED + spot(c)]; }
  let i = spot(c);
  return select(0.0, grid[STILL + i] * now.rises, in_piston(place_of(vec2f(c) + vec2f(0.0, 0.5))));
}
fn in_chamber(p: vec2f) -> bool {
  if (WANKEL) { return wk_inside(p); }
  if (HOT_BULB) { return (abs(p.y) <= HB_HALF && p.x < now.crown && p.x > HB_HEAD) || distance(p, HOT_AT.xy) < HOT_R - 0.15 || (abs(p.y) < HB_NECK && p.x > HOT_AT.x && p.x <= HB_HEAD); }
  return abs(p.x) < HALF && (p.y < 0.0 || distance(p, vec2f(0.0, ROOF - BALL)) < BALL);
}
/** `wk_chamber` of a cell's middle, as `shape` left it. */
fn wk_at(i: u32) -> vec2f { return vec2f(grid[MOVED + 2u * CELLS + i], grid[MOVED + 3u * CELLS + i]); }
/** Of the pipes: 0 before the throttle, 1 behind it, 2 the exhaust, and a boosted engine's own. The two-stroke's: 0 its crankcase with the passage,
 * 1 its intake, 2 its exhaust. */
fn pipe_at(p: vec2f) -> u32 {
  if (aside(p)) { return AIR_ROOM + select(1u, 0u, select(p.x > boosted.rotors.x, p.x < boosted.wheel_to && abs(p.y - boosted.turns_at.x) < boosted.turns_at.y, BOOST == 1u)); }
  if (after_turbine(p) && (abs(p.y - boosted.turns_at.x) < boosted.turns_at.z || p.x > boosted.turns_at.w)) { return AIR_ROOM + 2u; }
  if (HOT_BULB) { return select(select(0u, 1u, p.y > HB_AROUND + 0.1 && p.x > -1.0), 2u, in_exhaust(p)); }
  if (WANKEL) { return select(select(1u, 0u, p.x < WK_PLATE.x), 2u, wk_out(p)); }
  return select(select(1u, 0u, p.x < PLATE_AT), 2u, p.x > 0.0);
}
/** Of the two-stroke 4 is its bulb, up to where the neck opens into the cylinder. */
fn chamber_of(p: vec2f) -> u32 { return select(3u, 4u, HOT_BULB && p.x < HB_HEAD); }
/** Whether a room is one that burns. */
fn is_chamber(room: u32) -> bool { return room == 3u || (WANKEL && room > 3u && room < 6u) || (HOT_BULB && room == 4u); }
/** The room at a place, and the one of a cell. */
fn room_at(p: vec2f) -> u32 {
  if (WANKEL) {
    let at = wk_chamber(p, now.crown);
    if (at.x >= 0.0) { return 3u + u32(at.x); }
  } else if (in_chamber(p)) { return chamber_of(p); }
  return pipe_at(p);
}
fn room_of(i: u32, p: vec2f) -> u32 {
  if (WANKEL) {
    let at = wk_at(i);
    return select(pipe_at(p), 3u + u32(max(0.0, at.x)), at.x >= 0.0);
  }
  return select(pipe_at(p), chamber_of(p), in_chamber(p));
}
/** The share that a room's fire is to have had after this step; and whether it had any before it. */
fn fire_now(room: u32) -> f32 { return mix(now.had[room], asked.rooms[room].fire, f32(now.step) / asked.steps) * f32(asked.rooms[room].fire > 0.0); }
fn was_lit(room: u32) -> bool { return now.had[room] > 0.0 || now.step > 1u; }
/** Where a fire begins: at the plug, all along the diesel's jets from where air has come into them, and in the bulb low on
 * its hot wall, where its fuel lies. */
fn kindles(p: vec2f, room: u32) -> bool {
  if (DIESEL) {
    let q = vec2f(abs(p.x), p.y - NOZZLE);
    let s = dot(q, JET);
    return s > 0.1 && s < asked.jet.x && abs(q.x * JET.y - q.y * JET.x) < 0.012 + s * asked.jet.z;
  }
  // In its first step it takes what the run has burnt by then, the nearest first.
  return distance(p, KINDLES.xy) < max(KINDLES.z, select(0.8 * CELL * sqrt(fire_now(room) * now.free[room]), 0.0, was_lit(room)));
}
/** Of a cell's gas the share that the fire can get at in this step: it eats as far into its room as `reach`, from where it
 * is or begins. Burning happens at a fire's edge, so that is as much as it has of that (flame surface density). */
fn can_burn(c: vec2u, p: vec2f, room: u32) -> f32 {
  let told = asked.rooms[room].fire;
  if (told <= 0.0) { return 0.0; }
  let lit = was_lit(room);
  let own = select(0.0, grid[FIRE + CELLS + spot(c)], lit);
  if (own > 0.999) { return 0.0; }
  var most = select(0.0, 1.0, (!lit || told < 0.2 || (DIESEL && asked.jet.w > 0.0)) && kindles(p, room));
  for (var k = 0u; k < 8u && lit; k++) {
    let turn = (f32(k) + 0.5) * 0.7853982;
    let at = vec2f(c) + 0.5 + now.reach[room] * vec2f(cos(turn), sin(turn));
    if (any(at < vec2f(0.5)) || any(at > vec2f(SIZE) - 1.5)) { continue; }
    let j = spot(vec2u(at));
    if (grid[ROOM + j] <= 0.5 || room_of(j, place_of(floor(at) + 0.5)) != room) { continue; }
    most = max(most, between(FIRE + CELLS, at - 0.5));
  }
  return max(0.0, most - own);
}

// ---- The rooms: how each swells, and its burnt gas
/** What the metal takes out of a cell through its faces: the piston's or a rotor's, and what crank and rod have of them. */
fn pushed(c: vec2u) -> f32 {
  var out = swept(c + vec2u(0u, 1u)) - swept(c) + swept_along(c + vec2u(1u, 0u)) - swept_along(c);
  if (HOT_BULB && all(c + 1u < SIZE)) {
    let i = spot(c);
    let at = vec2f(c);
    out += grid[OPEN_X + i + 1u] * cranked(place_of(at + vec2f(1.0, 0.5))).x - grid[OPEN_X + i] * cranked(place_of(at + vec2f(0.0, 0.5))).x;
    out += grid[OPEN_Y + i + SIZE.x] * cranked(place_of(at + vec2f(0.5, 1.0))).y - grid[OPEN_Y + i] * cranked(place_of(at + vec2f(0.5, 0.0))).y;
  }
  return out;
}
/** A tile's sums: of each room the cells' room, the share the fire has had, what the metal takes and the burnt share; of each
 * what the fire can get at in this step, and the burnt gas that would make; then the petrol in the cylinder's air, and the
 * cells of each door. */
const SUMS = 2u * ROOMS + 3u;
struct Told { room: u32, door: u32, petrol: f32, free: f32, all: vec4f, fire: vec2f }
var<workgroup> told_: array<Told, 64>;
@compute @workgroup_size(8, 8) fn tally(@builtin(workgroup_id) at: vec3u, @builtin(local_invocation_id) id: vec3u, @builtin(local_invocation_index) own: u32) {
  let c = tile_of(0u, at.x) + id.xy;
  let i = spot(c);
  let p = place_of(vec2f(c) + 0.5);
  let room = grid[ROOM + i];
  var t = Told(room_of(i, p), door_at(p), 0.0, room, vec4f(room, 0.0, 0.0, room * grid[BURNT + CELLS + i]), vec2f(0.0));
  let had = select(0.0, grid[FIRE + CELLS + i], was_lit(t.room) || asked.rooms[t.room].fire <= 0.0);
  t.all.y = room * had;
  var burns = 0.0;
  // Of the cells that take part (`owe`): summed over those under the metal too, what it pushes would come to nothing.
  if (dot(round_(0u, c).open, vec4f(1.0)) > 1e-4) {
    t.all.z = pushed(c);
    if (room > 0.0) { burns = can_burn(c, p, t.room); }
  }
  // `owe` takes what is summed here.
  grid[DOES + i] = burns;
  t.fire = room * burns * vec2f(1.0, (1.0 - grid[BURNT + CELLS + i]) / max(1.0 - had, 1e-3));
  if (t.room == 3u) { t.petrol = room * grid[PETROL + i]; }
  told_[own] = t;
  workgroupBarrier();
  if (own >= SUMS) { return; }
  var sum = vec4f(0.0);
  for (var k = 0u; k < 64u; k++) {
    if (own < ROOMS) { if (told_[k].room == own) { sum += told_[k].all; } }
    else if (own < 2u * ROOMS) { if (told_[k].room == own - ROOMS) { sum += vec4f(told_[k].fire, 0.0, 0.0); } }
    else if (own == 2u * ROOMS) { sum.x += told_[k].petrol; }
    else if (told_[k].door / 4u == own - 2u * ROOMS - 1u) { sum[told_[k].door % 4u] += told_[k].free; }
  }
  let to = ROWS + 4u * (SUMS * at.x + own);
  for (var j = 0u; j < 4u; j++) { grid[to + j] = sum[j]; }
}
var<workgroup> sums_: array<array<vec4f, SUMS>, 32>;
/** All of a room swells as its pressure falls, and what burns in it swells besides by what then still makes it come out even
 * with what the metal takes and what leaves. The fire gets just so much as that it has had the run's share; and the share of
 * burnt gas in the room's cells is to be the run's by mass. */
@compute @workgroup_size(32) fn settle(@builtin(local_invocation_index) own: u32) {
  var all = array<vec4f, SUMS>();
  for (var tile = own; tile < asked.tiles; tile += 32u) {
    for (var k = 0u; k < SUMS; k++) {
      let at = ROWS + 4u * (SUMS * tile + k);
      all[k] += vec4f(grid[at], grid[at + 1u], grid[at + 2u], grid[at + 3u]);
    }
  }
  sums_[own] = all;
  workgroupBarrier();
  if (own != 0u) { return; }
  for (var n = 1u; n < 32u; n++) { for (var k = 0u; k < SUMS; k++) { all[k] += sums_[n][k]; } }
  for (var k = 0u; k < 8u; k++) { now.doors[k] = asked.doors[k / 4u][k % 4u] / max(all[2u * ROOMS + 1u + k / 4u][k % 4u], 1.0) / CELL / CELL; }
  now.mixed = all[2u * ROOMS].x / max(1.0, all[3].x);
  let seconds = asked.seconds / asked.steps;
  for (var k = 0u; k < ROOMS; k++) {
    let told = asked.rooms[k];
    let free = max(all[k].x, 1e-3);
    let had = all[k].y;
    let near_ = all[ROOMS + k].x;
    let mean = all[k].w / free;
    /** Cells a second by which the room has to swell. */
    var swells = (told.gives / CELL + all[k].z) / CELL;
    var thinner = now.thinner[k];
    if (asked.anew > 0.0 || thinner <= 0.0) { thinner = 1.0; }
    var burns = vec4f(0.0, 1.0, 0.0, select(1.0, 0.0, told.fire > 0.0 && !was_lit(k)));
    let fire = fire_now(k);
    var after = mean;
    var want = 0.0;
    if (told.fire > 0.0) {
      thinner = told.thin;
      want = fire + told.outside * (1.0 - fire);
      let needs = fire * free - had;
      if (needs >= 0.0) {
        // Faster than it can eat, the run's fire burns everywhere in the room at once.
        burns.x = min(1.5, needs / max(near_, 1e-3));
        burns.y = saturate(1.0 - (needs - burns.x * near_) / max(free - had - burns.x * near_, 1e-3));
      } else { burns.w = fire * free / had; }
      now.reach[k] = clamp(now.reach[k] * clamp(needs / max(near_, 1.0), 0.5, 4.0), 1.5, 16.0);
      after = 1.0 - (1.0 - mean - burns.x * all[ROOMS + k].y / free) * burns.y;
      // Set: no more room than the fire gains, or one of few cells would blow all others away.
      let heats = clamp(swells - told.swells * free, 0.0, max(0.0, told.fire - now.had[k]) * free / max(asked.seconds, 1e-4));
      if (near_ > 0.0) { burns.z = heats / near_; swells -= heats; }
    } else {
      // The fire out, the run's gas is one. The eye sees it mix, and only so fast.
      thinner = pow(thinner, exp(-seconds / MIXES));
      want = told.burnt / max(told.burnt + thinner * (1.0 - told.burnt), 1e-4);
      // What it left cools in the pipes.
      if (!is_chamber(k)) { burns.w = exp(-seconds / COOLS); }
    }
    if (f32(now.step) >= asked.steps) { now.had[k] = told.fire; }
    now.free[k] = free;
    now.thinner[k] = thinner;
    now.burns[k] = burns;
    // The picture changes to another of the run's cycles at once. A pipe's gas is seen to change no faster than it mixes.
    if (!is_chamber(k) && asked.anew <= 0.0) { want = clamp(want, mean - seconds / MIXES, mean + seconds / MIXES); }
    now.rooms[k] = vec4f(swells / max(1.0, free), mean, after, want);
  }
}
/** The share of burnt gas in a cell, moved on so that its room's mean comes to what it is to be. */
fn met(c: f32, mean: f32, want: f32) -> f32 {
  if (want < mean) { return c * want / max(mean, 1e-4); }
  return 1.0 - (1.0 - c) * (1.0 - want) / max(1.0 - mean, 1e-4);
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
/** Of the two-stroke: what crank and rod take along, dm/s, where they are: their speed by the share of the crankcase's depth
 * that they fill (set), and that share. As much gas has to make room before them and fills it behind; the rest passes
 * beside them, and they drag it along. */
const CRANK_FILLS = 0.7;
const ROD_FILLS = 0.25;
fn cranked(p: vec2f) -> vec3f {
  if (!HOT_BULB || asked.crank.w <= 0.0 || p.x < now.crown) { return vec3f(0.0); }
  let turn = mix(asked.crank.x, asked.crank.y, f32(now.step) / asked.steps);
  let u = vec2f(cos(turn), sin(turn));
  let q = vec2f(dot(p, u), abs(dot(p, vec2f(-u.y, u.x))));
  let arm = q.x >= 0.0 && ((q.x < HB_CRANK && q.y < mix(HB_WEB, HB_EYE, q.x / HB_CRANK)) || distance(q, vec2f(HB_CRANK, 0.0)) < HB_EYE);
  let weight = q.x < 0.0 && q.y < HB_WEB - 0.7 * q.x && length(q) < HB_WEIGHT;
  if (arm || weight) { return CRANK_FILLS * vec3f(asked.crank.z * vec2f(-p.y, p.x), 1.0); }
  // The rod, from the gudgeon pin, which goes with the piston, to the crank's.
  let pin = HB_CRANK * u;
  let small = vec2f(now.crown + HB_CRANK, 0.0);
  let rod = pin - small;
  let from_ = p - small;
  let along_ = saturate(dot(from_, rod) / dot(rod, rod));
  if (distance(from_, along_ * rod) > HB_ROD) { return vec3f(0.0); }
  let goes = vec2f(now.rises, 0.0);
  let differs = asked.crank.z * vec2f(-pin.y, pin.x) - goes;
  let swings = (rod.x * differs.y - rod.y * differs.x) / dot(rod, rod);
  return ROD_FILLS * vec3f(goes + swings * vec2f(-from_.y, from_.x), 1.0);
}
/** The gas beside crank and rod, dm/s as flow, after they dragged at it: a blunt body's drag, 1.2 by its speed through the
 * gas squared, on what its share of the depth leaves, over a length as of the counterweight (1.5 dm, set). */
fn dragged(flow: vec2f, p: vec2f, seconds: f32) -> vec2f {
  let metal = cranked(p);
  if (metal.z <= 0.0) { return flow; }
  let free = 1.0 - metal.z;
  let own = metal.xy / metal.z;
  let gas = flow / free;
  let goes = length(own - gas) * seconds * 0.5 * 1.2 * metal.z / free / 1.5;
  return free * mix(own, gas, 1.0 / (1.0 + goes));
}
@compute @workgroup_size(8, 8) fn carry(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) {
  let id = tile_of(0u, tile.x) + cell.xy;
  let c = id;
  let i = spot(c);
  let seconds = asked.seconds / asked.steps;
  if (asked.anew > 0.0) {
    grid[CARRIED + i] = 0.0;
    grid[CARRIED + CELLS + i] = 0.0;
    grid[PETROL + CELLS + i] = 0.0;
    let there = place_of(vec2f(c) + 0.5);
    grid[BURNT + CELLS + i] = asked.rooms[room_of(i, there)].burnt;
    grid[FIRE + CELLS + i] = 0.0;
    return;
  }
  let keeps = exp(-seconds / CALMS);
  let left = came_from(vec2f(c) + vec2f(0.0, 0.5), seconds);
  let below = came_from(vec2f(c) + vec2f(0.5, 0.0), seconds);
  grid[CARRIED + i] = keeps * eased_swing(smeared(SPEED, left - vec2f(0.0, 0.5), moved(left, seconds)), left);
  grid[CARRIED + CELLS + i] = keeps * eased_swing(smeared(SPEED + CELLS, below - vec2f(0.5, 0.0), moved(below, seconds)), below);
  if (HOT_BULB) {
    let a = vec2f(c) + vec2f(0.0, 0.5);
    let b = vec2f(c) + vec2f(0.5, 0.0);
    grid[CARRIED + i] = dragged(vec2f(grid[CARRIED + i], between(SPEED + CELLS, a - vec2f(0.5, 0.0))), place_of(a), seconds).x;
    grid[CARRIED + CELLS + i] = dragged(vec2f(between(SPEED, b - vec2f(0.0, 0.5)), grid[CARRIED + CELLS + i]), place_of(b), seconds).y;
  }
  if (DIESEL && asked.jet.w > 0.0) {
    let a = jet_at(place_of(vec2f(c) + vec2f(0.0, 0.5)));
    let b = jet_at(place_of(vec2f(c) + vec2f(0.5, 0.0)));
    grid[CARRIED + i] = mix(grid[CARRIED + i], a.x, a.z);
    grid[CARRIED + CELLS + i] = mix(grid[CARRIED + CELLS + i], b.y, b.z);
  }
  // The air's petrol goes along (in a diesel it is the fire's soot), what has burnt and what the fire has had. In a
  // four-stroke's cylinder whirls too small for the flat cut mix the petrol through, until it burns.
  let was = came_from(vec2f(c) + 0.5, seconds) - 0.5;
  let room = room_of(i, place_of(vec2f(c) + 0.5));
  let fire = asked.rooms[room].fire;
  var petrol = between(PETROL, was);
  if (room == 3u && !HOT_BULB && !WANKEL && fire <= 0.0) { petrol = mix(now.mixed, petrol, exp(-seconds / MIXES)); }
  if (grid[ROOM + i] > 0.0) {
    grid[PETROL + CELLS + i] = petrol;
    grid[BURNT + CELLS + i] = between(BURNT, was);
    grid[FIRE + CELLS + i] = between(FIRE, was);
    return;
  }
  // A cell that the metal covers holds what is beside it, for when it is free again.
  grid[PETROL + CELLS + i] = 0.0;
  let sides = array<vec2i, 4>(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1));
  var beside = vec3f(0.0);
  for (var k = 0u; k < 4u; k++) {
    let j = vec2i(c) + sides[k];
    if (face(ROOM, j.x, j.y) > 0.0) { beside += vec3f(face(BURNT, j.x, j.y), face(FIRE, j.x, j.y), 1.0); }
  }
  let holds = select(vec2f(grid[BURNT + i], grid[FIRE + i]), beside.xy / max(beside.z, 1.0), beside.z > 0.0);
  grid[BURNT + CELLS + i] = holds.x;
  grid[FIRE + CELLS + i] = holds.y;
}
/** What comes in from the room goes in evenly. */
fn enters(c: vec2u) -> f32 {
  // The Wankel's exhaust ends at the left edge too, above the middle.
  return select(0.0, asked.comes / asked.entry, !HOT_BULB && BOOST == 0u && grid[STILL + spot(c)] > 0.0 && (!WANKEL || place_of(vec2f(c) + 0.5).y < 0.0));
}
/** What a way, or a push, does to the balance of a cell. */
fn does(plane: u32, i: u32, c: vec2u) -> f32 {
  let own = grid[plane + i];
  var sum = -gives() * own;
  if (c.x > 0u) { sum += grid[OPEN_X + i] * (grid[plane + i - 1u] - own); }
  if (c.x + 1u < SIZE.x) { sum += grid[OPEN_X + i + 1u] * (grid[plane + i + 1u] - own); } else { sum -= grid[ROOM + i] * own; }
  if (c.y > 0u) { sum += grid[OPEN_Y + i] * (grid[plane + i - SIZE.x] - own); }
  if (c.y + 1u < SIZE.y) { sum += grid[OPEN_Y + i + SIZE.x] * (grid[plane + i + SIZE.x] - own); }
  return sum;
}
@compute @workgroup_size(8, 8) fn owe(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) {
  let id = tile_of(0u, tile.x) + cell.xy;
  let c = id;
  let i = spot(c);
  let p = place_of(vec2f(c) + 0.5);
  let room = room_of(i, p);
  let here = now.rooms[room];
  let burns = now.burns[room];
  let fires = asked.rooms[room].fire > 0.0;
  let nears = grid[DOES + i];
  let had = burns.w * grid[FIRE + CELLS + i];
  let fire = 1.0 - (1.0 - min(1.0, had + burns.x * nears)) * burns.y;
  /** Of what it had not had, what is still left. */
  let left = select((1.0 - fire) / max(1.0 - had, 1e-4), 1.0, fire <= had);
  var burnt = grid[BURNT + CELLS + i];
  // A four-stroke's cylinder and the Wankel's chambers mix through, as with the petrol, until they burn.
  if (is_chamber(room) && !HOT_BULB && !fires) { burnt = mix(here.y, burnt, exp(-asked.seconds / asked.steps / MIXES)); }
  grid[BURNT + i] = saturate(met(1.0 - (1.0 - burnt) * left, here.z, here.w));
  grid[FIRE + i] = fire;
  // For the picture: how much of it burns a second.
  grid[FIRE + CELLS + i] = (fire - had) / max(asked.seconds / asked.steps, 1e-3);
  grid[PETROL + i] = grid[PETROL + CELLS + i] * left;
  if (DIESEL && fires) { grid[PETROL + i] = asked.soot * fire; }
  grid[PUSH + i] = 0.0;
  // The mean of the strokes flows on as it did, so its push goes on from the last; else each step finds its own.
  let goes_on = asked.eye.y > 0.0 && asked.anew <= 0.0;
  if (!goes_on) { grid[SUM + i] = 0.0; }
  grid[WAY + i] = 0.0;
  if (c.x == 0u) { grid[CARRIED + i] = enters(c); }
  var out = 0.0;
  if (c.x + 1u < SIZE.x) { out += grid[OPEN_X + i + 1u] * grid[CARRIED + i + 1u]; } else { out += grid[ROOM + i] * grid[CARRIED + i]; }
  if (c.y + 1u < SIZE.y) { out += grid[OPEN_Y + i + SIZE.x] * grid[CARRIED + CELLS + i + SIZE.x]; }
  out -= grid[OPEN_X + i] * select(grid[CARRIED + i], enters(c), c.x == 0u) + grid[OPEN_Y + i] * grid[CARRIED + CELLS + i];
  out += pushed(c);
  out -= (here.x + burns.z * nears) * grid[ROOM + i] * CELL;
  let door = door_at(p);
  if (door < 8u) { out -= now.doors[door] * grid[ROOM + i] * CELL; }
  if (goes_on) { out -= does(SUM, i, c); }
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
fn smooth_(level: u32, odd: u32, tile: vec2u, id: vec2u) {
  let c = tile + vec2u(2u * id.x + ((id.y + odd) & 1u), id.y);
  let size = size_of(level);
  if (any(c >= size)) { return; }
  let i = LEVEL[level] + c.y * size.x + c.x;
  let r = round_(level, c);
  let open = dot(r.open, vec4f(1.0)) + gives();
  if (open > 1e-4) { grid[PUSH + i] = (dot(r.open, r.push_) - grid[OWES + i]) / open; }
}
fn left_over(level: u32, c: vec2u) -> f32 {
  let i = LEVEL[level] + c.y * size_of(level).x + c.x;
  let r = round_(level, c);
  return grid[OWES + i] - dot(r.open, r.push_ - grid[PUSH + i]) + gives() * grid[PUSH + i];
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
@compute @workgroup_size(4, 8) fn smooth_0_0(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { smooth_(0u, 0u, tile_of(0u, tile.x), cell.xy); }
@compute @workgroup_size(4, 8) fn smooth_0_1(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { smooth_(0u, 1u, tile_of(0u, tile.x), cell.xy); }
@compute @workgroup_size(4, 8) fn smooth_1_0(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { smooth_(1u, 0u, tile_of(1u, tile.x), cell.xy); }
@compute @workgroup_size(4, 8) fn smooth_1_1(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { smooth_(1u, 1u, tile_of(1u, tile.x), cell.xy); }
@compute @workgroup_size(4, 8) fn smooth_2_0(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { smooth_(2u, 0u, tile_of(2u, tile.x), cell.xy); }
@compute @workgroup_size(4, 8) fn smooth_2_1(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { smooth_(2u, 1u, tile_of(2u, tile.x), cell.xy); }
@compute @workgroup_size(8, 8) fn coarser_0(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { coarser(0u, tile_of(1u, tile.x) + cell.xy); }
@compute @workgroup_size(8, 8) fn coarser_1(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { coarser(1u, tile_of(2u, tile.x) + cell.xy); }
@compute @workgroup_size(8, 8) fn coarser_2(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { coarser(2u, tile_of(3u, tile.x) + cell.xy); }
@compute @workgroup_size(8, 8) fn finer_0(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { finer(0u, tile_of(0u, tile.x) + cell.xy); }
@compute @workgroup_size(8, 8) fn finer_1(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { finer(1u, tile_of(1u, tile.x) + cell.xy); }
@compute @workgroup_size(8, 8) fn finer_2(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) { finer(2u, tile_of(2u, tile.x) + cell.xy); }
/** The coarsest level in one go, of its cells those that have gas: half of them of each colour of the chessboard, so that none
 * waits. Of each `tiles` has from `coarse_at` on its place in the level and where its neighbours left, below, right and above are
 * held; HELD stands for none. */
const EACH = HELD / THREADS / 2u;
var<workgroup> held: array<f32, HELD + 1u>;
/** What does not change over the sweeps: where its neighbours are held, its openings to them, all of them with the pipe's end,
 * and what it owes. */
struct Tied { i: u32, near_: vec4u, open: vec4f, all: f32, owes: f32 }
var<private> tied: array<Tied, 2u * EACH>;
@compute @workgroup_size(THREADS) fn coarsest(@builtin(local_invocation_index) own: u32) {
  let wide = size_of(3u).x;
  for (var m = 0u; m < 2u * EACH; m++) {
    let at = asked.coarse_at + 5u * (own + THREADS * m);
    let k = tiles[at];
    if (k == 0xffffffffu) { continue; }
    let i = LEVEL[3] + k;
    var t = Tied(i, vec4u(tiles[at + 1u], tiles[at + 2u], tiles[at + 3u], tiles[at + 4u]), vec4f(0.0), gives(), grid[OWES + i]);
    if (k % wide > 0u) { t.open.x = grid[OPEN_X + i]; }
    if (k >= wide) { t.open.y = grid[OPEN_Y + i]; }
    if (k % wide + 1u < wide) { t.open.z = grid[OPEN_X + i + 1u]; } else { t.all += grid[ROOM + i]; }
    if (k / wide + 1u < size_of(3u).y) { t.open.w = grid[OPEN_Y + i + wide]; }
    t.all += dot(t.open, vec4f(1.0));
    tied[m] = t;
  }
  workgroupBarrier();
  for (var n = 0u; n < SWEEPS; n++) {
    for (var m = (n & 1u) * EACH; m < ((n & 1u) + 1u) * EACH; m++) {
      let t = tied[m];
      if (t.all > 1e-4) {
        let sum = dot(t.open, vec4f(held[t.near_.x], held[t.near_.y], held[t.near_.z], held[t.near_.w])) - t.owes;
        held[own + THREADS * m] = mix(held[own + THREADS * m], sum / t.all, 1.8);
      }
    }
    workgroupBarrier();
  }
  for (var m = 0u; m < 2u * EACH; m++) { if (tied[m].all > 0.0) { grid[PUSH + tied[m].i] = held[own + THREADS * m]; } }
}
// The levels alone hardly get through a valve's narrow gap. So each round over them only proposes a way, straight to all ways
// before it, and the push goes along that as far as it helps (conjugate gradients).
var<workgroup> part: array<vec2f, 64>;
/** A tile's sum, and in `total` that of all tiles, each thread its share of them. */
fn summed(own: u32, value: vec2f) -> vec2f {
  part[own] = value;
  workgroupBarrier();
  var sum = vec2f(0.0);
  if (own == 0u) { for (var k = 0u; k < 64u; k++) { sum += part[k]; } }
  return sum;
}
@compute @workgroup_size(8, 8) fn weigh(@builtin(workgroup_id) at: vec3u, @builtin(local_invocation_id) id: vec3u, @builtin(local_invocation_index) own: u32) {
  let i = spot(tile_of(0u, at.x) + id.xy);
  let sum = summed(own, grid[PUSH + i] * vec2f(grid[OWES + i], grid[DOES + i]));
  if (own == 0u) { now.sums[at.x] = sum; }
}
fn total(own: u32) -> vec2f {
  var sum = vec2f(0.0);
  for (var k = own; k < asked.tiles; k += 64u) { sum += now.sums[k]; }
  return summed(own, sum);
}
@compute @workgroup_size(1) fn begin() { now.falls = 0.0; }
@compute @workgroup_size(64) fn turn_way(@builtin(local_invocation_index) own: u32) {
  let all = total(own);
  if (own != 0u) { return; }
  now.share = select(0.0, -now.share * all.y / now.falls, abs(now.falls) > 1e-12);
  now.falls = all.x;
}
@compute @workgroup_size(8, 8) fn head(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) {
  let id = tile_of(0u, tile.x) + cell.xy;
  let i = spot(id);
  grid[WAY + i] = grid[PUSH + i] + now.share * grid[WAY + i];
}
@compute @workgroup_size(8, 8) fn try_way(@builtin(workgroup_id) at: vec3u, @builtin(local_invocation_id) id: vec3u, @builtin(local_invocation_index) own: u32) {
  let c = tile_of(0u, at.x) + id.xy;
  let i = spot(c);
  let a = does(WAY, i, c);
  grid[DOES + i] = a;
  let sum = summed(own, vec2f(a * grid[WAY + i], 0.0));
  if (own == 0u) { now.sums[at.x] = sum; }
}
@compute @workgroup_size(64) fn how_far(@builtin(local_invocation_index) own: u32) {
  let does_ = total(own).x;
  if (own != 0u) { return; }
  now.share = select(0.0, now.falls / does_, abs(does_) > 1e-12);
}
@compute @workgroup_size(8, 8) fn go_way(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) {
  let id = tile_of(0u, tile.x) + cell.xy;
  let i = spot(id);
  grid[SUM + i] += now.share * grid[WAY + i];
  grid[OWES + i] -= now.share * grid[DOES + i];
  grid[PUSH + i] = 0.0;
}
@compute @workgroup_size(8, 8) fn drive(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) {
  let id = tile_of(0u, tile.x) + cell.xy;
  let c = id;
  let i = spot(c);
  let r = round_(0u, c);
  let own = grid[SUM + i];
  grid[SPEED + i] = select(select(swept_along(c), clamp(grid[CARRIED + i] - (own - grid[SUM + i - 1u]), -400.0, 400.0), r.open.x > 0.0), enters(c), c.x == 0u);
  grid[SPEED + CELLS + i] = select(swept(c), clamp(grid[CARRIED + CELLS + i] - (own - grid[SUM + i - SIZE.x]), -400.0, 400.0), r.open.z > 0.0);
}
/** Along a wall the gas slides: the faces in it take the speed beside them. */
@compute @workgroup_size(8, 8) fn slide(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) {
  let id = tile_of(0u, tile.x) + cell.xy;
  let c = id;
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
@compute @workgroup_size(8, 8) fn linger(@builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_id) cell: vec3u) {
  let id = tile_of(0u, tile.x) + cell.xy;
  let i = spot(id);
  let at = vec2f(id);
  let v = vec2f(trailed(speeds_at(SPEED, at + vec2f(0.0, 0.5))).x, trailed(speeds_at(SPEED, at + vec2f(0.5, 0.0))).y);
  let follows = select(1.0 - exp(-asked.seconds / asked.shutter), 1.0, asked.anew > 0.0);
  grid[TRAILS + i] = mix(grid[TRAILS + i], v.x, follows);
  grid[TRAILS + CELLS + i] = mix(grid[TRAILS + CELLS + i], v.y, follows);
  // For the picture (fields/petrol-haze.wgsl): how brightly what has burnt shines by its heat, how strongly it burns, the
  // burnt share and the density.
  let p = place_of(at + 0.5);
  let free = grid[ROOM + i] > 0.0;
  let room = room_of(i, p);
  let told = asked.rooms[room];
  var fire = vec2f(grid[FIRE + i], grid[FIRE + CELLS + i]);
  var heat = told.heat;
  if (room == 2u && asked.bang > 0.0 && p.x < HALF + 1.6 * (1.0 - asked.bang)) {
    // What was unburnt in the exhaust burns there: from the valve on the flame runs down the pipe.
    fire.x = 1.0;
    heat = 2300.0;
    grid[FIRE + i] = 1.0;
  }
  // Where strokes only flash by, a chamber's gas jumps from picture to picture and no fire can spread in it. Each place then
  // shows the mean of what the run has in the chambers that pass it; where metal is, the picture leaves it out.
  let flashes = asked.eye.y > 0.0 && is_chamber(room);
  let own = select(vec4f(fire.x, 1.0 - exp(-0.06 * fire.y), grid[BURNT + i], density_at(p)), vec4f(told.burnt, 0.0, told.burnt, told.dense), flashes);
  let shines = pow(saturate((heat - 900.0) / 1500.0), 2.0) * own.x;
  let seen = select(vec4f(0.0), vec4f(shines, own.yzw), free || flashes);
  let eyes = select(1.0 - exp(-asked.seconds / asked.eye.x), 1.0, asked.anew > 0.0);
  let eased = select(vec4f(eyes, eyes, 1.0, 1.0), vec4f(eyes), flashes);
  for (var k = 0u; k < 4u; k++) { grid[SEEN + 4u * i + k] = mix(grid[SEEN + 4u * i + k], seen[k], eased[k]); }
}

// ---- The dots: the same gas all the way. They come where there are too few for its density, and leave with the exhaust.
const CROWD_WIDE = SIZE.x / 4u;
const CROWD_HIGH = SIZE.y / 4u;
fn crowd_at(p: vec2f) -> u32 {
  let c = vec2u(clamp(cells_at(p) / 4.0, vec2f(0.0), vec2f(f32(CROWD_WIDE) - 1.0, f32(CROWD_HIGH) - 1.0)));
  return c.y * CROWD_WIDE + c.x;
}
/** The gas's density over the air's: what has just burnt is thinner than the rest of its room. */
fn density_at(p: vec2f) -> f32 {
  let room = room_at(p);
  let burnt = between(BURNT, cells_at(p) - 0.5);
  let thin = now.thinner[room];
  let own = mix(1.0, thin, burnt) / mix(1.0, thin, now.rooms[room].w);
  // The two pipes of a four-stroke and of the Wankel join at the throttle.
  if (HOT_BULB || room >= 2u) { return own * asked.rooms[room].dense; }
  let plate = select(PLATE_AT, WK_PLATE.x, WANKEL);
  return own * mix(asked.rooms[0].dense, asked.rooms[1].dense, smoothstep(plate - 0.14, plate + 0.14, p.x));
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
  // Beside crank and rod there is less room for the same flow.
  let half_ = p + 0.5 * seconds * shown(speeds_at(SPEED, cells_at(p)) / (1.0 - cranked(p).z));
  return p + seconds * shown(speeds_at(SPEED, cells_at(half_)) / (1.0 - cranked(half_).z));
}
/** Whether a dot there is one of the burnt gas: as many are as the gas there is, each by a chance of its own. */
fn burnt_at(p: vec2f, i: u32) -> bool { return hash(i + 7919u) < between(BURNT, cells_at(p) - 0.5); }
/** K of burnt gas there: what the fire has had is as hot as the run says, what was left of the last is not. */
fn heat_at(p: vec2f) -> f32 {
  let at = cells_at(p) - 0.5;
  return mix(700.0, asked.rooms[room_at(p)].heat, saturate(between(FIRE, at) / max(between(BURNT, at), 1e-3)));
}
/** The share of its whole way that an injector's drop has made after this share of its time: even until the jet breaks up, then
 * slower and slower (Hiroyasu and Arai). Of the diesel only what flies off the tips is drawn so. */
fn flown(share: f32) -> f32 {
  return select(select(sqrt(share), share / sqrt(0.2), share < 0.2), share, DIESEL);
}
/** The way that an injector's drop at `p` makes between two ages: its own, and with the gas. A petrol drop of 15 µm has lost
 * its own swing after a tenth of its time (Stokes' drag), and from then on the gas has it. `goes` is its time, `petrol` its
 * age when it met metal. */
fn flies(d: Dot, p: vec2f, from_: f32, to: f32) -> vec2f {
  let a = clamp(from_, 0.0, d.petrol);
  let b = clamp(to, 0.0, d.petrol);
  let own = d.speed * d.goes * (flown(b / d.goes) - flown(a / d.goes));
  if (DIESEL) { return own; }
  return own + (b - a) * (1.0 - exp(-5.0 * (a + b) / d.goes)) * shown(speeds_at(SPEED, cells_at(p)));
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
        d.petrol = d.goes;
        d.at = from_ + flies(d, from_, 0.0, d.heat);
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
        let tile = tile_of(0u, min(asked.tiles - 1u, u32(hash(n + 20u + k) * f32(asked.tiles))));
        let p = place_of(vec2f(tile) + 8.0 * vec2f(hash(n + 2u * k), hash(n + 2u * k + 1u)));
        if (into(p) > -0.004) { continue; }
        let much = select(crowded(p), hash(n + 9u), anew);
        if (much < least) { least = much; d.at = p; }
      }
      let comes = select((LEAST - least) * COMES * seconds, asked.fill, anew);
      if (least > 1e8 || hash(n + 14u) >= comes) { dots[i].state = 0u; return; }
      d.state = select(1u, 2u, burnt_at(d.at, i));
      d.heat = select(300.0, heat_at(d.at), d.state == 2u);
      d.there = f32(anew);
    }
  } else if (drop && (DIRECT || DIESEL)) {
    // It is seen as long as the eye adds up, also once it has dried or met metal.
    let was = min(d.heat, d.petrol);
    d.heat += seconds;
    let to = d.at + flies(d, d.at, was, d.heat);
    if (into(to) > 0.0 && d.heat > seconds) { d.petrol = was; } else { d.at = to; }
    d.there = saturate(1.0 - (d.heat - d.petrol) / asked.shutter);
    if (d.there <= 0.0) { dots[i].state = 0u; return; }
    // While it flies it evaporates into the gas.
    let c = vec2u(clamp(cells_at(d.at), vec2f(2.0), vec2f(SIZE) - 3.0));
    let gives = max(0.0, min(d.heat, d.petrol) - was) / d.goes * DRIES;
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
    if (between(FIRE, cells_at(d.at) - 0.5) > 0.5) { d.heat = 0.0; }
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
    let most = select(6.0, 8.0, in_exhaust(d.at) && !in_chamber(d.at));
    if (hash(n) < 5.0 * seconds * max(0.0, much - most)) { d.goes = 1.0; }
    if (into(d.at) > 0.003) { d.goes = 1.0; }
    d.there = saturate(d.there + seconds / FADES * select(1.0, -1.0, d.goes > 0.0));
    if (in_exhaust(d.at) && !in_chamber(d.at) && asked.bang > 0.0 && d.at.x < HALF + 1.6 * (1.0 - asked.bang)) {
      // From the valve on, where the hot gas meets it, the flame runs down the pipe.
      d.state = 2u;
      d.heat = 2300.0;
    } else if (burnt_at(d.at, i)) {
      // In the cylinder it is as hot as the gas there; out of it it cools on the pipe.
      if (in_chamber(d.at) || d.state != 2u) { d.heat = heat_at(d.at); }
      if (!in_chamber(d.at)) {
        d.heat += (min(asked.rooms[2].heat, d.heat) - 250.0 * select(d.at.x, 0.0, HOT_BULB || WANKEL) - d.heat) * (1.0 - exp(-seconds / 0.6));
        d.heat = max(d.heat, 500.0);
      }
      d.state = 2u;
    } else {
      d.state = 1u;
    }
    d.petrol = between(PETROL, cells_at(d.at) - 0.5);
    let ends = cells_at(d.at);
    let door = door_at(d.at);
    if (BOOST > 0u && door < 8u && hash(n + 30u) < -now.doors[door] * seconds) {
      // Gone through a door; round a scroll it comes back at the next.
      if (door != 3u && door != 5u) { dots[i].state = 0u; return; }
      let back = boosted.door[door + 1u];
      d.at = put_out(mix(back.xy, back.zw, vec2f(hash(n + 31u), hash(n + 32u))), 0.5 * (back.xy + back.zw));
      d.there = 0.0001;
    }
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
    if (i >= GASES && (DIRECT || DIESEL)) { let age = dots[i].heat - f32(k) * asked.shutter / f32(TRAIL); p -= flies(dots[i], p, age - asked.shutter / f32(TRAIL), age); }
    else if (i >= GASES) { p = dots[i].at - min(f32(k + 1u) * 0.002, distance(dots[i].at, dots[i].from_) / max(length(dots[i].speed), 1e-3)) * dots[i].speed * f32(dots[i].state == 3u); }
    else {
      let to = step_on(p, -MARK, true);
      p = select(p, to, into(to) < 0.0);
    }
    dots[i].trail[k] = p;
  }
}
