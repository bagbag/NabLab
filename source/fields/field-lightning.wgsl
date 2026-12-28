// After field-air.wgsl and countryside.wgsl: a village at dusk under a low thundercloud, seen from a field path before it. A
// world unit is as many metres as things[4].w says (model/growth-scenes.ts), so mast, church, tree and cloud stand in true
// proportions. Mast, church and tree stand in one upright plane, PLAIN_FAR off; what is nearer is drawn larger, what is
// farther smaller, as from an eye PLAIN_EYE over the ground. The bolt comes down in space, on both sides of that plane.
// Sky and cloud (lightning_sky) and all that stands (lightning_land) are drawn once and kept. The sky's alpha says how much of
// a flash it sends back, the land's how much of the sky it hides. The bolt's pieces come from model/space-bolt.ts, and how bright
// it flashes from the solver: air.words is the first word of its light and of its lines, which the flash follows
// (`growth_output` in fields/grid-growth.wgsl).
// things[0]: how far the cloud was moved, right and down; the bolt leaves it within 15 m of its lowest point, from where the
// cloud is lit, so that sky and cloud can stay as they are. things[1] to [3]: the mast, the church and the tree; the place of the middle of its lowest part, its turn, and its
// size, 0 without one. things[4]: where their feet are under those, and metres to a world unit. things[5]: where the lower part
// of the bolt came down, to the right and behind the plane, how many seconds it took, and how far the cloud glows before one. From things[6] on 12 points of the
// struck path from the cloud down.

const PLAIN_EYE = 8.0;
const PLAIN_FAR = 900.0;
const PLAIN_FLASH = vec3f(0.70, 0.79, 1.0);
const PLAIN_NEAR = 80.0; // metres up to which something stands, but for the mast

fn plain_at(world: vec2f) -> vec2f {
  return air.things[4].w * vec2f(world.x - 0.5, air.ground - world.y);
}
// The place in what is kept for a pixel of the view.
fn plain_still(pixel: vec2f, coarse: f32) -> vec2f {
  let uv = (pixel * air.still.x + air.still.yz) / view.transform1.yz;
  return clamp(1.0 - abs(1.0 - abs(uv)), vec2f(0.0), vec2f(1.0) - 1.0 / view.transform1.yz) / coarse;
}

fn plain_hash3(p: vec3f) -> f32 {
  let at = vec3u(vec3i(floor(p)));
  var h = (at.x * 0x9e3779b1u) ^ (at.y * 0x85ebca77u) ^ (at.z * 0xc2b2ae3du);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 12u)) * 0x297a2d39u;
  return f32((h ^ (h >> 15u)) >> 8u) / 16777216.0;
}
fn plain_noise3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * f * (f * (6.0 * f - 15.0) + 10.0);
  let e = vec2f(0.0, 1.0);
  return mix(
    mix(mix(plain_hash3(i), plain_hash3(i + e.yxx), u.x), mix(plain_hash3(i + e.xyx), plain_hash3(i + e.yyx), u.x), u.y),
    mix(mix(plain_hash3(i + e.xxy), plain_hash3(i + e.yxy), u.x), mix(plain_hash3(i + e.xyy), plain_hash3(i + e.yyy), u.x), u.y), u.z,
  );
}

// How far a place is inside the cloud, in metres, below 0 under it: a level base that hangs lowest where bolts set out, made of
// lumps on lumps. `fine` is how much of the small ones a pixel can show. What conducts starts some 25 m higher
// (model/growth-scenes.ts), so bolts come out of the cloud. `place` is to the right, up and away from the eye.
fn plain_cloud(place: vec3f, fine: f32) -> f32 {
  let from_ = place - vec3f(air.things[4].w * air.things[0].x, -air.things[4].w * air.things[0].y, PLAIN_FAR);
  let off = length(from_.xz * vec2f(1.0, 0.8)) / 125.0;
  let low = exp(-off * off);
  let p = vec3f(0.86 * from_.x + 0.5 * from_.z, from_.y, 0.86 * from_.z - 0.5 * from_.x);
  let broad = plain_noise3(p / vec3f(330.0, 260.0, 330.0) + 11.3) - 0.5;
  let bent = p + 70.0 * broad;
  let lumps = plain_noise3(bent / vec3f(118.0, 90.0, 118.0) + 3.7) - 0.5;
  let knobs = plain_noise3(bent / vec3f(53.0, 46.0, 53.0) + 7.1) - 0.5;
  var rough = 74.0 * broad + 50.0 * lumps + 27.0 * knobs;
  if (fine > 0.02) {
    let torn = plain_noise3(bent / 23.0 + 1.9 + 0.8 * lumps) - 0.5;
    rough += fine * (19.0 * torn + 10.0 * (plain_noise3(bent / 10.3 + 5.0 + 0.6 * torn) - 0.5) + 5.0 * (plain_noise3(bent / 4.7 + 9.0) - 0.5));
  }
  return from_.y - 396.0 + 60.0 * low + rough * (1.0 - 0.35 * low);
}

// The last light low in the west, to the left, under the edge of the cloud: `p` is where a line of sight meets the bolt's plane.
fn plain_west(p: vec2f) -> vec3f {
  let up = max(p.y - PLAIN_EYE, 0.0);
  let side = exp(-pow((p.x + 210.0) / 330.0, 2.0));
  let gold = vec3f(1.05, 0.40, 0.075) * exp(-up / 20.0) + vec3f(0.74, 0.42, 0.185) * exp(-up / 62.0);
  // The sun has just gone down there.
  let sun = vec2f((p.x + 225.0) / 95.0, up / 15.0);
  return gold * (0.10 + 0.90 * side) + vec3f(1.30, 0.58, 0.12) * exp(-dot(sun, sun)) + vec3f(0.085, 0.125, 0.175) * (0.6 + 0.4 * side);
}

