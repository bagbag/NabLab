// A block of buildings at dusk with its dust (runtime/field-city.ts). Colours are mixed as the eye sees them and leave
// through `light_of`, as the picture is linear.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a metre right, a metre up, the street's left end
  time: f32, side: f32, ground: f32, street: f32, // ground: how far it has moved aside; street: how high it lies on its soil
  pulses: array<vec4f, 3>, // x, y, strength, start of the last charges, the newest first
  gas: vec4f, // the first piece of a buried charge's gas and its start, then where the soil's grains end on the left and right
  look: vec4f, // which view (fields/field-city-views.wgsl), how fast the ground moves aside, 1 with hills behind the street, and where the sling stands
  crane: vec2f, wide: f32, waits: f32, // how far right of its place it stands, 1 over a whole city (fields/city-evening.wgsl), and 1 while a charge stands ready there
  faults: array<vec4f, QUAKES>, // where each slipped first in the rock, how strongly (0 without one) and how many seconds ago, the newest first
  laid: vec4f, // how the backdrop of a whole city lies under the view: a pixel times x and shifted by yz is its place in it, and w pixels take one of its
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
// The dust, then how much light of the sky and of the low sun comes through it.
@group(0) @binding(7) var haze: texture_2d<f32>;

// How the rock moves: `look` in city-rock.wgsl.
@group(0) @binding(12) var rock: texture_2d<f32>;

/** Where the moon stands over a whole city, in metres. */
const MOON = vec2f(143.0, 128.0);
const MOON_RADIUS = 3.6;
fn dust_cells() -> vec2i { return vec2i(textureDimensions(air)); }
fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn hash(p: vec3f) -> f32 { return fract(sin(dot(p, vec3f(12.9898, 78.233, 37.719))) * 43758.5453); }

fn hazy(world: vec2f) -> vec3f { return textureSampleLevel(haze, smooth_clamp, (world - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(dust_cells())), 0.0).xyz; }
/** The shadow that dust throws on what stands behind it: the sun's warm share goes first, then the sky's. */
fn shaded(c: vec3f, world: vec2f) -> vec3f {
  let light = hazy(world).yz;
  return c * (vec3f(0.52, 0.53, 0.56) + vec3f(0.24, 0.26, 0.28) * light.x + vec3f(0.24, 0.21, 0.16) * light.y);
}

struct Crumb { at: vec2f, vel: vec2f, age: f32, heat: f32, pad: vec2f, }
@group(0) @binding(8) var<storage, read> crumbs: array<Crumb>;
@group(0) @binding(9) var blast: texture_2d<f32>; // `look` in city-air.wgsl

struct Sheet { @builtin(position) at: vec4f, @location(0) world: vec2f, }
fn placed(world: vec2f) -> vec4f {
  let pixel = view.origin + world.x * view.across + world.y * view.up;
  return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
/** Whether nothing within 2 m of a place is in the picture. */
fn unseen(world: vec2f) -> bool {
  let past = abs(placed(world).xy) - 1.0;
  return any(past * view.raster > vec2f(4.0 * length(view.across)));
}
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}
@vertex fn dust_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let world = vec2f(DUST_LEFT, 0.0) + vec2f(f32(k & 1u), f32(k >> 1u)) * DUST_CELL * vec2f(dust_cells());
  return Sheet(placed(world), world);
}

