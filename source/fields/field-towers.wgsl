// Three towers on shaking ground at evening (runtime/field-towers.ts). Metres, y up from the ground; what moves aside is
// already enlarged (model/tower-scene.ts). Colours are mixed as the eye sees them and leave through `light_of`.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a metre right, a metre up, the ground's left end
  time: f32, ground: f32, wind: f32, locked: f32, // wind: 0 to 1; locked: whether pins hold the bearings
  pit: vec4f, // the foot on its bearings, the drawn gap, how soft they are (0 to 1), how hot their dampers
  weight: vec4f, // its middle, its half width and half height
  hang: vec4f, // the roof over it: its middle, its height, its lean; how hot its dampers are
  forces: vec4f, // 1 for the Forces view (fringes.wgsl), the load of the bearings and of the weight's cables, 0 to 1
}
struct Storey {
  low: vec4f, high: vec4f, // the floor under and over it: x, y, lean; then the worst bend, 1 where it gives way, and how far it came down
  own: vec4f, // tower, storey from 0, how high the tower's heap lies on the ground, the load in its frame (0 to 1)
}
struct Crash { at: vec2f, age: f32, seed: f32, size: f32, dust: f32, pad: vec2f, }
struct Eddy { x: f32, side: f32, age: f32, top: f32, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> storeys: array<Storey>;
@group(0) @binding(2) var<storage, read> crashes: array<Crash>;
@group(0) @binding(3) var<storage, read> eddies: array<Eddy>;

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn forces() -> bool { return view.forces.x > 0.0; }
/** In Forces all that has no load to show is dim and nearly grey. */
fn aside(c: vec3f, share: f32) -> vec3f {
  return select(c, mix(vec3f(dot(c, vec3f(0.333))), c, 0.25) * share, forces());
}
/** A part as a clear model of itself. Load 1 is 6 on the scale of the bridge, where the colours have gone round 2.4 times.
 * `own` is how much of the part's brightness stays, `clear` how much of the colours shows. */
fn seen_through(c: vec3f, load: f32, own: f32, clear: f32) -> vec3f {
  return vec3f(0.10, 0.12, 0.15) + own * dot(c, vec3f(0.333)) + clear * fringes(rounds_at(6.0 * load), 0.0);
}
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
/** How much of a pixel lies inside, from the metres to the rim. */
fn inside(rim: f32) -> f32 { return clamp(0.5 - rim / pixel(), 0.0, 1.0); }
fn box(p: vec2f, half: vec2f) -> f32 {
  let d = abs(p) - half;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}
fn over(under: vec4f, c: vec3f, share: f32) -> vec4f { return vec4f(mix(under.rgb, c, share), under.a + share * (1.0 - under.a)); }

struct Sheet { @builtin(position) at: vec4f, @location(0) world: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}

const SUN = vec2f(84.0, 5.0);
fn sky(p: vec2f) -> vec3f {
  let h = clamp(p.y / 58.0, 0.0, 1.0);
  var c = mix(vec3f(0.96, 0.60, 0.36), vec3f(0.66, 0.39, 0.42), smoothstep(0.0, 0.26, h));
  c = mix(c, vec3f(0.30, 0.27, 0.45), smoothstep(0.16, 0.6, h));
  c = mix(c, vec3f(0.10, 0.14, 0.29), smoothstep(0.5, 1.0, h));
  let away = length((p - SUN) * vec2f(0.75, 1.0));
  c += vec3f(0.42, 0.24, 0.08) * exp(-away / 15.0);
  // Long clouds, lit from under where the sun is.
  let bent = p + vec2f(3.0 * noise(p * 0.05), 0.0);
  let cloud = 0.6 * noise(bent * vec2f(0.045, 0.17) + 7.0) + 0.28 * noise(bent * vec2f(0.12, 0.43) + 2.0) + 0.12 * noise(bent * vec2f(0.33, 1.1));
  let lit = mix(vec3f(0.29, 0.22, 0.36), vec3f(1.0, 0.56, 0.38), exp(-away / 34.0) * 0.9);
  return mix(c, lit, 0.62 * smoothstep(0.5, 0.78, cloud) * smoothstep(0.08, 0.3, h));
}
/** A far row of houses: how much of the place it covers, and the light of its windows. */
fn row(p: vec2f, wide: f32, tall: f32, seed: f32) -> vec2f {
  let k = floor(p.x / wide);
  let u = fract(p.x / wide);
  let own = hash(vec2f(k, seed));
  let top = tall * (0.3 + 0.7 * own * own) + select(0.0, 1.1, abs(u - 0.4) < 0.12 && own > 0.4);
  let covers = inside(p.y - top) * inside((u - 0.86 - 0.14 * hash(vec2f(k, seed + 2.0))) * wide);
  let cell = vec2f(p.x * 1.6, p.y * 1.1);
  let pane = abs(fract(cell) - 0.5);
  let on = step(0.72, hash(floor(cell) + seed * 31.0)) * step(pane.x, 0.27) * step(pane.y, 0.24) * step(p.y, top - 0.6);
  return vec2f(covers, on);
}
/** Earth in layers with stones, which goes with the shaking. */
fn earth(p: vec2f) -> vec3f {
  let deep = -p.y;
  let wavy = deep + 1.1 * noise(vec2f(p.x * 0.09, 3.0)) + 0.25 * noise(vec2f(p.x * 0.7, 9.0));
  let layer = floor(wavy / 2.3);
  let into = fract(wavy / 2.3);
  var c = mix(vec3f(0.34, 0.225, 0.175), vec3f(0.215, 0.155, 0.15), hash(vec2f(layer, 4.0)));
  c *= 0.84 + 0.32 * noise(p * vec2f(1.1, 4.5)) + 0.10 * noise(p * 9.0);
  c *= 1.0 - 0.28 * smoothstep(0.1, 0.0, min(into, 1.0 - into));
  // Stones, each lit from the upper right.
  let spread = vec2f(0.42, 0.6);
  let cell = floor(p * spread + 40.0);
  let mid = vec2f(hash(cell), hash(cell + 17.0)) * 0.5 + 0.25;
  let q = (fract(p * spread + 40.0) - mid) / spread;
  let r = 0.10 + 0.42 * hash(cell + 5.0) * hash(cell + 6.0);
  let stone = length(q * vec2f(0.8, 1.15) + 0.05 * noise(p * 5.0)) - r;
  let lit = 0.36 + 0.13 * dot(q / r, vec2f(0.5, 0.7));
  c = mix(c, vec3f(0.95, 0.80, 0.76) * lit, inside(stone) * step(0.35, hash(cell + 9.0)));
  return c * mix(1.0, 0.5, smoothstep(2.0, 13.0, deep));
}
fn concrete(p: vec2f) -> vec3f { return vec3f(0.46, 0.43, 0.43) * (0.86 + 0.16 * noise(p * 2.3) + 0.12 * noise(p * 11.0)); }
/** A street lamp or a small tree that stands on the ground: colour and cover. */
fn street(p: vec2f) -> vec4f {
  var c = vec4f(0.0);
  for (var k = 0; k < 5; k++) {
    let x = p.x - PLACES[k];
    if (abs(x) > 3.4 || p.y > 8.0) { continue; }
    if (k % 2 == 0) {
      let trunk = inside(box(vec2f(x, p.y - 1.2), vec2f(0.11, 1.2)));
      c = over(c, vec3f(0.17, 0.11, 0.11), trunk);
      let leaf = length((vec2f(x, p.y - 3.5)) * vec2f(1.0, 0.82)) - 1.35 - 0.55 * (noise(vec2f(x, p.y) * 2.1 + f32(k) * 9.0) - 0.5) - 0.3 * noise(vec2f(x, p.y) * 6.0);
      let lit = clamp(0.35 + 0.22 * x + 0.12 * (p.y - 3.0) + 0.35 * (noise(vec2f(x, p.y) * 5.0) - 0.5), 0.0, 1.0);
      c = over(c, mix(vec3f(0.10, 0.12, 0.13), vec3f(0.46, 0.35, 0.18), lit), inside(leaf));
    } else {
      c = over(c, vec3f(0.13, 0.12, 0.15), inside(box(vec2f(x, p.y - 2.4), vec2f(0.07, 2.4))));
      c = over(c, vec3f(0.13, 0.12, 0.15), inside(box(vec2f(x - 0.4, p.y - 4.8), vec2f(0.5, 0.06))));
      c = over(c, vec3f(1.0, 0.86, 0.58), inside(box(vec2f(x - 0.75, p.y - 4.66), vec2f(0.24, 0.07))));
    }
  }
  return c;
}
@fragment fn sheet_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  let q = vec2f(p.x - view.ground, p.y);
  if (p.y >= 0.0) {
    var c = sky(p);
    let far = row(p + vec2f(2.0, 0.0), 5.2, 19.0, 3.0);
    c = mix(c, mix(vec3f(0.74, 0.44, 0.38), vec3f(0.42, 0.31, 0.43), smoothstep(0.0, 15.0, p.y)), 0.7 * far.x);
    let near = row(p, 7.6, 12.5, 8.0);
    c = mix(c, mix(vec3f(0.42, 0.27, 0.31), vec3f(0.25, 0.20, 0.32), smoothstep(0.0, 10.0, p.y)), 0.92 * near.x);
    c += vec3f(0.55, 0.36, 0.15) * near.y * near.x;
    let stands = street(q);
    c = mix(c, stands.rgb / max(stands.a, 0.001), stands.a);
    for (var k = 1; k < 5; k += 2) { c += vec3f(0.34, 0.24, 0.10) * exp(-1.1 * length(q - vec2f(PLACES[k] + 0.75, 4.6))); }
    return vec4f(light_of(aside(c, 0.38)), 1.0);
  }
  var c = earth(q);
  // The street: asphalt on gravel, its kerb in the last light.
  let gravel = vec3f(0.33, 0.29, 0.29) * (0.7 + 0.6 * noise(q * 7.0));
  c = mix(c, gravel, inside(-0.85 - p.y));
  c = mix(c, vec3f(0.19, 0.18, 0.215) * (0.9 + 0.2 * noise(q * 13.0)), inside(-0.42 - p.y));
  c += vec3f(0.34, 0.20, 0.12) * smoothstep(0.16, 0.0, -p.y);
  // Footings of the two towers that stand fast, on piles.
  for (var k = 0; k < 3; k += 2) {
    let x = q.x - AT[k];
    let pile = abs(abs(x) - 2.0) - 1.6;
    c = mix(c, concrete(q) * (0.62 - 0.25 * abs(pile + 0.35)), inside(max(abs(pile) - 0.42, max(-7.4 - p.y, p.y))));
    let slab = box(vec2f(x, p.y + 1.35), vec2f(5.1, 1.35));
    c = mix(c, concrete(q) * mix(0.72, 1.0, smoothstep(-2.7, 0.0, p.y)), inside(slab));
  }
  // The pit of the one on bearings: concrete all round, its far wall in the shade.
  let x = q.x - AT[1];
  let half = HALF + view.pit.y;
  let shell = box(vec2f(x, p.y + 0.5 * DEEP), vec2f(half + 0.75, 0.5 * DEEP));
  c = mix(c, concrete(q) * mix(0.7, 1.05, smoothstep(-6.0, 0.0, p.y)), inside(shell));
  let hole = max(abs(x) - half, max(-PIT - p.y, p.y - 0.1));
  let lamp = exp(-0.16 * dot(vec2f(x * 0.6, p.y + 1.2), vec2f(x * 0.6, p.y + 1.2)));
  let back = mix(vec3f(0.12, 0.11, 0.145), vec3f(0.62, 0.47, 0.33), 0.72 * lamp) * (0.9 + 0.15 * noise(q * 1.7)) * (1.0 - 0.12 * step(0.94, fract(x * 0.35)));
  c = mix(c, back, inside(hole));
  // Rubber along the edge, where the slab would hit.
  let pad = box(vec2f(abs(x) - half - 0.02, p.y + 0.62), vec2f(0.17, 0.5));
  c = mix(c, mix(vec3f(0.09), vec3f(0.94, 0.72, 0.18), step(0.5, fract((p.y + abs(x)) * 1.6))), inside(pad));
  return vec4f(light_of(aside(c, 0.5)), 1.0);
}

