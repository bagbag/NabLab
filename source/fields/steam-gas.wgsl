// The locomotive on the graphics chip, as in model/locomotive.ts and what it is made of, which say what it follows. A small
// step is one dispatch of `steam_step`. Most of its groups each take some columns of one of the two cylinders: what the
// gas there is like, then half a step, then what crosses every edge. One more group turns the crank, with the steam's push of
// the step before, and every SOAK steps does what changes slowly: metal, water, crew, fire, boiler, train, instruments. The
// others feel that a step later. The state goes to and fro between two buffers.
struct Side { // of one cylinder, in cells
  piston: f32, valve: f32, // where the piston's left side and the valve's hollow stand
  piston_to: f32, valve_to: f32, // and at the end of this step
  was: array<i32, 6>, // the end columns of the rooms as the cells are stored
  ends: array<i32, 6>, // and with the walls where they stand
}
struct Now {
  angle: f32, speed: f32, gear: f32, count: u32, // the crank at the end of this step
  impulse: f32, work: f32, pipe: f32, cocks: f32, // N s at the rail and J on the pistons since the last slow step; bar; how far open
  sides: array<Side, 2>,
  inlets: array<vec4f, 2>, // bar and density behind the throttle, and how far it is open
}
struct State {
  now: Now,
  walls: array<vec2f, 2 * BORE>, // bar on each row of the piston's left and right side
  mouths: array<f32, 2 * MOUTHS>, // what came in through the cells over the valve and in the exhaust since the last slow step
  cells: array<vec4f, 2 * CELLS>, // mass, momentum right and up, energy
}
struct Asked { // one's own hands, one bit in `mine` for each that is not the crew's, in this order and then the coal
  throttle: f32, lever: f32, brake: f32, sand: f32, drains: f32, damper: f32, blower: f32, injector: f32,
  whistle: f32, mine: u32, goes: u32, coal: f32,
}
@group(0) @binding(0) var<uniform> asked: Asked;
@group(0) @binding(1) var<storage, read> old: State;
@group(0) @binding(2) var<storage, read_write> next: State;
@group(0) @binding(3) var<storage, read_write> machine: Machine;
@group(0) @binding(4) var<storage, read_write> metal: array<f32>; // °C, LAYERS for each patch
@group(0) @binding(5) var<storage, read_write> film: array<vec2f>; // °C of the skin and kg/m² of water on it, by patch
@group(0) @binding(6) var<storage, read_write> takes: array<vec2f>; // the part of their mass and heat that a patch's cells lose; last what slips
@group(0) @binding(7) var<storage, read_write> puffs: array<vec4f>; // kg a second up the chimney, water with it, kg of fresh coal, place

const SPAN = WIDE + 4; // columns that a group looks at
struct Half { at: vec4f, across: vec4f, up: vec4f, } // density, speeds and bar half a step on, and their slopes
var<workgroup> kinds: array<i32, SPAN * ROWS>;
var<workgroup> wides: array<f32, SPAN * ROWS>;
// Density, speeds and bar. The group that turns the crank has no cells: there these are the sums that `gather` makes.
var<workgroup> gas: array<vec4f, SPAN * ROWS>;
const GATHERS = 15; // rows of sums, and sums a row: no more than there are cells, no fewer than patches
var<workgroup> halves: array<Half, SPAN * ROWS>;

// ---- The gear ----
fn lever_of(angle: f32) -> f32 {
  let across = CRANK * sin(angle);
  return across + across * CRANK * cos(angle) / sqrt(ROD * ROD - across * across);
}
fn lever_slope(angle: f32) -> f32 {
  let across = CRANK * sin(angle);
  let along = CRANK * cos(angle);
  let reach = sqrt(ROD * ROD - across * across);
  return along + (along * along - across * across) / reach + across * across * along * along / (reach * reach * reach);
}
/** Where the valve's hollow begins, in cells, by the gear's joints as `gearAt` has them. */
fn valve_at(angle: f32, lever: f32) -> f32 {
  let level = atan2(GEAR_DOWN, GEAR_FAR);
  let d = vec2f(GEAR_FAR - GEAR_THROWS * sin(angle - level), GEAR_DOWN - GEAR_TAIL - GEAR_THROWS * cos(angle - level));
  let far = length(d);
  let along = (GEAR_TAIL * GEAR_TAIL + far * far - GEAR_ROD * GEAR_ROD) / (2.0 * far);
  let aside = sqrt(GEAR_TAIL * GEAR_TAIL - along * along);
  let block = -lever * GEAR_REACH * (along * d.x + aside * d.y) / (far * GEAR_TAIL);
  let cross = (piston_at(angle) / STROKE - 0.5) * 24.0;
  return VALVE_REST + FINE * (block + (block - cross) * GEAR_UP);
}
fn piston_stands(angle: f32) -> f32 { return PISTON_REST + piston_at(angle) / CELL; }

