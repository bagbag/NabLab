// A mountainside on a winter morning, cut open (runtime/field-avalanche.ts). Metres from the picture's lower left corner, y up.
// The cut is the plane the snow is worked out in and lies in blue shade; behind it the ground goes on for `BACK`, seen from a
// little above and lit by a low sun on the left. The snow's surface there is its height along the cut, with lumps drawn on it.
struct Stand { x: f32, half: f32, tree: f32, bears: f32, felt: f32, broken: f32, white: f32, load: i32, }
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a metre right, a metre up, the corner
  size: vec2f, cell: f32, time: f32,
  slope: vec4f, // its angle's sine and cosine, how far left of the right edge the level begins, the arc's radius
  dam: vec4f, // its middle, its height, its foot, whether there is one
  hand: vec4f, // where it is; 0 idle, 1 saws, 2 presses, 3 lets it snow; how far it reaches
  heights: array<vec4f, STANDS>, // of each stand: its foot, its height
}
@group(0) @binding(0) var<uniform> view: View;
// On the solver's nodes: how much of the place snow fills, and of that the weak layer, what is loose, and how fast it is.
@group(0) @binding(1) var snow: texture_2d<f32>;
// Where that snow lay at first: metres along the slope and out of the ground, times how much of the place it fills.
@group(0) @binding(2) var origin: texture_2d<f32>;
// The surface behind the cut: across, and from the cut to the far edge its height, how loose it is, where it lay.
@group(0) @binding(3) var relief: texture_2d<f32>;
@group(0) @binding(4) var haze: texture_2d<f32>;
@group(0) @binding(5) var air: texture_2d<f32>;
@group(0) @binding(6) var smooth_clamp: sampler;
@group(0) @binding(7) var<storage, read> stands: array<Stand>;
// The points of avalanche.wgsl, four rows each: where it is and how fast; ...; where it lay, its kind and its state.
@group(0) @binding(8) var<storage, read> points: array<vec4f>;
// What does not change while the view stays: the mountains with the share of the sky they hide, or the rock and the bank.
@group(1) @binding(0) var land: texture_2d<f32>;
// The sky with its clouds, coarser than the picture.
@group(1) @binding(1) var heaven: texture_2d<f32>;

const GROUND = 4.0;
/** From the cut to the far edge of the ground behind it, as the picture shows it, and how deep that is in metres. */
const BACK = vec2f(1.3, 3.1);
/** To the sun: left, up, and out of the picture. */
const SUN = vec3f(-0.66, 0.50, 0.56);
const WARM = vec3f(1.0, 0.93, 0.80);
const SHADE = vec3f(0.42, 0.56, 0.80);

fn light_of(c: vec3f) -> vec3f { return pow(clamp(c, vec3f(0.0), vec3f(1.0)), vec3f(2.2)); }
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
/** Metres a pixel is wide. */
fn pixel() -> f32 { return 1.0 / length(view.across); }
fn inside(rim: f32) -> f32 { return clamp(0.5 - rim / pixel(), 0.0, 1.0); }
fn turn(p: vec2f, a: f32) -> vec2f { return vec2f(cos(a) * p.x - sin(a) * p.y, sin(a) * p.x + cos(a) * p.y); }

struct Sheet { @builtin(position) at: vec4f, @location(0) world: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}

