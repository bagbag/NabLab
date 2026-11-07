// Gradient follow for field-particles-step.wgsl: up the slope at an even speed, turned by the swirl. The step is
// a world length that divides by zoom, so trails look the same at every zoom.
// fp_swirl, from the art program, adds the vortex leaves' tangential flow.

// The prototype's swirl setting is 0.8, which it turns by as a slope rather than as an angle.
const PARTICLE_TURN = atan(0.8);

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
    valid=valid&&value.valid;
    samples[k]=value.components.x;
  }
  let span=view.colors.y-view.colors.x;
  let gradient=vec2<f32>(samples[0]-samples[1],samples[2]-samples[3])/(2.0*particleStep.probe);
  let size=length(gradient);
  var motion=vec2<f32>(0.0);
  if(size>0.0) {
    let turned=vec2<f32>(
      gradient.x*cos(PARTICLE_TURN)-gradient.y*sin(PARTICLE_TURN),
      gradient.x*sin(PARTICLE_TURN)+gradient.y*cos(PARTICLE_TURN),
    );
    motion=turned/size*min(1.0,1.2*size/span);
  }
  motion+=fp_swirl(at);
  let center=(samples[0]+samples[1]+samples[2]+samples[3])*0.25;
  return ParticleMotion(motion,select(-1.0,1.0,center>=0.0),valid);
}