// Curtains of rain that hang from the cloud behind the plain: how much of what is behind them they hide, and their threads.
fn plain_curtain(p: vec2f) -> vec2f {
  let lean = p.x - 0.16 * p.y;
  let curtain = exp(-pow((lean - 285.0) / 88.0, 2.0)) + 0.6 * exp(-pow((lean - 440.0) / 70.0, 2.0)) + 0.35 * exp(-pow((lean + 395.0) / 40.0, 2.0));
  let thread = 0.62 + 0.55 * country_octaves(vec2f(lean / 15.0, p.y / 900.0));
  return vec2f(clamp(0.80 * curtain * thread, 0.0, 0.85) * smoothstep(215.0, 90.0, p.y), thread);
}

@fragment
fn lightning_sky(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let wide = air.shrink * air.still.w;
  let p = plain_at(v_world(pixel.xy * wide));
  let up = max(p.y - PLAIN_EYE, 0.0);
  var colour = plain_west(p);
  var flash = 0.03;
  // Thin clouds in the clear strip, lit from below.
  let thin = country_octaves(vec2f(p.x / 160.0 + 0.012 * up, up / 9.0));
  colour = mix(colour, vec3f(0.34, 0.15, 0.10) + 0.28 * colour, 0.45 * smoothstep(0.50, 0.70, thin) * smoothstep(6.0, 40.0, up));

  let sight = vec3f(p.x, p.y - PLAIN_EYE, PLAIN_FAR);
  let steep = up / length(sight);
  let way = sight / length(sight);
  if (steep > 0.012) {
    // Along the line of sight to where it enters the cloud, which ends behind the plain, sooner on the left.
    let end = 4300.0 + 5.5 * (p.x + 200.0) + 1300.0 * (country_noise(vec2f(p.x / 95.0, 3.0)) - 0.5) + 420.0 * (country_octaves(vec2f(p.x / 27.0, 8.0)) - 0.5);
    let eye = vec3f(0.0, PLAIN_EYE, 0.0);
    var t = 268.0 / steep;
    var inside_ = -1.0;
    for (var k = 0; k < 56; k++) {
      let at = eye + t * way;
      if (at.y > 560.0) {
        break;
      }
      inside_ = plain_cloud(at, 0.0);
      if (inside_ > -1.0) {
        break;
      }
      t += max(-0.55 * inside_ / (steep + 0.42), 1.5);
    }
    let cover = smoothstep(end + 260.0, end - 420.0, t * way.z);
    // Then through it until nothing behind shows, lit by the light in the west that rakes along the underside, by the dull sky
    // all round, and by a flash: from within where the bolt leaves it, from below along the bolt.
    let root = vec3f(air.things[4].w * air.things[0].x, 372.0 - air.things[4].w * air.things[0].y, PLAIN_FAR);
    let fine = clamp(1700.0 / t - 0.25, 0.0, 1.0);
    let gate = exp(-pow((p.x + 215.0) / 220.0, 2.0)) * exp(-max(4300.0 - t * way.z, 0.0) / 1250.0);
    var clear = 1.0;
    var tone = vec3f(0.0);
    var glow = 0.0;
    var pace = clamp(0.0045 * t, 3.5, 30.0);
    t -= 2.0 * pace;
    for (var k = 0; k < 26 && clear > 0.03; k++) {
      let at = eye + t * way;
      let own = plain_cloud(at, fine);
      let dense = smoothstep(-9.0, 16.0, own);
      if (dense > 0.0) {
        let d = 2.0 * pace;
        let slope = vec3f(plain_cloud(at + vec3f(d, 0.0, 0.0), fine), plain_cloud(at + vec3f(0.0, d, 0.0), fine), plain_cloud(at + vec3f(0.0, 0.0, d), fine)) - own;
        let face = -slope / max(length(slope), 0.001);
        let hangs = clamp(0.5 + (392.0 - at.y) / 100.0, 0.0, 1.0);
        let rake = pow(0.5 + 0.5 * dot(face, vec3f(-0.62, -0.20, 0.76)), 2.0);
        let front = 0.5 + 0.5 * dot(face, vec3f(-0.42, -0.42, -0.80));
        let lit = vec3f(0.021, 0.031, 0.052) * (0.22 + 1.6 * front * front) * (0.45 + 0.9 * hangs) +
          vec3f(1.75, 0.68, 0.22) * rake * gate * (0.15 + 0.85 * hangs) + vec3f(0.011, 0.012, 0.017) * rake;
        let core = length((at - root) * vec3f(1.0, 1.0, 0.8));
        let below = root - vec3f(0.0, 130.0, 0.0) - at;
        let far2 = dot(below, below);
        let turned = 0.5 + 0.5 * dot(face, below / sqrt(far2));
        let sent = (0.55 * exp(-core / 60.0) + 0.42 * exp(-core / 150.0)) * (0.12 + 1.35 * front * front) + 1.1 * pow(turned, 3.0) / (1.0 + far2 / 17000.0);
        let share = clear * (1.0 - exp(-dense * pace / 9.0));
        tone += share * lit;
        glow += share * sent;
        clear -= share;
      }
      t += max(pace, -0.6 * own);
      pace *= 1.05;
    }
    tone /= max(1.0 - clear, 0.05);
    glow /= max(1.0 - clear, 0.05);
    // Air and rain between.
    let haze = 1.0 - exp(-max(t * way.z - 900.0, 0.0) / 4600.0);
    tone = mix(tone, 0.26 * plain_west(vec2f(p.x, 60.0)) + vec3f(0.008, 0.012, 0.019), haze);
    let hides = cover * smoothstep(1.0, 0.25, clear);
    colour = mix(colour, tone, hides);
    flash = mix(flash, glow, hides);
  }
  // Rain hangs from it on the right.
  let rain = plain_curtain(p);
  let thread = rain.y;
  colour = mix(colour, vec3f(0.040, 0.054, 0.078) + 0.10 * plain_west(p), rain.x);
  flash = mix(flash, 0.34 * thread * 170.0 / (170.0 + abs(p.x - air.things[4].w * air.things[0].x)), rain.x);
  // Two ranges of low hills with woods, far off.
  for (var k = 0; k < 2; k++) {
    let near = f32(k);
    let tall = 7.5 - 3.6 * near + (10.0 - 6.5 * near) * (country_octaves(vec2f(p.x / (170.0 - 60.0 * near) + 3.0 + 6.0 * near, 2.0)) - 0.2) +
      0.6 * country_octaves(vec2f(p.x / (3.4 - near), 7.0));
    let soft = 0.5 * air.things[4].w * length(v_world(pixel.xy * wide + vec2f(1.0, 0.0)) - v_world(pixel.xy * wide));
    let hill = smoothstep(-soft, soft, tall - (p.y - PLAIN_EYE));
    colour = mix(colour, mix(vec3f(0.060, 0.058, 0.078), vec3f(0.020, 0.025, 0.032), near) + (0.13 - 0.10 * near) * plain_west(vec2f(p.x, PLAIN_EYE + 6.0)), hill);
    flash = mix(flash, 0.05, hill);
  }
  return vec4f(colour, flash);
}

