// The Wankel's three chambers, looked through along the way of sight (fields/petrol-flame.wgsl has the colors). Where
// each burns and how hot its gas is come from the model, in `field`: the shaft's angle, and for each chamber the flame's
// two ends, the heat of what has burnt and the gas's density, its pressure and the share that has burnt. The fronts'
// wrinkles are drawn.
@vertex fn chambers_vertex(@builtin(vertex_index) i: u32) -> Glass {
  var low = vec2f(1e9);
  var high = vec2f(-1e9);
  for (var k = 0u; k < 8u; k++) {
    let p = shown_at(vec3f(select(-1.0, 1.0, (k & 1u) == 1u) * 1.25, select(-1.25, 1.25, (k & 2u) == 2u), select(-WK_HALF, 0.02, (k & 4u) == 4u)));
    low = min(low, p.xy / p.w);
    high = max(high, p.xy / p.w);
  }
  return Glass(vec4f(select(low.x, high.x, (i & 1u) == 1u), select(low.y, high.y, i > 1u), 0.5, 1.0));
}
/** Light a dm sends out, and what of the light behind it a dm keeps back. */
fn chamber_gas(p: vec3f) -> vec4f {
  let a = field[0].x;
  let at = wk_chamber(p.xy, a);
  if (at.x < 0.0 || wk_rotor(p.xy, a) < 0.004) { return vec4f(0.0); }
  let k = u32(at.x);
  let span = field[1u + 3u * k];
  let hot = field[2u + 3u * k].x;
  let dense = field[2u + 3u * k].y;
  let burning = span.y > span.x;
  // Fronts so far along the chamber, ragged; one that has reached the leading end shows no more.
  let ragged = 0.05 * wrinkles(p * 1.4);
  let low = select(-1.0, span.x + ragged, span.x > 0.01);
  let high = select(2.0, span.y - ragged, span.y < 0.99);
  let inside = select(0.0, smoothstep(-0.012, 0.012, min(at.y - low, high - at.y)), burning);
  let front_ = select(0.0, exp(-pow(min(abs(at.y - low), abs(at.y - high)) / 0.014, 2.0)), burning);
  let clouds = 0.6 + 0.8 * soft3(p * 9.0 + vec3f(0.0, engine.time, 0.0));
  let shines = 0.06 + smoothstep(1100.0, 2500.0, hot);
  // Once the fire is out, what it left goes on glowing as hot as it is.
  let warm = select(field[3u + 3u * k].y * smoothstep(900.0, 2000.0, hot), inside * shines, burning);
  let light = FRONT_BLUE * 9.0 * front_ + BURNT_WARM * 1.5 * warm * clouds;
  // What has not burnt is a haze, the denser the more it is pressed together.
  let haze = vec3f(0.016, 0.050, 0.056) * min(dense, 12.0) * (1.0 - inside);
  return vec4f(light * 2.6 + haze, 1.2 * warm + 0.05 * min(dense, 12.0) * (1.0 - inside));
}
/** Too fast for single strokes. But every place of the housing sees the same stroke each time a chamber passes it, so it
 * shows the mean of what the run's cycle has there: over the shaft's turn, whichever chamber is at it then. */
fn mean_gas(p: vec2f) -> vec4f {
  var light = vec3f(0.0);
  var keeps = 0.0;
  var seen = 0.0;
  // Nothing in the pockets of the rotor as it is drawn.
  if (wk_rotor(p, field[0].x) < 0.0) { return vec4f(0.0); }
  for (var i = 0; i < 48; i++) {
    let a = (f32(i) + 0.5) * 6.2831853 / 48.0;
    let at = wk_chamber(p, a);
    if (at.x < 0.0 || wk_rotor(p, a) < 0.004) { continue; }
    // Where in its cycle that chamber then is; the table has 36 angles of it.
    let where_ = fract((a / 6.2831853 + at.x) / 3.0) * 36.0;
    let low = u32(where_) % 36u;
    let next = (low + 1u) % 36u;
    let span = field[10u + 3u * low];
    let gas = mix(field[11u + 3u * low], field[11u + 3u * next], fract(where_));
    let share = mix(field[12u + 3u * low], field[12u + 3u * next], fract(where_)).y;
    let fire = f32(span.y > span.x && span.y < 0.999 && at.y >= span.x && at.y <= span.y);
    let warm = max(fire, share) * smoothstep(900.0, 2400.0, gas.x);
    let fresh = min(gas.y, 12.0) * (1.0 - share);
    light += BURNT_WARM * 1.5 * warm + FRONT_BLUE * 1.2 * fire + vec3f(0.016, 0.050, 0.056) * fresh * 2.0;
    keeps += 1.2 * warm + 0.1 * fresh;
    seen += 1.0;
  }
  return vec4f(light, keeps) / max(seen, 1.0);
}
@fragment fn chambers_fragment(in: Glass) -> @location(0) vec4f {
  let at = in_picture(in.at).xy;
  let way = sight(at);
  let start = eye.at.xyz;
  let far = min(far_at(vec2i(at)), (-WK_HALF - start.z) / way.z);
  let near = max((0.0 - start.z) / way.z, 0.0);
  var light = vec3f(0.0);
  var clear = 1.0;
  if (field[0].y > 0.5) {
    if (far > near) {
      let g = mean_gas((start + way * ((-0.5 * WK_HALF - start.z) / way.z)).xy);
      let long = (far - near) * length(way);
      light = g.xyz * long * 2.6;
      clear = exp(-g.w * long);
    }
    return vec4f(pow(exposed(light), vec3f(2.2)), 1.0 - clear);
  }
  if (far > near) {
    let each = (far - near) / 16.0;
    let shake = fract(52.9829189 * fract(dot(floor(in.at.xy), vec2f(0.06711056, 0.00583715))));
    for (var k = 0; k < 16; k++) {
      let g = chamber_gas(start + way * (near + each * (f32(k) + shake)));
      let long = each * length(way);
      light += clear * g.xyz * long;
      clear *= exp(-g.w * long);
    }
  }
  // The spark at the plug, on the right of the bore, as a flame there is still small.
  var spark = 0.0;
  for (var k = 0u; k < 3u; k++) {
    let span = field[1u + 3u * k];
    spark = max(spark, select(0.0, 1.0 - (span.y - span.x) / 0.08, span.y > span.x && span.y - span.x < 0.08));
  }
  let p = start + way * near;
  let gap = length(p.xy - vec2f(WK_REACH[0] - 0.02, 0.0));
  light += spark * vec3f(0.55, 0.62, 1.0) * (6.0 * exp(-gap * 40.0) + 0.5 * exp(-gap * 8.0));
  return vec4f(pow(exposed(light), vec3f(2.2)), 1.0 - clear);
}
