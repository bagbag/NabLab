// A block of buildings at dusk with its dust (runtime/field-city.ts). Colours are mixed as the eye sees them and leave
// through `light_of`, as the picture is linear.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a metre right, a metre up, the street's left end
  time: f32, side: f32, ground: f32, pad: f32, // ground: how far it has moved aside
  pulse: vec4f, // x, y, strength, start
}
struct Piece { off: vec2f, vel: vec2f, angle: f32, spin: f32, metre: i32, info: u32, }
struct Bond { stretch: f32, bend: f32, worn: f32, alive: f32, }
struct Fixture { links: vec4i, cell: vec4f, home: vec2f, tough: vec2f, pane: vec4f, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> pieces: array<Piece>;
@group(0) @binding(2) var<storage, read> fixtures: array<Fixture>;
@group(0) @binding(3) var<storage, read> bonds: array<Bond>;
@group(0) @binding(4) var air: texture_2d<f32>;
@group(0) @binding(5) var smooth_clamp: sampler;
@group(0) @binding(6) var heap: texture_2d<f32>;

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn hash(p: vec3f) -> f32 { return fract(sin(dot(p, vec3f(12.9898, 78.233, 37.719))) * 43758.5453); }

struct Sheet { @builtin(position) at: vec4f, @location(0) world: vec2f, }
fn placed(world: vec2f) -> vec4f {
  let pixel = view.origin + world.x * view.across + world.y * view.up;
  return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}
@vertex fn dust_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let world = vec2f(DUST_LEFT, 0.0) + vec2f(f32(k & 1u), f32(k >> 1u)) * DUST_CELL * vec2f(DUST);
  return Sheet(placed(world), world);
}

fn sky(world: vec2f) -> vec3f {
  let h = clamp(world.y / 60.0, 0.0, 1.0);
  var c = mix(vec3f(0.80, 0.46, 0.30), vec3f(0.29, 0.24, 0.36), smoothstep(0.0, 0.42, h));
  c = mix(c, vec3f(0.07, 0.09, 0.18), smoothstep(0.3, 1.0, h));
  return c;
}
/** A far skyline, only for depth. */
fn far(world: vec2f, wide: f32, tall: f32, seed: f32) -> f32 {
  let k = floor(world.x / wide);
  let top = tall * (0.35 + 0.65 * hash(vec3f(k, seed, 1.0)));
  let gap = fract(world.x / wide);
  return step(world.y, top) * step(gap, 0.78 + 0.22 * hash(vec3f(k, seed, 2.0)));
}
fn glow(world: vec2f) -> vec3f {
  let t = view.time - view.pulse.w;
  if (view.pulse.z <= 0.0 || t < 0.0 || t > 2.0) { return vec3f(0.0); }
  let r = distance(world, view.pulse.xy);
  // A ball of fire with a ragged edge that burns out from the rim, and the light it throws.
  let ball = (1.5 + 6.5 * (1.0 - exp(-t * 14.0))) * pow(view.pulse.z / 6000.0, 0.33);
  let ragged = r / ball + 1.1 * (0.6 * noise(world * 0.45 + 7.0) + 0.4 * noise(world * 1.3 + t * 3.0) - 0.5) + 1.2 * t;
  let hot = exp(-t * 5.0) * 4.0 * exp(-ragged * ragged * ragged * step(0.0, ragged) * 1.6) + exp(-t * 9.0) * 10.0 / (r + 6.0);
  let front = 340.0 * t;
  let off = (r - front) / (0.35 + 0.01 * front);
  let ring = exp(-off * off) * 0.55 / (1.0 + front / 30.0);
  return hot * vec3f(1.0, 0.62, 0.28) + ring * vec3f(0.9, 0.95, 1.0);
}
@fragment fn sheet_fragment(sheet: Sheet) -> @location(0) vec4f {
  var in = sheet;
  if (in.world.y < 0.0) {
    let deep = -in.world.y;
    in.world.x -= view.ground;
    // The street in section: asphalt, its gravel bed, then layers of soil with stones.
    let wavy = deep + 0.5 * noise(vec2f(in.world.x * 0.22, 3.0)) + 0.12 * noise(vec2f(in.world.x * 1.7, 9.0));
    let layer = floor(wavy / 1.9);
    var c = mix(vec3f(0.20, 0.145, 0.125), vec3f(0.135, 0.105, 0.115), hash(vec3f(layer, 2.0, 5.0)));
    c *= 0.86 + 0.28 * noise(in.world * vec2f(1.4, 5.0));
    let stone = noise(in.world * vec2f(2.6, 3.8) + 40.0);
    c = mix(c, vec3f(0.24, 0.205, 0.195), 0.6 * smoothstep(0.86, 0.9, stone));
    c = mix(mix(vec3f(0.235, 0.21, 0.20), vec3f(0.13, 0.115, 0.115), step(0.5, noise(in.world * 11.0))), c, smoothstep(0.8, 0.86, deep));
    c = mix(vec3f(0.15, 0.14, 0.155), c, smoothstep(0.34, 0.38, deep));
    c += vec3f(0.17, 0.11, 0.075) * smoothstep(0.14, 0.0, deep);
    c *= mix(1.0, 0.35, smoothstep(1.0, 11.0, deep));
    return vec4f(light_of(c + 0.25 * glow(in.world) * exp(-deep)), 1.0);
  }
  var c = sky(in.world);
  c = mix(c, mix(vec3f(0.36, 0.26, 0.32), vec3f(0.62, 0.40, 0.33), exp(-in.world.y / 12.0)), 0.75 * far(in.world, 7.0, 26.0, 3.0));
  c = mix(c, mix(vec3f(0.20, 0.17, 0.25), vec3f(0.42, 0.29, 0.29), exp(-in.world.y / 9.0)), 0.8 * far(in.world + vec2f(3.0, 0.0), 11.0, 17.0, 7.0));
  return vec4f(light_of(c + glow(in.world)), 1.0);
}

