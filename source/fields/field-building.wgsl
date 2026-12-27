// The house of fields/building.wgsl on its street at dusk: boxes with ragged edges where their joints broke, a low sun and
// a sky that both cast shadows, and what is only drawn: shards of the panes, dust, the flash of a charge and the street.
// Metres; x right and y down as in the flat picture, z up. fields/fringes.wgsl is behind it.
struct View {
  eye: mat4x4f,
  // The way to the eye and to the sun, then half a metre in the picture across and down.
  toward: vec4f,
  sun: vec4f,
  // The clock, the view that is on, how many joints and the first pane.
  now: vec4f,
  // How many pieces the house has: the balls and the cars come after them.
  own: vec4f,
  // Where the light of the sun and of 16 parts of the sky falls, and the ways to them.
  light: array<mat4x4f, 17>,
  ways: array<vec4f, 17>,
}
struct Piece { at: vec4f, turn: vec4f, vel: vec4f, spin: vec4f, }
struct Built { half: vec4f, look: vec4f, home: vec4f, }
struct Bond { a: vec4f, b: vec4f, axis: vec4f, bend: vec4f, section: vec4f, bent: vec4f, state: vec4f, ends: vec4u, }
struct Sum { force: vec4f, turning: vec4f, blown: vec4f, fell: vec4f, hard: vec4f, }
struct Charge { at: vec4f, when: f32, }
// body: which box of the street it goes with, from 1 on, counted from the house's last piece.
struct Thing { at: vec4f, half: vec4f, body: vec4f, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> pieces: array<Piece>;
@group(0) @binding(2) var<storage, read> built: array<Built>;
@group(0) @binding(3) var<storage, read> bonds: array<Bond>;
@group(0) @binding(4) var<storage, read> sums: array<Sum>;
/** The pieces as they stood before anything happened. */
@group(0) @binding(5) var<storage, read> rest: array<Piece>;
/** The six sides of each piece, x-, x+, y- and so on: push or pull, how much more of it at the edges, and shear. */
@group(0) @binding(6) var<storage, read> loads: array<vec4f>;
@group(0) @binding(7) var<uniform> charge: Charge;
@group(0) @binding(8) var<storage, read> things: array<Thing>;
@group(0) @binding(9) var<uniform> light_drawn: vec4u;
@group(1) @binding(0) var shades: texture_depth_2d_array;
@group(1) @binding(1) var shader: sampler_comparison;

const OWN = 0u;
const FORCES = 1u;
const GLASS = 2u;
const SHARDS = 3u;
fn shows() -> u32 { return u32(view.now.y); }
fn rot(q: vec4f, v: vec3f) -> vec3f { let t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
fn hash(p: vec3f) -> f32 {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let low = mix(mix(hash(i), hash(i + vec3f(1.0, 0.0, 0.0)), u.x), mix(hash(i + vec3f(0.0, 1.0, 0.0)), hash(i + vec3f(1.0, 1.0, 0.0)), u.x), u.y);
  let high = mix(mix(hash(i + vec3f(0.0, 0.0, 1.0)), hash(i + vec3f(1.0, 0.0, 1.0)), u.x), mix(hash(i + vec3f(0.0, 1.0, 1.0)), hash(i + vec3f(1.0, 1.0, 1.0)), u.x), u.y);
  return mix(low, high, u.z);
}
fn rough(p: vec3f) -> f32 { return 0.55 * noise(p) + 0.3 * noise(p * 2.1 + 7.0) + 0.15 * noise(p * 4.3 + 3.0); }
fn grey(c: vec3f) -> f32 { return dot(c, vec3f(0.3, 0.55, 0.15)); }
const NOWHERE = vec4f(3.0, 3.0, 3.0, 1.0);
const QUAD = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));

// Light.
const SUN = vec3f(2.9, 1.75, 0.98);
const SKY = vec3f(0.25, 0.27, 0.5);
fn sun_at(at: vec3f, n: vec3f, spread: f32) -> f32 {
  let p = view.light[0] * vec4f(at + n * 0.13, 1.0);
  let uv = p.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv < vec2f(0.002)) || any(uv > vec2f(0.998))) { return 1.0; }
  var sum = 0.0;
  for (var y = -1.0; y < 2.0; y += 1.0) {
    for (var x = -1.0; x < 2.0; x += 1.0) {
      sum += textureSampleCompareLevel(shades, shader, uv + vec2f(x, y) * spread / 2048.0, 0u, p.z - 0.0005);
    }
  }
  return sum / 9.0;
}
/** How much of the sky a place sees that looks along `n`: worked out at the corners of what is drawn. */
fn sky_at(at: vec3f, n: vec3f) -> f32 {
  var sum = 0.0;
  var all = 0.0;
  for (var k = 1u; k < 17u; k++) {
    let c = dot(n, view.ways[k].xyz);
    if (c <= 0.0) { continue; }
    all += c;
    let p = view.light[k] * vec4f(at + n * 0.06, 1.0);
    let uv = p.xy * vec2f(0.5, -0.5) + 0.5;
    sum += c * select(textureSampleCompareLevel(shades, shader, uv, k, p.z - 0.001), 1.0, any(uv < vec2f(0.002)) || any(uv > vec2f(0.998)));
  }
  return sum / max(all, 1e-3) * clamp(0.55 + 0.45 * n.z, 0.12, 1.0);
}
/** How bright a charge still flashes. */
fn flash() -> f32 {
  let age = view.now.x - charge.when;
  return select(0.0, exp(-age / 0.09), charge.at.w > 0.0 && age >= 0.0 && age < 0.8);
}
fn lit(colour: vec3f, at: vec3f, n: vec3f, sky: f32, spread: f32) -> vec3f {
  let s = max(dot(n, view.sun.xyz), 0.0);
  let bounce = vec3f(0.36, 0.22, 0.13) * clamp(0.5 - 0.5 * n.z, 0.0, 1.0) * (0.25 + 0.75 * sky);
  var light = SKY * sky * 1.05 + bounce;
  if (s > 0.0) { light += SUN * s * sun_at(at, n, spread); }
  let burst = flash();
  if (burst > 0.01) {
    let way = charge.at.xyz - at;
    light += vec3f(9.0, 5.2, 2.2) * burst * charge.at.w * max(0.0, 0.25 + 0.75 * dot(n, normalize(way))) / (4.0 + dot(way, way)) * 2.0;
  }
  return colour * light;
}
/** Rolls bright light off as a film does. */
fn tone(c: vec3f) -> vec4f {
  let x = c * 0.62;
  return vec4f(clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0)), 1.0);
}
const FAR = vec3f(0.0095, 0.0085, 0.018);
/** What is not the house stays dim in the other views. */
fn aside(c: vec4f) -> vec4f {
  if (shows() == OWN) { return c; }
  return vec4f(vec3f(0.012, 0.015, 0.022) * (0.5 + 3.0 * sqrt(grey(c.rgb))), c.a);
}