// ---- The place ----
/** The ground without its snow. */
fn ground(x: f32) -> f32 {
  let away = view.size.x - x;
  let end = view.slope.z - view.slope.w * view.slope.x;
  if (away >= view.slope.z) { return GROUND; }
  if (away >= end) {
    let n = (view.slope.z - away) / view.slope.w;
    return GROUND + view.slope.w * (1.0 - sqrt(1.0 - n * n));
  }
  return GROUND + view.slope.w * (1.0 - view.slope.y) + (end - away) * view.slope.x / view.slope.y;
}
/** Out of the ground, measured square to it. */
fn above(p: vec2f) -> f32 {
  let g = ground(p.x);
  let s = (ground(p.x + 0.5) - ground(p.x - 0.5));
  return (p.y - g) / sqrt(1.0 + s * s);
}
fn sky(p: vec2f) -> vec3f {
  let h = clamp(p.y / view.size.y, 0.0, 1.0);
  var c = mix(vec3f(0.93, 0.86, 0.76), vec3f(0.62, 0.77, 0.90), smoothstep(0.25, 0.62, h));
  c = mix(c, vec3f(0.24, 0.45, 0.72), smoothstep(0.5, 1.05, h));
  let away = length((p - vec2f(-4.0, 27.0)) * vec2f(0.8, 1.0));
  c += vec3f(0.24, 0.17, 0.07) * exp(-away / 14.0);
  // A few thin clouds, which drift.
  let q = turn(p, -0.12) + vec2f(0.12 * view.time, 0.0);
  let bent = q + vec2f(5.0 * noise(q * 0.07), 2.0 * noise(q * vec2f(0.1, 0.2) + 9.0));
  let veil = 0.55 * noise(bent * vec2f(0.045, 0.21)) + 0.28 * noise(bent * vec2f(0.13, 0.55) + 5.0) + 0.17 * noise(bent * vec2f(0.42, 1.3) + 8.0);
  return mix(c, vec3f(1.0, 0.97, 0.93), 0.6 * smoothstep(0.52, 0.80, veil) * smoothstep(0.42, 0.7, h));
}
/** Height of a mountain's face: a few broad buttresses with ribs on them. */
fn crag(q: vec2f) -> f32 {
  var p = q;
  var sum = 0.0;
  var share = 1.0;
  for (var k = 0; k < 4; k++) {
    // Each finer set of ribs runs off its rib to one side or the other.
    let side = select(-0.55, 0.55, (k & 1) == 0);
    let n = 2.0 * noise(vec2f(p.x + side * p.y, p.y * 0.35)) - 1.0;
    // Rounded backs: snow lies on them.
    sum += share * (1.0 - sqrt(n * n + 0.015));
    p = p * 2.1 + vec2f(11.3, 5.7);
    share *= 0.30;
  }
  return sum;
}
/** A range of peaks: its skyline is `line`, and below that its face, whose heights give light, shade and bare rock. */
fn range(p: vec2f, line: f32, seed: f32, scale: f32) -> vec3f {
  let down = line - p.y;
  let q = vec2f(p.x, down) / scale + seed;
  let e = 0.05;
  let here = crag(q);
  let dx = (crag(q + vec2f(e, 0.0)) - here) / e;
  let dy = (crag(q + vec2f(0.0, e)) - here) / e;
  // The sun stands on the left: what rises to the right faces it.
  let lit = smoothstep(-0.9, 1.1, dx + 0.3 * dy);
  let bare = 0.55 * smoothstep(1.75, 2.5, abs(dx) + 0.6 * abs(dy) + 0.9 * (noise(q * vec2f(14.0, 5.0)) - 0.5)) * smoothstep(0.0, 1.5, down);
  let white = mix(vec3f(0.52, 0.65, 0.84), vec3f(1.0, 0.955, 0.88), lit);
  let stone = mix(vec3f(0.40, 0.49, 0.63), vec3f(0.66, 0.62, 0.60), lit);
  return mix(white, stone, bare);
}
fn skyline(x: f32, seed: f32, wide: f32, tall: f32) -> f32 {
  let q = x / wide;
  let a = 1.0 - abs(2.0 * noise(vec2f(q, seed)) - 1.0);
  let b = 1.0 - abs(2.0 * noise(vec2f(q * 2.3 + 3.0, seed + 4.0)) - 1.0);
  let c = 1.0 - abs(2.0 * noise(vec2f(q * 5.9 + 1.0, seed + 8.0)) - 1.0);
  let d = noise(vec2f(q * 17.0, seed + 2.0));
  let f = noise(vec2f(q * 47.0, seed + 6.0));
  return tall * (0.58 * a + 0.25 * b + 0.10 * c + 0.05 * d + 0.02 * f);
}
/** Far spruces along a line, `tall` metres in the picture: how much of the place they cover, and how much snow they carry there. */
fn row(p: vec2f, line: f32, seed: f32, wide: f32, tall: f32) -> vec2f {
  var c = vec2f(0.0);
  for (var j = -1; j <= 1; j++) {
    let k = floor(p.x / wide) + f32(j);
    let own = hash(vec2f(k, seed));
    let x = p.x - (k + 0.2 + 0.6 * hash(vec2f(k, seed + 5.0))) * wide;
    let high = tall * (0.45 + 0.55 * own);
    let u = (p.y - line + 0.15 * tall) / high;
    if (u < 0.0 || u > 1.0) { continue; }
    let tier = fract(u * 7.0 + own);
    let reach = high * 0.21 * (1.0 - u) * (1.0 - 0.42 * tier) + 0.012 * high;
    let cover = inside(abs(x) - reach);
    c = vec2f(max(c.x, cover), mix(c.y, smoothstep(0.35, 0.95, tier) * (0.75 - 0.35 * sign(x)), cover));
  }
  return c;
}
/** The mountains and woods beyond, premultiplied, and in alpha how much of the sky they hide. */
fn far(p: vec2f) -> vec4f {
  var c = vec4f(0.0);
  let air = vec3f(0.80, 0.85, 0.90);
  let high = 7.5 + skyline(p.x + 31.0, 3.0, 15.0, 19.0);
  if (p.y < high + 0.2) {
    let face = mix(range(p, high, 11.0, 12.0), air, 0.40 + 0.48 * smoothstep(22.0, 7.0, p.y));
    c = mix(c, vec4f(face, 1.0), inside(p.y - high));
  }
  let low = 6.5 + skyline(p.x + 90.0, 21.0, 11.0, 8.5);
  if (p.y < low + 0.2) {
    let face = mix(range(p, low, 37.0, 8.0), air, 0.26 + 0.55 * smoothstep(12.0, 6.0, p.y));
    c = mix(c, vec4f(face, 1.0), inside(p.y - low));
  }
  // Woods on the other side of the valley, the nearer the darker.
  for (var k = 0; k < 3; k++) {
    let d = f32(k);
    let line = 9.2 - 1.25 * d + 1.6 * noise(vec2f(p.x * 0.09 + 7.0 * d, 40.0)) + 0.022 * p.x * (2.0 - d);
    let slope = inside(p.y - line);
    let trees = row(p, line, 60.0 + d, 0.42 + 0.16 * d, 1.7 + 0.6 * d);
    let field = mix(vec3f(0.80, 0.86, 0.94), vec3f(0.62, 0.73, 0.88), 0.3 + 0.3 * d) + 0.05 * noise(p * vec2f(0.7, 2.0));
    c = mix(c, vec4f(field, 1.0), slope);
    let green = mix(vec3f(0.42, 0.53, 0.62), vec3f(0.17, 0.27, 0.34), 0.5 * d);
    c = mix(c, vec4f(mix(green, vec3f(0.86, 0.89, 0.93), 0.55 * trees.y), 1.0), trees.x);
  }
  return c;
}
/** Folded beds of pale stone that dip into the mountain. */
fn rock(p: vec2f, deep: f32) -> vec3f {
  let q = turn(p, -0.30) + 1.6 * vec2f(noise(p * 0.12), noise(p * 0.12 + 40.0)) + 0.22 * noise(p * 1.1);
  let bed = q.y * 0.55 + 0.45 * sin(q.y * 0.9);
  let of_bed = hash(vec2f(floor(bed), 3.0));
  let sheet = fract(bed) * (3.0 + floor(4.0 * of_bed));
  var c = mix(vec3f(0.40, 0.42, 0.48), vec3f(0.60, 0.585, 0.58), of_bed);
  c *= 1.0 - 0.20 * smoothstep(0.09, 0.0, fract(bed)) + 0.08 * smoothstep(0.80, 1.0, fract(bed));
  c *= 1.0 - 0.06 * smoothstep(0.20, 0.0, fract(sheet));
  c *= 0.86 + 0.16 * noise(turn(q, 0.8) * vec2f(0.8, 2.3)) + 0.10 * noise(p * 5.0) + 0.05 * (noise(p * 23.0) - 0.5);
  return c * mix(1.0, 0.70, smoothstep(0.0, 4.0, deep));
}
/** The bank in front of the cut, which hides all but a band of the rock: how far below its edge a place lies. */
fn bank(p: vec2f) -> f32 {
  let s = (ground(p.x + 3.0) - ground(p.x - 3.0)) / 6.0;
  let edge = 0.5 * (ground(p.x - 3.0) + ground(p.x + 3.0)) - (2.1 + 0.55 * noise(vec2f(p.x * 0.16, 77.0)) + 0.15 * noise(vec2f(p.x * 0.9, 78.0))) * sqrt(1.0 + s * s);
  return edge - p.y;
}
/** Its snow lies in the mountain's own blue shade, smooth and fine-grained; only its edge reaches into the sun. */
fn bank_snow(p: vec2f, below: f32) -> vec3f {
  let sun = smoothstep(1.3, 0.15, below + 0.5 * (noise(vec2f(p.x * 0.35, 92.0)) - 0.5));
  var c = mix(vec3f(0.66, 0.76, 0.91), vec3f(0.55, 0.67, 0.86), smoothstep(1.0, 16.0, below));
  c = mix(c, vec3f(0.95, 0.945, 0.94), 0.75 * sun);
  return c * (0.985 + 0.018 * noise(p * 9.0) + 0.018 * noise(p * 31.0));
}

