// After field-air.wgsl: an explosion in open country by day, seen through its own air. things[0] and [1] are the wall
// and the house, things[2] how humid the air is. Light bends towards dense air, so a shock front shows as a line that
// shifts and brightens what lies behind it. A world unit is 55 m: the house is 10 m wide.

/** A row of broad-leaved trees: how high their crowns reach above its line at x, one every `apart`. */
fn blast_crowns(x: f32, seed: f32, apart: f32, tall: f32) -> f32 {
  let k = floor(x / apart);
  var top = 0.0;
  for (var d = -2.0; d < 3.0; d += 1.0) {
    let id = vec2f(k + d, seed);
    let middle = (k + d + 0.2 + 0.6 * air_hash(id)) * apart;
    let wide = apart * (0.45 + 0.55 * air_hash(id + 3.0));
    let away = (x - middle) / wide;
    if (abs(away) < 1.0) { top = max(top, tall * (0.45 + 0.55 * air_hash(id + 7.0)) * (0.35 + 0.65 * sqrt(1.0 - away * away))); }
  }
  return top;
}
// What lies behind the air, as the eye sees its colours: a sky with heaped clouds, blue hills, fields with their
// hedges, woods and a meadow. `up` is above the ground.
fn blast_view(world: vec2f, soft: f32) -> vec3f {
  let up = air.ground - world.y;
  let high = clamp(up / 0.8, 0.0, 1.0);
  let haze = vec3f(0.76, 0.82, 0.87);
  var colour = mix(haze, vec3f(0.52, 0.69, 0.86), smoothstep(0.08, 0.45, high));
  colour = mix(colour, vec3f(0.30, 0.50, 0.76), smoothstep(0.35, 1.0, high));
  // Heaps of cloud, white where the sun at the upper right reaches them.
  let at = vec2f(2.3 * world.x + 7.0, 5.2 * up);
  let thick = air_octaves(at) + 0.35 * air_octaves(3.1 * at + 4.0) - 0.175;
  let cloud = smoothstep(0.52, 0.66, thick) * smoothstep(0.20, 0.34, up);
  let lit = clamp(0.5 + 3.0 * (thick - air_octaves(at + vec2f(0.20, 0.34)) - 0.35 * air_octaves(3.1 * at + 4.0) + 0.175), 0.0, 1.0);
  colour = mix(colour, mix(vec3f(0.69, 0.73, 0.81), vec3f(0.98, 0.97, 0.94), lit), 0.92 * cloud);
  let far = 0.155 + 0.11 * air_octaves(vec2f(1.7 * world.x + 4.0, 1.5));
  colour = mix(colour, mix(vec3f(0.47, 0.58, 0.69), haze, 0.35 * smoothstep(0.14, 0.04, up)), smoothstep(-soft, soft, far - up));
  // The nearer hills, patched with fields.
  let near = 0.085 + 0.10 * air_octaves(vec2f(2.4 * world.x + 11.0, 4.5));
  let lie = vec2f(world.x * 13.0 + 9.0 * up + 1.3 * air_noise(vec2f(world.x * 6.0, up * 20.0)), up * 58.0 + 2.2 * air_noise(vec2f(world.x * 5.0, 3.0)));
  let field = air_hash(floor(lie));
  var land = mix(vec3f(0.36, 0.47, 0.30), vec3f(0.50, 0.55, 0.32), smoothstep(0.2, 0.6, field));
  land = mix(land, vec3f(0.70, 0.62, 0.40), step(0.78, field));
  land *= 0.94 + 0.10 * air_noise(vec2f(160.0 * world.x, 260.0 * up));
  // Hedges between some of them.
  land = mix(land, vec3f(0.21, 0.31, 0.22), smoothstep(0.16, 0.06, fract(lie.y)) * step(0.45, air_hash(floor(lie) + 5.0)));
  colour = mix(colour, mix(land, haze, 0.34), smoothstep(-soft, soft, near - up));
  // Two belts of wood, the farther one paler.
  for (var k = 0; k < 2; k++) {
    let f = f32(k);
    let base = 0.052 - 0.030 * f + 0.022 * air_noise(vec2f(world.x * 3.0 + 17.0 * f, 8.0));
    let gaps = smoothstep(0.22, 0.42, air_noise(vec2f(world.x * 5.5 + 31.0 * f, 2.0)));
    let top = base + gaps * blast_crowns(world.x, 3.0 + 9.0 * f, 0.017 + 0.009 * f, 0.026 + 0.022 * f);
    let leaves = air_noise(vec2f(230.0 * world.x, 230.0 * up));
    let tree = mix(vec3f(0.19, 0.30, 0.20), vec3f(0.34, 0.45, 0.24), smoothstep(0.35, 0.75, leaves) * smoothstep(base - 0.01, base + 0.03, up));
    colour = mix(colour, mix(tree, haze, 0.24 - 0.14 * f), smoothstep(-soft, soft, top - up));
    // Grass before it.
    let grass = base - 0.012;
    colour = mix(colour, mix(vec3f(0.47, 0.56, 0.29), haze, 0.16 - 0.10 * f) * (0.93 + 0.12 * air_noise(vec2f(70.0 * world.x, 300.0 * up))), smoothstep(-soft, soft, grass - up));
  }
  return colour;
}

