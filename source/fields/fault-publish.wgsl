// The load of the ground in MPa beyond what moving friction holds, for probes: half the difference of the principal stresses.
@group(0) @binding(0) var<storage, read> stress: array<vec4f>;
@group(0) @binding(1) var<storage, read> profile: array<vec2f>;
@group(0) @binding(2) var<storage, read> clock: array<f32>;
@group(0) @binding(3) var<storage, read_write> outputs: array<f32>;
@group(0) @binding(4) var<uniform> offset: vec4u; // of the outputs, in x
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= COLUMNS || id.y >= ROWS) { return; }
  let k = id.y * COLUMNS + id.x;
  let s = stress[k];
  outputs[offset.x + k] = length(vec2f(0.5 * (s.x - s.y), s.z + (clock[4] - MOVING * (1.0 - clock[5])) * profile[id.y].x));
}
