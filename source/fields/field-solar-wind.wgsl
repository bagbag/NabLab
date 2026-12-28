// The solar wind, the Earth and its magnet (runtime/field-solar-wind.ts), in ten Earth radii from the Earth's middle, y
// north and the sun at the left; the Earth is drawn three times its size, as the ball the gas ends at. From the
// calculation: the gas, the field lines (contours of A), the currents, and where and how hard gas falls to the poles.
// Drawn: the sun's glow, the stars, land and clouds, and the shape of the northern lights over the snow.
// Colours are mixed as the eye sees them and leave through `light_of`.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a unit right, a unit up, the Earth's middle
  low: vec2f, cell: f32, pixel: f32, // the grid's lower left edge; units
  nodes: vec2f, shown: f32, time: f32, // shown: 0 all of it, 1 the field, 2 the currents
  moment: vec2f, pad: vec2f, // as in solar-wind.wgsl
  ground: vec4f, // the window to the ground in pixels: its middle and half its size
}
struct Pace { fastest: u32, slice: f32, turn: f32, pad: f32, }
struct Mote { at: vec2f, way: vec2f, age: f32, span: f32, }
@group(0) @binding(0) var<uniform> view: View;
/** By corner and by cell, worked out in solar-wind.wgsl, as is what follows. */
@group(0) @binding(1) var<storage, read> knots: array<vec4f>;
@group(0) @binding(2) var light: texture_2d<f32>;
@group(0) @binding(3) var smoothly: sampler;
@group(0) @binding(4) var<storage, read> fall: array<vec2f>;
@group(0) @binding(5) var<storage, read> north: vec4f;
@group(0) @binding(6) var<storage, read> pace: Pace;
@group(0) @binding(7) var<storage, read> motes: array<Mote>;

/** Of A, from one line to the next; the gauge's round is a whole number of them. */
const LINE = 0.16;

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + 1.0), w.x), w.y);
}
fn clouds(p: vec2f) -> f32 { return 0.5 * noise(p) + 0.27 * noise(p * 2.1 + 5.0) + 0.15 * noise(p * 4.3 + 9.0) + 0.08 * noise(p * 8.9); }

struct Sheet { @builtin(position) at: vec4f, @location(0) world: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}

/** The light of the gas and the current, smooth over the cells: a cubic spline out of four looks between them. */
fn light_at(p: vec2f) -> vec4f {
  let u = (p - view.low) / view.cell - 0.5;
  let i = floor(u);
  let f = u - i;
  let g = 1.0 - f;
  let w0 = g * g * g / 6.0;
  let w1 = (3.0 * f * f * f - 6.0 * f * f + 4.0) / 6.0;
  let w3 = f * f * f / 6.0;
  let first = w0 + w1;
  let a = (i - 0.5 + w1 / first) / view.nodes;
  let b = (i + 1.5 + w3 / (1.0 - first)) / view.nodes;
  return first.y * (first.x * textureSampleLevel(light, smoothly, a, 0.0) + (1.0 - first.x) * textureSampleLevel(light, smoothly, vec2f(b.x, a.y), 0.0))
    + (1.0 - first.y) * (first.x * textureSampleLevel(light, smoothly, vec2f(a.x, b.y), 0.0) + (1.0 - first.x) * textureSampleLevel(light, smoothly, b, 0.0));
}
/** Weights along a cell of the values and the slopes at its two ends. */
fn along(t: f32) -> vec4f {
  let s = 1.0 - t;
  return vec4f((1.0 + 2.0 * t) * s * s, t * s * s, t * t * (3.0 - 2.0 * t), -t * t * s);
}
fn along_slope(t: f32) -> vec4f {
  let bend = 6.0 * t * (t - 1.0);
  return vec4f(bend, (3.0 * t - 1.0) * (t - 1.0), -bend, t * (3.0 * t - 2.0));
}
/** A of the whole field and its slope. */
fn lines_at(p: vec2f) -> vec3f {
  let v = clamp((p - view.low) / view.cell, vec2f(0.0), view.nodes - 1.001);
  let i = vec2u(v);
  let t = v - floor(v);
  let k = i.y * u32(view.nodes.x) + i.x;
  let low = array<vec4f, 2>(knots[k], knots[k + 1u]);
  let high = array<vec4f, 2>(knots[k + u32(view.nodes.x)], knots[k + u32(view.nodes.x) + 1u]);
  // Along y: the value and the slope across at the cell's two sides, then the slopes up.
  let y = along(t.y);
  let dy = along_slope(t.y);
  let ends = vec4f(y.x * low[0].xy + y.y * low[0].zw + y.z * high[0].xy + y.w * high[0].zw,
    y.x * low[1].xy + y.y * low[1].zw + y.z * high[1].xy + y.w * high[1].zw);
  let rises = vec4f(dy.x * low[0].xy + dy.y * low[0].zw + dy.z * high[0].xy + dy.w * high[0].zw,
    dy.x * low[1].xy + dy.y * low[1].zw + dy.z * high[1].xy + dy.w * high[1].zw);
  let x = along(t.x);
  let own = vec2f(dot(ends, along_slope(t.x)), dot(rises, x)) / view.cell;
  let at = view.low + v * view.cell;
  let q = max(dot(at, at), 1e-4);
  let s = view.moment.x * at.x - view.moment.y * at.y;
  let way = own + (vec2f(view.moment.x, -view.moment.y) * q - 2.0 * at * s) / (q * q);
  // Beyond the grid all goes on as at its edge.
  return vec3f(dot(ends, x) + pace.turn + s / q + dot(way, p - at), way);
}

