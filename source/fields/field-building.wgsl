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
// The charges that are drawn, a ring: `count` of them, the oldest in slot `first`.
struct Fires { count: u32, first: u32, slots: array<Charge, CHARGES>, }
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
@group(0) @binding(7) var<uniform> fires: Fires;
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
fn back(q: vec4f, v: vec3f) -> vec3f { return rot(vec4f(-q.xyz, q.w), v); }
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
/** The `k`th of the charges that are drawn, the oldest first. */
fn charge_at(k: u32) -> Charge { return fires.slots[(fires.first + k) % CHARGES]; }
/** How hot its ball of fire still is, from 1 on. */
fn heat(age: f32) -> f32 { return exp(-pow(max(age, 0.0) / 0.85, 1.6)); }
/** The middle of that ball, which rises while it cools, and how far it reaches. */
fn ball_of(charge: Charge, age: f32) -> vec4f {
  let size = charge.at.w * (0.27 * (1.0 - exp(-10.0 * age)) + 0.16 * (1.0 - exp(-0.45 * age)));
  return vec4f(charge.at.xyz + vec3f(-0.02, 0.0, 0.0) * charge.at.w * age + vec3f(0.0, 0.0, 0.35 * size + 0.8 * charge.at.w * (1.0 - exp(-0.2 * age))), size);
}
/** What a charge throws on the walls: a flash, then the flicker of its fire. */
fn flash(age: f32) -> f32 {
  return select(0.0, 1.6 * exp(-age / 0.06) + heat(age) * (0.85 + 0.15 * sin(31.0 * age) * sin(17.0 * age)), age >= 0.0 && age < 3.0);
}
fn lit(colour: vec3f, at: vec3f, n: vec3f, sky: f32, spread: f32) -> vec3f {
  let s = max(dot(n, view.sun.xyz), 0.0);
  let bounce = vec3f(0.36, 0.22, 0.13) * clamp(0.5 - 0.5 * n.z, 0.0, 1.0) * (0.25 + 0.75 * sky);
  var light = SKY * sky * 1.05 + bounce;
  if (s > 0.0) { light += SUN * s * sun_at(at, n, spread); }
  for (var k = 0u; k < fires.count; k++) {
    let charge = charge_at(k);
    let age = view.now.x - charge.when;
    if (age >= 3.0) { continue; }
    let burst = flash(age);
    if (burst > 0.01) {
      let way = ball_of(charge, age).xyz - at;
      light += vec3f(11.0, 4.6, 1.3) * burst * charge.at.w * max(0.0, 0.2 + 0.8 * dot(n, normalize(way))) / (14.0 + dot(way, way)) * 2.4;
    }
  }
  return colour * light;
}
/** Rolls bright light off as a film does. */
fn tone(c: vec3f) -> vec4f {
  let x = c * 0.62;
  return vec4f(clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0)), 1.0);
}
const FAR = vec3f(0.0095, 0.0085, 0.018);
/** Metres from the middle where the town begins to fade, and where it is gone. */
const HAZE = vec2f(34.0, 92.0);
/** What is not the house stays dim in the other views. */
fn aside(c: vec4f) -> vec4f {
  if (shows() == OWN) { return c; }
  return vec4f(vec3f(0.012, 0.015, 0.022) * (0.5 + 3.0 * sqrt(grey(c.rgb))), c.a);
}

