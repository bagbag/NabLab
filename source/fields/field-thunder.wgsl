// After field-air.wgsl: a valley at night under a thundercloud. The fronts of the sound run over it, light up the slopes
// they hit, and the part of the bolt that the listener hears at this moment glows again.
// air.words.x is the first word of the solver's five planes for the picture (fields/grid-sound.wgsl).
// things[0]: the bolt's foot in the world's x, the seconds since the flash (below 0 before one), world units a second of
// sound, metres in a world unit. things[1]: the listener's ears at the flash, then as they stand.
// things[2]: the width of the sound's pulse in cells.

const THUNDER_FRONT = vec3f(0.42, 0.72, 1.0);
const THUNDER_HEARD = vec3f(1.0, 0.56, 0.16);

fn thunder_word(plane: u32, at: vec2i) -> f32 {
  let size = vec2i(i32(air.x.w), i32(air.y.w));
  let p = clamp(at, vec2i(0), size - 1);
  return airWords[air.words.x + (plane * u32(size.y) + u32(p.y)) * u32(size.x) + u32(p.x)];
}
fn thunder_pressure(at: vec2i, rest: f32) -> f32 {
  let size = vec2i(i32(air.x.w), i32(air.y.w));
  let p = clamp(at, vec2i(0), size - 1);
  return select(airWords[air.words.y + u32(p.y) * u32(size.x) + u32(p.x)], rest, thunder_word(3u, p) > 0.0);
}
// The change of pressure in time and along the way together, which has no gaps where waves cross; the latest one, which rock takes from the air beside it; the land's depth; the bolt, or below 0
// the depth of the land the thunder found.
@fragment
fn thunder_gather(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let at = vec2i(pixel.xy);
  let found = thunder_word(3u, at);
  var latest = thunder_word(1u, at);
  if (found > 0.0 && found < 40.0) {
    for (var k = 0; k < 24; k++) {
      let far = 2 + 3 * (k / 8);
      let turn = 0.7854 * f32(k % 8);
      latest = max(latest, thunder_word(1u, at + vec2i(round(f32(far) * vec2f(cos(turn), sin(turn))))));
    }
  }
  let here = thunder_pressure(at, 0.0);
  let slope = 0.5 * air.things[2].x * vec2f(
    thunder_pressure(at + vec2i(1, 0), here) - thunder_pressure(at - vec2i(1, 0), here),
    thunder_pressure(at + vec2i(0, 1), here) - thunder_pressure(at - vec2i(0, 1), here),
  );
  let change = 0.707 * length(vec3f(thunder_word(0u, at), slope));
  return vec4f(
    select(change, 0.0, found > 0.0),
    latest,
    clamp(thunder_word(2u, at), -60.0, 60.0),
    select(thunder_word(4u, at), -min(found, 60.0) / 60.0, found > 0.0),
  );
}

// The light of the strokes that follow each other down the channel.
fn thunder_flash(age: f32) -> f32 {
  if (age < 0.0) {
    return 0.0;
  }
  return exp(-9.0 * age) + 0.5 * exp(-9.0 * abs(age - 0.16)) * step(0.16, age) + 0.4 * exp(-3.5 * age);
}
fn thunder_seen(change: f32) -> f32 {
  return change * change / (change * change + 0.03);
}

@fragment
fn thunder_backdrop(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy * air.shrink);
  let soft = length(v_world((pixel.xy + vec2f(1.0, 0.0)) * air.shrink) - world);
  let up = air.ground - world.y;
  var colour = mix(vec3f(0.03, 0.045, 0.085), vec3f(0.008, 0.012, 0.03), smoothstep(0.0, 0.6, up));
  // The cloud hangs down in billows; alpha is how much of it a flash inside can light.
  let billow = air_octaves(vec2f(2.6 * world.x, 5.0 * world.y));
  let fine = air_octaves(vec2f(8.0 * world.x + 3.0, 15.0 * world.y));
  let cloud = smoothstep(0.62, 0.9, up + 0.3 * (billow - 0.5) + 0.08 * (fine - 0.5));
  colour = mix(colour, vec3f(0.036, 0.04, 0.065) * (0.35 + 0.9 * billow + 0.5 * fine), cloud);
  let far = 0.05 + 0.13 * air_octaves(vec2f(1.7 * world.x + 4.0, 1.5)) + 0.012 * air_noise(vec2f(31.0 * world.x, 3.0));
  colour = mix(colour, vec3f(0.013, 0.019, 0.036), smoothstep(-soft, soft, far - up));
  return vec4f(colour, cloud * (0.4 + 0.9 * billow));
}

// The air: sky and cloud in the light of the flash, and the fronts.
@fragment
fn thunder_air(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = at.xy * air.shrink;
  let world = v_world(pixel);
  let behind = textureSampleLevel(airBackdrop, airLinear, pixel / view.transform1.yz, 0.0);
  let strike = air.things[0];
  let flash = thunder_flash(strike.y);
  let up = air.ground - world.y;
  let top = length((vec2f(world.x - strike.x, up - 0.78)) * vec2f(1.0, 1.6));
  var colour = behind.rgb * (1.0 + 5.0 * flash);
  colour += vec3f(0.42, 0.42, 0.75) * behind.a * flash * (0.05 + 0.9 * exp(-3.2 * top));
  let state = air_at(air_cell(world));
  let change = max(state.x, 0.0) * select(1.0, 0.0, strike.y < 0.0);
  let seen = thunder_seen(change);
  colour += THUNDER_FRONT * (0.85 * seen + 0.05 * thunder_seen(max(state.y, 0.0)));
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}

