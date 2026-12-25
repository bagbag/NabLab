// Draws the particle ring as world-space ribbons, so a trail stays on its path through pan and zoom.
// step: world length of a segment at full brightness, and the speed colouring's unit; shorter ones fade. Point w is
// 0 unset, 1 start of a path, 1+age after. width: CSS pixels; fade: alpha kept per step of age toward the tail;
// coloring: 0 field sign, 1 speed, 2 the sRGB color. fraction: 0..1 of the step owed since the last one. The trail is
// drawn that far into the path it holds, one step behind the newest point at 0: the tail end moves along the oldest
// segment and the head end along the newest, so the trail keeps its length and glides. The ring holds one point more
// than the tail setting. The fade runs per pixel by age in steps from the head end, so the drawn window always spans
// the same ages and a step neither dims nor pulses the trail; the newest step stays at full brightness.
struct ParticleRibbon {
  count: u32, points: u32, head: u32, step: f32, opacity: f32, width: f32, fade: f32, coloring: u32,
  color: vec3<f32>, fraction: f32,
}
@group(3) @binding(2) var<uniform> particleRibbon: ParticleRibbon;
@group(3) @binding(3) var<storage, read> particleRibbonRing: array<vec4<f32>>;

const PARTICLE_BIRTH_STEPS = 12.0;
// A soft shadow along the side facing the lower right, in CSS pixels, keeps a pale ribbon readable over a pale field.
// It vanishes over a dark one.
const PARTICLE_EDGE = 1.25;
const PARTICLE_EDGE_OPACITY = 0.6;
// The prototype's speed colours, slow to fast, each a quarter of a full step.
const PARTICLE_SPEED_COLORS = array<vec3<f32>,5>(
  vec3<f32>(45.0,212.0,191.0),vec3<f32>(125.0,211.0,252.0),vec3<f32>(224.0,242.0,254.0),
  vec3<f32>(253.0,230.0,138.0),vec3<f32>(251.0,146.0,60.0),
);

struct ParticleRibbonVertex {
  @builtin(position) position: vec4<f32>,
  // Device pixels from the centre line, and half the ribbon's width in them.
  @location(0) across: f32,
  @location(1) @interpolate(flat) color: vec4<f32>,
  @location(2) @interpolate(flat) edge: f32,
  @location(3) age: f32,
  // Shadow opacity on the side where across is positive, and on the other.
  @location(4) @interpolate(flat) shadow: vec2<f32>,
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
    return ParticleRibbonVertex(vec4<f32>(2.0,2.0,0.0,1.0),0.0,vec4<f32>(0.0),0.0,0.0,vec2<f32>(0.0));
  }
  let normal=vec2<f32>(-delta.y,delta.x)/size;
  let devicePerCss=view.transform1.y/view.transform1.w;
  // Half the width, its shadow and half a device pixel of soft edge on each side.
  let half=0.5*particleRibbon.width+PARTICLE_EDGE+0.5/devicePerCss;
  // Cut ends only along the segment: size, speed, colour and the respawn test above read the whole step.
  let start=select(0.0,particleRibbon.fraction,segment==0u);
  let end=select(1.0,particleRibbon.fraction,segment==segments-1u);
  let along=mix(start,end,corner.x);
  let css=mix(from_,to,along)+normal*corner.y*half;
  // A stalled particle fades with its shortening steps, and a new one fades in over its first steps.
  let speed=size/(particleRibbon.step*view.transform0.x);
  let reach=min(1.0,speed);
  let birth=min(1.0,(b.w-1.0)/PARTICLE_BIRTH_STEPS);
  let alpha=particleRibbon.opacity*reach*birth;
  var srgb=select(vec3<f32>(214.0,232.0,255.0),vec3<f32>(255.0,236.0,226.0),b.z>=0.0)/255.0;
  if(particleRibbon.coloring==1u) {
    srgb=PARTICLE_SPEED_COLORS[min(4u,u32(speed*4.0))]/255.0;
  } else if(particleRibbon.coloring==2u) {
    srgb=particleRibbon.color;
  }
  return ParticleRibbonVertex(
    v_ndc(css),corner.y*half*devicePerCss,vec4<f32>(v_decode(srgb),alpha),0.5*particleRibbon.width*devicePerCss,
    f32(segments-1u-segment)+particleRibbon.fraction-along,
    PARTICLE_EDGE_OPACITY*(0.5+0.5*dot(normal,vec2<f32>(0.70710678))*vec2<f32>(1.0,-1.0)),
  );
}
@fragment
fn field_particle_ribbon_fragment(input: ParticleRibbonVertex) -> @location(0) vec4<f32> {
  // Coverage is half at the width's edge and ramps over one device pixel across it.
  let outside=abs(input.across)-input.edge;
  let coverage=clamp(0.5-outside,0.0,1.0);
  let edgeWidth=PARTICLE_EDGE*view.transform1.y/view.transform1.w;
  let edge=select(input.shadow.y,input.shadow.x,input.across>0.0)*clamp(1.0-outside/(edgeWidth+0.5),0.0,1.0);
  let fade=pow(particleRibbon.fade,max(0.0,input.age-1.0));
  // The ribbon over its shadow.
  let alpha=coverage+(1.0-coverage)*edge;
  return vec4<f32>(input.color.rgb*coverage/max(alpha,1e-6),input.color.a*fade*alpha);
}
