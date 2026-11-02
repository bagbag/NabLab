/** GLSL ES 3.00, highp float/int. Numeric parameters belong in uniforms.
 * Coordinates are x-right/y-down; primitives are negative inside, boundary zero.
 * Circle/box/capsule are Euclidean distances in their input coordinate units.
 * Boolean composition preserves hard set membership, not generally distance;
 * positive smooth width changes the boundary. Warping is coordinate pullback,
 * with no Euclidean-distance, invertibility, or conservative-step guarantee.
 * Callers supply finite controls: nonnegative radii, half-extents and width;
 * positive derivative spans, unit normal/light, ambient in [0,1].
 */
export const distanceFieldGlsl = `
float df_circle(vec2 p, float radius) {
  return length(p) - radius;
}
float df_box(vec2 p, vec2 halfExtents) {
  vec2 q = abs(p) - halfExtents;
  return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0);
}
float df_capsule(vec2 p, vec2 a, vec2 b, float radius) {
  vec2 segment = b - a;
  float squaredLength = dot(segment, segment);
  float along = squaredLength == 0.0 ? 0.0 : clamp(dot(p - a, segment) / squaredLength, 0.0, 1.0);
  return length(p - a - along * segment) - radius;
}
// Width is in field-value units, not a geometric fillet radius.
float df_smoothUnion(float a, float b, float width) {
  if (width == 0.0) return min(a, b);
  float h = max(width - abs(a - b), 0.0) / width;
  return min(a, b) - width * h * h * h / 6.0;
}
float df_smoothIntersection(float a, float b, float width) {
  return -df_smoothUnion(-a, -b, width);
}
float df_smoothSubtraction(float a, float b, float width) {
  return df_smoothIntersection(a, -b, width);
}
// Evaluate the producer at this returned coordinate. Displacement can be a
// shared noise/flow output; this helper does not own another noise algorithm.
vec2 df_warpPoint(vec2 p, vec2 displacement, float strength) {
  return p + strength * displacement;
}
// Samples: left/right/top/bottom. Span is the actual world-space separation
// between each pair: 2*h centrally, h for a one-sided boundary difference.
vec2 df_heightGradient(vec4 samples, vec2 span) {
  return vec2(samples.y - samples.x, samples.w - samples.z) / span;
}
// Differentiate the final warped/composed field, not its unwarped producer.
vec3 df_heightNormal(vec2 gradient, float heightStrength) {
  return normalize(vec3(-heightStrength * gradient, 1.0));
}
// Degrees clockwise from screen north (-y), elevation above the xy plane.
vec3 df_compassLight(float azimuthDegrees, float elevationDegrees) {
  vec2 angles = radians(vec2(azimuthDegrees, elevationDegrees));
  return vec3(sin(angles.x) * cos(angles.y), -cos(angles.x) * cos(angles.y), sin(angles.y));
}
// Local height lighting only: no cast shadows, occlusion, or scalar mutation.
float df_hillshade(vec3 normal, vec3 light, float ambient) {
  return ambient + (1.0 - ambient) * max(0.0, dot(normal, light));
}
`;
