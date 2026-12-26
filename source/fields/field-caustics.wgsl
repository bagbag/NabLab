// Appended to the field view's WGSL (field-webgpu-view.wgsl: view, viewNumeric, v_* helpers). The shown scalar is a
// water surface of height value (world units) over a floor `depth` below zero. The surface is a smooth spline through
// the lattice, and vertical rays fall on a finer lattice over it, refracted air to medium (Snell, index n) to the
// floor. Each ray carries the light of its cell as a beam: a soft patch shaped by how the refraction stretches that
// cell, as bright as the area shrinks. Neighbouring beams overlap and sum to an even floor under flat water.
// A beam focused below a pixel would fall between pixel centres, so it is held to a minimum width, never past its own
// original one, and spreads the same light over the larger area.
struct CausticParams {
  depth: f32, index: f32, strength: f32, cellsPerTile: f32,
  poolX: vec4f, // world -> cell x and the column count
  poolY: vec4f, // world -> cell y and the row count
  split: f32, // beams per lattice cell along each axis
  floorShade: f32, // how light the floor is before the light on it
}
// The narrowest beam spacing, in device pixels: wide enough that a beam's light sums the same wherever it falls
// between pixel centres.
const CAUSTIC_MIN_REACH=1.0;
@group(1) @binding(8) var<uniform> caustic: CausticParams;

fn c_pool_cell(pixel: vec2f) -> vec2f {
  let world = vec3f(v_world(pixel), 1.0);
  return vec2f(dot(caustic.poolX.xyz, world), dot(caustic.poolY.xyz, world));
}
fn c_inside_pool(cell: vec2f) -> bool {
  return all(cell >= vec2f(-0.5)) && all(cell <= vec2f(caustic.poolX.w, caustic.poolY.w) - 0.5);
}

@vertex
fn field_pool_vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corners = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(corners[index], 0.0, 1.0);
}

@fragment
fn field_pool_fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let cell = c_pool_cell(pixel.xy);
  let tile = (cell + 0.5) / caustic.cellsPerTile;
  let edge = abs(fract(tile + 0.5) - 0.5);
  let pixelTiles = fwidth(tile);
  let tileBody = smoothstep(vec2f(0.0), max(pixelTiles * 1.3, vec2f(1e-6)), edge);
  let grout = 1.0 - min(tileBody.x, tileBody.y);
  if (!c_inside_pool(cell)) { discard; }
  let checker = fract(dot(floor(tile), vec2f(0.5))) * 2.0;
  let resolved = 1.0 - smoothstep(0.22, 0.5, max(pixelTiles.x, pixelTiles.y));
  let shade = exp(-1.7 * caustic.depth);
  let glazed = vec3f(0.012, 0.23, 0.35) + shade * vec3f(0.023, 0.14, 0.13);
  let pattern = mix(glazed, glazed * (0.93 + 0.13 * checker), resolved);
  let color = mix(pattern, pattern * 0.58, resolved * grout * (0.46 + 0.26 * shade));
  return vec4f(color * caustic.floorShade, 0.89);
}

