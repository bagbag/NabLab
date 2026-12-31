// The light on solid bodies (model/solid-shapes.ts) and what they are made of: one sun with shadows, what stands
// around it, and what glows. The scene brings `SUNLIGHT` and `around(n, rough)`, the light that comes from the way a face
// looks (`rough` 1 takes from all sides; under an open sky: fields/solid-sky.wgsl), chooses a `Look` for each piece, and
// gives the light of whatever glows. World: metres, y up; the eye looks level, its picture slides up and
// down as with a shifted lens, so that upright things stand upright.
struct Eye {
  at: vec4f, // and seconds
  right: vec4f, // and the pixels that a metre covers one metre off
  ahead: vec4f, // and the pixels of the picture for one of the window, along each side
  middle: vec4f, // the pixel that looks straight ahead; the picture's width and height
  sun_right: vec4f, // the sun's own picture: across, up and toward it, each a share of its half width a metre
  sun_up: vec4f, // the last numbers of both are where the window has the picture's left upper corner
  sun: vec4f, // and how much of the shadows' depth a metre takes
  sun_middle: vec4f, // and how many times larger than a machine of ten metres it all is
}
@group(1) @binding(0) var<uniform> eye: Eye;
@group(3) @binding(0) var shadows: texture_depth_2d;
@group(3) @binding(1) var beside: sampler_comparison;
const NEAREST = 0.2;

