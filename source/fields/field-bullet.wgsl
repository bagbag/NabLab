// After field-air.wgsl: a body in flight before the knife-edge camera, as Ernst Mach photographed the first bullets.
// things[0]: the body's place in the world, its turn and its kind: 1 a bullet, 2 a wedge, 3 a ball. The shapes are those of
// model/gas-bullet-scene.ts.
@fragment
fn bullet_air(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = at.xy * air.shrink;
  return vec4f(air_knife(air_at(air_cell(v_world(pixel))).xy, pixel) * vec3f(0.93, 1.0, 1.04), 1.0);
}
@fragment
fn bullet_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let body = air.things[0];
  let world = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  var colour = textureSampleLevel(airBackdrop, airLinear, pixel.xy / view.transform1.yz, 0.0).rgb;
  let c = cos(body.z);
  let s = sin(body.z);
  let away = world - body.xy;
  let at = vec2f(c * away.x + s * away.y, c * away.y - s * away.x);
  if (body.w > 0.0 && dot(away, away) < 0.03) {
    var outside: f32;
    var metal = mix(vec3f(0.3, 0.115, 0.05), vec3f(1.0, 0.55, 0.32), exp(-30.0 * (at.y / 0.04 + 0.42) * (at.y / 0.04 + 0.42)));
    if (body.w < 1.5) {
      // The nose is half a lens 0.24 long and 0.08 thick; its faces lie on circles of radius 0.2.
      let nose = max(length(vec2f(at.x + 0.02, at.y - 0.16)), length(vec2f(at.x + 0.02, at.y + 0.16))) - 0.2;
      let shell = air_box(at - vec2f(0.05, 0.0), vec2f(0.07, 0.04));
      outside = min(max(nose, at.x + 0.02), shell);
      // The groove its case was crimped into, and the lead at its foot.
      metal *= 1.0 - 0.6 * (1.0 - smoothstep(0.002, 0.004, abs(at.x - 0.045)));
      metal = mix(metal, vec3f(0.12, 0.13, 0.15), smoothstep(0.112, 0.114, at.x));
    } else if (body.w < 2.5) {
      outside = max(abs(at.y) - 0.18 * (at.x + 0.1), at.x - 0.1) * 0.98;
      metal = mix(vec3f(0.07, 0.08, 0.1), vec3f(0.5, 0.55, 0.6), (1.0 - smoothstep(-0.03, 0.03, at.y)));
    } else {
      outside = length(at) - 0.05;
      let ball = at / 0.05;
      metal = mix(vec3f(0.03, 0.035, 0.045), vec3f(0.55, 0.6, 0.66), exp(-3.5 * dot(ball + vec2f(0.35, 0.45), ball + vec2f(0.35, 0.45))));
    }
    colour = mix(colour, metal, air_cover(outside, dot_));
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
