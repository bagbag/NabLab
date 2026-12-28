// What the solar wind adds to the magnetised gas (magnet-gas.wgsl): the Earth's magnet in the plane, which is its B0
// (model/solar-wind.ts), what falls onto the ball round the Earth, and once a picture what field-solar-wind.wgsl needs of
// each cell, worked out here so that a pixel reads little.
struct SolarWind {
  moment: vec2f, // north, and away from the sun
  passed: f32, // time since the last picture
  seed: f32, // another for each picture
  word: u32, // where the grid's published values begin
}
@group(0) @binding(7) var<uniform> sun: SolarWind;
/** By the angle round the Earth from the night side over north: the power that falls in per area, and the gas. */
@group(0) @binding(8) var<storage, read_write> fall: array<vec2f>;
/** The lights at the north pole: how bright, how hard the gas falls, and how far from the pole. */
@group(0) @binding(9) var<storage, read_write> north: vec4f;
/** Of the smooth A through the corners: itself, its slopes and its twist a cell. */
@group(0) @binding(10) var<storage, read_write> knots: array<vec4f>;
/** Of each cell the light of its gas, and its current. */
@group(0) @binding(11) var light: texture_storage_2d<rgba16float, write>;
/** Bits of dust that go along with the gas: where, how fast, since when and for how long. */
struct Mote { at: vec2f, way: vec2f, age: f32, span: f32, }
@group(0) @binding(12) var<storage, read_write> motes: array<Mote>;
@group(0) @binding(13) var<storage, read_write> published: array<f32>;
const FALLS = 128u;

fn mg_given(at: vec2f) -> vec2f {
  let q = max(dot(at, at), 0.01);
  let s = sun.moment.x * at.x - sun.moment.y * at.y;
  return vec2f(-sun.moment.y * q - 2.0 * at.y * s, 2.0 * at.x * s - sun.moment.x * q) / (q * q);
}
/** The field in a cell without the Earth's. */
fn own_field(c: vec2i) -> vec2f {
  let a = mg_corner(c);
  let b = mg_corner(c + vec2i(1, 0));
  let d = mg_corner(c + vec2i(0, 1));
  let e = mg_corner(c + vec2i(1, 1));
  return vec2f(d - a + e - b, a - b + d - e) / (2.0 * mg.cell);
}
fn pressure(u: vec4f, field: vec2f) -> f32 {
  return max(0.0, (MG_GAMMA - 1.0) * (u.w - 0.5 * dot(u.yz, u.yz) / u.x - 0.5 * dot(field, field)));
}

@compute @workgroup_size(64)
fn wind_fall(@builtin(global_invocation_id) id: vec3u) {
  let angle = (f32(id.x) + 0.5) / f32(FALLS) * 6.2831853;
  let way = vec2f(cos(angle), sin(angle));
  let c = vec2i(floor((way * (mg.ball.x + 1.5 * mg.cell) - mg.origin) / mg.cell));
  let u = gas_now[mg_index(c)];
  let v = u.yz / u.x;
  let power = 0.5 * u.x * dot(v, v) + MG_GAMMA / (MG_GAMMA - 1.0) * pressure(u, own_field(c));
  // Lights grow and fade over some time (set).
  fall[id.x] = mix(fall[id.x], max(0.0, -dot(v, way)) * vec2f(power, u.x), 1.0 - exp(-sun.passed / 0.6));
}
@compute @workgroup_size(1)
fn wind_north() {
  let axis = atan2(sun.moment.x, sun.moment.y);
  var sum = vec3f(0.0);
  for (var k = 0u; k < FALLS; k++) {
    let off = (f32(k) + 0.5) / f32(FALLS) * 6.2831853 - axis;
    let away = abs(off - 6.2831853 * round(off / 6.2831853));
    let f = fall[k] * smoothstep(1.1, 0.8, away);
    sum += vec3f(f, f.x * away);
  }
  north = vec4f(bright(sum.x / 20.0), sum.x / max(sum.y, 1e-6), sum.z / max(sum.x, 1e-6), 0.0);
}

