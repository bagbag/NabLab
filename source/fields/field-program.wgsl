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

// Same finite preflights as the accepted scalar compiler: do not evaluate an
// overflowing intermediate and hope a later zero/cancellation will repair it.
fn fp_productOverflows(a: f32, b: f32) -> bool {
  if (abs(a) <= 1.0 || abs(b) <= 1.0) { return false; }
  let left = frexp(abs(a));
  let right = frexp(abs(b));
  let product = frexp(left.fract * right.fract);
  return left.exp + right.exp + product.exp > 128;
}
fn fp_sumOverflows(a: f32, b: f32) -> bool {
  if (abs(a) <= 0x1.fffffep+126 && abs(b) <= 0x1.fffffep+126) { return false; }
  return abs(a * 0.5 + b * 0.5) > 0x1.fffffep+126;
}
fn fp_add(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(a.rejected | b.rejected); }
  if (fp_sumOverflows(a.components.x, b.components.x) || fp_sumOverflows(a.components.y, b.components.y)) { return fp_unavailable(1u); }
  return fp_pair(a.components + b.components);
}
fn fp_product(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(a.rejected | b.rejected); }
  if (fp_productOverflows(a.components.x, b.components.x)) { return fp_unavailable(1u); }
  return fp_scalar(a.components.x * b.components.x, false);
}
fn fp_modify(raw: FpValue, gain: f32, offset: f32, legacy: bool) -> FpValue {
  if (raw.valid == 0u) { return raw; }
  if (fp_sumOverflows(raw.components.x, offset)) { return fp_unavailable(1u); }
  let shifted = raw.components.x + offset;
  if (fp_productOverflows(gain, shifted)) { return fp_unavailable(1u); }
  return fp_scalar(gain * shifted, legacy);
}
fn fp_magnitude(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  let large = max(abs(value.components.x), abs(value.components.y));
  let small = min(abs(value.components.x), abs(value.components.y));
  if (large == 0.0) { return fp_scalar(0.0, false); }
  let ratio = small / large;
  let factor = sqrt(1.0 + ratio * ratio);
  if (fp_productOverflows(large, factor)) { return fp_unavailable(1u); }
  return fp_scalar(large * factor, false);
}
fn fp_density(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  let p = value.components;
  if (fp_productOverflows(p.x, p.x) || fp_productOverflows(p.y, p.y)) { return fp_unavailable(1u); }
  if (fp_sumOverflows(p.x * p.x, p.y * p.y)) { return fp_unavailable(1u); }
  return fp_scalar(cx_density(p).value, false);
}
fn fp_phase(value: FpValue) -> FpValue {
  if (value.valid == 0u) { return value; }
  let phase = cx_phase(value.components);
  return FpValue(vec2<f32>(phase.value, 0.0), phase.valid, 0u);
}
fn fp_signed(value: FpValue, referencePhase: f32) -> FpValue {
  if (value.valid == 0u) { return value; }
  let phase = ho_phase(referencePhase);
  let real = value.components.x * phase.x;
  let imaginary = value.components.y * phase.y;
  if (fp_sumOverflows(real, imaginary)) { return fp_unavailable(1u); }
  return fp_scalar(cx_signedAmplitude(value.components, referencePhase).value, false);
}
fn fp_complexProduct(a: FpValue, b: FpValue) -> FpValue {
  if (a.valid == 0u || b.valid == 0u) { return fp_unavailable(a.rejected | b.rejected); }
  let x = a.components; let y = b.components;
  if (fp_productOverflows(x.x,y.x) || fp_productOverflows(x.y,y.y)
      || fp_productOverflows(x.x,y.y) || fp_productOverflows(x.y,y.x)) { return fp_unavailable(1u); }
  if (fp_sumOverflows(x.x*y.x,-x.y*y.y) || fp_sumOverflows(x.x*y.y,x.y*y.x)) { return fp_unavailable(1u); }
  return fp_pair(ho_multiply(x,y));
}

// Evaluate the accepted kernel with a unit coefficient, then guard the authored
// coefficient multiply independently before cancellation with another term.
fn fp_complexTerm(term: ComplexTerm, world: vec2<f32>, atomicTime: f32, sceneSeconds: f32) -> FpValue {
  var unit = term;
  unit.coefficient = vec2<f32>(1.0,0.0);
  return fp_complexProduct(fp_pair(term.coefficient), fp_pair(cx_term(unit,world,atomicTime,sceneSeconds)));
}
