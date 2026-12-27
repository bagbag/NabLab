// A storm that heads for a town, and the land itself as the radar's map: what the beam brought back lies on the ground as light.
// After rain.wgsl, the map's colours (runtime/field-storm.ts), storm-view.wgsl, storm-house.wgsl and storm-town.wgsl,
// before rain-waves.wgsl.
@group(0) @binding(0) var<uniform> sky: Sky;
@group(0) @binding(1) var<uniform> view: View;
@group(0) @binding(2) var<storage, read> path: array<vec4f>;
@group(0) @binding(3) var<storage, read> echo: array<vec4f>;
@group(0) @binding(4) var ground: texture_2d<f32>;
@group(0) @binding(5) var shade: texture_2d<f32>;
@group(0) @binding(6) var clouds: texture_2d<f32>;
@group(0) @binding(7) var smooth_: sampler;

fn cell_at(ray: i32, gate: i32) -> vec4f { return echo[((ray + RAYS) % RAYS) * GATES + clamp(gate, 0, GATES - 1)]; }
// The map's colour at a place, evened out between its cells; `a` is how much of the land it covers.
fn heard_at(p: vec2f) -> vec4f {
  let turn = fract(atan2(p.x, -p.y) / TAU + 1.0);
  let r = turn * f32(RAYS) - 0.5;
  let g = length(p) / GATE - 0.5;
  let i = i32(floor(r));
  let j = i32(floor(g));
  var loud = 0.0;
  var wind = vec3f(0.0);
  var all = 0.0;
  for (var a = -1; a <= 2; a++) {
    for (var b = -2; b <= 3; b++) {
      let u = f32(i + a) - r;
      let v = f32(j + b) - g;
      let w = exp(-1.1 * u * u - 0.42 * v * v);
      let cell = cell_at(i + a, j + b);
      loud += w * log2(max(cell.x, 0.02));
      if (sky.wind.y > 0.0) { wind += w * wind_colour(cell.z).rgb; }
      all += w;
    }
  }
  let mm = pow(exp2(loud / all) / 200.0, 0.625);
  let shown = rain_soft(mm);
  return vec4f(select(shown.rgb, wind / all, sky.wind.y > 0.0), shown.a);
}
// The clouds' sheet has few pixels and uneven starts, which a soft look at the ones around evens out.
fn clouds_at(at: vec2f) -> vec4f {
  var sum = vec4f(0.0);
  for (var k = 0; k < 9; k++) {
    let off = vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0);
    sum += textureSampleLevel(clouds, smooth_, (at + 0.9 * view.low.w * off) / view.size.xy, 0.0) * exp(-0.55 * dot(off, off));
  }
  return sum / 4.6393;
}
fn behind(turn: f32) -> f32 { return fract(sky.beam.x - turn); }

fn evening(up: f32, right: f32) -> vec3f {
  // Up from the horizon 0 to 1, right 0 to 1: the sun has just gone behind the ranges at the right.
  let near = exp(-pow((right - 0.80) / 0.42, 2.0));
  var c = mix(vec3f(0.36, 0.20, 0.17), vec3f(1.15, 0.48, 0.17), near);
  c = mix(c, mix(vec3f(0.17, 0.13, 0.19), vec3f(0.44, 0.21, 0.17), near), smoothstep(0.0, 0.35, up));
  return mix(c, mix(vec3f(0.045, 0.064, 0.135), vec3f(0.090, 0.088, 0.155), near), smoothstep(0.2, 1.0, up));
}

