// A bridge over a river in its valley (runtime/field-bridge.ts). Metres, y up from the road. Colours are mixed as the eye
// sees them and leave through `light_of`, as the picture is linear.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a metre right, a metre up, the road's left end
  time: f32, angle: f32, rolled: f32, load: f32,
  truck: vec2f, wheel_a: vec2f, wheel_b: vec2f, wheel_c: vec2f,
  look: vec4f, // 1 for the Forces view (fringes.wgsl)
}
struct Piece {
  ends: vec4f, ways: vec4f,
  state: vec4f, // load, bend at both ends, road
  place: vec4f, // metres along its beam, its length, the beam's length, torn ends
}
struct Joint { at: vec2f, held: f32, beams: f32, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> pieces: array<Piece>;
struct Drop { at: vec2f, speed: vec2f, size: f32, left: f32, mist: f32, pad: f32, }
@group(0) @binding(2) var<storage, read> joints: array<Joint>;
@group(0) @binding(3) var<storage, read> drops: array<Drop>;
@group(0) @binding(4) var<storage, read> surface: array<f32>;
// What stands still behind the bridge, as `land_fragment` drew it for this view.
@group(1) @binding(0) var kept: texture_2d<f32>;

fn light_of(own: vec3f) -> vec3f {
  // All but the loads is dim in the Forces view.
  let c = select(own, vec3f(0.16, 0.18, 0.22) * min(1.6 * dot(own, vec3f(0.3, 0.55, 0.15)), 1.2), view.look.x > 0.0);
  return pow(max(c, vec3f(0.0)), vec3f(2.2));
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

struct Sheet { @builtin(position) at: vec4f, @location(0) world: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}

fn ground(x: f32) -> f32 {
  for (var k = 1; k < GROUND_COUNT; k++) {
    if (x <= GROUND[k].x) {
      let a = GROUND[k - 1];
      let b = GROUND[k];
      return mix(a.y, b.y, clamp((x - a.x) / max(b.x - a.x, 0.001), 0.0, 1.0));
    }
  }
  return 0.0;
}
/** A mountain ridge: its height above the road at x. */
fn ridge(x: f32, seed: f32, wide: f32, tall: f32) -> f32 {
  let p = x / wide;
  return tall * (0.62 * noise(vec2f(p, seed)) + 0.26 * noise(vec2f(p * 2.7, seed + 3.0)) + 0.12 * noise(vec2f(p * 7.0, seed + 7.0)));
}
/** A crest of bare rock: sharp peaks and, at every smaller size, sharp ribs. 0 to 1. */
fn crest(x: f32, seed: f32) -> f32 {
  var sum = 0.0;
  var share = 0.55;
  var at = x;
  for (var k = 0; k < 6; k++) {
    let v = 1.0 - abs(2.0 * noise(vec2f(at, seed + f32(k) * 7.0)) - 1.0);
    sum += share * v;
    at = at * 2.17 + 3.1;
    share *= 0.46;
  }
  return sum;
}
/** How far the tips of a wood's spruces stand up at x: one in every `apart` metres, none like the next. */
fn tips(x: f32, seed: f32, apart: f32, tall: f32) -> f32 {
  let k = floor(x / apart);
  var top = 0.0;
  for (var d = -2.0; d < 3.0; d += 1.0) {
    let own = hash(vec2f(k + d, seed));
    let middle = (k + d + 0.15 + 0.7 * hash(vec2f(k + d, seed + 1.0))) * apart;
    let high = tall * (0.35 + 0.65 * own * own);
    let away = abs(x - middle) / (0.34 * high + 0.05);
    top = max(top, high * (1.0 - away) * (1.0 + 0.14 * sin(away * 17.0 + 6.0 * own)));
  }
  return top;
}
/** From the near side of the bridge and its road to the far one, as the picture shows them. */
const beyond = vec2f(0.55, 0.42);
const haze = vec3f(0.80, 0.84, 0.86);
/** The air between the woods: greyer than that before the mountains. */
const woodHaze = vec3f(0.71, 0.74, 0.76);
/** The sky and its drifting clouds, all of the backdrop that moves. */
fn sky(world: vec2f) -> vec3f {
  let h = clamp((world.y + 6.0) / 30.0, 0.0, 1.0);
  var c = mix(vec3f(0.93, 0.87, 0.78), vec3f(0.62, 0.76, 0.86), smoothstep(0.0, 0.5, h));
  c = mix(c, vec3f(0.33, 0.54, 0.74), smoothstep(0.35, 1.0, h));
  let cloud = noise(world * vec2f(0.05, 0.16) + vec2f(view.time * 0.006, 4.0)) * 0.6 + noise(world * vec2f(0.13, 0.4) + 9.0) * 0.3 + noise(world * vec2f(0.4, 0.9)) * 0.1;
  c = mix(c, vec3f(0.97, 0.95, 0.92), 0.65 * smoothstep(0.52, 0.8, cloud) * smoothstep(0.05, 0.4, h));
  return c;
}
/** The mountains and the woods in front of the sky, premultiplied, and in alpha the share of the sky that shows. */
fn behind(world: vec2f) -> vec4f {
  var c = vec4f(0.0, 0.0, 0.0, 1.0);
  let soft = 1.5 * pixel();
  // Two ranges, the farther one paler. The sun stands to the left: slopes that fall towards it are lit.
  for (var k = 0; k < 2; k++) {
    let near = f32(k);
    let wide = 19.0 - 6.0 * near;
    let seed = 2.0 + 37.0 * near;
    let base = 1.2 - 3.4 * near;
    let tall = 9.0 - 2.6 * near;
    let top = base + tall * crest(world.x / wide, seed);
    if (world.y > top + soft) { continue; }
    let below = top - world.y;
    // Ribs run down from the crest, bending as they go.
    let rib = world.x + 0.55 * below + 1.4 * noise(world * vec2f(0.35, 0.5) + 11.0 * near);
    let face = crest((rib + 0.35) / (0.28 * wide), seed + 50.0) - crest((rib - 0.35) / (0.28 * wide), seed + 50.0);
    let lit = smoothstep(-0.14, 0.14, face);
    var stone = mix(vec3f(0.27, 0.33, 0.41), vec3f(0.55, 0.55, 0.55), lit) * (0.90 + 0.2 * noise(world * vec2f(2.6, 3.4)));
    // Snow lies in the gullies of the high ground, thinning downwards.
    let gully = noise(vec2f(rib * 1.9, world.y * 0.35 + 9.0)) * 0.65 + noise(vec2f(rib * 5.5, world.y * 1.3)) * 0.35;
    let snow = smoothstep(0.50, 0.62, gully + 0.085 * (world.y - 5.6) - 0.06 * below) * (1.0 - near);
    stone = mix(stone, mix(vec3f(0.68, 0.75, 0.85), vec3f(0.97, 0.96, 0.93), lit), snow);
    let veil = 0.60 - 0.22 * near + 0.25 * smoothstep(1.0, 5.0, below);
    c = mix(c, vec4f(mix(stone, haze, min(veil, 0.86)), 0.0), smoothstep(-soft, soft, below));
  }
  // Spruce woods up the far side of the valley: each row paler with its distance, and calm in itself.
  for (var row = 0; row < 3; row++) {
    let depth = f32(row);
    let apart = 0.34 + 0.11 * depth;
    let x = world.x + 23.0 * depth;
    let hill = -1.0 - 2.5 * depth + (3.0 - 0.5 * depth) * (noise(vec2f(x / (10.0 - depth), 13.0 + depth)) - 0.4);
    let tall = 0.60 + 0.30 * depth;
    if (world.y > hill + tall) { continue; }
    let cover = smoothstep(-soft, soft, hill + tips(x, 11.0 + 6.0 * depth, apart, tall) - world.y);
    let away = 0.62 - 0.17 * depth;
    // Mist lies at the foot of each row, evenly.
    let mist = 0.22 * smoothstep(0.2, 2.4, hill - world.y);
    c = mix(c, vec4f(mix(vec3f(0.15, 0.23, 0.18), woodHaze, away + mist), 0.0), cover);
  }
  // The river's far side: a meadow slope with spruces that stand one by one, and a bank of gravel at the water.
  let shore = WATER + 0.45 + 0.20 * noise(vec2f(world.x * 0.45, 61.0));
  let meadow = shore + 1.3 + 1.5 * noise(vec2f(world.x / 7.0, 67.0)) + 0.014 * (world.x - 16.0) * (world.x - 16.0);
  if (world.y < meadow + soft) {
    var grass = mix(vec3f(0.33, 0.39, 0.25), vec3f(0.44, 0.45, 0.30), noise(world * vec2f(0.7, 2.2)));
    grass *= 0.92 + 0.14 * noise(world * vec2f(5.0, 9.0));
    c = mix(c, vec4f(mix(grass, woodHaze, 0.16), 0.0), smoothstep(-soft, soft, meadow - world.y));
  }
  let k = floor(world.x / 1.15);
  for (var d = -2.0; d < 3.0; d += 1.0) {
    let id = k + d;
    if (hash(vec2f(id, 71.0)) < 0.24) { continue; }
    let middle = (id + 0.2 + 0.6 * hash(vec2f(id, 72.0))) * 1.15;
    let high = 2.0 + 2.6 * hash(vec2f(id, 73.0));
    let foot = shore + 0.35 + 0.9 * hash(vec2f(id, 74.0));
    let up = (world.y - foot) / high;
    if (up < -0.06 || up > 1.0) { continue; }
    let aside = world.x - middle;
    // Boughs in tiers, each reaching further than the one above.
    let tier = fract(up * (6.0 + high) + hash(vec2f(id, 75.0)));
    let reach = select(0.21 * high * (1.0 - up) * (1.0 - 0.34 * tier) + 0.015, 0.06, up < 0.07);
    let cover = smoothstep(-soft, soft, reach - abs(aside));
    let sun = smoothstep(0.35, -0.55, aside / max(reach, 0.05));
    let needles = mix(vec3f(0.07, 0.13, 0.10), vec3f(0.22, 0.31, 0.19), sun) * (0.86 + 0.24 * smoothstep(0.9, 0.2, tier));
    c = mix(c, vec4f(mix(select(needles, vec3f(0.16, 0.12, 0.09), up < 0.07), woodHaze, 0.07), 0.0), cover);
  }
  if (world.y < shore + soft) {
    let stone = hash(floor(world * vec2f(5.0, 9.0) + noise(world * 3.0)));
    let gravel = mix(vec3f(0.52, 0.50, 0.45), vec3f(0.73, 0.70, 0.63), stone) * mix(0.72, 1.0, smoothstep(WATER, WATER + 0.3, world.y));
    c = mix(c, vec4f(mix(gravel, woodHaze, 0.10), 0.0), smoothstep(-soft, soft, shore - world.y));
  }
  return c;
}
/** The valley's wall: beds of stone that dip a little, broken by upright joints, their ledges lit from above. */
fn rock(world: vec2f, deep: f32) -> vec3f {
  let warp = noise(world * 0.28) * 2.6 + noise(world * 0.9) * 0.7 + noise(world * 3.1) * 0.16;
  let bed = 0.72 * (world.y + 0.14 * world.x + warp);
  let k = floor(bed);
  let up = fract(bed);
  let along = world.x / (1.4 + 2.6 * hash(vec2f(k, 7.0))) + 0.35 * noise(world * vec2f(0.6, 1.4)) + 11.0 * hash(vec2f(k, 3.0)) + 0.12 * up;
  let block = vec2f(floor(along), k);
  var c = mix(vec3f(0.36, 0.34, 0.32), vec3f(0.50, 0.46, 0.40), 0.6 * hash(vec2f(k, 5.0)) + 0.4 * hash(block));
  // Weathered faces, streaks where water runs down, grain.
  c *= 0.80 + 0.28 * noise(world * vec2f(1.1, 2.3) + block) + 0.12 * noise(world * 6.0) + 0.10 * noise(world * 17.0);
  c *= 1.0 - 0.14 * smoothstep(0.55, 0.85, noise(world * vec2f(2.6, 0.22)));
  c *= 1.0 + 0.20 * smoothstep(0.80, 0.97, up) - 0.34 * smoothstep(0.20, 0.0, up) * (0.4 + 0.6 * noise(world * vec2f(1.7, 1.0)));
  let split = min(fract(along), 1.0 - fract(along)) * 2.0;
  c *= 1.0 - 0.28 * smoothstep(0.07, 0.0, split) * step(0.35, hash(block + 9.0));
  return c * mix(1.0, 0.5, smoothstep(0.0, 9.0, deep));
}
/** The road's surface, `up` from its near side to its far one: a kerb, asphalt, and a line of dashes. */
fn roadway(up: f32, along: f32) -> vec3f {
  var c = vec3f(0.27, 0.275, 0.285) * (0.92 + 0.16 * noise(vec2f(along * 9.0, up * 9.0)));
  c = mix(c, vec3f(0.80, 0.80, 0.76), step(abs(up - 0.5), 0.05) * step(fract(along / 2.0), 0.5));
  return mix(c, vec3f(0.55, 0.55, 0.53), step(0.41, abs(up - 0.5)));
}
/** All that stands still, in the form of `behind`. */
fn still(p: vec2f) -> vec4f {
  // The road's surface shows as a band up to its far side.
  let up = clamp(p.y / beyond.y, 0.0, 1.0);
  let past = max(up * beyond.x - p.x, p.x - SPAN - up * beyond.x); // metres into the bank
  let top = ground(p.x);
  if (past <= 0.0 && (p.y > top + 0.2 || p.y > 0.0)) { return behind(p); }
  if (past > 0.0 && p.y > 1.8) { return behind(p); }
  var c: vec3f;
  if (past > 0.0) {
    // The bank: road on gravel, grass beside it, rock below, and the concrete the bridge rests on.
    c = rock(p, min(-p.y, length(vec2f(past, max(0.0, -7.0 - p.y)))));
    let wall = step(past, 1.5 - 0.5 * smoothstep(-6.6, -6.4, p.y)) * step(-7.4, p.y);
    let form = min(abs(fract(p.y / 1.5) - 0.5), 0.5) * 1.5;
    let concrete = vec3f(0.62, 0.61, 0.58) * (0.86 + 0.16 * noise(p * vec2f(5.0, 1.2)) + 0.05 * noise(p * 14.0)) * (0.82 + 0.18 * smoothstep(0.0, 0.05, form));
    c = mix(c, concrete * mix(0.8, 1.0, smoothstep(1.5, 0.0, past)), wall);
    let earth = -p.y - 0.35 - 0.35 * noise(vec2f(p.x * 1.3, 2.0));
    c = mix(mix(vec3f(0.34, 0.27, 0.20), c, smoothstep(0.0, 0.5, earth)), c, wall);
    c = mix(vec3f(0.22, 0.225, 0.235) * (0.9 + 0.2 * noise(p * 22.0)), c, smoothstep(0.3, 0.33, -p.y));
    c += vec3f(0.16, 0.15, 0.13) * smoothstep(0.07, 0.0, -p.y);
    if (p.y > 0.0) {
      c = roadway(up, p.x - up * beyond.x);
      let h = p.y - beyond.y;
      if (h > 0.0) {
        // A crash barrier along its far side.
        var open = behind(p);
        let post = step(abs(fract(past / 2.0) - 0.5) * 2.0, 0.05) * step(h, 0.75) * step(0.4, past);
        let rail = step(abs(h - 0.62), 0.13) * step(0.4, past);
        open = mix(open, vec4f(0.42, 0.45, 0.47, 0.0), post);
        open = mix(open, vec4f(mix(vec3f(0.50, 0.54, 0.57), vec3f(0.80, 0.82, 0.82), smoothstep(0.0, 0.09, abs(h - 0.60))), 0.0), rail);
        let grass = 0.10 + 0.28 * noise(vec2f(p.x * 6.0, 1.0)) * noise(vec2f(p.x * 1.1, 8.0));
        return mix(open, vec4f(vec3f(0.30, 0.42, 0.22) * (0.8 + 0.5 * h), 0.0), step(h, grass) * step(1.0, past));
      }
    }
  } else {
    let slope = (ground(min(p.x + 0.1, SPAN - 0.01)) - ground(max(p.x - 0.1, 0.01))) / 0.2;
    let deep = (top - p.y) / sqrt(1.0 + slope * slope);
    c = rock(p, top - p.y);
    let moss = smoothstep(0.45, 0.0, deep - 0.3 * noise(p * 2.0)) * smoothstep(WATER, WATER + 0.8, p.y);
    c = mix(c, vec3f(0.33, 0.41, 0.22) * (0.8 + 0.4 * noise(p * 9.0)), moss);
    return mix(behind(p), vec4f(c, 0.0), smoothstep(-pixel(), pixel(), deep));
  }
  return vec4f(c, 0.0);
}
@fragment fn land_fragment(in: Sheet) -> @location(0) vec4f { return still(in.world); }
/** The kept land, with the sky where it shows. */
@fragment fn sheet_fragment(in: Sheet) -> @location(0) vec4f {
  let land = textureLoad(kept, vec2i(in.at.xy), 0);
  var c = land.rgb;
  if (land.a > 0.0) { c += land.a * sky(in.world); }
  return vec4f(light_of(c), 1.0);
}

@vertex fn water_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let world = vec2f(select(3.0, 29.5, (k & 1u) == 1u), select(-14.0, WATER + 1.3, k > 1u));
  return Sheet(placed(world), world);
}
@fragment fn water_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  let t = view.time;
  let column = clamp((p.x - RIVER.x) / (RIVER.y - RIVER.x), 0.0, 1.0) * f32(RIVER_COLUMNS - 1);
  let k = i32(column);
  let wave = mix(surface[k], surface[min(k + 1, RIVER_COLUMNS - 1)], fract(column));
  let top = WATER + wave + 0.05 * sin(p.x * 1.9 - t * 1.7) + 0.035 * sin(p.x * 4.3 - t * 2.9) + 0.02 * sin(p.x * 9.1 + t * 2.2);
  let deep = top - p.y;
  let bed = p.y - ground(p.x);
  let cover = smoothstep(-pixel(), pixel(), deep) * smoothstep(-pixel(), pixel(), bed);
  if (cover <= 0.0) { discard; }
  let stream = noise(vec2f(p.x * 0.8 - t * 0.9, deep * 5.0)) * 0.6 + noise(vec2f(p.x * 2.3 - t * 1.6, deep * 9.0)) * 0.4;
  var c = mix(vec3f(0.33, 0.55, 0.57), vec3f(0.07, 0.24, 0.30), smoothstep(0.0, 2.2, deep));
  c += 0.10 * (stream - 0.5) * exp(-deep * 0.8);
  let foam = smoothstep(0.10, 0.02, deep) + 0.6 * smoothstep(0.62, 0.8, stream) * exp(-deep * 5.0);
  c = mix(c, vec3f(0.86, 0.93, 0.94), clamp(foam, 0.0, 0.85));
  c = mix(c, vec3f(0.86, 0.93, 0.94), 0.7 * smoothstep(0.08, 0.5, abs(wave)) * exp(-deep * 1.6));
  let alpha = cover * clamp(0.62 + 0.14 * deep + 0.3 * foam, 0.0, 0.92);
  return vec4f(light_of(c) * alpha, alpha);
}