fn lightning_word(plane: u32, at: vec2i) -> f32 {
  return airWords[air.words[plane] + u32(at.y) * u32(air.x.w) + u32(at.x)];
}
struct BoltPiece { from_: vec4f, to: vec4f, born: f32, main: f32, free: vec2f }
@group(2) @binding(0) var<storage, read> boltPieces: array<BoltPiece>;
struct Stroke {
  @builtin(position) at: vec4f,
  @location(0) p: vec2f, // in metres of the plane
  @location(1) clear: f32, // how much of it the cloud lets through
  @location(2) @interpolate(flat) from_: vec4f, // in that plane, the root of its current, and how far behind it
  @location(3) @interpolate(flat) to: vec4f,
  @location(4) @interpolate(flat) grew: vec2f,
}
// A place in space as the eye sees it in the plane.
fn plain_seen(at: vec3f) -> vec2f {
  return vec2f(0.0, PLAIN_EYE) + (at.xy - vec2f(0.0, PLAIN_EYE)) * PLAIN_FAR / (PLAIN_FAR + at.z);
}
@vertex
fn lightning_stroke_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) index: u32) -> Stroke {
  let piece = boltPieces[index];
  let from_ = plain_seen(piece.from_.xyz);
  let to = plain_seen(piece.to.xyz);
  let long = to - from_;
  let along = select(long / max(length(long), 1e-4), vec2f(1.0, 0.0), length(long) < 1e-4);
  let ends = vec2f(f32(corner == 1u || corner == 2u || corner == 4u), f32(corner == 2u || corner == 4u || corner == 5u));
  let reach = select(2.6, 11.0, piece.main > 0.0);
  let p = mix(from_, to, ends.x) + reach * ((2.0 * ends.x - 1.0) * along + (2.0 * ends.y - 1.0) * vec2f(-along.y, along.x));
  let world = vec2f(p.x / air.things[4].w + 0.5, air.ground - p.y / air.things[4].w);
  let css = view.transform0.x * (world - view.transform0.zw) + vec2f(view.transform0.y, view.transform2.w);
  let end = mix(piece.from_.xyz, piece.to.xyz, ends.x);
  var before = 0.0;
  if (end.y > 250.0) {
    let sight = end + vec3f(0.0, -PLAIN_EYE, PLAIN_FAR);
    for (var k = 0; k < 7; k++) {
      before += smoothstep(-9.0, 16.0, plain_cloud(vec3f(0.0, PLAIN_EYE, 0.0) + (1.0 - 0.035 * f32(k)) * sight, 0.4));
    }
  }
  return Stroke(v_ndc(css), p, exp(-3.2 * before), vec4f(from_, piece.from_.wz), vec4f(to, piece.to.wz), vec2f(piece.born, piece.main));
}
// How bright the struck path is here, then the other branches, then the light of both in the air close by.
@fragment
fn lightning_stroke(piece: Stroke) -> @location(0) vec4f {
  let news = air.words.y + 3u * u32(air.x.w) * u32(air.y.w);
  let old = airWords[news + 3u] - piece.grew.x * air.things[5].z;
  if (old < 0.0) {
    discard;
  }
  let main = piece.grew.y > 0.0;
  let way = piece.to.xy - piece.from_.xy;
  let off = piece.p - piece.from_.xy;
  let share = clamp(dot(off, way) / max(dot(way, way), 1e-6), 0.0, 1.0);
  let d = length(off - share * way);
  let wide = mix(piece.from_.z, piece.to.z, share);
  let depth = mix(piece.from_.w, piece.to.w, share);
  let scale = PLAIN_FAR / (PLAIN_FAR + depth);
  // It feels its way down dim, but for its tips; then what was struck flashes and the rest dies away.
  // Before that all carry about the same; in the stroke each branch only what hangs on it, and is as bright and as wide.
  let feels = 0.30 + 0.55 * exp(-old / 0.15);
  let since = airWords[news + 3u] - air.things[5].z;
  let strokes_ = 1.0 - exp(-max(since, 0.0) / 0.03);
  let struck = airWords[news + 1u];
  var own = feels;
  if (struck > 0.0) {
    own = select(airWords[news + 2u], struck, main);
  }
  // Air and rain take light on the way: what comes towards the eye is brighter.
  own *= piece.clear * clamp(exp(-depth / select(150.0, 700.0, main)), 0.12, 1.6) * (1.0 - plain_curtain(piece.p).x * smoothstep(-60.0, 160.0, depth));
  if (!main) {
    own *= mix(0.55, 0.15 + 1.05 * min(wide * wide / 0.13, 1.0), strokes_);
  }
  // What stands hides what is behind it.
  if (piece.p.y > PLAIN_EYE && depth > -5.0) {
    own *= 1.0 - textureLoad(airFog, vec2i(plain_still(piece.at.xy, air.coarse) * view.transform1.yz), 0).a * smoothstep(-5.0, 15.0, depth);
  }
  let pixel = 0.7 * air.things[4].w * length(v_world(vec2f(1.0, 0.0)) - v_world(vec2f(0.0)));
  let asked = scale * scale * select(mix(0.20, 0.07 + 1.05 * min(wide, 0.55), strokes_), 0.19 + 0.62 * sqrt(airWords[news]), main);
  let thick = max(asked, pixel);
  let core = own * exp(-d * d / (thick * thick)) * mix(1.0, asked / thick, 0.7);
  if (main) {
    return vec4f(core, 0.0, own * (exp(-0.98 * d) + 0.42 * exp(-d * d / 21.0)) * smoothstep(11.0, 8.0, d), 0.0);
  }
  return vec4f(0.0, core, 0.0, own * own * exp(-1.5 * d / scale) * smoothstep(2.6, 1.6, d));
}

