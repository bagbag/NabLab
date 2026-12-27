// After field-air.wgsl: an explosion in the open at dusk, seen through its own air. things[0] and [1] are the wall and the
// house, things[2] how humid the air is. Light bends towards dense air, so a shock
// front shows as a line that shifts and brightens what lies behind it.

// What lies behind the air: a dusk sky with lit cloud streaks, three ridges and a row of trees. `up` is above the ground.
fn blast_view(world: vec2f, soft: f32) -> vec3f {
  let up = air.ground - world.y;
  let high = clamp(up / 1.05, 0.0, 1.0);
  var colour = mix(vec3f(0.98, 0.42, 0.16), vec3f(0.42, 0.2, 0.3), smoothstep(0.02, 0.36, high));
  colour = mix(colour, vec3f(0.055, 0.085, 0.2), smoothstep(0.25, 0.95, high));
  let sun = length((world - vec2f(1.02, air.ground - 0.2)) * vec2f(0.7, 1.4));
  colour += vec3f(0.75, 0.3, 0.08) * exp(-5.0 * sun);
  let streak = air_octaves(vec2f(1.7 * world.x + 0.6 * up, 9.0 * up));
  let cloud = smoothstep(0.5, 0.78, streak) * smoothstep(0.16, 0.4, up);
  colour = mix(colour, mix(vec3f(0.95, 0.42, 0.24), vec3f(0.3, 0.2, 0.32), smoothstep(0.25, 0.85, high)), 0.65 * cloud);
  let far = 0.17 + 0.09 * air_octaves(vec2f(2.1 * world.x + 4.0, 1.5));
  colour = mix(colour, vec3f(0.33, 0.17, 0.24), smoothstep(-soft, soft, far - up));
  let near = 0.09 + 0.075 * air_octaves(vec2f(3.4 * world.x + 11.0, 4.5));
  colour = mix(colour, vec3f(0.13, 0.085, 0.14), smoothstep(-soft, soft, near - up));
  let crown = 0.03 + 0.042 * air_noise(vec2f(21.0 * world.x, 2.0)) * air_noise(vec2f(4.0 * world.x, 9.0)) + 0.016 * air_noise(vec2f(95.0 * world.x, 5.0));
  return mix(colour, vec3f(0.03, 0.03, 0.045), smoothstep(-soft, soft, crown - up));
}

// What stands still behind the air, and the ground, drawn once for a view.
@fragment
fn blast_backdrop(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy * air.shrink);
  let soft = length(v_world((pixel.xy + vec2f(1.0, 0.0)) * air.shrink) - world);
  let depth = world.y - air.ground;
  let grain = air_octaves(vec2f(60.0 * world.x, 140.0 * world.y));
  let soil = mix(vec3f(0.105, 0.07, 0.06), vec3f(0.03, 0.025, 0.032), smoothstep(0.0, 0.2, depth)) * (0.65 + 0.7 * grain);
  return vec4f(mix(blast_view(world, soft), soil, step(0.0, depth)), 1.0);
}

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