fn sky(world: vec2f) -> vec3f {
  let h = clamp(world.y / mix(60.0, 95.0, view.wide), 0.0, 1.0);
  var c = mix(vec3f(0.80, 0.46, 0.30), vec3f(0.29, 0.24, 0.36), smoothstep(0.0, 0.42, h));
  c = mix(c, vec3f(0.07, 0.09, 0.18), smoothstep(0.3, 1.0, h));
  return c;
}
/** What a whole city has in its sky: a moon, stars above the haze and thin clouds, lit from below by what is left of the day. */
fn night(c: vec3f, world: vec2f) -> vec3f {
  let up = smoothstep(45.0, 120.0, world.y);
  let cell = floor(world / 3.0);
  let at = (cell + 0.2 + 0.6 * vec2f(hash(vec3f(cell, 1.0)), hash(vec3f(cell, 2.0)))) * 3.0;
  let luck = hash(vec3f(cell, 3.0));
  // A star is as large as a pixel or two, however near the camera is.
  let far_off = distance(world, at) * length(view.across) / max(view.raster.y / 1100.0, 0.7);
  let star = step(0.8, luck) * (0.12 + 0.88 * pow((luck - 0.8) / 0.2, 4.0)) * smoothstep(1.5, 0.4, far_off) * up;
  let way = world - MOON;
  let off = length(way);
  let edge = 1.0 / length(view.across);
  let disc = smoothstep(MOON_RADIUS + edge, MOON_RADIUS - edge, off);
  let seas = noise(way * 0.42 + 7.3) * 0.7 + noise(way.yx * 0.9 + 3.6) * 0.3;
  let drift = vec2f(world.x * 0.017, world.y * 0.075);
  let bank = noise(drift + 5.0) * 0.55 + noise(drift * vec2f(2.7, 2.1) + 11.0) * 0.3 + noise(drift * vec2f(7.0, 4.3) + 23.0) * 0.15;
  let cloud = smoothstep(0.5, 0.82, bank) * smoothstep(30.0, 60.0, world.y);
  var out = c + 0.75 * vec3f(0.85, 0.90, 1.0) * star * (1.0 - disc);
  out += vec3f(0.09, 0.09, 0.10) * exp(-max(off - MOON_RADIUS, 0.0) / 7.0) * (1.0 - disc);
  out = mix(out, vec3f(0.74, 0.72, 0.67) * (1.0 - 0.14 * smoothstep(0.35, 0.7, seas)), disc);
  return mix(out, mix(vec3f(0.44, 0.30, 0.33), vec3f(0.17, 0.18, 0.28), smoothstep(35.0, 110.0, world.y)), 0.5 * cloud);
}
/** Small gabled houses far off. */
fn roofs(world: vec2f) -> f32 {
  let k = floor(world.x / 5.0);
  let off = abs(fract(world.x / 5.0) - 0.5) * 5.0;
  let half = 1.3 + 1.1 * hash(vec3f(k, 4.0, 1.0));
  return step(off, half) * step(world.y, 3.0 + 7.0 * hash(vec3f(k, 4.0, 2.0)) + 1.4 * (half - off));
}
/** A far skyline, only for depth. */
fn far(world: vec2f, wide: f32, tall: f32, seed: f32) -> f32 {
  let k = floor(world.x / wide);
  let top = tall * (0.35 + 0.65 * hash(vec3f(k, seed, 1.0)));
  let gap = fract(world.x / wide);
  return step(world.y, top) * step(gap, 0.78 + 0.22 * hash(vec3f(k, seed, 2.0)));
}
/** Rolling lobes of fire with dark creases between them, 0 to 1. Each finer layer is turned, so that no lattice shows. */
fn lobes(p: vec2f, t: f32) -> f32 {
  var q = p + 0.7 * vec2f(noise(p * 0.9 + vec2f(3.0, t)), noise(p * 0.9 + vec2f(t, 41.0)));
  var sum = 0.0;
  var share = 0.52;
  for (var k = 0; k < 4; k++) {
    let v = 2.0 * noise(q + t * f32(k)) - 1.0;
    sum += share * sqrt(v * v + 0.01);
    q = 2.1 * vec2f(0.8 * q.x - 0.6 * q.y, 0.6 * q.x + 0.8 * q.y) + 19.0;
    share *= 0.5;
  }
  return sum;
}
/** The fire of the charges, whose heat the air carries (fields/city-dust.wgsl), and what light they throw. */
fn glow(world: vec2f) -> vec3f {
  if (view.pulses[0].z <= 0.0 || view.time - view.pulses[0].w > 9.0 || shows() == HEAT) { return vec3f(0.0); }
  let here = textureSampleLevel(air, smooth_clamp, (world - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(dust_cells())), 0.0);
  var light = here.w * vec3f(1.0, 0.62, 0.28);
  // The other views keep of a charge only its front, which the air shows, and a dim ball.
  if (shows() != OWN) { return vec3f(select(0.16, 0.0, shows() == DUST) * min(here.z, 1.0)); }
  if (here.z > 0.02 && world.y > 0.0) {
    // Lobes too fine for the grid, which go with the air: two layers take turns, each starting afresh while unseen.
    let turn = view.time / 0.5;
    let a = fract(turn);
    let b = fract(turn + 0.5);
    let drift = here.xy * min(0.5, 2.5 / max(length(here.xy), 1e-3));
    let fire = mix(
      lobes((world - drift * (a - 0.5)) * 0.4 + 31.0 * floor(turn), view.time * 1.2),
      lobes((world - drift * (b - 0.5)) * 0.4 + 31.0 * floor(turn + 0.5) + 13.0, view.time * 1.2),
      abs(2.0 * a - 1.0));
    let body = smoothstep(0.1, 0.75, here.z + 0.9 * (fire - 0.36)) * min(1.0, 6.0 * here.z);
    let heat = body * (0.5 + 1.5 * fire) * (0.2 + 0.8 * here.z);
    // Its rim is dark red and thin, so that the sky shows through.
    let red = mix(vec3f(0.42, 0.07, 0.03), vec3f(1.02, 0.36, 0.09), smoothstep(0.0, 0.4, heat));
    let colour = mix(mix(red, vec3f(1.15, 0.72, 0.28), smoothstep(0.3, 0.65, heat)), vec3f(1.3, 1.2, 0.95), smoothstep(0.6, 1.15, heat));
    light += colour * smoothstep(0.0, 0.45, heat);
  }
  return light;
}
const SQUEEZED = vec3f(0.28, 0.62, 1.0);
const SHEARED = vec3f(1.0, 0.52, 0.14);
/** How the rock moves at a place, as `look` in city-rock.wgsl has it. */
fn rock_seen(world: vec2f) -> vec4f {
  if (view.faults[0].z == 0.0) { return vec4f(0.0); }
  return textureSampleLevel(rock, smooth_clamp, vec2f(world.x - ROCK_LEFT, -world.y) / ROCK_CELL / vec2f(f32(ROCK_COLUMNS), f32(ROCK_ROWS)), 0.0);
}
/** Rock with the waves in it: blue where it is squeezed or stretched, orange where it is sheared, and the fault itself. */
fn waving(c: vec3f, world: vec2f, seen: vec4f) -> vec3f {
  if (view.faults[0].z == 0.0) { return c; }
  let share = 0.9 * abs(seen.xy) / (abs(seen.xy) + 2.0);
  let tint = (SQUEEZED * share.x + SHEARED * share.y) / max(share.x + share.y, 1e-4);
  var drawn = mix(c, tint * (0.12 + 2.2 * c), 1.0 - (1.0 - share.x) * (1.0 - share.y));
  for (var k = 0u; k < QUAKES; k++) {
    let fault = view.faults[k];
    if (fault.z == 0.0) { continue; }
    let gap = world - fault.xy;
    let along = dot(gap, vec2f(cos(ROCK_DIP), sin(ROCK_DIP)));
    let off = abs(dot(gap, vec2f(sin(ROCK_DIP), -cos(ROCK_DIP))) + 0.12 * (noise(vec2f(along * 0.9, 5.0)) - 0.5));
    // The rock is broken as far as the break has run, and glows where it runs.
    let run = RUPTURE * fault.w - abs(along);
    let broken = smoothstep(0.0, 1.0, run);
    drawn = mix(drawn, vec3f(0.02, 0.018, 0.02), 0.85 * broken * smoothstep(0.16, 0.05, off));
    let hot = broken * exp(-run / 5.0) + smoothstep(0.6, 0.0, fault.w) * exp(-dot(gap, gap) / 0.5);
    let grinds = 0.35 * broken * smoothstep(ROCK_LASTS + 0.6, ROCK_LASTS - 0.4, fault.w);
    drawn += (hot * exp(-off * off / 0.06) + (0.4 * hot + grinds) * exp(-off * off / 0.8)) * vec3f(1.0, 0.8, 0.5);
  }
  return drawn;
}
/** How brightly soil shows that moves this fast, in m/s. */
fn bright(speed: f32) -> f32 { let share = max(speed - 0.02, 0.0); return 0.6 * share / (share + 0.6); }
/** Soil in section where it was laid, `deep` metres under the grass: roots, then layers with stones. */
fn earth(place: vec2f, deep: f32) -> vec3f {
  let wavy = deep + 0.7 * noise(vec2f(place.x * 0.16, 3.0)) + 0.15 * noise(vec2f(place.x * 1.3, 9.0));
  let layer = floor(wavy / 1.7);
  var c = mix(vec3f(0.40, 0.265, 0.175), vec3f(0.27, 0.19, 0.15), hash(vec3f(layer, 2.0, 5.0)));
  c *= 0.80 + 0.40 * noise(place * vec2f(1.4, 6.0));
  c *= 0.90 + 0.20 * noise(place * 17.0);
  let stone = noise(place * vec2f(2.4, 3.4) + 40.0);
  c = mix(c, vec3f(0.47, 0.42, 0.37) * (0.8 + 0.4 * noise(place * 6.0)), 0.8 * smoothstep(0.84, 0.88, stone));
  let root = abs(noise(vec2f(place.x * 2.6, place.y * 0.8)) - 0.5);
  let top = mix(vec3f(0.17, 0.115, 0.085), vec3f(0.42, 0.33, 0.22), smoothstep(0.035, 0.01, root) * 0.7) * (0.8 + 0.4 * noise(place * 11.0));
  c = mix(top, c, smoothstep(0.75, 1.05, wavy));
  let blade = 0.10 + 0.14 * noise(vec2f(place.x * 13.0, 1.0));
  return mix(vec3f(0.27, 0.34, 0.13) * (0.75 + 0.5 * noise(place * vec2f(19.0, 5.0))), c, smoothstep(blade, blade + 0.05, deep));
}
@fragment fn sheet_fragment(sheet: Sheet) -> @location(0) vec4f {
  if (shows() == SCHLIEREN) { return knife_edge(sheet.world, sheet.at.xy); }
  if (evening()) { return eve_sheet(sheet); }
  var in = sheet;
  // The soil lies on the rock as far as that rises or sinks.
  if (view.street > 0.0 && in.world.y < rock_seen(vec2f(in.world.x, 0.0)).w) {
    // Solid rock under the soil, which goes along with the waves in it.
    let seen = rock_seen(in.world);
    let at = in.world - seen.zw;
    let crack = abs(noise(at * vec2f(0.5, 1.3) + 20.0) - 0.5);
    var c = vec3f(0.25, 0.235, 0.25) * (0.75 + 0.4 * noise(at * vec2f(0.9, 3.0)) + 0.12 * noise(at * 8.0));
    c *= mix(0.55, 1.0, smoothstep(0.0, 0.03, crack)) * mix(1.0, 0.5, smoothstep(0.0, 3.0, -at.y));
    return vec4f(light_of(buried_seen(waving(c, in.world, seen))), 1.0);
  }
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
    c = mix(shaded(c, vec2f(in.world.x, 0.1)), c, smoothstep(0.1, 1.2, deep));
    c *= mix(1.0, 0.35, smoothstep(1.0, 11.0, deep));
    return vec4f(light_of(ground_seen(c, in.world) + 0.25 * glow(in.world) * exp(-deep)), 1.0);
  }
  if (in.world.y < view.street) {
    // The soil goes on past its last grains, and in the shade behind a cellar or a hole.
    let deep = view.street - in.world.y;
    let past = in.world.x < view.gas.z || in.world.x > view.gas.w;
    let c = earth(in.world, deep) * mix(1.0, 0.62, smoothstep(0.0, 11.0, deep));
    return vec4f(light_of(select(ground_seen(0.65 * c, in.world) + 0.25 * glow(in.world), buried_seen(c), past)), 1.0);
  }
  let over = in.world - vec2f(0.0, view.street);
  var c = sky(over);
  if (view.wide > 0.0) { c = night(c, over); }
  var back = far(over, 7.0, 26.0, 3.0);
  var front = far(over + vec2f(3.0, 0.0), 11.0, 17.0, 7.0);
  if (view.look.z > 0.0) {
    let x = over.x;
    back = step(over.y, 13.0 + 6.0 * sin(x * 0.055 + 0.6) + 3.0 * sin(x * 0.13 + 2.0));
    front = max(step(over.y, 5.0 + 3.0 * sin(x * 0.085 + 3.4) + 1.2 * sin(x * 0.21)), roofs(over));
  }
  c = mix(c, mix(vec3f(0.36, 0.26, 0.32), vec3f(0.62, 0.40, 0.33), exp(-max(over.y, 0.0) / 12.0)), 0.75 * back);
  c = mix(c, mix(vec3f(0.20, 0.17, 0.25), vec3f(0.42, 0.29, 0.29), exp(-max(over.y, 0.0) / 9.0)), 0.8 * front);
  return vec4f(light_of(ground_seen(c, in.world) + glow(in.world)), 1.0);
}

