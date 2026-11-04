// Invocation-local value; valid is 0 where the field has no value (outside a frame, disabled, undefined phase).
struct FpValue { components: vec2<f32>, valid: u32, }

fn fp_unavailable() -> FpValue { return FpValue(vec2<f32>(0.0), 0u); }
fn fp_pair(value: vec2<f32>) -> FpValue { return FpValue(value, 1u); }
fn fp_scalar(value: f32) -> FpValue { return FpValue(vec2<f32>(value, 0.0), 1u); }

fn fp_add(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(); }
  return fp_pair(a.components + b.components);
}
fn fp_product(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(); }
  return fp_scalar(a.components.x * b.components.x);
}
fn fp_modify(raw: FpValue, gain: f32, offset: f32) -> FpValue {
  if (raw.valid == 0u) { return raw; }
  return fp_scalar(gain * (raw.components.x + offset));
}
fn fp_magnitude(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  let large = max(abs(value.components.x), abs(value.components.y));
  let small = min(abs(value.components.x), abs(value.components.y));
  if (large == 0.0) { return fp_scalar(0.0); }
  let ratio = small / large;
  return fp_scalar(large * sqrt(1.0 + ratio * ratio));
}
fn fp_density(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  return fp_scalar(cx_density(value.components).value);
}
fn fp_phase(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  let phase = cx_phase(value.components);
  return FpValue(vec2<f32>(phase.value, 0.0), phase.valid);
}
fn fp_signed(value: FpValue, referencePhase: f32) -> FpValue {
  if (value.valid == 0u) { return value; }
  return fp_scalar(cx_signedAmplitude(value.components, referencePhase).value);
}
fn fp_complexProduct(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(); }
  return fp_pair(ho_multiply(a.components,b.components));
}

fn fp_complexTerm(term: ComplexTerm, world: vec2<f32>, atomicTime: f32, sceneSeconds: f32) -> FpValue {
  return fp_pair(cx_term(term, world, atomicTime, sceneSeconds));
}
