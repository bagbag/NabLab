// Gradient follow for field-particles-step.wgsl: up the slope, turned by the swirl. Even speed caps the pace at
// one step, true speed scales it with the slope past that. The step is a world length that divides by zoom, so
// trails look the same at every zoom.
// fp_swirl, from the art program, adds the vortex leaves' tangential flow.
// Fall returns an acceleration down the raw world slope instead: no colour span, cap, swirl or vortex flow, since
// a turned or added force would not keep an orbit's energy. It also returns the stiffness that sets its substeps,
// from a centre and one diagonal read past the four: the Hessian's largest eigenvalue, not its diagonal, which
// sees half a well's pull on a diagonal approach (fx-1ivqm). It also returns that Hessian for orbit births,
// which take a seventh read at (-p, -p).

fn particle_value(world: vec2<f32>) -> ArtValue {
  return art_value(v_css(world)*view.transform1.yz/vec2<f32>(view.transform1.w,view.transform2.x));
}
fn particle_motion(at: vec2<f32>) -> ParticleMotion {
  let p=particleStep.probe;
  let offsets=array<vec2<f32>,7>(
    vec2<f32>(p,0.0),vec2<f32>(-p,0.0),vec2<f32>(0.0,p),vec2<f32>(0.0,-p),vec2<f32>(0.0),vec2<f32>(p,p),
    vec2<f32>(-p,-p),
  );
  var samples=array<f32,7>(0.0,0.0,0.0,0.0,0.0,0.0,0.0);
  var valid=true;
  let fall=particleStep.follow==PARTICLE_FALL;
  // One call site: Metal inlines the whole field at each one, and compile time grows with them.
  for(var k=0u;k<select(4u,select(6u,7u,particleBirthRead),fall);k++) {
    let value=particle_value(at+offsets[k]);
    // Inside a grid's walls the field has no value to follow.
    valid=valid&&value.valid&&value.margin<=0.0;
    samples[k]=value.components.x;
  }
  let span=view.colors.y-view.colors.x;
  let gradient=vec2<f32>(samples[0]-samples[1],samples[2]-samples[3])/(2.0*p);
  let size=length(gradient);
  let center=(samples[0]+samples[1]+samples[2]+samples[3])*0.25;
  let side=select(-1.0,1.0,center>=0.0);
  if(fall) {
    let c=samples[4];
    let hxx=samples[0]+samples[1]-2.0*c;
    let hyy=samples[2]+samples[3]-2.0*c;
    // One-sided, first-order: enough to count substeps by.
    let hxy=samples[5]-samples[0]-samples[2]+c;
    let largest=(abs(hxx+hyy)*0.5+length(vec2<f32>((hxx-hyy)*0.5,hxy)))/(p*p);
    // A birth's seventh read makes Hxy central, with error of order p squared instead of p.
    let central=(samples[5]+samples[6]-samples[0]-samples[1]-samples[2]-samples[3]+2.0*c)*0.5;
    let hessian=vec3<f32>(hxx,hyy,select(hxy,central,particleBirthRead))/(p*p);
    return ParticleMotion(-particleStep.strength*gradient,side,valid,particleStep.strength*largest,hessian);
  }
  var motion=vec2<f32>(0.0);
  if(size>0.0) {
    let pace=1.2*size/span;
    motion=particle_turned(gradient)/size*select(pace,min(1.0,pace),particleStep.follow==PARTICLE_EVEN);
  }
  motion+=fp_swirl(at);
  return ParticleMotion(motion,side,valid,0.0,vec3<f32>(0.0));
}