// ---- Snow ----
/** The surface `t` of the way from the cut to the far edge: its height, how loose it is, where it lay. */
fn surface(x: f32, t: f32) -> vec3f {
  // Beyond the solver's nodes the snow lies as it always did, joined to what lies at their edge.
  let within = clamp(x, 0.1, view.size.x - 0.1);
  let size = vec2f(textureDimensions(relief));
  let here = textureSampleLevel(relief, smooth_clamp, vec2f(within / view.size.x, (t * (size.y - 1.0) + 0.5) / size.y), 0.0).xyz;
  let past = abs(x - within);
  if (past == 0.0) { return here; }
  let drift = 0.4 * (noise(vec2f(x * 0.33, t * 3.8)) - 0.5) * smoothstep(0.0, 0.12, t);
  return vec3f(ground(x) + mix(here.x - ground(within), drift, smoothstep(0.0, 3.0, past)), here.y * smoothstep(3.0, 0.0, past), (view.size.x - x) * 1.2);
}
/** How much of the sun reaches a place on the ground: spruces, the hut and a wall stand in its way. */
fn sunned(x: f32, t: f32) -> f32 {
  var lit = 1.0;
  for (var k = 0; k < STANDS; k++) {
    let s = stands[k];
    let tall = view.heights[k].y;
    if (tall == 0.0) { continue; }
    let away = x + t * BACK.x - s.x - 0.5 * BACK.x;
    let back = (t - 0.5) * DEEP;
    // The shadow goes right and back into the picture, as long as the thing is tall.
    let u = away / (tall * select(1.25, 0.25, s.broken >= 0.0));
    if (u < -0.05 || u > 1.02) { continue; }
    let side = back - away * 0.62;
    let wide = select(s.half, 0.24 * tall * (1.0 - u) + 0.1, s.tree > 0.5);
    let rough = 0.35 * (noise(vec2f(away * 2.6, side * 2.6 + f32(k) * 7.0)) - 0.5);
    lit *= 1.0 - 0.92 * smoothstep(-0.05, 0.05, u) * smoothstep(1.02, 0.85, u) * smoothstep(0.18 + 0.3 * u, -0.18 - 0.3 * u, abs(side) - wide + rough) * smoothstep(-0.25, 0.5, back + 0.4 * rough);
  }
  return lit;
}
/** The ground behind the cut, `first` to `last` of the way to its far edge: its colour, and in alpha whether it is there. */
fn behind(p: vec2f, first: f32, last: f32) -> vec4f {
  // Nothing of it reaches higher than its far edge and a clod.
  if (p.y > max(max(surface(p.x, 0.5).x, surface(p.x - BACK.x, 0.5).x), ground(p.x) + 3.4) + BACK.y + 0.8) { return vec4f(0.0); }
  var before = first;
  var hit = -1.0;
  // The nearest miss, which softens the outline by a pixel.
  var near_miss = vec2f(1e9, 0.0);
  for (var k = 0; k <= 18; k++) {
    let t = mix(first, last, f32(k) / 18.0);
    let gap = p.y - t * BACK.y - surface(p.x - t * BACK.x, t).x;
    if (gap <= 0.0) { hit = t; break; }
    if (gap < near_miss.x) { near_miss = vec2f(gap, t); }
    before = t;
  }
  var there = 1.0;
  if (hit < 0.0) {
    there = 1.0 - near_miss.x / pixel();
    if (there <= 0.0) { return vec4f(0.0); }
    before = near_miss.y;
    hit = near_miss.y;
  }
  for (var k = 0; k < 5; k++) {
    let mid = 0.5 * (before + hit);
    if (p.y - mid * BACK.y <= surface(p.x - mid * BACK.x, mid).x) { hit = mid; } else { before = mid; }
  }
  let t = hit;
  let x = p.x - t * BACK.x;
  let here = surface(x, t);
  let e = max(0.08, 1.5 * pixel());
  let slope = vec2f(surface(x + e, t).x - surface(x - e, t).x, surface(x, t + e / DEEP).x - surface(x, max(t - e / DEEP, 0.0)).x) / (2.0 * e);
  let n = normalize(vec3f(-slope.x, 1.0, slope.y * 1.2));
  let direct = clamp(dot(n, normalize(SUN)), 0.0, 1.0) * sunned(x, t);
  let open = 0.62 + 0.38 * n.y;
  // Light that comes flat shows every drift: what faces away from it keeps the blue of the sky.
  let warm = smoothstep(0.30, 1.02, direct);
  var c = mix(SHADE * (0.72 + 0.36 * open), mix(vec3f(0.80, 0.83, 0.90), vec3f(1.0, 0.955, 0.865), warm), smoothstep(0.02, 0.50, direct));
  // Broken snow is dull between its clods.
  c *= 0.975 + (0.05 + 0.10 * here.y) * (noise(vec2f(here.z * 9.0, t * DEEP * 6.0)) - 0.25 * here.y);
  // Crystals that happen to face the sun: few, and only in its light.
  let grain = floor(vec2f(here.z, t * DEEP * 0.5) / 0.055);
  let glint = step(0.985, hash(grain)) * pow(0.5 + 0.5 * sin(view.time * 1.3 + 90.0 * hash(grain + 7.0)), 8.0);
  c += vec3f(0.35) * glint * direct * (1.0 - here.y);
  // The far edge falls off into the haze of the valley.
  return vec4f(mix(c, vec3f(0.80, 0.87, 0.95), 0.25 * smoothstep(0.5, 1.0, t)), there);
}
/** Of what lies on the solver's nodes: smooth over two of them, so that no cell shows. */
fn soft(from_: texture_2d<f32>, p: vec2f) -> vec4f {
  let size = vec2f(textureDimensions(from_));
  let q = p / view.cell;
  let i = floor(q);
  let f = q - i;
  let g = 1.0 - f;
  let low = g * g * g / 6.0 + 2.0 / 3.0 - 0.5 * f * f * (2.0 - f);
  let a = (i - 0.5 + (2.0 / 3.0 - 0.5 * f * f * (2.0 - f)) / low) / size;
  let b = (i + 1.5 + f * f * f / 6.0 / (1.0 - low)) / size;
  return mix(mix(textureSampleLevel(from_, smooth_clamp, b, 0.0), textureSampleLevel(from_, smooth_clamp, vec2f(a.x, b.y), 0.0), low.x),
    mix(textureSampleLevel(from_, smooth_clamp, vec2f(b.x, a.y), 0.0), textureSampleLevel(from_, smooth_clamp, a, 0.0), low.x), low.y);
}
/** Snow in the cut, premultiplied: strata, the weak layer, cracks and what is loose. */
fn cut_face(p: vec2f) -> vec4f {
  let g = ground(p.x);
  // What lies there without being worked out: a firm crust on the rock.
  let crust = inside(p.y - g - 0.02) * inside(g - p.y - 0.42 - 0.22 * noise(vec2f(p.x * 0.8, 3.0)) - 0.08 * noise(vec2f(p.x * 4.0, 8.0)));
  let ice = mix(vec3f(0.50, 0.63, 0.83), vec3f(0.33, 0.46, 0.68), smoothstep(0.0, 0.5, g - p.y)) * (0.95 + 0.10 * noise(p * 9.0));
  let under = vec4f(ice, 1.0) * crust;
  if (p.x < 0.0 || p.x > view.size.x || p.y > view.size.y) { return under; }
  let here = soft(snow, p);
  if (here.x < 0.01) { return under; }
  let edge = 0.10 + 0.5 * pixel() / view.cell;
  let top = surface(p.x, 0.0).x;
  let fill = mix(inside(p.y - top), smoothstep(ISO - edge, ISO + edge, here.x), smoothstep(0.3, 0.6, top - g));
  // Grains on their way through the air are a veil.
  let veil = 0.75 * smoothstep(0.02, ISO, here.x);
  let light = exp(-max(top - p.y, 0.0) / 1.3);
  var c = mix(vec3f(0.36, 0.50, 0.74), vec3f(0.70, 0.81, 0.95), light);
  let was = soft(origin, p).xy / here.x;
  let weak = clamp(here.y / here.x, 0.0, 1.0);
  let loose = clamp(here.z / here.x, 0.0, 1.0);
  // Each snowfall left its own line, which a block keeps as it rides.
  let bed = was.y * 2.6 + 0.35 * noise(vec2f(was.x * 0.35, 5.0));
  let layered = 0.10 * (hash(vec2f(floor(bed), 9.0)) - 0.5) - 0.07 * smoothstep(0.12, 0.0, fract(bed));
  // How far it has come: a crack through the slab is a dark line, and so is the gap below it, until all of it runs.
  let gone = smoothstep(3.0, 9.0, abs(was.x - (view.size.x - p.x) / view.slope.y));
  c *= 1.0 + layered * (1.0 - loose);
  c *= 0.975 + 0.05 * noise(p * 19.0);
  // Between the lumps of broken snow (`lump_fragment`) lies blue shade.
  c = mix(c, mix(vec3f(0.52, 0.65, 0.86), vec3f(0.70, 0.80, 0.94), light), smoothstep(0.2, 0.9, loose));
  c *= 1.0 - 0.20 * smoothstep(0.15, 0.6, loose) * smoothstep(1.0, 0.6, loose) * (1.0 - weak) * (1.0 - gone);
  // The weak layer: coarse crystals with much air between them, blue; once it has broken, a dark gap.
  let coarse = noise(was * vec2f(3.6, 8.0)) * 0.7 + 0.3 * noise(was * vec2f(9.0, 14.0));
  let held = mix(vec3f(0.10, 0.44, 0.72), vec3f(0.46, 0.84, 0.95), smoothstep(0.35, 0.75, coarse));
  c = mix(c, mix(held, vec3f(0.07, 0.12, 0.25) * (0.8 + 0.5 * coarse), smoothstep(0.3, 0.7, loose)), smoothstep(0.35, 0.65, weak) * (1.0 - gone));
  // The sun just catches the edge of the cut.
  c = mix(c, WARM, 0.75 * smoothstep(0.10, 0.02, top - p.y));
  let all = max(fill, veil * (1.0 - fill));
  return vec4f(mix(vec3f(0.93, 0.95, 0.98), c, fill), 1.0) * all + under * (1.0 - all);
}
fn earth(p: vec2f) -> vec3f { return mix(vec3f(0.25, 0.235, 0.25), vec3f(0.40, 0.37, 0.355), noise(p * 2.6)) * (0.8 + 0.4 * noise(p * 9.0)); }

