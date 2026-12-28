// How many trees the storm has felled, and the strongest wind the ground has felt: counted now and then for the numbers beside the
// picture. A tree lies by the rule it is drawn with (`thing_vertex`).

struct Tree {
  at: vec2f,
  seed: f32,
}
struct Found {
  uprooted: atomic<u32>,
  snapped: atomic<u32>,
  /** In thousandths. */
  wind: atomic<u32>,
}
@group(0) @binding(0) var felts: texture_2d<f32>;
@group(0) @binding(1) var smoothly: sampler;
@group(0) @binding(2) var<storage, read> trees: array<Tree>;
@group(0) @binding(3) var<storage, read_write> found: Found;

@compute @workgroup_size(64)
fn count(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < arrayLength(&trees)) {
    let tree = trees[id.x];
    let felt = textureSampleLevel(felts, smoothly, tree.at * 0.5 + 0.5, 0.0).x;
    if (felt > mix(TREE_HOLDS.x, TREE_HOLDS.y, fract(7.3 * tree.seed)) + 0.05) {
      if (snaps(tree.seed)) { atomicAdd(&found.snapped, 1u); } else { atomicAdd(&found.uprooted, 1u); }
    }
  }
  if (id.x < u32(MARKS * MARKS)) {
    let felt = textureLoad(felts, vec2u(id.x % u32(MARKS), id.x / u32(MARKS)), 0).x;
    atomicMax(&found.wind, u32(1000.0 * felt));
  }
}
