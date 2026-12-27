// What the sum of the drops (rain-sum.wgsl) and the picture (field-rain.wgsl) share: what is in the sky now, and the hash
// that land, showers and drops are made from. Places are kilometres east and south of the radar.

struct Sky {
  // Scene seconds, how wide drops are against usual ones, how much hail heavy rain brings, the wave in mm.
  air: vec4f,
  // Turns the beam has made, the first direction to listen in, how many, and the number of this turn.
  beam: vec4f,
  // How many showers; seconds of a turn; 1 while the beam turns; how far up it looks, in radians.
  count: vec4f,
  // Wind in m/s; 1 while the map shows it; how much of what stands still the receiver takes out of an echo's height, 0 to 1.
  wind: vec4f,
  // Two each: middle, size (km) and mm an hour; then what its shape is made from, and its share of the scene's hail.
  showers: array<vec4f, 24>,
  // Pulses in flight: their direction in turns and the seconds since they left, below 0 for none.
  pulses: array<vec4f, 8>,
}
const REACH = 60.0;
const RAYS = 360;
const GATES = 240;
const GATE = 0.25;
const TAU = 6.283185307;
// Kilometres a side of the squares of land and of sky that are worked out ahead.
const LAND = 460.0;
const SKY = 150.0;

fn rain_hash(a: u32, b: u32, c: u32, d: u32) -> u32 {
  var h = (a * 0x9E3779B1u) ^ (b * 0x85EBCA77u) ^ (c * 0xC2B2AE3Du) ^ (d * 0x27D4EB2Fu);
  h = (h ^ (h >> 15u)) * 0x2C1B3C6Du;
  h = (h ^ (h >> 12u)) * 0x297A2D39u;
  return h ^ (h >> 15u);
}
fn rain_part(h: u32) -> f32 {
  return f32(h >> 8u) / 16777216.0;
}
fn rain_next(h: u32) -> u32 {
  return rain_hash(h, 1u, 2u, 3u);
}

fn rain_noise(p: vec2f, seed: u32) -> f32 {
  let i = floor(p);
  let f = p - i;
  let s = f * f * f * (f * (6.0 * f - 15.0) + 10.0);
  let c = vec2u(vec2i(i) + 32768);
  let top = mix(rain_part(rain_hash(c.x, c.y, seed, 5u)), rain_part(rain_hash(c.x + 1u, c.y, seed, 5u)), s.x);
  let low = mix(rain_part(rain_hash(c.x, c.y + 1u, seed, 5u)), rain_part(rain_hash(c.x + 1u, c.y + 1u, seed, 5u)), s.x);
  return mix(top, low, s.y);
}
// 0 to 1, the finer the weaker. Each layer lies turned against the one before, so that no grid shows.
fn rain_rough(p: vec2f, seed: u32) -> f32 {
  let turned = mat2x2f(0.8, 0.6, -0.6, 0.8);
  var q = p;
  var sum = 0.0;
  var part = 0.5;
  for (var k = 0; k < 4; k++) {
    sum += part * rain_noise(q, seed);
    q = turned * q * 2.1 + 7.3;
    part *= 0.52;
  }
  return sum / 0.965;
}
