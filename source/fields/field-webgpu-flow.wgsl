struct FieldFlowUniform {
  counts: vec4<u32>,
  sizes: vec4<f32>,
  arrowColor: vec4<f32>,
  tracerColor: vec4<f32>,
}
@group(3) @binding(0) var<uniform> fieldFlow: FieldFlowUniform;
@group(3) @binding(1) var<storage, read> fieldFlowParticles: array<vec4<f32>>;

struct FieldFlowArrowVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) @interpolate(flat) tail: vec2<f32>,
  @location(1) @interpolate(flat) tip: vec2<f32>,
  @location(2) @interpolate(flat) wingA: vec2<f32>,
  @location(3) @interpolate(flat) wingB: vec2<f32>,
  @location(4) @interpolate(flat) opacity: f32,
}
fn field_arrow_quad(
  vertex: u32, centerCss: vec2<f32>, direction: vec2<f32>, lengthCss: f32,
  drawable: bool, opacity: f32, backLength: f32, wingLength: f32,
) -> FieldFlowArrowVertex {
  let tail = centerCss - direction * lengthCss * 0.5;
  let tip = centerCss + direction * lengthCss * 0.5;
  let wing = vec2<f32>(-direction.y, direction.x) * wingLength;
  let back = tip - direction * backLength;
  let wingA = back + wing;
  let wingB = back - wing;
  var low = min(tail, min(tip, min(wingA, wingB))) - vec2<f32>(1.5);
  var high = max(tail, max(tip, max(wingA, wingB))) + vec2<f32>(1.5);
  if (!drawable) {
    low = vec2<f32>(-2048.0);
    high = low + vec2<f32>(1.0);
  }
  let corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
    vec2<f32>(-1.0, 1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
  );
  let corner = (corners[vertex] + vec2<f32>(1.0)) * 0.5;
  return FieldFlowArrowVertex(v_ndc(mix(low, high, corner)), tail, tip, wingA, wingB, opacity);
}
fn field_gradient_arrow_vertex(vertex: u32, instance: u32) -> FieldFlowArrowVertex {
  let columns = fieldFlow.counts.x;
  let rows = fieldFlow.counts.y;
  let cell = vec2<u32>(instance % columns, instance / columns);
  let centerCss = (vec2<f32>(cell) + vec2<f32>(0.5)) *
    vec2<f32>(view.transform1.w, view.transform2.x) / vec2<f32>(f32(columns), f32(rows));
  let contentLow = vec2<f32>(view.transform0.x) * vec2<f32>(view.transform1.w, view.transform2.x);
  let contentHigh = (vec2<f32>(1.0) - vec2<f32>(view.transform0.x)) *
    vec2<f32>(view.transform1.w, view.transform2.x);
  let physical = centerCss * view.transform1.yz / vec2<f32>(view.transform1.w, view.transform2.x);
  let world = v_world(physical);
  let gradient = v_scalar_world_gradient(world);
  let largestGradient = max(abs(gradient.value.x), abs(gradient.value.y));
  var lengthCss = 0.0;
  if (largestGradient >= 16.0) {
    // Legacy 16px cap is already saturated; avoid squaring a large finite gradient.
    lengthCss = 16.0;
  } else if (largestGradient > 0.0) {
    let scaledGradient = gradient.value / largestGradient;
    lengthCss = 16.0 * tanh(largestGradient * length(scaledGradient));
  }
  let t = clamp((lengthCss - 4.0) / 6.0, 0.0, 1.0);
  let opacity = round((t * t * (3.0 - 2.0 * t)) * 15.0) / 15.0;
  let cssSize = vec2<f32>(view.transform1.w, view.transform2.x);
  let cssGradientScale = (view.transform0.y * view.transform1.x) * (cssSize / max(cssSize.x, cssSize.y));
  var cssGradient = vec2<f32>(0.0);
  if (largestGradient > 0.0) {
    // Positive common factors do not affect direction; normalize before aspect/zoom scaling.
    cssGradient = (gradient.value / largestGradient) * cssGradientScale;
  }
  let componentScale = max(abs(cssGradient.x), abs(cssGradient.y));
  var direction = vec2<f32>(0.0);
  var drawable = gradient.valid && largestGradient > 0.0 && lengthCss > 4.0 && opacity > 0.0 &&
    componentScale > 0.0 && all(centerCss >= contentLow) && all(centerCss <= contentHigh);
  if (drawable) {
    let scaled = cssGradient / componentScale;
    direction = scaled / length(scaled);
    drawable = all(direction == direction);
  }
  let head = min(lengthCss * 0.4, 4.0);
  return field_arrow_quad(vertex, centerCss, direction, lengthCss, drawable, opacity, head, head * 0.6);
}
@vertex
fn field_flow_arrow_vertex(
  @builtin(vertex_index) vertex: u32,
  @builtin(instance_index) instance: u32,
) -> FieldFlowArrowVertex {
  if (fieldFlow.counts.w == 1u) { return field_gradient_arrow_vertex(vertex, instance); }
  let columns = fieldFlow.counts.x;
  let rows = fieldFlow.counts.y;
  let cell = vec2<u32>(instance % columns, instance / columns);
  let centerCss = (vec2<f32>(cell) + vec2<f32>(0.5)) *
    vec2<f32>(view.transform1.w, view.transform2.x) / vec2<f32>(f32(columns), f32(rows));
  let physical = centerCss * view.transform1.yz / vec2<f32>(view.transform1.w, view.transform2.x);
  let world = v_world(physical);
  let sample = fg_bilinear_components(world, viewSampling);
  let valid = v_valid(sample) && sample.kind == VIEW_VECTOR_KIND && all(sample.components == sample.components);
  var cssVelocity = vec2<f32>(0.0);
  if (valid) {
    cssVelocity = sample.components * (view.transform0.y * view.transform1.x) *
      vec2<f32>(view.transform1.w, view.transform2.x);
  }
  let speed = length(cssVelocity);
  var direction = vec2<f32>(1.0, 0.0);
  if (speed > 1e-8) { direction = cssVelocity / speed; }
  let lengthCss = min(fieldFlow.sizes.x, speed * 0.12);
  let wingLength = min(4.0, lengthCss * 0.25);
  let backLength = min(6.0, lengthCss * 0.4);
  return field_arrow_quad(vertex, centerCss, direction, lengthCss, valid && speed >= 1e-8, 1.0, backLength, wingLength);
}