// ---- Where the gas is ----
fn wall_right(last: i32, wall: f32) -> i32 {
  let room = wall - f32(last);
  if (room >= 2.0) { return last + 1; }
  if (room < 1.0) { return last - 1; }
  return last;
}
fn wall_left(first: i32, wall: f32) -> i32 {
  let room = f32(first + 1) - wall;
  if (room >= 2.0) { return first - 1; }
  if (room < 1.0) { return first + 1; }
  return first;
}
var<private> side: i32; // the cylinder
var<private> from_x: i32; // the first column that this group looks at
var<private> here: Side;
var<private> goes: vec2f; // cells a second of piston and valve
fn stand_in(s: i32, first: i32) {
  side = s;
  from_x = first;
  here = old.now.sides[s];
  goes = vec2f(here.piston_to - here.piston, here.valve_to - here.valve) / STEP;
}
fn is_exhaust(x: i32, y: i32) -> bool { return y >= BORE && y < SEAT && abs(f32(x) + 0.5 - MIDDLE) < 2.0 * FINE; }
fn is_port(x: i32, y: i32) -> bool {
  let far = abs(f32(x) + 0.5 - MIDDLE);
  return y >= PORT_FOOT && y < SEAT && far > PORT_NEAR && far < PORT_FAR;
}
/** 0 metal, 1 a passage, 2 and 3 the cylinder left and right of the piston, 4 and 6 the chest's ends, 5 the valve's hollow. */
fn region(x: i32, y: i32) -> i32 {
  if (x < 0 || y < 0 || x >= COLUMNS || y >= ROWS) { return 0; }
  if (y < BORE) {
    if (x >= FIRST0 && x <= here.ends[0]) { return 2; }
    if (x >= here.ends[1] && x <= LAST1) { return 3; }
  } else if (y >= SEAT && y < TOP) {
    if (x <= here.ends[2]) { return 4; }
    if (x >= here.ends[3] && x <= here.ends[4]) { return 5; }
    if (x >= here.ends[5]) { return 6; }
    return 0;
  }
  return i32(y >= TOP || is_exhaust(x, y) || is_port(x, y));
}
fn width(x: i32, r: i32) -> f32 {
  if (r == 2 && x == here.ends[0]) { return here.piston - f32(x); }
  if (r == 3 && x == here.ends[1]) { return f32(x + 1) - here.piston - THICK; }
  if (r == 4 && x == here.ends[2]) { return here.valve - LAND - f32(x); }
  if (r == 5) {
    var w = 1.0;
    if (x == here.ends[3]) { w = f32(x + 1) - here.valve; }
    if (x == here.ends[4]) { w = here.valve + HOLLOW - f32(x); }
    return w;
  }
  if (r == 6 && x == here.ends[5]) { return f32(x + 1) - here.valve - HOLLOW - LAND; }
  return 1.0;
}
fn share(r: i32) -> f32 { return select(1.0, BESIDE_ROD, r == 3); }
fn stored(x: i32, y: i32) -> vec4f { return old.cells[(side * ROWS + y) * COLUMNS + x]; }
/** What a cell of a room holds that ends at `last` where it ended at `was`, before a wall on the right. */
fn at_right(x: i32, y: i32, was: i32, last: i32, wall: f32) -> vec4f {
  if (last > was && x >= was) {
    let keeps = 1.0 / (wall - f32(was));
    return stored(was, y) * select(1.0 - keeps, keeps, x == was);
  }
  if (last < was && x == last) { return stored(x, y) + stored(was, y); }
  return stored(x, y);
}
fn at_left(x: i32, y: i32, was: i32, first: i32, wall: f32) -> vec4f {
  if (first < was && x <= was) {
    let keeps = 1.0 / (f32(was + 1) - wall);
    return stored(was, y) * select(1.0 - keeps, keeps, x == was);
  }
  if (first > was && x == first) { return stored(x, y) + stored(was, y); }
  return stored(x, y);
}
/** Mass, momentum and energy of a cell with gas in it, after what the metal and the leak took. */
fn held(x: i32, y: i32, r: i32) -> vec4f {
  var h: vec4f;
  if (r == 2) { h = at_right(x, y, here.was[0], here.ends[0], here.piston); }
  else if (r == 3) { h = at_left(x, y, here.was[1], here.ends[1], here.piston + THICK); }
  else if (r == 4) { h = at_right(x, y, here.was[2], here.ends[2], here.valve - LAND); }
  else if (r == 6) { h = at_left(x, y, here.was[5], here.ends[5], here.valve + HOLLOW + LAND); }
  else if (r == 5 && x < COLUMNS / 2) { h = at_left(x, y, here.was[3], here.ends[3], here.valve); }
  else if (r == 5) { h = at_right(x, y, here.was[4], here.ends[4], here.valve + HOLLOW); }
  else { h = stored(x, y); }
  if (old.now.count % SOAK != 1u) { return h; }
  let own = side * PATCHES;
  if (r == 4 || r == 6) {
    let lost = min(0.2, takes[2 * PATCHES + side].x * width(x, r) / h.x);
    let push = GAS * (h.w - 0.5 * dot(h.yz, h.yz) / h.x);
    return vec4f(h.xyz * (1.0 - lost), h.w - lost * (h.w + push));
  }
  var gone = vec2f(0.0);
  if (r == 2 || r == 3) {
    if (y == 0 || y == BORE - 1) { gone += takes[own + x]; }
    if (r == 2) {
      if (x == FIRST0) { gone += takes[own + COLUMNS]; }
      if (x == here.ends[0]) { gone += takes[own + COLUMNS + 1]; }
    } else {
      if (x == here.ends[1]) { gone += takes[own + COLUMNS + 2]; }
      if (x == LAST1) { gone += takes[own + COLUMNS + 3]; }
    }
  } else if (r == 1 && is_port(x, y)) {
    gone = takes[own + COLUMNS + select(5, 4, x < COLUMNS / 2)];
  }
  let moves = 0.5 * dot(h.yz, h.yz) / h.x;
  return vec4f(h.x * (1.0 - gone.x), h.yz * (1.0 - max(0.0, gone.x)), h.w - gone.y * (h.w - moves));
}
/** Density, speeds and pressure. */
fn like(h: vec4f, w: f32) -> vec4f {
  let mass = max(h.x, 1e-20);
  let v = h.yz / mass;
  return vec4f(mass / w, v, max(1e-3, GAS * (h.w - 0.5 * mass * dot(v, v)) / w));
}