@fragment fn heaven_fragment(in: Sheet) -> @location(0) vec4f { return vec4f(sky(in.world), 1.0); }
@fragment fn land_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  let g = ground(p.x);
  if (p.y > g) { return far(p); }
  let front = bank(p);
  // Where the bank begins it throws a little shade into the cut.
  let c = rock(p, g - p.y) * (1.0 - 0.35 * smoothstep(-0.5, 0.0, front));
  return vec4f(mix(c, bank_snow(p, max(front, 0.0)), inside(-front)), 1.0);
}
@fragment fn sheet_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  if (p.y < ground(p.x)) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  let near_ = behind(p, 0.0, 1.0);
  if (near_.a >= 1.0) { return vec4f(light_of(near_.rgb), 1.0); }
  let still = textureLoad(land, vec2i(in.at.xy), 0);
  let beyond = still.rgb + (1.0 - still.a) * textureSampleLevel(heaven, smooth_clamp, in.at.xy / view.raster, 0.0).rgb;
  return vec4f(light_of(mix(beyond, near_.rgb, near_.a)), 1.0);
}

// ---- What stands ----
struct Thing { @builtin(position) at: vec4f, @location(0) own: vec2f, @location(1) @interpolate(flat) k: u32, }
/** How far a spruce leans to the left, in radians: bent by the snow, then thrown over. */
fn lean(s: Stand) -> f32 {
  let bent = min(1.0, s.felt / s.bears);
  if (s.broken < 0.0) { return 0.5 * bent * bent; }
  let fall = clamp(s.broken / 1.1, 0.0, 1.0);
  return mix(0.5, 1.42, fall * fall * (3.0 - 2.0 * fall));
}
/** Not the wall: it stands in the cut (`cloud_fragment`). */
@vertex fn thing_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Thing {
  let s = stands[i];
  let tall = view.heights[i].y;
  let shown = select(1.0, 0.0, i == WALL);
  let own = shown * vec2f(mix(-1.0, 1.0, f32(k & 1u)) * max(0.5 * tall, 1.6 * s.half), mix(-0.15, 1.25, f32(k >> 1u)) * tall);
  let world = vec2f(s.x, view.heights[i].x) + 0.5 * BACK + select(own, turn(own, lean(s)), s.tree > 0.5);
  let pixel_ = view.origin + world.x * view.across + world.y * view.up;
  return Thing(vec4f(pixel_ / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), own, i);
}
/** A spruce: boughs that hang and carry snow, sun from the left. */
fn spruce(q: vec2f, s: Stand, high: f32, seed: f32) -> vec4f {
  // Bent while it stands: its top goes further than its foot.
  let bend = select(0.0, 0.35 * pow(min(1.0, s.felt / s.bears), 2.0), s.broken < 0.0);
  let sway = 0.006 * sin(view.time * 1.1 + seed) * high;
  var p = q + vec2f((bend * high + sway) * pow(max(q.y / high, 0.0), 2.0), 0.0);
  var c = vec4f(0.0);
  // The trunk.
  let trunk = inside(abs(p.x) - 0.022 * high * (1.0 - p.y / high)) * step(-0.12 * high, p.y) * step(p.y, 0.95 * high);
  let bark = mix(vec3f(0.36, 0.27, 0.23), vec3f(0.13, 0.11, 0.13), smoothstep(-0.02 * high, 0.02 * high, p.x)) * (0.8 + 0.4 * noise(p * vec2f(14.0, 4.0)));
  c = mix(c, vec4f(bark, 1.0), trunk);
  // Whorls from the lowest up, each over the one below it.
  let count = 13;
  for (var k = 0; k < count; k++) {
    let f = (f32(k) + 0.5) / f32(count);
    let tip = high * (0.10 + 0.92 * f) + 0.13 * high * (1.0 - 0.5 * f);
    let long = high * (0.235 * pow(1.0 - f, 0.85) + 0.018) * (0.86 + 0.28 * hash(vec2f(f32(k), seed)));
    let x = p.x / long;
    if (abs(x) > 1.15) { continue; }
    let side = sign(p.x);
    // Its boughs droop and turn up a little at their ends.
    let droop = high * (0.145 - 0.05 * f) * (abs(x) * 1.15 - 0.42 * x * x);
    let up = p.y - (tip - droop);
    if (up > 0.02 * high || up < -0.13 * high) { continue; }
    let own = noise(vec2f(p.x * 5.5 / (0.35 + 0.065 * high) + 17.0 * f32(k), seed));
    let teeth = noise(vec2f(p.x * 21.0 + 31.0 * f32(k), seed + 3.0));
    let thick = high * (0.082 - 0.03 * f) * (1.0 - 0.55 * abs(x)) * (0.55 + 0.6 * own + 0.35 * teeth);
    let cover = inside(up) * inside(-up - thick) * inside((abs(x) - 0.93 - 0.14 * teeth) * long);
    if (cover <= 0.0) { continue; }
    let deep = -up / max(thick, 0.01);
    let lit = smoothstep(0.55, -0.75, x);
    let needle = noise(vec2f(p.x * 30.0 + 9.0 * p.y, p.y * 9.0));
    var green = mix(vec3f(0.065, 0.12, 0.155), vec3f(0.24, 0.33, 0.24), lit * (0.45 + 0.7 * needle)) * mix(1.12, 0.62, deep);
    // Snow lies on the bough, thicker the more dust came down on it.
    let load = 0.24 + 0.6 * s.white;
    let white = smoothstep(load + 0.16, load - 0.08, deep + 0.45 * (noise(vec2f(p.x * 3.8, f32(k) * 5.0 + seed)) - 0.5) + 0.2 * (teeth - 0.5));
    let snowy = mix(vec3f(0.53, 0.65, 0.85), vec3f(1.0, 0.965, 0.90), smoothstep(0.15, 0.85, lit + 0.25 * (own - 0.5)));
    green = mix(green, snowy, white);
    c = mix(c, vec4f(green, 1.0), cover);
  }
  return c;
}
fn box(p: vec2f, half: vec2f) -> f32 { let d = abs(p) - half; return max(d.x, d.y); }
/** Logs lying on each other, the end of each a disc at the corner. */
fn logs(p: vec2f, half: vec2f) -> vec3f {
  let n = p.y / 0.27;
  let round = 1.0 - pow(2.0 * fract(n) - 1.0, 2.0);
  let own = hash(vec2f(floor(n), 5.0));
  let grain = noise(vec2f(p.x * 1.6 + 20.0 * own, p.y * 40.0));
  var c = mix(vec3f(0.20, 0.115, 0.075), vec3f(0.62, 0.39, 0.235), 0.25 + 0.55 * round * (0.6 + 0.4 * grain)) * (0.82 + 0.3 * own);
  c *= mix(1.0, 0.42, smoothstep(0.30, 0.0, half.y - p.y + 0.0) * 0.9);
  return c * mix(1.12, 0.80, smoothstep(-half.x, half.x, p.x));
}
/** An empty hut with its shutters closed. Broken, its walls lean and its roof has slid off to the left. */
fn hut(q: vec2f, s: Stand) -> vec4f {
  let fall = select(0.0, smoothstep(0.0, 1.0, s.broken / 1.3), s.broken >= 0.0);
  let wall = 2.45;
  let half = s.half;
  // Pushed over like a frame without braces.
  var p = q + vec2f(0.95 * fall * q.y, 0.0);
  p.y = p.y / (1.0 - 0.42 * fall);
  var c = vec4f(0.0);
  let mid = vec2f(p.x, p.y - 0.5 * wall);
  let body = inside(box(mid, vec2f(half, 0.5 * wall)));
  c = mix(c, vec4f(logs(vec2f(p.x, mid.y), vec2f(half, 0.5 * wall)), 1.0), body);
  // The gable, boarded upright.
  let roof = 1.75;
  let gable = inside(p.y - wall - roof * (1.0 - abs(p.x) / half)) * step(wall, p.y);
  let board = fract(p.x / 0.24);
  let plank = mix(vec3f(0.27, 0.165, 0.11), vec3f(0.55, 0.355, 0.225), 0.4 + 0.6 * noise(vec2f(p.x * 30.0, p.y * 2.0))) * (0.75 + 0.25 * smoothstep(0.0, 0.12, board)) * (0.85 + 0.3 * hash(vec2f(floor(p.x / 0.24), 2.0)));
  c = mix(c, vec4f(plank * mix(1.1, 0.78, smoothstep(-half, half, p.x)), 1.0), gable);
  // Shutters, painted green, and a door.
  for (var k = 0; k < 2; k++) {
    let w = p - vec2f(select(-1.45, 1.45, k == 1), 1.32);
    let frame = inside(box(w, vec2f(0.50, 0.46)));
    let leaf = inside(box(w, vec2f(0.43, 0.39)));
    c = mix(c, vec4f(vec3f(0.72, 0.66, 0.56), 1.0), frame);
    c = mix(c, vec4f(vec3f(0.12, 0.30, 0.25) * (0.75 + 0.35 * step(0.18, fract(w.y / 0.13))) * (1.0 - 0.6 * smoothstep(0.03, 0.0, abs(w.x))), 1.0), leaf);
    c = mix(c, vec4f(0.95, 0.94, 0.93, 1.0), inside(box(w + vec2f(0.0, 0.40), vec2f(0.56, 0.07 + 0.02 * noise(p * 6.0)))));
  }
  let door = p - vec2f(0.0, 0.93);
  c = mix(c, vec4f(vec3f(0.30, 0.18, 0.115) * (0.8 + 0.3 * step(0.1, fract(door.x / 0.21))), 1.0), inside(box(door, vec2f(0.47, 0.93))));
  c = mix(c, vec4f(0.80, 0.70, 0.45, 1.0), inside(length(door - vec2f(0.32, 0.0)) - 0.05));
  // The chimney and the roof with its snow, which slide off together.
  let r = turn(q + vec2f(2.3 * fall, 1.75 * fall * fall), -0.33 * fall);
  let stack = r - vec2f(1.15, 4.0);
  let stone = mix(vec3f(0.33, 0.33, 0.37), vec3f(0.55, 0.52, 0.50), hash(floor(stack / vec2f(0.26, 0.17) + vec2f(0.5 * floor(stack.y / 0.17), 0.0))));
  c = mix(c, vec4f(stone * mix(1.15, 0.7, smoothstep(-0.3, 0.3, stack.x)), 1.0), inside(box(stack, vec2f(0.33, 0.85))) * step(0.0, r.y - wall - roof * (1.0 - abs(r.x) / half)));
  c = mix(c, vec4f(0.98, 0.95, 0.90, 1.0), inside(length((stack - vec2f(0.0, 0.88)) * vec2f(1.0, 1.7)) - 0.42) * step(0.82, stack.y));
  let pitch = r.y - wall - roof * (1.0 - abs(r.x) / half);
  let eave = half + 0.5;
  let rafters = inside(pitch - 0.16) * inside(-pitch - 0.04) * inside(abs(r.x) - eave);
  c = mix(c, vec4f(0.23, 0.15, 0.11, 1.0), rafters);
  let deep = 0.52 + 0.30 * s.white + 0.07 * noise(vec2f(r.x * 1.7, 2.0));
  let end = eave + 0.10 - 0.12 * pow((pitch - 0.16) / deep * 2.0 - 1.0, 2.0);
  let cap = inside(0.16 - pitch) * inside(pitch - 0.16 - deep * smoothstep(0.0, 0.35, end - abs(r.x) + 0.15)) * inside(abs(r.x) - end);
  let bright = smoothstep(0.35, -0.35, r.x) * smoothstep(-0.2, 0.5, (pitch - 0.16) / deep);
  c = mix(c, vec4f(mix(vec3f(0.55, 0.67, 0.87), vec3f(1.0, 0.965, 0.90), 0.12 + 0.88 * bright), 1.0), cap);
  // Icicles.
  let cell = floor(r.x / 0.17);
  let ice = inside(abs(fract(r.x / 0.17) - 0.5) * 0.17 - 0.035 * (1.0 + pitch / (0.12 + 0.42 * hash(vec2f(cell, 8.0))))) * step(pitch, 0.0) * inside(abs(r.x) - eave) * step(half * 0.98, abs(r.x));
  c = mix(c, vec4f(0.80, 0.90, 0.98, 1.0), 0.8 * ice);
  return c;
}
/** A wall of stone with snow on it, seen from its end; broken, a heap of its stones. */
fn wall(q: vec2f, s: Stand, tall: f32) -> vec4f {
  let fall = select(0.0, smoothstep(0.0, 0.7, s.broken), s.broken >= 0.0);
  let row_ = floor(q.y / 0.36);
  // The upper rows slide off further.
  let p = q + vec2f(fall * (0.35 * row_ + 1.6 * hash(vec2f(row_, 4.0))), 0.16 * fall * row_);
  let up = vec2f(p.x, q.y / (1.0 - 0.55 * fall));
  let block = vec2f(floor(up.x / 0.52 + 0.5 * row_), row_);
  let joint = min(fract(up.x / 0.52 + 0.5 * row_), fract(up.y / 0.36));
  let stone = mix(vec3f(0.36, 0.39, 0.47), vec3f(0.57, 0.57, 0.60), hash(block)) * (0.82 + 0.3 * noise(q * 6.0)) * (0.62 + 0.38 * smoothstep(0.0, 0.12, joint)) * mix(1.12, 0.8, smoothstep(-s.half, s.half, up.x));
  let body = inside(box(up - vec2f(0.0, 0.5 * tall - 0.6), vec2f(s.half, 0.5 * tall + 0.6)));
  let cap = inside(length((up - vec2f(0.0, tall)) * vec2f(1.0, 2.0)) - 1.25 * s.half) * step(tall - 0.05, up.y) * (1.0 - fall);
  return mix(vec4f(stone, 1.0) * body, vec4f(mix(vec3f(0.60, 0.71, 0.89), vec3f(1.0, 0.965, 0.90), smoothstep(0.4, -0.3, up.x)), 1.0), cap);
}
@fragment fn thing_fragment(in: Thing) -> @location(0) vec4f {
  let s = stands[in.k];
  let tall = view.heights[in.k].y;
  var c: vec4f;
  if (s.tree > 0.5) { c = spruce(in.own, s, tall, f32(in.k) * 13.0); } else { c = hut(in.own, s); }
  return vec4f(light_of(c.rgb) * c.a, c.a);
}