@fragment
fn thunder_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  let strike = air.things[0];
  let flash = thunder_flash(strike.y);
  let metres = strike.w;
  let pixels = 1.0 / (dot_ * metres); // in a metre
  var colour = textureSampleLevel(airBackdrop, airLinear, pixel.xy / view.transform1.yz, 0.0).rgb;
  let cell = air_cell(world);
  let inside = all(cell > vec2f(1.0)) && cell.x < air.x.w - 2.0;
  let state = select(vec4f(0.0, 0.0, (world.y - air.ground) * metres, 0.0), air_smooth(airState, cell), vec4<bool>(inside && cell.y < air.y.w - 2.0));

  // The bolt: white while it burns, then faint, and lit again where the sound that arrives now left it.
  let near = clamp(state.w, 0.0, 1.0);
  if (near > 0.0 && strike.y >= 0.0) {
    let off = 60.0 * (1.0 - near);
    let width = max(3.2, 0.8 / pixels);
    let core = exp(-off * off / (width * width));
    let halo = near * near * near;
    let heard = (length(world - air.things[1].xy) - strike.z * strike.y) * metres;
    let ring = exp(-heard * heard / 900.0);
    colour += vec3f(0.8, 0.8, 1.0) * core * (6.0 * flash + 0.1) + vec3f(0.35, 0.33, 0.9) * halo * 0.9 * flash;
    colour += THUNDER_HEARD * ring * (3.2 * core + 0.55 * halo);
  }

  // The land as it stands, and as a shade where the thunder still runs over what was moved away.
  let land = smoothstep(-0.6, 0.6, state.z * pixels);
  let gone = smoothstep(0.02, 0.12, -state.w) * (1.0 - land);
  colour = mix(colour, vec3f(0.05, 0.08, 0.13), 0.55 * gone);
  let up = (air.ground - world.y) * metres;
  let grain = air_octaves(vec2f(70.0 * world.x, 110.0 * world.y));
  var rock = mix(vec3f(0.012, 0.016, 0.018), vec3f(0.028, 0.034, 0.05), smoothstep(0.0, 500.0, up)) * (0.55 + 0.9 * grain);
  let edge = exp(-max(state.z, 0.0) / 9.0);
  let towards = 0.5 + 0.5 * clamp((strike.x - world.x) * 4.0, -1.0, 1.0);
  rock += vec3f(0.2, 0.21, 0.36) * flash * (0.18 + edge * (0.4 + 0.6 * towards)) * (0.5 + grain);
  rock += vec3f(0.02, 0.028, 0.045) * edge;
  // Where the front has just hit, the slope lights up.
  let hit = thunder_seen(max(state.y, 0.0));
  rock += THUNDER_FRONT * hit * exp(-max(state.z, 0.0) / 14.0) * 1.5 * select(1.0, 0.0, strike.y < 0.0);
  colour = mix(colour, rock, land);

  // The house of the listener, whose lamp answers the sound at its door.
  for (var k = 0; k < 2; k++) {
    let ears = select(air.things[1].zw, air.things[1].xy, k == 0);
    let moved = distance(air.things[1].xy, air.things[1].zw) > 0.004;
    if (k == 0 && !moved) {
      continue;
    }
    let ghost = select(1.0, 0.3, k == 0);
    let door = air_smooth(airState, air_cell(air.things[1].xy)).y;
    let loud = select(thunder_seen(max(door, 0.0)), 0.0, strike.y < 0.0) * select(1.0, 0.0, k == 1 && moved);
    let at_ = (world - ears) * vec2f(1.0, -1.0) + vec2f(0.0, 6.0 / metres);
    let far = length(at_ - vec2f(0.0, 0.012));
    if (far > 0.16) {
      continue;
    }
    colour += THUNDER_HEARD * loud * (0.5 * exp(-far * far / 0.0011) + 0.1 * exp(-far / 0.03));
    let walls = air_cover(air_box(at_ - vec2f(0.0, 0.0095), vec2f(0.0155, 0.0095)), dot_);
    let roof = air_cover(max((abs(at_.x) + 1.15 * (at_.y - 0.031)) * 0.656, 0.0175 - at_.y), dot_);
    colour = mix(colour, vec3f(0.12, 0.105, 0.12) * (1.0 + 4.0 * flash) + THUNDER_HEARD * 0.25 * loud, ghost * walls);
    colour = mix(colour, vec3f(0.075, 0.05, 0.055) * (1.0 + 4.0 * flash), ghost * roof);
    let pane = air_cover(air_box(vec2f(abs(at_.x) - 0.0075, at_.y - 0.0105), vec2f(0.0032, 0.0036)), dot_);
    colour = mix(colour, vec3f(0.75, 0.4, 0.12) + vec3f(3.0, 2.0, 0.9) * loud, ghost * pane);
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
