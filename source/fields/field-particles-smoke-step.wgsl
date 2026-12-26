// Smoke lines: each ribbon is one hole of a rake laid along the Line, and its ring holds the puffs that left the hole at
// even intervals, joined into a streakline as smoke in a wind tunnel is. Every puff rides the flow, so a line rolls up in
// a vortex; the other follows draw one particle's own path, which does not. Composed after field-particles-step.wgsl and
// the velocity follow.
// The step's fields, reused: `steps` puffs leave each hole this frame, the newest `probe` seconds before its end and the
// others `life` seconds apart; `step` is the frame's scene seconds, of which the dispatch takes `birth` equal shares.
// A puff: its position, its speed, and the wind at its hole when it left (0: no puff), which sets its line's full brightness.
@compute @workgroup_size(64)
fn field_particles_smoke(@builtin(global_invocation_id) invocation: vec3<u32>) {
  let id=invocation.x+invocation.y*65472u;
  if(id>=particleStep.count*particleStep.points) { return; }
  let line=id/particleStep.points;
  let back=(particleStep.head+particleStep.points-id%particleStep.points)%particleStep.points;
  var puff=particleRing[id];
  var time=particleStep.step;
  let born=back<particleStep.steps;
  if(born) {
    let rake=particleSeeds[0];
    puff=vec4<f32>(mix(rake.xy,rake.zw,(f32(line)+0.5)/f32(particleStep.count)),0.0,1.0);
    time=min(time,particleStep.probe+f32(back)*particleStep.life);
  }
  if(puff.w==0.0) { return; }
  let h=time/f32(particleStep.birth);
  for(var share=0u;share<particleStep.birth;share++) {
    let start=particle_motion(puff.xy);
    let middle=particle_motion(puff.xy+0.5*h*start.motion);
    if(!start.valid||!middle.valid) {
      puff.w=0.0;
      break;
    }
    if(born&&share==0u) { puff.w=max(length(start.motion),1e-6); }
    puff=vec4<f32>(puff.xy+h*middle.motion,length(middle.motion),puff.w);
  }
  particleRing[id]=puff;
}