// ---- A step of the gas ----
fn load(c: i32) {
  let x = from_x + c / ROWS;
  let y = c % ROWS;
  let r = region(x, y);
  kinds[c] = r;
  gas[c] = vec4f(0.0);
  if (r > 0) {
    let w = width(x, r);
    wides[c] = w;
    gas[c] = like(held(x, y, r), w);
  }
}
fn gentler(a: vec4f, b: vec4f) -> vec4f { return select(vec4f(0.0), select(b, a, abs(a) < abs(b)), a * b > vec4f(0.0)); }
fn halve(c: i32) {
  let x = from_x + c / ROWS;
  let y = c % ROWS;
  let r = kinds[c];
  if (r == 0) { return; }
  let w = wides[c];
  let g = gas[c];
  let speeds = wall_goes(x, r);
  var a = vec4f(0.0);
  var b = vec4f(0.0);
  if (kinds[c - ROWS] > 0) { a = g - gas[c - ROWS]; } else { a.y = 2.0 * (g.y - speeds.x); }
  if (kinds[c + ROWS] > 0) { b = gas[c + ROWS] - g; } else { b.y = 2.0 * (speeds.y - g.y); }
  let dx = gentler(a, b);
  a = vec4f(0.0);
  b = vec4f(0.0);
  if (y > 0 && kinds[c - 1] == r) { a = g - gas[c - 1]; } else { a.z = 2.0 * g.z; }
  if (y < ROWS - 1 && kinds[c + 1] == r) { b = gas[c + 1] - g; } else { b.z = -2.0 * g.z; }
  let dy = gentler(a, b);
  let spread = dx.y / w + dy.z;
  let on = g - 0.5 * STEP * vec4f(
    g.y * dx.x / w + g.z * dy.x + g.x * spread,
    (g.y * dx.y + dx.w / g.x) / w + g.z * dy.y,
    g.y * dx.z / w + g.z * dy.z + dy.w / g.x,
    g.y * dx.w / w + g.z * dy.w + GAMMA * g.w * spread);
  // Too steep for a slope.
  if (on.x <= abs(dx.x) + abs(dy.x) || on.w <= abs(dx.w) + abs(dy.w)) { halves[c] = Half(g, vec4f(0.0), vec4f(0.0)); }
  else { halves[c] = Half(on, dx, dy); }
}
/** How fast the walls left and right of a cell move, if it has any that do. */
fn wall_goes(x: i32, r: i32) -> vec2f {
  if (r == 2 && x == here.ends[0]) { return vec2f(0.0, goes.x); }
  if (r == 3 && x == here.ends[1]) { return vec2f(goes.x, 0.0); }
  if (r == 4 && x == here.ends[2]) { return vec2f(0.0, goes.y); }
  if (r == 6 && x == here.ends[5]) { return vec2f(goes.y, 0.0); }
  if (r == 5) { return goes.y * vec2f(f32(x == here.ends[3]), f32(x == here.ends[4])); }
  return vec2f(0.0);
}
/** What crosses an edge from one state into the other, u being the speed over it: HLLC. */
fn crosses(l: vec4f, r: vec4f) -> vec4f {
  let cl = sqrt(GAMMA * l.w / l.x);
  let cr = sqrt(GAMMA * r.w / r.x);
  let star = max(0.0, 0.5 * (l.w + r.w) - 0.125 * (r.y - l.y) * (l.x + r.x) * (cl + cr));
  let sl = l.y - cl * sqrt(1.0 + max(0.0, SHOCK * (star / l.w - 1.0)));
  let sr = r.y + cr * sqrt(1.0 + max(0.0, SHOCK * (star / r.w - 1.0)));
  let middle = (r.w - l.w + l.x * l.y * (sl - l.y) - r.x * r.y * (sr - r.y)) / (l.x * (sl - l.y) - r.x * (sr - r.y));
  let from_left = middle >= 0.0;
  let g = select(r, l, from_left);
  let s = select(sr, sl, from_left);
  let e = g.w / GAS + 0.5 * g.x * dot(g.yz, g.yz);
  var f = vec3f(g.x * g.y, g.x * g.y * g.y + g.w, (e + g.w) * g.y);
  if (select(sr > 0.0, sl < 0.0, from_left)) {
    let dense = g.x * (s - g.y) / (s - middle);
    f += s * vec3f(dense - g.x, dense * middle - g.x * g.y, dense * (e / g.x + (middle - g.y) * (middle + g.w / (g.x * (s - g.y)))) - e);
  }
  return vec4f(f.xy, f.x * g.z, f.z);
}
fn over_side(l: vec4f, r: vec4f) -> vec4f { return crosses(l, r); }
fn over_top(l: vec4f, r: vec4f) -> vec4f { return crosses(l.xzyw, r.xzyw).xzyw; }
/** The pressure on a wall that gas runs against at this speed, or away from. */
fn on_wall(g: vec4f, against: f32) -> f32 {
  if (against <= 0.0) {
    return g.w * pow(max(0.0, 1.0 + 0.5 * GAS * against / sqrt(GAMMA * g.w / g.x)), 2.0 * GAMMA / GAS);
  }
  let s = 0.5 * (GAMMA + 1.0) * g.x * against * against;
  return g.w + 0.5 * (s + sqrt(s * s + 4.0 * s * (g.w + GAS / (GAMMA + 1.0) * g.w)));
}
/** Mass through a hole a unit of area and time out of gas at rest. */
fn nozzle(density: f32, bar: f32, beyond: f32) -> f32 {
  let ratio = max(CHOKES, min(1.0, beyond / bar));
  return pow(ratio, 1.0 / GAMMA) * sqrt(2.0 * GAMMA / GAS * bar * density * (1.0 - pow(ratio, GAS / GAMMA)));
}
/** Mass and energy a second into a cell through a hole into a pipe with steam of this density and pressure. */
fn mouth(g: vec4f, area: f32, density: f32, bar: f32) -> vec4f {
  if (area <= 0.0) { return vec4f(0.0); }
  let inward = bar > g.w;
  let d = select(g.x, density, inward);
  let p = select(g.w, bar, inward);
  let gap = bar - g.w;
  // No more than halves the difference in a step.
  let most = 0.5 * abs(gap) * d / (GAMMA * p * STEP);
  let mass = sign(gap) * min(most, area * nozzle(d, p, p - abs(gap)));
  let v = select(g.yz, vec2f(0.0), inward);
  return mass * vec4f(1.0, v, GAMMA / GAS * p / d + 0.5 * dot(v, v));
}
fn steam_density(bar: f32) -> f32 { return pow(bar, 0.9375) / 1.694; }
/** The part of column x that a room between these walls lies over. */
fn overlap(x: i32, left: f32, right: f32) -> f32 { return min(right, f32(x + 1)) - max(left, f32(x)); }
fn end_left(r: i32) -> f32 {
  if (r == 4) { return 0.0; }
  return select(here.valve + HOLLOW + LAND, here.valve, r == 5);
}
fn end_right(r: i32) -> f32 {
  if (r == 6) { return f32(COLUMNS); }
  return select(here.valve - LAND, here.valve + HOLLOW, r == 5);
}
fn first_of(r: i32) -> i32 {
  if (r == 4) { return 0; }
  return select(here.ends[5], here.ends[3], r == 5);
}
fn last_of(r: i32) -> i32 {
  if (r == 6) { return COLUMNS - 1; }
  return select(here.ends[2], here.ends[4], r == 5);
}
fn advance(c: i32) {
  let x = from_x + c / ROWS;
  let y = c % ROWS;
  let r = kinds[c];
  let at = (side * ROWS + y) * COLUMNS + x;
  if (r == 0) {
    next.cells[at] = vec4f(0.0);
    return;
  }
  let w = wides[c];
  let g = halves[c];
  let speeds = wall_goes(x, r);
  var change = vec4f(0.0);
  let right = g.at + 0.5 * g.across;
  let left = g.at - 0.5 * g.across;
  let upper = g.at + 0.5 * g.up;
  let lower = g.at - 0.5 * g.up;
  if (kinds[c + ROWS] > 0) {
    let n = halves[c + ROWS];
    change -= over_side(right, n.at - 0.5 * n.across) / select(share(r), 1.0, kinds[c + ROWS] == r);
  } else {
    let p = on_wall(right, right.y - speeds.y);
    change -= vec4f(0.0, p, 0.0, p * speeds.y);
    if (r == 2 && x == here.ends[0]) { next.walls[side * BORE + y].x = p; }
  }
  if (kinds[c - ROWS] > 0) {
    let n = halves[c - ROWS];
    change += over_side(n.at + 0.5 * n.across, left) / select(share(r), 1.0, kinds[c - ROWS] == r);
  } else {
    let p = on_wall(left, speeds.x - left.y);
    change += vec4f(0.0, p, 0.0, p * speeds.x);
    if (r == 3 && x == here.ends[1]) { next.walls[side * BORE + y].y = p; }
  }
  if (y < ROWS - 1 && kinds[c + 1] == r) {
    let n = halves[c + 1];
    change -= over_top(upper, n.at - 0.5 * n.up) * w;
  } else { change.z -= on_wall(upper, upper.z) * w; }
  if (y > 0 && kinds[c - 1] == r) {
    let n = halves[c - 1];
    change += over_top(n.at + 0.5 * n.up, lower) * w;
  } else { change.z += on_wall(lower, -lower.z) * w; }
  // Where the valve's rooms slide over a port or under the chest's roof, the open part of the edge is no wall.
  if (r == 1 && (y == SEAT - 1 || y == TOP)) {
    for (var room = 4; room < 7; room++) {
      let area = overlap(x, end_left(room), end_right(room));
      if (area <= 0.0 || (y == TOP && room == 5)) { continue; }
      let n = halves[c + (clamp(x, first_of(room), last_of(room)) - x) * ROWS + select(1, -1, y == TOP)];
      if (y == TOP) {
        change += over_top(n.at + 0.5 * n.up, lower) * area;
        change.z -= on_wall(lower, -lower.z) * area;
      } else {
        change -= over_top(upper, n.at - 0.5 * n.up) * area;
        change.z += on_wall(upper, upper.z) * area;
      }
    }
  }
  if (r > 3 && (y == SEAT || (y == TOP - 1 && r != 5))) {
    for (var k = -1; k < 2; k++) {
      let other = x + k;
      if (other < 0 || other >= COLUMNS || clamp(other, first_of(r), last_of(r)) != x) { continue; }
      let area = overlap(other, end_left(r), end_right(r));
      if (area <= 0.0) { continue; }
      if (y == SEAT && kinds[c + k * ROWS - 1] == 1) {
        let n = halves[c + k * ROWS - 1];
        change += over_top(n.at + 0.5 * n.up, lower) * area;
        change.z -= on_wall(lower, -lower.z) * area;
      }
      if (y == TOP - 1) {
        let n = halves[c + k * ROWS + 1];
        change -= over_top(upper, n.at - 0.5 * n.up) * area;
        change.z += on_wall(upper, upper.z) * area;
      }
    }
  }
  if (r == 1 && !is_port(x, y)) {
    let inlet = old.now.inlets[side];
    var came: vec4f;
    var k = (y - BORE) * COLUMNS + x;
    if (y >= TOP) {
      came = mouth(gas[c], inlet.z * INLET, inlet.y, inlet.x);
      k -= (TOP - SEAT) * COLUMNS;
    } else { came = mouth(gas[c], OUTLET, steam_density(old.now.pipe) * HEAVY, old.now.pipe); }
    change += came;
    k += side * MOUTHS;
    next.mouths[k] = select(old.mouths[k], 0.0, is_slow()) + came.x;
  }
  if (y == 0 && (x == FIRST0 || x == LAST1)) { change += mouth(gas[c], old.now.cocks, steam_density(AIR) * HEAVY, AIR); }
  next.cells[at] = held(x, y, r) + STEP * change;
}
fn is_slow() -> bool { return old.now.count % SOAK == 0u && old.now.count > 0u; }

