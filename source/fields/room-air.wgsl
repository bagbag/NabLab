// The air of a closed room in section (runtime/room-air.ts lists the passes of a slice; model/two-machines.ts does the same
// in plain numbers): it moves by its weight, which follows its warmth, and by what a wall unit blows. Speeds lie on the
// cells' sides and are carried back along the flow; the heat goes through the sides as what leaves one cell and enters the
// next, so none is lost. Metres, seconds, °C; row 0 lies on the floor. Composed after grid-common.wgsl and poisson-solve.wgsl.

struct Orders {
  shape: GridShape,
  dt: f32,
  outside: f32,
  warms: f32, // kelvin that the wall unit adds to the air it draws
  flow: f32, // m² of the section a second that it moves
  across: f32, // m/s in its mouth
  up: f32,
  balloon: f32, // where the balloon hangs, in metres from the left
  pad: f32,
  surface: vec4f, // °C of floor, ceiling, left and right, and W/(m²·K) between each and the air
  h: vec4f,
  glass: vec4f, // °C and W/(m²·K) of the glass, then those of the walls before and behind the cut
}
@group(0) @binding(0) var<uniform> ps: Orders;
/** Planes of cells: °C, twice; speed to the right at each cell's left side and up at its lower side; both once more. */
@group(0) @binding(8) var<storage, read_write> air: array<f32>;
/** °C by row, then what the slots of `told` name (runtime/room-air.ts). */
@group(0) @binding(9) var<storage, read_write> told: array<f32>;

const N = u32(NX * NY);
const T = 0u;
const T2 = 1u;
const U = 2u;
const V = 3u;
const U2 = 4u;
const V2 = 5u;
const MEAN = u32(NY);

fn plane(k: u32, x: i32, y: i32) -> u32 { return k * N + u32(y * NX + x); }
fn celsius(k: u32, x: i32, y: i32) -> f32 { return air[plane(k, x, y)]; }
fn across(k: u32, x: i32, y: i32) -> f32 {
  if (x <= 0 || x >= NX) { return 0.0; }
  return air[plane(k, x, y)];
}
fn rising(k: u32, x: i32, y: i32) -> f32 {
  if (y <= 0 || y >= NY) { return 0.0; }
  return air[plane(k, x, y)];
}
fn clamp_x(x: i32) -> i32 { return clamp(x, 0, NX - 1); }
fn clamp_y(y: i32) -> i32 { return clamp(y, 0, NY - 1); }
fn drawn(x: i32, y: i32) -> bool { return x < INTAKE.y && y == INTAKE.z; }
fn blown(x: i32, y: i32) -> bool { return x == BLOWS.x && y == BLOWS.y; }

// The solve is told how much too much flows out of each cell (poisson-solve.wgsl).
fn ps_held(i: u32) -> bool { return false; }
fn ps_held_value(i: u32) -> f32 { return 0.0; }
fn ps_ground(i: u32) -> f32 { return 0.0; }
fn ps_faces(p: vec2i) -> vec2f { return vec2f(f32(p.x < NX - 1), f32(p.y < NY - 1)); }
fn ps_source(p: vec2i) -> f32 {
  let goes = across(U2, p.x, p.y) - across(U2, p.x + 1, p.y) + rising(V2, p.x, p.y) - rising(V2, p.x, p.y + 1);
  return goes + ps.flow / CELL * (f32(blown(p.x, p.y)) - f32(drawn(p.x, p.y)) / f32(INTAKE.y));
}