// The air, what is seen through it and the ground.
@fragment
fn blast_air(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = at.xy * air.shrink;
  let world = v_world(pixel);
  let dot_ = length(v_world(pixel + vec2f(1.0, 0.0)) - world);
  let up = air.ground - world.y;
  var colour: vec3f;
  if (up > -dot_) {
    let cell = air_cell(world);
    let gas = air_at(cell);
    // Weak fronts count for more than they would, so they stay in sight as they run out.
    let bend = gas.xy / (0.05 + length(gas.xy));
    let seen = min(pixel + 0.022 / dot_ * bend, vec2f(1e6, pixel.y + up / dot_ - air.shrink.y));
    var behind = textureSampleLevel(airBackdrop, airLinear, seen / view.transform1.yz, 0.0).rgb;
    // The slope of the density towards the light brightens, away from it darkens.
    behind *= clamp(1.0 + 0.95 * dot(bend, vec2f(-0.86, 0.5)), 0.2, 2.2);
    behind += vec3f(0.5, 0.55, 0.65) * 0.16 * dot(bend, bend);
    // Behind the front the air swings below its rest pressure and cools: a cloud, in the light of the low sun, the dusk
    // around it and the fire.
    let fog = air_fog(cell, 7.0 * normalize(vec2f(1.02, air.ground - 0.2) - world));
    let hidden = fog_cover(fog.x, 0.3);
    behind = mix(behind, vec3f(0.30, 0.25, 0.34) + vec3f(0.95, 0.56, 0.36) * exp(-0.35 * fog.y), hidden);
    // Soot, whose folds catch a little of the sky.
    let soot = vec3f(0.035, 0.028, 0.032) * (1.0 + 1.3 * dot(bend, vec2f(-0.5, 0.86)));
    behind = mix(behind, soot, 0.93 * smoothstep(1.4, 1.8, gas.w));
    colour = behind + blast_glow(gas.w) + (0.7 + 1.5 * hidden) * blast_lit(world);
    if (air.knife > 0.5) {
      colour = air_knife(gas.xy, pixel);
    }
  } else {
    // The ground, lit by what glows above it.
    colour = textureSampleLevel(airBackdrop, airLinear, pixel / view.transform1.yz, 0.0).rgb;
    colour += colour * 14.0 * blast_lit(vec2f(world.x, air.ground - 0.03)) * exp(7.0 * up);
    if (air.knife > 0.5) {
      return vec4f(vec3f(0.004), 1.0);
    }
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}

// The wall and the house before it.
@fragment
fn blast_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let wall = air.things[0]; // middle and half sizes, in the world; no width where there is none
  let house = air.things[1]; // of its box, without the roof
  let world = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  var colour = textureSampleLevel(airBackdrop, airLinear, pixel.xy / view.transform1.yz, 0.0).rgb;
  if (air.knife > 0.5 && world.y > air.ground + dot_) {
    return vec4f(colour, 1.0);
  }
  let clear = colour;
  var solid = 0.0;
  // Lit from the side the light comes from.
  if (wall.z > 0.0 && abs(world.x - wall.x) < wall.z + 2.0 * dot_) {
    let at = world - wall.xy;
    let brick = vec2f(at.x / 0.03, at.y / 0.0125);
    let row = floor(brick.y);
    let joint = abs(fract(vec2f(brick.x + 0.5 * (row - 2.0 * floor(0.5 * row)), brick.y)) - 0.5);
    let mortar = max(smoothstep(0.44, 0.49, joint.x), smoothstep(0.38, 0.47, joint.y));
    var stone = vec3f(0.27, 0.105, 0.07) * (0.75 + 0.5 * air_hash(floor(vec2f(brick.x + 0.5 * (row - 2.0 * floor(0.5 * row)), brick.y))));
    stone = mix(stone, vec3f(0.2, 0.17, 0.16), mortar) * (0.75 + 0.5 * (1.0 - smoothstep(-wall.z, wall.z, at.x)));
    solid = air_cover(air_box(at, wall.zw), dot_);
    colour = mix(colour, stone, solid);
  }
  if (house.z > 0.0 && abs(world.x - house.x) < 1.5 * house.z) {
    let at = world - house.xy;
    let box = house.zw;
    let k = box.x / 0.1;
    let roof = max((abs(at.x) - at.y - box.y) * 0.7071 - 0.7071 * box.x * 1.12, at.y + box.y - 0.004 * k);
    let chimney = air_box(at - vec2f(0.5 * box.x, -box.y - 0.62 * box.x), vec2f(0.012, 0.03) * k);
    colour = mix(colour, vec3f(0.12, 0.06, 0.05), air_cover(chimney, dot_));
    solid = max(solid, max(air_cover(chimney, dot_), max(air_cover(roof, dot_), air_cover(air_box(at, box), dot_))));
    let boards = 0.85 + 0.15 * smoothstep(0.1, 0.25, abs(fract(at.y / (0.011 * k)) - 0.5));
    colour = mix(colour, vec3f(0.33, 0.27, 0.25) * boards * (0.8 + 0.35 * (1.0 - smoothstep(-box.x, box.x, at.x))), air_cover(air_box(at, box), dot_));
    let tiles = 0.75 + 0.5 * abs(fract(at.y / (0.013 * k)) - 0.5);
    colour = mix(colour, vec3f(0.12, 0.065, 0.07) * tiles, air_cover(roof, dot_));
    let pane = vec2f(abs(at.x) - 0.52 * box.x, at.y + 0.12 * box.y);
    let window = air_box(pane, vec2f(0.021, 0.02) * k);
    let bars = min(abs(pane.x), abs(pane.y));
    colour = mix(colour, mix(vec3f(0.1, 0.06, 0.05), vec3f(1.5, 0.85, 0.32), smoothstep(0.001, 0.0025, bars / k)), air_cover(window, dot_));
    colour = mix(colour, vec3f(0.1, 0.055, 0.045), air_cover(air_box(at - vec2f(0.0, 0.45 * box.y), vec2f(0.016 * k, 0.56 * box.y)), dot_));
  }
  if (air.knife > 0.5) {
    // Everything solid is a shadow.
    colour = mix(clear, vec3f(0.004), solid);
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