@compute @workgroup_size(SIZE)
fn steam_step(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
  let g = i32(group.x);
  let moves_gas = g < 2 * COLUMNS / WIDE;
  if (moves_gas) {
    stand_in(g / (COLUMNS / WIDE), g % (COLUMNS / WIDE) * WIDE - 2);
    for (var c = i32(i); c < SPAN * ROWS; c += SIZE) { load(c); }
  } else if (is_slow()) {
    for (var k = i32(i); k < GATHERS * GATHERS; k += SIZE) { gather(k); }
  }
  workgroupBarrier();
  if (moves_gas) {
    stand_in(g / (COLUMNS / WIDE), g % (COLUMNS / WIDE) * WIDE - 2);
    for (var c = ROWS + i32(i); c < (SPAN - 1) * ROWS; c += SIZE) { halve(c); }
  } else if (i32(i) < GATHERS) {
    let row = GATHERS * i32(i);
    for (var k = 1; k < GATHERS; k++) { gas[row] += gas[row + k]; }
  }
  workgroupBarrier();
  if (moves_gas) {
    stand_in(g / (COLUMNS / WIDE), g % (COLUMNS / WIDE) * WIDE - 2);
    for (var c = 2 * ROWS + i32(i); c < (SPAN - 2) * ROWS; c += SIZE) { advance(c); }
  } else if (i == 0u) {
    if (is_slow()) { tend(); }
    turn();
  }
}