struct Chunk {
  @builtin(position) at: vec4f, @location(0) local: vec2f, @location(1) world: vec2f,
  @location(2) @interpolate(flat) cell: vec4f, @location(3) @interpolate(flat) info: vec4u, @location(4) @interpolate(flat) angle: f32,
  @location(5) @interpolate(flat) speed: f32, @location(6) @interpolate(flat) pane: vec4f,
}
/** Whether two pieces of glass belong to one pane. */
fn mates(a: i32, b: i32) -> bool {
  return b >= 0 && (pieces[max(b, 0)].info & 7u) == 2u && fixtures[max(b, 0)].cell.w == fixtures[a].cell.w;
}
/** Whether the joint `bond` between two shards of a pane is gone. */
fn open_crack(a: i32, b: i32, bond: i32) -> bool {
  return mates(a, b) && fixtures[max(b, 0)].pane.w != fixtures[a].pane.w && bonds[max(bond, 0)].alive == 0.0;
}
fn cracked(i: i32) -> bool {
  let link = fixtures[i].links;
  return open_crack(i, link.x, 2 * i) || open_crack(i, link.y, 2 * i + 1)
    || open_crack(i, link.z, 2 * link.z) || open_crack(i, link.w, 2 * link.w + 1);
}
/** Whether a break from that neighbour leaves a rough side: a pane comes off its frame cleanly. */
fn torn(kind: u32, other: i32) -> bool { return other >= 0 && (kind == 2u || (kind != 1u && (pieces[max(other, 0)].info & 7u) != 2u)); }
@vertex fn piece_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Chunk {
  let p = pieces[i];
  let own = fixtures[i];
  let kind = p.info & 7u;
  let held = (p.info >> 4u) & 7u;
  var out: Chunk;
  out.at = vec4f(2.0, 2.0, 0.0, 1.0);
  if ((p.info & (8u | 128u)) != 0u) { return out; }
  let q = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  // Half a piece, and a hair more where it joins on, so that no seam shows.
  let half = view.side * select(LOOSE[kind] * 1.25, 0.516, held > 0u);
  // Glass falls as slivers.
  // Glass in place knows on which sides its pane goes on, and whether a crack runs through it or past it.
  var pane_sides = 0u;
  if (kind == 2u && held > 0u) {
    var open = cracked(i32(i));
    for (var k = 0u; k < 4u; k++) {
      if (mates(i32(i), own.links[k])) {
        pane_sides |= 1u << k;
        open = open || cracked(own.links[k]);
      }
    }
    pane_sides |= select(0u, 16u, open);
  }
  // A shard reaches past its pieces to the crack.
  let reach = select(1.0, 2.8, (pane_sides & 16u) != 0u);
  let shape = half * reach * select(vec2f(1.0), vec2f(1.5 + 2.2 * hash(vec3f(f32(i), 1.0, 9.0)), 1.3), held == 0u && kind == 2u);
  let splinter = held == 0u && kind == 2u;
  let luck = vec2f(hash(vec3f(f32(i), 3.0, 2.0)), hash(vec3f(f32(i), 8.0, 4.0)));
  let angle = p.angle + select(0.0, 6.2832 * luck.x, splinter);
  let c = cos(angle);
  let s = sin(angle);
  let mid = vec2f(vec2i((p.metre << 16u) >> 16u, p.metre >> 16u)) + p.off + select(vec2f(0.0), (luck - 0.5) * view.side, splinter);
  let local = q * shape;
  let world = mid + vec2f(c * local.x - s * local.y, s * local.x + c * local.y);
  out.at = placed(world);
  out.local = local * reach / (2.0 * shape);
  out.world = world;
  out.cell = own.cell;
  out.angle = angle;
  out.speed = length(p.vel);
  out.pane = own.pane;
  // Which sides are open now though they were joined.
  var cracks = 0u;
  let link = own.links;
  if (torn(kind, link.x) && bonds[2u * i].alive == 0.0) { cracks |= 1u; }
  if (torn(kind, link.y) && bonds[2u * i + 1u].alive == 0.0) { cracks |= 2u; }
  if (torn(kind, link.z) && bonds[2 * link.z].alive == 0.0) { cracks |= 4u; }
  if (torn(kind, link.w) && bonds[2 * link.w + 1].alive == 0.0) { cracks |= 8u; }
  out.info = vec4u(kind, held, cracks | (pane_sides << 4u), i);
  return out;
}

fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(vec3f(i, 0.0)), hash(vec3f(i + vec2f(1.0, 0.0), 0.0)), w.x), mix(hash(vec3f(i + vec2f(0.0, 1.0), 0.0)), hash(vec3f(i + 1.0, 0.0)), w.x), w.y);
}

/** The outline of a break, 0 to 1, along a line of the lattice: one curve for all the pieces beside it. */
fn ragged(along: f32, line: f32) -> f32 {
  return 0.7 * noise(vec2f(along * 1.7, line * 13.0)) + 0.3 * noise(vec2f(along * 6.0, line * 29.0));
}
/** How far a place in a piece lies from its rough broken sides, in metres; `place` is where it was built. */
fn rough(u: vec2f, broken: u32, place: vec2f, seed: f32) -> f32 {
  let edge = (0.5 - abs(u)) * view.side;
  // The side's own line, which the piece across it shares, so that the two faces of a break match.
  let line = round((place - u * view.side / 0.5) * 4.0 + sign(u)) + seed * 97.0;
  var from_break = 1.0;
  if (((broken & 1u) != 0u && u.x > 0.0) || ((broken & 4u) != 0u && u.x < 0.0)) {
    let r = ragged(place.y, line.x);
    from_break = edge.x - 0.11 * select(1.0 - r, r, u.x > 0.0);
  }
  if (((broken & 2u) != 0u && u.y > 0.0) || ((broken & 8u) != 0u && u.y < 0.0)) {
    let r = ragged(place.x, line.y + 0.5);
    from_break = min(from_break, edge.y - 0.11 * select(1.0 - r, r, u.y > 0.0));
  }
  return from_break;
}

/** Which shard of its pane a place belongs to (`shardOf` in model/city-block.ts), and how many metres it lies from the next. */
fn shard_of(place: vec2f, pane: vec4f) -> vec2f {
  let d = place - pane.xy;
  let angle = atan2(d.y, d.x);
  let share = fract((angle + 0.35 * sin(2.0 * angle + pane.z) + pane.z) / 6.2831853) * PANE_SHARDS;
  // How fast the shares pass there, as the wedges are of unequal width.
  let pace = PANE_SHARDS / 6.2831853 * (1.0 + 0.7 * cos(2.0 * angle + pane.z));
  return vec2f(floor(share), min(fract(share), 1.0 - fract(share)) / pace * length(d) * 0.5);
}