// A jagged way down from the cloud; brightness.
fn bolt_light(at: vec2f, from_: vec2f, to: vec2f, seed: u32, wide: f32) -> f32 {
  let t = (at.y - from_.y) / (to.y - from_.y);
  let y = clamp(t, 0.0, 1.0) * 9.0;
  let big = rain_noise(vec2f(y * 0.55, 3.5), seed) - 0.5;
  let mid = abs(fract(y * 0.8 + 0.3 * big) - 0.5) - 0.25;
  let small = abs(fract(y * 2.7 + big) - 0.5) - 0.25;
  let span = abs(to.y - from_.y);
  let x = mix(from_.x, to.x, clamp(t, 0.0, 1.0)) + span * smoothstep(0.0, 0.12, 1.0 - t) * (0.32 * big + 0.13 * mid * rain_noise(vec2f(floor(y * 0.8 + 0.3 * big), 9.5), seed) + 0.055 * small);
  // Beyond its ends only the glow goes on, and its head fades into the cloud.
  let d = length(vec2f(at.x - x, max(max(-t, t - 1.0), 0.0) * span)) / wide;
  return (5.0 / (1.0 + d * d * 3.0) * (1.0 - smoothstep(0.0, 9.0, d)) + 0.16 * exp(-d / 9.0)) * smoothstep(-0.08, 0.16, t);
}
fn circle(far: f32, at: f32, pixel: f32) -> f32 { return clamp(1.3 - abs(far - at) / pixel, 0.0, 1.0); }

