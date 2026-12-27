// After field-air.wgsl: a valley at night under a thundercloud. The fronts of the sound run over it, light up the slopes
// they hit, and the part of the bolt that the listener hears at this moment glows again.
// air.words.x is the first word of the solver's six planes for the picture (fields/grid-sound.wgsl).
// things[0]: world units a second of sound, metres in a world unit, the width of the sound's pulse in cells, the seconds a
// bolt grows. things[1]: the listener's ears at the last flash, then as they stand. things[2] to [5]: a strike each; its
// light's place in the world's x and above the ground, the seconds since its flash and how bright it is now.

const THUNDER_STRIKES = 4u;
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
// The change of pressure in time and along the way together, which has no gaps where waves cross; the latest one, which rock
// takes from the air beside it; the land's depth; and below 0 the depth of the land the thunder found.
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
  let slope = 0.5 * air.things[0].z * vec2f(
    thunder_pressure(at + vec2i(1, 0), here) - thunder_pressure(at - vec2i(1, 0), here),
    thunder_pressure(at + vec2i(0, 1), here) - thunder_pressure(at - vec2i(0, 1), here),
  );
  let change = 0.707 * length(vec3f(thunder_word(0u, at), slope));
  return vec4f(
    select(change, 0.0, found > 0.0),
    latest,
    clamp(thunder_word(2u, at), -60.0, 60.0),
    -clamp(found, 0.0, 60.0) / 60.0,
  );
}

// What a strike's light comes to in the scene: several at once do not wash it out.
fn thunder_light(own: f32) -> f32 {
  let all = air.things[2].w + air.things[3].w + air.things[4].w + air.things[5].w;
  return own * 1.4 / (1.0 + 0.4 * all);
}
fn thunder_flash() -> f32 {
  return thunder_light(air.things[2].w + air.things[3].w + air.things[4].w + air.things[5].w);
}
fn thunder_seen(change: f32) -> f32 {
  return change * change / (change * change + 0.03);
}
// The sound some 100 m around, first by tiles of 32 cells: the mean of the change to the second and to the fourth power, and
// the share of air.
@fragment
fn thunder_tiles(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  var sum = vec3f(0.0);
  for (var k = 0u; k < 64u; k++) {
    let cell = 32.0 * floor(pixel.xy) + 4.0 * vec2f(vec2u(k % 8u, k / 8u)) + 2.0;
    let state = textureSampleLevel(airState, airLinear, cell / vec2f(air.x.w, air.y.w), 0.0);
    let square = min(state.x * state.x, 50.0);
    sum += select(vec3f(square, square * square, 1.0), vec3f(0.0), state.w < 0.0);
  }
  return vec4f(sum / 64.0, 1.0);
}
// Its mean square, and from 0 to 1 whether it is a few fronts or fills the air evenly, as it does once it has gone to and
// fro many times: waves from everywhere have a fourth power about twice the square of their second, fronts far more.
@fragment
fn thunder_around(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let last = vec2i(textureDimensions(airState)) - 1;
  var sum = vec3f(0.0, 0.0, 1e-3);
  for (var k = 0; k < 25; k++) {
    let off = vec2i(k % 5, k / 5) - 2;
    let tile = textureLoad(airState, clamp(vec2i(pixel.xy) + off, vec2i(0), last), 0).xyz;
    sum += tile * exp(-0.4 * f32(dot(off, off)));
  }
  let mean = sum.xy / sum.z;
  return vec4f(mean.x, 1.0 - smoothstep(2.0, 5.0, mean.y / (mean.x * mean.x + 1e-6)), 0.0, 1.0);
}
// A front stands out from what is around it, and what fills the air evenly fades.
fn thunder_front(change: f32, cell: vec2f) -> f32 {
  let around = textureSampleLevel(airLight, airLinear, (cell + 0.5) / vec2f(air.x.w, air.y.w), 0.0).xy;
  let square = change * change;
  return square / (square + 0.03 + mix(0.5, 40.0, around.y) * around.x);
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
  let up = air.ground - world.y;
  var colour = behind.rgb * (1.0 + 5.0 * thunder_flash());
  for (var k = 0u; k < THUNDER_STRIKES; k++) {
    let strike = air.things[2u + k];
    let top = length(vec2f(world.x - strike.x, up - strike.y) * vec2f(1.0, 1.6));
    colour += vec3f(0.42, 0.42, 0.75) * behind.a * thunder_light(strike.w) * (0.05 + 0.9 * exp(-3.2 * top));
  }
  let cell = air_cell(world);
  let state = air_at(cell);
  colour += THUNDER_FRONT *
    (0.85 * thunder_front(max(state.x, 0.0), cell) + 0.05 * thunder_front(max(state.y, 0.0), cell));
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}

