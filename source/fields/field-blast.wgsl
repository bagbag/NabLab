// After field-air.wgsl: what a blast gives off, for the pictures of Blast wave (blast-place.wgsl) and City from above.

// Hot gas against its temperature: dark smoke, dull red, orange, yellow, then white.
fn blast_glow(temperature: f32) -> vec3f {
  let red = smoothstep(1.9, 3.0, temperature);
  let orange = smoothstep(2.6, 4.6, temperature);
  let white = smoothstep(3.6, 6.8, temperature);
  return vec3f(0.85, 0.05, 0.012) * red + vec3f(1.9, 0.62, 0.05) * orange + vec3f(1.4, 3.4, 2.4) * white;
}

// The light the gas gives off, for a square of 32 cells, then what reaches a place from all of it.
@fragment
fn blast_light(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  var sum = vec3f(0.0);
  for (var k = 0u; k < 64u; k++) {
    let cell = 32.0 * (floor(pixel.xy) + (vec2f(vec2u(k % 8u, k / 8u)) + 0.5) / 8.0);
    sum += blast_glow(textureSampleLevel(airState, airLinear, cell / vec2f(air.x.w, air.y.w), 0.0).w);
  }
  return vec4f(sum / 64.0, 1.0);
}
@fragment
fn blast_soft(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let size = textureDimensions(airState);
  var sum = vec3f(0.0);
  for (var y = 0u; y < size.y; y++) {
    for (var x = 0u; x < size.x; x++) {
      let away = (vec2f(vec2u(x, y)) + 0.5 - pixel.xy) / 1.6;
      let near = 1.0 + dot(away, away);
      sum += textureLoad(airState, vec2u(x, y), 0).rgb / (near * near);
    }
  }
  return vec4f(sum / (3.1416 * 1.6 * 1.6), 1.0);
}
fn blast_lit(world: vec2f) -> vec3f {
  return air_smooth(airLight, (air_cell(world) + 0.5) / 32.0 - 0.5).rgb;
}