/** On the picture; nearer things have the larger depth, down to 0 without end. */
fn shown_at(p: vec3f) -> vec4f {
  let d = p - eye.at.xyz;
  let far = dot(d, eye.ahead.xyz);
  let size = eye.middle.zw;
  return vec4f(2.0 * eye.right.w * dot(d, eye.right.xyz) / size.x + (2.0 * eye.middle.x / size.x - 1.0) * far,
    2.0 * eye.right.w * d.y / size.y + (1.0 - 2.0 * eye.middle.y / size.y) * far, NEAREST, far);
}
/** A place of the window in the picture. */
fn in_picture(at: vec4f) -> vec4f { return vec4f((at.xy - vec2f(eye.sun_right.w, eye.sun_up.w)) * eye.ahead.w, at.zw); }
/** The way of sight through a pixel, as far as it gets on one metre ahead. */
fn sight(at: vec2f) -> vec3f {
  return eye.ahead.xyz + (eye.right.xyz * (at.x - eye.middle.x) - vec3f(0.0, 1.0, 0.0) * (at.y - eye.middle.y)) / eye.right.w;
}
fn shadow_at(p: vec3f) -> vec3f {
  let d = p - eye.sun_middle.xyz;
  return vec3f(dot(d, eye.sun_right.xyz), dot(d, eye.sun_up.xyz), 0.5 + eye.sun.w * dot(d, eye.sun.xyz));
}
/** Chance at each place of a lattice that goes on without end, and at its neighbors in y, in z and in both. */
@group(1) @binding(1) var chances: texture_3d<f32>;
fn noise3(p: vec3f) -> f32 {
  let i = vec3i(floor(p));
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let last = vec3i(textureDimensions(chances)) - 1;
  // Mixed here, as a sampler's steps would show in the dents of metal close up.
  let a = mix(textureLoad(chances, i & last, 0), textureLoad(chances, (i + vec3i(1, 0, 0)) & last, 0), w.x);
  let b = mix(a.xz, a.yw, w.y);
  return mix(b.x, b.y, w.z);
}
/** The same for what is soft, mixed by the sampler in a single look: flames ask for it dozens of times in a pixel. */
fn soft3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = p - i;
  return textureSampleLevel(chances, evenly, (i + f * f * (3.0 - 2.0 * f) + 0.5) / vec3f(textureDimensions(chances)), 0.0).x;
}
/** What of the sun reaches a place. */
fn sunny(p: vec3f, n: vec3f) -> f32 {
  let at = shadow_at(p + 0.012 * n + 0.004 * eye.sun.xyz);
  if (max(abs(at.x), abs(at.y)) > 0.99) { return 1.0; }
  let uv = vec2f(0.5 + 0.5 * at.x, 0.5 - 0.5 * at.y);
  // Four places askew round the middle, each already the mean of four.
  let a = vec2f(1.35, 0.45) / vec2f(textureDimensions(shadows));
  let b = vec2f(-0.45, 1.35) / vec2f(textureDimensions(shadows));
  return 0.25 * (textureSampleCompareLevel(shadows, beside, uv + a, at.z) + textureSampleCompareLevel(shadows, beside, uv - a, at.z)
    + textureSampleCompareLevel(shadows, beside, uv + b, at.z) + textureSampleCompareLevel(shadows, beside, uv - b, at.z));
}
/** A film's curve: shade keeps its steps, fire and sky run out softly; then as a screen takes it. */
fn exposed(light: vec3f) -> vec3f {
  let x = 0.92 * light;
  let y = x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14);
  return pow(clamp(y, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
}

struct Look { color: vec3f, metal: f32, rough: f32, n: vec3f, glows: vec3f }
/** Light on a face. `glow` is what shines on it beside sun and sky, `open` how much of the sky it sees. */
fn lit(look: Look, p: vec3f, way: vec3f, glow_: vec3f, open: f32) -> vec3f {
  let n = look.n;
  let v = -way;
  let nv = clamp(dot(n, v), 0.02, 1.0);
  // Where the way a face looks changes within a pixel, its shine is that much broader: nothing glitters as it rolls.
  let bends = dot(dpdx(n), dpdx(n)) + dot(dpdy(n), dpdy(n));
  let rough = sqrt(sqrt(clamp(pow(look.rough, 4.0) + min(0.25, 0.5 * bends), 0.0004, 1.0)));
  let bare = mix(vec3f(0.04), look.color, look.metal);
  let dull = look.color * (1.0 - look.metal);
  let nl = max(0.0, dot(n, eye.sun.xyz));
  var out = look.glows;
  if (nl > 0.0) {
    let h = normalize(eye.sun.xyz + v);
    let a = rough * rough;
    let nh = max(0.0, dot(n, h));
    let d = a * a / (3.14159 * pow(nh * nh * (a * a - 1.0) + 1.0, 2.0));
    let g = 0.5 / mix(2.0 * nl * nv, nl + nv, a);
    let f = bare + (1.0 - bare) * pow(1.0 - max(0.0, dot(h, v)), 5.0);
    out += SUNLIGHT * nl * sunny(p, n) * (dull / 3.14159 * 1.25 + min(vec3f(12.0), d * g * f));
  }
  let glance = bare + (max(vec3f(1.0 - rough), bare) - bare) * pow(1.0 - nv, 5.0);
  out += (dull * around(n, 1.0) + glance * mix(1.0, 1.2, look.metal) * around(reflect(way, n), rough)) * open;
  return out + glow_ * (dull + 0.55 * bare * (1.0 - 0.6 * rough));
}

// ---- What things are made of. `own` is a place on the piece itself, so that marks stay on it as it moves.
struct Touch { own: vec3f, n: vec3f, chance: f32, dust: f32, foot: f32, broad: f32, small: f32, fine: f32 }
fn touch_at(own: vec3f, n: vec3f, chance: f32, dust: f32) -> Touch {
  let foot = length(fwidth(own)) + 1e-5;
  // Askew, so that no pattern lies along the edges of a piece.
  let askew = mat3x3f(0.80, 0.36, -0.48, -0.60, 0.48, -0.64, 0.0, 0.80, 0.60) * own;
  let broad = 0.65 * noise3(askew * 5.0 + chance * 40.0) + 0.35 * noise3(askew * 13.0);
  // What gets smaller than a pixel passes into its mean.
  var small = 0.5;
  var fine = 0.5;
  if (foot < 0.046) { small = mix(0.5, noise3(askew * 34.0 + 7.0), min(1.4 - foot * 30.0, 1.0)); }
  if (foot < 0.0077) { fine = mix(0.5, noise3(own * 210.0), min(1.4 - foot * 180.0, 1.0)); }
  return Touch(own, n, chance, dust * (0.35 + 0.65 * broad) * (0.55 + 0.45 * max(0.0, n.y)), foot, broad, small, fine);
}
/** Small unevenness of a surface, from heights `h` in metres as they change over the picture. */
fn dented(s: Touch, h: f32) -> vec3f {
  let dx = dpdx(s.own);
  let dy = dpdy(s.own);
  // In the piece's own frame the lengths are the same, so the slope is worked out along the face in the picture.
  let a = max(dot(dx, dx), 1e-12);
  let b = max(dot(dy, dy), 1e-12);
  let up = vec3f(0.0, 1.0, 0.0);
  let side = eye.right.xyz;
  let slope = clamp(vec2f(dpdx(h) / sqrt(a), -dpdy(h) / sqrt(b)), vec2f(-0.6), vec2f(0.6));
  return normalize(s.n - slope.x * (side - s.n * dot(side, s.n)) - slope.y * (up - s.n * dot(up, s.n)));
}
/** Enamel, wiped with oil: streaks run down it. */
fn enamel(s: Touch, color: vec3f) -> Look {
  let runs = noise3(vec3f(s.own.x * 26.0, s.own.y * 1.6, s.own.z * 26.0));
  var c = color * (0.85 + 0.35 * s.broad);
  c = mix(c, vec3f(0.120, 0.095, 0.070), 0.42 * s.dust + 0.05 * smoothstep(0.6, 0.9, runs));
  return Look(c, 0.0, clamp(0.24 + 0.22 * runs * s.broad + 0.45 * s.dust + 0.06 * s.fine, 0.1, 0.95), dented(s, 0.0009 * s.broad + 0.00012 * s.small), vec3f(0.0));
}
/** Turned and polished steel, with the marks of the tool, fingers and oil. */
fn steel(s: Touch) -> Look {
  var marks = 0.5;
  if (s.foot < 0.0024) { marks = mix(0.5, noise3(vec3f(s.own.x * 6.0, s.own.y * 700.0, s.own.z * 6.0)), min(1.2 - s.foot * 500.0, 1.0)); }
  let oil = smoothstep(0.45, 0.75, s.broad * 0.65 + s.small * 0.35);
  return Look(mix(vec3f(0.76, 0.755, 0.74), vec3f(0.50, 0.46, 0.40), 0.55 * oil), 1.0, 0.24 + 0.14 * oil + 0.10 * marks + 0.06 * s.fine, dented(s, 0.00025 * s.small), vec3f(0.0));
}
fn brass(s: Touch) -> Look {
  let c = mix(vec3f(0.86, 0.60, 0.25), vec3f(0.40, 0.25, 0.095), 0.50 * smoothstep(0.42, 0.8, s.broad * 0.5 + s.small * 0.5));
  return Look(c, 1.0, 0.18 + 0.20 * s.small, dented(s, 0.0006 * s.broad), vec3f(0.0));
}
/** Copper: `burnt` 0 is bright, 1 dark with soot. */
fn copper(s: Touch, burnt: f32) -> Look {
  let c = mix(vec3f(0.80, 0.36, 0.215), vec3f(0.235, 0.105, 0.070), burnt * (0.5 + smoothstep(0.35, 0.8, s.broad * 0.6 + s.small * 0.4)) / 1.5);
  return Look(c, 0.9, 0.28 + 0.25 * s.small * burnt, dented(s, 0.0008 * s.broad + 0.0003 * s.small), vec3f(0.0));
}
fn rusty(s: Touch) -> Look {
  let c = mix(vec3f(0.155, 0.075, 0.042), vec3f(0.080, 0.050, 0.038), s.small) * (0.8 + 0.4 * s.broad);
  return Look(c, 0.1, 0.80, dented(s, 0.0014 * s.small), vec3f(0.0));
}
/** Wood with its grain along x, or along z where `lies` is 1. */
fn wood(s: Touch, light: vec3f, dark: vec3f, lies: f32) -> Look {
  let p = mix(s.own, s.own.zyx, lies);
  let grain = noise3(vec3f(p.x * 3.0, p.y * 90.0, p.z * 60.0) + s.chance * 30.0);
  let cracks = smoothstep(0.62, 0.80, noise3(vec3f(p.x * 1.3, p.y * 40.0, p.z * 34.0) + s.chance * 70.0));
  return Look(mix(light, dark, grain) * (0.75 + 0.5 * s.chance) * (1.0 - 0.6 * cracks), 0.0, 0.80, dented(s, 0.0015 * (grain - cracks)), vec3f(0.0));
}
/** A face sawn through to show what is inside: matt paint, as museums do it. */
fn sawn(s: Touch, color: vec3f) -> Look { return Look(color * (0.90 + 0.14 * s.small + 0.08 * s.broad), 0.0, 0.50, s.n, vec3f(0.0)); }

// ---- The passes that finish a picture: a half-size one for the shade in corners, then both together.
@group(3) @binding(2) var painted: texture_2d<f32>;
@group(3) @binding(3) var deep: texture_depth_2d;
@group(3) @binding(4) var shaded: texture_2d<f32>;
/** m ahead of the eye. */
fn far_at(at: vec2i) -> f32 { return NEAREST / max(textureLoad(deep, clamp(at, vec2i(0), vec2i(textureDimensions(deep)) - 1), 0), 1e-6); }
@vertex fn finish_vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
/** Past all that the shade is worked out for and its reach, in times `sun_middle.w`. */
const FARTHEST = 48.0;
@group(3) @binding(2) var apart: texture_2d<f32>;
/**
 * How far off every other pixel along each side is: `corners` looks far about in them, and near ones then lie close
 * together in memory. Two bytes each, as fine steps of the farthest that still matters.
 */
@fragment fn halve_fragment(@builtin(position) at_: vec4f) -> @location(0) vec4f {
  let steps = 255.0 * min(far_at(vec2i(at_.xy * 2.0)) / (FARTHEST * eye.sun_middle.w), 1.0);
  return vec4f(floor(steps) / 255.0, fract(steps), 0.0, 1.0);
}
/** The place in the picture whose depth stands here in the halved one. */
fn unhalved(at: vec2i) -> vec2f { return 2.0 * vec2f(at) + 1.0; }
/** The same in full precision, for the slope of a face: its neighbors are too alike for the halved ones. */
fn halved_at(at: vec2i) -> f32 { return far_at(2 * clamp(at, vec2i(0), vec2i(textureDimensions(apart)) - 1) + 1); }
@fragment fn corners_fragment(@builtin(position) at_: vec4f) -> @location(0) vec4f {
  let at = vec2i(at_.xy);
  let far = halved_at(at);
  // Farther off the shade would be a pixel or two wide.
  let large = eye.sun_middle.w;
  if (far > 45.0 * large) { return vec4f(1.0, 0.0, 0.0, 1.0); }
  let p = sight(unhalved(at)) * far;
  let l = halved_at(at - vec2i(1, 0)); let r = halved_at(at + vec2i(1, 0));
  let u = halved_at(at - vec2i(0, 1)); let d = halved_at(at + vec2i(0, 1));
  let px_ = sight(unhalved(at) + vec2f(2.0, 0.0)) * r - p;
  let mx = p - sight(unhalved(at) - vec2f(2.0, 0.0)) * l;
  let py = sight(unhalved(at) + vec2f(0.0, 2.0)) * d - p;
  let my = p - sight(unhalved(at) - vec2f(0.0, 2.0)) * u;
  let n = normalize(cross(select(mx, px_, abs(r - far) < abs(l - far)), select(my, py, abs(d - far) < abs(u - far)))) * -1.0;
  let looks = select(n, -n, dot(n, p) > 0.0);
  let start = 6.2831853 * fract(52.9829189 * fract(dot(floor(at_.xy), vec2f(0.06711056, 0.00583715))));
  var dark = 0.0;
  let reach = 0.42 * large;
  let last = vec2i(textureDimensions(apart)) - 1;
  let fine = vec2f(1.0, 1.0 / 255.0) * FARTHEST * large;
  for (var k = 0; k < 10; k++) {
    let t = (f32(k) + 0.5) / 10.0;
    let a = start + f32(k) * 2.39996;
    let o = at + vec2i(round(0.5 * vec2f(cos(a), sin(a)) * t * min(reach * eye.right.w / far, 260.0)));
    let q = sight(unhalved(o)) * dot(textureLoad(apart, clamp(o, vec2i(0), last), 0).xy, fine) - p;
    let d2 = dot(q, q);
    dark += max(0.0, dot(q, looks) - 0.004 * far * 0.1) / (d2 + 0.004 * large * large) * sqrt(d2) * smoothstep(reach * reach * 2.0, 0.0, d2);
  }
  return vec4f(clamp(1.0 - 2.3 * dark / 10.0, 0.0, 1.0), far, 0.0, 1.0);
}
fn painted_at(what: texture_2d<f32>, at: vec2f) -> vec4f { return textureSampleLevel(what, evenly, at / eye.middle.zw, 0.0); }
/** A picture without steps on its edges: from a finer one the mean, else a mean along the edge (Lottes' fast approximate one). */
fn smoothed(what: texture_2d<f32>, at: vec2f) -> vec4f {
  let here = painted_at(what, at);
  if (eye.ahead.w > 1.5) { return here; }
  // Green stands for brightness. Each look brings four pixels: up and left of this one, then right and below.
  let mid = clamp(at, vec2f(1.5), eye.middle.zw - 1.5);
  let g = textureGather(1, what, evenly, (mid - 0.5) / eye.middle.zw);
  let h = textureGather(1, what, evenly, (mid + 0.5) / eye.middle.zw);
  let low = min(min(min(g.x, g.y), min(g.z, g.w)), min(h.x, min(h.y, h.z)));
  let high = max(max(max(g.x, g.y), max(g.z, g.w)), max(h.x, max(h.y, h.z)));
  if (high - low < max(0.045, 0.14 * high)) { return here; }
  var way = 2.0 * vec2f(h.x - g.z, g.x - h.z);
  way = clamp(way / (min(abs(way.x), abs(way.y)) + max((g.x + g.z + h.x + h.z) * 0.03, 0.008)), vec2f(-6.0), vec2f(6.0));
  let near = 0.5 * (painted_at(what, at - way / 6.0) + painted_at(what, at + way / 6.0));
  let wide = 0.5 * near + 0.25 * (painted_at(what, at - 0.5 * way) + painted_at(what, at + 0.5 * way));
  return select(wide, near, wide.g < low || wide.g > high);
}
/** The mean over the pattern of the shade's starts, among places as far off. */
@fragment fn soften_fragment(@builtin(position) at_: vec4f) -> @location(0) vec4f {
  let at = vec2i(at_.xy);
  let far = textureLoad(shaded, at, 0).y;
  if (far == 0.0) { return vec4f(1.0, 0.0, 0.0, 1.0); }
  var sum = 0.0;
  var weight = 0.0;
  let last = vec2i(textureDimensions(shaded)) - 1;
  for (var k = 0; k < 16; k++) {
    let s = textureLoad(shaded, clamp(at + vec2i(k % 4, k / 4) - 2, vec2i(0), last), 0).xy;
    let w = exp(-abs(s.y - far) * 14.0 / eye.sun_middle.w);
    sum += w * s.x;
    weight += w;
  }
  return vec4f(sum / weight, far, 0.0, 1.0);
}
/** How much of the sky a place of the picture sees. */
fn opened(at: vec2i) -> f32 {
  let far = far_at(at);
  let large = eye.sun_middle.w;
  if (far < 45.0 * large) {
    let size = vec2f(textureDimensions(shaded));
    let q = clamp(vec2f(at / 2 + (at & vec2i(1))), vec2f(1.0), size - 1.0) / size;
    let near = exp(-abs(textureGather(1, shaded, evenly, q) - far) * 14.0 / large);
    let sum = dot(near, textureGather(0, shaded, evenly, q));
    let weight = dot(near, vec4f(1.0));
    if (weight > 0.001) { return clamp(sum / weight, 0.0, 1.0); }
  }
  return 1.0;
}
@fragment fn finish_fragment(@builtin(position) at_: vec4f) -> @location(0) vec4f {
  let place = in_picture(at_).xy;
  let c = smoothed(painted, place).rgb;
  let open = opened(vec2i(place));
  let light = pow(c, vec3f(2.2));
  // Sun and fire reach into corners more than the sky does.
  let bright = max(light.r, max(light.g, light.b));
  return vec4f(light * mix(mix(0.12, 1.0, open), 1.0, smoothstep(0.15, 0.9, bright)), 1.0);
}