@fragment fn piece_fragment(in: Chunk) -> @location(0) vec4f {
  let kind = in.info.x;
  let own = hash(vec3f(f32(in.info.w), 5.0, 1.0));
  let loose = in.info.y == 0u;
  let u = in.local;
  var from_break = 1.0;
  // In coarse pieces of half a metre, from the building's lower left corner.
  let place = in.cell.xy + 0.5 + u * view.side / 0.5;
  if (loose && kind == 2u) {
    // A splinter: a long triangle.
    let lean = 0.6 * own - 0.3;
    if (abs(u.y - lean * u.x) > 0.42 * (0.5 - u.x)) { discard; }
  } else if (loose) {
    // A broken corner or two.
    let cut = vec2f(0.55 + 0.35 * own, 0.6 + 0.35 * fract(own * 7.0));
    if (abs(u.x) * cut.x + abs(u.y) > 0.72 || abs(u.x + 0.3 * u.y) > 0.5) { discard; }
  } else if (kind == 2u) {
    let sides = in.info.z >> 4u;
    if ((sides & 16u) != 0u) {
      let at = place - 0.5;
      let shard = shard_of(at, in.pane);
      // Where the cracks meet, wedges get narrower than a piece, which then stays square.
      let hub = all(abs(u) <= vec2f(0.5)) && distance(at, in.pane.xy) < 0.6;
      if (shard.x != in.pane.w && !hub) { discard; }
      // Past its own square a piece draws only what the crack cuts off the squares of other shards.
      let next = vec2i(round(u));
      if (any(next != vec2i(0))) {
        let past = (next.x > 0 && (sides & 1u) == 0u) || (next.y > 0 && (sides & 2u) == 0u)
          || (next.x < 0 && (sides & 4u) == 0u) || (next.y < 0 && (sides & 8u) == 0u);
        if (past || shard_of(in.cell.xy + vec2f(next) * view.side / 0.5, in.pane).x == in.pane.w) { discard; }
      }
      from_break = shard.y;
    }
  } else {
    from_break = rough(u, in.info.z, place, in.cell.z);
    if (from_break < 0.0) { discard; }
  }
  let b = in.cell.z;
  var c = vec3f(0.5);
  var light = 0.0;
  if (kind == 0u) { c = vec3f(0.50, 0.485, 0.47) * (0.97 + 0.03 * own); }
  else if (kind == 1u) { c = vec3f(0.20, 0.25, 0.31); }
  else if (kind == 4u) { c = vec3f(0.60, 0.545, 0.46) * (0.98 + 0.03 * own); }
  else if (kind == 3u) {
    let row = place.y * 3.0;
    let brick = vec2f(place.x * 1.5 + 0.5 * f32(i32(floor(row)) & 1), row);
    let joint = min(min(fract(brick.x), 1.0 - fract(brick.x)) * 1.4, min(fract(brick.y), 1.0 - fract(brick.y)));
    c = mix(vec3f(0.36, 0.25, 0.21), vec3f(0.47, 0.215, 0.155) * (0.82 + 0.36 * hash(vec3f(floor(brick), b))), smoothstep(0.04, 0.12, joint));
  } else {
    let lit = step(0.7, hash(vec3f(in.cell.w, b, 4.0)));
    // What shows in a pane stays on its shards as they fall.
    let up = clamp(place.y / 90.0, 0.0, 1.0);
    c = mix(vec3f(0.33, 0.26, 0.27), vec3f(0.14, 0.19, 0.29), up);
    c += vec3f(0.10, 0.09, 0.08) * smoothstep(0.35, 0.65, fract((place.x + place.y * 0.6) / 13.0));
    if (loose) {
      // It flashes as it tumbles.
      let flash = pow(abs(cos(in.angle + 6.0 * own)), 12.0);
      let falling = smoothstep(0.5, 4.0, in.speed);
      c = mix(vec3f(0.22, 0.27, 0.33), vec3f(0.40, 0.45, 0.50), own * own) + (0.12 + falling) * flash * vec3f(0.5, 0.42, 0.34);
    }
    light = lit * select(1.0, 0.35, loose);
    c = mix(c, vec3f(1.0, 0.72, 0.38) * 0.85, 0.8 * light);
  }
  // Low sun from the left.
  let n = vec2f(cos(in.angle), sin(in.angle));
  if (loose && kind != 2u) { c *= 0.72 + 0.35 * dot(u, vec2f(-n.x - n.y, n.x + n.y)) + 0.2 * own; }
  if (kind == 2u) {
    if (!loose) { c = mix(c, vec3f(0.52, 0.57, 0.62), 0.6 * (1.0 - smoothstep(0.008, 0.022, from_break))); }
  } else if (from_break < 1.0) {
    // Freshly broken: rough and pale, with a dark rim behind it.
    let fresh = 1.0 - smoothstep(0.05, 0.11, from_break);
    let grain = noise(in.local * view.side * 40.0 + own * 50.0);
    let pale = select(vec3f(0.66, 0.63, 0.59), vec3f(0.62, 0.36, 0.26), kind == 3u);
    c = mix(c * mix(0.72, 1.0, smoothstep(0.1, 0.2, from_break)), select(pale * (0.7 + 0.45 * grain), c * 0.8, kind == 1u), fresh);
  }
  c *= 0.86 + 0.14 * smoothstep(0.0, 10.0, in.world.y);
  return vec4f(light_of(c + 0.35 * c * min(glow(in.world), vec3f(6.0))), 1.0);
}

