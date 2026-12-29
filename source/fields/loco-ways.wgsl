// The middle lines of the steam's pipes, for all dots that follow them. The runtime puts WAY_POINTS places a line in front.
@group(0) @binding(7) var<storage, read> ways: array<vec4f>; // evenly along them, and half their bore
fn hash(n: u32) -> f32 {
  var x = n * 747796405u + 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  return f32((x >> 22u) ^ x) / 4294967295.0;
}
fn way_at(way: u32, share: f32) -> vec4f {
  let x = clamp(share, 0.0, 1.0) * f32(WAY_POINTS - 1u);
  let i = min(u32(x), WAY_POINTS - 2u);
  return mix(ways[way * WAY_POINTS + i], ways[way * WAY_POINTS + i + 1u], x - f32(i));
}
/** The place beside a way's middle line, `off` parts of half its bore. */
fn beside(way: u32, share: f32, off: f32) -> vec3f {
  let ahead = (way_at(way, share + 0.01) - way_at(way, share - 0.01)).xyz;
  let middle = way_at(way, share);
  let side = normalize(vec3f(-ahead.y, ahead.x, 0.0) + vec3f(0.0, 1e-5, 0.0));
  return middle.xyz + side * off * middle.w + vec3f(0.0, 0.0, -0.003);
}