struct Part { @builtin(position) at: vec4f, @location(0) p: vec2f, }
/** A quad in metres round a middle. */
fn quad(k: u32, middle: vec2f, half: vec2f) -> Part {
  let q = (vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0) * half + middle;
  return Part(placed(q), q);
}
fn steel(across: f32) -> vec3f {
  // A round bar: dark rims and a bright line toward the sun.
  let n = clamp(across, -1.0, 1.0);
  return mix(vec3f(0.20, 0.21, 0.27), vec3f(0.80, 0.76, 0.74), pow(max(0.0, 1.0 - abs(n - 0.3)), 1.6)) + vec3f(0.18, 0.09, 0.02) * smoothstep(0.5, 1.0, n);
}
/** An oil damper from a to b (level): its sleeve on a's side warms as it eats the sway. */
fn piston(under: vec4f, p: vec2f, a: vec2f, b: vec2f, thick: f32, hot: f32) -> vec4f {
  let way = sign(b.x - a.x);
  let along = (p.x - a.x) * way;
  let long = abs(b.x - a.x);
  let y = p.y - a.y;
  let sleeve = min(1.55, 0.62 * long + 0.3);
  var c = over(under, steel(y / (0.42 * thick)), inside(max(abs(y) - 0.42 * thick, abs(along - 0.5 * long) - 0.5 * long)));
  let warm = mix(vec3f(0.36, 0.47, 0.52), vec3f(1.05, 0.36, 0.12), hot);
  c = over(c, warm * (0.55 + 0.75 * max(0.0, 1.0 - abs(y / thick - 0.3))) , inside(max(abs(y) - thick, abs(along - 0.5 * sleeve) - 0.5 * sleeve)));
  c = over(c, vec3f(0.16, 0.17, 0.21), inside(max(abs(y) - 1.18 * thick, abs(along - sleeve) - 0.07)));
  return c;
}

