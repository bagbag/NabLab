// Velocity follow for field-particles-step.wgsl: a Flow's own velocity, in world units per scene second with y
// down, as the arrows read it, turned by the swirl. At true speed the step is one fixed slice of scene time, so
// ribbons move at the Flow's speed and zoom leaves it alone. At even speed the direction alone moves by a step
// that divides by zoom, as on a slope. Capped nears that pace as the field grows, rising steeply from
// rest so that weak parts show too, and carries no ribbon where next to nothing flows.
const PARTICLE_CAPPED = 4u;
const PARTICLE_REST = 0.01;
fn particle_motion(at: vec2<f32>) -> ParticleMotion {
  let velocity=fp_art(at);
  var valid=velocity.valid!=0u&&velocity.margin<=0.0&&all(velocity.components==velocity.components);
  let size=length(velocity.components);
  var motion=vec2<f32>(0.0);
  if(valid&&size>0.0) {
    var pace=1.0;
    if(particleStep.follow==PARTICLE_EVEN) {
      pace=1.0/size;
    } else if(particleStep.follow==PARTICLE_CAPPED) {
      let share=particleStep.strength*size;
      pace=smoothstep(PARTICLE_REST,10.0*PARTICLE_REST,share)*sqrt(share/(1.0+share))/size;
    }
    motion=particle_turned(velocity.components*pace);
  }
  valid=valid&&(particleStep.follow!=PARTICLE_CAPPED||particleStep.strength*size>PARTICLE_REST);
  // A Flow has no sign: its side is the cool one.
  return ParticleMotion(motion,-1.0,valid,0.0,vec3<f32>(0.0));
}
