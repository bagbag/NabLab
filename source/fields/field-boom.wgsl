// After field-air.wgsl: a jet over a town by day. The picture flies along with the jet, so the town runs past below.
// things[0]: the jet's place in the world and its turn. things[1]: where its first shock stands on the ground, the
// microphone, how far the town has run and how fast. things[2]: how humid the air is. The jet's shape for the air is that of model/gas-boom-scene.ts.
const BOOM_LOT = 0.13; // from one house to the next

fn boom_kind(lot: f32) -> vec3f {
  return vec3f(air_hash(vec2f(lot, 3.0)), air_hash(vec2f(lot, 17.0)), air_hash(vec2f(lot, 41.0)));
}

// What lies behind the air. `up` is above the ground.
fn boom_view(world: vec2f, dot_: f32) -> vec3f {
  let ran = air.things[1].z;
  let up = air.ground - world.y;
  if (up < 0.0) {
    let grain = air_octaves(vec2f(40.0 * (world.x - ran), 120.0 * world.y));
    let grass = mix(vec3f(0.12, 0.2, 0.08), vec3f(0.05, 0.09, 0.05), smoothstep(0.0, 0.2, -up)) * (0.7 + 0.6 * grain);
    return mix(grass, vec3f(0.09, 0.09, 0.1), smoothstep(0.012, 0.014, -up) * (1.0 - smoothstep(0.034, 0.036, -up)));
  }
  var colour = mix(vec3f(0.62, 0.78, 0.86), vec3f(0.09, 0.27, 0.56), pow(clamp(up / 0.95, 0.0, 1.0), 0.7));
  if (up > 0.12) {
    let cloud = air_octaves(vec2f(1.6 * (world.x - 0.05 * ran), 5.5 * up));
    colour = mix(colour, vec3f(0.9, 0.93, 0.95), 0.6 * smoothstep(0.52, 0.76, cloud) * smoothstep(0.12, 0.34, up));
  }
  if (up < 0.17) {
    let hills = 0.09 + 0.07 * air_octaves(vec2f(2.2 * (world.x - 0.18 * ran), 1.5));
    colour = mix(colour, vec3f(0.27, 0.42, 0.47), smoothstep(-dot_, dot_, hills - up));
    let woods = 0.03 + 0.035 * air_octaves(vec2f(9.0 * (world.x - 0.45 * ran), 4.5));
    colour = mix(colour, vec3f(0.1, 0.2, 0.16), smoothstep(-dot_, dot_, woods - up));
  }
  if (up < 0.4) {
    let along = (world.x - ran) / BOOM_LOT;
    // The birds of the next house may be over this one.
    for (var k = -1.0; k < 2.0; k += 1.0) {
      let lot = floor(along) + k;
      let kind = boom_kind(lot);
      let at = vec2f((along - lot - 0.5) * BOOM_LOT, up);
      // Seconds since the first shock came over it.
      let since = ((lot + 0.5) * BOOM_LOT + ran - air.things[1].x) / air.things[1].w;
      let tall = 0.03 + 0.03 * kind.y;
      if (k == 0.0) {
        colour = boom_house(colour, at, kind, since, dot_);
      }
      if (kind.z > 0.45) {
        colour = boom_birds(colour, at, tall + 0.03 + 0.016 * kind.x, lot, since, dot_);
      }
    }
  }
  return colour;
}

fn boom_house(behind: vec3f, place: vec2f, kind: vec3f, since: f32, dot_: f32) -> vec3f {
  var colour = behind;
  let wide = 0.03 + 0.016 * kind.x;
  let tall = 0.03 + 0.03 * kind.y;
  // The bang rattles it, and people look out.
  let hit = step(0.0, since);
  let shake = hit * exp(-2.6 * max(since, 0.0));
  let at = place - vec2f(0.003 * sin(46.0 * since) * place.y / tall, 0.0025 * abs(sin(31.0 * since))) * shake;
  let wall = air_box(at - vec2f(0.0, 0.5 * tall), vec2f(wide, 0.5 * tall));
  let roof = max((abs(at.x) + (at.y - tall) - wide * 1.12) * 0.7071, tall - at.y - 0.002);
  let tint = mix(vec3f(0.62, 0.5, 0.36), vec3f(0.55, 0.32, 0.24), kind.x);
  colour = mix(colour, tint * (1.0 - 0.35 * smoothstep(-wide, wide, at.x)), air_cover(wall, dot_));
  let pane = vec2f(abs(at.x) - 0.45 * wide, at.y - 0.6 * tall);
  let lit = hit * smoothstep(0.25, 0.5, since - 0.4 * step(0.0, at.x) * kind.z);
  let window = mix(vec3f(0.06, 0.1, 0.14), vec3f(1.6, 1.0, 0.3), lit);
  colour = mix(colour, window, air_cover(air_box(pane, vec2f(0.0065, 0.0075)), dot_));
  return mix(colour, mix(vec3f(0.28, 0.08, 0.06), vec3f(0.12, 0.11, 0.13), step(0.5, kind.y)), air_cover(roof, dot_));
}

