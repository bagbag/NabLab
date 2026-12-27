// After field-air.wgsl: the air before a radar. Waves that run away from the antenna are blue, those that run back to it
// orange; both with weak ones raised, or no echo would show beside the pulse that made it.
// air.words.x is the first word of the solver's planes for the picture (fields/grid-radar.wgsl): the outgoing part, the
// returning part and the depth in metal.
// things[0]: the row's middle, a wave's length and the number of emitters. things[1]: the grid's middle and half sizes.

const RADAR_OUT = vec3f(0.24, 0.56, 1.0);
const RADAR_BACK = vec3f(1.0, 0.5, 0.12);

@fragment
fn radar_gather(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let at = vec2u(pixel.xy);
  let n = u32(air.x.w) * u32(air.y.w);
  let word = air.words.x + at.y * u32(air.x.w) + at.x;
  return vec4f(airWords[word], airWords[word + n], clamp(airWords[word + 2u * n] * length(air.x.xy), -8.0, 8.0), 1.0);
}

@fragment
fn radar_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  let row = air.things[0];
  let field = air.things[1];
  let away = world - row.xy;
  let far = length(away) / row.z;
  let inside = vec2f(1.0) - smoothstep(field.zw - 2.0 * row.z, field.zw, abs(world - field.xy));
  let share = inside.x * inside.y;

  var colour = vec3f(0.0035, 0.0065, 0.012);
  // Rings every ten waves, over the half that the antenna looks at.
  let ring = abs(fract(far / 10.0 + 0.5) - 0.5) * 10.0 * row.z;
  colour += vec3f(0.018, 0.034, 0.047) * share * air_cover(ring - 0.6 * dot_, dot_) * step(1.0, far) * smoothstep(-0.5, 0.5, -away.y / row.z);

  let cell = air_cell(world);
  let parts = air_smooth(airState, cell).xy * share;
  let power = parts * parts;
  let high = sqrt(power.x + power.y);
  let crest = select(1.0, 0.0, select(parts.x, parts.y, power.y > power.x) < 0.0);
  let light = 1.6 * pow(high, 0.62) * (0.55 + 0.45 * crest);
  colour += light * mix(RADAR_OUT, RADAR_BACK, smoothstep(0.2, 0.8, power.y / (power.x + power.y + 1e-12)));

  // Metal: lit along its edge.
  let depth = textureSampleLevel(airState, airLinear, (cell + 0.5) / vec2f(air.x.w, air.y.w), 0.0).z;
  let cells = 0.7 * dot_ * length(air.x.xy);
  let metal = mix(vec3f(0.62, 0.7, 0.78), vec3f(0.2, 0.25, 0.31), smoothstep(0.4, 2.5, depth));
  colour = mix(colour, metal, share * smoothstep(-cells, cells, depth));

  // The emitters.
  let along = away.x / (0.5 * row.z) + 0.5 * (row.w - 1.0);
  let nearest = clamp(round(along), 0.0, row.w - 1.0);
  let to = length(vec2f((along - nearest) * 0.5 * row.z, away.y));
  colour = mix(colour, vec3f(0.95, 0.97, 1.0), air_cover(to - 0.13 * row.z, dot_));
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