struct Chunk {
  @builtin(position) at: vec4f, @location(0) local: vec2f, @location(1) world: vec2f,
  @location(2) @interpolate(flat) cell: vec4f, @location(3) @interpolate(flat) info: vec4u, @location(4) @interpolate(flat) angle: f32,
  @location(5) @interpolate(flat) speed: f32, @location(6) @interpolate(flat) pane: vec4f,
  @location(7) stress: vec3f, @location(8) tone: f32,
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
  if ((p.info & 128u) != 0u || ((p.info & 8u) != 0u && kind != SOIL)) { return out; }
  let middle = vec2f(vec2i((p.metre << 16u) >> 16u, p.metre >> 16u)) + p.off;
  // Most of a whole city is outside the picture of one house. Movement draws pieces elsewhere.
  if (shows() != MOVEMENT && unseen(middle)) { return out; }
  let q = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  // Half a piece, and a hair more where it joins on, so that no seam shows.
  // Grains of soil reach over the gaps between them.
  let half = select(view.side * select(LOOSE[kind] * 1.25, 0.516, held > 0u), SOIL_REACH * SOIL_GRAIN * LOOSE[SOIL] * (1.0 - f32(p.info >> 8u) / 512.0), kind == SOIL);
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
  if (kind == 5u) {
    // The sides where a stone ends.
    for (var k = 0u; k < 4u; k++) {
      let other = own.links[k];
      if (other >= 0 && fixtures[max(other, 0)].cell.w != own.cell.w) { pane_sides |= 1u << k; }
    }
  }
  // A shard reaches past its pieces to the crack.
  let reach = select(1.0, 2.8, (pane_sides & 16u) != 0u);
  let shape = half * reach * select(vec2f(1.0), vec2f(1.5 + 2.2 * hash(vec3f(f32(i), 1.0, 9.0)), 1.3), held == 0u && kind == 2u);
  let splinter = held == 0u && kind == 2u;
  let luck = vec2f(hash(vec3f(f32(i), 3.0, 2.0)), hash(vec3f(f32(i), 8.0, 4.0)));
  let angle = p.angle + select(0.0, 6.2832 * luck.x, splinter);
  let c = cos(angle);
  let s = sin(angle);
  let mid = middle + select(vec2f(0.0), (luck - 0.5) * view.side, splinter);
  let local = q * shape;
  let world = mid + vec2f(c * local.x - s * local.y, s * local.x + c * local.y);
  let more = told(i32(i), q);
  out.stress = more.stress;
  out.tone = more.tone;
  out.at = placed(world + more.shift);
  out.local = local * reach / (2.0 * shape);
  out.world = world;
  out.cell = own.cell;
  out.angle = angle;
  out.speed = length(p.vel);
  out.pane = own.pane;
  if (i >= u32(view.gas.x)) {
    // Overlapping puffs fill the hole, and shrink away in the open.
    let size = 0.62 * smoothstep(3.0, 1.0, mid.y - view.street);
    out.world = mid + q * size;
    out.at = placed(out.world);
    out.local = q * 0.5;
    out.pane = vec4f(0.0, 0.0, 1.0, 0.0);
  } else if (kind == SOIL) {
    // How brightly it shows in an earthquake that it moves, fading towards the soil outside, which is only drawn.
    let inside = smoothstep(0.0, 8.0, min(own.home.x - view.gas.z, view.gas.w - own.home.x));
    let moves = select(0.0, inside * bright(out.speed), view.faults[0].z > 0.0);
    out.pane = vec4f(half, smoothstep(0.15, 0.5, distance(mid, own.home)), 0.0, moves);
  }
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

const SOIL_REACH = 1.4;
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
  let rounds = rounds_of(in.stress);
  let round_step = fwidth(rounds);
  let kind = in.info.x;
  if (shows() == SCHLIEREN) {
    if (kind == SOIL && in.pane.z > 0.0) { discard; }
    return SILHOUETTE;
  }
  let own = hash(vec3f(f32(in.info.w), 5.0, 1.0));
  let loose = in.info.y == 0u;
  let u = in.local;
  var from_break = 1.0;
  if (kind == SOIL && in.pane.z > 0.0) {
    // Fire that turns to smoke.
    let age = max(view.time - view.gas.y, 0.0);
    let curl = 0.6 * noise(in.world * 2.2 - vec2f(0.0, 3.0 * age)) + 0.4 * noise(in.world * 6.0 + 9.0 * own);
    if (2.0 * length(u) > 0.6 + 0.6 * curl) { discard; }
    let heat = exp(-2.4 * age) * (0.3 + 1.3 * curl);
    var c = mix(vec3f(0.27, 0.215, 0.185) * (0.7 + 0.8 * curl), vec3f(0.78, 0.27, 0.08), smoothstep(0.08, 0.35, heat));
    c = mix(c, vec3f(1.05, 0.62, 0.18), smoothstep(0.35, 0.7, heat));
    c = mix(c, vec3f(1.25, 1.1, 0.75), smoothstep(0.7, 1.1, heat));
    return vec4f(light_of(buried_seen(c)), 1.0);
  }
  if (kind == SOIL) {
    // Each grain carries the picture of the place it came from, in finer crumbs once it has moved.
    let place = 0.5 * in.cell.xy + 2.0 * in.pane.x * u;
    let moved = in.pane.y;
    let crumbs = 0.6 * noise(place * 8.0 + own * 9.0) + 0.4 * noise(place * 21.0);
    let rim = 2.0 * length(u);
    if (rim > min(1.0, mix(1.0, 0.62 + 0.55 * crumbs, moved))) { discard; }
    var c = earth(place, view.street - place.y);
    let n = vec2f(cos(in.angle), sin(in.angle));
    c *= mix(1.0, 0.72 + 0.35 * crumbs + 0.18 * own + 0.55 * dot(u, vec2f(-n.x - n.y, n.x + n.y)), moved);
    // What still lies where it was laid gets no light under its top, so the dust above throws no shadow there.
    let deep = view.street - in.world.y;
    c = mix(shaded(c, in.world), c, (1.0 - moved) * smoothstep(0.1, 1.2, deep)) * mix(1.0, 0.62, smoothstep(0.0, 11.0, deep));
    c = buried_seen(mix(c, SHEARED * (0.35 + 1.3 * c), 0.8 * in.pane.w));
    return vec4f(light_of(c + 0.35 * c * min(glow(in.world), vec3f(6.0))), 1.0);
  }
  // Slopes and curves trim the pieces at their edge.
  if (kind != 2u && dot(u, in.pane.xy) > in.pane.z) { discard; }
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
  if (evening()) { return vec4f(eve_tone(eve_piece(in, kind, loose, own, place, from_break)), 1.0); }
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
  } else if (kind == 5u) {
    let mortar = vec4<bool>(vec4u(in.info.z >> 4u) & vec4u(1u, 2u, 4u, 8u));
    let edge = min(min(select(1.0, 0.5 - u.x, mortar.x), select(1.0, 0.5 - u.y, mortar.y)), min(select(1.0, 0.5 + u.x, mortar.z), select(1.0, 0.5 + u.y, mortar.w)));
    c = vec3f(0.47, 0.44, 0.385) * (0.84 + 0.2 * hash(vec3f(in.cell.w, b, 2.0)) + 0.16 * noise(place * 2.3));
    c = mix(vec3f(0.30, 0.275, 0.25), c, smoothstep(0.03, 0.09, edge * view.side));
  } else if (kind == 6u) { c = vec3f(0.70, 0.50, 0.20) * (0.72 + 0.4 * noise(place * 9.0) + 0.14 * own); }
  else {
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
  if (shows() != OWN) { return vec4f(light_of(piece_seen(c, kind, light, rounds, round_step, in.tone)), 1.0); }
  c = mix(shaded(c, in.world), c, 0.8 * light) * (0.86 + 0.14 * smoothstep(0.0, 10.0, in.world.y - view.street));
  return vec4f(light_of(c + 0.35 * c * min(glow(in.world), vec3f(6.0))), 1.0);
}