// What stands still behind the air, and the ground, drawn once for a view.
@fragment
fn blast_backdrop(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy * air.shrink);
  let soft = length(v_world((pixel.xy + vec2f(1.0, 0.0)) * air.shrink) - world);
  let depth = world.y - air.ground;
  // The meadow comes towards the eye: mown in stripes that widen, with a track across it.
  let near = 1.0 / (max(depth, 0.0) + 0.035);
  let across = (world.x - 0.5) * near;
  var meadow = mix(vec3f(0.40, 0.50, 0.24), vec3f(0.50, 0.57, 0.28), smoothstep(0.35, 0.65, air_noise(vec2f(across * 2.2 + 0.6 * near, 3.0))));
  meadow *= 0.82 + 0.36 * air_octaves(vec2f(across * 9.0, near * 22.0));
  meadow = mix(meadow, vec3f(0.24, 0.34, 0.15), smoothstep(0.02, 0.22, depth));
  let track = abs(depth - 0.075 - 0.018 * air_noise(vec2f(world.x * 2.5, 7.0))) - 0.017;
  let gravel = vec3f(0.62, 0.55, 0.42) * (0.80 + 0.35 * air_noise(vec2f(across * 40.0, near * 90.0)));
  meadow = mix(meadow, gravel, smoothstep(soft, -soft, track) * (1.0 - 0.45 * smoothstep(0.006, 0.0, abs(track + 0.017))));
  let colour = mix(blast_view(world, soft), meadow, step(0.0, depth));
  return vec4f(pow(max(colour, vec3f(0.0)), vec3f(2.2)), 1.0);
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
    // Behind the front the air swings below its rest pressure and cools: a cloud, white in the sun and grey-blue in
    // its own shade.
    let fog = air_fog(cell, 7.0 * normalize(vec2f(1.25, air.ground - 0.75) - world));
    let hidden = fog_cover(fog.x, 0.3);
    behind = mix(behind, vec3f(0.36, 0.43, 0.56) + vec3f(0.55, 0.49, 0.40) * exp(-0.35 * fog.y), hidden);
    // Soot, whose folds catch a little of the sky.
    let soot = vec3f(0.035, 0.028, 0.032) * (1.0 + 1.3 * dot(bend, vec2f(-0.5, 0.86)));
    behind = mix(behind, soot, 0.93 * smoothstep(1.4, 1.8, gas.w));
    colour = behind + blast_glow(gas.w) + (0.7 + 1.5 * hidden) * blast_lit(world);
    if (air.knife > 0.5) {
      colour = air_bare(gas, pixel);
    }
  } else {
    // The ground, lit by what glows above it.
    colour = textureSampleLevel(airBackdrop, airLinear, pixel / view.transform1.yz, 0.0).rgb;
    colour += colour * 5.0 * blast_lit(vec2f(world.x, air.ground - 0.03)) * exp(7.0 * up);
    if (air.knife > 0.5) {
      return vec4f(air_solid(), 1.0);
    }
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}

/** As the eye sees it, into the light the picture is mixed in. */
fn blast_paint(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }

// The wall and the house before it, in the sun from the upper right.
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
  if (wall.z > 0.0 && abs(world.x - wall.x) < 2.0 * wall.z + 2.0 * dot_) {
    // A wall of squared stone under a coping.
    let at = world - wall.xy;
    let row = floor((at.y + wall.w) / 0.0105);
    let along = at.x / 0.019 + 0.5 * (row - 2.0 * floor(0.5 * row)) + 0.3 * air_hash(vec2f(row, 1.0));
    let joint = min(abs(fract((at.y + wall.w) / 0.0105 + 0.5) - 0.5) * 0.0105, abs(fract(along + 0.5) - 0.5) * 0.019);
    var stone = mix(vec3f(0.60, 0.56, 0.48), vec3f(0.72, 0.68, 0.59), air_hash(vec2f(floor(along), row)));
    stone *= 0.84 + 0.28 * air_octaves(world * vec2f(260.0, 340.0));
    stone = mix(vec3f(0.46, 0.43, 0.38), stone, smoothstep(0.0003, 0.0013, joint));
    stone *= 0.80 + 0.30 * smoothstep(-wall.z, wall.z, at.x);
    // Damp and moss at the foot.
    stone = mix(stone, vec3f(0.33, 0.38, 0.22), smoothstep(wall.w - 0.016, wall.w, at.y) * smoothstep(0.35, 0.7, air_noise(world * 300.0)));
    let body = air_box(at, wall.zw);
    let cap = air_box(at - vec2f(0.0, 0.0035 - wall.w), vec2f(wall.z + 0.0035, 0.0035));
    var coping = vec3f(0.76, 0.73, 0.66) * (0.90 + 0.16 * air_noise(world * 400.0));
    coping *= 1.0 - 0.30 * smoothstep(0.0, 0.0025, at.y + wall.w - 0.0035);
    stone = mix(stone, coping, air_cover(cap, dot_));
    stone *= 1.0 - 0.28 * smoothstep(0.012, 0.007, at.y + wall.w) * (1.0 - air_cover(cap, dot_));
    solid = air_cover(min(body, cap), dot_);
    colour = mix(colour, blast_paint(stone), solid);
  }
  if (house.z > 0.0 && abs(world.x - house.x) < 1.5 * house.z) {
    // A farmhouse of two floors, its gable towards the eye: plaster on a stone plinth, a roof of clay tiles.
    let at = world - house.xy;
    let box = house.zw;
    let k = box.x / 0.1;
    let roof = max((abs(at.x) - at.y - box.y) * 0.7071 - 0.7071 * box.x * 1.12, at.y + box.y - 0.004 * k);
    let chimney = air_box(at - vec2f(0.5 * box.x, -box.y - 0.62 * box.x), vec2f(0.009, 0.03) * k);
    let brick = vec3f(0.62, 0.34, 0.25) * (0.82 + 0.3 * air_hash(floor(vec2f(at.x / 0.006 + 0.5 * floor(at.y / 0.0032), at.y / 0.0032))));
    colour = mix(colour, blast_paint(brick), air_cover(chimney, dot_));
    colour = mix(colour, blast_paint(vec3f(0.34, 0.31, 0.29)), air_cover(air_box(at - vec2f(0.5 * box.x, -box.y - 0.62 * box.x - 0.031 * k), vec2f(0.012, 0.0028) * k), dot_));
    solid = max(solid, max(air_cover(chimney, dot_), max(air_cover(roof, dot_), air_cover(air_box(at, box), dot_))));
    let grain = 0.93 + 0.12 * air_octaves(world * 420.0);
    let sun = 0.90 + 0.16 * smoothstep(-box.x, box.x, at.x);
    let plaster = vec3f(0.91, 0.86, 0.74) * grain * sun;
    var front = plaster;
    // The floor between, and the plinth.
    front *= 1.0 - 0.12 * smoothstep(dot_ + 0.0012, 0.0012, abs(at.y));
    let ashlar = vec3f(0.58, 0.54, 0.48) * (0.75 + 0.4 * air_hash(floor(vec2f(at.x / 0.013 + 0.5 * floor(at.y / 0.006), at.y / 0.006))));
    front = mix(front, ashlar, smoothstep(-dot_, dot_, at.y - 0.84 * box.y));
    colour = mix(colour, blast_paint(front), air_cover(air_box(at, box), dot_));
    // The gable in the same plaster, and along it the tiles seen at their edge, with their boards under them.
    let slope = (abs(at.x) - at.y - box.y) * 0.7071 - 0.7071 * box.x * 1.12;
    var gable = plaster;
    gable *= 1.0 - 0.30 * smoothstep(-0.020 * k, -0.0105 * k, slope);
    gable = mix(gable, vec3f(0.36, 0.25, 0.17), smoothstep(-0.0105 * k - dot_, -0.0105 * k + dot_, slope));
    let course = abs(fract((at.y + 0.3 * abs(at.x)) / (0.0062 * k)) - 0.5);
    let tiles = select(vec3f(0.55, 0.23, 0.16), vec3f(0.70, 0.33, 0.21), at.x > 0.0) * (0.78 + 0.5 * course);
    gable = mix(gable, tiles, smoothstep(-0.0075 * k - dot_, -0.0075 * k + dot_, slope));
    colour = mix(colour, blast_paint(gable), air_cover(roof, dot_));
    // Windows with their shutters and sills on both floors, one in the gable, and the door.
    let frame = vec3f(0.94, 0.93, 0.89);
    for (var w = 0; w < 6; w++) {
      // The door takes the middle of the ground floor.
      if (w == 4) { continue; }
      let middle = vec2f((f32(w % 3) - 1.0) * 0.58, select(-0.50, 0.33, w >= 3)) * box;
      let half = vec2f(0.105 * box.x, 0.23 * box.y);
      let pane = at - middle;
      if (abs(pane.x) > 0.025 || abs(pane.y) > 0.025) { continue; }
      let sky = mix(vec3f(0.20, 0.27, 0.34), vec3f(0.56, 0.69, 0.81), smoothstep(0.35, 0.65, fract(pane.x * 55.0 - pane.y * 38.0 + f32(w) * 0.37)));
      let bars = min(abs(pane.x), abs(pane.y + 0.2 * half.y));
      let glass = mix(frame, sky, smoothstep(0.0004, 0.0012, bars));
      colour = mix(colour, blast_paint(frame), air_cover(air_box(pane, half + 0.0022), dot_));
      colour = mix(colour, blast_paint(glass), air_cover(air_box(pane, half), dot_));
      let shutter = vec2f(abs(pane.x) - 1.62 * half.x - 0.002, pane.y);
      let slats = vec3f(0.20, 0.38, 0.31) * (0.82 + 0.36 * abs(fract(pane.y / 0.0034) - 0.5));
      colour = mix(colour, blast_paint(slats), air_cover(air_box(shutter, vec2f(0.55 * half.x, half.y + 0.0012)), dot_));
      colour = mix(colour, blast_paint(vec3f(0.66, 0.62, 0.56)), air_cover(air_box(pane - vec2f(0.0, half.y + 0.0034), vec2f(half.x + 0.004, 0.0016)), dot_));
    }
    let attic = length(at - vec2f(0.0, -box.y - 0.36 * box.x)) - 0.011 * k;
    colour = mix(colour, blast_paint(frame), air_cover(attic - 0.0022, dot_));
    colour = mix(colour, blast_paint(vec3f(0.24, 0.32, 0.40)), air_cover(attic, dot_));
    let door = at - vec2f(0.0, 0.54 * box.y);
    let size = vec2f(0.105 * box.x, 0.46 * box.y);
    colour = mix(colour, blast_paint(vec3f(0.66, 0.62, 0.56)), air_cover(air_box(door, size + vec2f(0.0028, 0.0025)), dot_));
    let planks = vec3f(0.42, 0.28, 0.18) * (0.86 + 0.24 * abs(fract(door.x / 0.0036) - 0.5));
    colour = mix(colour, blast_paint(planks), air_cover(air_box(door, size), dot_));
    colour = mix(colour, blast_paint(vec3f(0.85, 0.75, 0.45)), air_cover(length(door - vec2f(0.6 * size.x, 0.0)) - 0.0017, dot_));
  }
  if (air.knife > 0.5) {
    // Everything solid is a shadow.
    colour = mix(clear, air_solid(), solid);
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