@vertex fn bearing_vertex(@builtin(vertex_index) k: u32) -> Part {
  return quad(k, vec2f(AT[1] + view.ground, -2.5), vec2f(HALF + view.pit.y + 1.2, 2.8));
}
/** The slab, what it slides on, and the dampers beside it. */
@fragment fn bearing_fragment(in: Part) -> @location(0) vec4f {
  let p = in.p;
  let foot = view.pit.x;
  let base = AT[1] + view.ground;
  let wall = HALF + view.pit.y;
  var c = vec4f(0.0);
  for (var side = -1.0; side < 2.0; side += 2.0) {
    if (view.locked > 0.0) {
      // A steel pin from the pit's edge into the slab.
      let from_ = base + side * (wall + 0.7);
      let to = foot + side * (HALF - 1.0);
      let y = p.y + 1.62;
      let bar = max(abs(y) - 0.2, abs(p.x - 0.5 * (from_ + to)) - 0.5 * abs(to - from_));
      c = over(c, aside(steel(y / 0.2) * vec3f(1.08, 0.62, 0.5), 0.7), inside(bar));
      c = over(c, aside(vec3f(0.80, 0.22, 0.17) * (0.8 + 0.4 * smoothstep(-0.5, 0.5, y)), 0.7), inside(box(vec2f(p.x - to, y), vec2f(0.42, 0.42))));
    } else {
      c = piston(c, p, vec2f(base + side * wall, -2.05), vec2f(foot + side * 1.95, -2.05), 0.24, select(view.pit.w, 0.0, forces()));
    }
  }
  // Rubber between steel plates: it leans over but does not sink in. Soft ones are slim.
  let tall = PIT - SLAB;
  let v = clamp((p.y + PIT) / tall, 0.0, 1.0);
  let wide = mix(1.42, 0.8, view.pit.z);
  let layers = 9.0;
  for (var k = -1; k < 2; k++) {
    // Each plate lies level, so the rubber leans between them.
    let x = p.x - base - 3.0 * f32(k) - (foot - AT[1] - view.ground) * v;
    let u = x / wide;
    let layer = fract(v * layers);
    let plate = smoothstep(0.30, 0.36, layer) * smoothstep(0.70, 0.64, layer);
    let bulge = 0.09 * (1.0 - plate);
    let body = max(abs(x) - wide - bulge + 0.09, abs(p.y + PIT - 0.5 * tall) - 0.5 * tall);
    let round_ = 0.42 + 0.7 * pow(max(0.0, 1.0 - abs(u - 0.35)), 1.5);
    let rubber = vec3f(0.14, 0.13, 0.155) * (0.7 + 1.2 * round_);
    var bearer = mix(rubber, vec3f(0.72, 0.70, 0.74) * round_, plate);
    // Held fast, the model has no force in them.
    if (forces()) { bearer = select(seen_through(bearer, view.forces.y, 0.22, 0.85), aside(bearer, 0.5), view.locked > 0.0); }
    c = over(c, bearer, inside(body));
    let end = min(box(vec2f(p.x - foot - 3.0 * f32(k), p.y + SLAB + 0.12), vec2f(wide + 0.28, 0.12)), box(vec2f(p.x - base - 3.0 * f32(k), p.y + PIT - 0.12), vec2f(wide + 0.28, 0.12)));
    c = over(c, aside(steel((p.x - foot - 3.0 * f32(k)) / (wide + 0.3)) * 0.9, 0.5), inside(end));
  }
  let x = p.x - foot;
  let slab = box(vec2f(x, p.y + 0.5 * SLAB), vec2f(HALF, 0.5 * SLAB));
  c = over(c, aside(concrete(vec2f(x, p.y)) * mix(0.85, 1.25, smoothstep(-SLAB, 0.0, p.y)) + vec3f(0.18, 0.09, 0.03) * smoothstep(-0.14, 0.0, p.y), 0.5), inside(slab));
  return vec4f(light_of(c.rgb) * c.a, c.a);
}

