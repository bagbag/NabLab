// Advances particles by evaluating the field itself, so no grid changes where they go. A follow snippet composed
// with this one defines particle_motion: field-particles-gradient.wgsl climbs a slope, field-particles-velocity.wgsl
// rides a Flow. The camera sets only the spawn and kill area here. Compose after the art passes, which define fp_art.
// Point w: 0 unset, 1 start of a path, 1+n the n-th step of it, which the ribbon reads as age.
// step: what one step multiplies the motion by; probe: gradient probe distance; life: the longest life in steps;
// turn: the swirl in radians; even: 1 keeps one pace, 0 moves by the field's own size. All are passed in.
struct ParticleStep {
  count: u32, points: u32, head: u32, steps: u32, serial: u32, step: f32, probe: f32, life: f32,
  turn: f32, even: u32,
}
@group(3) @binding(2) var<uniform> particleStep: ParticleStep;
@group(3) @binding(3) var<storage, read_write> particleRing: array<vec4<f32>>;
@group(3) @binding(4) var<storage, read_write> particleLife: array<vec2<f32>>;

// motion: world displacement per unit of step; side: the sign the ribbon colours by.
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
      let at=vec2<f32>(particle_random(seed),particle_random(seed+1u));
      // At the default life of 160 steps the scale is exactly 1, so lives stay 50 to 160 steps.
      let limit=(50.0+110.0*particle_random(seed+2u))*(particleStep.life/160.0);
      // Unset particles start part way through a life, so they do not all respawn together.
      life=vec2<f32>(select(0.0,limit*particle_random(seed+3u),point.w==0.0),limit);
      point=vec4<f32>(mix(low,high,at),1.0,1.0);
    } else {
      point=vec4<f32>(point.xy+motion.motion*particleStep.step,motion.side,point.w+1.0);
      life.x+=1.0;
    }
    head=(head+1u)%particleStep.points;
    particleRing[first+head]=point;
  }
  particleLife[id]=life;
}
