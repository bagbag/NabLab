// A grid's particles as round shaded atoms over the linear scene frame, in world space. One instanced draw, back to
// front: the box's dark glass, every atom's shadow, then the atoms, so no shadow falls on an atom drawn before it.
// Compose after the view passes. Particles are two vec4f each (runtime/grid-particles.ts): position in cells and
// velocity, then force, smoothed kinetic energy and packed order (fields/grid-crystal.wgsl).
struct FieldAtomsUniform {
  // Cells to world, as rows.
  x: vec4<f32>, y: vec4<f32>,
  nodes: vec2<f32>,
  radius: f32,
  // Slices of travel the picture lags the state by, in cells per unit of velocity.
  behind: f32,
  count: u32,
  // 0: the grains, order as hue and strength; 1: the temperature on the Field's palette; 2: slow blue to fast red.
  coloring: u32,
  // The kinetic energy of a middling atom.
  warmth: f32,
  pad0: u32,
}
@group(1) @binding(0) var<uniform> atoms: FieldAtomsUniform;
@group(1) @binding(1) var<storage, read> atomsParticles: array<vec4<f32>>;

const ATOMS_LIGHT = vec3<f32>(-0.46,-0.58,0.67);
// Quad half sizes in atom radii, and the shadow's shift.
const ATOMS_EDGE = 1.15;
const ATOMS_SHADOW = 1.9;
const ATOMS_SHADOW_SHIFT = vec2<f32>(0.22,0.3);

struct FieldAtomsVertex {
  @builtin(position) position: vec4<f32>,
  // Radii from the atom's centre; for the glass, CSS pixels from the box's centre.
  @location(0) at: vec2<f32>,
  @location(1) @interpolate(flat) kind: u32,
  // Order x and y and temperature; for the glass, the box's half size in CSS pixels.
  @location(2) @interpolate(flat) state: vec3<f32>,
  // CSS pixels per unit of `at`.
  @location(3) @interpolate(flat) size: f32,
}

fn atoms_css(cell: vec2<f32>) -> vec2<f32> {
  let p=vec3<f32>(cell,1.0);
  return v_css(vec2<f32>(dot(atoms.x.xyz,p),dot(atoms.y.xyz,p)));
}
fn atoms_order(packed: f32) -> vec2<f32> {
  let word=u32(packed);
  let turn=(f32(word&16383u)+0.5)/16384.0*6.2831853;
  return f32(word>>14u)/1023.0*vec2<f32>(cos(turn),sin(turn));
}

@vertex
fn field_atoms_vertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> FieldAtomsVertex {
  let corners=array<vec2<f32>,6>(
    vec2<f32>(-1.0,-1.0),vec2<f32>(1.0,-1.0),vec2<f32>(-1.0,1.0),
    vec2<f32>(-1.0,1.0),vec2<f32>(1.0,-1.0),vec2<f32>(1.0,1.0),
  );
  let corner=corners[vertex];
  if(instance==0u) {
    let centre=0.5*(atoms.nodes-1.0);
    let unit=length(atoms_css(centre+vec2<f32>(1.0,0.0))-atoms_css(centre));
    let half=(centre+0.5)*unit;
    let at=corner*(half+2.0);
    return FieldAtomsVertex(v_ndc(atoms_css(centre+at/unit)),at,0u,vec3<f32>(half,0.0),1.0);
  }
  let shadow=instance<=atoms.count;
  let index=instance-select(atoms.count+1u,1u,shadow);
  let body=atomsParticles[2u*index];
  let shown=atomsParticles[2u*index+1u];
  let centre=atoms_css(body.xy-body.zw*atoms.behind);
  let size=length(atoms_css(body.xy-body.zw*atoms.behind+vec2<f32>(atoms.radius,0.0))-centre);
  let at=corner*select(ATOMS_EDGE+1.0/max(size,1.0),ATOMS_SHADOW,shadow);
  let shift=select(vec2<f32>(0.0),ATOMS_SHADOW_SHIFT,shadow);
  return FieldAtomsVertex(
    v_ndc(centre+(at+shift)*size),at,select(2u,1u,shadow),vec3<f32>(atoms_order(shown.w),shown.z),size,
  );
}