@fragment
fn storm_fragment(@builtin(position) spot: vec4f) -> @location(0) vec4f {
  let at = spot.xy;
  let k = view.place.z;
  let css = view.size.w;
  let flat = flat_at(at);
  let down = flat.x;
  let across = at.x / view.size.x;
  // ---- Behind all: sky, then two ranges in haze. The land ends 64 km out.
  let above = -64.0 - down;
  let up = above * view.size.z / (0.16 * view.size.y + 6.0 * k);
  let haze = evening(0.02, across) * 0.50 + vec3f(0.024, 0.032, 0.060);
  var c = haze;
  if (above > 0.0) {
    c = evening(clamp(up, 0.0, 1.0), across);
    let band = rain_rough(vec2f(across * 5.0, up * 9.0), 93u);
    c = mix(c, c * vec3f(0.70, 0.64, 0.74), smoothstep(0.5, 0.75, band) * smoothstep(0.05, 0.3, up));
    for (var r = 0; r < 2; r++) {
      let f = f32(r);
      let line = (4.2 - 2.0 * f) * (0.35 + 1.1 * rain_rough(vec2f(flat.y / (26.0 - 9.0 * f) + 40.0 + 7.0 * f, 0.5), 95u + u32(r)));
      c = mix(c, mix(haze, vec3f(0.045, 0.062, 0.090), 0.28 + 0.30 * f), smoothstep(-0.1, 0.1, line - above * SIN / COS));
    }
  }
  if (down < -92.0 || above > 4.0) {
    // Nothing but sky.
  } else {
    let own = textureSampleLevel(ground, smooth_, at / view.size.xy, 0.0);
    let p = vec2f(down + own.a * COS / SIN, flat.y);
    let far = length(p);
    let level = length(flat);
    var lit = own.rgb * mix(0.52, 1.0, textureSampleLevel(shade, smooth_, p / SKY + 0.5, 0.0).x);
    // Streets of the town and its light on the land.
    let town = length((p - view.town.xy) / vec2f(9.0, 11.5));
    let paved = 1.0 - smoothstep(0.80, 1.06, town + 0.35 * (rain_noise(p / 3.0, 97u) - 0.5));
    lit = mix(lit, vec3f(0.060, 0.058, 0.056), 0.62 * paved);
    lit += vec3f(0.44, 0.21, 0.066) * (0.20 * exp(-town * town * 3.2) + 0.10 * exp(-town * town)) * (1.0 - 0.6 * view.town.z);
    // Out of the radar's reach it is evening only.
    lit *= 1.0 - 0.30 * smoothstep(REACH - 0.1, REACH + 0.6, level);
    let squash = 1.3 * css / k / mix(1.0, 0.6, abs(down) / max(level, 0.1));
    let map = view.bolt.z;
    if (map > 0.0 && level < REACH) {
      let turn = fract(atan2(p.x, -p.y) / TAU + 1.0);
      let old = behind(turn);
      if (turn < sky.beam.x) {
        let shown = heard_at(p);
        let relief = 0.78 + 0.4 * clamp(dot(lit, vec3f(0.5)), 0.0, 0.8);
        lit = mix(lit, lit * 0.35 + shown.rgb * 1.15 * mix(1.0, 0.62, old) * relief, shown.a * 0.88);
      }
      if (sky.count.z > 0.0) {
        lit += vec3f(0.015, 0.100, 0.155) * (exp(-old * 34.0) + 0.30 * exp(-old * 9.0)) * smoothstep(0.0, 4.0, far);
      }
      if (view.more.x > 0.0) {
        let shine = rain_waves(p);
        lit = lit * (1.0 - 0.6 * clamp(max(shine.x, shine.z), 0.0, 1.0)) + shine;
      }
    }
    lit += mix(vec3f(0.08, 0.13, 0.16), vec3f(0.18, 0.36, 0.46), map) * circle(level, REACH, squash);
    if (view.more.y > 0.0) { lit += vec3f(0.10, 0.17, 0.21) * (circle(level, 20.0, squash) + circle(level, 40.0, squash)); }
    // The bolt lights the land about it.
    lit += (lit + 0.05) * vec3f(1.3, 1.5, 2.2) * view.town.w * 1.2 * exp(-length((p - view.bolt.xy) * vec2f(1.0, 0.8)) / 6.0);
    lit = mix(lit, haze * 0.85, 1.0 - smoothstep(-66.0, -50.0, down));
    c = mix(lit, c, smoothstep(-0.6, 0.4, above));
  }
  if (sky.count.z > 0.0) {
    // The beam from the dome out to the edge, thinner where rain has taken from it.
    let turn = sky.beam.x * TAU;
    let from_ = pixel_of(vec3f(0.0, 0.0, RADOME));
    let ab = pixel_of(vec3f(vec2f(sin(turn), -cos(turn)) * REACH, 0.3)) - from_;
    let t = clamp(dot(at - from_, ab) / dot(ab, ab), 0.0, 1.0);
    let d = length(at - from_ - ab * t) / k;
    let ray = i32(fract(sky.beam.x) * f32(RAYS)) % RAYS;
    let wave = path[ray * GATES + min(GATES - 1, i32(t * f32(GATES)))].x;
    let wide = 0.16 + 0.72 * t;
    let fade = (1.0 - 0.55 * t) * (1.0 - smoothstep(0.995, 1.0, t)) * max(wave, 0.12);
    c += (vec3f(0.10, 0.50, 0.85) * exp(-d * d / (wide * wide)) + vec3f(0.45, 0.75, 0.9) * exp(-d * d / (0.02 * wide * wide + 0.002)) * 0.8 + vec3f(0.02, 0.10, 0.17) * exp(-d / (2.6 * wide))) * fade;
  }
  let tower = radar_seen(at);
  c = mix(c, tower.c, tower.a);
  // One looks down from the east, so a cloud over the beam or the tower is always the nearer one.
  let storm = clouds_at(at);
  c = storm.rgb + storm.a * c;
  if (view.town.w > 0.01) {
    let foot = pixel_of(vec3f(view.bolt.xy, 0.0));
    c += vec3f(0.80, 0.86, 1.25) * view.town.w * bolt_light(at, foot + vec2f(-1.6 * k, -10.5 * view.place.w), foot, 101u + u32(view.clouds[1].z), 0.085 * k);
  }
  let houses_ = town_seen(at);
  c = mix(c, houses_.c, houses_.a);
  c = mix(c, vec3f(0.80, 0.88, 1.0), 0.75 * hail_seen(at));
  // A soft shoulder.
  c *= 1.15;
  return vec4f(clamp(c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14), vec3f(0.0), vec3f(1.0)), 1.0);
}
