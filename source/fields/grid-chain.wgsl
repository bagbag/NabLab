// The heat of a sheet of nuclei (runtime/grid-solvers/chain.ts), which the CPU works out with everything else about it
// and writes into the latest level: here it only goes on to the outputs.

@group(0) @binding(1) var<storage, read_write> current: array<f32>;

struct ChainGrid {
  shape: GridShape,
  a: vec4f,
  b: vec4f,
  fill: u32,
}
@group(0) @binding(0) var<uniform> chain: ChainGrid;

struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

fn grid_value(index: u32) -> f32 {
  return current[index];
}

fn grid_wall(index: u32) -> bool {
  return false;
}

@compute @workgroup_size(8, 8)
fn chain_step(@builtin(global_invocation_id) id: vec3u) {
}

@compute @workgroup_size(8, 8)
fn chain_poke(@builtin(global_invocation_id) id: vec3u) {
}

@compute @workgroup_size(8, 8)
fn chain_output(@builtin(global_invocation_id) id: vec3u) {
  let nodes = chain.shape.nodes;
  if (all(id.xy < nodes)) {
    let i = id.y * nodes.x + id.x;
    gridOutputs[output.offset + i] = current[i];
  }
}
