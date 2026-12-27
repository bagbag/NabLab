// The pulses along the beam as light on the land. After rain.wgsl and what binds `path` and `echo`.
// The waves are shown some 6000 times slower than they are: a pulse needs 0.2 ms to the far edge. How far one is, what is
// left of it there and what comes back when are taken from the beam's own sum (`path`, `echo`).
const OUT = vec3f(0.24, 0.56, 1.0);
const BACK = vec3f(1.0, 0.46, 0.1);
// Kilometres a second that a pulse goes in the picture.
const PACE = 52.0;

// Pulses that run out along the beam, and what comes back of each on the way to the antenna.
fn rain_waves(p: vec2f) -> vec3f {
  let far = length(p);
  if (far > REACH) { return vec3f(0.0); }
  let turn = fract(atan2(p.x, -p.y) / TAU + 1.0);
  var light = vec3f(0.0);
  for (var k = 0; k < 8; k++) {
    let pulse = sky.pulses[k];
    if (pulse.y < 0.0) { continue; }
    let gone = PACE * pulse.y;
    if (gone > 2.0 * REACH + 4.0) { continue; }
    let aside = abs(fract(turn - pulse.x + 0.5) - 0.5) * TAU * far;
    let wide = 0.9 + 0.026 * far;
    let on = exp(-aside * aside / (wide * wide));
    if (on < 0.01) { continue; }
    let ray = i32(pulse.x * f32(RAYS)) % RAYS;
    let to = (far - gone) / 2.4;
    let there = path[ray * GATES + min(GATES - 1, i32(far / GATE))].x;
    light += OUT * on * there * 1.15 * exp(-to * to) * (0.6 + 0.4 * cos(TAU * (far - gone) / 1.9));
    // Heard later from farther: here now is what a gate threw back when the pulse was there.
    let from_ = 0.5 * (far + gone);
    if (far < gone && from_ < REACH) {
      let heard = echo[ray * GATES + i32(from_ / GATE)].x;
      let loud = clamp((10.0 * log2(max(heard, 1.0)) * 0.30103 - 8.0) / 42.0, 0.0, 1.0);
      light += BACK * on * 1.6 * loud * (0.6 + 0.4 * cos(TAU * (far + gone) / 1.9));
    }
  }
  return light;
}
