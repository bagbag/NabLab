// A tree in a storm at dusk, its ground cut open (runtime/field-tree.ts). Metres from the foot of the trunk, y up. Colours are
// mixed as the eye sees them and leave through `light_of`. fields/fringes.wgsl is before it.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a metre right, a metre up, the foot of the trunk
  time: f32, dark: f32, shown: f32, ground: f32, // dark: how far the storm has come up; shown: 0 the tree, 1 its forces, 2 the wind
  gone: f32, lifts: f32, reach: f32, depth: f32, // metres the clouds went and the root plate rose; how far and deep that goes
  gust: f32, free: f32, pad0: f32, pad1: f32, // m/s now, and what counts as free wind
}
struct Beam {
  low: vec4f, high: vec4f, // both ends: x, y, which way the wood goes there, how thick it is
  load: vec4f, // over its strength: pulled along, bent at the low and the high end; then what it is: 0 wood, 1 a root
  own: vec4f, // metres from the low end of its branch, a number of its own, whether each end is torn
}
struct Twig { at: vec2f, turned: f32, share: f32, stem: vec2f, pad: vec2f, } // a node that bears leaves, how many are left, and where the trunk is beside it
struct Drift { at: vec2f, age: f32, own: f32, }
struct Plate { at: vec2f, turned: f32, rest: f32, } // of the root plate, from its left end: a node, and where it lay
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> beams: array<Beam>;
@group(0) @binding(2) var<storage, read> twigs: array<Twig>;
@group(0) @binding(3) var<storage, read> leaves: array<Drift>;
@group(0) @binding(4) var<storage, read> motes: array<vec4f>; // where, and how fast
@group(0) @binding(5) var<storage, read> plate: array<Plate>;
@group(0) @binding(6) var<storage, read> air: array<vec2f>;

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
fn placed(world: vec2f) -> vec4f {
  let pixel = view.origin + world.x * view.across + world.y * view.up;
  return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
/** Metres a pixel is wide. */
fn pixel() -> f32 { return 1.0 / length(view.across); }
fn inside(rim: f32) -> f32 { return clamp(0.5 - rim / pixel(), 0.0, 1.0); }
fn forces() -> bool { return view.shown == 1.0; }
fn windy() -> bool { return view.shown == 2.0; }
fn turn(p: vec2f, a: f32) -> vec2f { return vec2f(cos(a) * p.x - sin(a) * p.y, sin(a) * p.x + cos(a) * p.y); }
/** The air's velocity at a place. */
fn wind_at(p: vec2f) -> vec2f {
  let g = clamp((p - vec2f(AIR_LEFT, 0.0)) / AIR_CELL - 0.5, vec2f(0.0), vec2f(AIR) - 1.01);
  let i = vec2u(g);
  let f = fract(g);
  let k = i.y * AIR.x + i.x;
  return mix(mix(air[k], air[k + 1u], f.x), mix(air[k + AIR.x], air[k + AIR.x + 1u], f.x), f.y);
}

// ---- What lies behind and below ----
const SUN = vec2f(34.0, 3.0);
fn sky(p: vec2f) -> vec3f {
  let h = clamp(p.y / 36.0, 0.0, 1.0);
  let away = length((p - SUN) * vec2f(0.6, 1.0));
  var c = mix(vec3f(0.95, 0.63, 0.42), vec3f(0.62, 0.45, 0.50), smoothstep(0.0, 0.24, h));
  c = mix(c, vec3f(0.32, 0.36, 0.52), smoothstep(0.14, 0.6, h));
  c = mix(c, vec3f(0.17, 0.23, 0.38), smoothstep(0.5, 1.0, h));
  // In the storm only a gap over the horizon stays light.
  var dim = mix(vec3f(0.80, 0.55, 0.40), vec3f(0.40, 0.36, 0.42), smoothstep(0.0, 0.16, h));
  dim = mix(dim, vec3f(0.20, 0.24, 0.32), smoothstep(0.10, 0.45, h));
  dim = mix(dim, vec3f(0.10, 0.125, 0.19), smoothstep(0.4, 1.0, h));
  c = mix(c, dim, view.dark);
  c += vec3f(0.40, 0.21, 0.06) * exp(-away / 11.0) * (1.0 - 0.35 * view.dark);
  // Clouds: thin bands in the breeze, heavy ones in the storm, lit from below where the sun went.
  let q = vec2f(p.x - 0.22 * view.gone, p.y);
  let bent = q + vec2f(4.0 * noise(q * 0.06), 0.0);
  // The finer the less level, or they would lie in rows.
  let slant = turn(bent, 0.5);
  let cloud = 0.50 * noise(bent * vec2f(0.05, 0.15) + 7.0) + 0.27 * noise(bent * vec2f(0.13, 0.36) + 2.0) + 0.15 * noise(slant * vec2f(0.31, 0.7)) + 0.08 * noise(slant.yx * vec2f(1.3, 0.75)) + 0.04 * (noise(slant * vec2f(1.5, 2.6)) - 0.5);
  let under = 0.50 * noise((bent + vec2f(0.8, -1.4)) * vec2f(0.05, 0.15) + 7.0) + 0.27 * noise((bent + vec2f(0.8, -1.4)) * vec2f(0.13, 0.36) + 2.0) + 0.115;
  let thick = smoothstep(mix(0.54, 0.36, view.dark), mix(0.82, 0.68, view.dark), cloud);
  let glow = exp(-away / 26.0);
  let belly = clamp(0.5 + 3.2 * (cloud - under), 0.0, 1.0);
  let calm = mix(vec3f(0.36, 0.34, 0.48), vec3f(0.98, 0.66, 0.50), glow * belly + 0.25 * belly);
  let heavy = mix(vec3f(0.085, 0.10, 0.15), mix(vec3f(0.30, 0.33, 0.42), vec3f(0.90, 0.55, 0.36), glow), belly);
  return mix(c, mix(calm, heavy, view.dark), mix(0.55, 0.88, view.dark) * thick * smoothstep(0.05, 0.22, h));
}
/** Hills with woods and a hedge, one behind the other: into the sky's colour. */
fn land(p: vec2f, behind: vec3f) -> vec3f {
  var c = behind;
  let x = p.x + 90.0;
  let far = 2.6 + 2.8 * noise(vec2f(x * 0.05, 1.0)) + 0.5 * noise(vec2f(x * 0.6, 4.0)) + 0.18 * noise(vec2f(x * 2.6, 9.0));
  c = mix(c, mix(vec3f(0.55, 0.42, 0.47), vec3f(0.23, 0.24, 0.31), view.dark), 0.8 * inside(p.y - far));
  let mid = 1.3 + 1.9 * noise(vec2f(x * 0.085, 21.0)) + 0.75 * noise(vec2f(x * 0.85, 14.0)) * smoothstep(0.4, 0.6, noise(vec2f(x * 0.12, 2.0))) + 0.22 * noise(vec2f(x * 3.4, 19.0));
  c = mix(c, mix(vec3f(0.33, 0.27, 0.34), vec3f(0.135, 0.15, 0.20), view.dark), 0.93 * inside(p.y - mid));
  let near = 0.55 + 0.5 * noise(vec2f(x * 0.3, 31.0)) + 0.25 * noise(vec2f(x * 2.2, 33.0)) + 0.1 * noise(vec2f(x * 7.0, 35.0));
  return mix(c, mix(vec3f(0.19, 0.19, 0.20), vec3f(0.075, 0.09, 0.10), view.dark), inside(p.y - near));
}
/** Earth with what lies in it, by the kind of ground: 0 firm, 1 deep, 2 wet, 3 shallow over rock. */
fn earth(p: vec2f) -> vec3f {
  let deep = -p.y;
  let grain = noise(p * vec2f(3.0, 5.0));
  let fine = noise(p * 13.0);
  let wavy = deep + 0.5 * noise(vec2f(p.x * 0.22, 3.0)) + 0.12 * noise(vec2f(p.x * 1.6, 9.0));
  let wet = f32(view.ground == 2.0);
  let rocky = f32(view.ground == 3.0);
  let rich = select(0.75, 2.1, view.ground == 1.0);
  var c = mix(vec3f(0.21, 0.145, 0.105), vec3f(0.40, 0.275, 0.18), smoothstep(rich - 0.25, rich + 0.35, wavy));
  c = mix(c, vec3f(0.30, 0.205, 0.15), smoothstep(3.0, 4.4, wavy));
  c *= 0.80 + 0.26 * grain + 0.16 * fine;
  // Stones, each lit from the upper right.
  let spread = vec2f(0.8, 1.1);
  let cell = floor(p * spread + 40.0);
  let mid = vec2f(hash(cell), hash(cell + 17.0)) * 0.5 + 0.25;
  let q = (fract(p * spread + 40.0) - mid) / spread;
  let r = 0.05 + 0.24 * hash(cell + 5.0) * hash(cell + 6.0);
  let stone = length(q * vec2f(0.8, 1.15) + 0.04 * noise(p * 7.0)) - r;
  let lit = 0.36 + 0.14 * dot(q / r, vec2f(0.5, 0.7));
  c = mix(c, vec3f(0.95, 0.84, 0.76) * lit, inside(stone) * step(0.45, hash(cell + 9.0)) * smoothstep(0.4, 0.8, deep));
  if (wet > 0.0) {
    // Soaked: dark, and under water from a metre down.
    let water = smoothstep(-0.04, 0.10, wavy - 1.35);
    c = mix(c * vec3f(0.60, 0.64, 0.72), c * vec3f(0.36, 0.52, 0.70) + vec3f(0.01, 0.035, 0.06), water);
    c += vec3f(0.16, 0.25, 0.33) * smoothstep(0.05, 0.0, abs(wavy - 1.36)) * (0.6 + 0.4 * noise(vec2f(p.x * 2.0 + view.time * 0.3, 1.0)));
  }
  if (rocky > 0.0) {
    // Rock broken into blocks: each place belongs to the nearest of scattered middles, and cracks run where two are as near.
    let top = 0.62 + 0.28 * noise(vec2f(p.x * 0.7, 5.0)) + 0.08 * noise(vec2f(p.x * 4.0, 7.0));
    let at = (p + 0.45 * vec2f(noise(p * 0.9), noise(p * 0.9 + 31.0)) + 0.07 * noise(p * 6.0)) * vec2f(0.42, 0.85) + vec2f(0.12 * p.y, 0.05 * p.x);
    var near = vec2f(9.0);
    var block = vec2f(0.0);
    for (var k = 0; k < 9; k++) {
      let cell_ = floor(at) + vec2f(f32(k % 3), f32(k / 3)) - 1.0;
      let far = distance(at, cell_ + 0.1 + 0.8 * vec2f(hash(cell_ + 70.0), hash(cell_ + 91.0)));
      if (far < near.x) {
        near = vec2f(far, near.x);
        block = cell_;
      } else if (far < near.y) {
        near.y = far;
      }
    }
    var rock = mix(vec3f(0.30, 0.285, 0.28), vec3f(0.44, 0.405, 0.37), hash(block + 3.0)) * (0.74 + 0.30 * grain + 0.20 * fine);
    // Its beds, faintly.
    rock *= 0.92 + 0.16 * noise(vec2f(p.x * 0.5, at.y * 9.0));
    rock *= mix(0.50, 1.0, smoothstep(0.0, 0.03 + 0.09 * noise(p * 1.3 + 5.0), near.y - near.x));
    rock += vec3f(0.08, 0.065, 0.05) * smoothstep(0.12, 0.0, deep - top);
    c = mix(c, rock, inside(top - deep));
  }
  return c * mix(1.0, 0.42, smoothstep(1.5, 9.0, deep));
}
/** Grass on the ground: its colour and cover, from just below the surface to the tips of its blades. */
fn grass(p: vec2f) -> vec4f {
  if (p.y > 0.75 || p.y < -0.3) { return vec4f(0.0); }
  let lean = clamp(view.gust / 32.0, 0.05, 1.0);
  var c = vec4f(0.0);
  for (var k = 0; k < 3; k++) {
    let wide = 0.075 + 0.02 * f32(k);
    let h = max(p.y, 0.0);
    let x = p.x - lean * (0.55 + 0.35 * sin(view.time * (3.0 + 5.0 * lean) - p.x * 0.9 + f32(k))) * h * h * 1.6 + 3.7 * f32(k);
    let cell = floor(x / wide);
    let tall = (0.16 + 0.34 * hash(vec2f(cell, f32(k) + 5.0))) * (0.55 + 0.75 * noise(vec2f(p.x * 0.5, 2.0)));
    let half = 0.5 * wide * (1.0 - h / tall);
    let blade = inside(abs((fract(x / wide) - 0.5) * wide) - half) * step(h, tall);
    let up = h / tall;
    let green = mix(vec3f(0.12, 0.15, 0.075), mix(vec3f(0.60, 0.56, 0.25), vec3f(0.34, 0.39, 0.23), view.dark), up * (0.55 + 0.45 * hash(vec2f(cell, 11.0))));
    c = vec4f(mix(c.rgb, green, blade), max(c.a, blade));
  }
  // The sward it grows from.
  let sward = inside(p.y - 0.05) * inside(-p.y - 0.10 - 0.08 * noise(vec2f(p.x * 5.0, 1.0)));
  return vec4f(mix(mix(vec3f(0.155, 0.12, 0.075), vec3f(0.14, 0.165, 0.08), smoothstep(-0.2, 0.0, p.y + 0.06 * noise(p * 11.0))), c.rgb, c.a * step(0.02, p.y)), max(c.a, sward));
}
/** Air held up blue, free air yellow, faster than free orange. */
fn wind_colours(p: vec2f) -> vec3f {
  // Rough land holds up the air near it: this is over what the wind has at the same height (createStorm in model/tree.ts).
  let much = length(wind_at(p)) / (view.free * log((p.y + 0.3) / 0.1) / log(103.0));
  var c = mix(vec3f(0.04, 0.065, 0.19), vec3f(0.08, 0.25, 0.50), smoothstep(0.1, 0.65, much));
  c = mix(c, vec3f(0.165, 0.50, 0.54), smoothstep(0.62, 0.86, much));
  c = mix(c, vec3f(0.64, 0.61, 0.385), smoothstep(0.84, 1.02, much));
  return mix(c, vec3f(0.85, 0.53, 0.26), smoothstep(1.02, 1.45, much));
}
fn seen(c: vec3f) -> vec3f {
  // The other views leave the place in the dark.
  if (forces()) { return mix(vec3f(dot(c, vec3f(0.333))), c, 0.35) * 0.30; }
  return c;
}

struct Sheet { @builtin(position) at: vec4f, @location(0) world: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}
/** How deep the root plate goes at a distance from the trunk. */
fn plate_depth(x: f32) -> f32 {
  let u = clamp(abs(x) / (view.reach * 1.06), 0.0, 1.0);
  return view.depth * sqrt(1.0 - 0.96 * u * u) * (0.88 + 0.24 * noise(vec2f(x * 2.3, 60.0)));
}
@fragment fn sheet_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  let open = smoothstep(0.02, 0.20, view.lifts) * inside(abs(p.x) - view.reach * (1.02 + 0.10 * noise(vec2f(p.y * 5.0, 9.0 * sign(p.x)))));
  var c: vec3f;
  if (p.y >= 0.0) {
    if (windy()) { c = wind_colours(p); } else { c = seen(land(p, sky(p))); }
  } else {
    c = earth(p);
    // Where the root plate was, the earth is torn and lies in the dark.
    let hole = open * inside(-p.y - plate_depth(p.x));
    let torn = vec3f(0.115, 0.08, 0.06) * (0.75 + 0.3 * noise(p * 5.0) + 0.2 * noise(p * 17.0)) + 0.05 * smoothstep(0.35, 0.0, abs(-p.y - plate_depth(p.x)));
    c = seen(mix(c, torn, hole));
    if (windy()) { c *= 0.55; }
  }
  let turf = grass(p);
  c = mix(c, seen(turf.rgb) * select(1.0, 0.6, windy()), turf.a * (1.0 - open));
  return vec4f(light_of(c), 1.0);
}