// ---- The crank ----
/** N along the rail for every newton on the driven wheels, while their rims run `slip` m/s faster than the train: `gripAt`. */
fn grip_at(slip: f32, speed: f32, sand: f32) -> f32 {
  let w = abs(slip);
  let e0 = w / max(GRIP_SLOW, abs(speed));
  let rubs = vec2f(DEW_MOST, SAND_MOST) * ((1.0 - vec2f(DEW_FALLS, SAND_FALLS)) * exp(-GRIP_BY * w) + vec2f(DEW_FALLS, SAND_FALLS));
  let e = GRIP_STEEP / rubs * e0;
  let firm = GRIP_FIRM * e;
  let grips = 2.0 / PI * rubs * (firm / (1.0 + firm * firm) + atan(GRIP_SLIDES * e));
  return sign(slip) * mix(grips.x, grips.y, sand);
}
fn turn() {
  let now = old.now;
  var to = now;
  let slow = is_slow();
  let slip = now.speed * WHEEL - machine.speed;
  let grips = DRIVEN * grip_at(slip, machine.speed, machine.sand);
  var forces = vec2f(0.0);
  for (var y = 0; y < BORE; y++) {
    forces += vec2f(old.walls[y].x - old.walls[y].y * BESIDE_ROD, old.walls[BORE + y].x - old.walls[BORE + y].y * BESIDE_ROD);
  }
  forces = forces * NEWTON - AIR_ON_ROD;
  var inertia = INERTIA;
  var drive = -grips * WHEEL;
  var holds = BEARINGS + machine.brake * BLOCKS;
  var works = 0.0;
  for (var k = 0; k < 2; k++) {
    let angle = now.angle + f32(k) * ROUND / 4.0;
    let lever = lever_of(angle);
    inertia += SLIDES * lever * lever;
    drive += forces[k] * lever - SLIDES * lever * lever_slope(angle) * now.speed * now.speed;
    holds += RINGS * abs(lever);
    works += forces[k] * lever * now.speed * STEP;
  }
  if (now.speed == 0.0) {
    if (abs(drive) > STICKS * holds) { to.speed = (drive - sign(drive) * holds) / inertia * STEP; }
  } else {
    to.speed = now.speed + (drive - sign(now.speed) * holds) / inertia * STEP;
    // Friction stops metal, it never turns it back.
    if (to.speed * now.speed <= 0.0) { to.speed = 0.0; }
  }
  to.angle = now.angle + to.speed * STEP;
  to.angle -= ROUND * floor(to.angle / ROUND);
  to.gear = now.gear + clamp(machine.lever - now.gear, -2.0 * STEP, 2.0 * STEP);
  to.count = now.count + 1u;
  to.impulse = select(now.impulse, 0.0, slow) + grips * STEP;
  to.work = select(now.work, 0.0, slow) + works;
  to.pipe = machine.pipe;
  to.cocks = machine.drains * COCKS;
  for (var k = 0; k < 2; k++) {
    let was = now.sides[k];
    var s = was;
    let angle = to.angle + f32(k) * ROUND / 4.0;
    s.piston = was.piston_to;
    s.valve = was.valve_to;
    s.piston_to = piston_stands(angle);
    s.valve_to = valve_at(angle, to.gear);
    s.was = was.ends;
    s.ends[0] = wall_right(was.ends[0], s.piston);
    s.ends[1] = wall_left(was.ends[1], s.piston + THICK);
    s.ends[2] = wall_right(was.ends[2], s.valve - LAND);
    s.ends[3] = wall_left(was.ends[3], s.valve);
    s.ends[4] = wall_right(was.ends[4], s.valve + HOLLOW);
    s.ends[5] = wall_left(was.ends[5], s.valve + HOLLOW + LAND);
    to.sides[k] = s;
    if (slow || now.count == 0u) {
      // With the throttle shut the pistons would empty the chest: a small valve lets outside air in, here as steam.
      let snifts = machine.throttle < 0.02 && chest_of(k) < AIR;
      let bar = select(machine.bar, AIR, snifts);
      to.inlets[k] = vec4f(bar, steam_density(bar) * HEAVY, select(machine.throttle, 1.0, snifts), 0.0);
    }
  }
  next.now = to;
}
fn chest_of(k: i32) -> f32 { return like(old.cells[(k * ROWS + SEAT) * COLUMNS], 1.0).w; }