// The bolts. One grows down for a moment; then the main channel burns with its strokes while the branches go out, and what
// runs inside the cloud lights it piece by piece. Each glows again where the sound that arrives now left it.
fn thunder_bolts(world: vec2f, cell: vec2f, pixels: f32) -> vec3f {
  // Nothing has struck yet.
  if (max(max(air.things[2].z, air.things[3].z), max(air.things[4].z, air.things[5].z)) <= -air.things[0].w) {
    return vec3f(0.0);
  }
  let low = vec2i(floor(cell));
  let part = fract(cell);
  var far: array<u32, 4>;
  var lit: array<u32, 4>;
  for (var c = 0; c < 4; c++) {
    far[c] = u32(thunder_word(4u, low + vec2i(c & 1, c >> 1)));
    lit[c] = u32(thunder_word(5u, low + vec2i(c & 1, c >> 1)));
  }
  let metres = air.things[0].y;
  var light = vec3f(0.0);
  for (var k = 0u; k < THUNDER_STRIKES; k++) {
    let strike = air.things[2u + k];
    let grown = 1.0 + strike.z / air.things[0].w;
    if (grown <= 0.0) {
      continue;
    }
    var off = 0.0;
    var least = 63u;
    var bits = 0u;
    for (var c = 0; c < 4; c++) {
      let code = (far[c] >> (6u * k)) & 63u;
      let near = f32(min(code, 62u)) / 62.0;
      let weight = select(1.0 - part, part, vec2<bool>((c & 1) == 1, c > 1));
      off += weight.x * weight.y * 60.0 * near * near;
      if (code < least) {
        least = code;
        bits = (lit[c] >> (6u * k)) & 63u;
      }
    }
    if (least == 63u) {
      continue;
    }
    let level = bits >> 3u;
    let when = f32(bits & 7u) / 8.0;
    let inside = level < 3u;
    let main = level == 7u;
    let own = select(select(0.3 + 0.16 * f32(level - 3u), 1.0, main), 0.35 + 0.3 * f32(level), inside);
    let age = strike.z - select(0.0, 0.8 * when, inside);
    let width = max(3.2 * own, 0.8 / pixels);
    var core = exp(-off * off / (width * width));
    if (inside && core > 0.01) {
      // Billows hide it here and there.
      core *= 1.0 - 0.75 * smoothstep(0.35, 0.65, air_octaves(vec2f(8.0 * world.x + 3.0, 15.0 * world.y)));
    }
    let near = 1.0 - off / 60.0;
    let halo = near * near * near;
    var burning = 0.0;
    if (strike.z < 0.0) {
      // The tips are the brightest.
      burning = select(0.0, 0.25 + 0.9 * exp(-6.0 * (grown - when)), when <= grown && !inside);
    } else if (main) {
      burning = 6.0 * strike.w + 0.1 * exp(-0.1 * strike.z);
    } else if (age >= 0.0) {
      burning = own * (4.0 * exp(-select(9.0, 6.0, inside) * age) + 0.05 * exp(-0.3 * age));
    }
    light += vec3f(0.8, 0.8, 1.0) * core * burning + vec3f(0.35, 0.33, 0.9) * halo * 0.15 * min(burning, 6.0);
    if (age > 0.0) {
      let heard = (length(world - air.things[1].xy) - air.things[0].x * age) * metres;
      light += THUNDER_HEARD * exp(-heard * heard / 900.0) * own * (3.2 * core + 0.55 * halo);
    }
  }
  return light;
}

@fragment
fn thunder_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  let flash = thunder_flash();
  let metres = air.things[0].y;
  let pixels = 1.0 / (dot_ * metres); // in a metre
  var colour = textureSampleLevel(airBackdrop, airLinear, pixel.xy / view.transform1.yz, 0.0).rgb;
  let cell = air_cell(world);
  let inside = all(cell > vec2f(1.0)) && cell.x < air.x.w - 2.0;
  let state = select(vec4f(0.0, 0.0, (world.y - air.ground) * metres, 0.0), air_smooth(airState, cell), vec4<bool>(inside && cell.y < air.y.w - 2.0));

  if (inside) {
    colour += thunder_bolts(world, cell, pixels);
  }

  // The land as it stands, and as a shade where the thunder still runs over what was moved away.
  let land = smoothstep(-0.6, 0.6, state.z * pixels);
  let gone = smoothstep(0.02, 0.12, -state.w) * (1.0 - land);
  colour = mix(colour, vec3f(0.05, 0.08, 0.13), 0.55 * gone);
  let up = (air.ground - world.y) * metres;
  let grain = air_octaves(vec2f(70.0 * world.x, 110.0 * world.y));
  var rock = mix(vec3f(0.012, 0.016, 0.018), vec3f(0.028, 0.034, 0.05), smoothstep(0.0, 500.0, up)) * (0.55 + 0.9 * grain);
  let edge = exp(-max(state.z, 0.0) / 9.0);
  for (var k = 2u; k < 2u + THUNDER_STRIKES; k++) {
    let towards = 0.5 + 0.5 * clamp((air.things[k].x - world.x) * 4.0, -1.0, 1.0);
    rock += vec3f(0.2, 0.21, 0.36) * thunder_light(air.things[k].w) * (0.18 + edge * (0.4 + 0.6 * towards)) * (0.5 + grain);
  }
  rock += vec3f(0.02, 0.028, 0.045) * edge;
  // Where the front has just hit, the slope lights up.
  let hit = thunder_front(max(state.y, 0.0), cell);
  rock += THUNDER_FRONT * hit * exp(-max(state.z, 0.0) / 14.0) * 1.5;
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
    let loud = thunder_seen(max(door, 0.0)) * select(1.0, 0.0, k == 1 && moved);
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