// ---- The root plate, once it lifts ----
struct Turned { @builtin(position) at: vec4f, @location(0) rest: vec2f, }
@vertex fn plate_vertex(@builtin(vertex_index) k: u32) -> Turned {
  let s = plate[k >> 1u];
  let y = select(0.75, -1.25 * view.depth, (k & 1u) == 1u);
  return Turned(placed(s.at + turn(vec2f(0.0, y), s.turned)), vec2f(s.rest, y));
}
@fragment fn plate_fragment(in: Turned) -> @location(0) vec4f {
  let p = in.rest;
  let side = inside(abs(p.x) - view.reach * (1.0 + 0.05 * noise(vec2f(p.y * 6.0, 3.0))));
  if (p.y > 0.0) {
    let turf = grass(p);
    return vec4f(light_of(seen(turf.rgb) * select(1.0, 0.6, windy())), 1.0) * turf.a * side * smoothstep(0.02, 0.20, view.lifts);
  }
  let within = inside(-p.y - plate_depth(p.x)) * side;
  let turf = grass(p);
  var c = mix(earth(p) * 1.08, turf.rgb, turf.a);
  c *= mix(1.0, 0.72, smoothstep(0.3, 0.0, plate_depth(p.x) + p.y));
  return vec4f(light_of(seen(c) * select(1.0, 0.55, windy())), 1.0) * within * smoothstep(0.005, 0.05, view.lifts);
}

