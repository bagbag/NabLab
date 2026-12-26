// Advances particles by evaluating the field itself, so no grid changes where they go. A follow snippet composed
// with this one defines particle_motion: field-particles-gradient.wgsl climbs a slope, field-particles-velocity.wgsl
// rides a Flow. The camera sets only the spawn and kill area here. Compose after the art passes, which define fp_art.
// Point w: 0 unset, 1 start of a path, 1+n the n-th step of it, which the ribbon reads as age.
// step: what one step multiplies the motion by (for fall, the slice in scene seconds); probe: gradient probe
// distance; life: the longest life in steps; turn: the swirl in radians; follow: 0 keeps one pace, 1 moves by the
// field's own size, 2 falls, 4 nears one pace as it grows; strength: fall's acceleration per unit of slope, or 4's
// scale; start: where births begin; seeds: how many entries of particleSeeds the start uses; spread: the world radius around a source or the point; birth:
// what a fall birth's velocity is; launch: the beam's velocity, or the orbit's sense in x. All are passed in.
struct ParticleStep {
  count: u32, points: u32, head: u32, steps: u32, serial: u32, step: f32, probe: f32, life: f32,
  turn: f32, follow: u32, strength: f32, start: u32, seeds: u32, spread: f32, birth: u32, pad0: f32,
  launch: vec2<f32>, sourceRing: vec2<f32>,
}
// Indices of `ribbonFollows`, `ribbonStarts` and `ribbonBirths` in looks.ts, which owns the order.
const PARTICLE_EVEN = 0u;
const PARTICLE_FALL = 2u;
const PARTICLE_START_SOURCES = 1u;
const PARTICLE_START_POINT = 2u;
const PARTICLE_START_LINE = 3u;
const PARTICLE_BIRTH_BEAM = 1u;
const PARTICLE_BIRTH_ORBIT = 2u;
// Set before a read at an orbit birth's first step: particle_motion then takes a seventh read, for a central Hxy.
var<private> particleBirthRead: bool = false;
@group(3) @binding(2) var<uniform> particleStep: ParticleStep;
@group(3) @binding(3) var<storage, read_write> particleRing: array<vec4<f32>>;
// Age and limit in steps, then a falling particle's velocity in world units per scene second.
@group(3) @binding(4) var<storage, read_write> particleLife: array<vec4<f32>>;
// Sources and the Point: a position in xy each. The Line: both ends in one entry, xy then zw.
@group(3) @binding(5) var<storage, read> particleSeeds: array<vec4<f32>>;

// motion: world displacement per unit of step, or a falling particle's acceleration; side: the sign the ribbon
// colours by; stiffness: under fall, the largest squared angular frequency of the force's pull, 0 otherwise;
// hessian: under fall, the field's (xx, yy, xy) second derivatives.
struct ParticleMotion { motion: vec2<f32>, side: f32, valid: bool, stiffness: f32, hessian: vec3<f32>, }

// Fall substeps: at most this many a step, each turning an oscillation by at most this angle in radians.
const PARTICLE_FALL_SUBSTEPS = 16.0;
const PARTICLE_FALL_ANGLE = 0.05;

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
fn particle_source(seed: u32) -> u32 {
  return min(u32(particle_random(seed)*f32(particleStep.seeds)),particleStep.seeds-1u);
}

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
    origin=particleSeeds[particle_source(seed)].xy;
  } else {
    return origin;
  }
  let angle=6.2831853*particle_random(seed^0x5bd1e995u);
  var radius=particleStep.spread*(0.5+0.5*particle_random(seed^0x1b873593u));
  if(start==PARTICLE_START_SOURCES&&particleStep.sourceRing.y>0.0) {
    let inner=min(particleStep.sourceRing.x,particleStep.sourceRing.y);
    let outer=max(particleStep.sourceRing.x,particleStep.sourceRing.y);
    radius=mix(inner,outer,particle_random(seed^0x1b873593u));
  }
  return origin+radius*vec2<f32>(cos(angle),sin(angle));
}

// A fall birth's velocity at the point `motion` was read at. Orbit: sense * sqrt(strength) * |g| / sqrt(Htt) along the
// tangent t, Htt = t.H.t, which for a central potential is the circular speed; sense 1 turns counter-clockwise on
// screen (world y is down). It rests where Htt <= 0 (no bound orbit) or the slope is flat, and on NaN.
fn particle_launch(motion: ParticleMotion) -> vec2<f32> {
  if(particleStep.birth==PARTICLE_BIRTH_BEAM) {
    return particleStep.launch;
  }
  if(particleStep.birth!=PARTICLE_BIRTH_ORBIT) {
    return vec2<f32>(0.0);
  }
  let gradient=-motion.motion/particleStep.strength;
  let size=length(gradient);
  let t=vec2<f32>(gradient.y,-gradient.x)/size;
  let h=motion.hessian;
  let along=dot(t,vec2<f32>(h.x*t.x+h.z*t.y,h.z*t.x+h.y*t.y));
  if(!(size>0.0&&along>0.0)) {
    return vec2<f32>(0.0);
  }
  return particleStep.launch.x*sqrt(particleStep.strength)*size/sqrt(along)*t;
}

