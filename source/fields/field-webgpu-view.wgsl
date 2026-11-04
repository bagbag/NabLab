// Compose after the shared sampling bundle and accepted marching-squares functions.
struct FieldViewUniform {
  transform0: vec4<f32>, transform1: vec4<f32>, transform2: vec4<f32>,
  // controls.z: overlay bits0..3, relief bit4; source-color mode bits8..10.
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
  return (sample.flags & VIEW_NATIVE_VALID) != 0u && (sample.flags & VIEW_NUMERIC_REJECT) == 0u;
}
fn v_unavailable_sample() -> vec4<f32> {
  return view.background;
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
fn v_inside(world: vec2<f32>) -> bool { return all(world>=vec2<f32>(0.0)) && all(world<=vec2<f32>(1.0)); }
fn v_lattice_world(uv: vec2<f32>) -> vec2<f32> {
  let p=vec3<f32>(uv,1.0); return vec2<f32>(dot(view.latticeX.xyz,p),dot(view.latticeY.xyz,p));
}
fn v_lattice_uv(world: vec2<f32>) -> vec2<f32> {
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
fn v_palette(value: f32) -> vec4<f32> {
  return viewPalette[u32(clamp(floor(v_palette_position(value)*255.0+0.5),0.0,255.0))];
}
fn v_cyclic(angle: f32) -> vec4<f32> {
  let position=fract(angle/(2.0*3.141592653589793))*255.0;
  let low=u32(clamp(floor(position),0.0,255.0));
  return mix(viewPalette[256u+low],viewPalette[256u+min(low+1u,255u)],clamp(position-f32(low),0.0,1.0));
}
fn v_cell_samples(cell: vec2<u32>) -> array<FieldProgramSample,4> {
  let n=viewNumeric.n;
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
  let h=1.0/f32(viewSampling.n-1u);
  let uv=v_lattice_uv(world);
  let low=max(vec2<f32>(0.0),uv-vec2<f32>(h));
  let high=min(vec2<f32>(1.0),uv+vec2<f32>(h));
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
  let side=viewNumeric.n-1u; let id=invocation.x;
  if(id>=side*side) { return; }
  let cell=vec2<u32>(id%side,id/side); let samples=v_cell_samples(cell);
  if(!v_cell_valid(samples)) { return; }
  let decision=ms_cell(v_values(samples),view.threshold.x,u32(view.density.z));
  if(decision.segment_count==0u) { return; }
  let first=atomicAdd(&viewIndirect.instances,decision.segment_count);
  let base=vec2<f32>(cell); let scale=f32(side);
  viewSegmentsOut[first]=vec4<f32>(v_lattice_world((base+decision.first_start)/scale),v_lattice_world((base+decision.first_end)/scale));
  if(decision.segment_count==2u) {
    viewSegmentsOut[first+1u]=vec4<f32>(v_lattice_world((base+decision.second_start)/scale),v_lattice_world((base+decision.second_end)/scale));
  }
}

@vertex
fn field_view_fullscreen(@builtin(vertex_index) id: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(vec2<f32>(f32((id<<1u)&2u),f32(id&2u))*2.0-1.0,0.0,1.0);
}

// The grid path: it reads committed lattice samples. Only tests that draw a lattice directly reach it.
@fragment
fn field_view_fragment(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  var color=view.background;
  let world=v_world(position.xy);
  if(!v_inside(world)) { return color; }
  if(view.controls.x==0u && view.controls.y==0u) { return color; }
  let raw=fg_bilinear_components(world,viewSampling);
  let value=fg_project(raw,viewSampling);
  let numeric=fg_project(raw,viewNumeric);
  let mode=view.controls.x;
  if(((raw.flags|value.flags|numeric.flags)&VIEW_NUMERIC_REJECT)!=0u) { return v_unavailable_sample(); }
  if(!v_valid(raw)) { return color; }
  if(mode==1u && v_valid(numeric) && numeric.components.x>=view.threshold.x) {
    color=mix(color,vec4<f32>(57.0/255.0,188.0/255.0,156.0/255.0,1.0),155.0/255.0);
  }
  if(mode==2u && v_valid(value)) { color=v_palette(value.components.x); }
  if(mode==3u && any(raw.components!=vec2<f32>(0.0))) {
    // Projection is shared: density and phase configs are supplied by the host.
    if(v_valid(value) && v_valid(numeric)) {
      let strength=clamp((numeric.components.x-view.density.x)/(view.density.y-view.density.x),0.0,1.0);
      color=mix(color,v_cyclic(value.components.x),strength);
    }
  }
  if(mode==4u) {
    var direction=raw.components; var valid=true;
    if(viewSampling.nativeKind!=VIEW_VECTOR_KIND || viewSampling.projection!=0u) {
      let gradient=v_scalar_world_gradient(world);
      valid=gradient.valid;
      direction=gradient.value;
    }
    let largest=max(abs(direction.x),abs(direction.y));
    if(valid && largest>0.0 && all(abs(direction)<=vec2<f32>(0x1.fffffep+127))) {
      // tanh already rounds to one in Float32 here; avoid squaring huge finite vectors.
      var weight=1.0;
      if(largest<16.0) { weight=tanh(length(direction)); }
      let strength=select(smoothstep(0.0,0.08,weight),weight,view.density.w!=0.0);
      color=mix(color,v_cyclic(atan2(direction.y,direction.x)),strength);
    }
  }
  if(view.controls.y>0u) {
    let css=position.xy*vec2<f32>(view.transform1.w,view.transform2.x)/view.transform1.yz;
    let lattice=v_lattice_uv(world)*f32(viewNumeric.n-1u);
    let cell=min(vec2<u32>(floor(lattice)),vec2<u32>(viewNumeric.n-2u));
    let samples=v_cell_samples(cell);
    if(v_cell_valid(samples)) {
      for(var i=0u;i<view.controls.y;i++) {
        let level=mix(view.colors.x,view.colors.y,f32(i+1u)/f32(view.controls.y+1u));
        let decision=ms_cell(v_values(samples),level,u32(view.density.z));
        for(var segment=0u;segment<decision.segment_count;segment++) {
          let start=select(decision.first_start,decision.second_start,segment==1u);
          let end=select(decision.first_end,decision.second_end,segment==1u);
          let a=v_css(v_lattice_world((vec2<f32>(cell)+start)/f32(viewNumeric.n-1u)));
          let b=v_css(v_lattice_world((vec2<f32>(cell)+end)/f32(viewNumeric.n-1u)));
          let distance=v_distance(css,a,b);
          if((view.controls.z&8u)!=0u) {
            if(distance<=view.threshold.z*0.5) { color=v_palette(level); }
          } else if(distance<=view.threshold.z*0.5) { color=mix(color,vec4<f32>(238.0/255.0,245.0/255.0,1.0,1.0),0.6); }
        }
      }
    }
  }
  return color;
}

// Grid lines and sample points of the analysis lattice, blended over whichever fragment drew the base.
@fragment
fn field_view_overlay_fragment(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  var color=vec4<f32>(0.0);
  let world=v_world(position.xy);
  if(!v_inside(world)) { return color; }
  if(view.controls.x!=5u && view.controls.x!=6u) {
    let raw=fg_bilinear_components(world,viewSampling);
    let flags=raw.flags|fg_project(raw,viewSampling).flags|fg_project(raw,viewNumeric).flags;
    if((flags&VIEW_NUMERIC_REJECT)!=0u || !v_valid(raw)) { return color; }
  }
  let css=position.xy*vec2<f32>(view.transform1.w,view.transform2.x)/view.transform1.yz;
  let lattice=v_lattice_uv(world)*f32(viewNumeric.n-1u);
  let nearest=round(lattice);
  let latticeCss=v_css(v_lattice_world(nearest/f32(viewNumeric.n-1u)));
  let latticeOrigin=v_css(v_lattice_world(vec2<f32>(0.0)));
  let axisU=(v_css(v_lattice_world(vec2<f32>(1.0,0.0)))-latticeOrigin)/f32(viewNumeric.n-1u);
  let axisV=(v_css(v_lattice_world(vec2<f32>(0.0,1.0)))-latticeOrigin)/f32(viewNumeric.n-1u);
  let area=abs(axisU.x*axisV.y-axisU.y*axisV.x);
  let gridDistance=abs(lattice-nearest)*vec2<f32>(area/length(axisV),area/length(axisU));
  if((view.controls.z&1u)!=0u && min(gridDistance.x,gridDistance.y)<=0.5) {
    color=vec4<f32>(52.0/255.0,65.0/255.0,85.0/255.0,1.0);
  }
  if((view.controls.z&2u)!=0u && distance(css,latticeCss)<=3.1) {
    let point=vec2<u32>(nearest);
    let sample=fg_lattice_projected(point.y*viewNumeric.n+point.x,viewNumeric);
    if(v_valid(sample)) { color=select(vec4<f32>(99.0/255.0,115.0/255.0,141.0/255.0,1.0),vec4<f32>(248.0/255.0,188.0/255.0,112.0/255.0,1.0),sample.components.x>=view.threshold.x); }
  }
  return color;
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
@fragment
fn field_view_contour_fragment(vertex: FieldContourVertex) -> @location(0) vec4<f32> {
  return vec4<f32>(view.contour.rgb,view.contour.a*field_view_contour_coverage(vertex));
}
// In the linear scene frame, where its coverage reaches bloom through alpha as field lines' does.
@fragment
fn field_view_contour_scene_fragment(vertex: FieldContourVertex) -> @location(0) vec4<f32> {
  return vec4<f32>(v_decode(view.contour.rgb),view.contour.a*field_view_contour_coverage(vertex));
}