/** Stars, so many cells a unit; `pixel` in the same units. */
fn stars(p: vec2f, dense: f32, size: f32, pixel: f32) -> vec3f {
  let cell = floor(p * dense);
  let own = hash(cell + 3.0);
  let middle = 0.2 + 0.6 * vec2f(hash(cell + 11.0), hash(cell + 23.0));
  let away = length(fract(p * dense) - middle) / dense;
  let wide = max(size * (0.5 + own), 0.75 * pixel);
  let light = step(0.72, own) * pow(hash(cell + 41.0), 9.0) * exp(-away * away / (wide * wide)) * min(1.0, size / pixel);
  return light * mix(vec3f(1.0, 0.82, 0.66), vec3f(0.72, 0.84, 1.0), hash(cell + 57.0));
}
fn space(p: vec2f) -> vec3f {
  var c = vec3f(0.018, 0.024, 0.052);
  let band = dot(p - vec2f(2.0, 1.2), normalize(vec2f(-0.35, 1.0)));
  let milky = exp(-band * band / 1.4) * clouds(p * 0.9 + 3.0);
  c += vec3f(0.035, 0.036, 0.062) * milky * milky * 2.2;
  c += 1.1 * stars(p, 5.0, 0.012, view.pixel) + 0.8 * stars(p + 7.3, 9.0, 0.008, view.pixel) + 0.5 * stars(p + 3.1, 16.0, 0.006, view.pixel);
  return c;
}
/** The sun stands out of sight at the left. */
fn sunshine(p: vec2f) -> vec3f {
  let d = p - vec2f(-5.7, 0.0);
  let r = length(d * vec2f(1.0, 0.8));
  return vec3f(1.0, 0.68, 0.36) * (0.9 * exp(-r / 0.7) + 0.16 * exp(-r / 2.6));
}

