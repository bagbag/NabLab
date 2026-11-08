// Advances particles by evaluating the field itself, so no grid changes where they go. A follow snippet composed
// with this one defines particle_motion: field-particles-gradient.wgsl climbs a slope, field-particles-velocity.wgsl
// rides a Flow. The camera sets only the spawn and kill area here. Compose after the art passes, which define fp_art.
// Point w: 0 unset, 1 start of a path, 1+n the n-th step of it, which the ribbon reads as age.
// step: what one step multiplies the motion by (for fall, the slice in scene seconds); probe: gradient probe
// distance; life: the longest life in steps; turn: the swirl in radians; follow: 0 keeps one pace, 1 moves by the
// field's own size, 2 falls; strength: fall's acceleration per unit of slope; start: where births begin; seeds:
// how many entries of particleSeeds the start uses; spread: the world radius around a source or the point. All are
// passed in.
struct ParticleStep {
  count: u32, points: u32, head: u32, steps: u32, serial: u32, step: f32, probe: f32, life: f32,
  turn: f32, follow: u32, strength: f32, start: u32, seeds: u32, spread: f32, pad0: f32, pad1: f32,
}
// Indices of `ribbonFollows` and `ribbonStarts` in looks.ts, which owns the order.
const PARTICLE_EVEN = 0u;
const PARTICLE_FALL = 2u;
const PARTICLE_START_SOURCES = 1u;
const PARTICLE_START_POINT = 2u;
const PARTICLE_START_LINE = 3u;
@group(3) @binding(2) var<uniform> particleStep: ParticleStep;
@group(3) @binding(3) var<storage, read_write> particleRing: array<vec4<f32>>;
// Age and limit in steps, then a falling particle's velocity in world units per scene second.
@group(3) @binding(4) var<storage, read_write> particleLife: array<vec4<f32>>;
// Sources and the Point: a position in xy each. The Line: both ends in one entry, xy then zw.
@group(3) @binding(5) var<storage, read> particleSeeds: array<vec4<f32>>;

// motion: world displacement per unit of step, or a falling particle's acceleration; side: the sign the ribbon
// colours by.
struct ParticleMotion { motion: vec2<f32>, side: f32, valid: bool, }

// Spawn and kill rectangle: the view grown by this factor on each half extent, so trails enter from past the edge.
const PARTICLE_AREA_GROWTH = 1.24;

fn particle_turned(motion: vec2<f32>) -> vec2<f32> {
  let c=cos(particleStep.turn);
  let s=sin(particleStep.turn);
  return vec2<f32>(motion.x*c-motion.y*s,motion.x*s+motion.y*c);
}

fn particle_random(seed: u32) -> f32 {
  let state=seed*747796405u+2891336453u;
  let word=((state>>((state>>28u)+4u))^state)*277803737u;
  return f32((word>>22u)^word)/4294967295.0;
}

// Where a birth starts: anywhere in the spawn rectangle, along the Line, or in a ring around a source or the Point,
// whose hole keeps births off a peak or well where a slope has none to follow.
fn particle_birth(seed: u32, low: vec2<f32>, high: vec2<f32>) -> vec2<f32> {
  let at=vec2<f32>(particle_random(seed),particle_random(seed+1u));
  let start=particleStep.start;
  if(start==PARTICLE_START_LINE) {
    let line=particleSeeds[0];
    return mix(line.xy,line.zw,at.x);
  }
  var origin=mix(low,high,at);
  if(start==PARTICLE_START_POINT) {
    origin=particleSeeds[0].xy;
  } else if(start==PARTICLE_START_SOURCES) {
    origin=particleSeeds[min(u32(at.x*f32(particleStep.seeds)),particleStep.seeds-1u)].xy;
  } else {
    return origin;
  }
  let angle=6.2831853*particle_random(seed^0x5bd1e995u);
  let radius=particleStep.spread*(0.5+0.5*particle_random(seed^0x1b873593u));
  return origin+radius*vec2<f32>(cos(angle),sin(angle));
}

@compute @workgroup_size(64)
fn field_particles_step(@builtin(global_invocation_id) invocation: vec3<u32>) {
  let id=invocation.x;
  if(id>=particleStep.count) { return; }
  let first=id*particleStep.points;
  let corner0=v_world(vec2<f32>(0.0));
  let corner1=v_world(view.transform1.yz);
  let middle=(corner0+corner1)*0.5;
  let low=middle+(corner0-middle)*PARTICLE_AREA_GROWTH;
  let high=middle+(corner1-middle)*PARTICLE_AREA_GROWTH;
  var head=particleStep.head;
  var point=particleRing[first+head];
  var life=particleLife[id];
  for(var step=0u;step<particleStep.steps;step++) {
    let motion=particle_motion(point.xy);
    let outside=any(point.xy<low)||any(point.xy>high);
    if(point.w==0.0||!motion.valid||outside||life.x>=life.y) {
      let seed=(id*4u+1u)*(particleStep.serial+step+1u);
      // At the default life of 160 steps the scale is exactly 1, so lives stay 50 to 160 steps.
      let limit=(50.0+110.0*particle_random(seed+2u))*(particleStep.life/160.0);
      // Unset particles start part way through a life, so they do not all respawn together.
      // Falling particles start at rest.
      life=vec4<f32>(select(0.0,limit*particle_random(seed+3u),point.w==0.0),limit,0.0,0.0);
      point=vec4<f32>(particle_birth(seed,low,high),1.0,1.0);
    } else if(particleStep.follow==PARTICLE_FALL) {
      // Kick then drift on a fixed slice: symplectic, the points those of leapfrog with velocities at half slices,
      // so an orbit keeps its energy over many turns (explicit Euler gains it).
      let velocity=life.zw+motion.motion*particleStep.step;
      point=vec4<f32>(point.xy+velocity*particleStep.step,motion.side,point.w+1.0);
      life=vec4<f32>(life.x+1.0,life.y,velocity);
    } else {
      point=vec4<f32>(point.xy+motion.motion*particleStep.step,motion.side,point.w+1.0);
      // No velocity is kept, so a switch to fall starts from rest.
      life=vec4<f32>(life.x+1.0,life.y,0.0,0.0);
    }
    head=(head+1u)%particleStep.points;
    particleRing[first+head]=point;
  }
  particleLife[id]=life;
}
