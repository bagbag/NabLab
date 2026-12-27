// A land in evening light with rain over it, seen from above, the weather radar's beam in it, and beside it the map that the
// radar draws from its echoes alone. After rain.wgsl and the map's colours (runtime/field-rain.ts).
// The waves are shown some 6000 times slower than they are: a pulse needs 0.2 ms to the far edge. How far one is, what is
// left of it there and what comes back when are taken from the beam's own sum (`path`, `echo`).

struct View {
  // The radar and the middle of its map in pixels.
  places: vec4f,
  // Pixels a kilometre, the map's radius, the picture's height, pixels of a CSS pixel.
  scale: vec4f,
  // The screen around the map: left, top, width, height.
  panel: vec4f,
}
@group(0) @binding(0) var<uniform> sky: Sky;
@group(0) @binding(1) var<uniform> view: View;
@group(0) @binding(2) var<storage, read> path: array<vec4f>;
@group(0) @binding(3) var<storage, read> echo: array<vec4f>;
@group(0) @binding(4) var land: texture_2d<f32>;
@group(0) @binding(5) var rain: texture_2d<f32>;
@group(0) @binding(6) var smooth_: sampler;

const OUT = vec3f(0.24, 0.56, 1.0);
const BACK = vec3f(1.0, 0.46, 0.1);
// Kilometres a second that a pulse goes in the picture.
const PACE = 52.0;