// How much of a flash reaches a place `scale` times as large as in the bolt's plane: `flash` is its brightness and where it came
// down, to the right and behind the plane. The channel is a tall line, so its light falls off as one over the way.
fn plain_reach(x: f32, scale: f32, flash: vec3f) -> f32 {
  return flash.x * 62.0 / (62.0 + length(vec2f((x - flash.y) / scale, PLAIN_FAR / scale - PLAIN_FAR - flash.z)));
}
// What a stand looks like at dusk: by the sky above, the light in the west and a flash, which only lights what is turned to it.
fn plain_lit(what: Stand, at: vec2f, scale: f32, flash: vec3f) -> vec3f {
  let west = plain_west(vec2f(at.x, PLAIN_EYE + 22.0));
  let shaped = 0.5 + 0.5 * what.lean.y;
  let towards = normalize(vec3f((flash.y - at.x) / scale, 95.0, PLAIN_FAR / scale - PLAIN_FAR - flash.z + 22.0));
  return what.colour * (vec3f(0.060, 0.074, 0.108) * shaped + 0.44 * west * stand_lit(what.lean, vec3f(-0.90, 0.16, 0.40)) +
    PLAIN_FLASH * (6.2 * plain_reach(at.x, scale, flash) * stand_lit(what.lean, towards) + 0.42 * flash.x * shaped));
}
// Lays a stand over what is behind it: colour, and in w how much of the sky still shows.
fn plain_put(behind: vec4f, what: Stand, at: vec2f, scale: f32, flash: vec3f, windows: f32) -> vec4f {
  if (what.cover <= 0.0) {
    return behind;
  }
  let pane = mix(0.22 * plain_west(vec2f(at.x, PLAIN_EYE + 60.0)) + 0.5 * PLAIN_FLASH * plain_reach(at.x, scale, flash), vec3f(1.50, 0.76, 0.25), windows);
  return mix(behind, vec4f(mix(plain_lit(what, at, scale, flash), pane, what.glass), 0.0), what.cover);
}

