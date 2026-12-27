// The invented land over the fault (field-fault.wgsl), worked out once: hills, woods, fields and a river. Kilometres from
// the middle of the picture, y down. Colours as the eye mixes them.
@group(0) @binding(0) var sheet: texture_storage_2d<rgba8unorm, write>;

fn noise(p: vec2f, seed: u32) -> f32 {
  let i = vec2i(floor(p));
  let f = p - floor(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(chance(i, seed), chance(i + vec2i(1, 0), seed), u.x),
    mix(chance(i + vec2i(0, 1), seed), chance(i + vec2i(1, 1), seed), u.x), u.y);
}
fn rough(p: vec2f, seed: u32) -> f32 {
  var sum = 0.0;
  var size = 0.5;
  var at = p;
  for (var k = 0u; k < 5u; k++) {
    sum += size * noise(at, seed + k);
    size *= 0.5;
    at = mat2x2f(1.6, 1.2, -1.2, 1.6) * at;
  }
  return sum / 0.97;
}
/** Where the river runs: it comes down from the hills, follows the fault for a while and crosses it. */
fn river(p: vec2f) -> f32 {
  let bed = 9.0 + 0.55 * p.y + 5.5 * sin(p.y / 7.0 + 0.6) + 2.6 * (noise(vec2f(p.y / 5.0, 3.0), 5u) - 0.5);
  return abs(p.x - bed) / sqrt(1.0 + pow(0.55 + 0.79 * cos(p.y / 7.0 + 0.6), 2.0));
}
/** Hills on both sides, with the fault in a straight valley between them; about 0 to 1. */
fn height(p: vec2f) -> f32 {
  let away = smoothstep(2.0, 15.0, abs(p.y - 2.0));
  let hills = smoothstep(0.36, 0.78, rough(p / vec2f(21.0, 13.0) + 7.0, 11u));
  let valley = smoothstep(0.4, 5.0, river(p));
  return (0.12 + 0.88 * away) * valley * (0.10 + hills * (0.35 + 0.9 * rough(p / 5.0, 31u))) + 0.03 * rough(p / 1.2, 41u);
}
fn field_colour(p: vec2f) -> vec3f {
  // Farms lie each their own way, and their fields share its lines.
  let farm = floor((p + 2.2 * (vec2f(noise(p / 6.0, 51u), noise(p / 6.0, 52u)) - 0.5)) / vec2f(9.0, 7.5));
  let id = vec2i(farm);
  let turn = 0.9 * (chance(id, 53u) - 0.5);
  let q = vec2f(cos(turn) * p.x + sin(turn) * p.y, cos(turn) * p.y - sin(turn) * p.x);
  let size = vec2f(1.9 + 1.6 * chance(id, 54u), 1.2 + 0.9 * chance(id, 55u));
  let row = floor(q.y / size.y);
  let shifted = vec2f(q.x / size.x + 0.5 * chance(vec2i(i32(row), id.x), 56u), q.y / size.y);
  let plot = vec2i(floor(shifted)) + 17 * id;
  let kind = chance(plot, 57u);
  let shade = 0.88 + 0.24 * chance(plot, 58u);
  var c = vec3f(0.36, 0.47, 0.25);
  if (kind > 0.30) { c = vec3f(0.44, 0.54, 0.29); }
  if (kind > 0.55) { c = vec3f(0.62, 0.58, 0.34); }
  if (kind > 0.74) { c = vec3f(0.50, 0.46, 0.36); }
  if (kind > 0.88) { c = vec3f(0.29, 0.42, 0.27); }
  let furrow = sin(6.2832 * q.y / 0.21 + 3.0 * chance(plot, 59u));
  let edge = (0.5 - abs(fract(shifted) - 0.5)) * size;
  let hedge = 1.0 - smoothstep(0.05, 0.11, min(edge.x, edge.y));
  return mix(c * shade * (1.0 + 0.035 * furrow), vec3f(0.22, 0.31, 0.18), 0.75 * hedge);
}

@compute @workgroup_size(8, 8)
fn fault_land(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(sheet));
  let step = LAND.x / size.x;
  let p = (vec2f(id.xy) + 0.5) * step - 0.5 * LAND;
  let high = height(p);
  let near = 0.12;
  let slope = vec2f(height(p + vec2f(near, 0.0)) - high, height(p + vec2f(0.0, near)) - high) / near;
  // Late sun from the north-west.
  let sun = normalize(vec3f(-0.62, -0.52, 0.72));
  let light = max(0.0, dot(normalize(vec3f(-3.4 * slope, 1.0)), sun)) / sun.z;
  let wild = smoothstep(0.16, 0.30, high + 0.12 * (rough(p / 2.0, 61u) - 0.5));
  let wood = smoothstep(0.47, 0.55, rough(p / 3.6, 71u) + 0.25 * wild - 0.10);
  let trees = 0.62 + 0.72 * rough(mat2x2f(0.8, 0.6, -0.6, 0.8) * p / 0.42, 81u);
  var c = field_colour(p);
  c = mix(c, mix(vec3f(0.43, 0.46, 0.29), vec3f(0.56, 0.52, 0.40), smoothstep(0.45, 0.95, high)), wild);
  c = mix(c, vec3f(0.17, 0.28, 0.17) * trees, 0.92 * wood);
  c = mix(c, vec3f(dot(c, vec3f(0.3, 0.6, 0.1))), 0.14) * (0.42 + 0.58 * light);
  let bank = river(p);
  c = mix(c, vec3f(0.33, 0.42, 0.25), 0.6 * (1.0 - smoothstep(0.5, 1.1, bank)));
  c = mix(c, vec3f(0.62, 0.60, 0.46), 0.8 * (1.0 - smoothstep(0.42, 0.52, bank)));
  c = mix(c, vec3f(0.20, 0.40, 0.50) + 0.05 * noise(p / vec2f(0.5, 1.4), 91u), 1.0 - smoothstep(0.34, 0.41, bank));
  textureStore(sheet, id.xy, vec4f(saturate(c), 1.0));
}