fn heaped(world: vec2f) -> vec2f { return textureSampleLevel(heap, smooth_clamp, (world - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(dust_cells())), 0.0).xy; }
/** Fine rubble between the fallen pieces, so that a heap is solid. */
@fragment fn heap_fragment(in: Sheet) -> @location(0) vec4f {
  if (shows() == SCHLIEREN) { discard; }
  let mass = heaped(in.world);
  // Only where pieces lie on all sides: a leaning frame, a wall's outside or a slab in the air has none.
  var closed = 1.0;
  for (var k = 0; k < 4; k++) {
    let near = in.world + (vec2f(f32(k & 1), f32(k >> 1u)) * 2.0 - 1.0) * 0.75;
    closed = min(closed, heaped(vec2f(near.x, max(near.y, 0.1))).x);
  }
  let grain = noise(in.world * 7.0) * 0.55 + noise(in.world * 19.0 + 3.0) * 0.45;
  let cover = smoothstep(0.12, 0.3, closed + 0.1 * (grain - 0.5)) * smoothstep(0.3, 0.46, mass.x + 0.3 * (grain - 0.5) + 0.12 * smoothstep(1.5, 0.0, in.world.y - view.street));
  if (cover < 0.004) { discard; }
  let red = clamp(mass.y / max(mass.x, 0.01), 0.0, 1.0);
  if (evening()) { return vec4f(eve_tone(eve_rubble(in.world, red, grain)) * cover, cover); }
  let c = else_seen(shaded(mix(vec3f(0.27, 0.245, 0.235), vec3f(0.27, 0.15, 0.125), red), in.world) * (0.45 + 0.75 * grain) * (0.75 + 0.35 * smoothstep(0.0, 12.0, in.world.y - view.street)), 0.2 + 0.08 * grain);
  return vec4f(light_of(c + 0.35 * c * min(glow(in.world), vec3f(6.0))) * cover, cover);
}