// Classic RK4 over one step from `at`, k1 being the motion already read there: three more reads through one
// particle_motion call site (Metal inlines the whole field at each one). When a later stage leaves the valid field
// the particle stays at `at` and expires (z = 0), so a path ends at the edge instead of one step past it.
fn particle_advance(at: vec2<f32>, k1: vec2<f32>) -> vec3<f32> {
  let h=particleStep.step;
  var k=k1;
  var sum=k1;
  var valid=true;
  for(var stage=1u;stage<4u;stage++) {
    let last=stage==3u;
    let stage_motion=particle_motion(at+select(0.5,1.0,last)*h*k);
    valid=valid&&stage_motion.valid;
    k=stage_motion.motion;
    sum+=select(2.0,1.0,last)*k;
  }
  return vec3<f32>(select(at,at+sum*(h/6.0),valid),select(0.0,1.0,valid));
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
  var motion=ParticleMotion(vec2<f32>(0.0),0.0,false,0.0,vec3<f32>(0.0));
  // A fall step's closing read is the next step's first, so it is carried rather than read again.
  var carried=false;
  for(var step=0u;step<particleStep.steps;step++) {
    // Fall splits the step into substeps, kick-drift-kick each, the velocity synchronised at their ends, so their
    // count may change from step to step. The one read per substep is this loop's particle_motion call site, the
    // step's first (k1) read; every other step leaves the loop after it.
    var substep=0u;
    var substeps=1u;
    var dt=particleStep.step;
    var velocity=life.zw;
    loop {
      if(!carried) {
        particleBirthRead=substep==0u&&point.w==1.0&&particleStep.birth==PARTICLE_BIRTH_ORBIT;
        motion=particle_motion(point.xy);
      }
      carried=false;
      if(substep==0u) {
        let outside=any(point.xy<low)||any(point.xy>high);
        if(point.w==0.0||!motion.valid||outside||life.x>=life.y) {
          let seed=(id*4u+1u)*(particleStep.serial+step+1u);
          // At the default life of 160 steps the scale is exactly 1, so lives stay 50 to 160 steps.
          let limit=(50.0+110.0*particle_random(seed+2u))*(particleStep.life/160.0);
          // Unset particles start part way through a life, so they do not all respawn together.
          // Falling particles start at rest, or take a birth velocity at their first step.
          var birth_velocity=vec2<f32>(0.0);
          if(particleStep.start==PARTICLE_START_SOURCES&&particleStep.sourceRing.y>0.0) {
            birth_velocity=particleSeeds[particle_source(seed)].zw;
          }
          life=vec4<f32>(select(0.0,limit*particle_random(seed+3u),point.w==0.0),limit,birth_velocity);
          point=vec4<f32>(particle_birth(seed,low,high),1.0,1.0);
          break;
        }
        if(particleStep.follow!=PARTICLE_FALL) {
          let next=particle_advance(point.xy,motion.motion);
          point=vec4<f32>(next.xy,motion.side,point.w+1.0);
          // No velocity is kept, so a switch to fall starts from rest. A step leaving the field expires the particle.
          life=vec4<f32>(select(life.y,life.x+1.0,next.z!=0.0),life.y,0.0,0.0);
          break;
        }
        // The first step reads the birth point itself, which is where a birth velocity is set.
        if(point.w==1.0) {
          velocity=life.zw+particle_launch(motion);
        }
        // Count chosen at the step's start from the field's own curvature, so any field works and a close pass
        // through a well's core no longer gains energy and flings the ribbon out. A NaN stiffness takes 1, an infinite one the cap.
        let wanted=ceil(particleStep.step*sqrt(motion.stiffness)/PARTICLE_FALL_ANGLE);
        substeps=u32(select(1.0,min(wanted,PARTICLE_FALL_SUBSTEPS),wanted>=1.0));
        dt=particleStep.step/f32(substeps);
      } else {
        // Closing half kick at the drifted point. A read leaving the valid field ends the step there, keeping the
        // last valid velocity; the carried read then respawns the particle.
        let closing=velocity+motion.motion*(0.5*dt);
        velocity=select(velocity,closing,motion.valid);
        if(!motion.valid||substep==substeps) {
          carried=true;
          point=vec4<f32>(point.xy,motion.side,point.w+1.0);
          life=vec4<f32>(life.x+1.0,life.y,velocity);
          break;
        }
      }
      // Opening half kick, then drift; between substeps it joins the closing one into a whole kick.
      velocity+=motion.motion*(0.5*dt);
      point=vec4<f32>(point.xy+velocity*dt,point.zw);
      substep++;
    }
    head=(head+1u)%particleStep.points;
    particleRing[first+head]=point;
  }
  particleLife[id]=life;
}
