// Compose after the shared sampling bundle and accepted marching-squares functions.
struct FieldViewUniform {
  transform0: vec4<f32>, transform1: vec4<f32>, transform2: vec4<f32>,
  // controls.z: overlay bits0..3, relief bit4, log level spacing bit5, level style bits6..7; source-color mode bits8..10;
  // marching-squares contours bit11; fade unresolved bit12, art samples per axis 1<<bits13..14; critical points bit15, phase singularities bit16, faceted grid upscale bit17, land material bit18, Ising sites bit19, tank on a turntable bit21, open air bit22.
  // controls.w: the sea datum as Float32 bits. latticeX.w: scene time.
  // colors and threshold belong to the lines' quantity (level lines, the lattice passes); fieldColors and
  // fieldScale.x (its threshold) to the Field's, which differs only where the Look draws two (docs/layered-view.md).
  // lineScale.x is the artistic contour level; threshold.x stays with the scalar policy.
  // A scale's y is its mapping (0 linear, 1 log, 2 gamma),
  // z its gamma, w its flags (1 diverging palette, 2 reversed).
  controls: vec4<u32>, colors: vec4<f32>, threshold: vec4<f32>, density: vec4<f32>,
  background: vec4<f32>, contour: vec4<f32>,
  latticeX: vec4<f32>, latticeY: vec4<f32>,
  fieldColors: vec4<f32>, fieldScale: vec4<f32>, lineScale: vec4<f32>,
  quake: array<vec4<f32>, 5>, // the earthquake skins' numbers (field-art-quake.wgsl), the turntable tank's (field-art-sea.wgsl), or open air's bottom middle, half width and height
  schlieren: vec4<f32>, // the knife's direction, as long as the strength, the share of light it cuts, and the filter (0 none, 1 knife, 2 colours)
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
// Critical class word of every lattice node (kind and packed offset, see v_critical_pack): written by field_view_classify, read by the overlay.
@group(1) @binding(2) var<storage, read_write> viewClassesOut: array<u32>;
@group(1) @binding(3) var<storage, read> viewClasses: array<u32>;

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
// Color boost: an asinh lift of weak values, k and asinh(k) in a scale's colors.zw.
fn v_stretch(value: f32, boost: vec2<f32>) -> f32 {
  if(boost.x==0.0) { return value; }
  return asinh(boost.x*value)/boost.y;
}
// A fraction of the span (or of a diverging side) under a scale's mapping. Log reads the fraction of the larger end,
// V_LOG_DECADES decades deep (paletteLogDecades, prepended); gamma raises it to its power.
fn v_map(fraction: f32, mapping: u32, gamma: f32) -> f32 {
  if(mapping==1u) { return clamp(1.0+log(max(fraction,1e-30))/(V_LOG_DECADES*2.302585092994046),0.0,1.0); }
  if(mapping==2u) { return pow(fraction,gamma); }
  return fraction;
}
// Where `value` falls on a palette of range colors.xy (boost colors.zw) under `scale` (see FieldViewUniform).
fn v_scale_position(value: f32, colors: vec4<f32>, scale: vec4<f32>) -> f32 {
  let mapping=u32(scale.y); let flags=u32(scale.w);
  var normalized=0.5;
  if((flags&1u)!=0u) {
    if(value<0.0 && colors.x<0.0) { normalized=0.5*(1.0-v_stretch(v_map(max(value,colors.x)/colors.x,mapping,scale.z),colors.zw)); }
    if(value>=0.0 && colors.y>0.0) { normalized=0.5+0.5*v_stretch(v_map(min(value,colors.y)/colors.y,mapping,scale.z),colors.zw); }
  } else {
    // Half scale also covers opposite finite Float32 bounds whose difference overflows.
    if(value<=colors.x) { normalized=0.0; }
    else if(value>=colors.y) { normalized=1.0; }
    // A positive range takes the logarithm of the value itself, its decades between the ends.
    else if(mapping==1u && colors.x>0.0) { normalized=v_stretch(log(value/colors.x)/log(colors.y/colors.x),colors.zw); }
    else { normalized=v_stretch(v_map((value*0.5-colors.x*0.5)/(colors.y*0.5-colors.x*0.5),mapping,scale.z),colors.zw); }
  }
  if((flags&2u)!=0u) { normalized=1.0-normalized; }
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
  let decision=ms_cell(v_values(samples),view.lineScale.x,u32(view.density.z));
  if(decision.segment_count==0u) { return; }
  // One reservation keeps a saddle's two segments consecutive; offset-rings.wgsl pairs them as first and first+1.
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
// A pixel reads the classes of the 3x3 nodes around its nearest. A mark sits up to half a cell from its node, so
// glyphs keep their CSS size down to cells of about 6-7 CSS px and clip below.
const CRITICAL_REACH=7.0; const CRITICAL_RIM=1.0;
// Class word: bits 0-1 the kind, bits 2-11 and 12-21 the mark's offset from its node along u and v, as
// (offset + 0.5) * CRITICAL_STEPS rounded, so 0 stays "no mark". Bits 22 and 23 mark the cell whose lowest corner
// is the node as a phase singularity of winding + or -, drawn at the cell centre; they are separate from the kind
// because a vortex is also a pit of the density.
const WINDING_PLUS=4194304u; const WINDING_MINUS=8388608u;
const CRITICAL_STEPS=1023.0;
fn v_critical_pack(kind: u32, offset: vec2<f32>) -> u32 {
  let q=vec2<u32>(round((clamp(offset,vec2<f32>(-0.5),vec2<f32>(0.5))+0.5)*CRITICAL_STEPS));
  return kind|(q.x<<2u)|(q.y<<12u);
}
fn v_critical_offset(word: u32) -> vec2<f32> {
  return vec2<f32>(f32((word>>2u)&1023u),f32((word>>12u)&1023u))/CRITICAL_STEPS-0.5;
}
// Whether the mark of the node at `index` is a duplicate of a same-kind 8-neighbour's: that neighbour's drawn point
// lies within 0.75 cell and its offset is smaller (ties go to the lower node index). One feature fitted from two
// nodes draws once; a mark is never dropped for a distinct feature, which lies further away.
fn v_critical_duplicate(index: vec2<u32>, word: u32) -> bool {
  let own=v_critical_offset(word);
  let ownSize=length(own);
  for(var oy=-1;oy<=1;oy++) { for(var ox=-1;ox<=1;ox++) {
    let other=vec2<i32>(index)+vec2<i32>(ox,oy);
    if((ox==0 && oy==0) || other.x<0 || other.y<0 || other.x>=i32(viewNumeric.nx) || other.y>=i32(viewNumeric.ny)) { continue; }
    let otherWord=viewClasses[u32(other.y)*viewNumeric.nx+u32(other.x)];
    if((otherWord&3u)!=(word&3u)) { continue; }
    let offset=v_critical_offset(otherWord);
    if(length(offset+vec2<f32>(f32(ox),f32(oy))-own)>=0.75) { continue; }
    let size=length(offset);
    if(size<ownSize || (size==ownSize && (oy<0 || (oy==0 && ox<0)))) { return true; }
  } }
  return false;
}
// Peak (1), pit (2) or saddle (3) at an interior node, 0 otherwise or when it or a neighbour is invalid, packed
// with the stationary point of the quadratic fitted to the node's 3x3 neighbourhood, clamped to half a cell per
// axis, so the mark sits on its feature. A neighbour equal to the node marks nothing, so flat plateaus and their
// rims stay clear. A peak beats all eight neighbours, a pit is below all eight, a saddle's ring alternates above
// and below at least four times. A mark is never hidden for being faint; only a duplicate of a neighbour's is skipped.
fn v_critical_class(point: vec2<u32>) -> u32 {
  if(point.x==0u || point.y==0u || point.x+1u>=viewNumeric.nx || point.y+1u>=viewNumeric.ny) { return 0u; }
  let centre=fg_lattice_projected(point.y*viewNumeric.nx+point.x,viewNumeric);
  if(!v_valid(centre)) { return 0u; }
  let value=centre.components.x;
  var ring=array<vec2<i32>,8>(vec2<i32>(-1,-1),vec2<i32>(0,-1),vec2<i32>(1,-1),vec2<i32>(1,0),
    vec2<i32>(1,1),vec2<i32>(0,1),vec2<i32>(-1,1),vec2<i32>(-1,0));
  var above=array<bool,8>();
  var around=array<f32,8>();
  var higher=0u; var lower=0u;
  for(var i=0u;i<8u;i++) {
    let at=vec2<u32>(vec2<i32>(point)+ring[i]);
    let sample=fg_lattice_projected(at.y*viewNumeric.nx+at.x,viewNumeric);
    if(!v_valid(sample)) { return 0u; }
    around[i]=sample.components.x;
    above[i]=sample.components.x>value;
    if(above[i]) { higher++; } else if(sample.components.x<value) { lower++; }
  }
  if(higher+lower!=8u) { return 0u; }
  var kind=1u;
  if(lower==0u) { kind=2u; }
  else if(higher!=0u) {
    var changes=0u;
    for(var i=0u;i<8u;i++) { if(above[i]!=above[(i+1u)%8u]) { changes++; } }
    if(changes<4u) { return 0u; }
    kind=3u;
  }
  // Ring order: 1 up (v-1), 3 right (u+1), 5 down, 7 left; 0, 2, 4, 6 the corners.
  let g=vec2<f32>(around[3]-around[7],around[5]-around[1])*0.5;
  let h=vec3<f32>(around[3]-2.0*value+around[7],around[5]-2.0*value+around[1],(around[4]-around[6]-around[2]+around[0])*0.25);
  let det=h.x*h.y-h.z*h.z;
  var offset=vec2<f32>(0.0);
  if(det!=0.0) { offset=-vec2<f32>(h.y*g.x-h.z*g.y,h.x*g.y-h.z*g.x)/det; }
  return v_critical_pack(kind,offset);
}
// Winding bit of the cell with lowest corner `point` on a complex output: the wrapped phase differences round its
// corners, taken in node order (u, then v), divided by 2 pi. Positive means the phase grows the way u turns toward v.
// A corner that is invalid or exactly zero leaves the cell unmarked.
fn v_winding_bits(point: vec2<u32>) -> u32 {
  if(viewNumeric.nativeKind!=FG_KIND_COMPLEX || point.x+1u>=viewNumeric.nx || point.y+1u>=viewNumeric.ny) { return 0u; }
  let n=viewNumeric.nx; let base=point.y*n+point.x;
  var corners=array<FieldProgramSample,4>(fg_native_sample(base,viewNumeric),fg_native_sample(base+1u,viewNumeric),
    fg_native_sample(base+n+1u,viewNumeric),fg_native_sample(base+n,viewNumeric));
  var phase=array<f32,4>();
  for(var i=0u;i<4u;i++) {
    if(!v_valid(corners[i]) || all(corners[i].components==vec2<f32>(0.0))) { return 0u; }
    phase[i]=atan2(corners[i].components.y,corners[i].components.x);
  }
  let turn=2.0*3.141592653589793; var sum=0.0;
  for(var i=0u;i<4u;i++) {
    let step=phase[(i+1u)%4u]-phase[i];
    sum+=step-turn*round(step/turn);
  }
  let winding=i32(round(sum/turn));
  return select(select(0u,WINDING_MINUS,winding<0),WINDING_PLUS,winding>0);
}
@compute @workgroup_size(64)
fn field_view_classify(@builtin(global_invocation_id) invocation: vec3<u32>) {
  let id=invocation.x;
  if(id>=viewNumeric.nx*viewNumeric.ny) { return; }
  let point=vec2<u32>(id%viewNumeric.nx,id/viewNumeric.nx);
  viewClassesOut[id]=v_critical_class(point)|v_winding_bits(point);
}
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

// The glyphs of critical points and phase singularities, one small quad each instead of a search around every pixel.
// Peak: filled triangle, pit: outlined inverted triangle, saddle: cross; phase singularity: plus (winding +) or
// minus (winding -); white, 1.3 CSS px strokes (as the prototype), on a dark rim of CRITICAL_RIM so they read on
// palettes whose top is white. The glyph lists in app/marker-key.tsx (criticalPointLegend, singularityLegend)
// mirror these shapes: change both together.
struct FieldGlyphVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) @interpolate(flat) node: vec2<f32>,
  @location(1) @interpolate(flat) centre: vec2<f32>,
  @location(2) @interpolate(flat) word: u32,
  @location(3) @interpolate(flat) winding: u32,
}
// Vertices 0-5 are the node's critical point; 6-11 the winding of the cell above and right of it, at the cell's centre.
@vertex
fn field_view_glyph_vertex(@builtin(vertex_index) id: u32, @builtin(instance_index) instance: u32) -> FieldGlyphVertex {
  let at=vec2<u32>(instance%viewNumeric.nx,instance/viewNumeric.nx); let word=viewClasses[instance];
  let winding=id/6u;
  var out=FieldGlyphVertex(vec4<f32>(2.0,2.0,0.0,1.0),vec2<f32>(at),vec2<f32>(0.0),word,winding);
  var offset=vec2<f32>(0.5);
  if(winding==0u) {
    if((word&3u)==0u || v_critical_duplicate(at,word)) { return out; }
    offset=v_critical_offset(word);
  } else if((word&(WINDING_PLUS|WINDING_MINUS))==0u) {
    return out;
  }
  out.centre=v_css(v_lattice_world(out.node+offset));
  var corners=array<vec2<f32>,6>(vec2<f32>(-1.0,-1.0),vec2<f32>(1.0,-1.0),vec2<f32>(-1.0,1.0),vec2<f32>(-1.0,1.0),vec2<f32>(1.0,-1.0),vec2<f32>(1.0,1.0));
  let css=out.centre+corners[id%6u]*CRITICAL_REACH;
  out.position=vec4<f32>(css/vec2<f32>(view.transform1.w,view.transform2.x)*vec2<f32>(2.0,-2.0)+vec2<f32>(-1.0,1.0),0.0,1.0);
  return out;
}
// Signed distance in CSS px from the glyph, at `p` from its centre.
fn v_glyph(word: u32, winding: u32, p_: vec2<f32>) -> f32 {
  var p=p_;
  if(winding!=0u) {
    var d=v_distance(p,vec2<f32>(-4.0,0.0),vec2<f32>(4.0,0.0));
    if((word&WINDING_PLUS)!=0u) { d=min(d,v_distance(p,vec2<f32>(0.0,-4.0),vec2<f32>(0.0,4.0))); }
    return d-0.65;
  }
  let kind=word&3u;
  if(kind==3u) {
    return min(v_distance(p,vec2<f32>(-4.0,-4.0),vec2<f32>(4.0,4.0)),v_distance(p,vec2<f32>(4.0,-4.0),vec2<f32>(-4.0,4.0)))-0.65;
  }
  if(kind==2u) { p.y=-p.y; }
  let d=max(max(dot(p-vec2<f32>(0.0,-6.0),vec2<f32>(0.8854,-0.4660)),p.y-3.5),dot(p-vec2<f32>(0.0,-6.0),vec2<f32>(-0.8854,-0.4660)));
  if(kind==2u) { return abs(d)-0.65; }
  return d;
}
// The distance at a pixel; far where the glyph does not show: outside the lattice, on a pixel without a value, or more
// than a node from its own.
fn v_glyph_at(in: FieldGlyphVertex) -> f32 {
  let world=v_world(in.position.xy);
  let lattice=v_lattice_index(world);
  if(!v_inside(lattice) || any(abs(round(lattice)-in.node)>vec2<f32>(1.0))) { return 1.0e9; }
  if(view.controls.x!=5u && view.controls.x!=6u && !v_valid(fg_bilinear_components(world,viewSampling))) { return 1.0e9; }
  let css=in.position.xy*vec2<f32>(view.transform1.w,view.transform2.x)/view.transform1.yz;
  return v_glyph(in.word,in.winding,css-in.centre);
}
// All rims are drawn before all the white, so that no glyph's rim darkens another.
@fragment
fn field_view_glyph_rim_fragment(in: FieldGlyphVertex) -> @location(0) vec4<f32> {
  let edge=view.transform1.w/view.transform1.y;
  return v_to_canvas(vec4<f32>(vec3<f32>(0.04),clamp(0.5-(v_glyph_at(in)-CRITICAL_RIM)/edge,0.0,1.0)*0.85));
}
@fragment
fn field_view_glyph_fragment(in: FieldGlyphVertex) -> @location(0) vec4<f32> {
  let edge=view.transform1.w/view.transform1.y;
  return v_to_canvas(vec4<f32>(vec3<f32>(1.0),clamp(0.5-v_glyph_at(in)/edge,0.0,1.0)));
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
