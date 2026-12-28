// The valley behind the locomotive on a clear early morning, the sun low beyond the hills to the right. Hills, woods and
// hedges are drawn once into the layers of `land` (rings, so that they go round) and then only slide: the nearer, the
// faster. The fields between them, the telegraph line and the bank under the rails are drawn each time.
const LAND_LONG = 20.0; // m of the picture round each ring
const LAND_FOOT = 0.4; // the lowest and highest that the layers reach
const LAND_TOP = 5.4;
const SKYLINE = 1.3; // where level ground would end: as high as the eye, m over the rail
const BANK = 2.0; // m that the rails lie above the fields
const SUN = vec2f(10.85, 3.02);
const SUN_WAY = vec2f(0.80, 0.60); // from the engine to the sun, seen from the side
const DAWN = vec3f(1.0, 0.83, 0.58);
const MIST = vec3f(0.76, 0.735, 0.70);
/** Noise that goes round with the ring after `round_` cells. */
fn ring(x: f32, y: f32, round_: f32) -> f32 {
  let p = vec2f(x / LAND_LONG * round_, y);
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  let a = i.x - round_ * floor(i.x / round_);
  let b = i.x + 1.0 - round_ * floor((i.x + 1.0) / round_);
  return mix(mix(hash(vec2f(a, i.y)), hash(vec2f(b, i.y)), w.x), mix(hash(vec2f(a, i.y + 1.0)), hash(vec2f(b, i.y + 1.0)), w.x), w.y);
}
fn ring3(x: f32, y: f32, round_: f32) -> f32 {
  return 0.55 * ring(x, y, round_) + 0.29 * ring(x, y * 2.0 + 5.0, 2.0 * round_) + 0.16 * ring(x, y * 4.0 + 9.0, 4.0 * round_);
}
fn sky(p: vec2f) -> vec3f {
  let up = clamp((p.y - SKYLINE) / 3.9, 0.0, 1.0);
  var c = mix(vec3f(0.800, 0.745, 0.665), vec3f(0.545, 0.615, 0.665), smoothstep(0.0, 0.45, up));
  c = mix(c, vec3f(0.330, 0.430, 0.535), smoothstep(0.30, 1.0, up));
  // Long thin clouds, lit from below.
  let cloud = ring3(p.x, p.y * 2.3 + 0.8 * ring(p.x, p.y, 6.0), 7.0) * 0.75 + 0.25 * ring3(p.x, p.y * 7.0, 26.0);
  let much = smoothstep(0.50, 0.74, cloud) * smoothstep(0.12, 0.5, up);
  return mix(c, mix(vec3f(0.850, 0.760, 0.690), vec3f(0.600, 0.620, 0.660), smoothstep(0.55, 0.85, cloud)), 0.62 * much);
}
/** Two ranges of hills far off. */
fn ranges(p: vec2f) -> vec4f {
  var c = vec4f(0.0);
  for (var k = 0; k < 2; k++) {
    let near = f32(k);
    let top = SKYLINE + 0.62 - 0.30 * near + (1.35 - 0.35 * near) * ring3(p.x + 7.0 * near, 3.0 + 9.0 * near, 5.0 + 3.0 * near)
      + 0.020 * ring(p.x, 31.0 + near, 260.0) * near;
    let down = top - p.y;
    var slope_ = mix(vec3f(0.445, 0.515, 0.580), vec3f(0.350, 0.425, 0.460), near);
    slope_ += (ring3(p.x + 0.4 * down, 40.0 + near + down * 2.0, 34.0) - 0.5) * 0.07;
    c = over(c, mix(slope_, MIST, 0.82 * smoothstep(0.15, 1.35, down)), -down);
  }
  return c;
}
/** A house with its gable end or its long side towards us, and light in no window yet. */
fn house(under: vec4f, p: vec2f, foot: vec2f, wide: f32, high: f32, tone: f32) -> vec4f {
  let q = p - foot;
  if (abs(q.x) > wide + 0.05 || q.y < -0.05 || q.y > 2.0 * high + 0.05) { return under; }
  let wall = mix(vec3f(0.60, 0.565, 0.50), vec3f(0.50, 0.42, 0.36), tone);
  var c = over(under, mix(wall * 0.80, wall * 1.12, smoothstep(-wide, wide, q.x)), max(abs(q.x) - wide, max(-q.y, q.y - high)));
  let roof = max(q.y - high - 0.75 * high * clamp(1.0 - (abs(q.x) - 0.55 * wide) / (0.6 * wide), 0.0, 1.0), max(high - q.y, abs(q.x) - 1.12 * wide));
  c = over(c, mix(vec3f(0.36, 0.25, 0.215), vec3f(0.31, 0.31, 0.325), step(0.6, tone)), roof);
  return over(c, vec3f(0.27, 0.27, 0.27), max(abs(fract(q.x / (0.5 * wide)) - 0.5) * 0.5 * wide - 0.12 * wide, max(abs(q.y - 0.55 * high) - 0.18 * high, abs(q.x) - 0.9 * wide)));
}
/** Where there is wood on the slopes, more of it higher up. */
fn woods(x: f32, y: f32) -> f32 { return smoothstep(0.415, 0.430, ring3(x, 70.0 + y * 2.2, 9.0) + 0.22 * (y - SKYLINE - 0.35)); }
/** Wooded slopes with fields between the woods, and a village at their foot. */
fn slopes(p: vec2f) -> vec4f {
  let height = SKYLINE + 0.10 + 0.95 * ring3(p.x, 60.0, 4.0);
  let canopy = 0.075 * ring(p.x, 80.0, 150.0) + 0.045 * ring(p.x, 83.0, 390.0);
  // Their edges are as ragged as their tops.
  let wooded = woods(p.x, p.y - 0.8 * canopy);
  let top = height + canopy * woods(p.x, height);
  let down = top - p.y;
  let tree = ring(p.x, p.y * 13.0, 190.0) * 0.6 + ring(p.x, p.y * 30.0, 430.0) * 0.4;
  let wood = mix(vec3f(0.150, 0.205, 0.185), vec3f(0.330, 0.340, 0.225), smoothstep(0.45, 0.85, tree));
  let strip = hash(vec2f(floor((p.x + 0.7 * p.y) / LAND_LONG * 23.0) % 23.0, floor(p.y * 5.0 + ring(p.x, 90.0, 8.0))));
  let field = mix(vec3f(0.395, 0.430, 0.265), vec3f(0.585, 0.535, 0.335), strip) * (0.94 + 0.12 * ring(p.x, p.y * 40.0, 60.0));
  var c = over(vec4f(0.0), mix(mix(field, wood, wooded), MIST, 0.22 + 0.45 * smoothstep(0.30, 0.02, p.y - SKYLINE + 0.05)), -down);
  // The village: a church and a few roofs, half in the mist.
  for (var k = 0; k < 9; k++) {
    let own = f32(k);
    let x = 13.0 + 0.19 * own + 0.10 * hash(vec2f(own, 5.0));
    c = house(c, p, vec2f(x, SKYLINE - 0.02 + 0.07 * hash(vec2f(own, 6.0))), 0.062 + 0.03 * hash(vec2f(own, 7.0)), 0.060, hash(vec2f(own, 8.0)));
  }
  let q = p - vec2f(13.86, SKYLINE + 0.03);
  c = over(c, mix(vec3f(0.47, 0.45, 0.42), vec3f(0.72, 0.66, 0.57), smoothstep(-0.04, 0.04, q.x)), max(abs(q.x) - 0.042, max(-q.y, q.y - 0.27)));
  c = over(c, vec3f(0.285, 0.315, 0.325), max(abs(q.x) - 0.050 * (1.0 - (q.y - 0.27) / 0.21), max(0.27 - q.y, q.y - 0.48)));
  return vec4f(mix(c.rgb, MIST * c.a, 0.14), c.a);
}
/** Hedges and single trees among the nearest fields. */
fn hedges(p: vec2f) -> vec4f {
  let foot = SKYLINE - 0.20;
  var c = vec4f(0.0);
  let leaf = ring(p.x, p.y * 26.0, 520.0);
  let hedge = foot + 0.07 + 0.09 * ring(p.x, 101.0, 90.0) + 0.05 * ring(p.x, 104.0, 330.0) - 0.25 * smoothstep(0.62, 0.70, ring(p.x, 107.0, 8.0));
  c = over(c, mix(vec3f(0.105, 0.150, 0.115), vec3f(0.290, 0.300, 0.170), smoothstep(0.10, 0.0, hedge - p.y) * leaf), max(p.y - hedge, foot - 0.04 - p.y));
  for (var k = 0; k < 13; k++) {
    let own = f32(k);
    let slim = hash(vec2f(own, 11.0)) > 0.66;
    let high = select(0.52, 0.86, slim) * (0.75 + 0.45 * hash(vec2f(own, 12.0)));
    let at = (own + 0.75 * hash(vec2f(own, 13.0))) * LAND_LONG / 13.0;
    var x = p.x - at;
    x -= LAND_LONG * round(x / LAND_LONG);
    if (abs(x) > 0.75) { continue; }
    let q = vec2f(x, p.y - foot);
    c = over(c, vec3f(0.135, 0.115, 0.095), max(abs(q.x) - 0.017, max(-q.y - 0.03, q.y - 0.5 * high)));
    let half = select(vec2f(0.40, 0.37), vec2f(0.105, 0.46), slim) * high;
    let e = (q - vec2f(0.0, 0.60 * high)) / half;
    let edge = length(e) - 0.80 - 0.34 * (ring(p.x, p.y * 9.0 + own, 170.0) - 0.4) - 0.16 * (leaf - 0.5);
    let sun = smoothstep(0.10, 0.95, dot(e, SUN_WAY) + 0.55 * (ring(p.x, p.y * 15.0 + own, 300.0) - 0.5));
    c = over(c, mix(vec3f(0.115, 0.160, 0.120), vec3f(0.460, 0.430, 0.220), sun * (0.55 + 0.45 * leaf)), edge * min(half.x, half.y));
  }
  return vec4f(mix(c.rgb, MIST * c.a, 0.10), c.a);
}
struct Layer { @builtin(position) at: vec4f, @location(0) @interpolate(flat) which: u32, }
@vertex
fn land_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Layer {
  return Layer(vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0), k);
}
@fragment
fn land_fragment(layer: Layer) -> @location(0) vec4f {
  px = LAND_WIDE / LAND_LONG;
  css = 1.0 / px;
  let p = vec2f(layer.at.x / px, LAND_TOP - layer.at.y / px);
  switch layer.which {
    case 0u: { return vec4f(sky(p), 1.0); }
    case 1u: { return ranges(p); }
    case 2u: { return slopes(p); }
    default: { return hedges(p); }
  }
}
/** A layer that goes by `part` as fast as the track, and sinks as the train climbs. */
fn slid(k: i32, p: vec2f, part: f32) -> vec4f {
  let at = vec2f((p.x + part * machine.gone) / LAND_LONG, (LAND_TOP - p.y - part * machine.height) / (LAND_TOP - LAND_FOOT));
  return textureSampleLevel(land, round_, at, k, 0.0);
}
/** All that lies beyond the train. `p` is level and `q` goes with the track. */
fn valley(p: vec2f, q: vec2f) -> vec3f {
  var c = slid(0, p + vec2f(0.012 * view.time, 0.0), 0.0).rgb;
  let away = length((p - SUN) * vec2f(1.0, 1.25));
  let glow = exp(-1.15 * away);
  c = mix(c, DAWN, 0.80 * glow);
  c = mix(c, vec3f(1.0, 0.965, 0.86), clamp(0.5 - (away - 0.115) * 0.35 * px, 0.0, 1.0));
  var l = slid(1, p, 0.0015);
  c = c * (1.0 - l.a) + l.rgb;
  l = slid(2, p, 0.012);
  c = c * (1.0 - l.a) + l.rgb;
  let eye = SKYLINE + BANK + machine.height; // over the fields
  let falls = SKYLINE - 0.004 - p.y;
  if (falls > 0.0) {
    // The fields: a place on them slides the faster the lower it stands in the picture.
    let part = falls / eye;
    let x = (p.x - PIVOT) / part + machine.gone;
    let z = 1.0 / part;
    let row = floor(log2(z) * 1.7);
    let piece = hash(vec2f(floor(x / (24.0 + 9.0 * row) + 0.35 * row), row));
    var field = mix(vec3f(0.330, 0.375, 0.225), vec3f(0.560, 0.500, 0.310), smoothstep(0.35, 0.9, piece));
    field *= 0.90 + 0.16 * noise(vec2f(x * 0.16, z * 1.3)) + 0.10 * (noise(vec2f(x * 1.4, z * 5.0)) - 0.5) * smoothstep(12.0, 4.0, z);
    c = mix(field, MIST, 0.12 + 0.62 * exp(-5.0 * falls));
  }
  l = slid(3, p, 0.06);
  c = c * (1.0 - l.a) + l.rgb;
  // The light that hangs in the mist before the hills.
  c += DAWN * 0.26 * glow * glow * smoothstep(-0.1, 0.6, p.y);
  // The telegraph line along the track.
  let along_ = q.x - PIVOT + 0.6 * machine.gone;
  let pole = along_ - 18.0 * round(along_ / 18.0);
  let hangs = 1.0 - abs(pole) / 9.0;
  let wood = vec3f(0.150, 0.130, 0.120);
  for (var k = 0; k < 3; k++) {
    let high = 4.40 - 0.13 * f32(k) - 0.34 * (1.0 - hangs * hangs);
    c = mix(c, wood, 0.60 * clamp(1.0 - abs(q.y - high) * 0.8 / css, 0.0, 1.0));
    c = mix(c, vec3f(0.80, 0.80, 0.76), within(box(vec2f(pole, q.y - 4.415 + 0.13 * f32(k)), vec2f(0.022, 0.030), 0.012)));
  }
  let post = max(abs(pole) - 0.055 + 0.006 * q.y, max(-0.3 - q.y, q.y - 4.58));
  c = mix(c, mix(wood, vec3f(0.52, 0.42, 0.31), smoothstep(-0.01, 0.045, pole)), within(post));
  // The bed's far edge.
  let shoulder = 0.055 + 0.035 * noise(vec2f((q.x + machine.gone) * 5.0, 2.0)) + 0.02 * noise(vec2f((q.x + machine.gone) * 21.0, 5.0));
  c = mix(c, vec3f(0.215, 0.230, 0.180), within(q.y - shoulder));
  let grey = dot(c, vec3f(0.3, 0.55, 0.15));
  return mix(c, mix(c, vec3f(grey), 0.6) * vec3f(0.36, 0.41, 0.46), view.heat);
}
/** The bank under the rails, the ditch at its foot and the meadow on our side of it. */
fn bank(q: vec2f) -> vec3f {
  let deep = -q.y - 0.5;
  let x = q.x + machine.gone;
  let y = q.y;
  let calm = 1.0 - min(0.80, 0.17 * abs(machine.speed));
  // Blades, finer the farther up the bank, in clumps that are lighter at their tops.
  let sways = 0.02 * sin(view.time * 1.3 + x * 0.7);
  let clump = noise(vec2f(x * 3.1, y * 5.5)) - noise(vec2f(x * 3.1, y * 5.5 + 0.35)) + 0.7 * (noise(vec2f(x * 8.0, y * 13.0)) - noise(vec2f(x * 8.0, y * 13.0 + 0.4)));
  let blades = 0.40 * noise(vec2f((x + sways) * 31.0 + 1.5 * noise(vec2f(x * 4.0, y * 9.0)), y * 6.5)) + 0.35 * noise(vec2f((x + sways) * 67.0, y * 13.0)) + 0.25 * noise(vec2f(x * 118.0, y * 24.0));
  var tuft = clamp(0.30 + 0.85 * clump + 1.1 * (blades - 0.5), 0.0, 1.0);
  tuft = mix(0.30, tuft, calm);
  let patch_ = noise(vec2f(x * 0.55, y * 1.6)) * 0.65 + noise(vec2f(x * 1.7, y * 3.0 + 4.0)) * 0.35;
  var c = mix(vec3f(0.165, 0.205, 0.120), vec3f(0.265, 0.260, 0.150), smoothstep(0.35, 0.75, patch_));
  c *= 0.72 + 0.95 * tuft;
  // The train keeps the sun off the bank; ahead of it the grass is lit.
  let open_ = smoothstep(10.6, 12.6, q.x + 0.55 * deep) + 0.10;
  c += vec3f(0.190, 0.145, 0.060) * open_ * (0.35 + 1.3 * tuft) * exp(-0.55 * deep);
  // The ditch: water that has the sky in it, between reeds.
  let ditch = -1.62 - 0.07 * noise(vec2f(x * 0.8, 3.0));
  let wet = max(q.y - ditch, ditch - 0.20 - 0.05 * noise(vec2f(x * 1.3, 8.0)) - q.y);
  if (wet < 0.10) {
    let water = mix(vec3f(0.215, 0.265, 0.300), vec3f(0.420, 0.420, 0.400), smoothstep(0.4, 0.8, noise(vec2f(x * 1.1 - 0.1 * view.time, q.y * 26.0))) * 0.6 + 0.35 * open_);
    let reeds = 0.05 * noise(vec2f(x * 46.0, 1.0)) * calm + 0.07 * noise(vec2f(x * 88.0, 5.0)) * calm * smoothstep(0.45, 0.7, noise(vec2f(x * 1.1, 6.0)));
    c = mix(c, water, clamp(0.5 - (wet + reeds) / 0.03, 0.0, 1.0));
  }
  let grey = dot(c, vec3f(0.3, 0.55, 0.15));
  return mix(c, mix(c, vec3f(grey), 0.6) * vec3f(0.55, 0.62, 0.70), view.heat);
}
