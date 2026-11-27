// Reduce an oriented window in a published scalar plane. A second scan finds the
// best separated peak, so the caller can distinguish one focus from competing spots.
struct PeakRegion {
  grid: vec4u,  // native width, height, plane word, number of workgroups
  box: vec4u,   // first column, first row, width, height
  u: vec4f,
  v: vec4f,
  search: vec4f, // squared exclusion radius in cells, alternate scan flag
}
struct Peak {
  minimum: f32,
  maximum: f32,
  index: u32,
  count: u32,
}
@group(0) @binding(0) var<storage, read> plane: array<f32>;
@group(0) @binding(1) var<uniform> region: PeakRegion;
@group(0) @binding(2) var<storage, read_write> partials: array<Peak>;
@group(0) @binding(3) var<storage, read_write> peaks: array<Peak>;
var<workgroup> lanes: array<Peak, 64>;

fn peak_empty() -> Peak {
  return Peak(0.0, 0.0, 0xffffffffu, 0u);
}

fn peak_join(a: Peak, b: Peak) -> Peak {
  if (a.count == 0u) { return b; }
  if (b.count == 0u) { return a; }
  let useB = b.maximum > a.maximum || (b.maximum == a.maximum && b.index < a.index);
  return Peak(min(a.minimum, b.minimum), max(a.maximum, b.maximum), select(a.index, b.index, useB), a.count+b.count);
}

fn peak_reduce(lane: u32, localPeak: Peak) {
  lanes[lane] = localPeak;
  workgroupBarrier();
  for (var stride=32u; stride>0u; stride/=2u) {
    if (lane < stride) {
      lanes[lane] = peak_join(lanes[lane], lanes[lane+stride]);
    }
    workgroupBarrier();
  }
}

@compute @workgroup_size(64)
fn grid_peak_scan(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) group: vec3u) {
  let alternate = region.search.y != 0.0;
  let primary = peaks[0];
  let center = vec2f(f32(primary.index % region.grid.x), f32(primary.index / region.grid.x));
  var best = peak_empty();
  if (!alternate || primary.count != 0u) {
    let count = region.box.z * region.box.w;
    for (var at=group.x*64u+lane; at<count; at+=region.grid.w*64u) {
      let ij = region.box.xy + vec2u(at % region.box.z, at / region.box.z);
      let cell = vec2f(ij);
      let window = vec2f(dot(region.u.xyz, vec3f(cell, 1.0)), dot(region.v.xyz, vec3f(cell, 1.0)));
      let delta = cell-center;
      if (any(window < vec2f(0.0)) || any(window > vec2f(1.0)) ||
          (alternate && dot(delta, delta) <= region.search.x)) { continue; }
      let index = ij.y*region.grid.x+ij.x;
      let value = plane[region.grid.z+index];
      // Published wave mean-square is nonnegative and bounded by the shared grid runaway limit.
      if (value >= 0.0 && value < 18446744073709551616.0) {
        best = peak_join(best, Peak(value, value, index, 1u));
      }
    }
  }
  peak_reduce(lane, best);
  if (lane == 0u) { partials[group.x] = lanes[0]; }
}

@compute @workgroup_size(64)
fn grid_peak_collect(@builtin(local_invocation_index) lane: u32) {
  var best = peak_empty();
  for (var at=lane; at<region.grid.w; at+=64u) {
    best = peak_join(best, partials[at]);
  }
  peak_reduce(lane, best);
  if (lane == 0u) { peaks[u32(region.search.y)] = lanes[0]; }
}