// A church of stone: `at` is from the middle of its nave's foot.
fn plain_church(at: vec2f, dot_: f32) -> Stand {
  var c = stand_none();
  let grain = 0.72 + 0.56 * country_octaves(at / vec2f(2.3, 1.1));
  let stone = vec3f(0.36, 0.32, 0.26) * grain;
  let slate = vec3f(0.095, 0.105, 0.125) * (0.75 + 0.5 * country_noise(at / vec2f(0.8, 0.5)));
  // The nave.
  c = stand_over(c, stone, vec2f(0.0), 0.0, air_cover(air_box(at - vec2f(0.0, 5.5), vec2f(22.0, 5.5)), dot_));
  c = stand_over(c, slate, vec2f(0.0, 0.6), 0.0, air_cover(max(air_box(at - vec2f(0.0, 16.0), vec2f(22.6, 6.0)), (abs(at.x) + 0.45 * (at.y - 10.0) - 23.0)), dot_));
  let bay = (fract((at.x + 22.0) / 6.3) - 0.5) * 6.3;
  let inner = step(abs(at.x), 21.0);
  c = stand_over(c, stone * 1.12, vec2f(-0.4, 0.3), 0.0, inner * air_cover(air_box(vec2f(abs(bay) - 3.0, at.y - 4.4), vec2f(0.45, 4.4)), dot_));
  let lancet = max(air_box(vec2f(bay, at.y - 5.6), vec2f(0.85, 3.4)), length(vec2f(abs(bay) + 0.9, max(at.y - 7.2, 0.0))) - 1.85);
  c = stand_over(c, vec3f(0.3), vec2f(0.0), 1.0, inner * air_cover(lancet, dot_));
  // The tower and its spire at the west end.
  let t = at - vec2f(-26.0, 0.0);
  let tower = air_box(t - vec2f(0.0, 20.0), vec2f(4.5, 20.0));
  c = stand_over(c, stone * (1.0 - 0.3 * smoothstep(1.5, 4.5, t.x)), vec2f(0.0), 0.0, air_cover(tower, dot_));
  c = stand_over(c, stone * 1.2, vec2f(-0.3, 0.4), 0.0, air_cover(min(air_box(vec2f(abs(t.x) - 4.4, t.y - 17.0), vec2f(0.6, 17.0)), abs(air_box(t - vec2f(0.0, 27.0), vec2f(4.7, 0.25)))), dot_));
  c = stand_over(c, vec3f(0.05), vec2f(0.0), 0.0, air_cover(air_box(vec2f(abs(t.x) - 1.5, t.y - 33.0), vec2f(0.75, 3.2)), dot_));
  c = stand_over(c, vec3f(0.5, 0.42, 0.2), vec2f(0.0), 0.0, air_cover(length(t - vec2f(0.0, 23.5)) - 1.5, dot_));
  let spire = (abs(t.x) - 4.6 * (74.0 - t.y) / 34.0) * 0.99;
  c = stand_over(c, vec3f(0.10, 0.155, 0.14) * (0.8 + 0.3 * grain), vec2f(clamp(0.23 * t.x, -0.75, 0.75), 0.15), 0.0, air_cover(max(spire, 40.0 - t.y), dot_));
  return stand_over(c, vec3f(0.3), vec2f(0.0), 0.0, air_cover(min(air_box(t - vec2f(0.0, 74.6), vec2f(0.12, 1.4)), air_box(t - vec2f(0.0, 75.0), vec2f(0.6, 0.12))), dot_));
}
// A lattice mast held by ropes: `at` is from its foot. Its steel is thinner than a pixel, so it covers a part of one.
fn plain_mast(at: vec2f, dot_: f32) -> Stand {
  let half_ = 0.9;
  let high = 120.0;
  let soft = max(dot_, 0.12);
  let bar = 0.20 / soft;
  var steel = min(1.0, bar * (exp(-pow((abs(at.x) - half_) / soft, 2.0)) +
    0.55 * exp(-pow((abs(abs(fract(at.y / 3.6) * 3.6 - 1.8) - 0.9 - at.x) * 0.7) / soft, 2.0)) * step(abs(at.x), half_)));
  steel *= smoothstep(high, high - 1.0, at.y) * smoothstep(-0.5, 0.5, at.y);
  var c = stand_over(stand_none(), mix(vec3f(0.42, 0.10, 0.065), vec3f(1.05), step(0.5, fract(at.y / 34.3))), vec2f(-0.4, 0.0), 0.0, 0.92 * steel);
  for (var k = 1; k < 4; k++) {
    let top = 38.5 * f32(k);
    let out = select(42.0, 68.0, k == 3);
    let sag = 1.6 * sin(clamp(abs(at.x) / out, 0.0, 1.0) * 3.14159);
    let rope = abs(at.y - top * (1.0 - abs(at.x) / out) + sag) * out / length(vec2f(top, out));
    c = stand_over(c, vec3f(0.3), vec2f(0.0, 0.5), 0.0, 0.30 * min(1.0, 0.09 / soft) * 3.0 * exp(-rope * rope / (soft * soft)) * step(abs(at.x), out) * step(0.0, at.y));
  }
  // The hut with the transmitter, behind a fence.
  c = stand_over(c, vec3f(0.17, 0.17, 0.16), vec2f(0.0), 0.0, air_cover(air_box(at - vec2f(9.0, 1.7), vec2f(4.2, 1.7)), dot_));
  return stand_over(c, vec3f(0.14), vec2f(0.0, 0.6), 0.0, air_cover(air_box(at - vec2f(9.0, 3.5), vec2f(4.5, 0.2)), dot_));
}

// Something of the scene in its own metres, from its foot, however it was moved, turned or resized.
fn plain_own(world: vec2f, thing: vec4f, foot: f32) -> vec2f {
  let off = air.things[4].w * (world - thing.xy) / max(thing.w, 1e-3);
  let c = cos(thing.z);
  let s = sin(thing.z);
  return vec2f(c * off.x + s * off.y, foot - (c * off.y - s * off.x));
}

// How much of the bolt's light reaches a place of the ground (to the right, and away from the eye) past the houses and trees of
// the rows before it. They stand up into the lower part of the channel, so their shadows point away from it and fade with the way.
fn plain_shade(at: vec2f, flash: vec3f) -> f32 {
  if (flash.x <= 0.003) {
    return 1.0;
  }
  let foot = vec2f(flash.y, PLAIN_FAR + flash.z);
  let way = at - foot;
  let far = length(way);
  var hidden = 0.0;
  for (var k = 0; k < 5; k++) {
    let row = array(vec4f(0.66, -150.0, 190.0, 4.0), vec4f(0.86, -165.0, 170.0, 11.0), vec4f(1.22, -262.0, 58.0, 23.0), vec4f(1.30, -45.0, 50.0, 31.0), vec4f(2.30, -262.0, 32.0, 57.0))[k];
    // Where the light to that place crosses the row.
    let t = (PLAIN_FAR / row.x - foot.y) / select(way.y, 1e-3, abs(way.y) < 1e-3);
    if (t <= 0.0 || t >= 1.0) {
      continue;
    }
    let x = foot.x + t * way.x - row.y / row.x;
    if (abs(x) > row.z) {
      continue;
    }
    let lot = floor(x / 20.0);
    let kind = vec2f(country_hash(vec2f(lot, row.w)), country_hash(vec2f(lot + 45.0, row.w)));
    let middle = 20.0 * (lot + 0.5) - 3.0 * (country_hash(vec2f(lot + 21.0, row.w)) - 0.5);
    let gap = floor(x / 20.0 + 0.5);
    let grown = country_hash(vec2f(gap, row.w + 60.0));
    let tree = 20.0 * gap - 5.0 * (grown - 0.5);
    let soft = 0.6 + 2.5 * (1.0 - t);
    let house = 9.5 * smoothstep(6.5 + soft, 6.5 - soft, abs(x - middle)) * step(kind.y, 0.85);
    let crown = (7.0 + 8.0 * grown) * smoothstep(3.6 + soft, 3.6 - soft, abs(x - tree)) * step(0.30, grown);
    hidden = max(hidden, atan(max(house, crown) / ((1.0 - t) * far)) / atan(340.0 / far));
  }
  return 1.0 - min(hidden, 1.0);
}