/**
 * What the load does to steel: pushed it turns orange, pulled blue. Up to half its limit it only takes on the hue; then
 * the hue grows full, and over the last fifth it turns to white heat that beats.
 */
fn loaded(steel: vec3f, share: f32) -> vec3f {
  let much = abs(share);
  let hue = select(vec3f(0.95, 0.36, 0.05), vec3f(0.06, 0.42, 1.0), share > 0.0);
  let light = select(vec3f(1.0, 0.93, 0.55), vec3f(0.75, 1.0, 1.0), share > 0.0);
  let shade = 0.55 + 1.1 * dot(steel, vec3f(0.333));
  let c = mix(steel, hue * shade, 0.5 * pow(clamp(much / 0.5, 0.0, 1.0), 0.8) + 0.5 * smoothstep(0.5, 0.8, much));
  return mix(c, light, smoothstep(0.8, 0.98, much) * (0.62 + 0.38 * beat()));
}
fn beat() -> f32 { return 0.5 + 0.5 * sin(view.time * 14.0); }
/** How far a piece has come towards its end, with its bend; only the last quarter counts. */
fn alarm(state: vec4f) -> f32 { return smoothstep(0.75, 1.0, abs(state.x) + 0.6 * max(abs(state.y), abs(state.z))); }

struct Beam {
  @builtin(position) at: vec4f,
  @location(0) across: f32, // metres left of its middle line
  @location(1) along: f32, // metres from its beam's start
  @location(2) t: f32,
  @location(3) @interpolate(flat) state: vec4f,
  @location(4) @interpolate(flat) place: vec4f,
  @location(5) @interpolate(flat) back: f32,
  @location(6) lean: vec2f,
}
/** A place on a piece and its direction there: a cubic through both ends with the beam's directions. */
fn course(piece: Piece, t: f32) -> vec4f {
  let a = piece.ends.xy;
  let b = piece.ends.zw;
  let size = distance(a, b);
  let u = piece.ways.xy * size;
  let w = piece.ways.zw * size;
  return vec4f(a * (1.0 + 2.0 * t) * (1.0 - t) * (1.0 - t) + b * t * t * (3.0 - 2.0 * t) + u * t * (1.0 - t) * (1.0 - t) - w * t * t * (1.0 - t),
    normalize((b - a) * 6.0 * t * (1.0 - t) + u * (1.0 - t) * (1.0 - 3.0 * t) + w * t * (3.0 * t - 2.0)));
}
fn strip(k: u32, i: u32, back: f32) -> Beam {
  let piece = pieces[i];
  let half = select(BEAM_HALF, ROAD_HALF, piece.state.w > 0.5);
  let t = f32(k >> 1u) / 8.0;
  let side = f32(k & 1u) * 2.0 - 1.0;
  let line = course(piece, t);
  let mid = line.xy;
  let way = line.zw;
  let left = vec2f(-way.y, way.x);
  // Room for the glow round a beam that is about to go.
  let reach = half + 1.5 * pixel() + 0.45 * step(0.001, alarm(piece.state));
  // The road's surface is the line of its joints.
  let world = mid + left * (side * reach - select(0.0, half, piece.state.w > 0.5));
  var out: Beam;
  out.at = placed(world + back * beyond);
  if (back > 0.5 && piece.state.w > 0.5) { out.at = vec4f(2.0, 2.0, 0.0, 1.0); }
  out.across = side * reach;
  out.along = piece.place.x + t * piece.place.y;
  out.t = t;
  out.state = piece.state;
  out.place = piece.place;
  out.back = back;
  out.lean = left;
  return out;
}
@vertex fn beam_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Beam { return strip(k, i, 0.0); }
@vertex fn back_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Beam { return strip(k, i, 1.0); }
/** Steel as a clear model of itself. A beam is about to break at a load of 6, where the colours have gone round 2.4 times. */
fn seen_through(c: vec3f, load: f32, step: f32) -> vec3f {
  let rounds = rounds_at(6.0 * load);
  return pow(vec3f(0.10, 0.12, 0.15) + 0.22 * dot(c, vec3f(0.333)) + 0.85 * fringes(rounds, min(6.0 * step, 4.0)), vec3f(2.2));
}
@fragment fn beam_fragment(in: Beam) -> @location(0) vec4f {
  let road = in.state.w > 0.5;
  let half = select(BEAM_HALF, ROAD_HALF, road);
  let v = in.across / half;
  var cover = clamp((half - abs(in.across)) / pixel() + 0.5, 0.0, 1.0);
  // A torn end is ragged.
  let rag = 0.10 + 0.16 * noise(vec2f(in.across * 26.0, in.place.x * 7.0));
  if ((i32(in.place.w) & 1) == 1) { cover *= smoothstep(0.0, 0.03, in.t * in.place.y - rag); }
  if ((i32(in.place.w) & 2) == 2) { cover *= smoothstep(0.0, 0.03, (1.0 - in.t) * in.place.y - rag); }
  let bend = mix(in.state.y, in.state.z, in.t);
  // The side of a bend that is longer is pulled, the other pushed.
  let share = clamp(in.state.x, -1.3, 1.3) - bend * v;
  let change = fwidth(share);
  let through = view.look.x > 0.0;
  let sun = 0.5 + 0.5 * dot(in.lean, normalize(vec2f(-0.4, 1.0)));
  var c: vec3f;
  if (road) {
    // Asphalt on a steel girder.
    let girder = vec3f(0.33, 0.36, 0.39) * select(1.0, 1.25, v < -0.72) * (0.8 + 0.2 * step(0.06, abs(fract(in.along / 1.0) - 0.5) * 2.0));
    c = select(loaded(girder, share), girder, through);
    c = mix(c, vec3f(0.21, 0.215, 0.225) * (0.9 + 0.2 * noise(vec2f(in.along, in.across) * 25.0)), step(0.28, v));
    c += vec3f(0.22, 0.21, 0.19) * smoothstep(0.78, 1.0, v);
  } else {
    // An I-beam: bright flange towards the sun, web in its shade, rivets along the flanges.
    let flange = smoothstep(0.58, 0.64, abs(v));
    let lit = select(1.0 - sun, sun, v > 0.0);
    var steel = mix(vec3f(0.30, 0.33, 0.36), vec3f(0.36, 0.39, 0.42) + 0.30 * lit, flange);
    steel *= 0.92 + 0.12 * noise(vec2f(in.along * 5.0, in.across * 18.0));
    steel *= 1.0 - 0.35 * smoothstep(0.12, 0.0, abs(abs(v) - 0.58));
    let rivet = length(vec2f((fract(in.along / 0.4) - 0.5) * 0.4, (abs(v) - 0.81) * half));
    steel += 0.13 * smoothstep(0.032, 0.018, rivet);
    c = select(loaded(steel, share), steel, through);
    // Arrows in the web: towards each other where the beam is pushed, apart where it is pulled.
    let pushed = in.state.x < 0.0;
    let right = (in.along < 0.5 * in.place.z) == pushed;
    let along = select(-in.along, in.along, right);
    let arrow = abs(fract((along + abs(in.across) * 1.1 - view.time * 0.35) / 0.8) - 0.5);
    c = mix(c, vec3f(1.0), select(0.6, 0.0, through) * smoothstep(0.14, 0.10, arrow) * step(abs(v), 0.5) * smoothstep(0.12, 0.35, abs(in.state.x)));
  }
  c = mix(c, haze * 0.62, 0.42 * in.back) * (1.0 - 0.15 * in.back);
  let warm = select(vec3f(1.0, 0.62, 0.12), vec3f(0.25, 0.75, 1.0), in.state.x > 0.0);
  let away = max(0.0, abs(in.across) - half) / 0.45;
  let glow = 0.75 * alarm(in.state) * (0.6 + 0.4 * beat()) * (1.0 - in.back) * pow(max(0.0, 1.0 - away), 2.0) * (1.0 - cover);
  if (through) {
    let shown = select(seen_through(c, abs(share), change), light_of(c), road && v > 0.28);
    let dim = select(1.0, 0.25, in.back > 0.5);
    return vec4f(shown * dim * cover, cover);
  }
  return vec4f(light_of(c) * cover + light_of(warm) * glow, cover + 0.6 * glow);
}

