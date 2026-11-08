// Distance to the Threshold outline from the contour pass's segments (fx-is91u). Each consumer declares
// ringSegments (world endpoints, as field_view_contours writes them) and ring_count(), then composes this file.
// Grid cells are the analysis grid's cells.
struct RingGrid {
  // World position of node (0, 0), and the node spacing.
  origin: vec2<f32>, h: f32, _pad0: f32,
  cells: vec2<u32>,
  // Flood passes: the jump in cells. Art: unused.
  step: u32, _pad1: u32,
}

fn ring_cell(grid: RingGrid, world: vec2<f32>) -> vec2<i32> {
  let index=floor((world-grid.origin)/grid.h);
  return clamp(vec2<i32>(index),vec2<i32>(0),vec2<i32>(grid.cells)-vec2<i32>(1));
}
fn ring_segment_cell(grid: RingGrid, id: u32) -> vec2<i32> {
  let segment=ringSegments[id]; return ring_cell(grid,(segment.xy+segment.zw)*0.5);
}
fn ring_segment_distance(point: vec2<f32>, id: u32) -> f32 {
  let segment=ringSegments[id]; let a=segment.xy; let delta=segment.zw-a; let size=dot(delta,delta);
  var fraction=0.0;
  if(size>0.0) { fraction=clamp(dot(point-a,delta)/size,0.0,1.0); }
  return length(point-a-delta*fraction);
}
// A cell's seed is its first segment. A saddle cell's second segment directly follows it, as one invocation of
// field_view_contours writes both, so a seed stands for both and no saddle piece is lost to its partner.
fn ring_first_of_cell(grid: RingGrid, id: u32) -> bool {
  return id==0u || any(ring_segment_cell(grid,id-1u)!=ring_segment_cell(grid,id));
}
// Seeds are stored as segment index + 1; 0 is no seed.
fn ring_seed_distance(grid: RingGrid, point: vec2<f32>, seed: u32) -> f32 {
  if(seed==0u) { return 3.4e38; }
  let id=seed-1u;
  var distance=ring_segment_distance(point,id);
  if(id+1u<ring_count() && all(ring_segment_cell(grid,id+1u)==ring_segment_cell(grid,id))) {
    distance=min(distance,ring_segment_distance(point,id+1u));
  }
  return distance;
}
