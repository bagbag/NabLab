// What the locomotive is made of, and the light of its fire: fields/solid-light.wgsl knows the materials that any machine has.
const EMBERS = vec3f(1.0, 0.33, 0.070);
/** How bright the fire burns now, and how it flickers. */
fn blaze() -> f32 {
  let t = view.time;
  return smoothstep(450.0, 1200.0, machine.fire) * (0.90 + 0.10 * sin(t * 9.0) * sin(t * 5.3 + 1.0) + 0.05 * sin(t * 23.0)) * (1.0 - 0.9 * machine.plug);
}
/** What the fire throws on a face: inside its box, out through the sawn side, through its door and under its grate. */
fn firelight(q: vec3f, n: vec3f) -> vec3f {
  var light = vec3f(0.0);
  if (q.z < 0.03 && q.x > 2.72 && q.x < 4.62) {
    if (q.y > 1.30 && q.y < 2.70 && q.z > -0.56) {
      let to = vec3f(3.65, 1.45, -0.25) - q;
      let far = length(to);
      light += vec3f(1.0, 0.40, 0.11) * 2.6 * (0.22 + 0.78 * max(dot(n, to) / far, 0.0)) / (0.45 + far * far);
    } else if (q.y > 0.8 && q.y <= 1.32 && q.z > -0.53) {
      light += EMBERS * vec3f(1.0, 0.7, 0.5) * 0.9 * (0.4 + 0.6 * max(0.0, n.y));
    }
  }
  if (q.z > 0.02) {
    for (var k = 0; k < 3; k++) {
      let to = vec3f(3.1 + 0.55 * f32(k), 1.85, 0.0) - q;
      let d2 = dot(to, to);
      light += EMBERS * vec3f(1.0, 1.1, 1.2) * 1.3 * max(0.0, dot(n, to)) * q.z / (d2 * (0.12 + d2));
    }
  }
  if (q.x < 2.60 && q.z < 0.2) {
    let to = vec3f(2.72, 1.97, -0.08) - q;
    let d2 = dot(to, to);
    let out = (2.72 - q.x) / sqrt(d2);
    light += EMBERS * vec3f(1.0, 1.15, 1.3) * 5.0 * (0.20 * out + pow(out, 7.0)) * max(0.0, 0.15 + 0.85 * dot(n, to) / sqrt(d2)) / (0.16 + d2);
  }
  if (q.y < 0.3) {
    // Between the rails under the ash pan.
    let to = vec3f(3.7, 0.86, 0.0) - q;
    let d2 = dot(to, to);
    light += EMBERS * 0.55 * max(0.0, dot(n, to)) * to.y / (d2 * (0.3 + d2)) * (0.4 + 0.6 * machine.damper);
  }
  return light * blaze();
}
/** What a part is made of. `q` is its place on the engine, `own` in the piece itself. */
fn look_of(word: u32, own: vec3f, q: vec3f, n: vec3f) -> Look {
  if ((word & 255u) == OF_BED) {
    // It covers much of the picture and needs none of the marks below.
    let at = vec2f(own.x, own.z * 1.12);
    let stones = material(BALLAST, at, dpdx(at), dpdy(at));
    return Look(vec3f(0.150, 0.130, 0.112) * stones.color * (0.35 + 0.95 * stones.height), 0.0, 0.95, normalize(n + vec3f(stones.normal.x, 0.0, stones.normal.y)), vec3f(0.0));
  }
  let s = touch_at(own, n, f32((word >> 16u) & 255u) / 255.0, smoothstep(1.25, 0.1, q.y));
  switch word & 255u {
    case OF_PAINTED: {
      // Inside the cab light paint over a dark dado, so that its fittings show.
      if (q.x > 0.95 && q.x < 2.56 && q.y > 1.30 && q.y < 3.62 && q.z < -0.03 && q.z > -1.36 && n.z > -0.2) {
        return enamel(s, mix(vec3f(0.040, 0.066, 0.052), vec3f(0.40, 0.36, 0.265), smoothstep(2.245, 2.255, q.y)));
      }
      return enamel(s, vec3f(0.0135, 0.0225, 0.0205));
    }
    case OF_COACH: { return enamel(s, vec3f(0.018, 0.034, 0.031)); }
    case OF_RED: { return enamel(s, vec3f(0.36, 0.028, 0.017)); }
    case OF_STEEL: { return steel(s); }
    case OF_FORGED: { return forged(s); }
    case OF_CAST: { return cast_iron(s); }
    case OF_BRASS: { return brass(s); }
    case OF_COPPER: { return copper(s, select(0.25, 1.0, q.x > 2.7 && q.x < 4.7 && q.y > 1.2)); }
    case OF_RUSTY: { return rusty(s); }
    case OF_WOOD: {
      // The poles by the line are weathered, and their grain stands upright.
      if (((word >> 8u) & 255u) == BY_POLES) { return Look(vec3f(0.105, 0.080, 0.060) * (0.7 + 0.5 * noise3(own * vec3f(60.0, 1.5, 60.0))), 0.0, 0.9, n, vec3f(0.0)); }
      return wood(s, vec3f(0.215, 0.120, 0.062), vec3f(0.105, 0.055, 0.030), 0.0);
    }
    case OF_SLEEPER: { return wood(s, vec3f(0.140, 0.108, 0.082), vec3f(0.066, 0.048, 0.036), 1.0); }
    case OF_SAWN: { return sawn(s, vec3f(0.270, 0.030, 0.021)); }
    case OF_SAWN_COPPER: { return Look(vec3f(0.95, 0.50, 0.33), 1.0, 0.36 + 0.05 * s.fine, n, vec3f(0.0)); }
    case OF_SAWN_BRASS: { return Look(vec3f(0.94, 0.72, 0.36), 1.0, 0.36 + 0.05 * s.fine, n, vec3f(0.0)); }
    case OF_SOOTY: {
      let c = mix(vec3f(0.020, 0.020, 0.021) * (0.7 + 0.7 * s.broad), vec3f(0.085, 0.050, 0.034), 0.35 * smoothstep(0.55, 0.85, s.broad * 0.6 + s.small * 0.4));
      return Look(c, 0.0, 0.62 + 0.25 * s.small, dented(s, 0.0010 * s.small + 0.0004 * s.fine), vec3f(0.0));
    }
    case OF_SCALED: {
      // Boiler plate where water stands on it: rust under a crust of lime.
      let crust = smoothstep(0.34, 0.66, 0.55 * s.broad + 0.45 * s.small);
      return Look(mix(vec3f(0.115, 0.066, 0.046), vec3f(0.30, 0.265, 0.225), crust), 0.0, 0.75, dented(s, 0.0014 * crust + 0.0004 * s.fine), vec3f(0.0));
    }
    case OF_BRICK: {
      let c = mix(vec3f(0.30, 0.17, 0.10), vec3f(0.15, 0.075, 0.045), s.small) * (0.75 + 0.5 * s.chance);
      return Look(c, 0.0, 0.92, dented(s, 0.0018 * s.small), EMBERS * 0.12 * blaze() * (0.5 + s.small));
    }
    case OF_COAL: {
      return Look(vec3f(0.0085, 0.0085, 0.0100) * (0.6 + 0.9 * s.chance), 0.0, 0.16 + 0.42 * smoothstep(0.35, 0.7, s.broad * 0.5 + s.chance * 0.5), dented(s, 0.0022 * s.small), vec3f(0.0));
    }
    case OF_EMBER: {
      let top = grate(q.x) + 0.13 + 0.0022 * (machine.bed + machine.fresh);
      let deep_ = clamp((top - q.y) / 0.16, 0.0, 1.0);
      let fresh_ = step(s.chance, 0.10 + 0.08 * machine.fresh) * smoothstep(0.5, 0.1, deep_);
      // Hot in its cracks and below, a grey bloom of ash where air has got at it.
      let ash = smoothstep(0.34, 0.60, 0.6 * s.small + 0.4 * s.broad);
      let t = machine.fire - 20.0 + 300.0 * (s.chance - 0.5) + 170.0 * deep_ - 420.0 * ash * (1.0 - 0.6 * deep_) - 650.0 * fresh_;
      // What has fallen through the grate is out.
      let out_ = smoothstep(-0.05, 0.02, q.y - grate(q.x));
      let hot = out_ * light_of(glow(t)) * smoothstep(420.0, 1000.0, t) * mix(0.35, 1.35, smoothstep(900.0, 1450.0, t));
      return Look(mix(vec3f(0.012), vec3f(0.095, 0.080, 0.070), 0.5 * ash), 0.0, 0.85, dented(s, 0.003 * s.small), hot * (1.0 - 0.95 * machine.plug));
    }
    case OF_DIAL: {
      var c = vec3f(0.74, 0.72, 0.66);
      if (n.z > 0.9 && q.y > 3.0) {
        // Its marks, a stroke for each bar.
        let p = q.xy - vec2f(2.44, 3.30);
        let far = length(p);
        let a = (3.93 - atan2(p.y, p.x)) / 4.71 * 16.0;
        let turn_ = select(a, a - 21.35, a > 18.0);
        let stroke = abs(fract(turn_ + 0.5) - 0.5) * 4.71 / 16.0 * far;
        if (turn_ > -0.3 && turn_ < 16.3 && far > 0.052 && far < 0.068) { c = mix(c, vec3f(0.02), smoothstep(0.0022, 0.0010, stroke)); }
      }
      return Look(c, 0.0, 0.25, n, vec3f(0.0));
    }
    case OF_GLASS: { return Look(vec3f(0.30, 0.36, 0.36), 0.0, 0.06, n, vec3f(0.0)); }
    case OF_TREAD: {
      let r = length(own.xy);
      let polished = clamp(smoothstep(0.03, 0.0, abs(r - 0.59)) + smoothstep(0.03, 0.0, abs(r - 0.475)), 0.0, 1.0);
      return Look(mix(vec3f(0.150, 0.125, 0.105), vec3f(0.60, 0.59, 0.57), polished), 0.9, 0.55 - 0.25 * polished + 0.08 * s.fine, n, vec3f(0.0));
    }
    case OF_STONE: { return Look(mix(vec3f(0.165, 0.148, 0.130), vec3f(0.085, 0.068, 0.055), s.chance) * (0.65 + 0.7 * s.small), 0.0, 0.92, dented(s, 0.0030 * s.small), vec3f(0.0)); }
    case OF_RAIL: {
      let head = smoothstep(-0.006, -0.002, own.y);
      let c = mix(mix(vec3f(0.105, 0.056, 0.036), vec3f(0.066, 0.042, 0.032), s.small), vec3f(0.66, 0.65, 0.63), head);
      return Look(c, mix(0.1, 1.0, head), mix(0.82, 0.16 + 0.10 * noise3(own * vec3f(1.5, 1.0, 400.0)), head), n, vec3f(0.0));
    }
    case OF_SAND: { return Look(vec3f(0.50, 0.38, 0.23) * (0.75 + 0.5 * s.fine), 0.0, 0.95, dented(s, 0.003 * s.small), vec3f(0.0)); }
    case OF_LAMP: { return Look(vec3f(0.55, 0.53, 0.47), 0.0, 0.08, n, vec3f(0.55, 0.42, 0.24)); }
    case OF_PANE: { return Look(vec3f(0.012, 0.014, 0.015), 0.0, 0.05, n, vec3f(0.0)); }
    default: { return Look(vec3f(0.03), 0.3, 0.5, n, vec3f(0.0)); }
  }
}
/** In the temperature view what is measured shines in the scale's colors, and all else steps back. */
fn heated(look: Look, stuff: u32, group: u32, q: vec3f) -> Look {
  var t = 0.0;
  if (q.z > 0.70 && q.x > select(7.04, 6.90, q.y > 0.86) && q.x < 8.13 && q.y > 0.29 && q.y < 1.19 && (group == BY_FIXED || group == BY_CROSSES)) {
    t = metal_heat(column(q.x));
    if (group == BY_CROSSES) { t = select(0.0, 0.5 * (film[COLUMNS + 1].x + film[COLUMNS + 2].x), abs(q.x - piston_mid()) < 0.06); }
  } else if (group == BY_FIXED && stuff != OF_BRICK && q.x > BACK - 0.05 && q.x < TUBE_B + 0.03 && q.y > 1.27 && shell_of(q.xy) < 0.03) {
    t = machine.boiler_celsius;
  }
  let grey = vec3f(0.075, 0.085, 0.095) + 0.30 * dot(look.color, vec3f(0.30, 0.55, 0.15));
  if (t <= 0.0) { return Look(grey, 0.3 * look.metal, max(look.rough, 0.4), look.n, 0.2 * look.glows); }
  let c = light_of(by_heat(t));
  return Look(0.4 * c, 0.0, 0.6, look.n, 0.7 * c);
}
@fragment fn solid_fragment(in: Seen) -> @location(0) vec4f {
  let way = normalize(in.world - eye.at.xyz);
  var n = normalize(in.n);
  if (dot(n, way) > 0.0) { n = -n; }
  // Deep in the engine and under it little sky is left.
  let q = in.q;
  let inner = select(1.0, 0.42 + 0.58 * smoothstep(-1.1, 0.05, q.z), q.y > 1.3 && q.x > 0.3 && q.x < 10.1);
  let under_ = mix(1.0, 0.30, smoothstep(1.2, 0.9, q.y) * smoothstep(0.75, 0.2, abs(q.z)) * step(-11.0, q.x) * step(q.x, 10.6));
  var look = look_of(in.word, in.own, q, n);
  let group = (in.word >> 8u) & 255u;
  if (view.heat > 0.0 && group != BY_TRACK && group != BY_POLES) { look = heated(look, in.word & 255u, group, q); }
  let c = lit(look, in.world, way, firelight(q, n) * (1.0 - 0.8 * view.heat), inner * under_);
  return vec4f(exposed(hazed(c, in.world)), 1.0);
}