// ---- Wood ----
struct Wood {
  @builtin(position) at: vec4f,
  @location(0) across: f32, // -1 to 1 from its right side to its left one, seen toward the twigs
  @location(1) along: f32, // metres
  @location(2) half: f32, // metres
  @location(3) t: f32,
  @location(4) @interpolate(flat) load: vec4f,
  @location(5) @interpolate(flat) own: vec4f,
  @location(6) left: vec2f,
  @location(7) world: vec2f,
}
const BITS = 5u;
fn wood(low: vec4f, high: vec4f, load: vec4f, own: vec4f, k: u32) -> Wood {
  let t = f32(k >> 1u) / f32(BITS);
  let long = distance(low.xy, high.xy);
  // A bent beam is such a curve: both ends, and the way the wood goes at each.
  let a = vec2f(cos(low.z), sin(low.z)) * long;
  let b = vec2f(cos(high.z), sin(high.z)) * long;
  let u = 1.0 - t;
  let p = (1.0 + 2.0 * t) * u * u * low.xy + t * u * u * a + t * t * (3.0 - 2.0 * t) * high.xy - t * t * u * b;
  let way = normalize(6.0 * t * u * (high.xy - low.xy) + u * (1.0 - 3.0 * t) * a - t * (2.0 - 3.0 * t) * b + vec2f(1e-6, 0.0));
  let left = vec2f(-way.y, way.x);
  let half = 0.5 * mix(low.w, high.w, t);
  // Never thinner than a pixel, and one beyond the rim, over which that fades.
  let shown = max(half, 0.45 * pixel());
  let side = f32(k & 1u) * 2.0 - 1.0;
  let reach = shown + pixel();
  var out: Wood;
  out.world = p + left * side * reach;
  out.at = placed(out.world);
  out.across = side * reach / shown;
  out.along = own.x + t * long;
  out.half = shown;
  out.t = t;
  out.load = load;
  out.own = own;
  out.left = left;
  return out;
}
@vertex fn beam_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Wood {
  let b = beams[i];
  return wood(b.low, b.high, b.load, b.own, k);
}
/** Fine roots, which go with the thick one they hang on: the skin of the model's few. */
@vertex fn rootlet_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Wood {
  let b = beams[i / ROOTLETS];
  let n = f32(i % ROOTLETS);
  let own = vec3f(hash(vec2f(f32(i), 3.0)), hash(vec2f(f32(i), 13.0)), hash(vec2f(f32(i), 29.0)));
  let s = (n + own.x) / f32(ROOTLETS);
  let start = mix(b.low.xy, b.high.xy, s);
  let way = atan2(b.high.y - b.low.y, b.high.x - b.low.x);
  let outward = sign(b.high.x - b.low.x + 1e-6);
  // Down and outwards; where there is rock, flat along it.
  let flat_ = select(1.0, 0.28, view.ground == 3.0);
  let fan = -outward * (0.35 + 1.1 * own.y) * flat_ * select(1.0, -0.35, own.z > 0.86);
  // They run far out, and tear where the plate comes off.
  let far = view.depth * (0.55 + 1.0 * own.z) * select(1.0, 1.7, view.ground == 3.0)
    + view.reach * 1.1 * own.x * own.y * (1.0 - 0.9 * smoothstep(0.03, 0.3, view.lifts));
  let a = way + fan;
  let end = a - outward * 0.5 * (own.x - 0.3) * flat_;
  let tip = start + far * vec2f(cos(0.5 * (a + end)), sin(0.5 * (a + end)));
  let thick = mix(b.low.w, b.high.w, s) * (0.16 + 0.22 * own.x);
  let load = vec4f(0.8 * b.load.x, 0.0, 0.0, 1.0);
  return wood(vec4f(start, a, thick), vec4f(tip, end, 0.12 * thick), load, vec4f(0.0, own.y * 90.0, 0.0, 2.0), k);
}
/** Wood as a clear model of itself, as in the other Forces views. It breaks at a load of 6 there. */
fn seen_through(load: f32, step_: f32) -> vec3f {
  return vec3f(0.13, 0.14, 0.16) + 0.85 * fringes(rounds_at(6.0 * load), min(6.0 * step_, 4.0));
}
@fragment fn wood_fragment(in: Wood) -> @location(0) vec4f {
  let v = in.across;
  var cover = clamp((1.0 - abs(v)) * in.half / pixel() + 0.5, 0.0, 1.0);
  let root = in.load.w > 0.5;
  // The sward covers the roots until they lift.
  if (root && !forces()) { cover *= mix(inside(in.world.y + 0.06), 1.0, smoothstep(0.02, 0.12, view.lifts)); }
  // What lies there presses a little way into the ground.
  if (!root && abs(in.world.x) > 1.2 * view.reach) { cover *= inside(-in.world.y - 0.04); }
  // A torn end shows pale splinters.
  let seed = in.own.y;
  let rag = 0.05 + 0.9 * in.half + 1.6 * in.half * noise(vec2f(v * 5.0 + seed, seed)) ;
  var fresh = 0.0;
  if (in.own.z > 0.0) {
    let from_ = in.along - in.own.x;
    cover *= inside(rag - in.half - from_);
    fresh = smoothstep(1.5 * rag, 0.7 * rag, from_);
  }
  let long = length(vec2f(dpdx(in.t), dpdy(in.t)));
  if (in.own.w == 1.0) {
    let to = (1.0 - in.t) / max(long, 1e-6) * pixel();
    cover *= inside(rag - in.half - to);
    fresh = max(fresh, smoothstep(1.5 * rag, 0.7 * rag, to));
  }
  if (cover <= 0.0) { discard; }
  if (forces()) {
    // Bent wood is pulled on one side and pushed on the other, and has no load along its middle.
    let bend = mix(in.load.y, in.load.z, in.t);
    let thin = smoothstep(4.0, 1.5, in.half / pixel());
    let across = abs(in.load.x + bend * v);
    let most = abs(in.load.x) + abs(bend);
    let c = seen_through(mix(across, 0.8 * most, thin), fwidth(across) * (1.0 - thin));
    let round_ = mix(1.0, 0.72 + 0.28 * sqrt(max(0.0, 1.0 - v * v)), 1.0 - thin);
    return vec4f(light_of(c * round_) * cover, cover);
  }
  // Smooth grey bark, darker with moss on the lee side; the last light comes in low from the right.
  let facing = in.left * v;
  let bulge = sqrt(max(0.0, 1.0 - v * v));
  let lit = clamp(0.30 * bulge + 0.62 * dot(facing, normalize(vec2f(1.0, 0.15))) + 0.16, 0.0, 1.0);
  let sky_ = clamp(0.5 + 0.5 * facing.y, 0.0, 1.0) * 0.4 + 0.6 * clamp(0.5 - 0.5 * facing.x, 0.0, 1.0);
  let skin = vec2f(asin(clamp(v, -1.0, 1.0)) * in.half, in.along);
  let mottled = noise(skin * vec2f(6.0, 2.2) + seed) * 0.6 + noise(skin * vec2f(17.0, 9.0) + seed) * 0.4;
  let ring = smoothstep(0.72, 0.9, noise(vec2f(skin.x * 2.0 + seed, in.along * 11.0)));
  var c = mix(vec3f(0.20, 0.185, 0.175), vec3f(0.40, 0.375, 0.345), mottled) * (1.0 - 0.25 * ring);
  c = mix(c, vec3f(0.23, 0.26, 0.15), 0.5 * smoothstep(0.45, 0.75, noise(skin * vec2f(3.0, 0.9) + 9.0)) * smoothstep(3.0, 0.0, in.world.y) * f32(!root));
  if (root) { c = mix(vec3f(0.30, 0.205, 0.14), vec3f(0.56, 0.41, 0.28), mottled); }
  let sun = mix(vec3f(1.55, 1.05, 0.70), vec3f(1.05, 0.80, 0.62), view.dark);
  let shade = mix(vec3f(0.42, 0.45, 0.58), vec3f(0.33, 0.38, 0.48), view.dark);
  var seen_ = c * (shade * (0.55 + 0.6 * sky_) + sun * lit);
  if (root) { seen_ = c * (0.42 + 0.62 * bulge) * mix(1.0, 0.72, view.dark * 0.4); }
  seen_ = mix(seen_, vec3f(0.86, 0.70, 0.47) * (0.55 + 0.5 * bulge) * (0.8 + 0.3 * noise(skin * vec2f(50.0, 6.0))), fresh);
  if (windy()) { seen_ = seen_ * 0.42; }
  return vec4f(light_of(seen_) * cover, cover);
}