// The wet ground, which runs back to the horizon. `p` is where the line of sight meets the bolt's plane.
fn plain_ground(p: vec2f, dot_: f32, flash: vec3f) -> vec3f {
  let scale = max((PLAIN_EYE - p.y) / PLAIN_EYE, 0.01);
  let at = vec2f(p.x / scale, PLAIN_FAR / scale);
  let soft = vec2f(dot_ / scale, dot_ * PLAIN_FAR / (PLAIN_EYE * scale * scale));
  // A lane from the eye to the church, two ruts full of water.
  let bend = at.x - (-126.0 + 0.150 * (PLAIN_FAR - at.y) + 5.0 * sin(at.y / 74.0) * smoothstep(100.0, 300.0, at.y) * smoothstep(850.0, 600.0, at.y));
  let blurred = 0.45 * soft.x + 0.10 * soft.y;
  let lane = 1.0 - smoothstep(1.9, 2.5 + blurred, abs(bend) + 0.5 * (country_noise(at / vec2f(0.9, 6.0)) - 0.5));
  let rut = lane * (1.0 - smoothstep(0.25, 0.75 + blurred, abs(abs(bend) - 0.95)));
  let pools = smoothstep(0.50, 0.62, country_octaves(at / vec2f(3.0, 26.0) + 2.0) + 0.18 * rut);
  // Fields far off; close by one stands in high grass, row before row.
  let tufts = country_octaves(vec2f(at.x / 5.0, at.y / 40.0) + 8.0);
  let close = smoothstep(2.0, 4.2, scale);
  var own = country_fields(at + vec2f(60.0, 40.0), soft) * (0.65 + 0.70 * tufts);
  own = mix(own, vec3f(0.105, 0.080, 0.056) * (0.55 + 0.9 * country_octaves(at / vec2f(0.8, 5.0))), lane);
  var tip = 0.0;
  var grass = 0.0;
  if (close > 0.0) {
    let first = floor(log(scale) / 0.045);
    for (var k = 9.0; k >= 0.0; k -= 1.0) {
      let s = exp(0.045 * (first + k));
      let x = p.x / s + 7.7 * (first + k);
      let high = (p.y - PLAIN_EYE * (1.0 - s)) / s;
      let bare = 1.0 - smoothstep(2.2, 3.4, abs(p.x / s - (-126.0 + 0.150 * (PLAIN_FAR - PLAIN_FAR / s) + 5.0 * sin(PLAIN_FAR / (74.0 * s)) * smoothstep(100.0, 300.0, PLAIN_FAR / s))));
      let lean = x + 0.35 * high * (country_noise(vec2f(x / 1.7, first + k)) - 0.2);
      let stem = country_noise(vec2f(lean / 0.055, first + k));
      let tall = (0.30 + 0.75 * stem * stem + 0.45 * country_noise(vec2f(x / 2.1, first + k + 0.5))) * (1.0 - 0.93 * bare);
      if (high < tall) {
        tip = clamp(high / max(tall, 0.05), 0.0, 1.0);
        let hue = country_noise(vec2f(lean / 0.11 + 31.0, first + k));
        let blade = mix(vec3f(0.070, 0.095, 0.032), vec3f(0.21, 0.19, 0.085), hue * hue) * (0.10 + 0.95 * tip * tip) * (0.55 + 0.8 * stem);
        grass = close * (1.0 - bare);
        own = mix(own, blade, grass);
        break;
      }
    }
  }
  // It is grey under the cloud; the light in the west rakes over its wet blades.
  let wet = 0.75 * pools * rut * (1.0 - grass);
  let mirrored = vec2f(p.x, 2.0 * PLAIN_EYE - p.y);
  let west = plain_west(vec2f(p.x, PLAIN_EYE + 26.0 + 30.0 * scale));
  let haze = exp(-scale / 0.10);
  let off_ = vec2f(at.x - flash.y, at.y - PLAIN_FAR - flash.z);
  let far = length(off_);
  let burst = flash.x * ((3.2 / (1.0 + far * far / 14000.0) + 0.55 * exp(-far / 700.0)) * plain_shade(at, flash) + 0.20);
  var colour = own * (vec3f(0.105, 0.125, 0.170) + 0.34 * west * (0.35 + 0.9 * mix(tufts, tip, grass)) + PLAIN_FLASH * burst);
  // Water shows the sky low over the far side, and the channel as a long streak towards the eye.
  let ripple = 11.0 * (country_octaves(vec2f(at.x / 0.7, at.y / 5.0) + 4.0) - 0.5);
  let off = p.x + ripple - flash.y;
  let streak = flash.x * (2.6 * exp(-off * off / 14.0) + 0.55 * exp(-abs(off) / 26.0) + 0.05);
  let sheen = 0.62 * plain_west(mirrored + vec2f(ripple, 0.0)) + PLAIN_FLASH * streak;
  colour = mix(colour, sheen, 0.86 * wet);
  colour += PLAIN_FLASH * streak * 0.008 * (0.3 + 1.4 * tip) + 0.030 * west * (1.0 - close) * tufts;
  return mix(colour, 0.40 * plain_west(vec2f(p.x, PLAIN_EYE + 14.0)) + 0.05 * PLAIN_FLASH * flash.x, 0.7 * haze);
}