struct Wall {
  @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) world: vec2f, // metres from the storey's lower left corner, as built
  @location(2) @interpolate(flat) state: vec4f, // tower, storey, worst bend, how far it came down
  @location(3) @interpolate(flat) foot: f32, // where the floor under it is now
  @location(4) @interpolate(flat) load: f32, // in its frame, 0 to 1
}
const HIGH = 4.0;
@vertex fn storey_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Wall {
  let s = storeys[i];
  let v = f32(k >> 1u) / 10.0;
  let u = f32(k & 1u) * 2.0 - 1.0;
  let down = s.high.w;
  // Columns held at both ends bend in just this curve.
  let bend = v * v * (3.0 - 2.0 * v);
  let lean = mix(s.low.z, s.high.z, v);
  let mid = vec2f(mix(s.low.x, s.high.x, bend), mix(s.low.y, s.high.y, v));
  let half = HALF * (1.0 + 0.12 * down * sin(3.1416 * v));
  // A little past the walls, whose edges then fade over a pixel.
  let past = u * (1.0 + 1.5 * pixel() / half);
  let world = mid + past * half * vec2f(cos(lean), -sin(lean));
  return Wall(placed(world), vec2f((past + 1.0) * HALF, v * HIGH), world, vec4f(s.own.xy, s.low.w, down), s.low.x, s.own.w);
}
/** What stands behind a pane: a lit or a dark room, `p` in metres. */
fn room(p: vec2f, bay: f32, own: vec2f, world: vec2f, lit: bool) -> vec3f {
  let cell = vec2f(floor(bay * 0.5), own.y) + own.x * 37.0;
  let mood = hash(cell + 3.0);
  // The sky in the glass: the high panes show the dark sky, the low ones the glow.
  let shine = mix(vec3f(0.60, 0.40, 0.40), vec3f(0.20, 0.25, 0.42), smoothstep(-2.0, 34.0, world.y + 5.0 * noise(world * vec2f(0.16, 0.3))));
  let streak = smoothstep(0.35, 0.65, noise(vec2f((p.x + 0.55 * p.y) * 0.55 + own.y * 3.1, own.x)));
  var c = shine * (0.52 + 0.34 * streak);
  if (lit) {
    let warm = mix(vec3f(1.0, 0.70, 0.36), vec3f(1.0, 0.86, 0.62), mood);
    var inner = warm * mix(0.50, 0.98, smoothstep(0.2, 3.3, p.y));
    // A lamp under the ceiling, a table or a shelf, sometimes someone standing.
    inner += vec3f(0.35, 0.33, 0.28) * smoothstep(0.10, 0.03, abs(p.y - 3.18)) * step(0.3, fract(bay * 0.5 + p.x * 0.33));
    let thing = 0.7 + 0.75 * hash(cell + floor(p.x * 1.4) * 0.37);
    inner *= mix(1.0, 0.42, inside(p.y - thing) * step(0.35, hash(cell + floor(p.x * 1.4))));
    let someone = p - vec2f((floor(bay * 0.5) * 2.0 + 0.4 + 1.9 * mood) * BAY, 0.3);
    if (hash(cell + 8.0) > 0.62) {
      inner *= mix(1.0, 0.25, max(inside(length(someone - vec2f(0.0, 1.62)) - 0.16), inside(box(someone - vec2f(0.0, 0.7), vec2f(0.17, 0.62)) - 0.08)));
    }
    c = mix(inner, shine, 0.17 + 0.12 * streak);
  }
  return c;
}
/** Metres to the nearest of the lines that run from a blow in a pane. */
fn splits(p: vec2f, seed: f32) -> f32 {
  let from_ = p - vec2f(0.3 + 0.8 * hash(vec2f(seed, 1.0)), 0.8 + 1.6 * hash(vec2f(seed, 2.0)));
  let angle = atan2(from_.y, from_.x);
  let turn = angle + 0.4 * sin(2.0 * angle + seed) + 0.12 * (noise(p * 5.0 + seed) - 0.5);
  let share = fract(turn / 6.2832 * 7.0 + seed);
  let ray = min(share, 1.0 - share) / 7.0 * 6.2832 * length(from_);
  return ray;
}
@fragment fn storey_fragment(in: Wall) -> @location(0) vec4f {
  let p = in.p;
  let own = in.state.xy;
  let worst = in.state.z;
  let down = in.state.w;
  let thin = 0.6 * pixel();
  let open = own.x == 2.0 && own.y >= 8.0;
  let x = p.x - HALF;
  let front = p.x < FRONT || open;
  var c: vec3f;
  if (open) {
    // The top of the third tower is cut open: its far windows, and the frame round the weight.
    let bay = fract(p.x / BAY);
    let window = max(abs(bay - 0.5) * BAY - 0.62, max(0.75 - p.y, p.y - 3.3));
    let warm = exp(-0.05 * dot(in.world - view.weight.xy, in.world - view.weight.xy));
    c = mix(vec3f(0.135, 0.125, 0.17), vec3f(0.40, 0.29, 0.22), 0.75 * warm);
    c = mix(c, mix(vec3f(0.80, 0.50, 0.42), vec3f(0.42, 0.33, 0.48), smoothstep(30.0, 42.0, in.world.y)) * 0.8, inside(window));
    let post = abs(abs(x) - HALF + 0.19) - 0.19;
    c = mix(c, steel((HALF - 0.19 - abs(x)) / -0.19 * sign(x)), inside(post));
    // The room is two storeys high: the floor between them is only a ledge.
    let ledge = select(10.0, max(p.y - 0.22, HALF - 0.75 - abs(x)), own.y == 9.0);
    c = mix(c, vec3f(0.50, 0.45, 0.44), inside(min(ledge, select(p.y - 0.3, 10.0, own.y == 9.0))));
    c = mix(c, vec3f(0.54, 0.49, 0.48), inside(select(10.0, HIGH - 0.42 - p.y, own.y == 9.0)));
    if (forces()) { c = seen_through(c, in.load, 0.22, 0.85); }
  } else {
    let bays = select(vec2f(FRONT, SIDE_BAY), vec2f(0.0, BAY), front);
    let bay = floor((p.x - bays.x) / bays.y);
    let u = (fract((p.x - bays.x) / bays.y) - 0.5) * bays.y;
    let seed = hash(vec2f(bay + select(20.0, 0.0, front), own.y + 13.0 * own.x)) ;
    let gone = 0.26 + 0.62 * seed;
    let hole = worst > gone;
    let lit = hash(vec2f(floor(bay * 0.5) + select(9.0, 0.0, front), own.y * 3.0 + own.x * 41.0)) > 0.44 && worst < 0.45 + 0.4 * seed;
    let glass = max(abs(u) - 0.5 * bays.y + 0.055, max(0.42 - p.y, p.y - 3.52));
    // Bronze bands at each floor, lit from the right.
    let band = 0.5 + 0.5 * smoothstep(0.0, 0.5, abs(p.y - 2.0) - 1.6);
    c = mix(vec3f(0.33, 0.29, 0.31), vec3f(0.55, 0.45, 0.40), band) * (0.93 + 0.12 * noise(vec2f(p.x * 0.7, own.y * 5.0 + p.y)));
    c *= mix(1.0, 0.62, smoothstep(0.12, 0.0, p.y));
    c += vec3f(0.16, 0.10, 0.06) * smoothstep(0.05, 0.0, abs(p.y - 0.36) - 0.03);
    var pane = room(vec2f(p.x, p.y), bay, own, in.world, lit);
    // The blind's shade under the band.
    pane *= mix(0.72, 1.0, smoothstep(3.52, 3.2, p.y));
    if (hole) {
      // Shards stay in the frame round a dark room.
      let rim = 0.10 + 0.42 * noise(vec2f(atan2(p.y - 2.0, u) * 2.4 + seed * 50.0, seed * 9.0));
      let left = max(abs(u) - 0.5 * bays.y + rim, max(0.42 + rim - p.y, p.y - 3.52 + rim));
      let dark = vec3f(0.075, 0.07, 0.095) * (0.8 + 0.6 * noise(p * 1.5));
      pane = mix(pane * 0.8, dark, inside(left));
    } else if (worst > gone - 0.13) {
      pane = mix(pane, vec3f(0.92, 0.90, 0.94), 0.65 * inside(splits(vec2f(u + 0.5 * bays.y, p.y), seed * 60.0) - 0.4 * thin - 0.012));
    }
    c = mix(c, pane, inside(glass));
    if (!front) {
      // The side turned to the low sun.
      c = c * vec3f(1.22, 1.0, 0.82) + vec3f(0.30, 0.16, 0.07) * (0.55 + 0.45 * smoothstep(0.2, 0.8, noise(vec2f(p.y * 0.4 + own.y, own.x))));
    }
    c *= mix(1.0, 0.66, smoothstep(0.10, 0.0, abs(p.x - FRONT) - 0.02) * 0.6);
    // The corner posts of the frame.
    let post = min(p.x, min(abs(p.x - FRONT + 0.13), 2.0 * HALF - p.x)) - 0.16;
    c = mix(c, vec3f(0.60, 0.54, 0.53) * (0.75 + 0.4 * smoothstep(0.0, 0.2, p.x)), 0.85 * inside(post));
    // One colour for the whole storey, as the model has one spring for it: nothing says more about its inside.
    // Glass takes none of it and stays a pane, bright enough to see who is behind it.
    if (forces()) {
      let pane_ = inside(glass) * (1.0 - inside(post));
      c = seen_through(c, in.load, mix(0.22, 0.5, pane_), mix(0.85, 0.3, pane_));
    }
    // Cracks run slantwise through what carries the storey, from the corners on.
    let hurt = smoothstep(0.22, 0.75, worst);
    if (hurt > 0.0) {
      let wild = 0.55 * (noise(p * 1.7 + own * 7.0) - 0.5) + 0.18 * (noise(p * 6.0 + own * 3.0) - 0.5);
      let way = min(abs((p.x / FRONT) * HIGH - p.y + wild), abs((1.0 - p.x / FRONT) * HIGH - p.y + wild)) * 0.7;
      let grown = step(abs(p.y - 2.0), 2.0) * step(min(p.y, HIGH - p.y), 0.4 + 2.0 * hurt);
      c = mix(c, vec3f(0.05, 0.04, 0.05), 0.9 * grown * inside(way - 0.03 - 0.07 * hurt));
    }
  }
  if (down > 0.0) {
    // A storey that gave way: folded posts in rubble and dust.
    // It lies heaped, not slanted as its walls were.
    let q = vec2f(in.world.x - in.foot + HALF, p.y * mix(1.0, 0.28, down));
    let lumps = noise(q * 1.7 + own * 11.0);
    let grit = noise(q * 6.0 + own * 5.0);
    var heap = mix(vec3f(0.15, 0.125, 0.14), vec3f(0.50, 0.43, 0.41), smoothstep(0.3, 0.8, 0.5 * lumps + 0.5 * grit));
    // Some of its posts stick out of it, folded, each its own way.
    let post = floor(q.x / 1.8 + 5.0 * hash(own + 2.0));
    let odd = hash(vec2f(post, own.y + 20.0 * own.x));
    let fold = abs((fract(q.x / 1.8 + 5.0 * hash(own + 2.0)) - 0.5) * 1.8 + (odd - 0.5) * 2.6 * down * (p.y / 4.0 - 0.5));
    heap = mix(heap, vec3f(0.50, 0.44, 0.43) * (0.7 + 0.5 * grit), inside(fold - 0.09) * step(0.55, odd));
    // Its floor broke into slabs that lie on it askew, lit from above.
    let long = 2.1 + 1.3 * hash(own + 7.0);
    let part = floor(q.x / long + own.y * 0.37);
    let lies = hash(vec2f(part, own.y * 3.0 + 50.0 * own.x));
    let off = (fract(q.x / long + own.y * 0.37) - 0.5) * long;
    let slab = q.y - 0.75 + 0.5 * (lies - 0.5) - (lies - 0.5) * 0.7 * off * down;
    let plate = max(abs(slab) - 0.16, abs(off) - 0.5 * long + 0.06 + 0.25 * lies);
    heap = mix(heap * mix(1.0, 0.55, smoothstep(-0.5, -0.16, slab) * step(slab, -0.16)), mix(vec3f(0.36, 0.31, 0.32), vec3f(0.74, 0.60, 0.54), smoothstep(-0.05, 0.16, slab)) * (0.8 + 0.3 * grit), inside(plate));
    // In Forces what gave way is grey rubble without a colour of load.
    c = mix(c, select(heap, vec3f(dot(heap, vec3f(0.333))) * 1.15, forces()), smoothstep(0.05, 0.6, down));
  }
  // The foot lies in the street's shade, the top in the last light; a load looks alike at every height.
  c *= select(mix(0.86, 1.06, smoothstep(0.0, 36.0, in.world.y)), 1.0, forces());
  // What fell lies ragged at its sides.
  let ragged = down * (0.5 + 1.6 * noise(vec2f(in.world.y * 1.1, 9.0 * own.x + 4.0 * sign(x))) * noise(vec2f(in.world.y * 3.7, 5.0 * sign(x))));
  let within = inside(abs(x) - HALF + ragged);
  return vec4f(light_of(c) * within, within);
}

