// Shared by grid solvers: node indexing, edge sampling, the open band, the runaway test and the 4th-order Laplacian
// with its wall closure. A solver composes this with its own kernels and defines `grid_value(index) -> f32`, the
// state component the Laplacian reads, and `grid_wall(index) -> bool`, its wall nodes.

struct GridShape {
  nodes: vec2u, // state nodes, the open band included
  edges: u32, // how taps past the end nodes read: 0 reflect (also behind an open band), 1 wrap
  band: u32, // open-band cells beyond each side of the extent; 0 unless the edges are open
}

// What a slice adds to a wave in plain air (n = 1, no wall or end within 2 nodes), at ν² = `courant2`: the 4-4 scheme of
// grid-wave.wgsl, ν² L4 u + (ν⁴/12) L2 L2 u, summed over its 13 nodes.
fn grid_plain_push(shape: GridShape, index: u32, courant2: f32) -> f32 {
  let nx = shape.nodes.x;
  let u = grid_value(index);
  let s1 = grid_value(index + 1u) + grid_value(index - 1u) + grid_value(index + nx) + grid_value(index - nx);
  let s2 = grid_value(index + 2u) + grid_value(index - 2u) + grid_value(index + 2u * nx) + grid_value(index - 2u * nx);
  let sd = grid_value(index + nx + 1u) + grid_value(index + nx - 1u) + grid_value(index - nx + 1u) +
    grid_value(index - nx - 1u);
  return courant2 * (s1 - 4.0 * u - (s2 - 4.0 * s1 + 12.0 * u) / 12.0) +
    courant2 * courant2 / 12.0 * (s2 + 2.0 * sd - 8.0 * s1 + 20.0 * u);
}

// How deep node p lies in the open band, 0 inside the extent to 1 at the outer end nodes. Graded damping rises with
// its square (fields/grid-wave.wgsl).
fn grid_band_depth(shape: GridShape, p: vec2i) -> f32 {
  if (shape.band == 0u) {
    return 0.0;
  }
  let b = i32(shape.band);
  let d = max(vec2i(b) - p, p - (vec2i(shape.nodes) - vec2i(b + 1)));
  return f32(max(max(d.x, d.y), 0)) / f32(b);
}

// The runaway test (fx-igbl): |x| ≥ 2^64 by its exponent bits, which also holds for infinity and NaN. WGSL does not
// promise that infinity or NaN survive, and explicit schemes pass through large finite values first.
fn grid_runaway(x: f32) -> bool {
  return (bitcast<u32>(x) & 0x7f800000u) >= (191u << 23u);
}

// Reflect mirrors about the face half a cell beyond the last node, u[-1-k] = u[k]: with the 5-wide stencil this
// keeps the operator symmetric, so it conserves energy (walls and long runs stay clean), and cos(θ(i+½)) are exact
// modes. Repeating the edge node, u[-2] = u[0], also stays bounded but is neither.
fn grid_edge(shape: GridShape, p: vec2i) -> vec2i {
  let n = vec2i(shape.nodes);
  if (shape.edges == 1u) {
    return (p % n + n) % n;
  }
  return select(select(p, 2 * n - 1 - p, p >= n), -1 - p, p < vec2i(0));
}

fn grid_index(shape: GridShape, p: vec2i) -> u32 {
  let q = vec2u(grid_edge(shape, p));
  return q.y * shape.nodes.x + q.x;
}

fn grid_at(shape: GridShape, p: vec2i) -> f32 {
  return grid_value(grid_index(shape, p));
}

// One direction's distance-1 and distance-2 taps. A wall node is pinned at 0; behind a wall at distance 1 the
// distance-2 tap reads −u at the centre (odd image through the wall), so a one-cell wall blocks the 5-wide stencil
// and the operator stays symmetric (kick-drift stays stable) and 4th order up to the wall.
fn grid_taps(shape: GridShape, p: vec2i, d: vec2i) -> vec2f {
  if (grid_wall(grid_index(shape, p + d))) {
    return vec2f(0.0, -grid_at(shape, p));
  }
  let far = select(grid_at(shape, p + 2 * d), 0.0, grid_wall(grid_index(shape, p + 2 * d)));
  return vec2f(grid_at(shape, p + d), far);
}

// (-u[-2] + 16 u[-1] - 30 u[0] + 16 u[1] - u[2]) / 12 along each axis, in cell units: about 6 cells per wavelength
// match 16 with the 2nd-order stencil (fx-pm6g).
fn grid_laplacian(shape: GridShape, p: vec2i) -> f32 {
  let taps = grid_taps(shape, p, vec2i(-1, 0)) + grid_taps(shape, p, vec2i(1, 0)) +
    grid_taps(shape, p, vec2i(0, -1)) + grid_taps(shape, p, vec2i(0, 1));
  return (16.0 * taps.x - taps.y - 60.0 * grid_at(shape, p)) / 12.0;
}
