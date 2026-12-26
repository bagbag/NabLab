// What Real water needs of a water grid, once per node and frame (field-art-sea.wgsl), so a pixel takes a few filtered
// texture reads instead of some fifty from the buffer. Surface slopes and curvature are those of its cubic B-spline, the
// bed's slope and ridge those of its quadratic one. `calm` undoes the smoothing of the quadratic B-spline `swell` and
// `floor_` are read with, so they pass through these values at the nodes.
struct SeaGrid { nodes: vec2i, first: u32, perWorld: f32 }
@group(0) @binding(0) var<uniform> grid: SeaGrid;
@group(0) @binding(1) var<storage, read> planes: array<f32>;
@group(0) @binding(2) var swell: texture_storage_2d<rgba16float, write>; // surface slope, curvature, foam
@group(0) @binding(3) var floor_: texture_storage_2d<rgba16float, write>; // depth, bed, bed slope
@group(0) @binding(4) var rest: texture_storage_2d<rgba16float, write>; // ridge, wetness, velocity

// Weights of the nodes at -2 to 2 cells: a first and a second difference and a cubic and a quadratic mean, all after
// `calm`, [-1, 10, -1] / 8.
const RISE = array<f32, 5>(3.0 / 48.0, -30.0 / 48.0, 0.0, 30.0 / 48.0, -3.0 / 48.0);
const BEND = array<f32, 5>(-0.125, 1.5, -2.75, 1.5, -0.125);
const CUBIC = array<f32, 5>(-1.0 / 48.0, 6.0 / 48.0, 38.0 / 48.0, 6.0 / 48.0, -1.0 / 48.0);
const MEAN = array<f32, 5>(-1.0 / 64.0, 4.0 / 64.0, 58.0 / 64.0, 4.0 / 64.0, -1.0 / 64.0);

@compute @workgroup_size(8, 8)
fn sea_picture(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (any(p >= grid.nodes)) {
    return;
  }
  let count = u32(grid.nodes.x * grid.nodes.y);
  var surfaceSlope = vec2f(0.0);
  var bedSlope = vec2f(0.0);
  var curve = 0.0;
  for (var j = 0; j < 5; j++) {
    for (var i = 0; i < 5; i++) {
      let node = clamp(p + vec2i(i, j) - 2, vec2i(0), grid.nodes - 1);
      let k = grid.first + u32(node.y * grid.nodes.x + node.x);
      let surface = planes[k];
      surfaceSlope += vec2f(RISE[i] * CUBIC[j], CUBIC[i] * RISE[j]) * surface;
      curve += (BEND[i] * CUBIC[j] + CUBIC[i] * BEND[j]) * surface;
      bedSlope += vec2f(RISE[i] * MEAN[j], MEAN[i] * RISE[j]) * (surface - planes[k + count]);
    }
  }
  var ridge = 0.0;
  var wet = 0.0;
  for (var j = 0; j < 3; j++) {
    for (var i = 0; i < 3; i++) {
      let node = clamp(p + vec2i(i, j) - 1, vec2i(0), grid.nodes - 1);
      let k = grid.first + u32(node.y * grid.nodes.x + node.x);
      let mean = vec2f(select(0.125, 0.75, i == 1), select(0.125, 0.75, j == 1));
      let bend = vec2f(select(1.0, -2.0, i == 1), select(1.0, -2.0, j == 1));
      ridge += 0.5 * (bend.x * mean.y + mean.x * bend.y) * (planes[k] - planes[k + count]);
      wet += mean.x * mean.y * planes[k + 5u * count];
    }
  }
  let own = u32(p.y * grid.nodes.x + p.x);
  let at = grid.first + own;
  let depth = planes[at + count];
  // As in the solver, a film does not race: the depth its velocity divides by is 3e-4 at least.
  let velocity = min(depth / 3e-4, 1.0) * vec2f(planes[at + 2u * count + own], planes[at + 2u * count + own + 1u]);
  // Held to what 16 bits carry, which a jump on the finest grids can pass; the light it bends is as good as gone by then.
  let bent = clamp(curve * grid.perWorld * grid.perWorld, -6e4, 6e4);
  textureStore(swell, p, vec4f(surfaceSlope * grid.perWorld, bent, planes[at + 4u * count]));
  textureStore(floor_, p, vec4f(depth, planes[at] - depth, bedSlope * grid.perWorld));
  textureStore(rest, p, vec4f(ridge * grid.perWorld, wet, velocity));
}
