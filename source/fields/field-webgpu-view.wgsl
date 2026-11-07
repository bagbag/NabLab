// Compose after the shared sampling bundle and accepted marching-squares functions.
struct FieldViewUniform {
  transform0: vec4<f32>, transform1: vec4<f32>, transform2: vec4<f32>,
  // controls.z: overlay bits0..3, relief bit4, log level spacing bit5, level style bits6..7; source-color mode bits8..10;
  // marching-squares contours bit11.
  controls: vec4<u32>, colors: vec4<f32>, threshold: vec4<f32>, density: vec4<f32>,
  background: vec4<f32>, contour: vec4<f32>,
  latticeX: vec4<f32>, latticeY: vec4<f32>,
}
struct FieldViewIndirect { vertices: u32, instances: atomic<u32>, firstVertex: u32, firstInstance: u32, }
@group(0) @binding(0) var<storage, read> fp_samples: array<FieldProgramSample>;
@group(0) @binding(1) var<uniform> view: FieldViewUniform;
@group(0) @binding(2) var<storage, read> viewPalette: array<vec4<f32>>;
@group(0) @binding(3) var<uniform> viewSampling: FieldGpuSamplingConfig;
@group(0) @binding(4) var<uniform> viewNumeric: FieldGpuSamplingConfig;
@group(1) @binding(0) var<storage, read_write> viewSegmentsOut: array<vec4<f32>>;
@group(1) @binding(1) var<storage, read_write> viewIndirect: FieldViewIndirect;
@group(2) @binding(0) var<storage, read> viewSegments: array<vec4<f32>>;

