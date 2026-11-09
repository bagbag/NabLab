// Shape distances and the smooth blend kernel; the TS twin is shape-field.ts.
// Distances are positive inside and zero on the outline (fx-wnf), in the caller's local units: the caller divides
// the position by the frame size and multiplies the result back, so they stay exact under uniform scale.
// Primitives restored from the deleted distance-field.wgsl (3bbe2c4^) with the sign flipped.

fn sf_circle(p: vec2<f32>) -> f32 {
  return 1.0 - length(p);
}

fn sf_box(p: vec2<f32>, halfExtents: vec2<f32>) -> f32 {
  let q = abs(p) - halfExtents;
  return -(length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0));
}

fn sf_segment(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>, radius: f32) -> f32 {
  let segment = b - a;
  let squaredLength = dot(segment, segment);
  var along = 0.0;
  if (squaredLength != 0.0) {
    along = clamp(dot(p - a, segment) / squaredLength, 0.0, 1.0);
  }
  return radius - length(p - a - along * segment);
}

// The stadium inscribed in the box of these half-extents: radius the shorter one, along the longer axis.
fn sf_capsule(p: vec2<f32>, halfExtents: vec2<f32>) -> f32 {
  let radius = min(halfExtents.x, halfExtents.y);
  let end = halfExtents - vec2<f32>(radius);
  return sf_segment(p, -end, end, radius);
}

// Smooth min whose width is the reach (fx-i878g): the result drops below min(a, b) only where |a - b| < width.
// Profile 0 is cubic, 1 circular: Quilez's circular form without his normalisation (fx-3unbd). Width 0 is hard.
fn sf_smin(a: f32, b: f32, width: f32, profile: u32) -> f32 {
  if (width <= 0.0) {
    return min(a, b);
  }
  let h = max(width - abs(a - b), 0.0) / width;
  if (profile == 1u) {
    return min(a, b) - width * 0.5 * (1.0 + h - sqrt(1.0 - h * (h - 2.0)));
  }
  return min(a, b) - width * h * h * h / 6.0;
}

fn sf_smax(a: f32, b: f32, width: f32, profile: u32) -> f32 {
  return -sf_smin(-a, -b, width, profile);
}
