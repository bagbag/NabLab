// Jump flooding over the analysis grid's cells: each cell ends holding the seed of the outline segment nearest its
// centre. Seed buffers hold one word per cell, then the segment count, which art reads in place of the indirect
// buffer: that keeps art within eight storage buffers. Compose with offset-rings.wgsl.
@group(0) @binding(0) var<storage, read> ringSegments: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> ringIndirect: array<u32>;
@group(0) @binding(2) var<uniform> ringGrid: RingGrid;
@group(0) @binding(3) var<storage, read> ringFrom: array<u32>;
@group(0) @binding(4) var<storage, read_write> ringTo: array<u32>;

fn ring_count() -> u32 { return min(ringIndirect[1],arrayLength(&ringSegments)); }
fn ring_index(cell: vec2<u32>) -> u32 { return cell.y*ringGrid.cells.x+cell.x; }

// Into a cleared ringTo; one invocation per two segment slots, so both dispatches share the cell-grid shape.
@compute @workgroup_size(8, 8)
fn offset_rings_seed(@builtin(global_invocation_id) invocation: vec3<u32>) {
  if(any(invocation.xy>=ringGrid.cells)) { return; }
  if(all(invocation.xy==vec2<u32>(0u))) { ringTo[ringGrid.cells.x*ringGrid.cells.y]=ring_count(); }
  for(var slot=0u; slot<2u; slot++) {
    let id=ring_index(invocation.xy)*2u+slot;
    if(id>=ring_count() || !ring_first_of_cell(ringGrid,id)) { continue; }
    let cell=vec2<u32>(ring_segment_cell(ringGrid,id));
    ringTo[ring_index(cell)]=id+1u;
  }
}

@compute @workgroup_size(8, 8)
fn offset_rings_flood(@builtin(global_invocation_id) invocation: vec3<u32>) {
  if(any(invocation.xy>=ringGrid.cells)) { return; }
  if(all(invocation.xy==vec2<u32>(0u))) { ringTo[ringGrid.cells.x*ringGrid.cells.y]=ring_count(); }
  let center=ringGrid.origin+(vec2<f32>(invocation.xy)+vec2<f32>(0.5))*ringGrid.h;
  var best=ringFrom[ring_index(invocation.xy)];
  var distance=ring_seed_distance(ringGrid,center,best);
  let step=i32(ringGrid.step);
  for(var dy=-1; dy<=1; dy++) {
    for(var dx=-1; dx<=1; dx++) {
      let other=vec2<i32>(invocation.xy)+vec2<i32>(dx,dy)*step;
      if(any(other<vec2<i32>(0)) || any(other>=vec2<i32>(ringGrid.cells))) { continue; }
      let seed=ringFrom[ring_index(vec2<u32>(other))];
      let reach=ring_seed_distance(ringGrid,center,seed);
      if(reach<distance) { distance=reach; best=seed; }
    }
  }
  ringTo[ring_index(invocation.xy)]=best;
}