// ---- In front of what stands: the near half of the ground and the cut, the lumps in it, then the powder and the wall ----
/** One size of the powder's bulges, `p` in bulges: the way out of the round lump a place lies on, and how far that stands out. */
fn bulge(p: vec2f) -> vec3f {
  let i = floor(p);
  var sum = vec3f(0.0);
  for (var k = 0; k < 9; k++) {
    let q = i + vec2f(f32(k % 3), f32(k / 3)) - 1.0;
    let away = p - q - 0.1 - 0.8 * vec2f(hash(q), hash(q + 37.0));
    // Lumps of many sizes, which melt into each other where they meet.
    sum += exp(-6.5 * (0.7 + 0.9 * hash(q + 71.0)) * dot(away, away)) * vec3f(away, 1.0);
  }
  return vec3f(sum.xy / max(sum.z, 1e-4), clamp(1.0 + 0.30 * log(max(sum.z, 1e-4)), 0.0, 1.0));
}
/** Bulges on bulges, as a cauliflower has them: the way they face, and how far they stand out. */
fn billow(p: vec2f) -> vec3f {
  let q = p + 1.3 * vec2f(noise(p * 0.45), noise(p * 0.45 + 20.0)) + 0.5 * vec2f(noise(p * 1.5 + 5.0), noise(p * 1.5 + 50.0)) + 0.13 * vec2f(noise(p * 4.7 + 5.0), noise(p * 4.7 + 50.0));
  let large = bulge(turn(q, 0.4) / 3.4);
  let middle = bulge(turn(q, 1.3) / 1.55 + 7.0);
  let small = bulge(turn(q, 2.2) / 0.68 + 3.0);
  let way = turn(large.xy, -0.4) * 1.0 + turn(middle.xy, -1.3) * 0.62 + turn(small.xy, -2.2) * 0.34;
  return vec3f(way, 0.5 * large.z + 0.32 * middle.z + 0.18 * small.z);
}
fn powder(p: vec2f) -> vec4f {
  if (any(p < vec2f(0.0)) || any(p > view.size)) { return vec4f(0.0); }
  // On a thin cover the powder ends at the snow, not in the steps of the air's cells: there it is read a little higher.
  let top = surface(p.x, 0.0).x;
  let bare = 1.0 - smoothstep(0.3, 0.6, top - ground(p.x));
  let uv = vec2f(p.x, mix(p.y, max(p.y, top + 1.5 * DUST_CELL), bare)) / (DUST_CELL * vec2f(textureDimensions(haze)));
  let here = textureSampleLevel(haze, smooth_clamp, uv, 0.0);
  if (here.x < 0.004) { return vec4f(0.0); }
  // The bulges drift with the air: two sets take turns, each starting afresh while unseen.
  let drift = textureSampleLevel(air, smooth_clamp, uv, 0.0).xy;
  let turns = view.time / 1.6;
  let a = fract(turns);
  let b = fract(turns + 0.5);
  let own = mix(billow(p - 1.6 * drift * (a - 0.5) + 31.0 * floor(turns)), billow(p - 1.6 * drift * (b - 0.5) + 31.0 * floor(turns + 0.5) + 13.0), abs(2.0 * a - 1.0));
  // Where little hangs in the air only the middles of the bulges are thick enough to see: so the cloud has a round, clear edge.
  let much = 1.0 - exp(-1.3 * here.x);
  let thick = smoothstep(0.52, 0.80, much + 0.62 * own.z);
  // Snow dust throws nearly all light on: bright where it faces the sun, blue where it lies in its own shade.
  let facing = clamp(0.47 + 0.95 * dot(own.xy, vec2f(-0.72, 0.69)), 0.0, 1.0);
  let sun = smoothstep(0.18, 0.85, facing * (0.55 + 0.45 * here.z) + 0.22 * here.z);
  let shade = mix(vec3f(0.47, 0.60, 0.82), vec3f(0.72, 0.82, 0.96), clamp(0.55 * here.y + 0.6 * own.z, 0.0, 1.0));
  let c = mix(shade, vec3f(1.0, 0.975, 0.925), sun);
  // The air ends at the edges of what is worked out; the cloud thins out there.
  let edge = smoothstep(0.0, 2.5, p.x) * smoothstep(0.0, 2.5, view.size.x - p.x);
  let above = smoothstep(0.0, 0.08, p.y - mix(ground(p.x), top, bare));
  return vec4f(c, thick * edge * above * smoothstep(0.004, 0.05, here.x));
}
@fragment fn near_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  let g = ground(p.x);
  var c = vec4f(0.0);
  let floor_ = behind(p, 0.0, 0.48);
  c = vec4f(light_of(floor_.rgb), 1.0) * floor_.a;
  if (view.dam.w > 0.5) {
    let deep = (view.dam.z + view.dam.y - p.y - abs(p.x - view.dam.x)) * 0.7071;
    c = mix(c, vec4f(light_of(mix(vec3f(0.93, 0.945, 0.97), earth(p), smoothstep(0.12, 0.30, deep + 0.12 * noise(p * 3.0)))), 1.0), inside(-deep));
  }
  if (p.y < g) { c = vec4f(light_of(textureLoad(land, vec2i(in.at.xy), 0).rgb), 1.0); }
  if (view.hand.z == 2.0) {
    // A boulder let down on the snow.
    let q = (p - view.hand.xy - vec2f(0.0, view.hand.w)) / view.hand.w;
    let rim = length(q * vec2f(0.92, 1.05)) - 0.92 + 0.12 * (noise(q * 2.6 + 4.0) - 0.5);
    let stone = mix(vec3f(0.26, 0.29, 0.36), vec3f(0.63, 0.60, 0.57), smoothstep(-0.9, 0.9, dot(q, vec2f(-0.6, 0.7)) + 0.5 * (noise(q * 4.0) - 0.5))) * (0.85 + 0.3 * noise(q * 13.0));
    c = mix(c, vec4f(light_of(stone), 1.0), inside(rim * view.hand.w));
  }
  let cut = cut_face(p);
  if (cut.a > 0.0) { c = c * (1.0 - cut.a) + vec4f(light_of(cut.rgb / cut.a), 1.0) * cut.a; }
  if (view.hand.z == 1.0) {
    // The saw's blade in the weak layer.
    let q = turn(p - view.hand.xy, -atan2(view.slope.x, view.slope.y));
    let blade = inside(abs(q.x) - view.hand.w) * inside(abs(q.y) - 0.07 - 0.05 * abs(2.0 * fract(q.x * 4.0) - 1.0));
    c = mix(c, vec4f(light_of(vec3f(1.0, 0.72, 0.25)), 1.0), blade);
  }
  return c;
}
struct Lump { @builtin(position) at: vec4f, @location(0) world: vec2f, @location(1) own: vec2f, @location(2) @interpolate(flat) shape: vec4f, }
/** Broken snow is full of lumps: some of the solver's points, each drawn as one, large ones first. */
@vertex fn lump_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Lump {
  let n = 4u * ((i * 7919u) % (arrayLength(&points) / 4u - NEW_SNOW));
  let p = points[n].xy;
  let here = textureLoad(snow, vec2i(clamp(p / view.cell, vec2f(0.0), view.size / view.cell - 1.0)), 0);
  let loose = here.z / max(here.x, 0.01);
  // Only where all is broken and on its way, and small where little snow flies.
  let gone = smoothstep(1.0, 5.0, abs(points[n + 3u].x - (view.size.x - p.x) / view.slope.y));
  let size = gone * mix(0.62, 0.12, pow(f32(i) / f32(LUMPS), 0.3)) * smoothstep(0.6, 0.95, loose) * smoothstep(0.02, 0.30, here.x);
  let own = 1.25 * (2.0 * vec2f(f32(k & 1u), f32(k >> 1u)) - 1.0);
  let world = p + size * own;
  let pixel_ = view.origin + world.x * view.across + world.y * view.up;
  // It rolls as it goes.
  return Lump(vec4f(pixel_ / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), world, own, vec4f(size, f32(i % 97u), 0.8 * p.x, smoothstep(1.6, 0.0, surface(p.x, 0.0).x - p.y)));
}
@fragment fn lump_fragment(in: Lump) -> @location(0) vec4f {
  let size = in.shape.x;
  if (size < 0.02 || in.world.y < ground(in.world.x)) { return vec4f(0.0); }
  let q = turn(in.own, in.shape.z) + in.shape.y;
  let long = length(in.own) + 0.75 * (noise(q * 1.3) - 0.5) + 0.30 * (noise(q * 3.7) - 0.5);
  let cover = inside((long - 0.88) * size);
  if (cover <= 0.0) { return vec4f(0.0); }
  // Lit from the upper left, blue below; the deeper in the heap, the less.
  let lit = smoothstep(-0.65, 0.75, dot(in.own, vec2f(-0.60, 0.72)) + 0.9 * (noise(q * 2.6) - 0.5));
  let c = mix(vec3f(0.60, 0.72, 0.90), mix(vec3f(0.84, 0.90, 0.975), vec3f(1.0, 0.985, 0.95), in.shape.w), lit);
  return vec4f(light_of(c), 1.0) * cover;
}
@fragment fn cloud_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  let cloud = powder(p);
  let c = vec4f(light_of(cloud.rgb), 1.0) * cloud.a;
  let s = stands[WALL];
  let tall = view.heights[WALL].y;
  if (tall == 0.0 || abs(p.x - s.x) > tall + 1.0) { return c; }
  // The wall shows through the powder as long as it holds, so that one sees what saves the hut.
  let stone = wall(p - vec2f(s.x, view.heights[WALL].x), s, tall) * inside(ground(p.x) - p.y);
  let shown = stone.a * mix(1.0 - 0.15 * cloud.a, 1.0 - cloud.a, step(0.0, s.broken));
  return c * (1.0 - shown) + vec4f(light_of(stone.rgb / max(stone.a, 0.01)), 1.0) * shown;
}