@vertex fn roof_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Wall {
  let top = storeys[(i + 1u) * u32(STOREYS) - 1u].high;
  let q = vec2f(f32(k & 1u) * 2.0 - 1.0, f32(k >> 1u));
  let local = vec2f(q.x * (HALF + 0.3), q.y * 4.2);
  let lean = top.z;
  let world = top.xy + vec2f(cos(lean) * local.x + sin(lean) * local.y, cos(lean) * local.y - sin(lean) * local.x);
  return Wall(placed(world), local, world, vec4f(f32(i), 0.0, 0.0, 0.0), 0.0, 0.0);
}
@fragment fn roof_fragment(in: Wall) -> @location(0) vec4f {
  let p = in.p;
  var c = vec4f(0.0);
  let shade = 0.8 + 0.3 * smoothstep(-HALF, HALF, p.x);
  c = over(c, vec3f(0.22, 0.20, 0.25), inside(box(p - vec2f(2.4, 3.0), vec2f(0.035, 1.1))));
  c = over(c, vec3f(1.0, 0.25, 0.16), inside(length(p - vec2f(2.4, 4.0)) - 0.12));
  c = over(c, vec3f(0.36, 0.31, 0.34) * shade, inside(box(p - vec2f(-1.6, 0.95), vec2f(1.5, 0.75))));
  c = over(c, vec3f(0.24, 0.21, 0.25), inside(max(box(p - vec2f(-1.6, 0.95), vec2f(1.2, 0.5)), 0.09 - abs(fract(p.y * 3.4) - 0.5))));
  c = over(c, vec3f(0.42, 0.35, 0.35) * shade, inside(box(p - vec2f(1.9, 1.05), vec2f(0.95, 0.9))));
  c = over(c, vec3f(0.62, 0.52, 0.47) * shade, inside(box(p - vec2f(0.0, 0.2), vec2f(HALF + 0.12, 0.24))));
  return vec4f(light_of(aside(c.rgb, 0.5)) * c.a, c.a);
}

