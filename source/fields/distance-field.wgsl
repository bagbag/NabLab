// x-right/y-down coordinates; primitives are negative inside with a zero boundary.
// Boolean combinations preserve membership but are generally approximate distances.
// Warp is a coordinate pullback and does not preserve Euclidean-distance semantics.
// Callers provide finite, valid controls: nonnegative radii/extents/width, positive
// derivative spans, unit normal/light, and ambient in [0,1].
fn df_circle(p: vec2<f32>, radius: f32) -> f32 {
  return length(p) - radius;
}

fn df_box(p: vec2<f32>, halfExtents: vec2<f32>) -> f32 {
  let q = abs(p) - halfExtents;
  return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0);
}

fn df_capsule(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>, radius: f32) -> f32 {
  let segment = b - a;
  let squaredLength = dot(segment, segment);
  var along = 0.0;
  if (squaredLength != 0.0) {
    along = clamp(dot(p - a, segment) / squaredLength, 0.0, 1.0);
  }
  return length(p - a - along * segment) - radius;
}

// Width uses field-value units; it is not a geometric fillet radius.
fn df_smoothUnion(a: f32, b: f32, width: f32) -> f32 {
  if (width == 0.0) {
    return min(a, b);
  }
  let h = max(width - abs(a - b), 0.0) / width;
  return min(a, b) - width * h * h * h / 6.0;
}

fn df_smoothIntersection(a: f32, b: f32, width: f32) -> f32 {
  return -df_smoothUnion(-a, -b, width);
}

fn df_smoothSubtraction(a: f32, b: f32, width: f32) -> f32 {
  return df_smoothIntersection(a, -b, width);
}

// Evaluate the producer at this returned coordinate. This helper does not own
// a noise or flow algorithm.
fn df_warpPoint(p: vec2<f32>, displacement: vec2<f32>, strength: f32) -> vec2<f32> {
  return p + strength * displacement;
}

// Samples are left/right/top/bottom. Span is pairwise world-space separation:
// 2*h for a central difference and h for a one-sided boundary difference.
fn df_heightGradient(samples: vec4<f32>, span: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(samples.y - samples.x, samples.w - samples.z) / span;
}

// Differentiate the final warped/composed field, not its unwarped producer.
fn df_heightNormal(gradient: vec2<f32>, heightStrength: f32) -> vec3<f32> {
  return normalize(vec3<f32>(-heightStrength * gradient, 1.0));
}

// Degrees clockwise from screen north (-y), elevation above the xy plane.
fn df_compassLight(azimuthDegrees: f32, elevationDegrees: f32) -> vec3<f32> {
  let radiansPerDegree = 0.017453292519943295;
  let azimuth = azimuthDegrees * radiansPerDegree;
  let elevation = elevationDegrees * radiansPerDegree;
  return vec3<f32>(
    sin(azimuth) * cos(elevation),
    -cos(azimuth) * cos(elevation),
    sin(elevation),
  );
}

// Local height lighting only: no cast shadows, occlusion, or scalar mutation.
fn df_hillshade(normal: vec3<f32>, light: vec3<f32>, ambient: f32) -> f32 {
  return ambient + (1.0 - ambient) * max(0.0, dot(normal, light));
}
