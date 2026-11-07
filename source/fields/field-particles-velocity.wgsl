// Velocity follow for field-particles-step.wgsl: a Flow's own velocity, in world units per scene second with y
// down, as the arrows read it. The step is one fixed slice of scene time, so ribbons move at the true speed and
// zoom leaves it alone.
fn particle_motion(at: vec2<f32>) -> ParticleMotion {
  let velocity=fp_art(at);
  let valid=velocity.valid!=0u&&all(velocity.components==velocity.components);
  // One colour: the cool side, the old tracer tint, until colour becomes a setting.
  return ParticleMotion(select(vec2<f32>(0.0),velocity.components,valid),-1.0,valid);
}