// ---- Leaves ----
struct Leaf {
  @builtin(position) at: vec4f,
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) tint: vec3f,
  @location(2) @interpolate(flat) wide: f32,
}
const NOWHERE = vec4f(2.0, 2.0, 0.0, 1.0);
/** Leaves on the shoots: half of them behind the wood, the others before it. */
fn hung(k: u32, i: u32, front: bool) -> Leaf {
  let twig = twigs[i / LEAVES];
  let n = f32(i % LEAVES);
  let own = vec4f(hash(vec2f(f32(i), 1.0)), hash(vec2f(f32(i), 7.0)), hash(vec2f(f32(i), 19.0)), hash(vec2f(f32(i), 37.0)));
  var out: Leaf;
  if ((n + 0.5) / f32(LEAVES) > twig.share || (own.w > 0.5) != front) {
    out.at = NOWHERE;
    return out;
  }
  let blows = wind_at(twig.at);
  let speed = length(blows);
  let folds = smoothstep(4.0, 32.0, speed);
  // Round the shoot, drawn out behind it by the wind.
  let round_ = 6.2832 * own.x;
  // Branches grow to all sides: some of the leaves are on those toward us and away from us, nearer to the trunk in the picture.
  let toward = select(0.0, 0.15 + 0.95 * fract(own.y * 13.0), own.w > 0.72 || own.w < 0.22);
  let shoot = mix(twig.at, twig.stem, toward);
  var off = turn(sqrt(own.y) * 0.72 * vec2f(cos(round_), sin(round_)), twig.turned);
  let beats = view.time * (2.0 + 0.55 * speed) + own.z * 50.0;
  let along = blows / max(speed, 0.5);
  off = off * mix(1.0, 0.72, folds) + along * folds * (0.25 + 0.35 * own.z);
  off += (0.012 + 0.035 * folds) * vec2f(sin(beats), cos(1.3 * beats));
  let hangs = -1.5708 + 2.4 * (own.z - 0.5) + twig.turned;
  let blown = atan2(along.y, along.x) + 1.1 * (own.z - 0.5);
  // From how it hangs to how it is blown, the short way round.
  let apart = blown - hangs;
  let angle = hangs + (apart - 6.2832 * round(apart / 6.2832)) * folds + (0.10 + 0.35 * folds) * sin(beats * 1.7);
  let long = 0.115 + 0.06 * own.z;
  let tilted = mix(0.62, 0.40, folds) * (0.55 + 0.45 * abs(cos(beats * 0.8 + own.x * 9.0)));
  let q = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  // None hang through the ground.
  var at = shoot + off;
  at.y = max(at.y, 0.03 + 0.25 * own.y);
  out.at = placed(at + turn(q * vec2f(long, long * tilted), angle));
  out.q = q;
  out.wide = long * tilted;
  // The crown is a body of clumps: light from the low right, the sky's from above, dark within.
  let middle = vec2f(twigs[TWIGS].at);
  var from_ = (at - middle) / vec2f(5.6, 8.6);
  from_ /= max(1.0, length(from_));
  let clump = noise(at * 0.85 + 3.0) * 0.6 + noise(at * 1.9 + 11.0) * 0.4;
  let sun = clamp(0.44 + 0.36 * dot(from_, normalize(vec2f(1.0, 0.05))) + 1.0 * (clump - 0.5) + 0.25 * (own.x - 0.5), 0.0, 1.0);
  let top = clamp(0.45 + 0.42 * from_.y - 0.22 * from_.x + 0.5 * (clump - 0.5), 0.0, 1.0);
  let green = mix(vec3f(0.17, 0.215, 0.09), vec3f(0.30, 0.31, 0.11), own.z);
  let warm = mix(vec3f(1.75, 1.22, 0.62), vec3f(1.12, 0.92, 0.60), view.dark);
  let cool = mix(vec3f(0.42, 0.52, 0.66), vec3f(0.42, 0.55, 0.66), view.dark);
  var c = green * (0.34 + 1.1 * cool * top + warm * sun * sun);
  // Their pale undersides turn up in the storm.
  c = mix(c, vec3f(0.42, 0.46, 0.34) * (0.35 + 0.75 * top + 0.35 * sun), folds * 0.55 * step(0.62, fract(own.x * 7.0 + 0.16 * beats)));
  c *= select(0.62, 1.0, front);
  if (forces()) { c = vec3f(0.035, 0.045, 0.055); }
  if (windy()) { c *= 0.45; }
  out.tint = c;
  return out;
}
@vertex fn behind_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Leaf { return hung(k, i, false); }
@vertex fn before_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Leaf { return hung(k, i, true); }
@vertex fn torn_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Leaf {
  let leaf = leaves[i];
  var out: Leaf;
  let fades = smoothstep(14.0, 11.0, leaf.age);
  if (fades == 0.0) {
    out.at = NOWHERE;
    return out;
  }
  let q = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  let lies = leaf.at.y < 0.08;
  let spins = select(leaf.age * (5.0 + 9.0 * leaf.own), 0.0, lies) + 40.0 * leaf.own;
  let long = (0.12 + 0.06 * leaf.own) * fades;
  let tilted = select(0.2 + 0.5 * abs(sin(spins * 0.7)), 0.22, lies);
  out.at = placed(leaf.at + turn(q * vec2f(long, long * tilted), select(spins, 0.4 * (leaf.own - 0.5), lies)));
  out.q = q;
  out.wide = long * tilted;
  let green = mix(vec3f(0.20, 0.25, 0.12), vec3f(0.50, 0.47, 0.22), leaf.own);
  out.tint = seen(green * mix(1.15, 0.85, view.dark)) * select(1.0, 0.6, windy());
  return out;
}
@fragment fn leaf_fragment(in: Leaf) -> @location(0) vec4f {
  // Pointed at both ends.
  let half = 1.0 - in.q.x * in.q.x;
  let cover = clamp((half - abs(in.q.y)) * in.wide / pixel() + 0.5, 0.0, 1.0);
  if (cover <= 0.0) { discard; }
  let rib = 1.0 + 0.16 * sign(in.q.y) * smoothstep(1.5, 4.0, in.wide / pixel());
  return vec4f(light_of(in.tint * rib) * cover, cover);
}