fn field_flow_segment_distance(point: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> f32 {
  let delta = b - a;
  let squared = dot(delta, delta);
  var t = 0.0;
  if (squared > 0.0) { t = clamp(dot(point - a, delta) / squared, 0.0, 1.0); }
  return length(point - a - t * delta);
}
@fragment
fn field_flow_arrow_fragment(input: FieldFlowArrowVertex) -> @location(0) vec4<f32> {
  let physical = input.position.xy;
  let point = physical * vec2<f32>(view.transform1.w, view.transform2.x) / view.transform1.yz;
  let distanceToArrow = min(
    field_flow_segment_distance(point, input.tail, input.tip),
    min(
      field_flow_segment_distance(point, input.tip, input.wingA),
      field_flow_segment_distance(point, input.tip, input.wingB),
    ),
  );
  let aa = max(fwidth(distanceToArrow), 0.001);
  let halfWidth = fieldFlow.sizes.w * 0.5;
  let coverage = 1.0 - smoothstep(halfWidth - aa, halfWidth + aa, distanceToArrow);
  if (coverage <= 0.0) { discard; }
  return vec4<f32>(fieldFlow.arrowColor.rgb, fieldFlow.arrowColor.a * input.opacity * coverage);
}

struct FieldFlowTracerVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) local: vec2<f32>,
}
@vertex
fn field_flow_tracer_vertex(
  @builtin(vertex_index) vertex: u32,
  @builtin(instance_index) instance: u32,
) -> FieldFlowTracerVertex {
  let corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
    vec2<f32>(-1.0, 1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
  );
  let local = corners[vertex];
  let particle = fieldFlowParticles[instance];
  let center = v_css(particle.xy);
  let radius = fieldFlow.sizes.y;
  let css = center + local * (radius + 1.0);
  return FieldFlowTracerVertex(v_ndc(css), local);
}
@fragment
fn field_flow_tracer_fragment(input: FieldFlowTracerVertex) -> @location(0) vec4<f32> {
  let distanceFromCenter = length(input.local) * (fieldFlow.sizes.y + 1.0) - fieldFlow.sizes.y;
  let aa = max(fwidth(distanceFromCenter), 0.001);
  let coverage = 1.0 - smoothstep(-aa, aa, distanceFromCenter);
  if (coverage <= 0.0) { discard; }
  return vec4<f32>(fieldFlow.tracerColor.rgb, fieldFlow.tracerColor.a * coverage);
}
