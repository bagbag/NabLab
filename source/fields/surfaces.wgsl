// Photographed surfaces for any scene: read after `surfaceNumbers` (model/surfaces.ts), as group 2. The scene colors and lights them.

@group(2) @binding(0) var evenly: sampler;
/** Photographed surfaces (model/surfaces.ts), a layer each: a quarter of the color as a multiple of its mean. */
@group(2) @binding(1) var colors: texture_2d_array<f32>;
/** Their slope along the two sides, a height for a length, and their height, 0 to 1. */
@group(2) @binding(2) var shapes: texture_2d_array<f32>;

struct Surface {
  /** As a multiple of the thing's own color; on the mean 1. */
  color: vec3f,
  /** In the frame of the picture: right, up and out of the face. */
  normal: vec3f,
  /** 0 the lowest place, 1 the highest. */
  height: f32,
  /** 1 is dull, near 0 a mirror. */
  rough: f32,
}
/** One of the photographed surfaces, by the place on the face in metres and what a pixel covers of it: `one` and `other` its sides. */
fn material(layer: i32, at: vec2f, one: vec2f, other: vec2f) -> Surface {
  var roughs = ROUGHS;
  if (dot(one, one) > 1.0) { return Surface(vec3f(1.0), vec3f(0.0, 0.0, 1.0), 0.5, roughs[layer]); }
  var tiles = TILES;
  let size = tiles[layer];
  let p = at / size;
  let shape = textureSampleGrad(shapes, evenly, p, layer, one / size, other / size);
  let near = textureSampleGrad(colors, evenly, p, layer, one / size, other / size).xyz;
  // The same once more, turned and four times as large, breaks its repeats. What has a grain keeps its direction.
  var turn = mat2x2f(0.189, 0.150, -0.150, 0.189);
  var grains = GRAINS;
  if (grains[layer]) { turn = mat2x2f(0.23, 0.0, 0.0, 0.23); }
  let wide = textureSampleGrad(colors, evenly, turn * p + 0.37, layer, turn * one / size, turn * other / size).xyz;
  return Surface(4.0 * near * (0.40 + 2.40 * wide), normalize(vec3f(-2.4 * (shape.xy - 0.5), 1.0)), shape.z, roughs[layer]);
}
/** The same for a face seen from no matter where: `foot` is what a pixel covers of it, in metres. */
fn surface(layer: i32, at: vec2f, foot: f32) -> Surface { return material(layer, at, vec2f(foot, 0.0), vec2f(0.0, foot)); }
