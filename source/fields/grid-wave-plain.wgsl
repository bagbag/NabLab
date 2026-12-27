// Where the wave grids' step (grid-wave.wgsl) may go the short way: 1 at a node in plain air, 0 at any other, into the
// plane after the medium's roles. In plain air a slice reads no wall, no index above 1, no loss and no open edge, and needs
// no edge rule for its 13 nodes. Runs with every medium pass (runtime/grid-webgpu.ts), so it cannot be older than the
// planes it reads; new planes are 0, the way that is always right. Composed after grid-common.wgsl.

@group(0) @binding(0) var<uniform> shape: GridShape;
@group(0) @binding(1) var<storage, read_write> medium: array<f32>;

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return medium[index] > 0.0;
}

// Of the group's nodes and two more on every side: whether they hold no wall, and whether no glass either. Worked out once
// for the group, or a node would read as much as a slice of the short way saves.
const PLAIN_SIDE = 12;
var<workgroup> plain_open: array<bool, 144>;
var<workgroup> plain_air: array<bool, 144>;

@compute @workgroup_size(8, 8)
fn wave_plain(
  @builtin(global_invocation_id) id: vec3u,
  @builtin(local_invocation_id) own: vec3u,
  @builtin(local_invocation_index) turn: u32,
) {
  let p = vec2i(id.xy);
  let count = shape.nodes.x * shape.nodes.y;
  for (var k = i32(turn); k < PLAIN_SIDE * PLAIN_SIDE; k += 64) {
    let index = grid_index(shape, p - vec2i(own.xy) + vec2i(k % PLAIN_SIDE, k / PLAIN_SIDE) - 2);
    plain_open[k] = !grid_wall(index);
    plain_air[k] = plain_open[k] && medium[count + index] == 0.0;
  }
  workgroupBarrier();
  if (any(id.xy >= shape.nodes)) {
    return;
  }
  let index = id.y * shape.nodes.x + id.x;
  let at = i32(own.y + 2u) * PLAIN_SIDE + i32(own.x + 2u);
  // The step reads the index at the node and its four neighbours, walls at all 13 nodes.
  let air = plain_air[at] && plain_air[at + 1] && plain_air[at - 1] && plain_air[at + PLAIN_SIDE] &&
    plain_air[at - PLAIN_SIDE];
  let open = plain_open[at + 2] && plain_open[at - 2] && plain_open[at + 2 * PLAIN_SIDE] &&
    plain_open[at - 2 * PLAIN_SIDE] && plain_open[at + PLAIN_SIDE + 1] && plain_open[at + PLAIN_SIDE - 1] &&
    plain_open[at - PLAIN_SIDE + 1] && plain_open[at - PLAIN_SIDE - 1];
  let inside = all(p > vec2i(1)) && all(p < vec2i(shape.nodes) - 2) && grid_band_depth(shape, p) == 0.0;
  medium[3u * count + index] = select(0.0, 1.0, air && open && inside && medium[2u * count + index] == 0.0);
}