// The houses: each has a face of its own, by its number in HOUSES (its first corner, then metres along x and y) and HOUSE_LIKE
// (its storeys and its kind). A place in a house counts from the middle of its first slab.
const TOWER = 0u;
const FLATS = 1u;
const BRICK = 2u;
const PLASTER = 3u;
fn house_of(i: u32) -> u32 { return u32(built[i].home.w); }
fn storeys_of(house: u32) -> f32 { return HOUSE_LIKE[house].x; }
fn kind_of(house: u32) -> u32 { return u32(HOUSE_LIKE[house].y); }
/** Small on the screen, its bricks melt into one colour. */
fn brick_of(at: vec2f, seed: f32, grain: f32, pixel: f32) -> vec3f {
  let row = floor(at.y / 0.09 + 20.0);
  let across = at.x / 0.26 + 0.5 * (row % 2.0) + 20.0;
  let g = abs(fract(vec2f(across, at.y / 0.09 + 20.0)) - 0.5);
  let joint = max(smoothstep(0.44, 0.48, g.x), smoothstep(0.36, 0.44, g.y));
  let near = 1.0 - smoothstep(0.02, 0.09, pixel);
  let one = vec3f(0.36, 0.13, 0.075) * mix(1.0, 0.65 + 0.7 * hash(vec3f(floor(across), row, 9.0 * seed)), 0.25 + 0.75 * near);
  return mix(one, vec3f(0.36, 0.33, 0.29), mix(0.2, joint, near)) * (0.8 + 0.4 * grain);
}
/** The outside of a house: `along` its wall and up from the storey's floor, in metres. In w how much of its bricks shows. */
fn facade(house: u32, along: f32, long: f32, storey: f32, up: f32, grain: f32) -> vec4f {
  let kind = kind_of(house);
  let cell = floor(along + 0.5);
  let cap = step_up(storeys_of(house) - 0.5, storey);
  let stone = vec3f(0.43, 0.38, 0.31) * (0.85 + 0.25 * grain);
  if (kind == TOWER) {
    // Glass and dark panels run up between pale piers.
    let panel = select(0.0, 1.0, cell % 2.0 == 1.0) * (1.0 - cap);
    let seam = smoothstep(0.42, 0.46, abs(along - cell));
    let pale = vec3f(0.47, 0.43, 0.37) * (0.88 + 0.2 * grain);
    if (storey < 0.5) { return vec4f(vec3f(0.12, 0.115, 0.12) * (0.85 + 0.3 * grain), 0.0); }
    return vec4f(mix(pale, mix(vec3f(0.055, 0.1, 0.105), vec3f(0.03), seam), panel), 0.0);
  }
  if (kind == FLATS) {
    let line = smoothstep(2.62, 2.66, up) * step_line(storey);
    if (storey < 0.5) { return vec4f(vec3f(0.16, 0.14, 0.14) * (0.85 + 0.3 * grain), 0.0); }
    let paint = mix(vec3f(0.5, 0.29, 0.15), stone, max(step_up(2.7, up), cap * step_up(0.45, up)));
    return vec4f(paint * (0.88 + 0.2 * grain) * (1.0 - 0.28 * line), 0.0);
  }
  if (kind == BRICK) {
    let corner_ = min(along + 0.5, long - 0.5 - along);
    let quoin = 1.0 - step_up(select(0.28, 0.5, fract(up / 0.6) < 0.5), corner_);
    let sill = step_up(0.8, up) * (1.0 - step_up(0.9, up)) * select(0.0, 1.0, cell % 3.0 == 1.0);
    let plinth = (1.0 - step_up(0.55, up)) * (1.0 - step_up(0.5, storey));
    let trim = max(max(max(quoin, sill), max(plinth, step_up(2.7, up))), cap * step_up(0.42, up));
    return vec4f(stone, 1.0 - trim);
  }
  let side = cell % 3.0;
  let from_window = select(select(9.0, cell + 0.5 - along, side < 0.5), along - cell + 0.5, side > 1.5);
  let shutter = (1.0 - step_up(0.44, from_window)) * step_up(0.9, up) * (1.0 - step_up(2.7, up)) * (1.0 - cap);
  let slats = 0.7 + 0.5 * step_up(0.45, fract(up * 9.0));
  let wall = mix(vec3f(0.31, 0.37, 0.33), stone * 1.1, max(step_up(2.72, up), cap * step_up(0.45, up))) * (0.88 + 0.2 * grain);
  let foot = (1.0 - step_up(0.5, up)) * (1.0 - step_up(0.5, storey));
  return vec4f(mix(mix(wall, vec3f(0.15, 0.15, 0.15), foot), vec3f(0.03, 0.075, 0.06) * slats, shutter), 0.0);
}