@vertex fn weight_vertex(@builtin(vertex_index) k: u32) -> Part {
  let middle = vec2f(view.hang.x, view.hang.y - 4.0);
  return quad(k, middle, vec2f(HALF + 0.6, 4.6));
}
/** The weight on its cables between two dampers. */
@fragment fn weight_fragment(in: Part) -> @location(0) vec4f {
  let lean = view.hang.z;
  // In the roof's own frame, so that it hangs in the room whatever happens below.
  let q = in.p - view.hang.xy;
  let p = vec2f(cos(lean) * q.x - sin(lean) * q.y, sin(lean) * q.x + cos(lean) * q.y);
  let w = view.weight.xy - view.hang.xy;
  let half = view.weight.zw;
  var c = vec4f(0.0);
  for (var side = -1.0; side < 2.0; side += 2.0) {
    // Rubber on brackets where it would hit.
    let stop_ = vec2f(side * (half.x + ROOM), w.y);
    c = over(c, vec3f(0.27, 0.25, 0.30), inside(box(p - vec2f(side * (HALF - 0.3), w.y), vec2f(0.32, 0.8))));
    c = over(c, aside(vec3f(0.95, 0.72, 0.20), 0.6), inside(box(p - stop_ - vec2f(side * 0.1, 0.0), vec2f(0.1, 0.62))));
    c = piston(c, p, vec2f(side * (HALF - 0.3), w.y - 0.05), vec2f(w.x + side * (half.x - 0.1), w.y - 0.05), 0.2, select(view.hang.w, 0.0, forces()));
    // Two cables on each side, so it stays level.
    let a = vec2f(side * half.x * 0.62, -CABLE);
    let b = w + vec2f(side * half.x * 0.62, half.y * 0.8);
    let t = clamp(dot(p - a, b - a) / max(dot(b - a, b - a), 0.01), 0.0, 1.0);
    let off = length(p - mix(a, b, t));
    var cable = vec3f(0.86, 0.83, 0.82);
    var thick = 0.055;
    if (forces()) { cable = seen_through(cable, view.forces.z, 0.22, 0.85); thick = 0.11; }
    c = over(c, cable, inside(off - thick));
    c = over(c, vec3f(0.30, 0.28, 0.32), inside(box(p - a - vec2f(0.0, 0.1), vec2f(0.24, 0.17))));
  }
  let r = p - w;
  let drum = box(r, half - 0.22) - 0.22;
  let n = r.x / half.x;
  let brass = mix(vec3f(0.36, 0.22, 0.09), vec3f(1.0, 0.80, 0.42), pow(max(0.0, 1.0 - abs(n - 0.32)), 1.7)) + vec3f(0.35, 0.28, 0.18) * smoothstep(0.10, 0.0, abs(n - 0.34));
  let seam = abs(fract(r.y / 0.44 + 0.5) - 0.5) * 0.44;
  var metal = brass * mix(0.62, 1.0, smoothstep(0.0, 0.05, seam)) * (0.9 + 0.12 * smoothstep(-half.y, half.y, r.y));
  if (forces()) { metal = seen_through(metal, view.forces.z, 0.22, 0.85); }
  c = over(c, metal, inside(drum));
  return vec4f(light_of(c.rgb) * c.a, c.a);
}

