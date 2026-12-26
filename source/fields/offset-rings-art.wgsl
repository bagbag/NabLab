// Offset rings for art: lines at whole multiples of a world spacing from the Threshold outline. Compose with
// offset-rings.wgsl. Needs no view state: the caller passes the pixel's world position and scales.
struct RingLook { spacing: f32, count: u32, widthCss: f32, glow: f32, }
struct RingArt { grid: RingGrid, look: RingLook, }
@group(1) @binding(0) var<storage, read> ringSegments: array<vec4<f32>>;
@group(1) @binding(1) var<storage, read> ringSeeds: array<u32>;
@group(1) @binding(2) var<uniform> ringArt: RingArt;

fn ring_count() -> u32 { return ringSeeds[ringArt.grid.cells.x*ringArt.grid.cells.y]; }

// The flood is exact only at cell centres; the seeds around the pixel's cell hold its own nearest segment. Off the
// grid the edge cells answer, so rings carry on past it around the outline the grid holds.
fn offset_ring_distance(world: vec2<f32>) -> f32 {
  let cell=ring_cell(ringArt.grid,world);
  var distance=3.4e38;
  for(var dy=-1; dy<=1; dy++) {
    for(var dx=-1; dx<=1; dx++) {
      let other=cell+vec2<i32>(dx,dy);
      if(any(other<vec2<i32>(0)) || any(other>=vec2<i32>(ringArt.grid.cells))) { continue; }
      let seed=ringSeeds[u32(other.y)*ringArt.grid.cells.x+u32(other.x)];
      distance=min(distance,ring_seed_distance(ringArt.grid,world,seed));
    }
  }
  return distance;
}

// `under` is linear color with emission in alpha, as art writes it; rings add theirs. No derivatives: art calls this
// after per-pixel returns.
fn offset_rings(world: vec2<f32>, devicePerWorld: f32, devicePerCss: f32, color: vec3<f32>, under: vec4<f32>) -> vec4<f32> {
  if(ringArt.look.count==0u || ring_count()==0u) { return under; }
  let grid=ringArt.grid;
  let cell=ring_cell(grid,world);
  // Most pixels lie beyond the last ring: inside the grid, the own cell's seed bounds the distance from below to
  // within the cell's diagonal and the flood's slack (1.5 cells), which skips the 3x3 search there.
  let inside=all((world-grid.origin)/grid.h<vec2<f32>(grid.cells)) && all(world>=grid.origin);
  let own=ring_seed_distance(grid,world,ringSeeds[u32(cell.y)*grid.cells.x+u32(cell.x)]);
  if(inside && own-1.5*grid.h>(f32(ringArt.look.count)+0.5)*ringArt.look.spacing) { return under; }
  return offset_ring_shade(offset_ring_distance(world),devicePerWorld,devicePerCss,color,under);
}

// Only the lines, for over a picture that covers the view: premultiplied, with their coverage in alpha.
override ART_LINES_ONLY: bool = false;

fn offset_ring_shade(distance: f32, devicePerWorld: f32, devicePerCss: f32, color: vec3<f32>, under: vec4<f32>) -> vec4<f32> {
  let ring=round(distance/ringArt.look.spacing);
  if(ring<1.0 || ring>f32(ringArt.look.count)) { return under; }
  let halfWidth=ringArt.look.widthCss*0.5*devicePerCss;
  let away=abs(distance-ring*ringArt.look.spacing)*devicePerWorld;
  // Rings closer on screen than their own width fade out rather than merge into a flat tint.
  let fade=smoothstep(2.0*(halfWidth+0.5),4.0*(halfWidth+0.5),ringArt.look.spacing*devicePerWorld);
  // Each ring outward is fainter, the last at 40%.
  let strength=1.0-0.6*(ring-1.0)/max(f32(ringArt.look.count)-1.0,1.0);
  let coverage=(1.0-smoothstep(halfWidth-0.5,halfWidth+0.5,away))*fade*strength;
  return vec4<f32>(mix(under.rgb,color,coverage),max(under.a,coverage*select(ringArt.look.glow,1.0,ART_LINES_ONLY)));
}