// The rooms, only drawn: a room is a box between the walls, and what is in it follows from its number.
struct Room { low: vec3f, high: vec3f, id: f32, lamp: f32, }
fn room_at(p: vec3f, house: u32) -> Room {
  let size = HOUSES[house].zw;
  let storey = floor(p.z / 3.0);
  var low = vec2f(-0.3);
  var high = size - 0.7;
  var cell = vec2f(0.0);
  if (kind_of(house) != TOWER) {
    let last = floor((size.x - 1.5) / 4.0);
    cell = vec2f(clamp(floor(p.x / 4.0), 0.0, last), step_up(4.0, p.y));
    low = select(4.0 * cell + 0.08, low, cell == vec2f(0.0));
    high = select(4.0 * cell + 3.92, high, cell == vec2f(last, 1.0));
  }
  let id = hash(vec3f(cell.x + 3.0 * cell.y + 11.0 * f32(house), 3.7 * storey, 5.0));
  let shop = kind_of(house) == FLATS && storey < 0.5;
  return Room(vec3f(low, 3.0 * storey), vec3f(high, 3.0 * storey + 2.7), id, select(step_up(0.66, id) * (0.6 + 0.6 * fract(id * 37.0)), 0.9, shop));
}
fn dye(x: f32) -> vec3f {
  let dyes = array<vec3f, 6>(vec3f(0.5, 0.42, 0.3), vec3f(0.23, 0.31, 0.27), vec3f(0.2, 0.27, 0.36), vec3f(0.48, 0.24, 0.17), vec3f(0.52, 0.37, 0.13), vec3f(0.46, 0.43, 0.38));
  return dyes[u32(fract(x) * 5.99)];
}
/** The colour of a room's own sides. */
fn papered(p: vec3f, n: vec3f, room: Room) -> vec3f {
  let up = p.z - room.low.z;
  if (n.z < -0.5) { return vec3f(0.5, 0.47, 0.42); }
  if (n.z > 0.5) {
    let plank = floor(p.xy * vec2f(6.0, 0.7) + vec2f(0.0, 0.37 * floor(p.x * 6.0)));
    let wood = vec3f(0.3, 0.17, 0.085) * (0.7 + 0.5 * hash(vec3f(plank + 60.0, 2.0)));
    let rug = abs(p.xy - 0.5 * (room.low.xy + room.high.xy)) - vec2f(1.1, 0.8);
    let on = max(rug.x, rug.y);
    return mix(wood, dye(room.id * 7.0) * select(0.9, 0.55, on > -0.12), 1.0 - step_up(0.0, on));
  }
  let along = select(p.x, p.y, abs(n.x) > 0.5);
  let place = floor(along * 0.5);
  let chance = hash(vec3f(place, 9.0 * room.id, 4.0));
  let spot = vec2f(along - 2.0 * place - 1.0, up);
  let frame = max(abs(spot.x) - 0.35 - 0.2 * chance, abs(spot.y - 1.6) - 0.3);
  var paper = dye(room.id * 13.0) * (1.0 - 0.45 * (1.0 - step_up(0.12, up)));
  if (chance > 0.45 && frame < 0.0) { paper = select(dye(chance * 31.0) * 0.8, vec3f(0.09, 0.06, 0.04), frame > -0.06); }
  return paper;
}
/** What stands in a room on the way `d` from `p`, no farther than `far`: how far off, and its colour; its side in `n`. */
struct Found { colour: vec3f, far: f32, n: vec3f, }
fn furniture(p: vec3f, d: vec3f, far: f32, room: Room) -> Found {
  var best = Found(vec3f(0.0), far, vec3f(0.0));
  for (var k = 0u; k < 3u; k++) {
    let r = fract(room.id * (17.0 + 12.0 * f32(k)));
    // A bed or sofa and a cupboard along the walls, and a table.
    let half = array<vec3f, 3>(vec3f(1.0, 0.5, 0.26), vec3f(0.6, 0.27, 0.95), vec3f(0.62, 0.4, 0.37))[k];
    let at = array<vec3f, 3>(
      vec3f(mix(room.low.x + 1.05, room.high.x - 1.05, r), select(room.low.y + 0.6, room.high.y - 0.6, room.id > 0.5), 0.0),
      vec3f(select(room.low.x + 0.65, room.high.x - 0.65, r > 0.5), select(room.high.y - 0.3, room.low.y + 0.3, room.id > 0.5), 0.0),
      vec3f(mix(room.low.xy, room.high.xy, 0.35 + 0.3 * vec2f(r, fract(r * 7.0))), 0.0))[k] + vec3f(0.0, 0.0, room.low.z + half.z);
    let a = (at - half - p) / d;
    let b = (at + half - p) / d;
    let near = min(a, b);
    let in_ = max(near.x, max(near.y, near.z));
    let out = min(max(a.x, b.x), min(max(a.y, b.y), max(a.z, b.z)));
    if (in_ < out && in_ > 0.0 && in_ < best.far) {
      best.far = in_;
      best.n = -sign(d) * vec3f(f32(in_ == near.x), f32(in_ == near.y), f32(in_ == near.z));
      best.colour = select(vec3f(0.27, 0.15, 0.08), dye(r * 5.0), k == 0u);
    }
  }
  return best;
}
/** The light of a room's lamp, which hangs in its middle. */
fn lamp_in(p: vec3f, n: vec3f, room: Room) -> vec3f {
  let way = vec3f(0.5 * (room.low.xy + room.high.xy), room.high.z - 0.5) - p;
  return vec3f(3.6, 1.95, 0.5) * room.lamp * (0.35 + 0.65 * max(dot(n, normalize(way)), 0.0)) / (0.8 + 0.4 * dot(way, way)) * 2.0;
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
  let pixel = length(fwidth(in.own));
  let f = in.face;
  let u = in.own / h;
  let home = in.own + 7.0 * b.look.z;
  let grain = rough(home * 9.0);
  let fine = noise(home * 41.0);
  let house = house_of(in.i);
  let style = kind_of(house);
  // The place in the house as it was built, and how far the piece is from there.
  let place = b.home.xyz + in.own - vec3f(HOUSES[house].xy, 0.0);
  let gone = length(p.at.xyz);
  // Where concrete broke its stones show.
  let stones = vec3f(0.5, 0.46, 0.41) * (0.45 + 0.9 * noise(home * 27.0));
  let concrete = mix(vec3f(0.4, 0.38, 0.36) * (0.72 + 0.5 * grain) * (0.86 + 0.28 * fine), stones, 0.6 * smoothstep(0.5, 1.0, in.worn));
  var colour = concrete;
  let painted = u32(b.look.y);
  let sides = array<vec3f, 5>(vec3f(0.0), vec3f(0.0, -1.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(-1.0, 0.0, 0.0), vec3f(1.0, 0.0, 0.0));
  let out = sides[select(0u, painted, painted < 5u)];
  let sideways = abs(f.x) > 0.5;
  let along = select(place.x, place.y, sideways);
  let long = select(HOUSES[house].z, HOUSES[house].w, sideways);
  let storey = max(b.look.x, 0.0);
  let up = place.z - 3.0 * storey;
  // Paint comes off where a joint broke.
  let bare = smoothstep(0.48, 0.53, rough(home * 2.3) * 0.62 + 0.55 * in.worn * f32(p.vel.w > 0.5) - 0.02);
  var inner = false;
  if (kind == 1u) {
    let brick = brick_of(vec2f(in.own.x + in.own.y, in.own.z), b.look.z, grain, pixel);
    colour = brick;
    if (painted < 5u && (dot(f, out) > 0.5 || b.look.x > storeys_of(house) - 0.5)) {
      let paint = facade(house, along, long, storey, up, grain);
      colour = mix(mix(paint.rgb, brick, paint.w), brick, bare);
    } else if (abs(f.z) < 0.5 && (painted == 7u || dot(f, out) < -0.5)) {
      inner = b.look.x < storeys_of(house) - 0.5;
    }
  }
  var glow = vec3f(0.0);
  if (kind == 0u) {
    let edge = max(abs(place.xy - 0.5 * HOUSES[house].zw + 0.5) - 0.5 * HOUSES[house].zw, vec2f(-9.0));
    if (abs(f.z) < 0.5 && select(edge.y, edge.x, sideways) > -0.04 && h.z < 0.2) {
      colour = mix(facade(house, along, long, storey, up, grain).rgb, concrete, bare);
    } else if (f.z > 0.5 && b.look.x > storeys_of(house) - 1.5) {
      let rim = min(min(place.x, place.y), min(HOUSES[house].z - 1.0 - place.x, HOUSES[house].w - 1.0 - place.y));
      colour = mix(roof_of(style, place, rim, fine, grain), concrete, smoothstep(0.25, 0.75, in.worn));
    } else { inner = abs(f.z) > 0.5 && h.z < 0.2; }
  }
  if (inner) {
    let from_ = place + f * 0.2;
    let room = room_at(from_, house);
    // Furniture stands before what is seen: it hides it on the way to the eye.
    let eye_way = back(p.turn, view.toward.xyz);
    let kept = 1.0 - smoothstep(0.5, 1.6, gone);
    var way = f;
    let paper = papered(place, f, room);
    colour = mix(paper, colour, smoothstep(0.35, 0.8, in.worn));
    if (kept > 0.0 && in.worn < 0.5) {
      let reach = 6.0;
      let thing = furniture(from_ + eye_way * reach, -eye_way, reach + 0.2, room);
      if (any(thing.n != vec3f(0.0)) && thing.far > 0.0) { colour = thing.colour; way = thing.n; n = rot(p.turn, way); }
    }
    glow = colour * (lamp_in(place, way, room) * kept + vec3f(0.05, 0.05, 0.08));
  }
  if (kind == GLASS) {
    let wide = select(h.x, h.y, sideways);
    let over = select(u.x, u.y, sideways);
    // A window is two pieces high.
    let bar = min(min(wide * (1.0 - abs(over)), h.z * (1.0 - abs(u.z))), select(abs(over) * wide, 9.0, style == TOWER));
    let thick = select(0.05, 0.035, style == TOWER);
    let frame = 1.0 - smoothstep(thick - 0.008, thick + 0.008, bar);
    let frames = array<vec3f, 4>(vec3f(0.05, 0.045, 0.045), vec3f(0.4, 0.36, 0.32), vec3f(0.55, 0.5, 0.43), vec3f(0.55, 0.52, 0.46));
    colour = mix(vec3f(0.03, 0.036, 0.05), frames[style], frame);
    if (abs(dot(f, out)) < 0.5) { colour = vec3f(0.25, 0.32, 0.33); }
    if (dot(f, out) > 0.5 && frame < 1.0) {
      let room = room_at(place - f * 0.6, house);
      let d = -back(p.turn, view.toward.xyz);
      let from_ = place - f * 0.21;
      let to = (select(room.low, room.high, d > vec3f(0.0)) - from_) / d;
      let far = min(to.x, min(to.y, to.z));
      let wall = -sign(d) * vec3f(f32(far == to.x), f32(far == to.y), f32(far == to.z));
      let thing = furniture(from_, d, far, room);
      let found = any(thing.n != vec3f(0.0));
      let seen = from_ + d * thing.far;
      let side = select(wall, thing.n, found);
      let paint = select(papered(seen, wall, room), thing.colour, found);
      var behind = paint * (lamp_in(seen, side, room) + vec3f(0.03, 0.034, 0.055));
      // Curtains, lit from behind.
      let window = hash(vec3f(floor(along + 0.5), storey + 0.3 * f32(painted), f32(house) + 2.0));
      let drawn = select(0.0, 0.18 + 0.3 * fract(window * 9.0), window > 0.45) * select(1.0, 0.0, style == FLATS && storey < 0.5);
      let cloth = step_up(1.0 - 2.0 * drawn, abs(over));
      behind = mix(behind, vec3f(0.5, 0.36, 0.2) * (0.8 + 0.2 * sin(60.0 * along)) * (room.lamp * vec3f(1.9, 1.15, 0.42) + 0.04), cloth);
      let power = 1.0 - smoothstep(2.0, 5.0, gone);
      let sky = vec3f(0.028, 0.034, 0.06) * (0.6 + 0.5 * in.sky) + pow(max(dot(reflect(-view.sun.xyz, n), view.toward.xyz), 0.0), 40.0) * vec3f(1.2, 0.8, 0.5);
      glow = (behind * mix(0.25, 1.0, power) + sky) * (1.0 - frame);
    }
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
fn roof_of(style: u32, p: vec3f, rim: f32, fine: f32, grain: f32) -> vec3f {
  let edge = 1.0 - smoothstep(0.55, 0.62, rim);
  if (style == TOWER) { return mix(vec3f(0.3, 0.28, 0.26), vec3f(0.12, 0.12, 0.13), edge) * (0.7 + 0.6 * fine); }
  if (style == FLATS) {
    let seam = smoothstep(0.46, 0.48, abs(fract(p.x * 0.5) - 0.5));
    return vec3f(0.15, 0.15, 0.165) * (0.75 + 0.35 * grain + 0.2 * fine) * (1.0 - 0.3 * seam);
  }
  if (style == BRICK) {
    let tile = abs(fract(p.xy * 2.0) - 0.5);
    return vec3f(0.31, 0.15, 0.09) * (0.75 + 0.45 * hash(vec3f(floor(p.xy * 2.0) + 40.0, 6.0))) * (1.0 - 0.35 * smoothstep(0.44, 0.48, max(tile.x, tile.y)));
  }
  // Stonecrop on a flat roof.
  return mix(mix(vec3f(0.075, 0.1, 0.035), vec3f(0.16, 0.12, 0.05), smoothstep(0.35, 0.7, rough(p * 1.1))) * (0.6 + 0.8 * fine), vec3f(0.27, 0.25, 0.23), edge);
}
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
  // A path of two metres goes round each house.
  var path = 0.0;
  var indoors = vec3f(0.0);
  for (var k = 0u; k < HOUSES_ALL; k++) {
    let away = abs(p - HOUSES[k].xy - 0.5 * HOUSES[k].zw + 0.5) - 0.5 * HOUSES[k].zw - 2.0;
    path = max(path, 1.0 - smoothstep(-0.02, 0.02, max(away.x, away.y)));
    if (max(away.x, away.y) < -2.15) {
      let place = vec3f(p - HOUSES[k].xy, 0.0);
      colour = papered(place, vec3f(0.0, 0.0, 1.0), room_at(place, k));
      indoors = colour * vec3f(0.12, 0.11, 0.13);
    }
  }
  let grass = within(p.x, -29.0, 12.6) * within(p.y, -27.0, 11.6) * (1.0 - path);
  let blades = noise(vec3f(p * vec2f(9.0, 23.0), 5.0));
  colour = mix(colour, vec3f(0.075, 0.105, 0.04) * (0.6 + 0.7 * g + 0.5 * blades), grass);
  let road = max(within(p.y, FRONT.x, FRONT.y), within(p.x, SIDE.x, SIDE.y));
  let kerb = max(within(p.y, FRONT.x - 0.18, FRONT.y + 0.18), within(p.x, SIDE.x - 0.18, SIDE.y + 0.18));
  colour = mix(colour, vec3f(0.36, 0.31, 0.28) * (0.8 + 0.3 * fine), kerb * (1.0 - road));
  var asphalt = vec3f(0.075, 0.07, 0.085) * (0.8 + 0.3 * g + 0.25 * fine);
  // Dashes along the middle of each street, and stripes to walk over at the corner.
  let crossing = within(p.y, FRONT.x, FRONT.y) * within(p.x, SIDE.x, SIDE.y);
  let dash = max(within(p.y, 0.5 * (FRONT.x + FRONT.y) - 0.08, 0.5 * (FRONT.x + FRONT.y) + 0.08) * step_up(0.5, fract(p.x / 6.0)) * within(p.y, FRONT.x, FRONT.y),
    within(p.x, 17.42, 17.58) * step_up(0.5, fract(p.y / 6.0)) * within(p.x, SIDE.x, SIDE.y)) * (1.0 - crossing);
  let stripes = max(within(p.x, 9.8, 12.6) * within(p.y, FRONT.x + 0.3, FRONT.y - 0.3) * step_up(0.5, fract(p.y + 0.2)),
    within(p.y, 7.2, 10.0) * within(p.x, SIDE.x + 0.3, SIDE.y - 0.3) * step_up(0.5, fract(p.x + 0.2)));
  let near_stripes = max(within(p.x, 9.0, 13.4) * within(p.y, FRONT.x, FRONT.y), within(p.y, 6.4, 10.8) * within(p.x, SIDE.x, SIDE.y));
  asphalt = mix(asphalt, vec3f(0.42, 0.4, 0.38) * (0.7 + 0.5 * g), max(dash * (1.0 - near_stripes), stripes) * 0.85);
  // Beyond the neighbours all between the houses is street.
  let beyond = max(max(-40.0 - p.x, p.x - 40.0), max(-38.0 - p.y, p.y - 42.0));
  colour = mix(colour, asphalt, max(road, step_up(0.0, beyond)));
  // Soot stays where a charge went off.
  var soot = 0.0;
  for (var k = 0u; k < fires.count; k++) {
    soot = max(soot, smoothstep(1.0, 0.2, length(at_burst(charge_at(k), p)) + 0.5 * (g - 0.5)));
  }
  colour *= 1.0 - 0.75 * soot;
  let seen = tone(lit(colour, in.at, vec3f(0.0, 0.0, 1.0), in.sky, 2.0) + colour * lamps(p) + indoors);
  return mix(aside(seen), vec4f(FAR, 1.0), smoothstep(HAZE.x, HAZE.y, length(p)));
}
fn at_burst(charge: Charge, p: vec2f) -> vec2f { return (p - charge.at.xy) / (0.17 * charge.at.w * smoothstep(0.35, 0.1, charge.at.z / charge.at.w) + 0.01); }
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
  let beside = abs(dot(t.at.xy, vec2f(-ahead.y, ahead.x))) - wide - ASIDE;
  let before = dot(t.at.xy, ahead);
  let covers = min((t.at.z + t.half.z) * slant / view.toward.z - (before - wide - BEFORE), -beside);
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
    // Darker and greyer than the houses to look at.
    colour = mix(paints[u32(seed * 4.99)], vec3f(0.17, 0.165, 0.2), 0.75) * (0.36 + 0.1 * grain);
    if (abs(n.z) < 0.5) {
      let along = select(in.own.x, in.own.y, abs(n.x) > 0.5);
      let cell = vec2f(along / 2.6 + 50.0, (in.at.z - 0.2) / 3.0);
      let w = abs(fract(cell) - vec2f(0.5, 0.52)) - vec2f(0.2, 0.25);
      let edge = max(w.x * 2.6, w.y * 3.0);
      let pane = 1.0 - smoothstep(-0.03, 0.02, edge);
      let sill = 1.0 - smoothstep(0.08, 0.12, edge);
      colour = mix(colour, colour * 1.15, sill * (1.0 - pane));
      colour = mix(colour, vec3f(0.032, 0.036, 0.05), pane);
      let on = step_up(0.965, hash(vec3f(floor(cell), 20.0 * seed + 3.0 * n.x + 7.0 * n.y)));
      glow = vec3f(0.34, 0.15, 0.045) * on * pane;
    }
  } else if (kind == ROOF) {
    colour = vec3f(0.06, 0.056, 0.066) * (0.75 + 0.3 * grain);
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
  return Seen(mix(aside(seen), vec4f(FAR, 1.0), smoothstep(HAZE.x, HAZE.y, length(in.at.xy))), in.samples);
}

// Steel in the concrete. Where the solver has bars that still hold two pieces, they are drawn from one to the other; how they bend
// between is only drawn. Once they tore, bent ends stick out of one of the two, only drawn. All are four times as thick as real
// ones, which would be thinner than a pixel.
struct Bar { @builtin(position) pos: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) @interpolate(flat) rust: f32, }
const BAR_PARTS = 4u;
@vertex fn bar_vertex(@builtin(vertex_index) v: u32, @builtin(instance_index) k: u32) -> Bar {
  let none = Bar(NOWHERE, vec3f(0.0), vec3f(0.0), 0.0);
  let b = bonds[k];
  if (b.state.x == 1.0 || shows() != OWN) { return none; }
  let bar = v / (6u * BAR_PARTS);
  let own = vec3f(f32(k), f32(bar), 3.0);
  let r = vec3f(hash(own), hash(own + 50.0), hash(own + 90.0));
  let first = hash(vec3f(f32(k), 7.0, 1.0)) < 0.5;
  let holds = b.state.x > 1.0;
  if (r.x < 0.25 && !holds) { return none; }
  let i = select(b.ends.y, b.ends.x, first);
  let j = select(b.ends.x, b.ends.y, first);
  // Where the two touched: the solver keeps only the place in the world once a joint is gone.
  let to = built[j].home.xyz - built[i].home.xyz;
  let low = max(-built[i].half.xyz, to - built[j].half.xyz);
  let high = min(built[i].half.xyz, to + built[j].half.xyz);
  let a = abs(b.axis.xyz);
  let out = a * sign(dot(to, a));
  let spread = (vec3f(f32(bar) - 1.0, r.y - 0.5, f32(bar) - 1.0) * vec3f(0.55, 0.7, 0.55) + 0.1 * (r - 0.5)) * (high - low) * (1.0 - a);
  let root = 0.5 * (low + high) * (1.0 - a) + out * built[i].half.xyz * 0.8 + spread;
  let long = (0.5 + 0.75 * r.y) * (0.6 + 0.4 * r.z);
  let bend = ((vec3f(r.z, fract(r.x * 7.0), fract(r.y * 9.0)) - 0.5) * 1.5) * (1.0 - a);
  let turn = pieces[i].turn;
  let corner_ = QUAD[v % 6u];
  let part = (f32((v / 6u) % BAR_PARTS) + 0.5 + 0.5 * corner_.y) / f32(BAR_PARTS);
  let from_ = built[i].home.xyz + pieces[i].at.xyz + rot(turn, root);
  if (holds) {
    let other = pieces[j].turn;
    let end = built[j].home.xyz + pieces[j].at.xyz + rot(other, 0.5 * (low + high) * (1.0 - a) - to * (1.0 - a) - out * built[j].half.xyz * 0.8 + spread);
    let far = distance(from_, end);
    let one = far * rot(turn, out);
    let two = far * rot(other, out);
    let t = part;
    let on = mix(from_, end, t * t * (3.0 - 2.0 * t)) + t * (1.0 - t) * ((1.0 - t) * one - t * two);
    let ahead = 6.0 * t * (1.0 - t) * (end - from_) + (1.0 - t) * (1.0 - 3.0 * t) * one + t * (3.0 * t - 2.0) * two;
    return bar_at(on, ahead, corner_.x, r.z);
  }
  let shape = out + bend * part;
  let at = from_ + long * part * (rot(turn, shape) - vec3f(0.0, 0.0, 0.35 * part));
  let way = rot(turn, out + 2.0 * bend * part) - vec3f(0.0, 0.0, 0.7 * part);
  return bar_at(at, way, corner_.x, r.z);
}
fn bar_at(at: vec3f, way: vec3f, edge: f32, rust: f32) -> Bar {
  let side = normalize(cross(way, view.toward.xyz) + vec3f(1e-5));
  let place = vec3f(at.xy, max(at.z, 0.03)) + side * edge * 0.038;
  return Bar(view.eye * vec4f(place, 1.0), place, normalize(side * edge + 0.6 * view.toward.xyz), rust);
}
@fragment fn bar_fragment(in: Bar) -> @location(0) vec4f {
  return tone(lit(mix(vec3f(0.16, 0.075, 0.04), vec3f(0.2, 0.17, 0.15), in.rust), in.at, normalize(in.n), 0.5, 1.0));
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

// Dust: a puff where a joint of concrete or brick broke and where a piece came down hard.
struct Puff { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) shade: vec4f, @location(2) seed: f32, @location(3) @interpolate(flat) thick: f32, }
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
  let gone = Puff(NOWHERE, vec2f(0.0), vec4f(0.0), 0.0, 1.0);
  if (k < joints) {
    let b = bonds[k];
    let holds = b.state.x > 1.0;
    if (b.state.x == 1.0 || (b.a.w > 1.5 && !holds) || seed > 0.35) { return gone; }
    let p = pieces[b.ends.x];
    from_ = select(b.a.xyz, built[b.ends.x].home.xyz + p.at.xyz + rot(p.turn, b.a.xyz), holds);
    speed = 0.4 * select(b.b.xyz, p.vel.xyz, holds) + 2.4 * r;
    born = b.state.w;
    size = 0.5 + 0.7 * fract(seed * 7.0);
  } else {
    let s = sums[k - joints];
    if (s.hard.x <= 10.0) { return gone; }
    from_ = s.fell.xyz;
    speed = vec3f(5.0 * r.xy, 0.6 + r.z);
    born = s.fell.w;
    size = min(1.9, 0.42 * pow(s.hard.x, 0.33));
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
    vec4f(vec3f(0.17, 0.165, 0.2) + sun * vec3f(0.5, 0.33, 0.21), 0.2 * min(1.0, age * 8.0) * pow(left, 1.5)), seed, wide);
}
@fragment fn dust_fragment(in: Puff) -> @location(0) vec4f {
  let r = length(in.uv);
  if (r > 1.0) { discard; }
  let n = textureSampleLevel(layer, smooth_, (in.uv * 1.9 + 32.0 * vec2f(in.seed, fract(in.seed * 9.0))) / 32.0, 0.0).x;
  let thin = select(0.35, 1.0, shows() == OWN);
  // It thins out before what stands in it, and is lit from the sun's side.
  let deep = textureLoad(behind, vec2i(in.pos.xy), 0) - in.pos.z;
  let a = thin * in.shade.w * smoothstep(1.0, 0.25, r + 0.75 * (n - 0.42)) * smoothstep(0.0, in.thick / DEEP, deep);
  return vec4f(aside(tone(in.shade.xyz * (0.75 + 0.6 * n + 0.25 * dot(in.uv, vec2f(-0.8, 0.6))))).rgb * a, a);
}