// ---- What changes slowly ----
fn steam_heat(bar: f32) -> f32 { return 2.676e6 + 4.55e4 * log(bar / 1.013); }
/** A cell of a patch: how many it has, and the k-th of them. */
fn patch_size(patch_: i32) -> i32 {
  if (patch_ < COLUMNS) { return select(0, 2, region(patch_, 0) > 1); }
  return select(PORT_CELLS, BORE, patch_ < COLUMNS + 4);
}
fn patch_cell(patch_: i32, k: i32) -> vec2i {
  if (patch_ < COLUMNS) { return vec2i(patch_, k * (BORE - 1)); }
  if (patch_ == COLUMNS) { return vec2i(FIRST0, k); }
  if (patch_ == COLUMNS + 1) { return vec2i(here.ends[0], k); }
  if (patch_ == COLUMNS + 2) { return vec2i(here.ends[1], k); }
  if (patch_ == COLUMNS + 3) { return vec2i(LAST1, k); }
  let across = PORT_CELLS / (SEAT - PORT_FOOT);
  return vec2i(select(PORT_RIGHT, PORT_LEFT, patch_ == COLUMNS + 4) + k % across, PORT_FOOT + k / across);
}
fn soak(patch_: i32) {
  let count = patch_size(patch_);
  let own = side * PATCHES + patch_;
  let top = own * LAYERS;
  var heat = 0.0;
  takes[own] = vec2f(0.0);
  if (count > 0) {
    var bar = 0.0;
    var dense = 0.0;
    var fast = 0.0;
    var mass = 0.0;
    var warmth = 0.0;
    var wide = 1.0;
    for (var k = 0; k < count; k++) {
      let at = patch_cell(patch_, k);
      let r = region(at.x, at.y);
      wide = width(at.x, r);
      let h = held(at.x, at.y, r);
      let g = like(h, wide);
      bar += g.w / f32(count);
      dense += g.x / HEAVY / f32(count);
      fast += length(g.yz) * CELL / f32(count);
      mass += h.x / HEAVY * VOLUME * share(r);
      warmth += g.w / GAS * wide * JOULE * share(r);
    }
    var metres = AREA;
    if (patch_ < COLUMNS) { metres = BARREL * wide; } else if (patch_ > COLUMNS + 3) { metres = PORT_WALLS; }
    let skin = metal[top];
    let has = warmth / mass;
    let gives = steam_heat(bar) - bar * 1e5 / steam_density(bar) - 4200.0 * skin;
    let warmer = boiling_at(bar) - skin;
    let turns = min(0.2 * mass / metres, max(-film[own].y, WETS * warmer * SLOW / gives));
    let across = select(PORT_WIDE, BORE_WIDE, patch_ < COLUMNS + 4);
    let brushes = 0.023 * pow(dense * fast * across / TOUGH, 0.8) * (CONDUCTS_STEAM / across) * warmer * SLOW;
    film[own].y += turns;
    heat = turns * gives + brushes;
    takes[own] = vec2f(turns * metres / mass, (turns * has + brushes) * metres / warmth);
    // Water that came with the steam lies on covers, piston and ports; what stands there too deep is blown out, or all of it through open cocks.
    if (patch_ >= COLUMNS) {
      let water = film[own].y + machine.carried / 12.0 / metres;
      let leaves = min(water, (3.0 * max(0.0, water - 0.5) + 2.0 * machine.drains * water) * SLOW);
      film[own].y = water - leaves;
      gas[own].z = leaves * metres;
    }
  }
  var thick = LAYER;
  for (var k = 0; k < LAYERS; k++) {
    var on = LAGGING * (metal[top + k] - 20.0) * SLOW;
    if (k < LAYERS - 1) { on = CONDUCTS * (metal[top + k] - metal[top + k + 1]) / (1.25 * thick) * SLOW; }
    metal[top + k] += (heat - on) / (thick * HOLDS);
    heat = on;
    thick *= 1.5;
  }
  film[own].x = metal[top];
}
/** Of the sums: kg that came in and went out through the mouths, kg of water blown out. */
fn gather(k: i32) {
  gas[k] = vec4f(0.0);
  if (k < 2 * PATCHES) {
    stand_in(k / PATCHES, 0);
    soak(k % PATCHES);
  }
  for (var at = k; at < 2 * MOUTHS; at += GATHERS * GATHERS) {
    let came = old.mouths[at] * STEP * VOLUME / HEAVY;
    if (at % MOUTHS < (SEAT - BORE) * COLUMNS) { gas[k].y -= came; } else { gas[k].x += came; }
  }
}
/** The value with this added. So little at a time would be lost in 32 bits: it waits until it counts. */
fn grow(k: i32, value: f32, adds: f32) -> f32 {
  let rest = machine.rests[k] + adds;
  let counts = abs(rest) > 1e-4 * abs(value);
  machine.rests[k] = select(rest, 0.0, counts);
  return value + select(0.0, rest, counts);
}
fn hand(k: u32, own: f32, crew: f32, holds: f32) -> f32 {
  return select(select(holds, crew, asked.goes > 0u), own, ((asked.mine >> k) & 1u) == 1u);
}
/** The part of the way that something with this inertia, s, goes in a slow step. */
fn eases(seconds: f32) -> f32 { return SLOW / seconds; }

