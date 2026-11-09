// Velocity follow for field-particles-step.wgsl: a Flow's own velocity, in world units per scene second with y
// down, as the arrows read it, turned by the swirl. At true speed the step is one fixed slice of scene time, so
// ribbons move at the Flow's speed and zoom leaves it alone. At even speed the direction alone moves by a step
// that divides by zoom, as on a slope.
fn particle_motion(at: vec2<f32>) -> ParticleMotion {
  let velocity=fp_art(at);
  let valid=velocity.valid!=0u&&velocity.margin<=0.0&&all(velocity.components==velocity.components);
  let size=length(velocity.components);
  var motion=vec2<f32>(0.0);
  if(valid&&size>0.0) {
    motion=particle_turned(select(velocity.components,velocity.components/size,particleStep.follow==PARTICLE_EVEN));
  }
  // A Flow has no sign: its side is the cool one.
  return ParticleMotion(motion,-1.0,valid,0.0,vec3<f32>(0.0));
}