/** Gas as light: its colour from cool to hot, and how much there is. */
fn glow(density: f32, warm: f32) -> vec3f {
  let t = log2(max(warm, 1e-4) / 0.2);
  var c = mix(vec3f(0.50, 0.20, 0.10), vec3f(0.95, 0.56, 0.23), smoothstep(-3.6, 0.0, t));
  c = mix(c, vec3f(1.0, 0.78, 0.50), smoothstep(0.3, 1.6, t) * smoothstep(1.0, 6.0, density));
  c = mix(c, vec3f(0.84, 0.48, 0.90), smoothstep(0.4, 1.8, t) * smoothstep(3.0, 0.8, density));
  // Thin hot gas gives more light than its density says, else the tail could hardly be seen.
  let tail = 1.0 + 1.2 * smoothstep(0.4, 1.8, t) * smoothstep(3.0, 0.3, density);
  return c * (1.0 - exp(-0.31 * tail * density * exp2(0.42 * clamp(t, -3.0, 3.0))));
}
fn density_at(c: vec2i) -> f32 { return gas_now[mg_index(clamp(c, vec2i(0), vec2i(mg.nodes) - 1))].x; }
@compute @workgroup_size(8, 8)
fn wind_light(@builtin(global_invocation_id) id: vec3u) {
  let c = vec2i(id.xy);
  if (any(c >= vec2i(mg.nodes))) { return; }
  // A cubic spline through the corners' surroundings, told by what it is at the corners.
  var a: array<f32, 9>;
  for (var k = 0; k < 9; k++) { a[k] = mg_corner(c + vec2i(k % 3, k / 3) - 1); }
  let rows = vec3f(a[0] + 4.0 * a[1] + a[2], a[3] + 4.0 * a[4] + a[5], a[6] + 4.0 * a[7] + a[8]) / 6.0;
  let slopes = 0.5 * vec3f(a[2] - a[0], a[5] - a[3], a[8] - a[6]);
  let even = vec3f(1.0, 4.0, 1.0) / 6.0;
  knots[mg_index(c)] = vec4f(dot(rows, even), dot(slopes, even), 0.5 * (rows.z - rows.x), 0.5 * (slopes.z - slopes.x));

  let u = gas_now[mg_index(c)];
  let middle = mg_place(vec2f(c) + 0.5);
  let field = own_field(c);
  let whole = field + mg_given(middle);
  // Without the gas the calculation adds where the field is strong (MagnetGas.limit).
  let real = max(0.0, u.x - 1.7 * dot(whole, whole) / (mg.limit * mg.limit))
    * smoothstep(1.5, 6.0, (length(middle) - mg.ball.x) / mg.cell);
  // Lit from the sun: gas brightens where it thickens away from it.
  let slope = vec2f(density_at(c + vec2i(1, 0)) - density_at(c - vec2i(1, 0)), density_at(c + vec2i(0, 1)) - density_at(c - vec2i(0, 1)));
  let relief = dot(slope, vec2f(0.95, -0.3)) / (2.0 * mg.cell * u.x);
  let lit = 1.0 + 0.45 * relief * abs(relief) / (8.0 + relief * relief);
  let right = own_field(c + vec2i(1, 0));
  let left = own_field(c - vec2i(1, 0));
  let above = own_field(c + vec2i(0, 1));
  let below = own_field(c - vec2i(0, 1));
  let current = (right.y - left.y - above.x + below.x) / (2.0 * mg.cell);
  textureStore(light, c, vec4f(lit * glow(real, pressure(u, field) / u.x), current));
}

fn chance(k: f32) -> f32 { return fract(sin(k * 12.9898 + sun.seed * 78.233) * 43758.547); }
@compute @workgroup_size(64)
fn wind_motes(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&motes)) { return; }
  var m = motes[id.x];
  let size = vec2f(mg.nodes) * mg.cell;
  let c = clamp(vec2i(floor((m.at - mg.origin) / mg.cell)), vec2i(0), vec2i(mg.nodes) - 1);
  let u = gas_now[mg_index(c)];
  m.way = u.yz / u.x;
  m.at += m.way * sun.passed;
  m.age += sun.passed;
  let local = m.at - mg.origin;
  if (m.age > m.span || local.x > size.x || local.y < 0.0 || local.y > size.y || length(m.at) < mg.ball.x) {
    let k = f32(id.x) + 1.0;
    m.at = mg.origin + vec2f(-2.0 - chance(k), chance(k + 0.31) * size.y);
    m.way = mg.wind.yx * vec2f(1.0, 0.0);
    m.age = 0.0;
    m.span = 9.0 + 9.0 * chance(k + 0.62);
  }
  motes[id.x] = m;
}

/** The density; the grid's rows run down. */
@compute @workgroup_size(8, 8)
fn wind_publish(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= mg.nodes)) { return; }
  published[sun.word + (mg.nodes.y - 1u - id.y) * mg.nodes.x + id.x] = gas_now[mg_index(vec2i(id.xy))].x;
}
