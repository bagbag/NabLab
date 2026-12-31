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
fn chamber_gas(p: vec3f, k: u32, along_: f32) -> vec4f {
  let span = field[1u + 3u * k];
  let hot = field[2u + 3u * k].x;
  let dense = field[2u + 3u * k].y;
  let burning = span.y > span.x;
  var inside = 0.0;
  var front_ = 0.0;
  // Fronts so far along the chamber, ragged; one that has reached the leading end shows no more.
  if (burning) {
    let ragged = 0.05 * wrinkles(p * 1.4);
    let low = select(-1.0, span.x + ragged, span.x > 0.01);
    let high = select(2.0, span.y - ragged, span.y < 0.99);
    inside = smoothstep(-0.012, 0.012, min(along_ - low, high - along_));
    front_ = exp(-pow(min(abs(along_ - low), abs(along_ - high)) / 0.014, 2.0));
  }
  let shines = 0.06 + smoothstep(1100.0, 2500.0, hot);
  // Once the fire is out, what it left goes on glowing as hot as it is.
  let warm = select(field[3u + 3u * k].y * smoothstep(900.0, 2000.0, hot), inside * shines, burning);
  var light = FRONT_BLUE * 9.0 * front_;
  if (warm > 0.0) { light += BURNT_WARM * 1.5 * warm * (0.6 + 0.8 * soft3(p * 9.0 + vec3f(0.0, engine.time, 0.0))); }
  // What has not burnt is a haze, the denser the more it is pressed together.
  let haze = vec3f(0.016, 0.050, 0.056) * min(dense, 12.0) * (1.0 - inside);
  return vec4f(light * 2.6 + haze, 1.2 * warm + 0.05 * min(dense, 12.0) * (1.0 - inside));
}
/** One cell of the mean over a turn (fields/wankel-mean.wgsl). */
fn mean_cell(at: vec2u) -> vec4f {
  let i = WK_MAP_AT + 2u * (at.y * WK_MAP + at.x);
  return vec4f(field[i], field[i + 1u]);
}
/** Too fast for single strokes: the mean of what the run's cycle has at this place. */
fn mean_gas(p: vec2f) -> vec4f {
  // Nothing in the pockets of the rotor as it is drawn.
  if (!wk_inside(p) || wk_rotor(p, field[0].x) < 0.0) { return vec4f(0.0); }
  let at = clamp((p / WK_MAP_WIDE + 0.5) * f32(WK_MAP) - 0.5, vec2f(0.0), vec2f(f32(WK_MAP) - 1.001));
  let low = vec2u(at);
  let f = fract(at);
  let sum = mix(mix(mean_cell(low), mean_cell(low + vec2u(1u, 0u)), f.x), mix(mean_cell(low + vec2u(0u, 1u)), mean_cell(low + 1u), f.x), f.y);
  if (sum.w <= 0.0) { return vec4f(0.0); }
  let g = sum.xyz / sum.w;
  let light = BURNT_WARM * 1.5 * g.x + FRONT_BLUE * 1.2 * g.y + vec3f(0.016, 0.050, 0.056) * g.z * 2.0;
  return vec4f(light, 1.2 * g.x + 0.1 * g.z);
}
@fragment fn chambers_fragment(in: Glass) -> @location(0) vec4f {
  let at = in_picture(in.at).xy;
  let way = sight(at);
  let start = eye.at.xyz;
  let far = min(far_at(vec2i(at)), (-WK_HALF - start.z) / way.z);
  let near = max((0.0 - start.z) / way.z, 0.0);
  // The spark at the plug, on the right of the bore, as a flame there is still small.
  var spark = 0.0;
  for (var k = 0u; k < 3u; k++) {
    let span = field[1u + 3u * k];
    spark = max(spark, select(0.0, 1.0 - (span.y - span.x) / 0.08, span.y > span.x && span.y - span.x < 0.08));
  }
  // Most of the rectangle is rotor and housing: nothing to add there.
  if (far <= near && spark <= 0.0 && field[0].y <= 0.5) { discard; }
  var light = vec3f(0.0);
  var clear = 1.0;
  if (field[0].y > 0.5) {
    if (far <= near) { discard; }
    let g = mean_gas((start + way * ((-0.5 * WK_HALF - start.z) / way.z)).xy);
    let long = (far - near) * length(way);
    light = g.xyz * long * 2.6;
    clear = exp(-g.w * long);
    return vec4f(pow(exposed(light), vec3f(2.2)), 1.0 - clear);
  }
  if (far > near) {
    // Where the way enters and leaves the gas, as the rotor sees it: between the two, the chamber and the distance to the
    // rotor go almost straight, so they are worked out at the ends alone.
    let a = field[0].x;
    let enters = (start + way * near).xy;
    let leaves = (start + way * far).xy;
    let middle = wk_chamber((start + way * (0.5 * (near + far))).xy, a);
    if (middle.x >= 0.0) {
      let k = u32(middle.x);
      let along_ = vec2f(wk_along(wk_local(enters, a), middle.x), wk_along(wk_local(leaves, a), middle.x));
      let off = vec2f(wk_rotor(enters, a), wk_rotor(leaves, a));
      // Fine steps only for a flame: without one the gas is near even along the way, and without a glow even more so.
      let span = field[1u + 3u * k];
      let glows = field[3u + 3u * k].y > 0.0 && field[2u + 3u * k].x > 900.0;
      let steps = select(select(2, 4, glows), 12, span.y > span.x);
      let each = (far - near) / f32(steps);
      let shake = fract(52.9829189 * fract(dot(floor(in.at.xy), vec2f(0.06711056, 0.00583715))));
      for (var i = 0; i < steps; i++) {
        let share = (f32(i) + shake) / f32(steps);
        if (mix(off.x, off.y, share) < 0.004) { continue; }
        let g = chamber_gas(start + way * (near + each * (f32(i) + shake)), k, mix(along_.x, along_.y, share));
        let long = each * length(way);
        light += clear * g.xyz * long;
        clear *= exp(-g.w * long);
      }
    }
  }
  let p = start + way * near;
  let gap = length(p.xy - vec2f(WK_REACH[0] - 0.02, 0.0));
  light += spark * vec3f(0.55, 0.62, 1.0) * (6.0 * exp(-gap * 40.0) + 0.5 * exp(-gap * 8.0));
  return vec4f(pow(exposed(light), vec3f(2.2)), 1.0 - clear);
}