fn tend() {
  let now = old.now;
  var flow = vec4f(0.0);
  for (var k = 0; k < GATHERS; k++) { flow += gas[GATHERS * k]; }
  let slip = now.speed * WHEEL - machine.speed;
  machine.time += SLOW;
  let level = (machine.water - EMPTY) / (FULL - EMPTY);
  // ---- The crew: loco-crew.ts ----
  let ahead = slope_at(machine.place + 25.0);
  let climbs = machine.slope > CREW_CLIMBS || ahead > CREW_CLIMBS;
  let short = CREW_SPEED - machine.speed;
  let downhill = machine.slope < -CREW_CLIMBS && short < 0.6;
  machine.eased = select(max(0.0, machine.eased - SLOW / 2.0), 1.0, slip > 0.9);
  if (machine.feeding > 0.5) { machine.feeding = f32(level < 0.8 && (machine.bar > 11.2 || level < 0.45)); }
  else { machine.feeding = f32(level < 0.4 || (level < 0.7 && machine.bar > 12.1)); }
  let bar = machine.bar;
  machine.lever = hand(1u, asked.lever, clamp(0.45 + 0.35 * short + select(0.0, 0.12, climbs), 0.4, 1.0), machine.lever);
  machine.throttle = hand(0u, asked.throttle, select(clamp(short + 0.3, 0.0, 0.6) * (1.0 - 0.85 * machine.eased), 0.0, downhill), machine.throttle);
  machine.brake = hand(2u, asked.brake, clamp(-0.8 * short - 0.1, 0.0, 1.0), machine.brake);
  machine.sand = hand(3u, asked.sand, f32(machine.eased > 0.0), machine.sand);
  machine.drains = hand(4u, asked.drains, f32(machine.gone < 5.0 || machine.wet > 0.1), machine.drains);
  machine.damper = hand(5u, asked.damper, clamp((12.9 - bar) / 0.3, 0.0, 1.0), machine.damper);
  machine.blower = hand(6u, asked.blower, f32(machine.draught < 0.6 && bar < 12.1), machine.blower);
  machine.injector = hand(7u, asked.injector, machine.feeding, machine.injector);
  machine.whistle = hand(8u, asked.whistle, f32(machine.time <= CREW_CALLS), machine.whistle);
  machine.shovels = max(0.0, machine.shovels - SLOW);
  if (asked.goes > 0u && ((asked.mine >> 9u) & 1u) == 0u && machine.shovels == 0.0 && bar < 12.8
    && machine.bed + machine.fresh < select(32.0, 45.0, climbs)) {
    machine.shovels = 6.0;
    machine.fresh += SHOVEL;
    machine.thrown += SHOVEL;
  }
  // ---- Steam, and what slips under the moving valves from the chests straight into the exhaust pipe ----
  let steam = select(0.0, flow.x, machine.throttle > 0.0);
  machine.carried = min(2.0, max(0.0, level - 0.95) * 4.0) * steam;
  machine.wet += (flow.z / SLOW - machine.wet) * eases(0.3);
  machine.chest_bar = chest_of(0);
  var slipped = 0.0;
  for (var k = 0; k < 2; k++) {
    let v = now.sides[k].valve;
    let kg = min(1.0, abs(now.speed)) * SLIPS * max(0.0, chest_of(k) - machine.pipe) * SLOW;
    slipped += kg;
    takes[2 * PATCHES + k].x = kg * HEAVY / (VOLUME * (f32(COLUMNS) - HOLLOW - 2.0 * LAND) * f32(TOP - SEAT));
  }
  // ---- The exhaust pipe and the blast ----
  let over = max(0.0, machine.pipe - AIR) * 1e5;
  let dense = steam_density(machine.pipe);
  let jet = sqrt(2.0 * over / dense);
  let has = dense * PIPE + flow.y + slipped;
  let out = min(NOZZLE * dense * jet * SLOW, 0.5 * has);
  machine.puff = out / SLOW;
  machine.blast = machine.puff * jet;
  machine.pipe = max(AIR, pow(1.694 * (has - out) / PIPE, 16.0 / 15.0));
  // ---- The fire: loco-boiler.ts ----
  let boils = boiling_at(bar);
  let whole = 1.0 - exp(-machine.bed / COVERS);
  let air = DRAWS * (0.05 + 0.95 * machine.damper) * sqrt(CHIMNEY + (machine.blast + machine.blower * BLOWER) / SPREADS)
    / sqrt(1.0 + (machine.bed + machine.fresh) / CHOKES_AIR);
  let burns = air / COAL_AIR * whole * clamp((machine.fire - 500.0) / 300.0, 0.0, 1.0);
  let smoke = air + burns;
  let hot = (machine.fire + 273.0) / 1000.0;
  let cold = (boils + 273.0) / 1000.0;
  let radiant = 5.67e4 * 0.8 * GRATE * whole * (hot * hot * hot * hot - cold * cold * cold * cold);
  let tubes = smoke * 1150.0 * (machine.fire - boils) * (1.0 - exp(-TUBES * pow(smoke, 0.8) / (smoke * 1150.0)));
  let kindled = machine.fresh / KINDLES * SLOW;
  let holds = BRICKS + 1000.0 * (machine.bed + machine.fresh);
  let drowns = machine.plug * 0.4 * holds * max(0.0, machine.fire - 100.0);
  let warms = burns * COAL - smoke * 1150.0 * (machine.fire - 15.0) - radiant - drowns
    - kindled / SLOW * (1000.0 * (machine.fire - 15.0) - GIVES);
  machine.fire = max(boils, grow(0, machine.fire, warms * SLOW / holds));
  machine.fresh -= kindled;
  machine.bed = max(0.0, grow(1, machine.bed, kindled - burns * SLOW));
  machine.draught = air;
  machine.burns = burns;
  machine.burnt = grow(2, machine.burnt, burns * SLOW);
  // ---- The boiler ----
  let blows = bar > select(SAFETY, RESEATS, machine.safety > 0.0);
  machine.safety = select(0.0, BLOWS, blows);
  machine.feeds = select(0.0, machine.injector * INJECTS, bar > NEEDS);
  let leaves = steam + (machine.safety + machine.blower * BLOWER_TAKES + machine.whistle * WHISTLE * (bar - AIR)) * SLOW;
  let water = machine.carried + select(0.0, LEAKS * SLOW, machine.plug > 0.5 && bar > 1.02);
  let fed = machine.feeds * SLOW;
  let into = (max(0.0, radiant) + tubes) * SLOW;
  machine.warms = into / SLOW / 1000.0;
  let gone = leaves * (steam_heat(bar) - 4200.0 * boils) + fed * 4200.0 * (boils - FEED);
  let steep = (boiling_at(bar * 1.01) - boiling_at(bar * 0.99)) / (0.02 * bar);
  machine.bar = max(AIR, grow(3, bar, (into - gone) / (machine.water * 4400.0) / steep));
  machine.water = max(50.0, grow(4, machine.water, fed - leaves - water));
  if (level + slope_at(machine.place - AHEAD) * BEHIND / GLASS > 0.0 && machine.plug < 0.5) {
    machine.crown += (boils - machine.crown) * SLOW;
  } else {
    machine.crown += max(0.0, radiant) / GRATE / CROWN * SLOW;
    if (machine.crown > MELTS) { machine.plug = 1.0; }
  }
  machine.level = (machine.water - EMPTY) / (FULL - EMPTY);
  machine.steam = grow(5, machine.steam, steam);
  machine.boiled = grow(6, machine.boiled, leaves + water);
  machine.fed = grow(7, machine.fed, fed);
  // ---- The train ----
  let speed = machine.speed;
  let rolls = ROLLS + MASS * ROLLS_FASTER * abs(speed) + AIR_DRAG * speed * speed;
  let free = speed + (now.impulse / SLOW / MASS - 9.81 * machine.slope) * SLOW;
  let most = (rolls + machine.brake * CARRIAGE_BLOCKS) / MASS * SLOW;
  // What only holds stops the train and never turns it round.
  machine.speed = sign(free) * max(0.0, abs(free) - most);
  machine.place = along(grow(8, machine.place, machine.speed * SLOW));
  machine.gone = grow(9, machine.gone, machine.speed * SLOW);
  if (machine.top_time == 0.0 && machine.gone >= TOP_AT) {
    machine.top_time = machine.time;
    machine.top_burnt = machine.burnt;
    machine.top_boiled = machine.boiled;
  }
  machine.slope = 0.0;
  for (var k = 0; k < VEHICLES; k++) { machine.slope += WEIGHS[k] / MASS * slope_at(machine.place - STANDS[k]); }
  measure(flow.x, steam, leaves + water);
}
/** The instruments: loco-gauges.ts. What beats with each stroke is a mean over about two seconds. */
fn measure(came: f32, steam: f32, water: f32) {
  let now = old.now;
  let near = now.sides[0];
  var bars = vec2f(0.0);
  for (var y = 0; y < BORE; y++) { bars += old.walls[y] / f32(BORE); }
  machine.left = bars.x;
  machine.right = bars.y;
  machine.indicator[u32(now.angle / ROUND * f32(MARKS)) % u32(MARKS)] = bars;
  let stroke = (near.piston - PISTON_REST) * CELL / STROKE;
  let travel = (near.valve - VALVE_REST) * CELL;
  let opens = 1000.0 * max(vec2f(0.0), vec2f(travel, -travel) - LAP);
  if (opens.x == 0.0 && machine.opens_left > 0.0) { machine.cut_left = stroke; }
  if (opens.y == 0.0 && machine.opens_right > 0.0) { machine.cut_right = 1.0 - stroke; }
  machine.opens_left = opens.x;
  machine.opens_right = opens.y;
  let calm = eases(2.0);
  machine.pull += (now.impulse / SLOW / 1000.0 - machine.pull) * calm;
  machine.indicated += (now.work / SLOW / 1000.0 - machine.indicated) * calm;
  machine.rail_power += (now.impulse / SLOW * machine.speed / 1000.0 - machine.rail_power) * calm;
  // While they hardly turn, the work says nothing of the push.
  if (abs(now.speed) > 0.3) { machine.push += (now.work / SLOW / 1000.0 / (now.speed * WHEEL) - machine.push) * eases(0.2); }
  machine.coal_use += (3600.0 * machine.burns - machine.coal_use) * calm;
  machine.steam_use += (3600.0 * steam / SLOW - machine.steam_use) * calm;
  machine.water_use += (3600.0 * water / SLOW - machine.water_use) * calm;
  // The cloud over the chimney remembers what left it, and where.
  machine.mark += SLOW;
  machine.puffed += machine.puff * SLOW;
  machine.soaked += machine.wet * SLOW;
  if (machine.mark >= PUFF_TIME) {
    machine.head = f32((u32(machine.head) + 1u) % u32(PUFFS));
    puffs[u32(machine.head)] = vec4f(machine.puffed / machine.mark, machine.soaked / machine.mark, machine.fresh, machine.place);
    machine.mark = 0.0;
    machine.puffed = 0.0;
    machine.soaked = 0.0;
  }
}