fn v_valid(sample: FieldProgramSample) -> bool {
  return (sample.flags & VIEW_NATIVE_VALID) != 0u;
}
fn v_css(world: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(view.transform0.y,view.transform2.w)+(world-view.transform0.zw)*view.transform0.x;
}
fn v_world(pixel: vec2<f32>) -> vec2<f32> {
  let size=vec2<f32>(view.transform1.w,view.transform2.x);
  return view.transform0.zw+(pixel*size/view.transform1.yz-vec2<f32>(view.transform0.y,view.transform2.w))/view.transform0.x;
}
fn v_ndc(css: vec2<f32>) -> vec4<f32> {
  let normalized = css/vec2<f32>(view.transform1.w,view.transform2.x);
  return vec4<f32>(normalized.x*2.0-1.0,1.0-normalized.y*2.0,0.0,1.0);
}
// Node indices are counted from the lattice's first node; latticeX/latticeY map them to world.
fn v_inside(index: vec2<f32>) -> bool {
  return all(index>=vec2<f32>(0.0)) && all(index<=vec2<f32>(f32(viewNumeric.nx-1u),f32(viewNumeric.ny-1u)));
}
fn v_lattice_world(index: vec2<f32>) -> vec2<f32> {
  let p=vec3<f32>(index,1.0); return vec2<f32>(dot(view.latticeX.xyz,p),dot(view.latticeY.xyz,p));
}
fn v_lattice_index(world: vec2<f32>) -> vec2<f32> {
  let p=vec3<f32>(world,1.0); return vec2<f32>(dot(viewNumeric.worldToLatticeX.xyz,p),dot(viewNumeric.worldToLatticeY.xyz,p));
}
fn v_distance(point: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> f32 {
  let delta=b-a; let size=dot(delta,delta);
  var fraction=0.0;
  if(size>0.0) { fraction=clamp(dot(point-a,delta)/size,0.0,1.0); }
  return length(point-a-delta*fraction);
}
fn v_stretch(value: f32) -> f32 {
  if(view.colors.z==0.0) { return value; }
  return asinh(view.colors.z*value)/view.colors.w;
}
fn v_palette_position(value: f32) -> f32 {
  var normalized=0.5;
  if(view.controls.w==1u) {
    if(value<0.0 && view.colors.x<0.0) { normalized=0.5*(1.0-v_stretch(max(value,view.colors.x)/view.colors.x)); }
    if(value>=0.0 && view.colors.y>0.0) { normalized=0.5+0.5*v_stretch(min(value,view.colors.y)/view.colors.y); }
  } else {
    // Half scale also covers opposite finite Float32 bounds whose difference overflows.
    if(value<=view.colors.x) { normalized=0.0; }
    else if(value>=view.colors.y) { normalized=1.0; }
    else { normalized=v_stretch((value*0.5-view.colors.x*0.5)/(view.colors.y*0.5-view.colors.x*0.5)); }
  }
  return normalized;
}
fn v_decode(encoded: vec3<f32>) -> vec3<f32> {
  return select(pow((encoded+vec3<f32>(0.055))/1.055,vec3<f32>(2.4)),encoded/12.92,encoded<=vec3<f32>(0.04045));
}
// The canvas is Display P3: overlay colors are written already encoded, so they are converted from sRGB or they
// would show oversaturated. The matrix is the one in field-compose.wgsl.
override p3 = false;
fn v_to_canvas(color: vec4<f32>) -> vec4<f32> {
  if(!p3) { return color; }
  let toP3=mat3x3<f32>(
    vec3<f32>(0.8224621, 0.0331941, 0.0170827),
    vec3<f32>(0.1775380, 0.9668058, 0.0723974),
    vec3<f32>(0.0, 0.0, 0.9105199),
  );
  let linear=toP3*v_decode(color.rgb);
  let encoded=select(1.055*pow(linear,vec3<f32>(1.0/2.4))-vec3<f32>(0.055),linear*12.92,linear<=vec3<f32>(0.0031308));
  return vec4<f32>(encoded,color.a);
}
fn v_cyclic(angle: f32) -> vec4<f32> {
  let position=fract(angle/(2.0*3.141592653589793))*255.0;
  let low=u32(clamp(floor(position),0.0,255.0));
  return mix(viewPalette[low],viewPalette[min(low+1u,255u)],clamp(position-f32(low),0.0,1.0));
}
fn v_cell_samples(cell: vec2<u32>) -> array<FieldProgramSample,4> {
  let n=viewNumeric.nx;
  return array<FieldProgramSample,4>(fg_lattice_projected(cell.y*n+cell.x,viewNumeric),
    fg_lattice_projected(cell.y*n+cell.x+1u,viewNumeric),
    fg_lattice_projected((cell.y+1u)*n+cell.x+1u,viewNumeric),
    fg_lattice_projected((cell.y+1u)*n+cell.x,viewNumeric));
}
fn v_cell_valid(samples: array<FieldProgramSample,4>) -> bool {
  return v_valid(samples[0]) && v_valid(samples[1]) && v_valid(samples[2]) && v_valid(samples[3]);
}
fn v_values(samples: array<FieldProgramSample,4>) -> vec4<f32> {
  return vec4<f32>(samples[0].components.x,samples[1].components.x,samples[2].components.x,samples[3].components.x);
}
struct FieldScalarGradient { value: vec2<f32>, valid: bool, }
fn v_scalar_world_gradient(world: vec2<f32>) -> FieldScalarGradient {
  // One cell either side, in node-index units.
  let uv=v_lattice_index(world);
  let low=max(vec2<f32>(0.0),uv-vec2<f32>(1.0));
  let high=min(vec2<f32>(f32(viewSampling.nx-1u),f32(viewSampling.ny-1u)),uv+vec2<f32>(1.0));
  let left=fg_bilinear_projected(v_lattice_world(vec2<f32>(low.x,uv.y)),viewSampling);
  let right=fg_bilinear_projected(v_lattice_world(vec2<f32>(high.x,uv.y)),viewSampling);
  let top=fg_bilinear_projected(v_lattice_world(vec2<f32>(uv.x,low.y)),viewSampling);
  let bottom=fg_bilinear_projected(v_lattice_world(vec2<f32>(uv.x,high.y)),viewSampling);
  let valid=v_valid(left)&&v_valid(right)&&v_valid(top)&&v_valid(bottom);
  if (!valid) { return FieldScalarGradient(vec2<f32>(0.0),false); }
  let derivative=vec2<f32>(
    (right.components.x-left.components.x)/(high.x-low.x),
    (bottom.components.x-top.components.x)/(high.y-low.y),
  );
  // Scalar differentials are covectors: map them back through the inverse-transpose
  // lattice frame, while native velocity components remain in their world basis.
  return FieldScalarGradient(
    derivative.x*viewSampling.worldToLatticeX.xy+derivative.y*viewSampling.worldToLatticeY.xy,
    all(abs(derivative)<=vec2<f32>(0x1.fffffep+127)),
  );
}

@compute @workgroup_size(64)
fn field_view_contours(@builtin(global_invocation_id) invocation: vec3<u32>) {
  let side=viewNumeric.nx-1u; let id=invocation.x;
  if(id>=side*(viewNumeric.ny-1u)) { return; }
  let cell=vec2<u32>(id%side,id/side); let samples=v_cell_samples(cell);
  if(!v_cell_valid(samples)) { return; }
  let decision=ms_cell(v_values(samples),view.threshold.x,u32(view.density.z));
  if(decision.segment_count==0u) { return; }
  let first=atomicAdd(&viewIndirect.instances,decision.segment_count);
  let base=vec2<f32>(cell);
  viewSegmentsOut[first]=vec4<f32>(v_lattice_world(base+decision.first_start),v_lattice_world(base+decision.first_end));
  if(decision.segment_count==2u) {
    viewSegmentsOut[first+1u]=vec4<f32>(v_lattice_world(base+decision.second_start),v_lattice_world(base+decision.second_end));
  }
}

@vertex
fn field_view_fullscreen(@builtin(vertex_index) id: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(vec2<f32>(f32((id<<1u)&2u),f32(id&2u))*2.0-1.0,0.0,1.0);
}

// Cell sizes in CSS pixels. Points are a fraction of the cell, between a floor and a ceiling, and fade with the lines.
const LINES_GONE=4.0; const LINES_FULL=12.0;
const POINT_PER_CELL=0.12; const POINT_MIN=1.2; const POINT_MAX=6.0;
// Grid lines and sample points of the analysis lattice, drawn over the encoded art frame.
@fragment
fn field_view_overlay_fragment(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  var color=vec4<f32>(0.0);
  let world=v_world(position.xy);
  let lattice=v_lattice_index(world);
  if(!v_inside(lattice)) { return color; }
  if(view.controls.x!=5u && view.controls.x!=6u) {
    let raw=fg_bilinear_components(world,viewSampling);
    if(!v_valid(raw)) { return color; }
  }
  let css=position.xy*vec2<f32>(view.transform1.w,view.transform2.x)/view.transform1.yz;
  let nearest=round(lattice);
  let latticeCss=v_css(v_lattice_world(nearest));
  let latticeOrigin=v_css(v_lattice_world(vec2<f32>(0.0)));
  let axisU=v_css(v_lattice_world(vec2<f32>(1.0,0.0)))-latticeOrigin;
  let axisV=v_css(v_lattice_world(vec2<f32>(0.0,1.0)))-latticeOrigin;
  let area=abs(axisU.x*axisV.y-axisU.y*axisV.x);
  let gridDistance=abs(lattice-nearest)*vec2<f32>(area/length(axisV),area/length(axisU));
  // Cells of a few pixels would turn lines and points into noise that hides the field: fade them out by cell size.
  let cellPx=sqrt(area);
  if((view.controls.z&1u)!=0u && min(gridDistance.x,gridDistance.y)<=0.5) {
    color=vec4<f32>(52.0/255.0,65.0/255.0,85.0/255.0,smoothstep(LINES_GONE,LINES_FULL,cellPx));
  }
  if((view.controls.z&2u)!=0u) {
    let radius=clamp(cellPx*POINT_PER_CELL,POINT_MIN,POINT_MAX);
    // One device pixel of soft edge, and no derivative: this branch is not uniform.
    let edge=view.transform1.w/view.transform1.y;
    let alpha=smoothstep(LINES_GONE,LINES_FULL,cellPx)*clamp(0.5+(radius-distance(css,latticeCss))/edge,0.0,1.0);
    let point=vec2<u32>(nearest);
    if(alpha>0.0) {
      let sample=fg_lattice_projected(point.y*viewNumeric.nx+point.x,viewNumeric);
      if(v_valid(sample)) {
        let rgb=select(vec3<f32>(99.0/255.0,115.0/255.0,141.0/255.0),vec3<f32>(248.0/255.0,188.0/255.0,112.0/255.0),sample.components.x>=view.threshold.x);
        let under=color.a*(1.0-alpha);
        color=vec4<f32>((rgb*alpha+color.rgb*under)/(alpha+under),alpha+under);
      }
    }
  }
  return v_to_canvas(color);
}

struct FieldContourVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) @interpolate(flat) a: vec2<f32>,
  @location(1) @interpolate(flat) b: vec2<f32>,
}
@vertex
fn field_view_contour_vertex(@builtin(vertex_index) id: u32, @builtin(instance_index) instance: u32) -> FieldContourVertex {
  let segment=viewSegments[instance]; let a=v_css(segment.xy); let b=v_css(segment.zw);
  let padding=view.threshold.y*0.5+1.0;
  let low=min(a,b)-padding; let high=max(a,b)+padding;
  let corner=vec2<f32>(f32(id&1u),f32((id>>1u)&1u));
  return FieldContourVertex(v_ndc(mix(low,high,corner)),a,b);
}
fn field_view_contour_coverage(vertex: FieldContourVertex) -> f32 {
  let css=vertex.position.xy*vec2<f32>(view.transform1.w,view.transform2.x)/view.transform1.yz;
  let distanceCss=v_distance(css,vertex.a,vertex.b);
  // One device pixel of soft edge at any DPR; the derivative comes before any branch.
  let coverage=clamp(0.5+(view.threshold.y*0.5-distanceCss)/max(fwidth(distanceCss),1e-6),0.0,1.0);
  return coverage;
}
// In the linear scene frame, where its coverage reaches bloom through alpha as field lines' does.
@fragment
fn field_view_contour_scene_fragment(vertex: FieldContourVertex) -> @location(0) vec4<f32> {
  return vec4<f32>(v_decode(view.contour.rgb),view.contour.a*field_view_contour_coverage(vertex));
}