/** Power falling in at an angle, smooth. */
fn fall_at(angle: f32) -> f32 {
  let u = fract(angle / 6.2831853 + 1.0) * 128.0 - 0.5;
  let i = floor(u);
  var sum = 0.0;
  var all = 0.0;
  for (var k = -3; k < 5; k++) {
    let d = f32(k) - (u - i);
    let w = exp(-0.2 * d * d);
    sum += w * fall[u32(i32(i) + k + 128) % 128u].x;
    all += w;
  }
  return sum / all;
}
/** The lights round a pole: by the angle from the axis, and how far round to the day side (-1 to 1). */
fn oval(axis: f32, away: f32, day: f32) -> f32 {
  let night = fall_at(axis - away);
  let noon = fall_at(axis + away);
  return bright(mix(night, noon, 0.5 + 0.5 * day));
}
const SUNWARD = vec3f(-0.80, 0.10, 0.59);
fn earth(p: vec2f) -> vec3f {
  let n = vec3f(p, sqrt(max(0.0, EARTH * EARTH - dot(p, p)))) / EARTH;
  let axis = normalize(vec3f(view.moment.yx, 0.0));
  let aside = vec3f(axis.y, -axis.x, 0.0);
  let high = dot(n, axis);
  let face = vec2f(atan2(dot(n, aside), n.z) + 0.9, asin(clamp(high, -1.0, 1.0)));
  let q = vec2f(face.x * mix(1.0, 0.5, high * high), face.y);
  let sun = dot(n, SUNWARD);
  let day = smoothstep(-0.12, 0.35, sun);
  let shape = clouds(q * 1.9 + 4.2) + 0.12 * (noise(q * 14.0) - 0.5);
  let land = smoothstep(0.50, 0.525, shape);
  let dry = smoothstep(0.35, 0.65, noise(q * 3.0 + 8.0)) * smoothstep(0.95, 0.35, abs(face.y));
  var c = mix(vec3f(0.05, 0.20, 0.42), vec3f(0.10, 0.34, 0.55), smoothstep(0.40, 0.51, shape));
  c = mix(c, mix(vec3f(0.20, 0.36, 0.17), vec3f(0.62, 0.50, 0.30), dry) * (0.8 + 0.4 * noise(q * 21.0)), land);
  let ice = smoothstep(1.02, 1.14, abs(face.y) + 0.22 * (noise(q * 7.0) - 0.5));
  c = mix(c, vec3f(0.90, 0.94, 0.98), ice);
  let curl = vec2f(noise(q * 2.6 + 1.0), noise(q * 2.6 + 31.0));
  let veil = smoothstep(0.50, 0.74, clouds(vec2f(q.x * 2.4, q.y * 4.6) + 1.6 * curl));
  c = mix(c, vec3f(0.97, 0.98, 1.0), 0.88 * veil);
  let shine = pow(max(0.0, dot(normalize(SUNWARD + vec3f(0.0, 0.0, 1.0)), n)), 60.0) * (1.0 - land) * (1.0 - veil);
  c = c * (0.05 + 1.05 * day * (0.35 + 0.65 * max(sun, 0.0))) + vec3f(1.0, 0.85, 0.6) * shine * 0.5;
  // Towns on the night side.
  let town = smoothstep(0.80, 0.97, noise(q * 46.0)) * smoothstep(0.45, 0.7, noise(q * 6.0 + 2.0));
  c += vec3f(1.0, 0.70, 0.34) * town * land * (1.0 - ice) * (1.0 - day) * (1.0 - veil);
  // Air on the rim, and the sun through it.
  let rim = pow(max(0.0, 1.0 - n.z), 3.0);
  c += vec3f(0.30, 0.55, 0.95) * rim * (0.10 + 0.85 * smoothstep(-0.35, 0.5, sun));
  // The lights round both poles.
  let angle = atan2(axis.y, axis.x);
  let away = acos(clamp(high, -1.0, 1.0));
  let round = dot(n, -aside) / max(sin(away), 0.05);
  let near = smoothstep(1.15, 0.8, min(away, 3.1415927 - away));
  let glow = (1.0 - 0.75 * day) * near * oval(angle, away, round) * (0.75 + 0.5 * noise(vec2f(9.0 * atan2(dot(n, aside), n.z), 0.4 * view.time)));
  return mix(c, vec3f(0.42, 1.0, 0.62), min(1.0, 0.85 * glow)) + vec3f(0.12, 0.30, 0.18) * glow;
}
/** Its air, and the lights standing over the rim. */
fn rim(p: vec2f) -> vec3f {
  let r = length(p);
  let n = p / r;
  let h = (r - EARTH) / EARTH;
  let lit = smoothstep(-0.5, 0.7, dot(n, normalize(SUNWARD.xy)));
  var c = vec3f(0.28, 0.55, 1.0) * exp(-h / 0.035) * (0.10 + 0.8 * lit);
  let pole = abs(dot(n, normalize(view.moment.yx)));
  let glow = bright(fall_at(atan2(p.y, p.x))) * smoothstep(cos(1.15), cos(0.8), pole);
  c += glow * (vec3f(0.30, 1.0, 0.52) * exp(-h / 0.05) + vec3f(0.95, 0.16, 0.26) * smoothstep(0.0, 0.09, h) * exp(-h / 0.11));
  return c;
}

