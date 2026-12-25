// Invocation-local value; valid is 0 where the field has no value (outside a frame, disabled, undefined phase).
// margin is how far a masked value lies inside its mask (a grid's walls), positive inside: art covers it with
// a solid (or background where it is dry) by its slope, compute readers treat it as no value. It stays separate from valid, so art's slope and
// coverage still run on masked pixels. Unmasked values carry FP_NO_MASK; a combined value takes the largest margin,
// as valid combines with &.
const FP_NO_MASK = -0x1.fffffep+127;
struct FpValue { components: vec2<f32>, valid: u32, margin: f32, }

fn fp_unavailable() -> FpValue { return FpValue(vec2<f32>(0.0), 0u, FP_NO_MASK); }
fn fp_pair(value: vec2<f32>) -> FpValue { return FpValue(value, 1u, FP_NO_MASK); }
fn fp_scalar(value: f32) -> FpValue { return FpValue(vec2<f32>(value, 0.0), 1u, FP_NO_MASK); }
fn fp_masked(value: FpValue, margin: f32) -> FpValue {
  return FpValue(value.components, value.valid, max(value.margin, margin));
}

fn fp_add(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(); }
  return fp_masked(fp_pair(a.components + b.components), max(a.margin, b.margin));
}
fn fp_product(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(); }
  return fp_masked(fp_scalar(a.components.x * b.components.x), max(a.margin, b.margin));
}
fn fp_modify(raw: FpValue, gain: f32, offset: f32) -> FpValue {
  if (raw.valid == 0u) { return raw; }
  return fp_masked(fp_scalar(gain * (raw.components.x + offset)), raw.margin);
}
fn fp_magnitude(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  let large = max(abs(value.components.x), abs(value.components.y));
  let small = min(abs(value.components.x), abs(value.components.y));
  if (large == 0.0) { return fp_masked(fp_scalar(0.0), value.margin); }
  let ratio = small / large;
  return fp_masked(fp_scalar(large * sqrt(1.0 + ratio * ratio)), value.margin);
}
fn fp_density(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  return fp_masked(fp_scalar(cx_density(value.components).value), value.margin);
}
fn fp_phase(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  let phase = cx_phase(value.components);
  return FpValue(vec2<f32>(phase.value, 0.0), phase.valid, value.margin);
}
fn fp_signed(value: FpValue, referencePhase: f32) -> FpValue {
  if (value.valid == 0u) { return value; }
  return fp_masked(fp_scalar(cx_signedAmplitude(value.components, referencePhase).value), value.margin);
}
fn fp_complexProduct(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(); }
  return fp_masked(fp_pair(ho_multiply(a.components,b.components)), max(a.margin, b.margin));
}

fn fp_complexTerm(term: ComplexTerm, world: vec2<f32>, atomicTime: f32, sceneSeconds: f32) -> FpValue {
  return fp_pair(cx_term(term, world, atomicTime, sceneSeconds));
}