// Houses, trees and lamps of the village in one row that is `scale` times as large as in the bolt's plane, `half_` metres to
// both sides of `mid`.
fn plain_row(behind: vec4f, p: vec2f, dot_: f32, flash: vec3f, scale: f32, mid: f32, half_: f32, seed: f32, thin: f32) -> vec4f {
  let at = vec2f((p.x - mid) / scale, (p.y - PLAIN_EYE * (1.0 - scale)) / scale);
  if (abs(at.x) > half_ + 12.0 || at.y > 21.0 || at.y < -1.5) {
    return behind;
  }
  var colour = behind;
  let soft = dot_ / scale;
  let lot = floor(at.x / 20.0);
  let kind = vec3f(country_hash(vec2f(lot, seed)), country_hash(vec2f(lot + 21.0, seed)), country_hash(vec2f(lot + 45.0, seed)));
  let own = vec2f(at.x - 20.0 * (lot + 0.5) + 3.0 * (kind.y - 0.5), at.y);
  // Trees behind the houses, then a hedge before them.
  let gap = floor(at.x / 20.0 + 0.5);
  let grown = country_hash(vec2f(gap, seed + 60.0));
  let beside = vec2f(at.x - 20.0 * gap + 5.0 * (grown - 0.5), at.y);
  if (grown > 0.30 && abs(20.0 * gap) < half_) {
    colour = plain_put(colour, country_tree(beside, 7.0 + 8.0 * grown, 13.0 * gap + seed, soft), p, scale, flash, 0.0);
  }
  if (kind.z < thin && abs(20.0 * (lot + 0.5)) < half_) {
    let lit = step(0.46, country_hash(vec2f(lot, seed) + floor(own.x / 2.45 + 0.5) + 9.0 * step(2.6, own.y)));
    colour = plain_put(colour, country_house(own, fract(kind * 1.31), soft), p, scale, flash, lit);
  }
  let hedge = select(-1.0, country_wood(at + vec2f(7.0 * seed, 0.0), 1.9, seed), country_noise(vec2f(at.x / 13.0, seed)) < 0.58);
  let leaf = country_octaves(at / 0.45);
  let bush = Stand(vec3f(0.050, 0.070, 0.028) * (0.5 + leaf), vec2f(0.7 * (leaf - 0.5), 0.5), 0.0, smoothstep(-soft, soft, hedge) * smoothstep(-0.3, 0.1, at.y));
  colour = plain_put(colour, bush, p, scale, flash, 0.0);
  let lamp = beside - vec2f(-4.0, 4.6);
  colour += vec4f(1.0, 0.55, 0.2, 0.0) * step(0.55, fract(7.0 * grown)) * step(abs(20.0 * gap), half_) * (1.6 * exp(-dot(lamp, lamp) / max(0.03, 0.7 * soft * soft)) + 0.10 * exp(-dot(lamp, lamp) / 6.0));
  return colour;
}

// All that stands on the plain, and the plain: colour and how much of the sky it hides.
fn plain_land(world: vec2f, p: vec2f, dot_: f32, flash: vec3f) -> vec4f {
  let mast = air.things[1];
  let foot = plain_own(world, mast, air.things[4].x);
  let under = smoothstep(PLAIN_EYE + 0.3 * dot_, PLAIN_EYE - 0.3 * dot_, p.y);
  var c = vec4f(0.0, 0.0, 0.0, 1.0);
  if (p.y < PLAIN_NEAR) {
    if (under > 0.0) {
      c = vec4f(under * plain_ground(p, dot_, flash), 1.0 - under);
    }
    // Woods along the fields, farther off and smaller.
    for (var k = 0; k < 2; k++) {
      let s = vec2f(0.22, 0.45)[k];
      let at = vec2f(p.x / s, (p.y - PLAIN_EYE * (1.0 - s)) / s);
      if (at.y > 24.0 || at.y < -2.0) {
        continue;
      }
      let patch_ = smoothstep(0.40, 0.62, country_noise(vec2f(at.x / 210.0 + 5.0 * f32(k), 1.5 + f32(k))));
      let depth = country_wood(at, 4.0 + 13.0 * patch_, 3.0 * f32(k));
      let cover = smoothstep(-dot_ / s, dot_ / s, depth) * smoothstep(-0.8, 0.3, at.y + 0.6 * country_noise(vec2f(at.x / 3.0, 2.0)));
      let leaf = country_octaves(at / 1.7);
      let what = Stand(vec3f(0.055, 0.075, 0.028) * (0.5 + leaf), vec2f(0.8 * (leaf - country_octaves((at + vec2f(-0.6, 0.6)) / 1.7)), 0.45 * exp(-depth / 3.0)), 0.0, cover);
      c = mix(c, vec4f(mix(plain_lit(what, p, s, flash), 0.24 * plain_west(vec2f(p.x, PLAIN_EYE + 20.0)), 0.6 * (1.0 - s)), 0.0), cover);
    }
  }
  if (p.y < PLAIN_NEAR) {
    c = plain_row(c, p, dot_, flash, 0.66, -150.0, 190.0, 4.0, 0.8);
    c = plain_row(c, p, dot_, flash, 0.86, -165.0, 170.0, 11.0, 0.8);
  }
  if (mast.w > 0.0 && abs(foot.x) < 72.0 && foot.y < 124.0 && foot.y > -1.0) {
    c = plain_put(c, plain_mast(foot, dot_ / mast.w), p, 1.0, flash * vec3f(1.6, 1.0, 1.0), 0.0);
    // Its lamps warn aircraft.
    for (var j = 1; j < 4; j++) {
      let lamp = foot - vec2f(0.0, 39.7 * f32(j));
      let far2 = dot(lamp, lamp);
      c += vec4f(1.0, 0.07, 0.03, 0.0) * (2.2 * exp(-far2 / max(0.5, dot_ * dot_)) + 0.12 * exp(-far2 / 22.0));
    }
  }
  if (p.y < PLAIN_NEAR) {
    let church = air.things[2];
    if (church.w > 0.0) {
      let at = plain_own(world, church, air.things[4].y);
      if (abs(at.x) < 34.0 && at.y < 78.0) {
        c = plain_put(c, plain_church(at, dot_ / church.w), p, 1.0, flash, 0.62);
      }
    }
    let tree = air.things[3];
    if (tree.w > 0.0) {
      c = plain_put(c, country_tree(plain_own(world, tree, air.things[4].z), 32.0, 3.0, dot_ / tree.w), p, 1.0, flash, 0.0);
    }
    c = plain_row(c, p, dot_, flash, 1.22, -262.0, 58.0, 23.0, 0.85);
    c = plain_row(c, p, dot_, flash, 1.30, -45.0, 50.0, 31.0, 0.7);
    c = plain_row(c, p, dot_, flash, 2.30, -262.0, 32.0, 57.0, 0.95);
  }
  return vec4f(c.rgb, 1.0 - c.w);
}
@fragment
fn lightning_land(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy * air.coarse);
  let dot_ = 0.7 * air.things[4].w * length(v_world((pixel.xy + vec2f(1.0, 0.0)) * air.coarse) - world);
  return plain_land(world, plain_at(world), dot_, vec3f(0.0));
}

