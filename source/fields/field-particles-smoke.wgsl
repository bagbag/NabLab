// Draws the smoke lines of field-particles-smoke-step.wgsl from the ring, as field-particles-ribbon.wgsl draws trails and
// with its bindings. A stretch of line between two puffs holds the smoke of one interval, so it thins as the flow pulls it
// longer than it left the hole. Catmull-Rom through the puffs keeps a tight curl round.
struct ParticleRibbon {
  count: u32, points: u32, head: u32, step: f32, opacity: f32, width: f32, fade: f32, coloring: u32,
  color: vec3<f32>, fraction: f32,
}
@group(3) @binding(2) var<uniform> particleRibbon: ParticleRibbon;
@group(3) @binding(3) var<storage, read> particleRibbonRing: array<vec4<f32>>;

const SMOKE_CUTS = 3u;
// The share of a line's age over which its old end fades out.
const SMOKE_END = 0.12;
// Slow to fast against the wind at the hole, up to twice it: cool where the air is held up, white at the wind, warm where it is squeezed.
const SMOKE_SPEED_COLORS = array<vec3<f32>,5>(
  vec3<f32>(54.0,96.0,214.0),vec3<f32>(96.0,190.0,250.0),vec3<f32>(244.0,247.0,252.0),
  vec3<f32>(255.0,196.0,92.0),vec3<f32>(255.0,108.0,60.0),
);

struct SmokeVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) across: f32,
  @location(1) color: vec3<f32>,
  @location(2) alpha: f32,
}
fn smoke_puff(line: u32, back: u32) -> vec4<f32> {
  let points=particleRibbon.points;
  return particleRibbonRing[line*points+(particleRibbon.head+points-min(back,points-1u))%points];
}
fn smoke_color(share: f32) -> vec3<f32> {
  let at=clamp(share*2.0,0.0,3.999);
  let low=u32(at);
  return mix(SMOKE_SPEED_COLORS[low],SMOKE_SPEED_COLORS[low+1u],fract(at))/255.0;
}
@vertex
fn field_particle_smoke_vertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> SmokeVertex {
  let segments=particleRibbon.points-1u;
  let line=instance/segments;
  let back=instance%segments;
  let from_=smoke_puff(line,back);
  let to=smoke_puff(line,back+1u);
  let nothing=SmokeVertex(vec4<f32>(2.0,2.0,0.0,1.0),0.0,vec3<f32>(0.0),0.0);
  if(from_.w==0.0||to.w==0.0) { return nothing; }
  let full=from_.w*particleRibbon.step;
  let size=distance(from_.xy,to.xy);
  var before=smoke_puff(line,max(back,1u)-1u);
  var after=smoke_puff(line,back+2u);
  if(before.w==0.0) { before=from_; }
  if(after.w==0.0) { after=to; }
  // With its neighbours, so a whole stretch between two thinned ones does not stay behind as a stray dash.
  let thin=min(1.0,full/max(max(size,max(distance(before.xy,from_.xy),distance(to.xy,after.xy))),1e-9));
  if(thin<0.04) { return nothing; }
  // Where the flow has folded the line tighter than its puffs, the straight run between two of them means nothing.
  let run=(to.xy-from_.xy)/max(size,1e-9);
  let bend=min(
    dot(run,from_.xy-before.xy)/max(distance(from_.xy,before.xy),1e-9),
    dot(run,after.xy-to.xy)/max(distance(after.xy,to.xy),1e-9),
  );
  let whole=max(smoothstep(0.0,0.7,bend),f32(back==0u));
  if(whole==0.0) { return nothing; }
  let corners=array<vec2<f32>,6>(
    vec2<f32>(0.0,-1.0),vec2<f32>(1.0,-1.0),vec2<f32>(0.0,1.0),
    vec2<f32>(0.0,1.0),vec2<f32>(1.0,-1.0),vec2<f32>(1.0,1.0),
  );
  let corner=corners[vertex%6u];
  let t=(f32(vertex/6u)+corner.x)/f32(SMOKE_CUTS);
  let m0=0.5*(to.xy-before.xy);
  let m1=0.5*(after.xy-from_.xy);
  let t2=t*t;
  let t3=t2*t;
  let at=(2.0*t3-3.0*t2+1.0)*from_.xy+(t3-2.0*t2+t)*m0+(3.0*t2-2.0*t3)*to.xy+(t3-t2)*m1;
  var along=(6.0*t2-6.0*t)*(from_.xy-to.xy)+(3.0*t2-4.0*t+1.0)*m0+(3.0*t2-2.0*t)*m1;
  if(dot(along,along)<1e-20) { along=to.xy-from_.xy; }
  let tangent=normalize(v_css(at+normalize(along+vec2<f32>(1e-12,0.0))*1e-3)-v_css(at));
  let devicePerCss=view.transform1.y/view.transform1.w;
  let css=v_css(at)+vec2<f32>(-tangent.y,tangent.x)*corner.y*particleRibbon.width;
  let age=(f32(back)+t)/f32(segments);
  var srgb=particleRibbon.color;
  if(particleRibbon.coloring!=2u) { srgb=smoke_color(mix(from_.z,to.z,t)/from_.w); }
  return SmokeVertex(
    v_ndc(css),corner.y,v_decode(srgb),
    particleRibbon.opacity*pow(thin,1.2)*whole*clamp((1.0-age)/SMOKE_END,0.0,1.0)*min(1.0,particleRibbon.width*devicePerCss),
  );
}
// A soft round profile: smoke has no edge.
@fragment
fn field_particle_smoke_fragment(input: SmokeVertex) -> @location(0) vec4<f32> {
  let d=1.0-input.across*input.across;
  return vec4<f32>(input.color,input.alpha*d*d);
}