/** A shovel of coal from one's own hand. */
@compute @workgroup_size(1)
fn steam_act() {
  machine.fresh += asked.coal * SHOVEL;
  machine.thrown += asked.coal * SHOVEL;
}

// ---- Once a picture ----
@group(0) @binding(8) var<storage, read_write> seen: array<vec4f>; // the near cylinder: density, speeds and bar; no density where there is metal
@compute @workgroup_size(COLUMNS)
fn steam_show(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
  let x = i32(i);
  let y = i32(group.x);
  stand_in(0, 0);
  let r = region(x, y);
  var g = vec4f(0.0);
  if (r > 0) { g = like(held(x, y, r), width(x, r)); }
  seen[y * COLUMNS + x] = vec4f(g.x / HEAVY, g.yzw);
  if (i == 0u && group.x == 0u) { tell(); }
}
/** What the instruments show and nothing else needs. */
fn tell() {
  let now = old.now;
  let near = now.sides[0];
  machine.angle = now.angle;
  machine.turning = now.speed;
  machine.gear = now.gear;
  machine.piston = near.piston;
  machine.valve = near.valve;
  machine.height = height_at(machine.place);
  machine.travel = 1000.0 * (near.valve - VALVE_REST) * CELL;
  machine.boiler_celsius = boiling_at(machine.bar);
  machine.chest_celsius = boiling_at(machine.chest_bar);
  machine.slip = now.speed * WHEEL - machine.speed;
  machine.slip_part = 100.0 * machine.slip / max(0.1, abs(machine.speed));
  var most = 0.0;
  for (var k = 1; k < 41; k++) { most = max(most, grip_at(0.03 * f32(k), machine.speed, machine.sand)); }
  machine.limit = DRIVEN * most / 1000.0;
  machine.grip = abs(machine.pull) / machine.limit;
  machine.cocks = 0.0;
  for (var k = 0; k < 4; k++) {
    stand_in(k / 2, 0);
    let x = select(FIRST0, LAST1, k % 2 == 1);
    machine.cocks -= mouth(like(held(x, 0, 2 + k % 2), 1.0), now.cocks, steam_density(AIR) * HEAVY, AIR).x * VOLUME / HEAVY;
  }
  let heat = machine.coal_use / 3600.0 * COAL / 1000.0;
  machine.steam_rate = select(0.0, machine.steam_use / machine.indicated, machine.indicated > 1.0);
  machine.efficiency = select(0.0, max(0.0, machine.indicated / heat), heat > 1.0);
  machine.rail_efficiency = select(0.0, max(0.0, machine.rail_power / heat), heat > 1.0);
}

@group(0) @binding(9) var<storage, read_write> outputs: array<f32>;
@group(0) @binding(10) var<uniform> place: vec4u;
/** Bar at each node of the field, their rows from the top; 0 in the metal. */
@compute @workgroup_size(COLUMNS)
fn steam_publish(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
  let g = seen[(u32(ROWS) - 1u - group.x) * u32(COLUMNS) + i];
  outputs[place.x + group.x * u32(COLUMNS) + i] = select(0.0, g.w, g.x > 0.0);
}
