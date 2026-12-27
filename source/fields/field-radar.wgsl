// After field-air.wgsl: the air before a radar. Waves that run away from the antenna are blue, those that run back to it
// orange; both with weak ones raised, or no echo would show beside the pulse that made it.
// air.words.x is the first word of the solver's planes for the picture (fields/grid-radar.wgsl): the outgoing part, the
// returning part, the depth in metal and how fast a skin swallows waves.
// things[0]: the row's middle, a wave's length and the number of emitters. things[1]: the grid's middle and half sizes.
// things[2].y: the antennas of a Van Atta row, whose middle and way from one to the next are things[3].
// things[2].x: 1 while pulses follow each other fast. The waves then run too fast to follow, so only how
// high they are is drawn, and as they thin out on their way, the farther the more they are raised.

const RADAR_OUT = vec3f(0.24, 0.56, 1.0);
const RADAR_BACK = vec3f(1.0, 0.5, 0.12);

@fragment
fn radar_gather(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let at = vec2u(pixel.xy);
  let n = u32(air.x.w) * u32(air.y.w);
  let word = air.words.x + at.y * u32(air.x.w) + at.x;
  return vec4f(airWords[word], airWords[word + n], clamp(airWords[word + 2u * n] * length(air.x.xy), -8.0, 8.0), min(airWords[word + 3u * n], 1.0));
}

@fragment
fn radar_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  let row = air.things[0];
  let field = air.things[1];
  let away = world - row.xy;
  let far = length(away) / row.z;
  // The waves go on past the picture; they fade out before its sides and its top.
  let side = smoothstep(vec2f(0.0), vec2f(10.0, 12.0) * row.z, field.zw - abs(world - field.xy));
  let low = field.xy.y + field.w - world.y;
  let share = side.x * select(side.y, smoothstep(0.0, 2.0 * row.z, low), world.y > field.xy.y);

  var colour = vec3f(0.0035, 0.0065, 0.012);
  // Rings every ten waves, over the half that the antenna looks at.
  let ring = abs(fract(far / 10.0 + 0.5) - 0.5) * 10.0 * row.z;
  colour += vec3f(0.018, 0.034, 0.047) * share * air_cover(ring - 0.6 * dot_, dot_) * step(1.0, far) * smoothstep(-0.5, 0.5, -away.y / row.z) *
    (1.0 - smoothstep(50.5, 55.0, far));

  let cell = air_cell(world);
  let parts = air_smooth(airState, cell).xy * share;
  var power = parts * parts;
  let sweeps = air.things[2].x > 0.0;
  if (sweeps) {
    // A quarter wave on, the wave is where its slope was here.
    let on = air_smooth(airState, air_cell(world + away / max(length(away), 1e-6) * 0.25 * row.z)).xy * share;
    power += on * on;
  }
  let high = sqrt(power.x + power.y) * select(1.0, sqrt(1.0 + far / 12.0), sweeps);
  let crest = select(1.0, select(0.0, 0.2, sweeps), select(parts.x, parts.y, power.y > power.x) < 0.0);
  let light = 1.6 * pow(high, 0.62) * (0.55 + 0.45 * crest) * select(1.0, 0.8, sweeps);
  colour += light * mix(RADAR_OUT, RADAR_BACK, smoothstep(0.2, 0.8, power.y / (power.x + power.y + 1e-12)));

  // Metal: lit along its edge.
  let matter = textureSampleLevel(airState, airLinear, (cell + 0.5) / vec2f(air.x.w, air.y.w), 0.0);
  let depth = matter.z;
  // A skin that swallows waves, dull violet, through which they still show.
  colour = mix(colour, vec3f(0.075, 0.045, 0.12), 0.75 * smoothstep(0.0, 0.5, matter.w));
  let cells = 0.7 * dot_ * length(air.x.xy);
  let metal = mix(vec3f(0.62, 0.7, 0.78), vec3f(0.2, 0.25, 0.31), smoothstep(0.4, 2.5, depth));
  colour = mix(colour, metal, smoothstep(-cells, cells, depth));

  // The emitters.
  let along = away.x / (0.5 * row.z) + 0.5 * (row.w - 1.0);
  let nearest = clamp(round(along), 0.0, row.w - 1.0);
  let to = length(vec2f((along - nearest) * 0.5 * row.z, away.y));
  colour = mix(colour, vec3f(0.95, 0.97, 1.0), air_cover(to - 0.13 * row.z, dot_));

  // A Van Atta row: its antennas, and behind them the cable from each to the one that mirrors it.
  let count = air.things[2].y;
  if (count > 0.0) {
    let on = air.things[3];
    let pitch = length(on.zw);
    let from_ = (world - on.xy) / pitch;
    let place = vec2f(dot(from_, on.zw), from_.x * on.w - from_.y * on.z) / pitch; // y behind it
    let behind = 1.3; // where the bar ends
    let round_ = length(vec2f(place.x, max(place.y - behind, 0.0)));
    let ring_ = clamp(floor(round_) + 0.5, 0.5, 0.5 * count - 0.5);
    let cable = air_cover(abs(round_ - ring_) * pitch - 0.7 * dot_, dot_) * step(behind, place.y);
    colour = mix(colour, vec3f(0.42, 0.33, 0.14), cable);
    let k = clamp(round(place.x + 0.5 * (count - 1.0)), 0.0, count - 1.0) - 0.5 * (count - 1.0);
    colour = mix(colour, vec3f(1.0, 0.86, 0.5), air_cover(length(place - vec2f(k, 0.0)) * pitch - 0.13 * row.z, dot_));
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
