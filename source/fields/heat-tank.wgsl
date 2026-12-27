// The water in the heat pump's tank (runtime/heat-tank.ts lists the passes of a slice): a slice of real water between
// four walls, moved by what comes in and goes out and by its own weight, which follows its temperature. Speeds lie on
// the cells' sides and are carried back along the flow; the heat goes through the sides as what leaves one cell and
// enters the next, so none is lost. With a coil the
// machine's water stays in there: nothing hinders the water where the coil is, but its cells take the heat. Openings in the walls are SLOT cells high, and HIGH cells from the roof and the floor. Metres, seconds, °C; row 0 is the top. Composed after grid-common.wgsl and poisson-solve.wgsl.

struct Tank {
  shape: GridShape,
  dt: f32,
  warms: f32, // kelvin that the machine adds to what it draws
  machine: f32, // m/s through the machine's openings, and through the tap's
  tap: f32,
  cold: f32,
  carries: f32, // kJ that the tap's water carries in a slice for each kelvin
  coil: f32, // kW that the coil's stream carries for each kelvin, 0 where the machine's water goes into the tank's
  inner: f32, // m²·K/kW that the coil's wall and its stream hold back
}
@group(0) @binding(0) var<uniform> ps: Tank;
/** Planes of cells: °C, twice; speed to the right at each cell's left side and down at its upper side; both once more. */
@group(0) @binding(8) var<storage, read_write> water: array<f32>;
/** °C by row, then what the slots of `told` name. */
@group(0) @binding(9) var<storage, read_write> told: array<f32>;

const N = u32(NX * NY);
const T = 0u;
const T2 = 1u;
const U = 2u;
const V = 3u;
const U2 = 4u;
const V2 = 5u;
// What the machine draws and what the tap draws, what comes from the machine, its upper row, and the heat that the tap took.
const DRAWN = u32(NY);
const TAPPED = DRAWN + 1u;
const COMES = DRAWN + 2u;
const ROW = DRAWN + 3u;
const TAKEN = DRAWN + 4u;
/** °C in the coil by cut: where the slice crosses it, first on the left and then on the right of each turn. */
const COIL = DRAWN + 5u;
const LOW = NY - HIGH - SLOT;
const CONDUCTS = 1.5e-7;

fn plane(k: u32, x: i32, y: i32) -> u32 { return k * N + u32(y * NX + x); }
fn celsius(k: u32, x: i32, y: i32) -> f32 { return water[plane(k, x, y)]; }
fn in_slot(y: i32, first: i32) -> bool { return y >= first && y < first + SLOT; }
/** The speed to the right through a side of a cell: the walls have the openings. */
fn across(k: u32, x: i32, y: i32) -> f32 {
  if (x <= 0) { return ps.machine * (f32(in_slot(y, i32(told[ROW]))) - f32(in_slot(y, LOW))); }
  if (x >= NX) { return ps.tap * (f32(in_slot(y, HIGH)) - f32(in_slot(y, LOW))); }
  return water[plane(k, x, y)];
}
fn down(k: u32, x: i32, y: i32) -> f32 {
  if (y <= 0 || y >= NY) { return 0.0; }
  return water[plane(k, x, y)];
}
fn clamp_x(x: i32) -> i32 { return clamp(x, 0, NX - 1); }
fn clamp_y(y: i32) -> i32 { return clamp(y, 0, NY - 1); }

// The solve is told how much too much flows out of each cell (poisson-solve.wgsl).
fn ps_held(i: u32) -> bool { return false; }
fn ps_held_value(i: u32) -> f32 { return 0.0; }
fn ps_ground(i: u32) -> f32 { return 0.0; }
fn ps_faces(p: vec2i) -> vec2f { return vec2f(f32(p.x < NX - 1), f32(p.y < NY - 1)); }
fn ps_source(p: vec2i) -> f32 {
  return across(U2, p.x, p.y) - across(U2, p.x + 1, p.y) + down(V2, p.x, p.y) - down(V2, p.x, p.y + 1);
}