@compute @workgroup_size(64)
fn air_rows(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(NY)) { return; }
  var sum = 0.0;
  for (var x = 0; x < NX; x++) { sum += celsius(T, x, i32(id.x)); }
  told[id.x] = sum / f32(NX);
}
/** °C and m/s over the cells from x to y across and from z to w up. */
fn over(part: vec4i) -> vec2f {
  var sum = vec2f(0.0);
  for (var y = part.z; y < part.w; y++) {
    for (var x = part.x; x < part.y; x++) {
      let u = 0.5 * (across(U, x, y) + across(U, x + 1, y));
      let v = 0.5 * (rising(V, x, y) + rising(V, x, y + 1));
      sum += vec2f(celsius(T, x, y), sqrt(u * u + v * v));
    }
  }
  return sum / f32((part.y - part.x) * (part.w - part.z));
}
fn across_mean(part: vec4i) -> f32 {
  var sum = 0.0;
  for (var y = part.z; y < part.w; y++) {
    for (var x = part.x; x < part.y; x++) { sum += across(U, x, y); }
  }
  return sum / f32((part.y - part.x) * (part.w - part.z));
}
@compute @workgroup_size(1)
fn air_tell() {
  var mean = 0.0;
  for (var y = 0; y < NY; y++) { mean += told[y] / f32(NY); }
  told[MEAN] = mean;
  let right = over(vec4i(NX - 1, NX, 0, NY)).x;
  let pane = over(vec4i(NX - 1, NX, GLASS.x, GLASS.y)).x;
  told[MEAN + 1u] = over(vec4i(0, 1, 0, NY)).x;
  told[MEAN + 2u] = (right * f32(NY) - pane * f32(GLASS.y - GLASS.x)) / f32(NY - GLASS.y + GLASS.x);
  told[MEAN + 3u] = pane;
  told[MEAN + 4u] = over(INTAKE).x;
  let body = over(BODY);
  told[MEAN + 5u] = body.x;
  told[MEAN + 6u] = body.y;
  told[MEAN + 7u] = over(ANKLES).x;
  told[MEAN + 8u] = over(SEATED).x;
  told[MEAN + 9u] = over(HEAD_AT).x;
  // What moves the candle's flame, the curtain and the balloon.
  told[MEAN + 10u] = across_mean(FLAME);
  told[MEAN + 11u] = across_mean(CURTAIN);
  let x = clamp(i32(ps.balloon / CELL), 2, NX - 3);
  told[MEAN + 12u] = across_mean(vec4i(x - 2, x + 3, NY - 8, NY - 3));
}
/** Every surface warms or cools the air beside it, and outdoor air seeps in along the glass. */
@compute @workgroup_size(8, 8)
fn air_walls(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (p.x >= NX || p.y >= NY) { return; }
  let t = celsius(T, p.x, p.y);
  let by = ps.h * (ps.surface - vec4f(t));
  var gets = SIDES * ps.glass.w * (ps.glass.z - t);
  if (p.y == 0) { gets += WALLS * by.x; }
  if (p.y == NY - 1) { gets += WALLS * by.y; }
  if (p.x == 0) { gets += WALLS * by.z; }
  if (p.x == NX - 1) {
    if (p.y >= GLASS.x && p.y < GLASS.y) {
      gets += WALLS * ps.glass.y * (ps.glass.x - t) - SEEPS * (t - ps.outside);
    } else {
      gets += WALLS * by.w;
    }
  }
  air[plane(T, p.x, p.y)] = t + ps.dt * gets;
}

