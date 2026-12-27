// The storm's clouds: a tower of puffs with a flat base and a wide flat top. `storm_fog` makes their noise once,
// `storm_light` works out ahead how much sun gets through them, `shade_fragment` their shadow on the land, and
// `cloud_fragment` draws them and the rain below. All of this is drawn, nothing of it is weather that was worked out:
// clouds stand where the radar's showers are (model/rain-storm.ts). After rain.wgsl and storm-view.wgsl.
@group(0) @binding(1) var<uniform> view: View;
@group(0) @binding(2) var fog: texture_3d<f32>;
@group(0) @binding(3) var round_: sampler;
@group(0) @binding(4) var rain: texture_2d<f32>;
@group(0) @binding(5) var smooth_: sampler;
@group(0) @binding(6) var lit: texture_3d<f32>;
@group(0) @binding(7) var ground: texture_2d<f32>;
@group(0) @binding(0) var made: texture_storage_3d<rgba8unorm, write>;

fn chance(c: vec3f, period: f32, seed: u32) -> f32 {
  let q = c - period * floor(c / period);
  return rain_part(rain_hash(u32(q.x), u32(q.y), u32(q.z), seed));
}
fn puff(p: vec3f, period: f32, seed: u32) -> f32 {
  let i = floor(p);
  var near = 1.0;
  for (var k = 0; k < 27; k++) {
    let c = i + vec3f(f32(k % 3), f32((k / 3) % 3), f32(k / 9)) - 1.0;
    let d = p - c - vec3f(chance(c, period, seed), chance(c, period, seed + 1u), chance(c, period, seed + 2u));
    near = min(near, dot(d, d));
  }
  return 1.0 - sqrt(near);
}
fn swell(p: vec3f, period: f32, seed: u32) -> f32 {
  let i = floor(p);
  let f = p - i;
  let s = f * f * (3.0 - 2.0 * f);
  var sum = 0.0;
  for (var k = 0; k < 8; k++) {
    let c = vec3f(f32(k & 1), f32((k >> 1u) & 1), f32(k >> 2u));
    let w = mix(1.0 - s, s, c);
    sum += w.x * w.y * w.z * chance(i + c, period, seed);
  }
  return sum;
}
@compute @workgroup_size(4, 4, 4)
fn storm_fog(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec3f(id) + 0.5) / f32(textureDimensions(made).x);
  let slow = 0.55 * swell(4.0 * p, 4.0, 20u) + 0.3 * swell(8.0 * p, 8.0, 21u) + 0.15 * swell(16.0 * p, 16.0, 22u);
  let lumps = 0.6 * puff(4.0 * p, 4.0, 1u) + 0.27 * puff(8.0 * p, 8.0, 5u) + 0.13 * puff(16.0 * p, 16.0, 9u);
  let fine = 0.62 * puff(5.0 * p, 5.0, 31u) + 0.38 * puff(10.0 * p, 10.0, 35u);
  textureStore(made, id, vec4f(0.45 * slow + 0.55 * lumps + 0.06, fine, slow, 1.0));
}

// How dense the clouds are at a place, 0 to 1, and how far up in them it is.
struct Air { d: f32, h: f32 }
fn cloud_at(p: vec3f, fine: bool) -> Air {
  var tower = -1.0;
  var slab = -1.0;
  var up = 0.0;
  for (var k = 0; k < i32(view.bolt.w); k++) {
    let a = view.clouds[2 * k];
    let b = view.clouds[2 * k + 1];
    let h = (p.z - b.x) / (a.w - b.x);
    if (h < -0.02 || h > 1.15) { continue; }
    let q = p.xy - a.xy;
    let wide = a.z * (0.86 - 0.36 * smoothstep(0.0, 0.75, h));
    // The higher, the narrower; flat below, round on top.
    let s = min(1.0 - length(q - vec2f(0.22, 0.05) * a.z * h) / wide, (1.08 - h) * 1.9) - 0.4 * (1.0 - smoothstep(0.0, 0.03, h));
    if (s > tower) { tower = s; up = h; }
    if (b.y > 0.0) {
      // Where the air cannot rise any more it spreads.
      let far = length((q - vec2f(0.32, 0.1) * a.z) * vec2f(1.25, 0.78)) / (a.z * (0.45 + 0.75 * b.y));
      let thick = 2.6 - 1.7 * far;
      let flat = min(1.0 - far, 1.25 * (1.0 - abs(p.z - (a.w - 3.4)) / max(thick, 0.5)));
      if (flat > slab) { slab = flat; up = max(up, h); }
    }
  }
  if (max(tower, slab) < -0.5) { return Air(0.0, up); }
  let drift = vec3f(0.3, 0.075, 0.12) * view.more.z;
  let big = textureSampleLevel(fog, round_, (p - drift) / 31.0, 0.0);
  var d = 0.0;
  if (tower > -0.5) {
    var s = tower + 1.35 * (big.x - 0.53);
    if (fine) {
      let mid = textureSampleLevel(fog, round_, (p - drift) / 19.0 + 0.3, 0.0);
      let small = textureSampleLevel(fog, round_, (p - drift) / 6.4 + 0.7, 0.0);
      // Crisp above, worn below.
      s += (0.85 * (mid.y - 0.5) + 0.20 * (small.y - 0.5)) * mix(0.45, 1.0, smoothstep(0.05, 0.4, up));
    }
    d = clamp(8.0 * s, 0.0, 1.0);
  }
  if (slab > -0.5) {
    // Drawn out like brushed hair.
    let hair = textureSampleLevel(fog, round_, vec3f((p.x - drift.x) / 60.0, (p.y - drift.y) / 27.0, p.z / 40.0) + 0.2, 0.0);
    d = max(d, clamp(3.2 * (slab + 0.9 * (hair.z - 0.52) + 0.6 * (hair.y - 0.5) + 0.35 * (big.x - 0.53)), 0.0, 1.0));
  }
  return Air(d, up);
}