// Rain close by: streaks as wide as `lane` metres of the bolt's plane allow, which a flash shows best.
fn plain_rain(p: vec2f, lane: f32, dot_: f32) -> f32 {
  let long = 21.0 * lane;
  let fall = vec2f(p.x - 0.14 * p.y, p.y + 190.0 * lane * air.time);
  let own = floor(fall.x / lane);
  let run = fall.y / long + country_hash(vec2f(own, 2.0 + lane));
  let drop = fract(run);
  let across = (fract(fall.x / lane) - 0.2 - 0.6 * country_hash(vec2f(own, 7.0))) * lane;
  let wide = max(0.022 * lane, 0.8 * dot_);
  return step(0.5, country_hash(vec2f(own, floor(run)))) * exp(-across * across / (wide * wide)) * smoothstep(0.0, 0.10, drop) * smoothstep(0.42, 0.16, drop) * 0.022 * lane / wide;
}

@fragment
fn lightning_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy);
  let metres = air.things[4].w;
  let dot_ = 0.7 * metres * length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  let p = plain_at(world);
  let still = plain_still(pixel.xy, air.still.w);
  let sky = textureSampleLevel(airBackdrop, airLinear, still, 0.0);
  // The solver's flash, and where the bolt came down; before any has it is dark.
  let flash = vec3f(airWords[air.words.y + 3u * u32(air.x.w) * u32(air.y.w)], air.things[5].xy);
  var land = textureLoad(airFog, vec2i(plain_still(pixel.xy, air.coarse) * view.transform1.yz), 0);
  if (flash.x > 0.003 && land.a > 0.0) {
    land = plain_land(world, p, dot_, flash);
  }
  var colour = sky.rgb + sky.a * flash.x * PLAIN_FLASH * (0.6 + 0.4 * exp(-sky.a));
  let bolt = textureLoad(airState, vec2i(pixel.xy), 0);
  // Rain and air all round the channel take its light; between bolts the cloud flickers from within.
  var round_ = 0.0;
  if (flash.x > 0.003) {
    var far = 1e4;
    for (var k = 6; k < 17; k++) {
      let from_ = plain_seen(air.things[k].xyz);
      let way = plain_seen(air.things[k + 1].xyz) - from_;
      far = min(far, length(p - from_ - way * clamp(dot(p - from_, way) / max(dot(way, way), 1e-3), 0.0, 1.0)));
    }
    round_ = 0.30 * flash.x * exp(-far / 48.0);
  } else {
    let cell = clamp(air_cell(world), vec2f(0.0), vec2f(air.x.w, air.y.w) - 1.001);
    let at = vec2i(cell);
    let f = cell - floor(cell);
    round_ = mix(mix(lightning_word(0u, at), lightning_word(0u, at + vec2i(1, 0)), f.x), mix(lightning_word(0u, at + vec2i(0, 1)), lightning_word(0u, at + vec2i(1, 1)), f.x), f.y);
  }
  // While a bolt that was asked for still grows, the cloud glows where it will leave it.
  colour += 0.26 * sky.a * air.things[5].w * PLAIN_FLASH;
  colour += vec3f(0.30, 0.33, 0.78) * round_ * (0.25 + 1.0 * sky.a);
  colour = colour * (1.0 - land.a) + land.rgb;
  colour += vec3f(0.42, 0.42, 1.0) * (bolt.z * (0.16 + 0.95 * flash.x) + 0.34 * bolt.w);
  colour = mix(colour, vec3f(0.80, 0.80, 1.45), smoothstep(0.05, 0.6, bolt.y));
  colour = mix(colour, vec3f(1.0, 1.0, 1.35) * (0.75 + 3.6 * flash.x), smoothstep(0.03, 0.5, bolt.x));
  let lights = 0.020 + 0.42 * flash.x / (1.0 + pow((p.x - flash.y) / 240.0, 2.0));
  colour += vec3f(0.62, 0.70, 0.92) * lights * (plain_rain(p, 3.3, dot_) + 0.7 * plain_rain(p + 40.0, 1.7, dot_));
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
