struct FieldGpuSamplingConfig {
  base: u32,
  n: u32,
  nativeKind: u32,
  projection: u32,
  referencePhase: f32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
  worldToLatticeX: vec4<f32>,
  worldToLatticeY: vec4<f32>,
}

const FG_PROJECTION_NATIVE: u32 = 0u;
const FG_PROJECTION_DENSITY: u32 = 1u;
const FG_PROJECTION_PHASE: u32 = 2u;
const FG_PROJECTION_SIGNED_AMPLITUDE: u32 = 3u;
const FG_PROJECTION_MAGNITUDE: u32 = 4u;
const FG_KIND_SCALAR: u32 = 1u;
const FG_KIND_VECTOR: u32 = 2u;
const FG_KIND_COMPLEX: u32 = 3u;
const FG_FLAG_NATIVE_VALID: u32 = 1u;
const FG_MAX_FINITE_F32: f32 = 0x1.fffffep+127;

fn fg_output_kind(config: FieldGpuSamplingConfig) -> u32 {
  if (config.projection == FG_PROJECTION_NATIVE) { return config.nativeKind; }
  return FG_KIND_SCALAR;
}

fn fg_unavailable(kind: u32) -> FieldProgramSample {
  return FieldProgramSample(vec2<f32>(0.0), 0u, kind);
}

fn fg_finite(value: f32) -> bool { return abs(value) <= FG_MAX_FINITE_F32; }
fn fg_finite2(value: vec2<f32>) -> bool { return all(abs(value) <= vec2<f32>(FG_MAX_FINITE_F32)); }

fn fg_native_sample(index: u32, config: FieldGpuSamplingConfig) -> FieldProgramSample {
  let kind = fg_output_kind(config);
  if (index >= config.n * config.n) { return fg_unavailable(kind); }
  let sample = fp_samples[config.base + index];
  if (sample.kind != config.nativeKind || (sample.flags & ~FG_FLAG_NATIVE_VALID) != 0u) {
    return fg_unavailable(kind);
  }
  if ((sample.flags & FG_FLAG_NATIVE_VALID) == 0u) { return fg_unavailable(kind); }
  if (!fg_finite2(sample.components)) { return fg_unavailable(kind); }
  return sample;
}

fn fg_project(sample: FieldProgramSample, config: FieldGpuSamplingConfig) -> FieldProgramSample {
  let outputKind = fg_output_kind(config);
  if ((sample.flags & FG_FLAG_NATIVE_VALID) == 0u) { return fg_unavailable(outputKind); }
  if (!fg_finite2(sample.components)) { return fg_unavailable(outputKind); }
  if (config.projection == FG_PROJECTION_NATIVE) { return sample; }

  var scalar = 0.0;
  var valid = true;
  if (config.projection == FG_PROJECTION_DENSITY) {
    if (config.nativeKind != FG_KIND_COMPLEX) { return fg_unavailable(outputKind); }
    scalar = cx_density(sample.components).value;
  } else if (config.projection == FG_PROJECTION_PHASE) {
    if (config.nativeKind != FG_KIND_COMPLEX) { return fg_unavailable(outputKind); }
    let phase = cx_phase(sample.components);
    scalar = phase.value;
    valid = phase.valid != 0u;
  } else if (config.projection == FG_PROJECTION_SIGNED_AMPLITUDE) {
    if (config.nativeKind != FG_KIND_COMPLEX) { return fg_unavailable(outputKind); }
    scalar = cx_signedAmplitude(sample.components, config.referencePhase).value;
  } else if (config.projection == FG_PROJECTION_MAGNITUDE) {
    if (config.nativeKind != FG_KIND_VECTOR) { return fg_unavailable(outputKind); }
    let largest = max(abs(sample.components.x), abs(sample.components.y));
    if (largest == 0.0) { scalar = 0.0; }
    else {
      let smallest = min(abs(sample.components.x), abs(sample.components.y));
      scalar = largest * sqrt(1.0 + (smallest / largest) * (smallest / largest));
    }
  } else { return fg_unavailable(outputKind); }

  if (!valid) { return fg_unavailable(outputKind); }
  if (!fg_finite(scalar)) { return fg_unavailable(outputKind); }
  return FieldProgramSample(vec2<f32>(scalar, 0.0), FG_FLAG_NATIVE_VALID, FG_KIND_SCALAR);
}

fn fg_lattice_projected(index: u32, config: FieldGpuSamplingConfig) -> FieldProgramSample {
  return fg_project(fg_native_sample(index, config), config);
}

fn fg_bilinear_components(world: vec2<f32>, config: FieldGpuSamplingConfig) -> FieldProgramSample {
  let outputKind = fg_output_kind(config);
  let homogeneous = vec3<f32>(world, 1.0);
  let uv = vec2<f32>(dot(config.worldToLatticeX.xyz, homogeneous), dot(config.worldToLatticeY.xyz, homogeneous));
  if (!fg_finite2(uv)) { return fg_unavailable(outputKind); }
  if (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0))) { return fg_unavailable(outputKind); }
  let position = uv * f32(config.n - 1u);
  let cell = min(vec2<u32>(floor(position)), vec2<u32>(config.n - 2u));
  let fraction = position - vec2<f32>(cell);
  let topLeft = fg_native_sample(cell.y * config.n + cell.x, config);
  let topRight = fg_native_sample(cell.y * config.n + cell.x + 1u, config);
  let bottomLeft = fg_native_sample((cell.y + 1u) * config.n + cell.x, config);
  let bottomRight = fg_native_sample((cell.y + 1u) * config.n + cell.x + 1u, config);
  if ((topLeft.flags & FG_FLAG_NATIVE_VALID) == 0u || (topRight.flags & FG_FLAG_NATIVE_VALID) == 0u
      || (bottomLeft.flags & FG_FLAG_NATIVE_VALID) == 0u || (bottomRight.flags & FG_FLAG_NATIVE_VALID) == 0u) {
    return fg_unavailable(outputKind);
  }
  let top = mix(topLeft.components, topRight.components, fraction.x);
  let bottom = mix(bottomLeft.components, bottomRight.components, fraction.x);
  let components = mix(top, bottom, fraction.y);
  if (!fg_finite2(components)) { return fg_unavailable(outputKind); }
  return FieldProgramSample(components, FG_FLAG_NATIVE_VALID, config.nativeKind);
}

fn fg_bilinear_projected(world: vec2<f32>, config: FieldGpuSamplingConfig) -> FieldProgramSample {
  return fg_project(fg_bilinear_components(world, config), config);
}
