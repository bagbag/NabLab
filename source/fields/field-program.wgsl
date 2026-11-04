// Invocation-local values distinguish semantic unavailability from numeric rejection.
struct FpValue { components: vec2<f32>, valid: u32, rejected: u32, }

fn fp_unavailable(rejected: u32) -> FpValue { return FpValue(vec2<f32>(0.0), 0u, rejected); }
fn fp_pair(value: vec2<f32>) -> FpValue {
  if (!all(abs(value) <= vec2<f32>(0x1.fffffep+127))) { return fp_unavailable(1u); }
  return FpValue(value, 1u, 0u);
}
fn fp_scalar(value: f32, legacy: bool) -> FpValue {
  if (!(abs(value) <= 0x1.fffffep+127) || (legacy && !(abs(value) <= 1000000.0))) { return fp_unavailable(1u); }
  return FpValue(vec2<f32>(value, 0.0), 1u, 0u);
}

fn fp_add(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(a.rejected | b.rejected); }
  return fp_pair(a.components + b.components);
}
fn fp_product(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(a.rejected | b.rejected); }
  return fp_scalar(a.components.x * b.components.x, false);
}
fn fp_modify(raw: FpValue, gain: f32, offset: f32, legacy: bool) -> FpValue {
  if (raw.valid == 0u) { return raw; }
  return fp_scalar(gain * (raw.components.x + offset), legacy);
}
fn fp_magnitude(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  let large = max(abs(value.components.x), abs(value.components.y));
  let small = min(abs(value.components.x), abs(value.components.y));
  if (large == 0.0) { return fp_scalar(0.0, false); }
  let ratio = small / large;
  return fp_scalar(large * sqrt(1.0 + ratio * ratio), false);
}
fn fp_density(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  return fp_scalar(cx_density(value.components).value, false);
}
fn fp_phase(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  let phase = cx_phase(value.components);
  return FpValue(vec2<f32>(phase.value, 0.0), phase.valid, 0u);
}
fn fp_signed(value: FpValue, referencePhase: f32) -> FpValue {
  if (value.valid == 0u) { return value; }
  return fp_scalar(cx_signedAmplitude(value.components, referencePhase).value, false);
}
fn fp_complexProduct(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(a.rejected | b.rejected); }
  return fp_pair(ho_multiply(a.components,b.components));
}

// Evaluate the accepted kernel with a unit coefficient, then check the authored
// coefficient multiply before cancellation with another term.
fn fp_complexTerm(term: ComplexTerm, world: vec2<f32>, atomicTime: f32, sceneSeconds: f32) -> FpValue {
  var unit = term;
  unit.coefficient = vec2<f32>(1.0,0.0);
  return fp_complexProduct(fp_pair(term.coefficient), fp_pair(cx_term(unit,world,atomicTime,sceneSeconds)));
}