struct Heap { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) @interpolate(flat) own: vec2f, } // own: tower, height
@vertex fn heap_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Heap {
  let s = storeys[i * u32(STOREYS)];
  let high = s.own.z;
  let half = vec2f(HALF + high / SLOPE + 2.0, 0.5 * high + 1.0) * step(0.02, high);
  let q = (vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0) * half + vec2f(0.0, half.y - 0.2);
  return Heap(placed(q + vec2f(s.low.x, 0.0)), q, vec2f(s.own.x, high));
}
/** The rubble on the ground: broken floors and bent beams, each lying its own way, down the sides aslant. */
@fragment fn heap_fragment(in: Heap) -> @location(0) vec4f {
  let p = in.p;
  let high = in.own.y;
  let seed = 31.0 * in.own.x;
  let full = clamp(high / 2.0, 0.0, 1.0);
  let foot = HALF + high / SLOPE;
  let grit = noise(p * 6.0 + seed);
  // Metres under the heap's face, which is lumpy.
  let deep = min(high, (foot - abs(p.x)) * SLOPE) - p.y + full * 1.3 * (noise(p * vec2f(0.55, 0.3) + seed) - 0.55);
  var c = vec4f(0.0);
  c = over(c, mix(vec3f(0.13, 0.11, 0.125), vec3f(0.42, 0.35, 0.34), smoothstep(0.35, 0.85, 0.5 * noise(p * 2.2 + seed) + 0.5 * grit)), inside(-deep + 0.35 * grit));
  let size = vec2f(1.7, 0.62);
  let here = floor(p / size);
  // From the top down, so that what lies lower lies in front.
  for (var j = 2; j >= -2; j--) {
    for (var i = -1; i < 2; i++) {
      let cell = here + vec2f(f32(i), f32(j));
      let own = vec4f(hash(cell + seed), hash(cell + seed + 41.0), hash(cell + seed + 83.0), hash(cell + seed + 127.0));
      let middle = (cell + 0.2 + 0.6 * own.xy) * size;
      let under = min(high, (foot - abs(middle.x)) * SLOPE) - middle.y;
      if (under < 0.05 || middle.y < 0.1) { continue; }
      let side = clamp(middle.x / HALF, -1.0, 1.0);
      let angle = 1.5 * (own.z - 0.5) - 0.45 * side;
      let off = p - middle;
      let q = vec2f(cos(angle) * off.x + sin(angle) * off.y, cos(angle) * off.y - sin(angle) * off.x);
      let beam = own.w > 0.72;
      let half = full * select(vec2f(0.35 + 1.05 * own.x * own.x, 0.11 + 0.15 * own.y), vec2f(1.0 + 0.7 * own.x, 0.075), beam);
      // Its ends broke off slantwise.
      let end = abs(q.x + (own.y - 0.5) * 1.6 * q.y) - half.x + 0.1 * half.x * own.z;
      let rim = select(max(end, abs(q.y) - half.y), box(q, half), beam);
      let shade = smoothstep(0.35, 0.0, box(q + vec2f(0.0, 0.14), half));
      c = vec4f(c.rgb * (1.0 - 0.6 * shade), c.a);
      // Lit from above and from the low sun on the right.
      let lit = clamp(0.5 + 0.5 * q.y / half.y, 0.0, 1.0) * 0.7 + 0.3 * clamp(0.5 + 0.45 * side - 0.6 * angle, 0.0, 1.0);
      let stuff = select(mix(vec3f(0.27, 0.235, 0.25), vec3f(0.76, 0.60, 0.52), lit), mix(vec3f(0.17, 0.12, 0.12), vec3f(0.62, 0.38, 0.27), lit), beam);
      c = over(c, stuff * (0.78 + 0.16 * own.y + 0.22 * grit), inside(rim));
      if (!beam && own.w < 0.16) {
        // A piece of the front with what is left of its panes.
        let pane = abs(fract(q.x * 1.5 + own.x) - 0.5) / 1.5 - 0.24;
        c = over(c, mix(vec3f(0.10, 0.11, 0.17), vec3f(0.34, 0.38, 0.55), smoothstep(-0.1, 0.12, q.y)), inside(max(rim + 0.06, pane)));
      }
    }
  }
  // Darker toward the ground, warm where the sun meets it.
  let rgb = c.rgb * mix(0.62, 1.05, smoothstep(0.0, 3.5, p.y)) + vec3f(0.06, 0.03, 0.01) * smoothstep(0.0, foot, p.x);
  let a = c.a * inside(-p.y);
  return vec4f(light_of(aside(rgb, 1.15)) * a, a);
}