// They sit on the ridge until the bang.
fn boom_birds(behind: vec3f, at: vec2f, ridge: f32, lot: f32, since: f32, dot_: f32) -> vec3f {
  var cover = 0.0;
  let gone = max(since - 0.05, 0.0);
  for (var k = 0.0; k < 5.0; k += 1.0) {
    let own = air_hash(vec2f(lot * 7.0 + k, 5.0));
    let sat = vec2f((k - 2.0) * 0.007, ridge + 0.003 - abs(k - 2.0) * 0.007);
    let climb = 0.11 * gone / (1.0 + 0.25 * gone);
    let p = at - sat - vec2f((own - 0.5) * 0.09 * gone, climb * (0.7 + 0.6 * own));
    let flap = select(0.25, sin(26.0 * gone + 9.0 * own), gone > 0.0);
    let wing = abs(p.y - 0.75 * flap * abs(p.x)) - 0.0011;
    cover = max(cover, air_cover(max(wing, abs(p.x) - select(0.0032, 0.0075, gone > 0.0)), dot_));
  }
  return mix(behind, vec3f(0.02, 0.025, 0.035), cover * (1.0 - smoothstep(2.6, 3.4, gone)));
}

@fragment
fn boom_air(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = at.xy * air.shrink;
  let world = v_world(pixel);
  let dot_ = length(v_world(pixel + vec2f(air.shrink.x, 0.0)) - world) * 0.75;
  let up = air.ground - world.y;
  if (up <= 0.0) {
    return vec4f(select(boom_view(world, dot_), vec3f(0.004), air.knife > 0.5), 1.0);
  }
  let cell = air_cell(world);
  let gas = air_at(cell);
  if (air.knife > 0.5) {
    return vec4f(air_knife(gas.xy, pixel), 1.0);
  }
  // Far more than the eye would see.
  let bend = gas.xy / (0.012 + length(gas.xy));
  let seen = world + mix(0.004, 0.014, smoothstep(0.08, 0.2, up)) * bend;
  var colour = boom_view(vec2f(seen.x, min(seen.y, air.ground - dot_)), dot_);
  colour *= clamp(1.0 + 0.9 * dot(bend, vec2f(-0.86, 0.5)), 0.2, 2.0);
  // The air cools where it thins: a cloud that stands still beside the jet while the air runs through it.
  let fog = air_fog(cell, vec2f(-3.5, -5.0));
  colour = mix(colour, vec3f(0.50, 0.58, 0.68) + vec3f(0.48, 0.44, 0.36) * exp(-0.6 * fog.y), fog_cover(fog.x, 0.2));
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}

@fragment
fn boom_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  var colour = textureSampleLevel(airBackdrop, airLinear, pixel.xy / view.transform1.yz, 0.0).rgb;
  let shadow = air.knife > 0.5;
  let jet = air.things[0];
  let away = world - jet.xy;
  if (jet.w > 0.0 && dot(away, away) < 0.02) {
    // Nose to the left.
    let c = cos(jet.z);
    let s = sin(jet.z);
    let p = vec2f(c * away.x + s * away.y, c * away.y - s * away.x);
    let hull = max(abs(p.y) - 0.0105 * sqrt(max(0.0, 1.0 - pow(abs(p.x / 0.088), 2.4))), abs(p.x) - 0.088);
    let cabin = max(abs(p.y + 0.009) - 0.008 * max(0.0, 1.0 - pow(abs((p.x + 0.045) / 0.022), 2.0)), abs(p.x + 0.045) - 0.022);
    let fin = max(max(-p.y - 0.045, p.y), max(p.x - 0.09, -(p.x - 0.045 - 0.6 * (-p.y - 0.008))));
    let wing = max(max(abs(p.y - 0.003) - 0.0022, p.x - 0.07), -(p.x + 0.02));
    colour = mix(colour, mix(vec3f(0.55, 0.59, 0.65), vec3f(0.16, 0.18, 0.22), smoothstep(-0.01, 0.01, p.y)), air_cover(min(hull, fin), dot_));
    colour = mix(colour, vec3f(0.1, 0.11, 0.14), air_cover(wing, dot_));
    colour = mix(colour, vec3f(0.05, 0.12, 0.2), air_cover(cabin, dot_));
    if (shadow) {
      colour = mix(colour, vec3f(0.004), air_cover(min(min(hull, fin), cabin), dot_));
    }
  }
  // The microphone on its pole.
  let m = vec2f(world.x - air.things[1].y, air.ground - world.y);
  if (abs(m.x) < 0.03 && m.y > -0.02 && m.y < 0.12) {
    colour = mix(colour, vec3f(0.02), air_cover(air_box(m - vec2f(0.0, 0.035), vec2f(0.0018, 0.04)), dot_));
    colour = mix(colour, vec3f(0.95, 0.3, 0.12), air_cover(length(m - vec2f(0.0, 0.085)) - 0.011, dot_));
    colour = mix(colour, vec3f(0.35, 0.08, 0.03), air_cover(abs(m.y - 0.082) - 0.0012, dot_) * air_cover(length(m - vec2f(0.0, 0.085)) - 0.011, dot_));
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
