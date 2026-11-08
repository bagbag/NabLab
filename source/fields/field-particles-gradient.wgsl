// Gradient follow for field-particles-step.wgsl: up the slope, turned by the swirl. Even speed caps the pace at
// one step, true speed scales it with the slope past that. The step is a world length that divides by zoom, so
// trails look the same at every zoom.
// fp_swirl, from the art program, adds the vortex leaves' tangential flow.
// Fall returns an acceleration down the raw world slope instead: no colour span, cap, swirl or vortex flow, since
// a turned or added force would not keep an orbit's energy.

fn particle_value(world: vec2<f32>) -> ArtValue {
  return art_value(v_css(world)*view.transform1.yz/vec2<f32>(view.transform1.w,view.transform2.x));
}
fn particle_motion(at: vec2<f32>) -> ParticleMotion {
  let offsets=array<vec2<f32>,4>(
    vec2<f32>(particleStep.probe,0.0),vec2<f32>(-particleStep.probe,0.0),
    vec2<f32>(0.0,particleStep.probe),vec2<f32>(0.0,-particleStep.probe),
  );
  var samples=array<f32,4>(0.0,0.0,0.0,0.0);
  var valid=true;
  // One call site: Metal inlines the whole field at each one, and compile time grows with them.
  for(var k=0u;k<4u;k++) {
    let value=particle_value(at+offsets[k]);
    // Inside a grid's walls the field has no value to follow.
    valid=valid&&value.valid&&value.margin<=0.0;
    samples[k]=value.components.x;
  }
  let span=view.colors.y-view.colors.x;
  let gradient=vec2<f32>(samples[0]-samples[1],samples[2]-samples[3])/(2.0*particleStep.probe);
  let size=length(gradient);
  let center=(samples[0]+samples[1]+samples[2]+samples[3])*0.25;
  let side=select(-1.0,1.0,center>=0.0);
  if(particleStep.follow==PARTICLE_FALL) {
    return ParticleMotion(-particleStep.strength*gradient,side,valid);
  }
  var motion=vec2<f32>(0.0);
  if(size>0.0) {
    let pace=1.2*size/span;
    motion=particle_turned(gradient)/size*select(pace,min(1.0,pace),particleStep.follow==PARTICLE_EVEN);
  }
  motion+=fp_swirl(at);
  return ParticleMotion(motion,side,valid);
}