struct Bit { @builtin(position) at: vec4f, @location(0) local: vec2f, @location(1) @interpolate(flat) c: vec3f, @location(2) @interpolate(flat) cut: vec2f, }
/** Crumbs and sparks (fields/city-crumbs.wgsl). */
@vertex fn crumb_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Bit {
  let own = crumbs[i];
  var out: Bit;
  out.at = vec4f(2.0, 2.0, 0.0, 1.0);
  if (own.age == 0.0) { return out; }
  let kind = pieces[i / (2u * CRUMBS)].info & 7u;
  let luck = hash(vec3f(f32(i), 6.0, 2.0));
  let turn = hash(vec3f(f32(i), 4.0, 7.0));
  // Many small ones and a few as big as a fist; from afar still a dot.
  let metre = length(view.across);
  let half = max(0.012 + 0.055 * luck * luck * luck * luck, 0.7 / metre) * smoothstep(12.0, 6.0, (own.at.y - view.street) * step(2.5, own.age)) * select(1.0, 0.7, own.heat > 0.05);
  let speed = length(own.vel);
  let spin = 6.2832 * turn + own.age * (turn - 0.5) * 24.0 * min(speed, 1.0);
  let hot = own.heat > 0.05;
  // Sparks and fast crumbs leave a streak.
  let streak = speed * select(0.004, 0.02, hot);
  let along = select(vec2f(cos(spin), sin(spin)), own.vel / max(speed, 1e-3), streak > half);
  let q = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  let local = q * vec2f(half + max(streak - half, 0.0), half);
  let world = own.at + local.x * along + local.y * vec2f(-along.y, along.x);
  out.at = placed(world);
  out.local = q;
  out.cut = vec2f(0.5 + 0.5 * turn, 0.5 + 0.5 * luck);
  var c = vec3f(0.56, 0.54, 0.51);
  if (kind == 1u) { c = vec3f(0.26, 0.30, 0.35); }
  if (kind == 2u) { c = vec3f(0.42, 0.47, 0.52) + 0.25 * pow(abs(cos(spin)), 9.0); }
  if (kind == 3u) { c = vec3f(0.52, 0.27, 0.19); }
  if (kind == 4u) { c = vec3f(0.62, 0.56, 0.47); }
  if (evening()) {
    out.c = eve_tone(eve_crumb(c * (0.7 + 0.5 * turn), own.at) + 6.0 * own.heat * own.heat * vec3f(1.0, 0.36 * own.heat, 0.07 * own.heat));
    return out;
  }
  // Against the sky a crumb is dark, and what flies long and high fades from view.
  c = shaded(c * (0.7 + 0.5 * turn), own.at) * mix(1.0, 0.45, smoothstep(2.0, 14.0, own.at.y - view.street));
  c += 0.35 * c * min(glow(own.at), vec3f(6.0));
  out.c = light_of(else_seen(select(2.0 * c, c, shows() == OWN), 0.2 + 0.7 * own.heat))
    + select(select(0.6, 0.0, shows() == HEAT), 6.0, shows() == OWN) * own.heat * own.heat * vec3f(1.0, 0.36 * own.heat, 0.07 * own.heat);
  return out;
}
@fragment fn crumb_fragment(in: Bit) -> @location(0) vec4f {
  if (abs(in.local.x) * in.cut.x + abs(in.local.y) * in.cut.y > 0.8) { discard; }
  if (shows() == SCHLIEREN) { return SILHOUETTE; }
  return vec4f(in.c, 1.0);
}