@vertex
fn rain_vertex(@builtin(vertex_index) k: u32) -> @builtin(position) vec4f {
  return vec4f(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

fn sky_at(p: vec2f) -> vec4f {
  // What is worked out ends beyond the radar's reach, and round like it.
  return textureSampleLevel(rain, smooth_, p / SKY + 0.5, 0.0) * smoothstep(0.5 * SKY, REACH + 1.0, length(p));
}
// 0 for none, 1 for a downpour, even in the logarithm as rain is felt.
fn heavy(mm: f32) -> f32 {
  return clamp(log2(1.0 + mm) / 6.3, 0.0, 1.0);
}

fn land_colour(p: vec2f) -> vec3f {
  let ground = textureSampleLevel(land, smooth_, p / LAND + 0.5, 0.0);
  let fine = rain_rough(p * 1.1, 31u);
  // Meadows run softly into woods in the hills, and high up the rock is bare.
  let woods = smoothstep(0.4, 0.7, ground.w + 0.25 * smoothstep(170.0, 420.0, ground.x));
  var colour = mix(vec3f(0.125, 0.15, 0.1), vec3f(0.08, 0.115, 0.085), woods);
  colour = mix(colour, vec3f(0.24, 0.21, 0.19), smoothstep(480.0, 900.0, ground.x));
  colour *= 0.92 + 0.16 * fine;
  // The low sun warms what faces it; the rest has the blue of the evening sky.
  let sun = ground.y * ground.y;
  colour *= vec3f(0.34, 0.45, 0.66) + vec3f(1.15, 0.76, 0.42) * sun;
  if (ground.z <= 0.0) { return colour; }
  // Water holds the evening sky.
  let t = 0.25 * sky.air.x;
  let ripple = 0.5 * rain_rough(vec2f(p.x * 1.6 + 2.2 * p.y + t, p.y * 5.0), 33u) + 0.5 * rain_rough(vec2f(p.x * 1.1 - 1.5 * p.y - t, p.y * 4.0), 34u);
  let water = mix(vec3f(0.13, 0.22, 0.34), vec3f(0.5, 0.42, 0.37), smoothstep(0.42, 0.66, ripple) * 0.7);
  return mix(colour, water, ground.z);
}

// Round puffs about scattered points, 0 in the creases between them and 1 on top.
fn puffs(p: vec2f, seed: u32) -> f32 {
  let i = floor(p);
  var near = 2.0;
  for (var k = 0; k < 9; k++) {
    let c = i + vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0);
    let h = rain_hash(u32(i32(c.x) + 32768), u32(i32(c.y) + 32768), seed, 6u);
    let d = p - c - vec2f(rain_part(h), rain_part(rain_next(h)));
    near = min(near, dot(d, d));
  }
  return max(0.0, 1.0 - near);
}
// The clouds' own shape, 0 to 1, which goes with the showers.
fn heap(p: vec2f) -> f32 {
  var q = p - vec2f(0.2, 0.05) * sky.air.x;
  q += 1.1 * (vec2f(rain_noise(q / 1.7, 43u), rain_noise(q / 1.7, 44u)) - 0.5);
  return 0.66 * puffs(q / 6.0, 41u) + 0.26 * puffs(q / 2.6, 42u) + 0.08 * puffs(q / 1.1, 45u);
}
// Rain over the land: the clouds' shadow, wet ground, what falls, and over all that the clouds, which leave gaps to see it.
fn weather(p: vec2f, dry: vec3f, pixel: f32) -> vec3f {
  let here = sky_at(p);
  let shadow = sky_at(p - vec2f(6.5, 3.2)).z;
  var colour = dry * mix(vec3f(1.0), vec3f(0.34, 0.4, 0.54), smoothstep(0.25, 0.8, shadow));
  if (here.z < 0.004) { return colour; }
  let much = heavy(here.x);
  let t = sky.air.x;
  // Below the clouds: a grey-blue veil, and streaks in two layers, never finer than the picture's grain.
  colour = mix(colour, vec3f(0.075, 0.115, 0.17), 0.85 * smoothstep(0.02, 0.5, much));
  let wide = max(0.16, 1.7 * pixel);
  let slant = vec2f(p.x + 0.22 * p.y, p.y);
  let near = rain_noise(vec2f(slant.x / wide, slant.y / 3.4 - 5.5 * t), 51u);
  let far = rain_noise(vec2f(slant.x / (0.7 * wide) + 40.0, slant.y / 2.3 - 6.5 * t), 52u);
  let gate = 0.84 - 0.4 * much;
  let streaks = smoothstep(gate, gate + 0.22, near) + 0.7 * smoothstep(gate, gate + 0.22, far);
  colour += vec3f(0.2, 0.28, 0.39) * streaks * smoothstep(0.02, 0.2, much) * (0.35 + 0.9 * much);
  if (here.y > 0.0) {
    let ice = rain_noise(vec2f(slant.x / (1.6 * wide), slant.y / (1.9 * wide) - 22.0 * t), 53u);
    colour += vec3f(0.75, 0.8, 0.86) * smoothstep(0.8 - 0.2 * here.y, 0.9 - 0.18 * here.y, ice) * min(1.0, 2.5 * here.y);
  }
  // White where they stand high and where the sun reaches them, thin at the edges and open where it rains hard.
  let gaps = rain_rough((p - vec2f(0.2, 0.05) * t) / 4.6, 46u);
  // Rain over a wide land falls from a thin grey sheet, which lets more of the land through than a tower does.
  let sheet = here.w;
  let open = 0.3 + 0.17 * much + 0.13 * sheet;
  // The clouds' shape is most of the work, so not where none can show.
  if (here.z <= 0.06 || 0.72 * gaps + 0.28 <= open) { return colour; }
  let form = heap(p);
  let toward = heap(p + vec2f(-0.9, -0.44));
  let lit = clamp(0.3 + 0.75 * form + 1.1 * (form - toward), 0.0, 1.0);
  let thick = smoothstep(0.06, 0.6, here.z) * smoothstep(open, open + 0.25, 0.72 * gaps + 0.28 * form);
  let cloud = mix(vec3f(0.36, 0.42, 0.54), vec3f(1.0, 0.94, 0.86) * (1.0 - 0.38 * sheet), lit * (1.0 - 0.3 * sheet));
  return mix(colour, cloud, (0.93 - 0.2 * sheet) * thick);
}

// Pulses that run out along the beam, and what comes back of each on the way to the antenna.
fn waves(p: vec2f) -> vec3f {
  let far = length(p);
  if (far > REACH) { return vec3f(0.0); }
  let turn = fract(atan2(p.x, -p.y) / TAU + 1.0);
  var light = vec3f(0.0);
  for (var k = 0; k < 8; k++) {
    let pulse = sky.pulses[k];
    if (pulse.y < 0.0) { continue; }
    let gone = PACE * pulse.y;
    if (gone > 2.0 * REACH + 4.0) { continue; }
    let aside = abs(fract(turn - pulse.x + 0.5) - 0.5) * TAU * far;
    let wide = 0.9 + 0.026 * far;
    let on = exp(-aside * aside / (wide * wide));
    if (on < 0.01) { continue; }
    let ray = i32(pulse.x * f32(RAYS)) % RAYS;
    let to = (far - gone) / 2.4;
    let there = path[ray * GATES + min(GATES - 1, i32(far / GATE))].x;
    light += OUT * on * there * 1.15 * exp(-to * to) * (0.6 + 0.4 * cos(TAU * (far - gone) / 1.9));
    // Heard later from farther: here now is what a gate threw back when the pulse was there.
    let from_ = 0.5 * (far + gone);
    if (far < gone && from_ < REACH) {
      let heard = echo[ray * GATES + i32(from_ / GATE)].x;
      let loud = clamp((10.0 * log2(max(heard, 1.0)) * 0.30103 - 8.0) / 42.0, 0.0, 1.0);
      light += BACK * on * 1.6 * loud * (0.6 + 0.4 * cos(TAU * (far + gone) / 1.9));
    }
  }
  return light;
}

fn ring(far: f32, at: f32, pixel: f32) -> f32 {
  return clamp(1.2 - abs(far - at) / pixel, 0.0, 1.0);
}
// How far a direction in turns lies behind the beam, 0 to 1.
fn behind(turn: f32) -> f32 {
  return fract(sky.beam.x - turn);
}

@fragment
fn rain_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let css = view.scale.w;
  // The radar's screen and its map.
  let q = at.xy - view.places.zw;
  let corner = abs(at.xy - view.panel.xy - 0.5 * view.panel.zw) - 0.5 * view.panel.zw + 14.0 * css;
  let edge = length(max(corner, vec2f(0.0))) + min(max(corner.x, corner.y), 0.0) - 14.0 * css;
  if (edge < 0.0) {
    var colour = vec3f(0.003, 0.0062, 0.0105);
    let perKm = view.scale.y / REACH;
    let far = length(q) / perKm;
    let turn = fract(atan2(q.x, -q.y) / TAU + 1.0);
    let heard = step(turn, sky.beam.x);
    if (far < REACH) {
      colour = vec3f(0.0055, 0.0105, 0.017);
      let ray = min(RAYS - 1, i32(turn * f32(RAYS)));
      let cell = echo[ray * GATES + min(GATES - 1, i32(far / GATE))];
      let mm = pow(cell.x / 200.0, 0.625);
      let old = select(0.0, clamp((sky.air.x - cell.y) / sky.count.y, 0.0, 1.0), sky.count.z > 0.0);
      var shown = rain_colour(mm);
      if (sky.wind.y > 0.0) {
        shown = vec4f(wind_colour(cell.z).rgb, shown.a);
      }
      colour = mix(colour, shown.rgb * mix(1.0, 0.62, old), shown.a * heard);
      if (sky.count.z > 0.0) {
        colour += vec3f(0.02, 0.045, 0.06) * exp(-behind(turn) * 28.0);
        let aside = min(behind(turn), 1.0 - behind(turn)) * TAU * far * perKm;
        colour += vec3f(0.25, 0.45, 0.6) * clamp(1.4 * css - aside, 0.0, 1.0);
      }
    }
    let line = 1.0 / perKm * css;
    colour += vec3f(0.03, 0.045, 0.055) * (ring(far, 20.0, line) + ring(far, 40.0, line) + 2.0 * ring(far, REACH, line));
    return vec4f(colour, 1.0);
  }
  let p = (at.xy - view.places.xy) / view.scale.x;
  let pixel = 1.0 / view.scale.x;
  let far = length(p);
  var colour = weather(p, land_colour(p), pixel);
  // Out of the radar's reach it gets dark.
  colour *= mix(1.0, 0.3, smoothstep(REACH, REACH + 1.5, far)) * (1.0 - 0.75 * smoothstep(REACH, 0.45 * LAND, far));
  let line = pixel * css;
  colour += vec3f(0.05, 0.055, 0.06) * (ring(far, 20.0, line) + ring(far, 40.0, line)) + vec3f(0.12, 0.13, 0.14) * ring(far, REACH, line);
  if (sky.count.z > 0.0 && far < REACH) {
    let turn = fract(atan2(p.x, -p.y) / TAU + 1.0);
    colour += vec3f(0.035, 0.07, 0.11) * exp(-behind(turn) * 40.0);
  }
  let shine = waves(p);
  colour = colour * (1.0 - 0.6 * clamp(max(shine.x, shine.z), 0.0, 1.0)) + shine;
  // The antenna.
  let dish = far * view.scale.x / css;
  colour = mix(colour, vec3f(0.02, 0.03, 0.04), clamp(8.0 - dish, 0.0, 1.0));
  colour = mix(colour, vec3f(0.85, 0.93, 1.0), clamp(5.0 - dish, 0.0, 1.0));
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