@compute @workgroup_size(64)
fn tank_rows(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(NY)) { return; }
  var sum = 0.0;
  for (var x = 0; x < NX; x++) { sum += celsius(T, x, i32(id.x)); }
  told[id.x] = sum / f32(NX);
}
/** Whether a cell is one of those round a cut, which reach from -3 to 2. */
fn in_cut(d: vec2i) -> bool { let q = vec2f(d) + 0.5; return dot(q, q) < 7.8; }
const CUT_CELLS = 24.0;
fn cut_at(n: i32) -> vec2i { return vec2i(select(COIL_LEFT, COIL_RIGHT, n % 2 == 1), COIL_TOP + (n / 2) * COIL_PITCH); }
fn cut_celsius(n: i32) -> f32 {
  var sum = 0.0;
  for (var k = 0; k < 36; k++) {
    let d = vec2i(k % 6, k / 6) - 3;
    let q = cut_at(n) + d;
    if (in_cut(d)) { sum += celsius(T, q.x, q.y) / CUT_CELLS; }
  }
  return sum;
}
/**
 * kW/K between the coil's stream and the water round a cut. That rises off the warm tube by its own weight, as Churchill
 * and Chu's formula for a level cylinder has it, with what water is at the mean temperature of both.
 */
fn cut_passes(inside: f32, outside: f32) -> f32 {
  var skin = 0.6 * (inside - outside);
  var h = 0.0;
  for (var k = 0; k < 4; k++) {
    let film = outside + 0.5 * skin;
    let nu = 1.79e-6 / (1.0 + 0.0337 * film + 0.000221 * film * film);
    let light = max(abs(lighter(outside + skin) - lighter(outside)), 1e-5);
    let rayleigh = 9.81 * light * COIL_TUBE * COIL_TUBE * COIL_TUBE / (nu * CONDUCTS);
    let shape = pow(1.0 + pow(0.559 * CONDUCTS / nu, 0.5625), 0.2963);
    let nusselt = 0.6 + 0.387 * pow(rayleigh, 1.0 / 6.0) / shape;
    h = nusselt * nusselt * 0.62e-3 / COIL_TUBE;
    skin = (inside - outside) / (1.0 + h * ps.inner);
  }
  return COIL_SHARE * h / (1.0 + h * ps.inner);
}
/**
 * The machine's water on its way down the coil. What comes back is what the machine warms again, so it goes in as warm
 * as makes the coil give off just the machine's heat.
 */
fn pass_coil() {
  var outside: array<f32, CUTS>;
  for (var n = 0; n < CUTS; n++) { outside[n] = cut_celsius(n); }
  // How much passes hangs on how warm the coil is, and that on how much passes.
  for (var turn = 0; turn < 3; turn++) {
    // Of what goes in `keeps` is left at the end, and `gets` comes from the tank's water.
    var keeps = 1.0;
    var gets = 0.0;
    var left: array<f32, CUTS>;
    for (var n = 0; n < CUTS; n++) {
      left[n] = exp(-cut_passes(told[COIL + u32(n)], outside[n]) / ps.coil);
      keeps *= left[n];
      gets = mix(outside[n], gets, left[n]);
    }
    var inside = (gets + ps.warms) / (1.0 - keeps);
    told[COMES] = inside;
    for (var n = 0; n < CUTS; n++) {
      let after = mix(outside[n], inside, left[n]);
      told[COIL + u32(n)] = 0.5 * (inside + after);
      if (turn == 2) { warm_cut(n, inside - after); }
      inside = after;
    }
    told[DRAWN] = inside;
  }
}
/** The water round a cut takes what the coil's stream has cooled by. */
fn warm_cut(n: i32, cooled: f32) {
  for (var k = 0; k < 36; k++) {
    let d = vec2i(k % 6, k / 6) - 3;
    let q = cut_at(n) + d;
    if (in_cut(d)) { water[plane(T, q.x, q.y)] += cooled * ps.coil * ps.dt / (CUT_CELLS * CELL_HOLDS); }
  }
}
/**
 * What goes out, what the machine sends back, and where: the slotted pipe lets it out at the highest place that is not
 * warmer than it is, as water does that rises in such a pipe.
 */
