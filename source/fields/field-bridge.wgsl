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
/** A row of firs on a ridge: how much of the place it covers, and how light it is there. */
fn firs(world: vec2f, seed: f32, wide: f32, tall: f32, slope: vec3f) -> vec2f {
  let k = floor(world.x / wide);
  let u = fract(world.x / wide) - 0.5;
  let high = tall * (0.6 + 0.4 * hash(vec2f(k, seed)));
  let hill = world.y + 8.0;
  let left = ridge((k + 0.2) * wide + slope.x, seed, slope.y, slope.z);
  let right = ridge((k + 0.8) * wide + slope.x, seed, slope.y, slope.z);
  let ground = smoothstep(pixel(), -pixel(), hill - ridge(world.x + slope.x, seed, slope.y, slope.z));
  // Each stands where the hill is lowest under it, so that no foot hangs in the air.
  let up = (hill - min(left, right) + 0.1 * high) / high;
  if (up < 0.0 || up > 1.0) { return vec2f(ground, 0.35); }
  // Boughs in five tiers, each wider at its foot, and the sun on their left.
  let tier = fract(up * 5.0);
  let reach = (1.0 - up) * 0.62 * (1.0 - 0.38 * tier);
  let tree = smoothstep(-1.0, 1.0, (reach - abs(u)) * wide / pixel());
  // Its foot fades into the hill.
  let light = mix(0.35, 0.45 + 0.3 * smoothstep(0.1, -0.2, u) - 0.22 * smoothstep(0.75, 1.0, tier), smoothstep(0.0, 0.3, up));
  return vec2f(max(tree, ground), mix(0.35, light, tree));
}
/** From the near side of the bridge and its road to the far one, as the picture shows them. */
const beyond = vec2f(0.55, 0.42);
const haze = vec3f(0.80, 0.84, 0.86);
/** The sky and its drifting clouds, all of the backdrop that moves. */
fn sky(world: vec2f) -> vec3f {
  let h = clamp((world.y + 6.0) / 30.0, 0.0, 1.0);
  var c = mix(vec3f(0.93, 0.87, 0.78), vec3f(0.62, 0.76, 0.86), smoothstep(0.0, 0.5, h));
  c = mix(c, vec3f(0.33, 0.54, 0.74), smoothstep(0.35, 1.0, h));
  let cloud = noise(world * vec2f(0.05, 0.16) + vec2f(view.time * 0.006, 4.0)) * 0.6 + noise(world * vec2f(0.13, 0.4) + 9.0) * 0.3 + noise(world * vec2f(0.4, 0.9)) * 0.1;
  c = mix(c, vec3f(0.97, 0.95, 0.92), 0.65 * smoothstep(0.52, 0.8, cloud) * smoothstep(0.05, 0.4, h));
  return c;
}
/** The mountains and the firs in front of the sky, premultiplied, and in alpha the share of the sky that shows. */
fn behind(world: vec2f) -> vec4f {
  var c = vec4f(0.0, 0.0, 0.0, 1.0);
  let soft = 2.0 * pixel();
  let far = ridge(world.x, 2.0, 17.0, 17.0) - 1.0;
  // One line of snow along the range, lower in its gullies, so that no patch floats free of it.
  let gully = noise(vec2f(world.x * 0.55, 31.0)) * 2.4 + noise(vec2f(world.x * 1.7, 32.0)) * 1.1 + noise(vec2f(world.x * 5.0, 33.0)) * 0.4;
  let snow = smoothstep(-0.12, 0.12, world.y - 5.2 - gully);
  // Faces in the sun and in the shade, either side of ribs that run down from the peaks.
  let rib = world.x + 1.6 * noise(vec2f(world.x * 0.25, 51.0 + world.y * 0.22)) + 0.5 * noise(world * vec2f(0.9, 0.7) + 70.0);
  let face = smoothstep(0.25, 0.75, 0.75 * noise(vec2f(rib * 0.42, 41.0)) + 0.25 * noise(vec2f(rib * 1.5, 43.0)));
  let stone = mix(mix(vec3f(0.53, 0.62, 0.70), vec3f(0.57, 0.66, 0.73), face), mix(vec3f(0.87, 0.90, 0.94), vec3f(0.96, 0.96, 0.96), face), snow);
  c = mix(c, vec4f(mix(haze, stone, 0.45 + 0.45 * smoothstep(-4.0, 8.0, world.y)), 0.0), smoothstep(-soft, soft, far - world.y));
  if (world.y < 4.0) {
    // Rows of firs down to the river, darker the nearer they stand, with mist between them.
    for (var row = 0; row < 4; row++) {
      let depth = f32(row);
      let trees = firs(world + vec2f(0.0, 1.9 * depth - 3.2), 11.0 + 6.0 * depth, 0.7 + 0.3 * depth, 1.5 + 0.7 * depth, vec3f(40.0 + 23.0 * depth, 13.0 - 1.5 * depth, 7.0));
      let green = mix(vec3f(0.47, 0.60, 0.60), vec3f(0.15, 0.27, 0.22), (depth + 0.5) / 4.0) * (0.72 + 0.7 * trees.y);
      let mist = 0.55 * smoothstep(2.0 - 1.9 * depth, -5.5 - 1.9 * depth, world.y);
      c = mix(c, vec4f(mix(green, vec3f(0.66, 0.74, 0.74), mist), 0.0), trees.x);
    }
  }
  return c;
}
fn rock(world: vec2f, deep: f32) -> vec3f {
  let warp = noise(world * 0.35) * 2.2 + noise(world * 1.1) * 0.6;
  let bed = world.y * 1.1 + 0.16 * world.x + warp;
  var c = mix(vec3f(0.36, 0.33, 0.30), vec3f(0.52, 0.47, 0.41), hash(vec2f(floor(bed), 3.0)));
  c *= 0.84 + 0.3 * noise(world * vec2f(1.6, 4.5) + bed);
  // A thin shadow under each bed, and grain.
  c *= 1.0 - 0.22 * smoothstep(0.12, 0.0, fract(bed));
  c *= 0.9 + 0.2 * noise(world * 9.0);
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
@fragment fn truck_fragment(in: Sheet) -> @location(0) vec4f {
  let p = in.world;
  let px = pixel();
  var c = vec3f(0.0);
  var cover = 0.0;
  let paint = vec3f(0.78, 0.17, 0.13);
  // The load: steel coils on the bed, more and larger the heavier the truck.
  let coils = 1.0 + min(view.load, 3.0);
  let round = 0.62 + 0.04 * view.load;
  for (var k = 0.0; k < coils; k += 1.0) {
    let r = min(round, 2.45 / coils);
    let at = vec2f(-0.95 + (k - 0.5 * (coils - 1.0)) * 2.06 * r, 0.12 + r);
    let d = distance(p, at);
    let wound = 0.5 + 0.5 * sin(d * 70.0);
    var coil = vec3f(0.56, 0.60, 0.65) * (0.82 + 0.10 * wound) + 0.22 * dot((p - at) / r, vec2f(-0.5, 0.8));
    coil = mix(coil, vec3f(0.12, 0.13, 0.15), smoothstep(0.30 * r + px, 0.30 * r, d));
    let own = clamp((r - d) / px + 0.5, 0.0, 1.0);
    c = mix(c, coil, own);
    cover = max(cover, own);
  }
  // Bed and frame.
  let bed = min(box(p, vec2f(-3.7, -0.12), vec2f(1.95, 0.12), 0.03), box(p, vec2f(-3.5, -0.42), vec2f(3.3, -0.12), 0.03));
  var own = clamp(-bed / px + 0.5, 0.0, 1.0);
  c = mix(c, select(vec3f(0.16, 0.17, 0.19), paint * 0.72, p.y > -0.12), own);
  cover = max(cover, own);
  // The cab, its window and lamp.
  let cab = max(box(p, vec2f(2.05, -0.45), vec2f(3.75, 1.75), 0.14), dot(p - vec2f(3.75, 0.75), normalize(vec2f(1.0, 0.28))));
  own = clamp(-cab / px + 0.5, 0.0, 1.0);
  var body = paint * (0.86 + 0.2 * smoothstep(-0.4, 1.7, p.y));
  let door = abs(box(p, vec2f(2.3, -0.2), vec2f(3.25, 1.5), 0.08));
  body *= 0.75 + 0.25 * smoothstep(0.0, 0.025, door);
  let window = max(box(p, vec2f(2.42, 0.72), vec2f(3.55, 1.45), 0.07), dot(p - vec2f(3.6, 0.75), normalize(vec2f(1.0, 0.28))));
  let glass = mix(vec3f(0.25, 0.35, 0.43), vec3f(0.72, 0.84, 0.90), smoothstep(0.3, 0.6, fract(p.x * 0.7 - p.y * 0.45)));
  body = mix(body, glass, clamp(-window / px + 0.5, 0.0, 1.0));
  body = mix(body, vec3f(1.0, 0.93, 0.7), smoothstep(0.11, 0.08, distance(p, vec2f(3.62, 0.05))));
  body = mix(body, vec3f(0.2, 0.21, 0.23), step(p.y, -0.22));
  c = mix(c, body, own);
  cover = max(cover, own);
  // Wheels hang where their springs let them.
  for (var k = 0; k < 3; k++) {
    let hub = turned(select(select(view.wheel_c, view.wheel_b, k == 1), view.wheel_a, k == 0) - view.truck, -view.angle);
    let away = p - hub;
    let d = length(away);
    let arch = clamp((WHEEL + 0.09 - d) / px + 0.5, 0.0, 1.0) * step(-0.45, p.y);
    c = mix(c, vec3f(0.07, 0.07, 0.08), arch * cover);
    own = clamp((WHEEL - d) / px + 0.5, 0.0, 1.0);
    let spoke = cos(5.0 * (atan2(away.y, away.x) + view.rolled + view.angle));
    var tyre = vec3f(0.10, 0.10, 0.11) + 0.05 * smoothstep(0.42, 0.46, d);
    let rim = vec3f(0.70, 0.71, 0.72) * (0.85 + 0.3 * away.y) * mix(1.0, 0.45, smoothstep(0.3, 0.7, spoke) * smoothstep(0.09, 0.13, d));
    tyre = mix(tyre, rim, smoothstep(0.30, 0.28, d));
    c = mix(c, tyre, own);
    cover = max(cover, own);
  }
  return vec4f(light_of(c) * cover, cover);
}
