// A room between two machines, drawn over its kept picture (machine-room-set.wgsl): the air by its warmth, the water in the
// floor, what turns, and small things that the worked-out air moves. Metres as there; colours are linear light.

struct View {
  origin: vec2f, // device pixel of the room's lower left-hand corner in the cut plane
  scale: f32, // device pixels a metre
  time: f32,
  raster: vec2f,
  shown: f32, // 0 the room, 1 the air's temperature, 2 its movement
  wanted: f32,
  supply: f32, // °C of the floor's water on its way in and back, and of the two propane pipes
  back: f32,
  gas: f32,
  liquid: f32,
  garden: f32, // how fast each fan turns, 0 to 1
  top: f32,
  flame: f32, // m/s of the air to the right at the candle, and at the curtain
  curtain: f32,
  balloon: vec4f, // where it is, and which way its string hangs behind
  floors: f32, // °C of the boards
  calm: f32, // 0 while an hour goes by in a moment
  turned: vec2f, // how far each fan has turned
}
@group(0) @binding(0) var<uniform> view: View;
/** The room's air: °C and speed in each cell, from the floor up. */
@group(0) @binding(1) var<storage, read> air: array<vec4f>;
@group(0) @binding(2) var still: texture_2d<f32>;
@group(0) @binding(3) var smooth_: sampler;
/** Of each ribbon its latest places first: x, y, z and °C; then its age, how long it lasts and, last, where it is: 0 indoors, 1 outdoors, 2 nowhere. */
@group(0) @binding(4) var<storage, read> trails: array<vec4f>;

/** The kept picture: light folded into 0 to 1, and a quarter of the depth. */
fn folded(light: vec3f) -> vec3f { return sqrt(light / (1.0 + light)); }
fn keep(at: vec2f) -> vec4f {
  let kept = textureSampleLevel(still, smooth_, (vec2f(at.x, SHEET.w - at.y) - vec2f(SHEET.x, 0.0)) / vec2f(SHEET.z - SHEET.x, SHEET.w - SHEET.y), 0.0);
  let light = min(kept.rgb * kept.rgb, vec3f(0.97));
  return vec4f(light / (1.0 - light), 4.0 * kept.a);
}
@fragment fn set_fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let texel = vec2f(SHEET.z - SHEET.x, SHEET.w - SHEET.y) / view.raster;
  let at = vec2f(SHEET.x + pixel.x * texel.x, SHEET.w - pixel.y * texel.y);
  let a = view_set(at + texel * vec2f(-0.25, 0.2));
  let b = view_set(at + texel * vec2f(0.25, -0.2));
  let dither = (chance(vec2i(pixel.xy), 131u) - 0.5) / 255.0;
  return vec4f(folded(clamp(0.5 * (a.rgb + b.rgb), vec3f(0.0), vec3f(30.0))) + dither, clamp(0.25 * a.a, 0.0, 1.0));
}
/** The fine picture starts as the coarse one, until its strips are ready. */
@fragment fn copy_fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  return textureSampleLevel(still, smooth_, pixel.xy / view.raster, 0.0);
}
fn warmth(celsius: f32) -> vec3f {
  // Blue is colder than wanted, amber warmer; the colours stand for nothing else in the room.
  let by = clamp((celsius - view.wanted) / 7.0, -1.0, 1.0);
  if (by < 0.0) { return mix(vec3f(0.5, 0.72, 0.86), vec3f(0.04, 0.3, 0.95), sqrt(-by)); }
  return mix(vec3f(0.95, 0.72, 0.42), vec3f(1.0, 0.2, 0.025), sqrt(by));
}
fn breath(p: vec2f) -> vec4f {
  let q = clamp(p / CELL - 0.5, vec2f(0.0), vec2f(f32(NX) - 1.001, f32(NY) - 1.001));
  let i = vec2i(floor(q));
  let f = q - floor(q);
  let k = i.y * NX + i.x;
  return mix(mix(air[k], air[k + 1], f.x), mix(air[k + NX], air[k + NX + 1], f.x), f.y);
}
/** Where a place in the picture's depth shows in the cut plane, and back. */
fn flat(p: vec3f) -> vec2f { return EYE.xy + (p.xy - EYE.xy) * (-EYE.z / (p.z - EYE.z)); }
fn deep(at: vec2f, z: f32) -> vec2f { return EYE.xy + (at - EYE.xy) * ((z - EYE.z) / -EYE.z); }

fn stroke(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let along = clamp(dot(p - a, b - a) / dot(b - a, b - a), 0.0, 1.0);
  return length(p - a - along * (b - a));
}
fn over(below: vec3f, colour: vec3f, share: f32) -> vec3f { return mix(below, colour, clamp(share, 0.0, 1.0)); }