// An even-lightness hue circle in OKLab, in linear sRGB: grains differ by hue alone.
fn atoms_hue(angle: f32) -> vec3<f32> {
  let lab=vec3<f32>(0.74,0.135*cos(angle),0.135*sin(angle));
  let l=lab.x+0.3963377774*lab.y+0.2158037573*lab.z;
  let m=lab.x-0.1055613458*lab.y-0.0638541728*lab.z;
  let s=lab.x-0.0894841775*lab.y-1.2914855480*lab.z;
  let c=vec3<f32>(l*l*l,m*m*m,s*s*s);
  return max(vec3<f32>(0.0),vec3<f32>(
    dot(c,vec3<f32>(4.0767416621,-3.3077115913,0.2309699292)),
    dot(c,vec3<f32>(-1.2684380046,2.6097574011,-0.3413193965)),
    dot(c,vec3<f32>(-0.0041960863,-0.7034186147,1.7076147010)),
  ));
}
// How hot a loose atom looks: 0 up to the melting point, 1 in a hot gas.
fn atoms_ember(temperature: f32) -> f32 { return smoothstep(0.4,2.4,temperature); }
fn atoms_color(state: vec3<f32>) -> vec3<f32> {
  if(atoms.coloring==0u) {
    let order=smoothstep(0.35,0.85,length(state.xy));
    let loose=mix(vec3<f32>(0.16,0.2,0.27),vec3<f32>(0.85,0.17,0.07),0.65*atoms_ember(state.z));
    return mix(loose,atoms_hue(atan2(state.y,state.x+1e-9)),order);
  }
  if(atoms.coloring==2u) {
    let speed=sqrt(state.z/atoms.warmth);
    return mix(
      mix(vec3<f32>(0.035,0.12,0.5),vec3<f32>(0.75,0.72,0.66),smoothstep(0.15,1.0,speed)),
      vec3<f32>(0.85,0.09,0.02),smoothstep(1.0,2.1,speed),
    );
  }
  let position=v_scale_position(state.z,view.fieldColors,view.fieldScale)*255.0;
  let low=u32(clamp(floor(position),0.0,255.0));
  return mix(viewPalette[256u+low].rgb,viewPalette[256u+min(low+1u,255u)].rgb,clamp(position-f32(low),0.0,1.0));
}

// Premultiplied: light without cover adds.
@fragment
fn field_atoms_fragment(input: FieldAtomsVertex) -> @location(0) vec4<f32> {
  if(input.kind==0u) {
    // A rounded pane over the field behind the atoms, with a thin bright rim.
    let round=10.0;
    let q=abs(input.at)-input.state.xy+round;
    let outside=length(max(q,vec2<f32>(0.0)))+min(max(q.x,q.y),0.0)-round;
    let cover=clamp(0.5-outside,0.0,1.0);
    // The bath's temperature glows through, and a gas lies thin over the field of its view; the grains' phase is noise
    // between atoms, so it does not show.
    let shade=select(select(1.0,0.94,atoms.coloring==1u),0.35,atoms.coloring==2u && view.controls.x!=0u);
    let rim=clamp(1.25-abs(outside+0.75),0.0,1.0);
    return vec4<f32>(vec3<f32>(0.0025,0.0035,0.006)+vec3<f32>(0.07,0.1,0.16)*rim,shade)*cover;
  }
  let distance=length(input.at);
  if(input.kind==1u) {
    let fall=1.0-smoothstep(0.55,ATOMS_SHADOW,distance);
    return vec4<f32>(0.0,0.0,0.0,0.55*fall*fall);
  }
  let cover=clamp((1.0-distance)*input.size*view.transform1.y/view.transform1.w+0.5,0.0,1.0);
  if(cover<=0.0) { discard; }
  let across=input.at*min(1.0,0.999/max(distance,1e-6));
  let normal=vec3<f32>(across,sqrt(1.0-dot(across,across)));
  let base=atoms_color(input.state);
  let lit=max(0.0,dot(normal,ATOMS_LIGHT));
  // Wrapped light, a darker edge, a soft highlight and a little light from below, so a neutral atom still reads round.
  let body=base*(0.2+0.95*lit)*mix(0.45,1.0,smoothstep(0.0,0.75,normal.z));
  let glow=select(0.0,0.15*atoms_ember(input.state.z)*(1.0-smoothstep(0.35,0.85,length(input.state.xy))),atoms.coloring==0u);
  let mirrored=reflect(-ATOMS_LIGHT,normal).z;
  let shine=pow(max(0.0,mirrored),28.0)*0.5;
  let bounce=base*pow(max(0.0,dot(normal,normalize(vec3<f32>(0.5,0.75,0.15)))),3.0)*0.18;
  return vec4<f32>(body+bounce+glow*base+shine*mix(vec3<f32>(1.0),base,0.25),1.0)*cover;
}