// The ball of a charge: fire that rolls up, cools from outside and turns to smoke. Drawn, not computed: the ray through each
// pixel goes through a cloud whose shape is noise that turns about a ring, up in the middle and down outside.
/** How deep the picture is, in metres (`buildingEye`). */
const DEEP = 400.0;
struct Fire { @builtin(position) pos: vec4f, @location(0) at: vec3f, @location(1) @interpolate(flat) ball: vec4f, @location(2) @interpolate(flat) age: f32, @location(3) @interpolate(flat) seed: f32, }
const FIRE_LASTS = 7.0;
const FIRE_STEPS = 40;
/** The charge whose ball is the `i`th from the far side: one fire lies over another in that order. */
fn farthest(i: u32) -> Charge {
  for (var k = 0u; k < fires.count; k++) {
    let own = charge_at(k);
    let depth = dot(ball_of(own, view.now.x - own.when).xyz, view.toward.xyz);
    var behind_it = 0u;
    for (var j = 0u; j < fires.count; j++) {
      let other = charge_at(j);
      let there = dot(ball_of(other, view.now.x - other.when).xyz, view.toward.xyz);
      behind_it += u32(there < depth || (there == depth && j < k));
    }
    if (behind_it == i) { return own; }
  }
  return charge_at(0u);
}
@vertex fn fire_vertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Fire {
  let charge = farthest(i);
  let age = view.now.x - charge.when;
  if (age < 0.0 || age > FIRE_LASTS) { return Fire(NOWHERE, vec3f(0.0), vec4f(0.0), 0.0, 0.0); }
  let ball = ball_of(charge, age);
  let across = normalize(cross(vec3f(0.0, 0.0, 1.0), view.toward.xyz + vec3f(1e-4, 0.0, 0.0)));
  let up = cross(view.toward.xyz, across);
  let at = ball.xyz + 1.35 * ball.w * (QUAD[v].x * across + QUAD[v].y * up + view.toward.xyz);
  let p = view.eye * vec4f(at, 1.0);
  return Fire(vec4f(p.xy, clamp(p.z, 0.0, 1.0), 1.0), at, ball, age, fract(charge.when * 0.37 + 0.21));
}
struct Cloud { thick: f32, hot: f32, }
fn cloud(q: vec3f, age: f32, seed: f32) -> Cloud {
  let far = length(q.xy);
  let ring = vec2f(far - 0.55, q.z);
  // It turns less the longer it goes on, or its noise would be drawn out into rings, and not at all along the axis.
  let turns = 1.5 * (1.0 - exp(-0.9 * age)) * exp(-1.1 * dot(ring, ring)) * smoothstep(0.0, 0.45, far);
  let c = cos(turns);
  let s = sin(turns);
  // Inside the ring it goes up: what is here now came from below.
  let was = vec2f(c * ring.x - s * ring.y, s * ring.x + c * ring.y);
  let from_ = vec3f(q.xy / max(far, 1e-3) * (was.x + 0.55), was.y);
  let big = textureSampleLevel(clouds, smooth_, from_ * 0.23 + seed, 0.0).x;
  let small = textureSampleLevel(clouds, smooth_, from_ * 0.71 + 2.3 * seed - vec3f(0.0, 0.0, 0.03 * age), 0.0).x;
  let fine = textureSampleLevel(clouds, smooth_, 1.7 * q - vec3f(0.0, 0.0, 0.12 * age) - seed, 0.0).x;
  // It frays the more the older it is.
  let shape = 0.84 - 0.03 * age - length(q) + 0.8 * (big - 0.5) + 0.62 * (small - 0.5) + 0.36 * (fine - 0.5);
  return Cloud(smoothstep(0.0, 0.2 + 0.05 * age, shape), clamp(1.5 * shape + 1.3 * (0.5 - small) + 0.6 * (0.5 - fine) + 0.22, 0.0, 1.4));
}
@fragment fn fire_fragment(in: Fire) -> @location(0) vec4f {
  let size = in.ball.w;
  let age = in.age;
  let seed = in.seed;
  // Metres from the near side of its box to what stands behind, or to the far side.
  let wall = (textureLoad(behind, vec2i(in.pos.xy), 0) - in.pos.z) * DEEP;
  let far = min(2.7 * size, wall);
  if (far <= 0.0) { discard; }
  let step = 2.7 * size / f32(FIRE_STEPS);
  let warm = heat(age);
  let left = 1.0 - smoothstep(2.2, FIRE_LASTS, age);
  let shake = fract(52.98 * fract(dot(in.pos.xy, vec2f(0.0671, 0.00584))));
  var colour = vec3f(0.0);
  var clear = 1.0;
  for (var k = 0; k < FIRE_STEPS; k++) {
    let along = (f32(k) + shake) * step;
    if (along > far || clear < 0.02) { break; }
    let at = in.at - view.toward.xyz * along;
    let q = (at - in.ball.xyz) / size;
    if (dot(q, q) > 1.9) { continue; }
    let c = cloud(q, age, seed);
    if (c.thick < 0.01) { continue; }
    let toward_sun = cloud(q + view.sun.xyz * 0.28, age, seed).thick;
    let sun = exp(-2.6 * toward_sun) * SUN * 0.9;
    let smoke = vec3f(0.05, 0.046, 0.046) * (sun + SKY * (0.8 + 0.6 * q.z));
    // Hot gas shines from inside; what has cooled is soot before it.
    let hot = clamp(c.hot * (0.45 + 1.1 * warm) - 0.62 * (1.0 - warm), 0.0, 1.5);
    let fire = vec3f(9.0, 2.9 * hot, 0.75 * hot * hot) * hot * hot * (0.4 + 1.6 * warm);
    let stops = 1.0 - exp(-c.thick * left * step / size * 9.0);
    colour += clear * stops * (smoke + fire);
    clear *= 1.0 - stops;
  }
  let a = 1.0 - clear;
  if (a < 0.004) { discard; }
  return vec4f(aside(tone(colour / a)).rgb, 1.0) * a * select(0.35, 1.0, shows() == OWN);
}

// The dust is soft and lies in many layers: it is drawn at half the picture's size, and all of it laid over once.
// For a puff `layer` is a sheet of noise, worked out once, and for the picture it is the dust.
@group(2) @binding(0) var layer: texture_2d<f32>;
@group(2) @binding(1) var smooth_: sampler;
/** How far it is to what stands behind the dust, and noise in three dimensions that repeats. */
@group(2) @binding(2) var behind: texture_depth_2d;
@group(2) @binding(3) var clouds: texture_3d<f32>;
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
