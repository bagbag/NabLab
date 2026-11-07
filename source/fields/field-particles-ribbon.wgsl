// Draws the particle ring as world-space ribbons, so a trail stays on its path through pan and zoom.
// step: world length of a segment at full brightness; shorter ones fade. Point w is 0 unset, 1 start of a path,
// 1+age after.
struct ParticleRibbon { count: u32, points: u32, head: u32, step: f32, }
@group(3) @binding(2) var<uniform> particleRibbon: ParticleRibbon;
@group(3) @binding(3) var<storage, read> particleRibbonRing: array<vec4<f32>>;

const PARTICLE_FADE_PER_POINT = 0.915;
const PARTICLE_OPACITY = 0.6;
const PARTICLE_BIRTH_STEPS = 12.0;

struct ParticleRibbonVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) across: f32,
  @location(1) @interpolate(flat) color: vec4<f32>,
}
@vertex
fn field_particle_ribbon_vertex(
  @builtin(vertex_index) vertex: u32,
  @builtin(instance_index) instance: u32,
) -> ParticleRibbonVertex {
  let segments=particleRibbon.points-1u;
  let segment=instance%segments;
  let first=(instance/segments)*particleRibbon.points;
  let older=(particleRibbon.head+1u+segment)%particleRibbon.points;
  let a=particleRibbonRing[first+older];
  let b=particleRibbonRing[first+(older+1u)%particleRibbon.points];
  let corners=array<vec2<f32>,6>(
    vec2<f32>(0.0,-1.0),vec2<f32>(1.0,-1.0),vec2<f32>(0.0,1.0),
    vec2<f32>(0.0,1.0),vec2<f32>(1.0,-1.0),vec2<f32>(1.0,1.0),
  );
  let corner=corners[vertex];
  let from_=v_css(a.xy);
  let to=v_css(b.xy);
  let delta=to-from_;
  let size=length(delta);
  if(a.w==0.0 || b.w<2.0 || !(size>0.0)) {
    return ParticleRibbonVertex(vec4<f32>(2.0,2.0,0.0,1.0),0.0,vec4<f32>(0.0));
  }
  let normal=vec2<f32>(-delta.y,delta.x)/size;
  // Half a CSS pixel of line plus one of soft edge, as a 1 px canvas stroke draws.
  let css=mix(from_,to,corner.x)+normal*corner.y*1.0;
  let warm=v_decode(vec3<f32>(255.0,236.0,226.0)/255.0);
  let cool=v_decode(vec3<f32>(214.0,232.0,255.0)/255.0);
  // A stalled particle fades with its shortening steps, and a new one fades in over its first steps.
  let reach=min(1.0,size/(particleRibbon.step*view.transform0.x));
  let birth=min(1.0,(b.w-1.0)/PARTICLE_BIRTH_STEPS);
  let alpha=PARTICLE_OPACITY*pow(PARTICLE_FADE_PER_POINT,f32(segments-1u-segment))*reach*birth;
  return ParticleRibbonVertex(v_ndc(css),corner.y,vec4<f32>(select(cool,warm,b.z>=0.0),alpha));
}
@fragment
fn field_particle_ribbon_fragment(input: ParticleRibbonVertex) -> @location(0) vec4<f32> {
  let coverage=clamp(1.5-2.0*abs(input.across),0.0,1.0);
  return vec4<f32>(input.color.rgb,input.color.a*coverage);
}