// The pieces.
struct Out {
  @builtin(position) pos: vec4f,
  @location(0) at: vec3f,
  @location(1) own: vec3f,
  @location(2) face: vec3f,
  @location(3) @interpolate(flat) i: u32,
  @location(4) worn: f32,
  @location(5) sky: f32,
  // Stress along the three axes, and in shear; in Movement x says whether it goes out or back.
  @location(6) load: vec4f,
}
/** How much a small way from home is drawn larger, as in the flat city (`larger` in field-city-views.wgsl). */
fn larger(way: f32) -> f32 { return 1.0 + 19.0 / (1.0 + pow(way / 0.07, 1.5)); }
fn placed(i: u32, own: vec3f) -> vec3f {
  let p = pieces[i];
  var way = p.at.xyz;
  if (shows() > FORCES) {
    let from_home = way - rest[i].at.xyz;
    way += from_home * (larger(length(from_home)) - 1.0);
  }
  return built[i].home.xyz + way + rot(p.turn, own);
}
struct Spot { own: vec3f, face: vec3f, u: vec3f, worn: f32, }
/** Corner `v` of a box whose sides are sheets of `grid` by `grid`; edges where a joint broke are ragged. */
fn corner(v: u32, i: u32, grid: u32) -> Spot {
  let h = built[i].half.xyz;
  let line = grid + 1u;
  let side = v / (line * line);
  let c = v % (line * line);
  let uv = vec2f(f32(c % line), f32(c / line)) / f32(grid) * 2.0 - 1.0;
  let n = side / 2u;
  let s = select(-1.0, 1.0, side % 2u == 1u);
  var u = vec3f(0.0);
  var face = vec3f(0.0);
  face[n] = s;
  u[n] = s;
  u[(n + 1u) % 3u] = uv.x * s;
  u[(n + 2u) % 3u] = uv.y;
  let open = u32(pieces[i].at.w) >> 3u;
  var own = u * h;
  var worn = 0.0;
  if (open != 0u && grid > 1u) {
    let wild = own + 11.0 * built[i].look.z;
    for (var a = 0u; a < 3u; a++) {
      let bit = 2u * a + select(0u, 1u, u[a] > 0.0);
      if (((open >> bit) & 1u) == 1u) {
        let near = smoothstep(0.35, 1.0, abs(u[a]));
        own[a] -= sign(u[a]) * near * min(0.17, 0.5 * h[a]) * rough(wild * 3.7 + f32(bit) * 5.0) * 1.15;
        worn = max(worn, near);
      }
    }
  }
  return Spot(own, face, u, worn);
}
@vertex fn piece_shade(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> @builtin(position) vec4f {
  if (built[i].look.w > 0.0 || (u32(pieces[i].at.w) & 7u) == SHARDS) { return NOWHERE; }
  return view.light[light_drawn.x] * vec4f(placed(i, corner(v, i, 1u).own), 1.0);
}
/** What hides dust: all that is drawn in all of a pixel's samples. */
fn hides(v: u32, i: u32, grid: u32) -> vec4f {
  if (hidden(i) || (u32(pieces[i].at.w) >> 3u != 0u) != (grid > 1u) || (shows() == FORCES && (u32(pieces[i].at.w) & 7u) != 0u)) { return NOWHERE; }
  return view.eye * vec4f(placed(i, corner(v, i, grid).own), 1.0);
}
@vertex fn whole_hides(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> @builtin(position) vec4f { return hides(v, i, 1u); }
@vertex fn broken_hides(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> @builtin(position) vec4f { return hides(v, i, SHEET); }
@vertex fn thing_hides(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> @builtin(position) vec4f {
  let o = thing_at(v, i);
  return select(NOWHERE, view.eye * vec4f(o.at, 1.0), o.samples != 0u && in_the_way(things[i]) == 15u);
}
@vertex fn ground_hides(@builtin(vertex_index) v: u32) -> @builtin(position) vec4f { return view.eye * vec4f(QUAD[v] * 200.0, 0.0, 1.0); }
fn load_at(i: u32, u: vec3f) -> vec4f {
  var out = vec4f(0.0);
  for (var a = 0u; a < 3u; a++) {
    let across = u[(a + 1u) % 3u];
    let along = u[(a + 2u) % 3u];
    let low = loads[6u * i + 2u * a];
    let high = loads[6u * i + 2u * a + 1u];
    let share = 0.5 + 0.5 * u[a];
    out[a] = mix(low.x + low.y * along - low.z * across, high.x + high.y * along - high.z * across, share);
    out.w += mix(low.w, high.w, share);
  }
  return out;
}
fn piece_out(v: u32, i: u32, grid: u32) -> Out {
  let c = corner(v, i, grid);
  let at = placed(i, c.own);
  let n = rot(pieces[i].turn, c.face);
  // A side that faces away is not seen; a ragged one may still show a little round its edge.
  if (dot(n, view.toward.xyz) < select(0.0, -0.5, grid > 1u)) { return Out(NOWHERE, vec3f(0.0), vec3f(0.0), vec3f(0.0), 0u, 0.0, 0.0, vec4f(0.0)); }
  // From a little inside the edge: right at it the piece beside it would be in the way.
  let sky = sky_at(placed(i, c.own - (1.0 - abs(c.face)) * c.u * 0.12), n);
  var load = vec4f(0.0);
  if (shows() == FORCES) {
    load = load_at(i, c.u);
  } else if (shows() != OWN) {
    let way = pieces[i].at.xyz - rest[i].at.xyz;
    load.x = dot(way, pieces[i].vel.xyz) / (length(way) + 0.004);
  }
  return Out(view.eye * vec4f(at, 1.0), at, c.own, c.face, i, c.worn, sky, load);
}
fn hidden(i: u32) -> bool { return built[i].look.w > 0.0 || (u32(pieces[i].at.w) & 7u) == SHARDS; }
@vertex fn whole_vertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
  if (hidden(i) || u32(pieces[i].at.w) >> 3u != 0u) { return Out(NOWHERE, vec3f(0.0), vec3f(0.0), vec3f(0.0), 0u, 0.0, 0.0, vec4f(0.0)); }
  return piece_out(v, i, 1u);
}
@vertex fn broken_vertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
  if (hidden(i) || u32(pieces[i].at.w) >> 3u == 0u) { return Out(NOWHERE, vec3f(0.0), vec3f(0.0), vec3f(0.0), 0u, 0.0, 0.0, vec4f(0.0)); }
  return piece_out(v, i, SHEET);
}
/** Stress in m²/s² that sets how fast the colours go round. */
const FRINGE = 700.0;
/** In Forces walls and panes that bear little are drawn in one or two of a pixel's four samples: the frame shows through. */
struct Seen { @location(0) colour: vec4f, @builtin(sample_mask) samples: u32, }
@fragment fn piece_fragment(in: Out) -> Seen {
  let p = pieces[in.i];
  let b = built[in.i];
  let kind = u32(p.at.w) & 7u;
  let h = b.half.xyz;
  let straight = rot(p.turn, in.face);
  var n = normalize(cross(dpdx(in.at), dpdy(in.at)));
  if (dot(n, straight) < 0.0) { n = -n; }
  let step = fwidth(in.load);
  let f = in.face;
  let u = in.own / h;
  let home = in.own + 7.0 * b.look.z;
  let grain = rough(home * 9.0);
  let fine = noise(home * 41.0);
  let concrete = vec3f(0.4, 0.38, 0.36) * (0.72 + 0.5 * grain) * (0.86 + 0.28 * fine);
  var colour = concrete;
  let painted = u32(b.look.y);
  let sides = array<vec3f, 5>(vec3f(0.0), vec3f(0.0, -1.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(-1.0, 0.0, 0.0), vec3f(1.0, 0.0, 0.0));
  let out = sides[select(0u, painted, painted < 5u)];
  if (kind == 1u) {
    let brick_at = vec2f(in.own.x + in.own.y, in.own.z);
    let row = floor(brick_at.y / 0.09 + 20.0);
    let across = brick_at.x / 0.26 + 0.5 * (row % 2.0) + 20.0;
    let g = abs(fract(vec2f(across, brick_at.y / 0.09 + 20.0)) - 0.5);
    let joint = max(smoothstep(0.44, 0.48, g.x), smoothstep(0.36, 0.44, g.y));
    let brick = mix(vec3f(0.36, 0.13, 0.075) * (0.65 + 0.7 * hash(vec3f(floor(across), row, 9.0 * b.look.z))), vec3f(0.36, 0.33, 0.29), joint);
    colour = brick * (0.8 + 0.4 * grain);
    if (painted < 5u && dot(f, out) > 0.5) {
      var paint = select(vec3f(0.5, 0.3, 0.17), vec3f(0.25, 0.22, 0.22), b.look.x < 0.5) * (0.88 + 0.2 * grain);
      let line = smoothstep(0.93, 0.97, u.z) * step_line(b.look.x);
      paint *= 1.0 - 0.28 * line;
      colour = mix(paint, colour, smoothstep(0.48, 0.53, rough(home * 2.3) * 0.62 + 0.55 * in.worn * f32(p.vel.w > 0.5) - 0.02));
    }
    if (painted == 7u) { colour = mix(vec3f(0.45, 0.4, 0.33) * (0.85 + 0.3 * grain), colour, smoothstep(0.3, 0.7, in.worn)); }
  }
  var glow = vec3f(0.0);
  if (kind == GLASS) {
    let sideways = abs(out.x) > 0.5;
    let wide = select(h.x, h.y, sideways);
    let bar = min(min(wide * (1.0 - abs(select(u.x, u.y, sideways))), h.z * (1.0 - abs(u.z))), abs(select(u.x, u.y, sideways)) * wide);
    let frame = 1.0 - smoothstep(0.045, 0.055, bar);
    // A window is two pieces high: both share their light.
    let room = hash(vec3f(b.look.x * 3.0 + 1.0, floor(b.home.x + 6.5) + 9.0, f32(painted) + floor(b.home.y + 4.5) * 0.5));
    colour = mix(vec3f(0.05, 0.065, 0.09), vec3f(0.5, 0.45, 0.4), frame);
    if (abs(dot(f, out)) < 0.5) { colour = vec3f(0.25, 0.32, 0.33); }
    glow = vec3f(2.3, 0.85, 0.17) * step_up(0.55, room) * (1.0 - frame) * step_up(0.5, dot(f, out)) * (0.75 + 0.25 * u.z);
    glow += pow(max(dot(reflect(-view.sun.xyz, n), view.toward.xyz), 0.0), 40.0) * vec3f(1.2, 0.8, 0.5) * (1.0 - frame);
  }
  if (kind == 0u && painted == 0u && f.z > 0.5) {
    let tile = vec3f(0.33, 0.21, 0.13) * (0.75 + 0.4 * hash(vec3f(floor(home.xy * vec2f(4.0, 1.4)), 3.0)));
    let roof = vec3f(0.2, 0.2, 0.215) * (0.7 + 0.6 * fine);
    colour = mix(select(tile, roof, b.look.x > STOREYS - 1.5), concrete, smoothstep(0.25, 0.75, in.worn));
  }
  if (shows() == FORCES) {
    // The difference of the stresses in the face that is seen, as a loaded plastic model shows it between crossed filters.
    let s = in.load;
    let apart = select(select(s.x - s.y, s.x - s.z, abs(f.y) > 0.5), s.y - s.z, abs(f.x) > 0.5);
    let rounds = rounds_at(length(vec2f(apart, 2.0 * s.w)) / FRINGE);
    let steps = (step.x + step.y + step.z + step.w) / FRINGE;
    let shade = 0.35 + 0.65 * in.sky + 0.25 * max(dot(n, view.sun.xyz), 0.0);
    let seen = vec3f(0.10, 0.12, 0.15) + 0.22 * grey(colour) + fringes(rounds, steps) * select(0.85, 0.3, kind == GLASS);
    let samples = select(select(select(1u, 3u, rounds > 0.12), 15u, rounds > 0.35), 15u, kind == 0u);
    return Seen(vec4f(pow(seen * shade, vec3f(2.2)), 1.0), samples);
  }
  if (shows() != OWN) {
    // From blue, coming back, over grey at rest to orange, going out.
    let share = in.load.x / (abs(in.load.x) + 0.6);
    let way = mix(vec3f(0.50, 0.52, 0.55), select(vec3f(0.10, 0.62, 1.0), vec3f(1.0, 0.50, 0.10), share > 0.0), pow(abs(share), 0.7));
    let shade = 0.35 + 0.65 * in.sky + 0.3 * max(dot(n, view.sun.xyz), 0.0);
    return Seen(vec4f(pow(way * shade * (0.75 + 0.6 * grey(colour)), vec3f(2.2)), 1.0), 15u);
  }
  // Dust lies on what has fallen.
  let dusty = 0.45 * clamp(p.vel.w * 0.2, 0.0, 1.0) * clamp(n.z, 0.0, 1.0) * f32(kind != GLASS);
  colour = mix(colour, vec3f(0.42, 0.37, 0.32) * (0.8 + 0.3 * grain), dusty);
  return Seen(tone(lit(colour, in.at, n, in.sky, 1.6) + glow), 15u);
}
fn step_up(edge: f32, x: f32) -> f32 { return select(0.0, 1.0, x >= edge); }
/** Every other storey has a line in its plaster. */
fn step_line(storey: f32) -> f32 { return step_up(1.5, fract((storey + 0.5) * 0.5) * 4.0); }

// The ground: a sheet whose corners know how much sky they see.
struct Flat { @builtin(position) pos: vec4f, @location(0) at: vec3f, @location(1) sky: f32, }
@vertex fn ground_vertex(@builtin(vertex_index) v: u32) -> Flat {
  let g = vec2f(f32(v % (CELLS + 1u)), f32(v / (CELLS + 1u)));
  let past = select(vec2f(0.0), sign(g - 48.0) * 150.0, (g < vec2f(0.5)) | (g > vec2f(95.5)));
  let at = vec3f(g - 48.0 + past, 0.0);
  return Flat(view.eye * vec4f(at, 1.0), at, sky_at(at, vec3f(0.0, 0.0, 1.0)));
}
/** 1 between the kerbs of a street, softly at its edges. */
fn within(x: f32, from_: f32, to: f32) -> f32 { return smoothstep(from_ - 0.02, from_ + 0.02, x) * (1.0 - smoothstep(to - 0.02, to + 0.02, x)); }
@fragment fn ground_fragment(in: Flat) -> @location(0) vec4f {
  let p = in.at.xy;
  let g = rough(vec3f(p * 1.3, 0.0));
  let fine = noise(vec3f(p * 19.0, 2.0));
  // Paving round the house and along the streets, and grass in the yard and the garden.
  let e = abs(fract(p) - 0.5);
  let slab = 0.82 + 0.2 * hash(vec3f(floor(p) + 200.0, 1.0)) + 0.16 * g;
  var colour = vec3f(0.27, 0.19, 0.15) * slab * (1.0 - 0.4 * smoothstep(0.465, 0.49, max(e.x, e.y)));
  let grass = max(within(-p.y, 9.5, 27.0) * (1.0 - step_up(12.6, p.x)), within(-p.x, 12.5, 30.0) * (1.0 - step_up(10.0, p.y)));
  let blades = noise(vec3f(p * vec2f(9.0, 23.0), 5.0));
  colour = mix(colour, vec3f(0.075, 0.105, 0.04) * (0.6 + 0.7 * g + 0.5 * blades), grass);
  let road = max(within(p.y, FRONT.x, FRONT.y), within(p.x, SIDE.x, SIDE.y));
  let kerb = max(within(p.y, FRONT.x - 0.18, FRONT.y + 0.18), within(p.x, SIDE.x - 0.18, SIDE.y + 0.18));
  colour = mix(colour, vec3f(0.36, 0.31, 0.28) * (0.8 + 0.3 * fine), kerb * (1.0 - road));
  var asphalt = vec3f(0.075, 0.07, 0.085) * (0.8 + 0.3 * g + 0.25 * fine);
  // Dashes along the middle of each street, and stripes to walk over at the corner.
  let crossing = within(p.y, FRONT.x, FRONT.y) * within(p.x, SIDE.x, SIDE.y);
  let dash = max(within(p.y, 15.42, 15.58) * step_up(0.5, fract(p.x / 6.0)) * within(p.y, FRONT.x, FRONT.y),
    within(p.x, 17.42, 17.58) * step_up(0.5, fract(p.y / 6.0)) * within(p.x, SIDE.x, SIDE.y)) * (1.0 - crossing);
  let stripes = max(within(p.x, 9.8, 12.6) * within(p.y, FRONT.x + 0.3, FRONT.y - 0.3) * step_up(0.5, fract(p.y + 0.2)),
    within(p.y, 7.2, 10.0) * within(p.x, SIDE.x + 0.3, SIDE.y - 0.3) * step_up(0.5, fract(p.x + 0.2)));
  let near_stripes = max(within(p.x, 9.0, 13.4) * within(p.y, FRONT.x, FRONT.y), within(p.y, 6.4, 10.8) * within(p.x, SIDE.x, SIDE.y));
  asphalt = mix(asphalt, vec3f(0.42, 0.4, 0.38) * (0.7 + 0.5 * g), max(dash * (1.0 - near_stripes), stripes) * 0.85);
  colour = mix(colour, asphalt, road);
  let seen = tone(lit(colour, in.at, vec3f(0.0, 0.0, 1.0), in.sky, 2.0) + colour * lamps(p));
  return mix(aside(seen), vec4f(FAR, 1.0), smoothstep(40.0, 100.0, length(p)));
}
/** The pools of light under the street lamps. */
fn lamps(p: vec2f) -> vec3f {
  var sum = 0.0;
  for (var i = 0u; i < LAMPS_LIT; i++) {
    let away = p - LAMPS[i];
    sum += 1.0 / pow(1.0 + dot(away, away) / 9.0, 2.0);
  }
  return vec3f(1.5, 0.85, 0.32) * sum;
}

// What stands round the house.
struct Scene { @builtin(position) pos: vec4f, @location(0) at: vec3f, @location(1) own: vec3f, @location(2) face: vec3f, @location(3) @interpolate(flat) i: u32, @location(4) sky: f32, @location(5) @interpolate(flat) samples: u32, }
fn thing_at(v: u32, i: u32) -> Scene {
  let t = things[i];
  let side = v / 81u;
  let c = v % 81u;
  let uv = vec2f(f32(c % 9u), f32(c / 9u)) / 4.0 - 1.0;
  let n = side / 2u;
  let s = select(-1.0, 1.0, side % 2u == 1u);
  var u = vec3f(0.0);
  var face = vec3f(0.0);
  face[n] = s;
  u[n] = s;
  u[(n + 1u) % 3u] = uv.x * s;
  u[(n + 2u) % 3u] = uv.y;
  if (t.at.w == CROWN) {
    face = normalize(u);
    u = face * (0.62 + 0.6 * rough(face * 2.6 + 9.0 * t.half.w));
  }
  if (t.at.w == BALL) { face = normalize(u); u = face; }
  var own = u * t.half.xyz;
  var at = t.at.xyz + own;
  if (t.body.x > 0.0) {
    let k = u32(view.own.x + t.body.x) - 1u;
    let p = pieces[k];
    if ((u32(p.at.w) & 7u) == SHARDS) { return Scene(NOWHERE, vec3f(0.0), vec3f(0.0), vec3f(0.0, 0.0, 1.0), i, 0.0, 0u); }
    if (t.at.w == BALL) { own = u * built[k].half.xyz; at = built[k].home.xyz + own; }
    face = rot(p.turn, face);
    at = built[k].home.xyz + p.at.xyz + rot(p.turn, at - built[k].home.xyz);
  }
  return Scene(vec4f(0.0), at, own, face, i, 0.0, 15u);
}
/** What stands between the eye and the house, or where its rubble falls, is drawn in few of a pixel's samples. */
fn in_the_way(t: Thing) -> u32 {
  let slant = length(view.toward.xy);
  if (slant < 0.05 || t.at.w == POST || t.at.w == LAMP || t.at.w == BALL) { return 15u; }
  let ahead = view.toward.xy / slant;
  let wide = length(t.half.xy);
  let beside = abs(dot(t.at.xy, vec2f(-ahead.y, ahead.x))) - wide - 10.0;
  let before = dot(t.at.xy, ahead);
  let covers = min((t.at.z + t.half.z) * slant / view.toward.z - (before - wide - 9.0), -beside);
  if (before < 0.0 || covers < 0.0) { return 15u; }
  return select(select(1u, 3u, covers < 5.0), 7u, covers < 2.5);
}
@vertex fn thing_shade(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> @builtin(position) vec4f {
  let o = thing_at(v, i);
  return select(view.light[light_drawn.x] * vec4f(o.at, 1.0), NOWHERE, o.samples == 0u);
}
@vertex fn thing_vertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Scene {
  var o = thing_at(v, i);
  if (o.samples == 0u) { return o; }
  let kind = things[i].at.w;
  if (kind != CROWN && kind != BALL && dot(o.face, view.toward.xyz) < 0.0) { o.pos = NOWHERE; return o; }
  o.pos = view.eye * vec4f(o.at, 1.0);
  o.sky = sky_at(o.at, o.face);
  o.samples = in_the_way(things[i]);
  return o;
}
@fragment fn thing_fragment(in: Scene) -> Seen {
  let t = things[in.i];
  let kind = t.at.w;
  let seed = t.half.w;
  let grain = rough(in.at * 2.2);
  var n = in.face;
  var colour = vec3f(0.06, 0.06, 0.065);
  var glow = vec3f(0.0);
  if (kind == HOUSE) {
    let paints = array<vec3f, 5>(vec3f(0.33, 0.27, 0.21), vec3f(0.24, 0.23, 0.25), vec3f(0.36, 0.19, 0.12), vec3f(0.29, 0.26, 0.17), vec3f(0.2, 0.22, 0.25));
    // Paler than the house, which is what to look at.
    colour = mix(paints[u32(seed * 4.99)], vec3f(0.2, 0.19, 0.22), 0.68) * (0.62 + 0.25 * grain);
    if (abs(n.z) < 0.5) {
      let along = select(in.own.x, in.own.y, abs(n.x) > 0.5);
      let cell = vec2f(along / 2.6 + 50.0, (in.at.z - 0.2) / 3.0);
      let w = abs(fract(cell) - vec2f(0.5, 0.52)) - vec2f(0.2, 0.25);
      let edge = max(w.x * 2.6, w.y * 3.0);
      let pane = 1.0 - smoothstep(-0.03, 0.02, edge);
      let sill = 1.0 - smoothstep(0.08, 0.12, edge);
      colour = mix(colour, colour * 1.35, sill * (1.0 - pane));
      colour = mix(colour, vec3f(0.03, 0.04, 0.06), pane);
      let on = step_up(0.84, hash(vec3f(floor(cell), 20.0 * seed + 3.0 * n.x + 7.0 * n.y)));
      glow = vec3f(0.6, 0.26, 0.07) * on * pane;
    }
  } else if (kind == ROOF) {
    colour = vec3f(0.13, 0.115, 0.12) * (0.7 + 0.5 * grain);
  } else if (kind == LAMP) {
    glow = vec3f(5.0, 3.0, 1.2) * step_up(0.5, -n.z) + vec3f(1.0, 0.6, 0.25);
  } else if (kind == CROWN) {
    n = normalize(n + 1.3 * (vec3f(noise(in.at * 2.7), noise(in.at * 2.7 + 31.0), noise(in.at * 2.7 + 67.0)) - 0.5));
    colour = mix(vec3f(0.05, 0.075, 0.025), vec3f(0.12, 0.12, 0.035), rough(in.at * 1.7)) * (0.5 + 0.9 * noise(in.at * 7.0));
  } else if (kind == CAR || kind == CABIN) {
    let paints = array<vec3f, 5>(vec3f(0.3, 0.035, 0.03), vec3f(0.33, 0.33, 0.35), vec3f(0.03, 0.06, 0.14), vec3f(0.05, 0.05, 0.055), vec3f(0.2, 0.17, 0.1));
    colour = paints[u32(seed * 4.99)];
    if (kind == CABIN && abs(in.own.z) < 0.98 * t.half.z) { colour = vec3f(0.02, 0.025, 0.035); }
    glow = pow(max(dot(reflect(-view.sun.xyz, n), view.toward.xyz), 0.0), 20.0) * vec3f(0.6, 0.4, 0.25);
  } else if (kind == BALL) {
    // Worn steel; what the turning shows are its scratches.
    colour = vec3f(0.11, 0.115, 0.13) * (0.6 + 0.8 * rough(in.own * 5.0));
    glow = pow(max(dot(reflect(-view.sun.xyz, n), view.toward.xyz), 0.0), 14.0) * vec3f(1.5, 1.0, 0.6);
    if (shows() != OWN) { return Seen(vec4f(vec3f(0.16) * (0.3 + 0.7 * in.sky + 0.5 * max(dot(n, view.sun.xyz), 0.0)), 1.0), 15u); }
  } else if (seed < 0.5) {
    colour = vec3f(0.1, 0.065, 0.04);
  }
  let seen = tone(lit(colour, in.at, n, in.sky, 2.0) + glow);
  return Seen(mix(aside(seen), vec4f(FAR, 1.0), smoothstep(40.0, 100.0, length(in.at.xy))), in.samples);
}

// Shards of a burst pane: each flies from where the pane was, held back by the air, and stays where it meets the ground.
struct Shard { @builtin(position) pos: vec4f, @location(0) at: vec3f, @location(1) @interpolate(flat) shine: f32, }
const AIR_HOLDS = 0.7;
fn flown(v: vec3f, t: f32) -> vec3f {
  let gone = (1.0 - exp(-AIR_HOLDS * t)) / AIR_HOLDS;
  return vec3f(v.xy * gone, v.z * gone - 9.81 * (t - gone) / AIR_HOLDS);
}
@vertex fn shard_vertex(@builtin(vertex_index) v: u32, @builtin(instance_index) k: u32) -> Shard {
  let i = u32(view.now.w) + k / PANE_SHARDS;
  let p = pieces[i];
  if ((u32(p.at.w) & 7u) != SHARDS) { return Shard(NOWHERE, vec3f(0.0), 0.0); }
  let own = vec3f(f32(i), f32(k % PANE_SHARDS), 1.0);
  let r = vec3f(hash(own), hash(own + 40.0), hash(own + 80.0));
  let s = vec3f(hash(own + 120.0), hash(own + 160.0), hash(own + 200.0));
  let from_ = built[i].home.xyz + p.at.xyz + rot(p.turn, built[i].half.xyz * (2.0 * r - 1.0));
  let speed = p.vel.xyz * (0.35 + 0.75 * s.x) + (s.zxy - 0.5) * (1.5 + 0.25 * length(p.vel.xyz));
  let age = max(view.now.x - p.vel.w, 0.0);
  var t = age;
  if (from_.z + flown(speed, t).z < 0.0) {
    var early = 0.0;
    for (var step = 0; step < 10; step++) {
      let middle = 0.5 * (early + t);
      if (from_.z + flown(speed, middle).z < 0.0) { t = middle; } else { early = middle; }
    }
  }
  let turns = 6.0 + 14.0 * s.y;
  let axis = normalize(r - 0.5 + vec3f(0.0, 0.0, 0.01));
  let landed = t < age;
  let turn = vec4f(axis * sin(0.5 * turns * t), cos(0.5 * turns * t));
  let size = 0.03 + 0.085 * s.z * s.z;
  let angle = 2.1 * f32(v) + 6.0 * r.x;
  var flat_ = vec3f(cos(angle), sin(angle), 0.0) * size * (0.6 + 0.7 * hash(own + f32(v) * 13.0));
  if (!landed) { flat_ = rot(turn, flat_); }
  let at = from_ + flown(speed, t) + flat_ + vec3f(0.0, 0.0, 0.03);
  let n = select(rot(turn, vec3f(0.0, 0.0, 1.0)), vec3f(0.0, 0.0, 1.0), landed);
  let shine = pow(abs(dot(n, normalize(view.sun.xyz + view.toward.xyz))), 12.0);
  return Shard(view.eye * vec4f(at, 1.0), at, 0.06 + shine);
}
@fragment fn shard_fragment(in: Shard) -> @location(0) vec4f {
  return aside(tone(vec3f(0.09, 0.115, 0.14) + in.shine * vec3f(1.1, 0.95, 0.8) * (0.3 + 0.7 * sun_at(in.at, vec3f(0.0, 0.0, 1.0), 1.0))));
}

// Dust: a puff where a joint of concrete or brick broke and where a piece came down hard, then the ball of a charge.
struct Puff { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) shade: vec4f, @location(2) seed: f32, }
const PUFF_LASTS = 5.0;

@vertex fn dust_vertex(@builtin(vertex_index) v: u32, @builtin(instance_index) k: u32) -> Puff {
  let joints = u32(view.now.z);
  let c = QUAD[v];
  var from_ = vec3f(0.0);
  var speed = vec3f(0.0);
  var born = 0.0;
  var size = 0.0;
  let seed = hash(vec3f(f32(k) * 0.37, 5.0, 2.0));
  let r = vec3f(hash(vec3f(f32(k), 1.0, 9.0)), hash(vec3f(f32(k), 2.0, 9.0)), hash(vec3f(f32(k), 3.0, 9.0))) - 0.5;
  let gone = Puff(NOWHERE, vec2f(0.0), vec4f(0.0), 0.0);
  if (k < joints) {
    let b = bonds[k];
    if (b.state.x > 0.0 || b.a.w > 1.5 || seed > 0.35) { return gone; }
    from_ = b.a.xyz;
    speed = 0.4 * b.b.xyz + 2.4 * r;
    born = b.state.w;
    size = 0.5 + 0.7 * fract(seed * 7.0);
  } else if (k < joints + u32(view.own.x)) {
    let s = sums[k - joints];
    if (s.hard.x <= 10.0) { return gone; }
    from_ = s.fell.xyz;
    speed = vec3f(5.0 * r.xy, 0.6 + r.z);
    born = s.fell.w;
    size = min(1.9, 0.42 * pow(s.hard.x, 0.33));
  } else {
    let age = view.now.x - charge.when;
    if (charge.at.w <= 0.0 || age > 1.3 || age < 0.0) { return gone; }
    let out = normalize(r + vec3f(0.0, 0.0, 0.12)) * (1.0 - exp(-age * 14.0)) * 0.11 * charge.at.w * (0.4 + 0.6 * seed);
    let at = charge.at.xyz + out + vec3f(0.0, 0.0, 1.6 * age * age);
    let p = view.eye * vec4f(at, 1.0);
    let hot = exp(-age / 0.09);
    let light = vec3f(14.0, 5.5, 1.4) * hot + vec3f(0.09, 0.075, 0.07);
    let wide = (0.05 + 0.05 * min(1.0, age * 8.0)) * charge.at.w * (0.6 + 0.7 * seed);
    return Puff(vec4f(p.xy + c * wide * view.toward.w * vec2f(view.sun.w, 1.0), p.z - 0.004, 1.0), c, vec4f(light, 0.5 * (1.0 - smoothstep(0.1, 1.3, age))), seed);
  }
  let age = view.now.x - born;
  let life = PUFF_LASTS * (0.35 + 0.65 * fract(seed * 3.0));
  if (age < 0.0 || age > life) { return gone; }
  let gone_far = (1.0 - exp(-1.3 * age)) / 1.3;
  var at = from_ + speed * gone_far + vec3f(0.0, 0.0, 0.1 * age * age);
  at.z = max(at.z, 0.3);
  let p = view.eye * vec4f(at, 1.0);
  let s = view.light[0] * vec4f(at, 1.0);
  let sun = textureSampleCompareLevel(shades, shader, s.xy * vec2f(0.5, -0.5) + 0.5, 0u, s.z - 0.001);
  let left = 1.0 - age / life;
  let wide = size * (1.0 + 2.2 * sqrt(age));
  return Puff(vec4f(p.xy + c * wide * view.toward.w * vec2f(view.sun.w, 1.0), p.z - 0.004, 1.0), c,
    vec4f(vec3f(0.17, 0.165, 0.2) + sun * vec3f(0.5, 0.33, 0.21), 0.2 * min(1.0, age * 8.0) * pow(left, 1.5)), seed);
}
@fragment fn dust_fragment(in: Puff) -> @location(0) vec4f {
  let r = length(in.uv);
  if (r > 1.0) { discard; }
  let n = textureSampleLevel(layer, smooth_, (in.uv * 1.9 + 32.0 * vec2f(in.seed, fract(in.seed * 9.0))) / 32.0, 0.0).x;
  let thin = select(0.35, 1.0, shows() == OWN);
  let a = thin * in.shade.w * smoothstep(1.0, 0.25, r + 0.75 * (n - 0.42));
  return vec4f(aside(tone(in.shade.xyz * (0.75 + 0.6 * n + 0.2 * in.uv.y))).rgb * a, a);
}

// The dust is soft and lies in many layers: it is drawn at half the picture's size, and all of it laid over once.
// For a puff `layer` is a sheet of noise, worked out once, and for the picture it is the dust.
@group(2) @binding(0) var layer: texture_2d<f32>;
@group(2) @binding(1) var smooth_: sampler;
const NOISE = 1024.0;
@fragment fn noise_fragment(@builtin(position) pos: vec4f) -> @location(0) vec4f { return vec4f(rough(vec3f(pos.xy * 32.0 / NOISE, 5.0))); }
@vertex fn veil_vertex(@builtin(vertex_index) v: u32) -> @builtin(position) vec4f { return vec4f(QUAD[v], 0.0, 1.0); }
@fragment fn veil_fragment(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let seen = textureSampleLevel(layer, smooth_, 0.5 * pos.xy / vec2f(textureDimensions(layer)), 0.0);
  if (seen.a == 0.0) { discard; }
  return seen;
}

// What the sides of each piece bear, for Forces.
@group(0) @binding(10) var<storage, read> pushes: array<array<vec4f, 3>>;
@group(0) @binding(11) var<storage, read> links: array<i32>;
@group(0) @binding(12) var<storage, read_write> borne: array<vec4f>;
fn back(q: vec4f, v: vec3f) -> vec3f { return rot(vec4f(-q.xyz, q.w), v); }
@compute @workgroup_size(64)
fn bear(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (6u * i >= arrayLength(&borne)) { return; }
  var sides: array<vec4f, 6>;
  var areas: array<f32, 6>;
  for (var k = 0u; k < LINKS; k++) {
    let l = links[i * LINKS + k];
    if (l == 0) { break; }
    let j = u32(abs(l) - 1);
    let b = bonds[j];
    if (b.state.x == 0.0) { continue; }
    let turn = pieces[b.ends.x].turn;
    let force = back(turn, pushes[j][0].xyz);
    let bends = back(turn, pushes[j][1].xyz) - cross(b.a.xyz, force);
    let a = select(select(2u, 1u, b.axis.y > 0.5), 0u, b.axis.x > 0.5);
    // Its second piece has it on the lower side.
    let side = 2u * a + select(0u, 1u, l > 0);
    let area = b.section.w;
    let push = force[a];
    var slip = force;
    slip[a] = 0.0;
    // About the next axis but one it changes along the next, and the other way round.
    sides[side] += vec4f(push, bends[(a + 1u) % 3u] * b.section[(a + 1u) % 3u] * area, bends[(a + 2u) % 3u] * b.section[(a + 2u) % 3u] * area, length(slip));
    areas[side] += area;
  }
  for (var side = 0u; side < 6u; side++) { borne[6u * i + side] = sides[side] / max(areas[side], 1e-4); }
}