/** A spruce with snow on it: colour and cover. `p` from its foot in its heights. */
fn spruce(p: vec2f, seed: f32, light: vec3f, wide: f32) -> vec4f {
  let tier = p.y * 7.0;
  let part = fract(tier);
  let half = 0.235 * (1.02 - p.y) * (0.62 + 0.5 * (1.0 - part)) * (0.86 + 0.3 * noise(vec2f(tier * 1.3, seed + sign(p.x))));
  let inside = smoothstep(wide, -wide, max(abs(p.x) - half, max(p.y - 1.0, -p.y)));
  let snow = smoothstep(0.42, 0.12, part) * smoothstep(0.3, 0.7, noise(p * vec2f(30.0, 40.0) + seed)) * smoothstep(-1.0, 0.6, p.x / half);
  let c = vec3f(0.022, 0.042, 0.052) + (vec3f(0.34, 0.40, 0.50) + 0.7 * light) * snow;
  return vec4f(c, inside);
}
/** Curtains of light over the snow. Their folds are drawn; how bright, how red and how high comes from the gas. */
fn curtains(q: vec2f) -> vec3f {
  let t = view.time;
  let soft = smoothstep(1.6, 0.1, north.y);
  let climbs = smoothstep(0.45, 0.95, north.z);
  var c = vec3f(0.0);
  for (var k = 0; k < 3; k++) {
    let f = f32(k);
    let slow = vec2f(q.x * (0.75 + 0.2 * f) + 0.05 * t + 5.0 * f, 0.06 * t + 3.0 * f);
    let fold = noise(slow) - 0.5 + 0.35 * (noise(slow * 2.7 + 4.0) - 0.5);
    let foot = -0.12 + 0.2 * f + 0.25 * climbs + 0.62 * fold + 0.10 * q.x * (f - 1.0);
    let up = q.y - foot;
    let tall = 0.24 + 0.10 * f + 0.22 * north.x;
    let x = q.x + 0.55 * fold;
    let rays = 0.30 + 0.75 * noise(vec2f(x * 17.0 + 9.0 * f, 0.5 * t)) * noise(vec2f(x * 5.0 - 0.13 * t, f)) * 1.9;
    let dense = 0.55 + 0.9 * smoothstep(0.25, 0.85, noise(vec2f(q.x * 1.3 - 0.07 * t, 7.0 * f + 0.05 * t)));
    let body = smoothstep(-0.035, 0.03, up) * exp(-max(up, 0.0) / tall);
    let hem = smoothstep(-0.03, 0.01, up) * exp(-max(up, 0.0) / 0.06);
    let height = smoothstep(0.25, 1.5, up / tall);
    let colour = mix(vec3f(0.24, 0.92, 0.47), mix(vec3f(0.62, 0.30, 0.78), vec3f(0.95, 0.18, 0.30), 0.35 + 0.65 * soft), height);
    c += (colour * body * rays + vec3f(0.62, 1.0, 0.70) * hem * 0.22) * dense * (0.85 - 0.18 * f);
  }
  return c * north.x * 1.15;
}
fn night(q: vec2f) -> vec3f {
  let h = clamp((q.y + 0.4) / 1.4, 0.0, 1.0);
  var c = mix(vec3f(0.085, 0.135, 0.215), vec3f(0.018, 0.034, 0.085), sqrt(h));
  let p = q * 1.4 + 40.0;
  c += (stars(p, 7.0, 0.009, 1.4 / view.ground.w) + 0.8 * stars(p + 5.0, 13.0, 0.006, 1.4 / view.ground.w)) * smoothstep(0.02, 0.3, h) * (1.0 - 0.5 * north.x);
  c += vec3f(0.08, 0.34, 0.20) * north.x * exp(-h * 2.0) * 0.55;
  return c + curtains(q);
}
/** The night over mountains and a frozen lake in the north. `q` from the window's middle in half its height. */
fn ground(q: vec2f) -> vec3f {
  let wide = 1.5 / view.ground.w;
  // What the lights throw on the snow.
  let light = vec3f(0.07, 0.29, 0.17) * north.x;
  let far = -0.33 + 0.34 * noise(vec2f(q.x * 1.6 + 2.0, 1.0)) + 0.09 * noise(vec2f(q.x * 5.0, 2.0)) + 0.02 * noise(vec2f(q.x * 17.0, 3.0));
  let shore = -0.40 + 0.03 * noise(vec2f(q.x * 2.0, 5.0));
  let bank = -0.70 + 0.10 * sin(q.x * 1.3 + 0.7) + 0.035 * noise(vec2f(q.x * 3.0, 8.0));
  var c = night(q);
  let slope = noise(vec2f(q.x * 9.0 + 6.0 * q.y, q.y * 13.0));
  c = mix(c, vec3f(0.15, 0.195, 0.285) * (0.65 + 0.5 * slope) + 0.45 * light, smoothstep(wide, -wide, q.y - far));
  // A far wood along the shore.
  let tree = 0.075 * (0.5 + 0.5 * hash(vec2f(floor(q.x * 26.0), 4.0)));
  let tip = shore + tree * (1.0 - 1.5 * abs(fract(q.x * 26.0) - 0.5));
  c = mix(c, vec3f(0.028, 0.052, 0.075) + 0.05 * light, smoothstep(wide, -wide, q.y - tip));
  // The frozen lake gives back the sky.
  let back = vec2f(q.x + 0.02 * noise(vec2f(q.x * 8.0, q.y * 40.0)), 2.0 * shore - q.y * 1.5 + 0.5 * shore);
  let ice = 0.52 * night(back) + vec3f(0.035, 0.05, 0.075) + 0.05 * smoothstep(0.5, 0.8, clouds(q * vec2f(2.0, 11.0) + 3.0));
  c = mix(c, ice, smoothstep(wide, -wide, q.y - shore));
  // The near bank.
  let drift = clouds(vec2f(q.x * 2.2, q.y * 7.0) + 2.0);
  let edge = smoothstep(0.10, 0.0, bank - q.y);
  let snow = vec3f(0.24, 0.29, 0.41) * (0.55 + 0.75 * drift) + light * (0.55 + 0.7 * edge) + 0.10 * edge;
  c = mix(c, snow, smoothstep(wide, -wide, q.y - bank));
  // Spruces, taller toward the sides.
  let stand = array<vec3f, 9>(vec3f(-1.66, -0.78, 0.56), vec3f(-1.50, -0.74, 0.38), vec3f(-1.41, -0.80, 0.47), vec3f(-1.19, -0.73, 0.27),
    vec3f(-1.05, -0.76, 0.19), vec3f(1.21, -0.75, 0.24), vec3f(1.38, -0.73, 0.43), vec3f(1.52, -0.80, 0.60), vec3f(1.68, -0.76, 0.35));
  for (var k = 0; k < 9; k++) {
    let s = stand[k];
    let p = (q - s.xy) / s.z;
    if (abs(p.x) < 0.3 && p.y < 1.05 && p.y > -0.1) {
      let one = spruce(p, f32(k) * 3.7, light, wide / s.z);
      c = mix(c, one.rgb, one.a);
    }
  }
  return c;
}