@compute @workgroup_size(1)
fn tank_openings() {
  var drawn = 0.0;
  var tapped = 0.0;
  for (var k = 0; k < SLOT; k++) {
    drawn += celsius(T, 0, LOW + k) / f32(SLOT);
    tapped += celsius(T, NX - 1, HIGH + k) / f32(SLOT);
  }
  let comes = drawn + ps.warms;
  var row = 0;
  while (row < NY && told[row] > comes + 0.05) { row++; }
  let was = i32(told[ROW]);
  told[TAPPED] = tapped;
  if (ps.coil > 0.0) {
    pass_coil();
  } else {
    told[DRAWN] = drawn;
    told[COMES] = comes;
  }
  told[ROW] = f32(clamp(clamp(row - SLOT / 2, HIGH, LOW - 2 * SLOT), was - 2, was + 2));
  told[TAKEN] += ps.carries * (tapped - ps.cold);
}

fn across_at(p: vec2f) -> f32 {
  let q = vec2f(clamp(p.x, 0.0, f32(NX)), clamp(p.y - 0.5, 0.0, f32(NY - 1)));
  let i = vec2i(floor(q));
  let f = q - floor(q);
  let below = clamp_y(i.y + 1);
  return mix(mix(across(U, i.x, i.y), across(U, i.x + 1, i.y), f.x), mix(across(U, i.x, below), across(U, i.x + 1, below), f.x), f.y);
}
fn down_at(p: vec2f) -> f32 {
  let q = vec2f(clamp(p.x - 0.5, 0.0, f32(NX - 1)), clamp(p.y, 0.0, f32(NY)));
  let i = vec2i(floor(q));
  let f = q - floor(q);
  let beside = clamp_x(i.x + 1);
  return mix(mix(down(V, i.x, i.y), down(V, beside, i.y), f.x), mix(down(V, i.x, i.y + 1), down(V, beside, i.y + 1), f.x), f.y);
}
fn cubic(t: f32) -> vec4f {
  return vec4f(((-0.5 * t + 1.0) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1.0, ((-1.5 * t + 2.0) * t + 0.5) * t, (0.5 * t - 0.5) * t * t);
}
/** One of both speeds between its places, through sixteen of them and within the four around it. */
fn carried(upright: bool, p: vec2f) -> f32 {
  let i = vec2i(floor(p));
  let wx = cubic(p.x - floor(p.x));
  let wy = cubic(p.y - floor(p.y));
  var sum = 0.0;
  var low = 1e9;
  var high = -1e9;
  for (var m = 0; m < 4; m++) {
    for (var l = 0; l < 4; l++) {
      let q = i + vec2i(l - 1, m - 1);
      var v = 0.0;
      if (upright) { v = down(V, clamp_x(q.x), q.y); } else { v = across(U, q.x, clamp_y(q.y)); }
      sum += wx[l] * wy[m] * v;
      if (l > 0 && l < 3 && m > 0 && m < 3) { low = min(low, v); high = max(high, v); }
    }
  }
  return clamp(sum, low, high);
}
/** Where the water at a place was a slice ago, in cells. */
fn before(p: vec2f) -> vec2f {
  let c = ps.dt / CELL;
  let half = p - 0.5 * c * vec2f(across_at(p), down_at(p));
  return p - c * vec2f(across_at(half), down_at(half));
}
/** How much lighter water is than at 4 °C, as a share. Kell's formula, as the USGS uses it. */
fn lighter(t: f32) -> f32 { return (t + 288.9414) / (508929.2 * (t + 68.12963)) * (t - 3.9863) * (t - 3.9863); }
@compute @workgroup_size(8, 8)
fn tank_move(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (p.x >= NX || p.y >= NY) { return; }
  let at = vec2f(p);
  if (p.x > 0) { water[plane(U2, p.x, p.y)] = carried(false, before(at + vec2f(0.0, 0.5)) - vec2f(0.0, 0.5)); }
  if (p.y > 0) {
    let light = 0.5 * (lighter(celsius(T, p.x, p.y)) + lighter(celsius(T, p.x, p.y - 1)));
    // Against water of about 40 °C: only differences move it.
    water[plane(V2, p.x, p.y)] = carried(true, before(at + vec2f(0.5, 0.0)) - vec2f(0.5, 0.0)) + ps.dt * 9.81 * (0.008 - light);
  }
}
@compute @workgroup_size(8, 8)
fn tank_project(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (p.x >= NX || p.y >= NY) { return; }
  let i = u32(p.y * NX + p.x);
  if (p.x > 0) { water[plane(U, p.x, p.y)] = water[plane(U2, p.x, p.y)] - (third[4u * i] - third[4u * (i - 1u)]); }
  if (p.y > 0) { water[plane(V, p.x, p.y)] = water[plane(V2, p.x, p.y)] - (third[4u * i] - third[4u * (i - u32(NX))]); }
  // The next solve starts from here.
  current[4u * i] = third[4u * i];
}

/** A step from one cell to the next, held back where the one before was smaller or went the other way. */
fn held(d: f32, back: f32) -> f32 {
  if (d * back <= 0.0) { return 0.0; }
  return sign(d) * min(min(2.0 * abs(back), 2.0 * abs(d)), 0.5 * abs(d + back));
}
/** What goes through a side between two cells at `c` cells a step, from the four cells across it. */
fn through(c: f32, a: f32, b: f32, d: f32, e: f32) -> f32 {
  let forth = c > 0.0;
  let rises = held(d - b, select(e - d, b - a, forth));
  return c * select(d, b, forth) + 0.5 * abs(c) * (1.0 - abs(c)) * rises - CONDUCTS * ps.dt / f32(PARTS) / (CELL * CELL) * (d - b);
}
fn right_through(k: u32, x: i32, y: i32) -> f32 {
  let c = across(U, x, y) * ps.dt / f32(PARTS) / CELL;
  if (x == 0) { return c * select(celsius(k, 0, y), told[COMES], c > 0.0); }
  if (x == NX) { return c * select(celsius(k, NX - 1, y), ps.cold, c < 0.0); }
  return through(c, celsius(k, clamp_x(x - 2), y), celsius(k, x - 1, y), celsius(k, x, y), celsius(k, clamp_x(x + 1), y));
}
fn down_through(k: u32, x: i32, y: i32) -> f32 {
  if (y == 0 || y == NY) { return 0.0; }
  let c = down(V, x, y) * ps.dt / f32(PARTS) / CELL;
  return through(c, celsius(k, x, clamp_y(y - 2)), celsius(k, x, y - 1), celsius(k, x, y), celsius(k, x, clamp_y(y + 1)));
}
fn warm(id: vec3u, k: u32, into: u32) {
  let p = vec2i(id.xy);
  if (p.x >= NX || p.y >= NY) { return; }
  water[plane(into, p.x, p.y)] = celsius(k, p.x, p.y) + right_through(k, p.x, p.y) - right_through(k, p.x + 1, p.y)
    + down_through(k, p.x, p.y) - down_through(k, p.x, p.y + 1);
}
@compute @workgroup_size(8, 8) fn tank_warm(@builtin(global_invocation_id) id: vec3u) { warm(id, T, T2); }
@compute @workgroup_size(8, 8) fn tank_warm_back(@builtin(global_invocation_id) id: vec3u) { warm(id, T2, T); }
