// Works out ahead what the drops and the picture both look up: the land once, and before every picture the rain over it.

@group(0) @binding(0) var<uniform> sky: Sky;
@group(0) @binding(1) var sheet: texture_storage_2d<rgba16float, write>;

const WATER = 60.0;
fn hill(p: vec2f, middle: vec2f, size: vec2f) -> f32 {
  let d = (p - middle) / size;
  return exp(-dot(d, d));
}
fn land_height(p: vec2f) -> f32 {
  // A ridge in the west, a lone hill in the south, a lake in the east with a river running into it from the ridge.
  let bend = (p.x + 23.0 - 0.35 * p.y + 5.0 * (rain_noise(p / 14.0, 3u) - 0.5)) / 4.6;
  let ridge = exp(-bend * bend - pow((p.y - 6.0) / 21.0, 2.0));
  var high = 70.0 + 190.0 * rain_rough(p / 11.0, 11u);
  high += ridge * (420.0 + 720.0 * rain_rough(p / 4.0 + 9.0, 12u));
  high += hill(p, vec2f(7.0, 19.0), vec2f(4.6, 3.6)) * 420.0 * (0.6 + 0.6 * rain_rough(p / 2.0, 13u));
  // Far ranges beyond what the radar sees.
  high += 500.0 * smoothstep(75.0, 120.0, length(p)) * pow(rain_rough(p / 22.0, 14u), 1.5) * 1.6;
  let shore = 1.0 + 0.9 * (rain_rough(p / 5.0, 15u) - 0.5);
  high = mix(high, 20.0, clamp(1.5 * hill(p, vec2f(29.0, 9.0), vec2f(11.0, 5.0) * shore), 0.0, 1.0));
  let bed = 7.0 + 4.5 * sin(p.x / 6.5) + 5.0 * (rain_noise(p / 8.0, 16u) - 0.5);
  let river = exp(-pow((p.y - bed) / 0.42, 2.0)) * smoothstep(-17.0, -13.0, p.x) * (1.0 - smoothstep(24.0, 30.0, p.x));
  high = mix(high, 30.0, clamp(1.6 * river, 0.0, 1.0));
  // The radar stands on a rise.
  return high + 60.0 * hill(p, vec2f(0.0), vec2f(3.0));
}

@compute @workgroup_size(8, 8)
fn rain_land(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(sheet));
  let step = LAND / size.x;
  let p = (vec2f(id.xy) + 0.5) * step - 0.5 * LAND;
  let raw = land_height(p);
  let wet = 1.0 - smoothstep(WATER - 5.0, WATER + 3.0, raw);
  let high = max(raw, WATER);
  // Low evening sun from the north-west over a land made three times as steep.
  let slope = 3.0 * vec2f(land_height(p + vec2f(step, 0.0)) - raw, land_height(p + vec2f(0.0, step)) - raw) / (1000.0 * step);
  let sun = normalize(vec3f(-0.86, -0.42, 0.42));
  var light = max(dot(normalize(vec3f(-slope * (1.0 - wet), 1.0)), sun), 0.0) / sun.z;
  var shade = 1.0;
  for (var k = 1; k <= 24; k++) {
    let far = 0.35 * f32(k);
    let over = 3.0 * (land_height(p + normalize(sun.xy) * far) - high) - 1000.0 * far * sun.z / length(sun.xy);
    shade = min(shade, 1.0 - smoothstep(-60.0, 60.0, over));
  }
  light *= mix(0.25, 1.0, shade);
  textureStore(sheet, id.xy, vec4f(high, light, wet, rain_rough(p / 5.0, 21u)));
}

@compute @workgroup_size(8, 8)
fn rain_fall(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(sheet));
  let p = (vec2f(id.xy) + 0.5) / size * SKY - 0.5 * SKY;
  var rain = 0.0;
  var hail = 0.0;
  var cloud = 0.0;
  var wide = 0.0;
  for (var k = 0u; k < u32(sky.count.x); k++) {
    let shower = sky.showers[2u * k];
    let seed = u32(sky.showers[2u * k + 1u].x);
    var d = (p - shower.xy) / shower.z;
    if (dot(d, d) > 9.0) { continue; }
    // Lengths of its own shape go with it as it drifts.
    d += 1.1 * (vec2f(rain_noise(1.1 * d + 20.0, seed), rain_noise(1.1 * d + 50.0, seed)) - 0.5);
    let far = dot(d, d);
    let ragged = 0.2 + 1.6 * rain_rough(1.9 * d + 30.0, seed);
    rain += shower.w * exp(-1.1 * far * far) * ragged;
    hail += exp(-5.0 * far) * min(1.0, shower.w / 25.0) * sky.air.z * sky.showers[2u * k + 1u].y;
    cloud = max(cloud, exp(-0.62 * far) * (0.75 + 0.5 * ragged));
    wide = max(wide, exp(-0.62 * far) * smoothstep(20.0, 50.0, shower.z));
  }
  textureStore(sheet, id.xy, vec4f(select(0.0, rain, rain > 0.1), select(0.0, hail, hail > 0.02), cloud, wide));
}
