// Appended to the field view's WGSL (field-webgpu-view.wgsl: view, viewNumeric, v_* helpers). The shown scalar is a
// water surface of height value (world units) over a floor `depth` below zero. One vertical ray per lattice node is
// refracted air to medium (Snell, index n) and moved to its floor hit. A triangle's light is the ratio of its
// original area to its refracted area, as a flat brightness over the refracted triangle (area-ratio rasterisation,
// Wallace 2011). A triangle focused below a pixel would cover no pixel centre and lose its light, so it grows to a
// minimum size, never past its own original one, and spreads the same light over the larger area.
struct CausticParams { depth: f32, index: f32, strength: f32, _padding: f32, }
// Where a cell shrinks to nothing the ratio runs away, and the sum of many would overflow the float16 frame.
const CAUSTIC_RATIO_MAX=1024.0;
// A triangle's inscribed circle is at least this many device pixels in radius, which always covers a pixel centre.
const CAUSTIC_MIN_INRADIUS=0.8;
@group(1) @binding(8) var<uniform> caustic: CausticParams;

fn c_height(node: vec2<i32>) -> f32 {
  let last=vec2<i32>(i32(viewNumeric.nx)-1,i32(viewNumeric.ny)-1);
  let at=clamp(node,vec2<i32>(0),last);
  let sample=fg_lattice_projected(u32(at.y)*viewNumeric.nx+u32(at.x),viewNumeric);
  // A node without a value is flat water.
  return select(0.0,sample.components.x,v_valid(sample));
}
// Central difference per world unit; one-sided at the lattice edge, where the clamped neighbour is the node itself.
fn c_slope(node: vec2<i32>) -> vec2<f32> {
  let last=vec2<i32>(i32(viewNumeric.nx)-1,i32(viewNumeric.ny)-1);
  let low=max(node-vec2<i32>(1),vec2<i32>(0)); let high=min(node+vec2<i32>(1),last);
  let along=vec2<f32>(c_height(vec2<i32>(high.x,node.y))-c_height(vec2<i32>(low.x,node.y)),
    c_height(vec2<i32>(node.x,high.y))-c_height(vec2<i32>(node.x,low.y)));
  return along/(vec2<f32>(high-low)*vec2<f32>(view.latticeX.x,view.latticeY.y));
}
fn c_device(world: vec2<f32>) -> vec2<f32> {
  return v_css(world)*view.transform1.yz/vec2<f32>(view.transform1.w,view.transform2.x);
}
// Where the node's vertical ray meets the floor, in device pixels.
fn c_floor(node: vec2<i32>) -> vec2<f32> {
  let slope=c_slope(node);
  let ray=refract(vec3<f32>(0.0,0.0,-1.0),normalize(vec3<f32>(-slope,1.0)),1.0/caustic.index);
  return c_device(v_lattice_world(vec2<f32>(node))+ray.xy*(c_height(node)+caustic.depth)/(-ray.z));
}
fn c_area(a: vec2<f32>, b: vec2<f32>, c: vec2<f32>) -> f32 {
  let u=b-a; let v=c-a; return 0.5*abs(u.x*v.y-u.y*v.x);
}
fn c_inradius(a: vec2<f32>, b: vec2<f32>, c: vec2<f32>) -> f32 {
  let perimeter=distance(a,b)+distance(b,c)+distance(c,a);
  return select(0.0,2.0*c_area(a,b,c)/perimeter,perimeter>0.0);
}
struct CausticVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) @interpolate(flat) light: f32,
}
@vertex
fn field_caustic_vertex(@builtin(vertex_index) id: u32) -> CausticVertex {
  let cells=viewNumeric.nx-1u; let cell=id/6u;
  var corners=array<vec2<u32>,6>(vec2<u32>(0u,0u),vec2<u32>(1u,0u),vec2<u32>(1u,1u),vec2<u32>(0u,0u),vec2<u32>(1u,1u),vec2<u32>(0u,1u));
  let first=id%6u/3u*3u; let mine=id%3u;
  let origin=vec2<u32>(cell%cells,cell/cells);
  var nodes: array<vec2<i32>,3>;
  var hit: array<vec2<f32>,3>;
  for(var k=0u;k<3u;k++) {
    nodes[k]=vec2<i32>(origin+corners[first+k]);
    hit[k]=c_floor(nodes[k]);
  }
  let a=c_device(v_lattice_world(vec2<f32>(nodes[0]))); let b=c_device(v_lattice_world(vec2<f32>(nodes[1])));
  let c=c_device(v_lattice_world(vec2<f32>(nodes[2])));
  let before=c_area(a,b,c);
  let centre=(hit[0]+hit[1]+hit[2])/3.0;
  // Pushing each corner out by twice the shortfall lifts the inscribed radius by about that much.
  let grow=2.0*max(0.0,min(CAUSTIC_MIN_INRADIUS,c_inradius(a,b,c))-c_inradius(hit[0],hit[1],hit[2]));
  var grown: array<vec2<f32>,3>;
  for(var k=0u;k<3u;k++) {
    let away=hit[k]-centre;
    let angle=2.0943951*f32(k);
    grown[k]=hit[k]+select(vec2<f32>(cos(angle),sin(angle)),normalize(away),length(away)>1e-4)*grow;
  }
  let light=caustic.strength*min(before/max(c_area(grown[0],grown[1],grown[2]),1e-6),CAUSTIC_RATIO_MAX);
  let css=grown[mine]*vec2<f32>(view.transform1.w,view.transform2.x)/view.transform1.yz;
  return CausticVertex(v_ndc(css),light);
}
@fragment
fn field_caustic_fragment(vertex: CausticVertex) -> @location(0) vec4<f32> {
  return vec4<f32>(vec3<f32>(vertex.light),0.0);
}