struct Plate { @builtin(position) at: vec4f, @location(0) local: vec2f, @location(1) @interpolate(flat) held: f32, @location(2) @interpolate(flat) beams: f32, }
@vertex fn joint_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Plate {
  let local = (vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0) * 0.5;
  return Plate(placed(joints[i].at + local), local, joints[i].held, joints[i].beams);
}
@vertex fn far_joint_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Plate {
  let local = (vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0) * 0.5;
  return Plate(placed(joints[i].at + local + beyond), local, joints[i].held, 0.0);
}
struct Deck { @builtin(position) at: vec4f, @location(0) up: f32, @location(1) along: f32, }
/** The road's surface between its two sides. */
@vertex fn deck_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Deck {
  let piece = pieces[i];
  let t = f32(k >> 1u) / 8.0;
  let up = f32(k & 1u);
  if (piece.state.w < 0.5) { return Deck(vec4f(2.0, 2.0, 0.0, 1.0), 0.0, 0.0); }
  return Deck(placed(course(piece, t).xy + up * beyond), up, piece.ends.x + t * piece.place.y);
}
@fragment fn deck_fragment(in: Deck) -> @location(0) vec4f { return vec4f(light_of(roadway(in.up, in.along)), 1.0); }

struct Spray { @builtin(position) at: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) left: f32, @location(2) @interpolate(flat) mist: f32, }
@vertex fn drop_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Spray {
  let drop = drops[i];
  let q = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  let speed = length(drop.speed);
  let way = select(vec2f(1.0, 0.0), drop.speed / max(speed, 0.001), speed > 0.1);
  // A drop draws out along its way; mist spreads as it thins.
  let size = max(drop.size, pixel()) * select(1.0, 1.0 + 1.4 * (1.0 - drop.left), drop.mist > 0.5);
  let long = select(1.0 + 0.16 * speed, 1.0, drop.mist > 0.5);
  return Spray(placed(drop.at + way * q.x * size * long + vec2f(-way.y, way.x) * q.y * size), q, drop.left, drop.mist);
}
@fragment fn drop_fragment(in: Spray) -> @location(0) vec4f {
  let r = dot(in.q, in.q);
  if (r > 1.0) { discard; }
  let alpha = select(0.9 * smoothstep(1.0, 0.4, r), 0.26 * in.left * (1.0 - r) * (1.0 - r), in.mist > 0.5);
  return vec4f(light_of(mix(vec3f(0.80, 0.91, 0.94), vec3f(1.0), 0.5 - 0.5 * in.q.y)) * alpha, alpha);
}
@fragment fn joint_fragment(in: Plate) -> @location(0) vec4f {
  // An eight-sided plate with a ring of bolts round the pin.
  let a = abs(in.local);
  let size = select(0.21, 0.33, in.beams > 1.5 || in.held > 0.5);
  let edge = size - max(max(a.x, a.y), (a.x + a.y) * 0.7071);
  let cover = clamp(edge / pixel() + 0.5, 0.0, 1.0);
  if (cover <= 0.0) { discard; }
  var c = vec3f(0.47, 0.50, 0.53) + 0.16 * (in.local.y - in.local.x) / size;
  if (in.held > 0.5) { c = vec3f(0.40, 0.36, 0.31) + 0.14 * (in.local.y - in.local.x) / size; }
  c *= 0.75 + 0.25 * smoothstep(0.0, 0.05, edge);
  let angle = atan2(in.local.y, in.local.x);
  let bolt = length(vec2f((fract(angle / 1.0472) - 0.5) * 1.0472 * 0.2, length(in.local) - 0.2));
  c = mix(c, vec3f(0.22, 0.24, 0.27), smoothstep(0.045, 0.03, bolt) * step(0.3, size));
  c = mix(c, vec3f(0.74, 0.77, 0.79), smoothstep(0.09, 0.07, length(in.local)));
  return vec4f(light_of(c) * cover, cover);
}

