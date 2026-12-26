// After field-air.wgsl: a window in a shock tube, lit from behind. things[0]: the y of the tube's ceiling and floor. The
// others: the rings that bubbles are blown in, middle and radius.

// How warm the air is apart from what a squeeze does to it: the logarithm of its temperature at the pressure of rest.
fn bubble_warmth(gas: vec4f) -> f32 {
  return log(max(gas.w, 1e-3)) - 0.2857 * log(max(gas.z, 1e-3));
}

@fragment
fn bubble_air(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = at.xy * air.shrink;
  let world = v_world(pixel);
  let gas = air_at(air_cell(world));
  if (air.knife > 0.5) {
    return vec4f(air_knife(gas.xy, pixel), 1.0);
  }
  let corner = pixel / view.transform1.yz - vec2f(0.55, 0.5);
  // The lamp's light on frosted glass.
  var colour = vec3f(0.36, 0.41, 0.44) * (1.0 - 1.1 * dot(corner, corner)) * (0.985 + 0.03 * air_hash(floor(pixel)));
  // Each gas takes its colour out of the light, in thin layers where it mixes with the air.
  let warmth = bubble_warmth(gas);
  let much = abs(warmth) / 1.8;
  let layer = 0.9 + 0.1 * cos(26.0 * much);
  let warm = mix(vec3f(1.55, 0.6, 0.28), vec3f(2.15, 1.3, 0.45), smoothstep(0.3, 1.05, much));
  let cold = mix(vec3f(0.38, 0.75, 1.2), vec3f(0.12, 0.3, 0.82), smoothstep(0.2, 0.9, much));
  colour *= mix(vec3f(1.0), select(cold, warm, warmth > 0.0) * layer, smoothstep(0.035, 0.22, much));
  // A knife edge before the camera turns the slopes of the density into light and dark.
  let across = dot(gas.xy, vec2f(-0.86, -0.5));
  colour *= 1.0 + 0.85 * across / (0.03 + abs(across));
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}

@fragment
fn bubble_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  let tube = air.things[0].xy;
  var colour = textureSampleLevel(airBackdrop, airLinear, pixel.xy / view.transform1.yz, 0.0).rgb;
  // The rings, thin as wire.
  for (var k = 1u; k < 8u; k++) {
    let ring = air.things[k];
    if (ring.w > 0.0) {
      let line = abs(length(world - ring.xy) - ring.z) - 0.0008;
      colour = mix(colour, vec3f(0.06, 0.07, 0.08), 0.45 * air_cover(line, dot_));
    }
  }
  // The steel above and below, with a rubber seal and bolts. `deep` is how far into it.
  let deep = max(tube.x - world.y, world.y - tube.y);
  if (deep > -dot_) {
    let brushed = 0.92 + 0.16 * air_noise(vec2f(world.x * 14.0, world.y * 900.0));
    var steel = mix(vec3f(0.2, 0.22, 0.24), vec3f(0.07, 0.08, 0.09), smoothstep(0.0, 0.1, deep)) * brushed;
    let bolt = length(vec2f((fract(world.x / 0.16) - 0.5) * 0.16, deep - 0.032));
    steel = mix(steel, vec3f(0.03), air_cover(bolt - 0.0115, dot_));
    steel = mix(steel, vec3f(0.3, 0.32, 0.34) * (1.0 - 0.5 * smoothstep(-0.009, 0.009, deep - 0.032)), air_cover(bolt - 0.009, dot_));
    steel = mix(vec3f(0.012), steel, smoothstep(0.006, 0.006 + 2.0 * dot_, deep));
    colour = mix(colour, steel, smoothstep(-dot_, dot_, deep));
  } else {
    // Its shadow on the glass.
    colour *= 1.0 - 0.3 * exp(90.0 * deep);
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
