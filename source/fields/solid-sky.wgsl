// `around` for solid bodies under an open sky (fields/solid-light.wgsl). The scene brings `ZENITH`, `HORIZON` and `LAND_COLOR`.
/** Light from the sky, the horizon toward the sun and the land, for a face that looks this way: `rough` 1 takes from all sides. */
fn around(n: vec3f, rough: f32) -> vec3f {
  let soft = mix(0.05, 0.75, rough);
  let up = smoothstep(-soft, soft, n.y + 0.02);
  let flat_ = max(length(n.xz), 0.001);
  let toward = 0.5 + 0.5 * dot(n.xz, normalize(eye.sun.xz)) / flat_ * min(1.0, flat_ * 1.5);
  let low = exp(-max(n.y, 0.0) * mix(4.5, 1.6, rough));
  let sky_ = mix(ZENITH, HORIZON * (0.42 + 0.95 * toward * toward), low * (0.55 + 0.45 * (1.0 - rough)));
  // Hills stand before the lowest of it.
  let hills = mix(1.0, 0.55, smoothstep(0.16 + soft, 0.0, abs(n.y)) * (1.0 - rough));
  return mix(LAND_COLOR * (0.7 + 0.9 * toward), sky_ * hills, up);
}