/** Fine rubble between the fallen pieces, so that a heap is solid. */
@fragment fn heap_fragment(in: Sheet) -> @location(0) vec4f {
  let mass = textureSampleLevel(heap, smooth_clamp, (in.world - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(DUST)), 0.0).xy;
  let grain = noise(in.world * 7.0) * 0.55 + noise(in.world * 19.0 + 3.0) * 0.45;
  let cover = smoothstep(0.3, 0.46, mass.x + 0.3 * (grain - 0.5) + 0.12 * smoothstep(1.5, 0.0, in.world.y));
  if (cover < 0.004) { discard; }
  let red = clamp(mass.y / max(mass.x, 0.01), 0.0, 1.0);
  let c = mix(vec3f(0.27, 0.245, 0.235), vec3f(0.27, 0.15, 0.125), red) * (0.45 + 0.75 * grain) * (0.75 + 0.35 * smoothstep(0.0, 12.0, in.world.y));
  return vec4f(light_of(c + 0.35 * c * min(glow(in.world), vec3f(6.0))) * cover, cover);
}

fn puffs(p: vec2f) -> f32 {
  return 0.5 * noise(p * 0.55) + 0.3 * noise(p * 1.35 + 17.0) + 0.2 * noise(p * 3.1 + 5.0);
}
@fragment fn dust_fragment(in: Sheet) -> @location(0) vec4f {
  let size = DUST_CELL * vec2f(DUST);
  let uv = (in.world - vec2f(DUST_LEFT, 0.0)) / size;
  let here = textureSampleLevel(air, smooth_clamp, uv, 0.0);
  if (here.z < 0.004) { discard; }
  // Puffs too fine for the grid, which drift with the air: two layers take turns, each starting afresh while unseen.
  let turn = view.time / 1.4;
  let a = fract(turn);
  let b = fract(turn + 0.5);
  let puff = mix(
    puffs(in.world - here.xy * (a - 0.5) * 1.4 + 31.0 * floor(turn)),
    puffs(in.world - here.xy * (b - 0.5) * 1.4 + 31.0 * floor(turn + 0.5) + 13.0),
    abs(2.0 * a - 1.0));
  let d = here.z * smoothstep(0.38, 0.95, puff + 0.3 * min(here.z, 2.0)) * 1.6;
  let thick = 1.0 - exp(-0.85 * d);
  // The last light of the west comes from the left, the sky's from above.
  let left = textureSampleLevel(air, smooth_clamp, uv - vec2f(1.0, -0.4) / size, 0.0).z + textureSampleLevel(air, smooth_clamp, uv - vec2f(3.0, -1.2) / size, 0.0).z;
  let west = exp(-0.28 * left) * smoothstep(0.2, 0.8, puff + 0.15);
  let c = mix(vec3f(0.30, 0.27, 0.30), vec3f(0.56, 0.50, 0.50), here.w) * (0.78 + 0.4 * puff) + vec3f(0.27, 0.16, 0.08) * west;
  return vec4f(light_of(c + 0.25 * min(glow(in.world), vec3f(3.0))) * thick, thick);
}