fn box(p: vec2f, low: vec2f, high: vec2f, round: f32) -> f32 {
  let d = abs(p - 0.5 * (low + high)) - 0.5 * (high - low) + round;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0) - round;
}
fn turned(p: vec2f, angle: f32) -> vec2f { let c = cos(angle); let s = sin(angle); return vec2f(c * p.x - s * p.y, s * p.x + c * p.y); }
@vertex fn truck_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let local = vec2f(select(-4.6, 4.6, (k & 1u) == 1u), select(-2.2, 3.4, k > 1u));
  return Sheet(placed(view.truck + 0.4 * beyond + turned(local, view.angle)), local);
}
/** Lays `paint` over what is there where `d` is negative. */
fn lay(under: vec4f, paint: vec3f, d: f32) -> vec4f { return mix(under, vec4f(paint, 1.0), clamp(0.5 - d / pixel(), 0.0, 1.0)); }
/** A heavy truck with its cab over the engine, 7.5 m long and 3.5 m high, steel coils on its bed. */
@fragment fn truck_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  var c = vec4f(0.0);
  let paint = vec3f(0.80, 0.81, 0.80);
  let dark = vec3f(0.11, 0.12, 0.13);
  // Coils in their cradles, strapped down: more and larger the heavier the truck.
  let coils = 1.0 + min(view.load, 3.0);
  let round = 0.62 + 0.04 * view.load;
  for (var k = 0.0; k < coils; k += 1.0) {
    let r = min(round, 2.45 / coils);
    let at = vec2f(-0.95 + (k - 0.5 * (coils - 1.0)) * 2.06 * r, 0.20 + r);
    let d = distance(p, at);
    let wound = 0.5 + 0.5 * sin(d * 85.0);
    var coil = vec3f(0.47, 0.50, 0.54) * (0.85 + 0.12 * wound) + 0.28 * dot((p - at) / r, vec2f(-0.5, 0.8));
    coil = mix(coil, vec3f(0.10, 0.11, 0.12), clamp(0.5 - (d - 0.30 * r) / pixel(), 0.0, 1.0));
    c = lay(c, coil, d - r);
    c = lay(c, vec3f(0.80, 0.62, 0.14), max(abs(abs(p.x - at.x) - 0.55 * r) - 0.022, max(0.12 - p.y, d - r - 0.012)));
    c = lay(c, vec3f(0.34, 0.24, 0.15), box(p, vec2f(at.x - 0.85 * r, 0.10), vec2f(at.x + 0.85 * r, 0.26), 0.04));
  }
  // Frame, tank, guard and the bed with its headboard.
  c = lay(c, dark, box(p, vec2f(-3.5, -0.52), vec2f(3.4, -0.12), 0.03));
  c = lay(c, vec3f(0.55, 0.58, 0.61) * (0.75 + 0.6 * smoothstep(-0.8, -0.3, p.y)), box(p, vec2f(0.25, -0.82), vec2f(1.25, -0.30), 0.17));
  c = lay(c, dark, min(box(p, vec2f(0.45, -0.82), vec2f(0.50, -0.30), 0.0), box(p, vec2f(1.0, -0.82), vec2f(1.05, -0.30), 0.0)));
  c = lay(c, vec3f(0.50, 0.53, 0.56), box(p, vec2f(-0.85, -0.70), vec2f(0.12, -0.61), 0.02));
  c = lay(c, vec3f(0.40, 0.43, 0.46) * (0.9 + 0.2 * step(0.06, abs(fract(p.x / 0.62) - 0.5))), box(p, vec2f(-3.72, -0.14), vec2f(1.62, 0.13), 0.015));
  c = lay(c, vec3f(0.66, 0.69, 0.71), box(p, vec2f(-3.72, 0.08), vec2f(1.62, 0.13), 0.0));
  c = lay(c, vec3f(0.34, 0.37, 0.40), box(p, vec2f(1.46, 0.0), vec2f(1.62, 1.15), 0.02));
  c = lay(c, vec3f(0.70, 0.12, 0.08), box(p, vec2f(-3.73, -0.40), vec2f(-3.60, -0.20), 0.02));
  // The cab: its front leans back above the waist.
  let lean = dot(p - vec2f(3.76, 0.75), normalize(vec2f(1.0, 0.16)));
  let cab = max(box(p, vec2f(1.80, -0.55), vec2f(3.76, 2.05), 0.20), lean);
  var body = paint * (0.74 + 0.28 * smoothstep(-0.5, 2.0, p.y));
  body = mix(body, paint * 1.08, smoothstep(0.035, 0.0, abs(p.y - 0.50)));
  c = lay(c, body, cab);
  c = lay(c, vec3f(0.16, 0.33, 0.55), max(cab, box(p, vec2f(1.80, 0.18), vec2f(3.80, 0.40), 0.0)));
  // Wind deflector over the roof.
  c = lay(c, paint * 0.9, max(box(p, vec2f(1.90, 1.95), vec2f(3.25, 2.30), 0.05), dot(p - vec2f(2.45, 2.30), normalize(vec2f(0.4, 1.0)))));
  // Door seam, its window, the windscreen at the edge and the handle.
  c = lay(c, paint * 0.45, abs(box(p, vec2f(2.45, -0.30), vec2f(3.40, 1.78), 0.10)) - 0.008);
  let sheen = smoothstep(0.35, 0.65, fract(p.x * 0.55 - p.y * 0.40));
  let glass = mix(vec3f(0.13, 0.19, 0.25), vec3f(0.47, 0.60, 0.70), 0.7 * sheen);
  c = lay(c, glass, box(p, vec2f(2.56, 0.88), vec2f(3.30, 1.68), 0.10));
  c = lay(c, glass, max(cab + 0.05, box(p, vec2f(3.48, 0.82), vec2f(3.90, 1.76), 0.03)));
  c = lay(c, dark, box(p, vec2f(2.55, 0.62), vec2f(2.82, 0.68), 0.02));
  // Mirror on its arm, steps under the door, bumper and lamps.
  c = lay(c, dark, min(box(p, vec2f(3.55, 1.55), vec2f(3.98, 1.60), 0.01), box(p, vec2f(3.90, 0.95), vec2f(4.02, 1.62), 0.04)));
  c = lay(c, vec3f(0.24, 0.26, 0.28), box(p, vec2f(3.05, -0.86), vec2f(3.80, -0.42), 0.06));
  c = lay(c, vec3f(1.0, 0.95, 0.78), box(p, vec2f(3.64, -0.70), vec2f(3.78, -0.56), 0.03));
  c = lay(c, vec3f(0.93, 0.55, 0.10), box(p, vec2f(3.66, -0.52), vec2f(3.77, -0.46), 0.01));
  c = lay(c, vec3f(0.45, 0.48, 0.51), min(box(p, vec2f(1.92, -0.82), vec2f(2.02, -0.55), 0.0), box(p, vec2f(1.78, -0.86), vec2f(2.16, -0.80), 0.01)));
  // Wheels hang where their springs let them, under their mudguards.
  for (var k = 0; k < 3; k++) {
    let hub = turned(select(select(view.wheel_c, view.wheel_b, k == 1), view.wheel_a, k == 0) - view.truck, -view.angle);
    let away = p - hub;
    let d = length(away);
    c = lay(c, vec3f(0.06, 0.06, 0.07), max(d - WHEEL - 0.11, hub.y - p.y - 0.12));
    c = lay(c, dark * 1.6, max(abs(d - WHEEL - 0.13) - 0.03, hub.y - p.y + 0.02));
    let turn = atan2(away.y, away.x) + view.rolled + view.angle;
    var tyre = vec3f(0.085, 0.085, 0.09) + 0.045 * smoothstep(0.36, 0.42, d);
    var rim = vec3f(0.66, 0.68, 0.70) * (0.82 + 0.4 * away.y);
    let holes = length(vec2f((fract(turn / 0.7854) - 0.5) * 0.7854 * 0.19, d - 0.19));
    rim = mix(rim, vec3f(0.12, 0.12, 0.13), clamp(0.5 - (holes - 0.040) / pixel(), 0.0, 1.0));
    rim = mix(rim, rim * 0.6, smoothstep(0.015, 0.0, abs(d - 0.27)));
    rim = mix(rim, vec3f(0.35, 0.37, 0.39), clamp(0.5 - (d - 0.09) / pixel(), 0.0, 1.0));
    tyre = mix(tyre, rim, clamp(0.5 - (d - 0.31) / pixel(), 0.0, 1.0));
    c = lay(c, tyre, d - WHEEL);
  }
  return vec4f(light_of(c.rgb) * c.a, c.a);
}