/** Puffs of dust. */
fn puffs(p: vec2f) -> f32 {
  return 0.5 * noise(p * 0.55) + 0.3 * noise(p * 1.35 + 17.0) + 0.2 * noise(p * 3.1 + 5.0);
}
fn fog_at(world: vec2f) -> f32 {
  return textureSampleLevel(blast, smooth_clamp, (world - vec2f(DUST_LEFT, -AIR_GROUND * DUST_CELL)) / (DUST_CELL * vec2f(dust_cells())), 0.0).z;
}
/** The cloud where a blast has thinned and cooled the air, in the light of the low sun, the dusk and the fire. */
fn foggy(world: vec2f) -> vec4f {
  let grams = fog_at(world);
  if (grams < 0.01) { return vec4f(0.0); }
  // How much of it stands before the sun.
  var before = 0.0;
  for (var k = 1.0; k < 4.0; k += 1.0) { before += k / 6.0 * fog_at(world + k * k * vec2f(-0.7, 0.35)); }
  // Over a whole city it thins out where the air ends, not at an edge.
  let end = DUST_CELL * f32(dust_cells().y) - AIR_GROUND * DUST_CELL;
  let cover = fog_cover(grams, 0.3) * mix(1.0, smoothstep(end, 0.75 * end, world.y), view.wide);
  let c = vec3f(0.56, 0.51, 0.60) + vec3f(0.36, 0.25, 0.14) * exp(-0.6 * before);
  return vec4f(light_of(c + 0.4 * min(glow(world), vec3f(2.0))) * cover, cover);
}
@fragment fn dust_fragment(in: Sheet) -> @location(0) vec4f {
  if (shows() == SCHLIEREN) { discard; }
  if (evening()) { return eve_dust(in.world); }
  let uv = (in.world - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(dust_cells()));
  let here = textureSampleLevel(haze, smooth_clamp, uv, 0.0);
  if (shows() == DUST) {
    let thick = 1.0 - exp(-0.3 * here.x);
    let cover = smoothstep(0.0, 0.12, thick);
    return vec4f(light_of(palette(0.12 + 0.88 * thick)) * cover, cover);
  }
  // The blast bends the light of the sky: its front is a bright and a dark line.
  let bent = clamp(0.8 * dot(textureSampleLevel(blast, smooth_clamp, uv + vec2f(0.0, AIR_GROUND / f32(dust_cells().y)), 0.0).xy, vec2f(-0.6, 0.8)), -0.35, 0.35);
  let sheen = vec4f(max(bent, 0.0) * vec3f(0.75, 0.85, 1.0), max(-bent, 0.0));
  let cloud = select(vec4f(0.0), foggy(in.world), shows() == OWN);
  let clear = sheen * (1.0 - cloud.a) + cloud;
  if (here.x < 0.004) {
    if ((bent == 0.0 && cloud.a == 0.0) || shows() == HEAT) { discard; }
    return clear;
  }
  // Puffs too fine for the grid, which drift with the air: two layers take turns, each starting afresh while unseen.
  let drift = 1.4 * textureSampleLevel(air, smooth_clamp, uv, 0.0).xy;
  let turn = view.time / 1.4;
  let a = fract(turn);
  let b = fract(turn + 0.5);
  let puff = mix(
    puffs(in.world - drift * (a - 0.5) + 31.0 * floor(turn)),
    puffs(in.world - drift * (b - 0.5) + 31.0 * floor(turn + 0.5) + 13.0),
    abs(2.0 * a - 1.0));
  let d = here.x * smoothstep(0.38, 0.95, puff + 0.3 * min(here.x, 2.0)) * 1.6;
  let thick = 1.0 - exp(-0.85 * d);
  let soft = here.w + 0.4 * (puff - 0.5);
  let c = mix(vec3f(0.27, 0.24, 0.265), vec3f(0.49, 0.435, 0.44), here.y) * (0.68 + 0.64 * soft)
    + vec3f(0.42, 0.27, 0.155) * here.z * (0.25 + 1.3 * soft);
  if (shows() != OWN) {
    // Thin enough to see the pieces through; what is hot in it shows by its warmth.
    let warm = air_warmth(in.world);
    let cover = thick * select(0.22, 0.45 + 0.4 * warm, shows() == HEAT);
    return vec4f(light_of(else_seen(c, 0.20 + 0.05 * puff + 0.75 * warm)) * cover, cover) + select(1.0 - cover, 0.0, shows() == HEAT) * sheen;
  }
  // No evening light reaches down a hole.
  let shade = mix(1.0, 0.4, smoothstep(0.0, 4.0, view.street - in.world.y));
  return vec4f(light_of(c * shade + 0.25 * min(glow(in.world), vec3f(3.0))) * thick, thick) + (1.0 - thick) * clear;
}