/** The window to the ground: pixels to its edge, inwards below 0. */
fn window_edge(pixel: vec2f) -> f32 {
  let round = 0.09 * view.ground.w;
  return length(max(abs(pixel - view.ground.xy) - view.ground.zw + round, vec2f(0.0))) - round;
}

@fragment fn sheet_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  let frame = window_edge(in.at.xy);
  if (frame < -1.0) {
    return vec4f(light_of(ground((in.at.xy - view.ground.xy) / view.ground.w * vec2f(1.0, -1.0))), 1.0);
  }
  let r = length(p);
  var c = space(p);
  let line = lines_at(p);
  let strong = length(line.yz);
  if (r > EARTH) {
    let gas = light_at(p);
    let edge = smoothstep(0.0, 1.2, view.low.x + view.nodes.x * view.cell - p.x);
    let shine = gas.rgb * (1.0 + 0.35 * exp(-max(p.x + 5.0, 0.0) / 3.0)) * edge * select(1.0, 0.22, view.shown > 0.5);
    c = c * pow(1.0 - min(0.95, max(shine.r, shine.g)), 2.0) + shine;
    if (view.shown > 1.5) {
      let j = gas.a / 14.0;
      c += (vec3f(0.20, 0.72, 1.0) * max(-j, 0.0) + vec3f(1.0, 0.42, 0.14) * max(j, 0.0)) * smoothstep(0.02, 0.2, abs(j)) * edge;
    }
  }
  c += sunshine(p);
  if (r > EARTH) {
    let gap = LINE / max(strong, 1e-5) / view.pixel;
    let away = abs(fract(line.x / LINE + 0.5) - 0.5) * gap;
    let thick = max(0.55, 0.0042 / view.pixel);
    let drawn = smoothstep(thick + 0.6, max(thick - 0.6, 0.0), away) * smoothstep(3.0, 14.0, gap) * smoothstep(0.02, 0.12, strong);
    let share = drawn * (0.22 + 0.5 * smoothstep(0.05, 1.6, strong)) * select(1.0, 1.35, view.shown > 0.5);
    c = mix(c, vec3f(0.68, 0.85, 1.0), min(share, 0.9));
    // Further out nothing of it is left.
    if (r < 2.0 * EARTH) {
      c += rim(p);
    }
  } else {
    c = mix(c + rim(p * (EARTH + 1e-4) / max(r, 1e-4)), earth(p), smoothstep(0.0, 1.5, (EARTH - r) / view.pixel));
  }
  // The window's rim and its shadow.
  c *= 1.0 - 0.5 * exp(-max(frame, 0.0) / (0.09 * view.ground.w));
  c = mix(c, vec3f(0.62, 0.72, 0.84), smoothstep(1.4, 0.4, abs(frame)));
  return vec4f(light_of(c), 1.0);
}

