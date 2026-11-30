// Appended to the accepted field display and direct sampling projections.
struct LoopParams {
  mode: u32, slot: u32, groups: u32, edges: u32,
  spanOffset: u32, spans: u32, partialOffset: u32, partials: u32,
  i0: f32, j0: f32, h: f32, winding: f32,
}
@group(0) @binding(1) var<uniform> sampling: FieldGpuSamplingConfig;
@group(0) @binding(2) var<storage, read> geometry: array<u32>;
@group(0) @binding(3) var<storage, read_write> partial: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> fieldParams: FpWords;
@group(0) @binding(5) var<storage, read> fieldInputs: FpWords;
@group(0) @binding(6) var<storage, read> gridOutputs: FpWords;
@group(0) @binding(7) var<uniform> loopParams: LoopParams;
var<workgroup> loop_partials: array<vec4<f32>, 64>;

fn loop_field(position: vec2<f32>) -> FieldProgramSample {
  let v = fp_art(position);
  let flags = select(0u, FG_FLAG_NATIVE_VALID, v.valid != 0u && v.margin <= 0.0);
  return fg_project(FieldProgramSample(v.components, flags, sampling.nativeKind), sampling);
}
fn loop_position(column: u32, row: u32) -> vec2<f32> {
  return (vec2<f32>(f32(column), f32(row)) + vec2<f32>(loopParams.i0, loopParams.j0)) * loopParams.h;
}
fn loop_valid(sample: FieldProgramSample) -> bool {
  return (sample.flags & FG_FLAG_NATIVE_VALID) != 0u &&
    all(abs(sample.components) <= vec2<f32>(3.402823e38));
}
fn loop_area(position: vec2<f32>, weight: f32) -> vec4<f32> {
  let sample = loop_field(position);
  if (!loop_valid(sample)) {
    return vec4<f32>(0.0, 0.0, 1.0, 0.0);
  }
  return vec4<f32>(sample.components.x * weight * loopParams.h * loopParams.h, 0.0, 0.0, 0.0);
}
@compute @workgroup_size(64)
fn loop_accumulate(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) lane: u32) {
  _ = arrayLength(&fieldParams.data);
  _ = arrayLength(&fieldInputs.data);
  _ = arrayLength(&gridOutputs.data);
  var terms = vec4<f32>(0.0);
  let unit = group.x * 64u + lane;
  let stride = loopParams.groups * 64u;
  if (loopParams.mode < 2u) {
    let width = select(4u, 2u, loopParams.mode == 0u);
    for (var index = unit; index < loopParams.edges; index += stride) {
      let at = index * width;
      let sample = loop_field(vec2<f32>(bitcast<f32>(geometry[at]), bitcast<f32>(geometry[at + 1u])));
      if (!loop_valid(sample)) {
        terms.z += 1.0;
      } else if (loopParams.mode == 1u) {
        let dx = bitcast<f32>(geometry[at + 2u]);
        let dy = bitcast<f32>(geometry[at + 3u]);
        terms.x -= loopParams.winding * dot(sample.components, vec2<f32>(dx, dy));
        terms.y += loopParams.winding * dot(sample.components, vec2<f32>(dy, -dx));
      }
      // Every sampled scalar endpoint is checked. The cyclic endpoint differences telescope exactly.
    }
  } else {
    for (var span = group.x; span < loopParams.spans; span += loopParams.groups) {
      let at = loopParams.spanOffset + span * 3u;
      let row = geometry[at];
      let first = geometry[at + 1u];
      let count = geometry[at + 2u];
      for (var offset = lane; offset < count; offset += 64u) {
        terms += loop_area(loop_position(first + offset, row), 1.0);
      }
    }
    for (var index = unit; index < loopParams.partials; index += stride) {
      let at = loopParams.partialOffset + index * 3u;
      terms += loop_area(loop_position(geometry[at], geometry[at + 1u]), bitcast<f32>(geometry[at + 2u]));
    }
  }
  loop_partials[lane] = terms;
  workgroupBarrier();
  for (var offset = 32u; offset > 0u; offset >>= 1u) {
    if (lane < offset) {
      loop_partials[lane] += loop_partials[lane + offset];
    }
    workgroupBarrier();
  }
  if (lane == 0u) {
    partial[loopParams.slot * loopParams.groups + group.x] = loop_partials[0];
  }
}