// ---- Motes in the wind ----
struct Streak { @builtin(position) at: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) shine: f32, }
@vertex fn mote_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Streak {
  let mote = motes[2u * i];
  let speed = motes[2u * i + 1u].xy;
  let fast = length(speed);
  let q = vec2f(f32(k & 1u) * 2.0 - 1.0, f32(k >> 1u) * 2.0 - 1.0);
  var out: Streak;
  let life = smoothstep(0.0, 0.35, mote.z) * smoothstep(MOTE_SECONDS, MOTE_SECONDS - 0.4, mote.z);
  out.shine = 0.5 * life * (0.45 + 0.55 * mote.w);
  let way = speed / max(fast, 0.1);
  let half = max(0.012, 0.75 * pixel());
  let long = 0.5 * clamp(0.09 * fast, 0.12, 4.0);
  out.at = placed(mote.xy + way * q.x * long + vec2f(-way.y, way.x) * q.y * half);
  out.q = q;
  return out;
}
@fragment fn mote_fragment(in: Streak) -> @location(0) vec4f {
  let a = in.shine * smoothstep(-1.0, 0.9, in.q.x) * smoothstep(1.0, 0.8, in.q.x) * (1.0 - in.q.y * in.q.y);
  return vec4f(light_of(vec3f(0.92, 0.95, 1.0)) * a, a);
}
