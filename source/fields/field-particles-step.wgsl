// Advances gradient particles by evaluating the field itself, so no grid changes where they go. Direction stays
// field-driven; the camera sets the step length and probe distance (passed in, already divided by zoom) and the
// spawn and kill area. Compose after the art passes, which define art_value.
// fp_swirl, from the art program, adds the vortex leaves' tangential flow.
// Point w: 0 unset, 1 start of a path, 1+n the n-th step of it, which the ribbon reads as age.
struct ParticleStep { count: u32, points: u32, head: u32, steps: u32, serial: u32, step: f32, probe: f32, }
@group(3) @binding(2) var<uniform> particleStep: ParticleStep;
@group(3) @binding(3) var<storage, read_write> particleRing: array<vec4<f32>>;
@group(3) @binding(4) var<storage, read_write> particleLife: array<vec2<f32>>;

// Spawn and kill rectangle: the view grown by this factor on each half extent, so trails enter from past the edge.
const PARTICLE_AREA_GROWTH = 1.24;
// The prototype's swirl setting is 0.8, which it turns by as a slope rather than as an angle.
const PARTICLE_TURN = atan(0.8);

fn particle_random(seed: u32) -> f32 {
  let state=seed*747796405u+2891336453u;
  let word=((state>>((state>>28u)+4u))^state)*277803737u;
  return f32((word>>22u)^word)/4294967295.0;
}
fn particle_value(world: vec2<f32>) -> ArtValue {
  return art_value(v_css(world)*view.transform1.yz/vec2<f32>(view.transform1.w,view.transform2.x));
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
  let span=view.colors.y-view.colors.x;
  let offsets=array<vec2<f32>,4>(
    vec2<f32>(particleStep.probe,0.0),vec2<f32>(-particleStep.probe,0.0),
    vec2<f32>(0.0,particleStep.probe),vec2<f32>(0.0,-particleStep.probe),
  );
  var head=particleStep.head;
  var point=particleRing[first+head];
  var life=particleLife[id];
  for(var step=0u;step<particleStep.steps;step++) {
    var samples=array<f32,4>(0.0,0.0,0.0,0.0);
    var valid=true;
    // One call site: Metal inlines the whole field at each one, and compile time grows with them.
    for(var k=0u;k<4u;k++) {
      let value=particle_value(point.xy+offsets[k]);
      valid=valid&&value.valid;
      samples[k]=value.components.x;
    }
    let outside=any(point.xy<low)||any(point.xy>high);
    if(point.w==0.0||!valid||outside||life.x>=life.y) {
      let seed=(id*4u+1u)*(particleStep.serial+step+1u);
      let at=vec2<f32>(particle_random(seed),particle_random(seed+1u));
      let limit=50.0+110.0*particle_random(seed+2u);
      // Unset particles start part way through a life, so they do not all respawn together.
      life=vec2<f32>(select(0.0,limit*particle_random(seed+3u),point.w==0.0),limit);
      point=vec4<f32>(mix(low,high,at),1.0,1.0);
    } else {
      let gradient=vec2<f32>(samples[0]-samples[1],samples[2]-samples[3])/(2.0*particleStep.probe);
      let size=length(gradient);
      var velocity=vec2<f32>(0.0);
      if(size>0.0) {
        let turned=vec2<f32>(
          gradient.x*cos(PARTICLE_TURN)-gradient.y*sin(PARTICLE_TURN),
          gradient.x*sin(PARTICLE_TURN)+gradient.y*cos(PARTICLE_TURN),
        );
        velocity=turned/size*min(1.0,1.2*size/span);
      }
      velocity+=fp_swirl(point.xy);
      let center=(samples[0]+samples[1]+samples[2]+samples[3])*0.25;
      point=vec4<f32>(point.xy+velocity*particleStep.step,select(-1.0,1.0,center>=0.0),point.w+1.0);
      life.x+=1.0;
    }
    head=(head+1u)%particleStep.points;
    particleRing[first+head]=point;
  }
  particleLife[id]=life;
}