struct Streak { @builtin(position) at: vec4f, @location(0) side: vec2f, @location(1) @interpolate(flat) light: f32, }
/** A mote as a streak along its way, as long as it goes in a third of the time unit. */
@vertex fn mote_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) one: u32) -> Streak {
  let m = motes[one];
  let speed = length(m.way);
  let way = m.way / max(speed, 1e-4);
  let half = vec2f(0.17 * speed, 0.0) + max(0.009, 1.1 * view.pixel);
  let side = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  let world = m.at + side.x * half.x * way + side.y * half.y * vec2f(-way.y, way.x);
  let pixel = view.origin + world.x * view.across + world.y * view.up;
  let light = smoothstep(0.0, 0.5, m.age) * smoothstep(m.span, m.span - 1.0, m.age) * smoothstep(0.1, 0.6, speed)
    * smoothstep(EARTH + 0.05, EARTH + 0.2, length(m.at)) * select(1.0, 0.4, view.shown > 0.5);
  return Streak(vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), side, light);
}
@fragment fn mote_fragment(in: Streak) -> @location(0) vec4f {
  // Brightest at its head.
  let head = 0.5 + 0.5 * in.side.x;
  let shape = max(0.0, 1.0 - in.side.y * in.side.y) * head * head * smoothstep(1.0, 0.85, in.side.x);
  let outside = smoothstep(0.0, 1.5, window_edge(in.at.xy));
  return vec4f(light_of(vec3f(1.0, 0.80, 0.54) * 0.5 * sqrt(shape * in.light)) * outside, 0.0);
}