@compute @workgroup_size(4, 4, 4)
fn storm_light(@builtin(global_invocation_id) id: vec3u) {
  let p = view.low.xyz + (vec3f(id) + 0.5) / vec3f(textureDimensions(made)) * (view.high.xyz - view.low.xyz);
  var sum = 0.0;
  var step = 1.0;
  var far = 0.6;
  for (var k = 0; k < 7; k++) {
    sum += cloud_at(p + SUN * far, k < 2).d * step;
    far += step;
    step *= 1.5;
  }
  textureStore(made, id, vec4f(exp(-0.9 * sum), exp(-0.17 * sum), 0.0, 1.0));
}

// How much of the sun comes down between the clouds, over SKY km of land.
@fragment
fn shade_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = (at.xy / view.high.w - 0.5) * SKY;
  var sum = 0.0;
  for (var k = 0; k < 24; k++) {
    let z = 9.5 + 1.5 * f32(k);
    sum += cloud_at(vec3f(p, 0.0) + SUN * (z / SUN.z), false).d;
  }
  return vec4f(exp(-0.36 * sum), 0.0, 0.0, 1.0);
}

// Light of the clouds and the rain below them, and how much of what is behind comes through. `low.w` is how many pixels of
// the picture one here is.
@fragment
fn cloud_fragment(@builtin(position) spot: vec4f) -> @location(0) vec4f {
  let at = spot.xy * view.low.w;
  let p = flat_at(at);
  let lift = COS / SIN;
  let z = textureSampleLevel(ground, smooth_, at / view.size.xy, 0.0).a;
  var light = vec3f(0.0);
  var left = 1.0;
  // Uneven starts hide the steps.
  let mark = fract(52.9829189 * fract(dot(spot.xy, vec2f(0.06711056, 0.00583715))));
  let step = 0.55;
  let far = step / SIN;
  let glow = vec3f(view.bolt.xy, 14.0);
  // The town must be seen under its storm: before it the cloud is no more than a breath.
  let over = (at - pixel_of(vec3f(view.town.xy, 1.5))) / (view.place.z * vec2f(12.5, 8.5));
  let thin = 1.0 - 0.93 * exp(-pow(dot(over, over), 2.0));
  var h = view.high.z - mark * step;
  for (var s = 0; s < 96; s++) {
    if (h <= max(z, 0.0) || left < 0.02) { break; }
    let q = vec3f(p.x + h * lift, p.y, h);
    if (h > 9.4) {
      let air = cloud_at(q, true);
      if (air.d > 0.004) {
        let sun = textureSampleLevel(lit, smooth_, (q - view.low.xyz) / (view.high.xyz - view.low.xyz), 0.0);
        // The nearest puff's own shadow, finer than the box holds.
        let near = cloud_at(q + 1.1 * SUN, true).d;
        let high = clamp((h - 10.0) / 28.0, 0.0, 1.0);
        var c = SUNLIGHT * vec3f(1.0, 0.86, 0.68) * (sun.x * mix(1.0, 0.30, near) * 1.15 + 0.05 * sun.y);
        c += mix(vec3f(0.016, 0.024, 0.042), vec3f(0.115, 0.130, 0.205), high * (0.45 + 0.55 * high)) * (1.0 - 0.4 * near);
        c += vec3f(0.75, 0.88, 1.35) * view.town.w * exp(-length((q - glow) * vec3f(1.0, 1.0, 0.7)) / 4.2);
        let stops = (1.0 - exp(-air.d * far * 1.2)) * thin;
        light += left * stops * c;
        left *= 1.0 - stops;
      }
    } else {
      // Veils of rain that lean with the wind. They look the same with hail and without.
      let fall = textureSampleLevel(rain, smooth_, (q.xy - vec2f(0.10, 0.025) * (9.4 - h)) / SKY + 0.5, 0.0);
      if (fall.x > 0.1) {
        let much = clamp(log2(1.0 + fall.x) / 6.0, 0.0, 1.0);
        let t = view.more.z;
        let veil = 0.35 + 2.2 * rain_noise(vec2f(p.y * 2.4 + 0.24 * h, q.x * 0.5 + 0.2 * h + 3.0 * t), 55u) * rain_noise(vec2f(p.y * 7.5 + 0.75 * h, 3.0 + 0.4 * h + 7.0 * t), 56u);
        let stops = (1.0 - exp(-0.075 * much * veil * far * smoothstep(-1.0, 6.0, h))) * mix(0.55, 1.0, thin);
        light += left * stops * (vec3f(0.095, 0.125, 0.185) + vec3f(0.35, 0.42, 0.7) * view.town.w * exp(-length(q.xy - view.bolt.xy) / 5.0));
        left *= 1.0 - stops;
      }
    }
    h -= step;
  }
  return vec4f(light, left);
}
