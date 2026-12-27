// Rain in mm an hour at the grid's nodes, for the views that show fields.
// `slanted` is 1 where the land is seen from the east: north lies right and east lies down (model/rain.ts).
struct Nodes { offset: u32, across: u32, down: u32, slanted: u32, }
@group(0) @binding(0) var rain: texture_2d<f32>;
@group(0) @binding(1) var smooth_: sampler;
@group(0) @binding(2) var<uniform> nodes: Nodes;
@group(0) @binding(3) var<storage, read_write> outputs: array<f32>;
@compute @workgroup_size(8, 8)
fn rain_publish(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= nodes.across || id.y >= nodes.down) { return; }
  let at = ((vec2f(id.xy) + 0.5) / vec2f(f32(nodes.across), f32(nodes.down)) - 0.5) * 2.0 * REACH;
  let p = select(at, vec2f(at.y, -at.x), nodes.slanted == 1u);
  outputs[nodes.offset + id.y * nodes.across + id.x] = textureSampleLevel(rain, smooth_, p / SKY + 0.5, 0.0).x;
}