/** The blades of a fan behind its guard, blurred as they turn. */
fn fan(at: vec2f, below: vec3f, place: vec3f, r: f32, speed: f32, turned: f32, px: f32) -> vec3f {
  let q = deep(at, place.z) - place.xy;
  let d = length(q);
  if (d > r) { return below; }
  let turn = atan2(q.y, q.x) - 0.9 * d / r - turned;
  let blade = fract(turn / 6.28318 * 3.0);
  let blur = 0.04 + 0.3 * speed;
  let on = smoothstep(0.0, blur, blade) * smoothstep(0.72 + blur, 0.72 - 0.4 * blur, blade);
  let lit = 0.35 + 0.65 * blade;
  let shape = on * smoothstep(r, r - 2.0 * px, d) * smoothstep(0.22 * r, 0.26 * r, d);
  // The guard before it stays on top.
  let guard = smoothstep(0.012, 0.03, below.x);
  return below + shape * (1.0 - guard) * lit * vec3f(0.1, 0.12, 0.17);
}

/** The floor's pipes in the cut, larger than they are, with their water. */
fn floorPipes(at: vec2f, below: vec3f, px: f32) -> vec3f {
  if (at.x < 0.0 || at.x > WIDE || at.y > 0.0 || at.y < -0.27) { return below; }
  let edge = 0.5 * (WIDE - 0.15 * floor(WIDE / 0.15));
  let n = clamp(floor((at.x - edge) / 0.15), 0.0, floor(WIDE / 0.15) - 1.0);
  let mid = vec2f((n + 0.5) * 0.15 + edge, -0.102);
  let d = length(at - mid);
  // In a floor the water goes in and comes back side by side.
  let share = clamp((mid.x) / WIDE, 0.0, 1.0);
  let warm = select(mix(view.supply, 0.5 * (view.supply + view.back), 1.0 - share), mix(view.back, 0.5 * (view.supply + view.back), 1.0 - share), fract(0.5 * n) > 0.25);
  let by = clamp(abs(warm - view.wanted) / 9.0, 0.0, 1.0);
  let glow = warmth(warm);
  var c = below;
  if (at.y < -0.034) {
    let near = exp(-d / 0.03) * smoothstep(0.075, 0.05, abs(at.x - mid.x));
    let all = 0.5 * (view.supply + view.back);
    c += glow * by * 0.55 * near + warmth(all) * clamp(abs(all - view.wanted) / 9.0, 0.0, 1.0) * 0.16 * exp(-abs(at.y + 0.1) / 0.05);
  }
  c = over(c, vec3f(0.33, 0.33, 0.34), smoothstep(0.034 + px, 0.034, d));
  let shine = 0.75 + 0.5 * smoothstep(0.02, 0.0, length(at - mid - vec2f(-0.008, 0.009)));
  return over(c, mix(vec3f(0.22, 0.28, 0.32), glow, 0.35 + 0.65 * by) * (0.35 + 0.75 * by) * shine, smoothstep(0.025 + px, 0.025, d));
}
fn pipe(at: vec2f, below: vec3f, a: vec2f, b: vec2f, c: vec2f, d: vec2f, wide: f32, core: vec3f, coat: vec3f, px: f32) -> vec3f {
  let away = min(stroke(at, a, b), min(stroke(at, b, c), stroke(at, c, d)));
  let round = 1.0 - away / wide;
  var o = over(below, coat * (0.4 + 0.8 * round), smoothstep(wide + px, wide, away));
  o = over(o, core * (0.6 + 0.6 * smoothstep(0.2, 1.0, round)), smoothstep(0.55 * wide + px, 0.55 * wide, away));
  return o;
}