fn across_at(p: vec2f) -> f32 {
  let q = vec2f(clamp(p.x, 0.0, f32(NX)), clamp(p.y - 0.5, 0.0, f32(NY - 1)));
  let i = vec2i(floor(q));
  let f = q - floor(q);
  let above = clamp_y(i.y + 1);
  return mix(mix(across(U, i.x, i.y), across(U, i.x + 1, i.y), f.x), mix(across(U, i.x, above), across(U, i.x + 1, above), f.x), f.y);
}
fn rising_at(p: vec2f) -> f32 {
  let q = vec2f(clamp(p.x - 0.5, 0.0, f32(NX - 1)), clamp(p.y, 0.0, f32(NY)));
  let i = vec2i(floor(q));
  let f = q - floor(q);
  let beside = clamp_x(i.x + 1);
  return mix(mix(rising(V, i.x, i.y), rising(V, beside, i.y), f.x), mix(rising(V, i.x, i.y + 1), rising(V, beside, i.y + 1), f.x), f.y);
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
      if (upright) { v = rising(V, clamp_x(q.x), q.y); } else { v = across(U, q.x, clamp_y(q.y)); }
      sum += wx[l] * wy[m] * v;
      if (l > 0 && l < 3 && m > 0 && m < 3) { low = min(low, v); high = max(high, v); }
    }
  }
  return clamp(sum, low, high);
}
/** Where the air at a place was a slice ago, in cells. */
fn before(p: vec2f) -> vec2f {
  let c = ps.dt / CELL;
  let half = p - 0.5 * c * vec2f(across_at(p), rising_at(p));
  return p - c * vec2f(across_at(half), rising_at(half));
}
@compute @workgroup_size(8, 8)
fn air_move(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (p.x >= NX || p.y >= NY) { return; }
  let at = vec2f(p);
  let keep = exp(-BREAKUP * ps.dt);
  // What is blown in brings its own speed along, half of it to each side of its cell.
  let share = 0.5 * (1.0 - exp(-ps.dt * ps.flow / (CELL * CELL)));
  if (p.x > 0) {
    var u = keep * carried(false, before(at + vec2f(0.0, 0.5)) - vec2f(0.0, 0.5));
    if (blown(p.x, p.y) || blown(p.x - 1, p.y)) { u += share * (ps.across - u); }
    air[plane(U2, p.x, p.y)] = u;
  }
  if (p.y > 0) {
    let mean = told[MEAN];
    let lift = 0.5 * ps.dt * 9.81 / (mean + 273.15);
    var v = keep * carried(true, before(at + vec2f(0.5, 0.0)) - vec2f(0.5, 0.0));
    v += lift * (celsius(T, p.x, p.y) + celsius(T, p.x, p.y - 1) - 2.0 * mean);
    if (blown(p.x, p.y) || blown(p.x, p.y - 1)) { v += share * (ps.up - v); }
    air[plane(V2, p.x, p.y)] = v;
  }
}
@compute @workgroup_size(8, 8)
fn air_project(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (p.x >= NX || p.y >= NY) { return; }
  let i = u32(p.y * NX + p.x);
  if (p.x > 0) { air[plane(U, p.x, p.y)] = air[plane(U2, p.x, p.y)] - (third[4u * i] - third[4u * (i - 1u)]); }
  if (p.y > 0) { air[plane(V, p.x, p.y)] = air[plane(V2, p.x, p.y)] - (third[4u * i] - third[4u * (i - u32(NX))]); }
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
  return c * select(d, b, forth) + 0.5 * abs(c) * (1.0 - abs(c)) * rises - SPREAD * ps.dt / f32(PARTS) / (CELL * CELL) * (d - b);
}
fn right_through(k: u32, x: i32, y: i32) -> f32 {
  if (x == 0 || x == NX) { return 0.0; }
  let c = across(U, x, y) * ps.dt / f32(PARTS) / CELL;
  return through(c, celsius(k, clamp_x(x - 2), y), celsius(k, x - 1, y), celsius(k, x, y), celsius(k, clamp_x(x + 1), y));
}
fn up_through(k: u32, x: i32, y: i32) -> f32 {
  if (y == 0 || y == NY) { return 0.0; }
  let c = rising(V, x, y) * ps.dt / f32(PARTS) / CELL;
  return through(c, celsius(k, x, clamp_y(y - 2)), celsius(k, x, y - 1), celsius(k, x, y), celsius(k, x, clamp_y(y + 1)));
}
fn warm(id: vec3u, k: u32, into: u32) {
  let p = vec2i(id.xy);
  if (p.x >= NX || p.y >= NY) { return; }
  let t = celsius(k, p.x, p.y);
  var next = t + right_through(k, p.x, p.y) - right_through(k, p.x + 1, p.y) + up_through(k, p.x, p.y) - up_through(k, p.x, p.y + 1);
  let moves = ps.flow * ps.dt / f32(PARTS) / (CELL * CELL);
  if (blown(p.x, p.y)) { next += moves * (told[MEAN + 4u] + ps.warms); }
  if (drawn(p.x, p.y)) { next -= moves / f32(INTAKE.y) * t; }
  air[plane(into, p.x, p.y)] = next;
}
@compute @workgroup_size(8, 8) fn air_warm(@builtin(global_invocation_id) id: vec3u) { warm(id, T, T2); }
@compute @workgroup_size(8, 8) fn air_warm_back(@builtin(global_invocation_id) id: vec3u) { warm(id, T2, T); }