fn c_height(node: vec2<i32>) -> f32 {
  let last=vec2<i32>(i32(viewNumeric.nx)-1,i32(viewNumeric.ny)-1);
  let at=clamp(node,vec2<i32>(0),last);
  let sample=fg_lattice_projected(u32(at.y)*viewNumeric.nx+u32(at.x),viewNumeric);
  // A node without a value is flat water.
  return select(0.0,sample.components.x,v_valid(sample));
}
fn c_device(world: vec2<f32>) -> vec2<f32> {
  return v_css(world)*view.transform1.yz/vec2<f32>(view.transform1.w,view.transform2.x);
}
struct CausticSurface { height: f32, slope: vec2<f32>, bend: vec3<f32>, }
// The surface at a lattice position by cubic B-spline: its height, its slope per world unit and its second
// derivatives (xx, yy, xy). Light follows the second derivatives, so the spline must keep them continuous.
fn c_surface(at: vec2<f32>) -> CausticSurface {
  let corner=floor(at); let t=at-corner; let u=1.0-t;
  let wx=vec4<f32>(u.x*u.x*u.x,(3.0*t.x-6.0)*t.x*t.x+4.0,(3.0*u.x-6.0)*u.x*u.x+4.0,t.x*t.x*t.x)/6.0;
  let wy=vec4<f32>(u.y*u.y*u.y,(3.0*t.y-6.0)*t.y*t.y+4.0,(3.0*u.y-6.0)*u.y*u.y+4.0,t.y*t.y*t.y)/6.0;
  let dx=vec4<f32>(-u.x*u.x,(3.0*t.x-4.0)*t.x,(4.0-3.0*u.x)*u.x,t.x*t.x)/2.0;
  let dy=vec4<f32>(-u.y*u.y,(3.0*t.y-4.0)*t.y,(4.0-3.0*u.y)*u.y,t.y*t.y)/2.0;
  let bx=vec4<f32>(u.x,3.0*t.x-2.0,3.0*u.x-2.0,t.x);
  let by=vec4<f32>(u.y,3.0*t.y-2.0,3.0*u.y-2.0,t.y);
  var height=0.0; var slope=vec2<f32>(0.0); var bend=vec3<f32>(0.0);
  for(var j=0;j<4;j++) {
    let row=vec2<i32>(corner)+vec2<i32>(-1,j-1);
    let nodes=vec4<f32>(c_height(row),c_height(row+vec2<i32>(1,0)),c_height(row+vec2<i32>(2,0)),c_height(row+vec2<i32>(3,0)));
    let value=dot(wx,nodes); let rise=dot(dx,nodes);
    height+=wy[j]*value;
    slope+=vec2<f32>(wy[j]*rise,dy[j]*value);
    bend+=vec3<f32>(wy[j]*dot(bx,nodes),by[j]*value,dy[j]*rise);
  }
  let cell=vec2<f32>(view.latticeX.x,view.latticeY.y);
  return CausticSurface(height,slope/cell,bend/vec3<f32>(cell*cell,cell.x*cell.y));
}
// Where the vertical ray `offset` from `world` meets the floor, in device pixels, with the surface around `world` as
// its second-order expansion.
fn c_floor(world: vec2<f32>, surface: CausticSurface, offset: vec2<f32>) -> vec2<f32> {
  let slope=surface.slope+vec2<f32>(dot(surface.bend.xz,offset),dot(surface.bend.zy,offset));
  let height=surface.height+dot(surface.slope,offset);
  let ray=refract(vec3<f32>(0.0,0.0,-1.0),normalize(vec3<f32>(-slope,1.0)),1.0/caustic.index);
  return c_device(world+offset+ray.xy*(height+caustic.depth)/(-ray.z));
}
// The beam's two reaches as matrix columns, with neither principal width below `least`: a 2x2 singular value
// decomposition, the smaller value raised, put back together.
fn c_widen(reach: mat2x2<f32>, least: f32) -> mat2x2<f32> {
  let even=0.5*vec2<f32>(reach[0].x+reach[1].y,reach[0].y-reach[1].x);
  let odd=0.5*vec2<f32>(reach[0].x-reach[1].y,reach[0].y+reach[1].x);
  let e=length(even); let o=length(odd);
  if(abs(e-o)>=least) { return reach; }
  let evenAngle=select(0.0,atan2(even.y,even.x),e>0.0);
  let oddAngle=select(0.0,atan2(odd.y,odd.x),o>0.0);
  let turn=0.5*(evenAngle+oddAngle); let own=0.5*(evenAngle-oddAngle);
  let long=max(e+o,least);
  let short=select(-least,least,e>=o);
  let out=mat2x2<f32>(cos(turn),sin(turn),-sin(turn),cos(turn));
  return out*mat2x2<f32>(long*cos(own),short*sin(own),-long*sin(own),short*cos(own));
}
struct CausticVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) @interpolate(flat) light: f32,
  @location(1) across: vec2<f32>,
}
@vertex
fn field_caustic_vertex(@builtin(vertex_index) id: u32, @builtin(instance_index) beam: u32) -> CausticVertex {
  let columns=(viewNumeric.nx-1u)*u32(caustic.split)+1u;
  let at=vec2<f32>(f32(beam%columns),f32(beam/columns))/caustic.split;
  let world=v_lattice_world(at);
  let surface=c_surface(at);
  let half=0.5*vec2<f32>(view.latticeX.x,view.latticeY.y)/caustic.split;
  let own=abs(c_device(world+half)-c_device(world-half));
  let right=c_floor(world,surface,vec2<f32>(half.x,0.0))-c_floor(world,surface,vec2<f32>(-half.x,0.0));
  let down=c_floor(world,surface,vec2<f32>(0.0,half.y))-c_floor(world,surface,vec2<f32>(0.0,-half.y));
  let reach=c_widen(mat2x2<f32>(right,down),min(CAUSTIC_MIN_REACH,min(own.x,own.y)));
  let light=caustic.strength*own.x*own.y/max(abs(determinant(reach)),1e-6);
  let across=vec2<f32>(f32(id&1u),f32(id>>1u))*3.0-1.5;
  let css=(c_floor(world,surface,vec2<f32>(0.0))+reach*across)*vec2<f32>(view.transform1.w,view.transform2.x)/view.transform1.yz;
  return CausticVertex(v_ndc(css),light,across);
}
@fragment
fn field_caustic_fragment(vertex: CausticVertex) -> @location(0) vec4<f32> {
  if (caustic.cellsPerTile > 0.0 && !c_inside_pool(c_pool_cell(vertex.position.xy))) { discard; }
  // Quadratic B-spline: a smooth falloff over three cells that sums to one, so beams leave no seams.
  let far=abs(vertex.across); let tail=max(vec2<f32>(0.0),1.5-far);
  let share=select(0.5*tail*tail,0.75-far*far,far<vec2<f32>(0.5));
  return vec4<f32>(vec3<f32>(vertex.light*share.x*share.y),0.0);
}