@vertex fn room_vertex(@builtin(vertex_index) k: u32) -> @builtin(position) vec4f {
  return vec4f(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
@fragment fn room_fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let at = vec2f(pixel.x - view.origin.x, view.origin.y - pixel.y) / view.scale;
  let px = 1.0 / view.scale;
  let kept = keep(at);
  var c = kept.rgb;
  let z = kept.a;
  let room = at.x > 0.0 && at.x < WIDE && at.y > 0.0 && at.y < HIGH;
  let t = view.time;
  if (room) {
    let quiet = select(0.0, 1.0, view.shown == 1.0);
    c *= select(select(1.0, 0.5, view.shown == 1.0), 0.28, view.shown == 2.0);
    // Warm boards glow a little, most over the pipes that run under them.
    let foot = deep(at, z);
    if (foot.y < 0.012) {
      let line = abs(fract((foot.x - 0.5 * (WIDE - 0.15 * floor(WIDE / 0.15))) / 0.15) - 0.5) * 0.15;
      let over_pipe = exp(-line * line / 0.0007);
      let warm = mix(view.floors, 0.5 * (view.supply + view.back), 0.3 * over_pipe);
      let by = min(abs(warm - view.wanted) / 6.0, 1.0);
      c += warmth(warm) * by * smoothstep(0.5, 4.0, abs(view.supply - view.floors)) * (0.06 + 0.3 * over_pipe) * (0.5 + c.r);
    }
    // Things that the air moves: the near curtain first, since it hangs in front of all.
    c = curtain(at, c, px);
    // The candle: its flame leans with the air.
    let wick = vec3f(1.78, 0.548, 2.03);
    let f = deep(at, wick.z) - wick.xy;
    let lean = clamp(5.0 * view.flame, -1.1, 1.1) + 0.05 * sin(7.0 * t) * (1.0 + 5.0 * abs(view.flame));
    let tall = 0.075 * (1.0 - 0.25 * abs(lean));
    let rise = f.y / tall;
    let body = abs(f.x - lean * tall * rise * abs(rise) * 0.8) / (0.0125 * sqrt(max(rise + 0.12, 0.0)) * (1.05 - rise) * 1.7 + 1e-4);
    let flame = smoothstep(1.0, 0.45, body) * step(-0.1, rise) * step(rise, 1.0);
    c += vec3f(1.0, 0.5, 0.16) * 0.16 * exp(-dot(f - vec2f(0.0, 0.03), f - vec2f(0.0, 0.03)) / 0.011);
    c = over(c, mix(vec3f(0.5, 0.32, 0.6), vec3f(2.4, 1.55, 0.62), smoothstep(0.0, 0.3, rise)), flame);
    // Steam from the cup on the table and from the mug.
    c += steam(deep(at, 1.93) - vec2f(2.11, 0.53), 0.35, t);
    c += steam(deep(at, 1.22) - vec2f(3.48, 1.3), 0.3, t + 9.0);
    // The air by its warmth, through the whole depth of the room.
    var glow = vec3f(0.0);
    for (var k = 0; k < 6; k++) {
      let far = (f32(k) + 0.5) * z / 6.0;
      let a = breath(deep(at, far));
      let by = (a.x - view.wanted) / 7.0;
      glow += warmth(a.x) * by * by / (0.04 + abs(by)) * z / 24.0;
    }
    c = c + glow * mix(0.2, 0.75, quiet);
    c = balloon(at, c, z, px);
    // The light of the wall unit.
    let led = deep(at, 1.0) - vec2f(0.226, 2.5);
    if (view.top > 0.05) { c += vec3f(0.1, 0.9, 0.35) * (smoothstep(0.009, 0.004, length(led)) + 0.25 * exp(-length(led) / 0.02)); }
  } else {
    c = floorPipes(at, c, px);
    let grey = vec3f(0.045);
    let on = view.garden;
    c = pipe(at, c, vec2f(WIDE - 0.02, -0.075), vec2f(WIDE + 0.4, -0.075), vec2f(WIDE + 0.4, 0.1), vec2f(WIDE + 0.5, 0.1), 0.026, mix(vec3f(0.1, 0.12, 0.14), warmth(view.supply), 0.25 + 0.75 * on), grey, px);
    c = pipe(at, c, vec2f(WIDE - 0.02, -0.138), vec2f(WIDE + 0.46, -0.138), vec2f(WIDE + 0.46, 0.035), vec2f(WIDE + 0.5, 0.035), 0.026, mix(vec3f(0.1, 0.12, 0.14), warmth(view.back), 0.25 + 0.75 * on), grey, px);
    let copper = vec3f(0.2, 0.09, 0.05);
    c = pipe(at, c, vec2f(0.6, HIGH + ROOF + 0.17), vec2f(-0.12, HIGH + ROOF + 0.17), vec2f(-0.12, 2.6), vec2f(0.0, 2.6), 0.016, mix(copper, warmth(view.gas), view.top), copper * 0.5, px);
    c = pipe(at, c, vec2f(0.6, HIGH + ROOF + 0.125), vec2f(-0.165, HIGH + ROOF + 0.125), vec2f(-0.165, 2.55), vec2f(0.0, 2.55), 0.012, mix(copper, warmth(view.liquid), view.top), copper * 0.5, px);
    c = fan(at, c, GARDEN + vec3f(-0.14, 0.0, 0.0), 0.8 * GARDEN_HALF.y, view.garden, view.turned.x, px);
    c = fan(at, c, TOP + vec3f(-0.11, 0.0, 0.0), 0.8 * TOP_HALF.y, view.top, view.turned.y, px);
    if (at.y > GROUND && !SUMMER) { c += flakes(at, t, z); }
  }
  // What the eye makes of so much light.
  let l = 1.15 * c;
  return vec4f(clamp(l * (2.51 * l + 0.03) / (l * (2.43 * l + 0.59) + 0.14), vec3f(0.0), vec3f(1.0)), 1.0);
}
fn flakes(at: vec2f, t: f32, z: f32) -> vec3f {
  var sum = 0.0;
  for (var k = 0; k < 3; k++) {
    let size = 0.34 + 0.16 * f32(k);
    let q = vec2f(at.x + 0.05 * sin(0.7 * t + 3.0 * at.y + f32(k)) + 0.03 * t, at.y + (0.16 + 0.07 * f32(k)) * t) / size;
    let i = vec2i(floor(q));
    let own = vec2f(chance(i, 101u + u32(k)), chance(i, 104u + u32(k)));
    let d = length(q - floor(q) - 0.15 - 0.7 * own) * size;
    sum += step(0.35, own.x) * smoothstep(0.011 + 0.003 * f32(k), 0.002, d) * (0.35 + 0.2 * f32(k));
  }
  return sum * vec3f(0.3, 0.34, 0.45) * smoothstep(0.3, 1.0, z);
}
fn steam(q: vec2f, high: f32, t: f32) -> vec3f {
  let up = q.y / high;
  if (up < 0.0 || up > 1.0) { return vec3f(0.0); }
  let drift = view.flame * up * up * 1.2;
  let sway = 0.02 * up * sin(9.0 * up - 2.2 * t) + 0.012 * up * sin(17.0 * up - 3.1 * t + 1.0);
  let wide = 0.012 + 0.03 * up;
  let d = (q.x - drift - sway) / wide;
  let wisps = grain(vec2f(40.0 * q.x - 0.5 * t, 14.0 * q.y - 1.7 * t), 111u);
  return vec3f(0.34, 0.33, 0.32) * exp(-d * d) * smoothstep(0.0, 0.1, up) * (1.0 - up) * (1.0 - up) * (0.35 + 1.1 * wisps);
}
/** The near curtain: folds of cloth that the air along the window pushes into the room. */
fn curtain(at: vec2f, below: vec3f, px: f32) -> vec3f {
  let down = clamp((2.39 - at.y) / 2.3, 0.0, 1.0);
  if (at.y > 2.39 || at.y < 0.1) { return below; }
  let free = down * down;
  let push = free * (view.curtain * 1.6) + 0.012 * free * sin(1.3 * view.time + 5.0 * down);
  let left = flat(vec3f(WIDE - 0.13 + push, 0.0, 0.66)).x - 0.02 * down;
  let right = flat(vec3f(WIDE - 0.05 + 0.3 * push, 0.0, 0.1)).x + 0.01 * down;
  let s = (at.x - left) / (right - left);
  if (s < 0.0 || s > 1.0) { return below; }
  let wave = 6.28318 * (4.5 * s + 0.12 * sin(4.0 * down + 0.5 * view.time * abs(view.curtain) * 20.0));
  let fold = 0.5 + 0.5 * sin(wave);
  let lit = mix(0.17, 0.62, fold) * mix(1.0, 0.62, down) * (1.12 - 0.5 * s);
  let weave = 0.9 + 0.2 * grain(vec2f(700.0 * s, 260.0 * at.y), 121u);
  let hem = mix(1.0, 0.72, smoothstep(0.012, 0.0, abs(at.y - 0.17)));
  var c = vec3f(0.66, 0.48, 0.31) * lit * weave * hem + vec3f(0.02, 0.04, 0.09) * (1.0 - fold);
  let edge = min(s * (right - left), (1.0 - s) * (right - left));
  return over(below, c, smoothstep(0.0, 1.5 * px, edge));
}
/** A balloon under the ceiling, which goes where the air there goes. */
fn balloon(at: vec2f, below: vec3f, z: f32, px: f32) -> vec3f {
  let place = view.balloon.xyz;
  var c = below;
  let q = deep(at, place.z) - place.xy;
  let r = vec2f(0.135, 0.165);
  // The string hangs behind on the way.
  let down = (-q.y - 0.17) / 0.75;
  if (down > 0.0 && down < 1.0) {
    let line = view.balloon.w * down * down + 0.012 * sin(7.0 * down + 0.8 * view.time);
    c = over(c, vec3f(0.42, 0.36, 0.3), 0.8 * smoothstep(0.003 + px, 0.002, abs(q.x - line)));
  }
  let knot = length(vec2f(q.x, 0.8 * (q.y + 0.172))) - 0.012;
  c = over(c, vec3f(0.2, 0.02, 0.03), smoothstep(px, 0.0, knot));
  let u = vec2f(q.x, q.y + 0.1 * abs(q.x) * step(q.y, 0.0)) / r;
  let d = dot(u, u);
  if (d > 1.02) { return c; }
  let n = vec3f(u.x, u.y, -sqrt(max(1.0 - d, 0.0)));
  let to = LAMP - place;
  let l = normalize(to);
  let way = normalize(place - EYE);
  let body = vec3f(0.55, 0.035, 0.06);
  let light = select(5.5 * max(dot(n, l), 0.0) / (dot(to, to) + 0.5), 0.0, SUMMER);
  let h = normalize(l - way);
  var o = body * (light * vec3f(1.0, 0.7, 0.42) + vec3f(0.16, 0.11, 0.09)) + body * vec3f(0.5, 0.2, 0.12) * pow(max(dot(n, -l), 0.0), 2.0);
  o += vec3f(1.0, 0.75, 0.5) * (1.3 * pow(max(dot(n, h), 0.0), 220.0) + 0.09 * pow(max(dot(n, h), 0.0), 14.0));
  o += vec3f(0.05, 0.08, 0.17) * smoothstep(0.5, 1.0, n.x) * 1.4;
  return over(c, o, smoothstep(1.0, 1.0 - 14.0 * px, d));
}

struct Ribbon {
  @builtin(position) at: vec4f,
  @location(0) side: f32,
  @location(1) share: f32,
  @location(2) z: f32,
  @location(3) celsius: f32,
  @location(4) @interpolate(flat) outdoors: f32,
}
/** A strip along each trail: narrow behind, wider in front, and thinner the further away it is. */
@vertex fn ribbon_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) n: u32) -> Ribbon {
  let first = n * (LONG + 1u);
  let j = k / 2u;
  let here = trails[first + j];
  let a = flat(trails[first + max(j, 1u) - 1u].xyz);
  let b = flat(trails[first + min(j + 1u, LONG - 1u)].xyz);
  let way = b - a;
  let far = length(way);
  let along = f32(j) / f32(LONG - 1u);
  let near = -EYE.z / (here.z - EYE.z);
  let off = vec2f(-way.y, way.x) / max(far, 1e-5);
  let side = f32(k & 1u) * 2.0 - 1.0;
  let wide = max(0.0078 * near * (1.0 - 0.75 * along), 1.1 / view.scale);
  let p = flat(here.xyz) + side * wide * off;
  let fades = trails[first + LONG];
  let long = length(flat(trails[first].xyz) - flat(trails[first + LONG - 1u].xyz));
  var o: Ribbon;
  o.at = vec4f((view.origin.x + view.scale * p.x) / view.raster.x * 2.0 - 1.0, 1.0 - (view.origin.y - view.scale * p.y) / view.raster.y * 2.0, 0.0, 1.0);
  o.side = side;
  // Air that hardly moves shows little. Rounding may take the last place below nothing, whose power is no number.
  o.share = clamp(fades.x / 0.6, 0.0, 1.0) * clamp((fades.y - fades.x) / 0.8, 0.0, 1.0) * step(fades.w, 1.5) * pow(max(1.0 - along, 0.001), 1.3) * smoothstep(0.004, 0.09, long);
  o.z = here.z;
  o.celsius = here.w;
  o.outdoors = fades.w;
  return o;
}
@fragment fn ribbon_fragment(in: Ribbon) -> @location(0) vec4f {
  let at = vec2f(in.at.x - view.origin.x, view.origin.y - in.at.y) / view.scale;
  let kept = keep(at);
  let inside = at.x > 0.0 && at.x < WIDE && at.y > 0.0 && at.y < HIGH;
  if (inside != (in.outdoors < 0.5) || (inside && kept.a < in.z)) { discard; }
  let by = abs(in.celsius - view.wanted) / 7.0;
  let soft = (1.0 - in.side * in.side);
  let share = view.calm * in.share * soft * select(1.0, 0.45, in.outdoors > 0.5) * (0.34 + 0.3 * smoothstep(0.06, 0.6, by));
  // Air as warm as wanted is pale; where its movement is asked for, all of it shows.
  let clear = select(1.0, 2.0, view.shown == 2.0);
  return vec4f(mix(vec3f(0.8), warmth(in.celsius), smoothstep(0.0, 0.25, by)) * (0.9 + 0.4 * by) * min(clear * share, 0.95), 0.7 * min(clear * share, 0.95));
}