struct Swirl { @builtin(position) at: vec4f, @location(0) q: vec2f, @location(1) p: vec2f, @location(2) @interpolate(flat) own: vec4f, }
@vertex fn eddy_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Swirl {
  let e = eddies[i];
  let q = vec2f(f32(k & 1u) * 2.0 - 1.0, f32(k >> 1u));
  // It leaves the tower's edge, widens and goes with the wind, away behind the towers.
  let wide = 1.1 + 0.55 * e.age;
  let p = vec2f(e.x + e.side * (HALF + 0.3 + 1.5 * (1.0 - exp(-0.9 * e.age))) + q.x * wide, q.y * e.top);
  return Swirl(placed(p), q, p, vec4f(e.side, e.age, wide, e.x));
}
/** An upright whirl of air, seen from the front: haze that goes round. */
@fragment fn eddy_fragment(in: Swirl) -> @location(0) vec4f {
  let across = clamp(in.q.x, -1.0, 1.0);
  let turn = asin(across) - in.own.x * in.own.y * 3.4;
  let y = in.p.y;
  let threads = 0.65 * noise(vec2f(turn * 1.5 + 0.55 * y + in.own.w, y * 0.10)) + 0.35 * noise(vec2f(turn * 3.0 + 1.1 * y, y * 0.2 + in.own.w));
  let body = pow(1.0 - across * across, 1.6);
  let fades = smoothstep(0.0, 0.35, in.own.y) * exp(-0.55 * in.own.y);
  let ends = smoothstep(0.0, 5.0, y) * smoothstep(1.0, 0.86, in.q.y);
  let a = 0.8 * view.wind * body * fades * ends * smoothstep(0.38, 0.75, threads);
  return vec4f(light_of(aside(vec3f(0.90, 0.90, 1.0), 0.6)) * a, a);
}

struct Bit { @builtin(position) at: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) own: vec4f, }
const BITS = 40u;
@vertex fn bit_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Bit {
  let crash = crashes[i / BITS];
  let n = f32(i % BITS);
  let own = vec4f(hash(vec2f(n, crash.seed)), hash(vec2f(n + 50.0, crash.seed)), hash(vec2f(n + 90.0, crash.seed)), n);
  let q = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  var out: Bit;
  let t = crash.age;
  if (crash.dust > 0.0) {
    if (n > 33.0) { return Bit(vec4f(2.0, 2.0, 0.0, 1.0), q, own); }
    // Dust shoots out to both sides, slows down and hangs.
    let way = sign(own.x - 0.5);
    let far = (HALF * 0.75 + (1.0 - exp(-1.3 * t)) * (1.0 + 6.5 * own.y) * crash.size);
    let middle = crash.at + vec2f(way * far, (own.z - 0.35) * 1.4 + 0.5 * t * own.z * crash.size);
    let r = crash.size * (0.7 + 0.9 * own.z) * (0.7 + 1.2 * (1.0 - exp(-0.8 * t)));
    out.at = placed(vec2f(middle.x, max(middle.y, crash.at.y - 0.4)) + q * r);
    out.own = vec4f(own.x, own.y, 0.8 * smoothstep(0.0, 0.12, t) * exp(-0.5 * t) * smoothstep(7.0, 5.0, t), 1.0);
  } else {
    let start = crash.at + vec2f((own.x - 0.5) * 2.0 * HALF, 1.5 * (own.y - 0.3));
    let speed = vec2f((own.x - 0.5) * 5.0, 1.8 * own.z);
    let hits = (speed.y + sqrt(speed.y * speed.y + 19.62 * max(start.y, 0.05))) / 9.81;
    let s = min(t, hits);
    let middle = start + speed * s - vec2f(0.0, 4.905 * s * s);
    let r = 0.09 + 0.17 * own.y * own.z;
    let angle = own.z * 9.0 + s * (6.0 - 12.0 * own.x);
    let flat_ = select(abs(cos(s * 9.0 + own.y * 6.0)) * 0.7 + 0.3, 0.25, t > hits);
    let shape = vec2f(q.x * cos(angle) - q.y * flat_ * sin(angle), q.x * sin(angle) + q.y * flat_ * cos(angle)) * r;
    out.at = placed(middle + shape);
    out.own = vec4f(own.x, flat_, smoothstep(5.0, 3.5, t), 0.0);
  }
  out.q = q;
  return out;
}
@fragment fn bit_fragment(in: Bit) -> @location(0) vec4f {
  if (in.own.w > 0.0) {
    let r = length(in.q);
    let puff = noise(in.q * 2.2 + in.own.x * 40.0) * 0.6 + noise(in.q * 5.0 + in.own.y * 40.0) * 0.4;
    let a = in.own.z * smoothstep(1.0, 0.25, r + 0.5 * (puff - 0.4));
    let dust = mix(vec3f(0.42, 0.33, 0.34), vec3f(0.86, 0.64, 0.50), clamp(0.5 + 0.35 * in.q.x + 0.3 * in.q.y, 0.0, 1.0));
    return vec4f(light_of(aside(dust, 0.6)) * a, a);
  }
  // A three-sided piece of glass that flashes as it turns.
  if (in.q.x + in.q.y > 0.5) { discard; }
  let c = mix(vec3f(0.40, 0.38, 0.45), vec3f(1.0, 0.86, 0.70), smoothstep(0.7, 1.0, in.own.y));
  return vec4f(light_of(aside(c, 0.6)), 1.0) * in.own.z;
}
