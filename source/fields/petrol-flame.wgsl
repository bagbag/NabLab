// The gas in the chamber, looked through along the way of sight. The flame's ball and what is burnt come from the model;
// its wrinkles and its colors are drawn: a thin blue front, behind it the paler warm glow of hot gas, and a white-blue flash
// where the rest ignites by itself.
struct Glass { @builtin(position) at: vec4f }
const ROOM = 0.30;
@vertex fn flame_vertex(@builtin(vertex_index) i: u32) -> Glass {
  var low = vec2f(1e9);
  var high = vec2f(-1e9);
  for (var k = 0u; k < 8u; k++) {
    let p = shown_at(UNIT * vec3f(select(-1.0, 1.0, (k & 1u) == 1u) * (HALF + ROOM), select(engine.crown - 0.12 - ROOM, engine.rim + ROOF + ROOM, (k & 2u) == 2u), select(-HALF, 0.02, (k & 4u) == 4u)));
    low = min(low, p.xy / p.w);
    high = max(high, p.xy / p.w);
  }
  return Glass(vec4f(select(low.x, high.x, (i & 1u) == 1u), select(low.y, high.y, i > 1u), 0.5, 1.0));
}
fn wrinkles(p: vec3f) -> f32 {
  let q = p / engine.fine;
  let t = engine.time * 0.7;
  return 0.55 * soft3(q + vec3f(0.0, 0.0, t)) + 0.30 * soft3(q * 2.1 + 5.0) + 0.15 * soft3(q * 4.4 + 11.0) - 0.5;
}
fn field_at(p: vec3f) -> vec2f {
  let at = vec2f((p.x / HALF * 0.5 + 0.5) * 64.0, -p.z / HALF * 32.0) - 0.5;
  let i = clamp(vec2i(floor(at)), vec2i(0), vec2i(62, 30));
  let f = clamp(at - vec2f(i), vec2f(0.0), vec2f(1.0));
  let k = i.y * 64 + i.x;
  return mix(mix(field[k], field[k + 1], f.x), mix(field[k + 64], field[k + 65], f.x), f.y);
}
/** The diesel's six jets and their fire. How far they fly, how much is still liquid, how much has burnt and how much soot
 * there is come from the model; drawn are how they curl, pile up at the bowl's wall and spread. */
fn jets_at(p: vec3f) -> vec4f {
  let q = p - vec3f(0.0, engine.rim + NOZZLE, 0.0);
  let r = length(q.xz);
  // Each sixth of the way round looks like the next. The gas turns with the crank and bends the jets a little.
  let turned = atan2(q.z, q.x) / 1.0471976 - 0.5 * r;
  let round_ = (turned - round(turned)) * 1.0471976;
  let own = vec3f(r * cos(round_), q.y, r * sin(round_));
  let s = own.x * JET.x + own.y * JET.y;
  let off = length(own - s * vec3f(JET, 0.0));
  let wall = 0.945 * BOWL_ACROSS;
  // The eddies ride with the jets, and each jet has its own; once it burns they rise with what fills the bowl.
  let rides = select(vec3f((s - 0.7 * engine.reach) * 24.0 + 13.0 * round(turned), own.yz * 24.0), (p - vec3f(0.0, 0.25 * engine.done, 0.0)) * 24.0, engine.done > 0.02);
  let curls = smoothstep(0.28, 0.72, 0.6 * soft3(rides) + 0.4 * soft3(rides * 2.3 + 7.0));
  let wide = 0.007 + max(s, 0.0) * engine.widens * (0.6 + 0.7 * curls);
  let flies = step(0.0, s) * smoothstep(engine.reach, engine.reach - 0.03, s) * smoothstep(wall + 0.03, wall - 0.01, s);
  let jet = flies * exp(-1.6 * off * off / wide / wide);
  // What has reached the wall rolls up there and fills the bowl; as it burns it rises out of it.
  let beyond = clamp((engine.reach - wall) / wall, 0.0, 1.0);
  let reaches = mix(0.05, 0.15, beyond) + 0.34 * engine.done;
  let roll = distance(vec2f(r, q.y), vec2f(0.20, -0.085 + 0.05 * engine.done)) / reaches;
  let pile = beyond * smoothstep(1.0, 0.35, roll + 0.9 * (curls - 0.5));
  let lit = step(0.0005, engine.done);
  // It lights some way out, where enough air has come in, and burns on the outside of the jets.
  // The less still burns, the fewer flames are left.
  let rare = mix(0.62, 0.22, 1.0 - exp(-0.8 * engine.rate));
  let fire = lit * max(jet * engine.liquid * smoothstep(0.07, 0.13, s) * smoothstep(0.15, 0.9, off / wide), pile * smoothstep(0.0, 0.05, engine.done) * smoothstep(rare, rare + 0.22, curls));
  // Mixed before it lit, fuel burns blue; what must wait for air makes soot, and that shines yellow.
  let early = smoothstep(0.22, 0.03, engine.done);
  // Its soot hides what is behind it: one sees the flames' skin, bright where they get air and dull orange between.
  let hot = smoothstep(0.30, 0.72, 0.65 * soft3(rides * 0.45 + 3.0) + 0.35 * curls);
  let veils = 34.0 * fire * engine.burning * (1.0 - 0.93 * early);
  var light = veils * mix(vec3f(0.085, 0.018, 0.002), vec3f(1.25, 0.56, 0.12), pow(hot, 1.6)) + engine.burning * fire * early * FRONT_BLUE * 9.0;
  light += engine.burning * lit * BURNT_WARM * 0.45 * (0.5 + curls);
  // The vapour is a faint haze; the drops are drawn as such (fields/petrol-flow.wgsl).
  let haze = (jet * engine.liquid + 0.35 * pile * (1.0 - engine.done)) * (1.0 - lit);
  light += haze * vec3f(3.2, 3.3, 2.4);
  // Cooled soot is smoke.
  let smoke = min(9.0, 9.0 * engine.soot) * (0.5 + curls) * smoothstep(1500.0, 1100.0, engine.heat) * smoothstep(0.0, 0.2, engine.done);
  return vec4f(light, 6.0 * haze + veils + smoke);
}
/** The liquid fuel of the six jets while the nozzle sprays, too thin for the steps through the gas: each begins as thin
 * as its hole and widens as it flies. Of the line of sight from `from_` along `way`, gives its color and how much of what
 * is behind it it hides. Darker than the fire and glinting, so that it reads as wet; how wide, the eddies on it and the
 * colors are drawn. */
fn liquid_at(from_: vec3f, way: vec3f, far: f32) -> vec4f {
  var color = vec3f(0.0);
  var clear = 1.0;
  let nozzle = vec3f(0.0, engine.rim + NOZZLE, 0.0);
  let reach = min(engine.tips, 0.945 * BOWL_ACROSS);
  let apart = from_ - nozzle;
  let a = dot(way, way);
  for (var k = 0; k < 6; k++) {
    // Where the line of sight and the jet's axis pass each other closest; the turning gas bends the jet as it does its fire.
    var s = 0.5 * reach;
    var axis = vec3f(0.0);
    var t = 0.0;
    for (var pass_ = 0; pass_ < 2; pass_++) {
      let round_ = (f32(k) + 0.5 * JET.x * s) * 1.0471976;
      axis = vec3f(JET.x * cos(round_), JET.y, JET.x * sin(round_));
      let b = dot(way, axis);
      t = (b * dot(axis, apart) - dot(way, apart)) / max(a - b * b, 1e-4);
      s = clamp(dot(axis, apart) + b * t, 0.0, reach);
    }
    if (t < 0.0 || t > far || s <= 0.0) { continue; }
    let at = from_ + way * t;
    let off = distance(at, nozzle + axis * s);
    let ripple = soft3(vec3f(s * 55.0 - engine.time * 40.0, f32(k) * 9.0, off * 90.0));
    let wide = 0.0022 + s * engine.widens * (0.20 + 0.16 * ripple);
    // Behind the cut the burning gas lies before it.
    let deep = 1.0 - 0.5 * saturate(-at.z / (0.5 * HALF));
    let hides = smoothstep(1.25 * wide, 0.55 * wide, off) * smoothstep(reach, 0.7 * reach, s) * deep * clear;
    let glint = smoothstep(0.62, 0.82, soft3(vec3f(s * 120.0 - engine.time * 90.0, off * 220.0, f32(k) * 3.0)));
    color += hides * mix(vec3f(0.10, 0.028, 0.001), vec3f(0.95, 0.55, 0.10), glint);
    clear -= hides;
  }
  return vec4f(color, 1.0 - clear);
}
/** Light a dm sends out, and what of the light behind it a dm keeps back. */
fn gas_at(p: vec3f, way: vec3f) -> vec4f {
  if (DIESEL) { return jets_at(p); }
  let plug = vec3f(0.0, engine.rim + ROOF - 0.03, 0.0);
  let far = distance(p, plug);
  let grown = min(1.0, engine.radius / 0.12);
  let d = far - engine.radius + 0.55 * engine.fine * wrinkles(p) * grown;
  let behind = smoothstep(0.006, -0.012, d);
  // A sheet so thin shines where it is seen along itself.
  let edge = 1.0 - abs(dot(way, (p - plug) / max(far, 1e-4)));
  let front_ = exp(-pow(d / 0.011, 2.0)) * engine.runs * (0.10 + 0.90 * edge * edge);
  let clouds = 0.6 + 0.8 * soft3(p * 9.0 + vec3f(0.0, engine.time, 0.0));
  var light = FRONT_BLUE * 17.0 * front_ + BURNT_WARM * 0.95 * behind * clouds + vec3f(0.30, 0.50, 1.0) * 0.9 * behind * exp(d / 0.04) * (0.2 + 0.8 * edge);
  if (engine.knocks > 0.0) {
    let f = field_at(p);
    let own = max(0.0, f.y - behind);
    light = mix(light, vec3f(0.50, 0.60, 1.0) * max(0.6, 4.0 + 0.10 * f.x), smoothstep(0.1, 0.7, own));
    light *= clamp(1.0 + 0.025 * f.x, 0.25, 3.0);
  }
  // What has not burnt is a haze, the denser the more it is pressed together.
  let haze = vec3f(0.016, 0.050, 0.056) * engine.dense * engine.fresh * (1.0 - behind);
  return vec4f(light * engine.burning * 2.6 + haze, (0.35 + 1.1 * behind) * engine.burning + 0.05 * engine.dense * engine.fresh);
}
@fragment fn flame_fragment(in: Glass) -> @location(0) vec4f {
  let at = in_picture(in.at).xy;
  let way = sight(at);
  // In head units from here on; the metal's depth is the picture's.
  let start = eye.at.xyz / UNIT;
  // From the cut on, as far as the next metal.
  let far = min(far_at(vec2i(at)) / UNIT, (-HALF - start.z) / way.z);
  let near = max((0.0 - start.z) / way.z, 0.0);
  var light = vec3f(0.0);
  var clear = 1.0;
  let top = engine.rim + ROOF - BALL;
  if (far > near && (!DIESEL || engine.fuel > 0.0)) {
    let each = (far - near) / 40.0;
    let shake = fract(52.9829189 * fract(dot(floor(in.at.xy), vec2f(0.06711056, 0.00583715))));
    for (var k = 0; k < 40; k++) {
      let p = start + way * (near + each * (f32(k) + shake));
      if (length(p.xz) < HALF && p.y > engine.crown - bowl_at(length(p.xz)) && length(p - vec3f(0.0, top, 0.0)) < BALL) {
        let g = gas_at(p, normalize(way));
        let long = each * length(way);
        light += clear * g.xyz * long;
        clear *= exp(-g.w * long);
      }
    }
  }
  // A little of it spreads in the eye.
  let p = start + way * near;
  let off = length(max(abs(vec2f(p.x, p.y - 0.5 * (engine.crown + engine.rim + ROOF))) - vec2f(min(engine.radius, HALF) * 0.8, 0.02), vec2f(0.0)));
  light += engine.burning * mix(BURNT_WARM, FRONT_BLUE, 0.35) * 0.10 * exp(-off * 11.0) * smoothstep(ROOM, 0.05, off);
  let gap = length(p.xy - vec2f(0.0, engine.rim + ROOF - 0.03));
  light += engine.spark * vec3f(0.55, 0.62, 1.0) * (6.0 * exp(-gap * 90.0) + 0.5 * exp(-gap * 16.0));
  var shown = pow(exposed(light), vec3f(2.2));
  if (DIESEL && engine.tips > 0.0) {
    let jets = liquid_at(start, way, far);
    shown = shown * (1.0 - jets.a) + jets.rgb;
    clear *= 1.0 - jets.a;
  }
  return vec4f(shown, 1.0 - clear);
}

// ---- The gas as dots on the ways that its flow takes them (fields/petrol-flow.wgsl). How deep behind the cut each is, is drawn.
struct Grain { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) far: f32, @location(2) color: vec4f }
/** Hot gas from dull red to pale orange; cool gas is as pale as air. */
fn glow_at(heat: f32) -> vec3f { return mix(vec3f(0.46, 0.54, 0.60), mix(vec3f(0.62, 0.24, 0.12), vec3f(1.8, 0.86, 0.34), smoothstep(700.0, 2100.0, heat)), smoothstep(400.0, 750.0, heat)); }
const AIR = vec3f(0.34, 0.74, 1.0);
/** Air with petrol in it. */
const MIXTURE = vec3f(0.62, 1.0, 0.36);
const SMOKE = vec3f(0.16, 0.14, 0.12);
const PETROL_DROP = vec3f(1.9, 1.5, 0.35);
// An injector's drops lie on each other along the jet: less bright each, so that the fuel keeps its colour.
const PETROL_SPRAY = vec3f(0.95, 0.66, 0.06);
const DIESEL_SPRAY = vec3f(0.8, 0.32, 0.012);
/** A dot's place in head units. */
fn placed(p: vec2f, chance: f32) -> vec3f {
  // The two-stroke's places are the world's own.
  if (HOT_BULB) { return vec3f(p, -0.55 * chance - 0.004); }
  if (WANKEL) { return vec3f(p, -(WK_HALF - 0.05) * chance - 0.004); }
  let below = ROOF - BALL + sqrt(max(0.0, BALL * BALL - p.x * p.x)) - p.y;
  let round_ = sqrt(max(0.0, HALF * HALF - p.x * p.x)) * step(abs(p.x), HALF);
  return vec3f(p + vec2f(0.0, engine.rim), -0.95 * chance * mix(0.13, round_, smoothstep(0.02, 0.16, below)) - 0.004);
}
fn drawn_at(p: vec3f) -> vec2f { let q = shown_at(UNIT * p); return q.xy / q.w * 0.5 * eye.middle.zw; }
/** A ribbon along the dot's way, round at its head; only one in four has a long one. */
/** The exhaust beyond here goes into a turbine, not along the grid's pipe: its header's own dots show it. */
fn past_turbine(at: vec2f) -> bool { return engine.boost == 1.0 && at.x > TURBINE_FROM; }
@vertex fn grain_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) k: u32) -> Grain {
  let d = dots[k];
  if (d.state == 0u || past_turbine(d.at)) { return Grain(vec4f(0.0, 0.0, 2.0, 1.0), vec2f(0.0), 0.0, vec4f(0.0)); }
  let chance = hash(vec2f(f32(k), 2.0));
  let drop = d.state >= 3u;
  let n = corner / 2u;
  let last = select(3u, TRAIL, k % 4u == 0u || drop);
  // Place 0 is the round end before the dot, 1 the dot itself.
  let i = min(max(n, 1u) - 1u, last);
  let deep = select(chance, 0.35 * chance, drop);
  let own = placed(select(d.at, d.trail[max(i, 1u) - 1u], i > 0u), deep);
  let next = placed(select(d.trail[min(i, TRAIL - 1u)], d.trail[max(i, 2u) - 2u], i == last), deep);
  let there = shown_at(UNIT * own);
  let far = dot(UNIT * own - eye.at.xyz, eye.ahead.xyz);
  let size = max(select(0.0062, 0.0075, drop) * select(UNIT, 2.6, HOT_BULB) * eye.right.w / far, 0.8 * eye.ahead.w);
  var along_ = drawn_at(own) - drawn_at(next);
  if (i == last) { along_ = -along_; }
  let long = length(along_);
  let ahead = select(vec2f(1.0, 0.0), along_ / max(long, 1e-4), long > 0.01);
  let side = f32(corner & 1u) * 2.0 - 1.0;
  let off = ahead * select(0.0, size, n == 0u) + vec2f(-ahead.y, ahead.x) * side * size;
  let place = vec4f(there.xy + off / (0.5 * eye.middle.zw) * there.w, there.zw);
  var color = vec4f(mix(AIR, select(MIXTURE, SMOKE, DIESEL), saturate(1.3 * d.petrol)) * 0.9, 0.62);
  if (in_cylinder(d.at)) { color.a /= 1.0 + 0.12 * engine.dense; }
  if (d.state == 2u) { color = vec4f(glow_at(d.heat), select(0.62, mix(0.7, 0.12, sqrt(engine.burning)), in_cylinder(d.at))); }
  if (DIESEL && d.state == 2u) { color = vec4f(mix(color.rgb, SMOKE, 0.75 * saturate(d.petrol)), color.a); }
  // In the two-stroke what has burnt is told from the air that comes after, hot or cooled: it is what gets swept out,
  // and the blue that leaves with it is air that was lost.
  if ((HOT_BULB || WANKEL) && !drop) {
    let spent = mix(vec3f(1.0, 0.56, 0.16), glow_at(d.heat), saturate((d.heat - 900.0) / 700.0));
    // As many of the dots at a place are burnt as the gas there is, by the share that the grid carries.
    let burnt_ = max(d.petrol, f32(HOT_BULB && d.state == 2u && d.heat > 1200.0)) > hash(vec2f(f32(k), 7.0));
    color = vec4f(select(AIR * 0.9, spent, burnt_), 0.7);
  }
  // An injector's drops in the head carry their age in `heat`, and their fading in `there`.
  let sprayed = drop && (DIRECT || DIESEL);
  if (drop) { color = vec4f(PETROL_DROP, 0.95 * smoothstep(0.0, 0.4, d.heat)); }
  if (sprayed) { color = vec4f(select(PETROL_SPRAY, DIESEL_SPRAY, DIESEL), 0.95); }
  // (The two-stroke's steady stream goes through its cylinder too; the drawn piston hides what is behind it.)
  if (!HOT_BULB && in_cylinder(d.at) && !sprayed) { color.a *= 1.0 - saturate(2.0 * engine.blur); }
  // Of a spray the drop itself shows, and faintly the way that it flew while the eye adds up.
  // Of the diesel's jets, drawn whole above, only single drops fly off the tips.
  color.a *= d.there * select(1.0 - f32(i) / f32(last), select(select(0.14, 0.0, DIESEL), 1.0, i == 0u), sprayed);
  // The two-stroke's exhaust goes on out of the picture: it fades before the grid ends.
  if (HOT_BULB && d.at.y > HB_HALF) { color.a *= 1.0 - smoothstep(2.0, HB_SINK, d.at.y) * f32(d.at.x < -3.0); }
  // What moves leaves its light along its way.
  let moved = distance(drawn_at(placed(d.at, deep)), drawn_at(placed(d.trail[last - 1u], deep)));
  color.a *= mix(1.0, 0.62, smoothstep(0.0, 12.0 * size, moved));
  return Grain(place, vec2f(select(0.0, 1.0, n == 0u), side), far, color);
}
/** Gas so hot that it shines, where it leaves the cylinder or burns in the pipe: each dot lights up the gas round it.
 * With a diesel's soot in it, it darkens what is behind. */
struct Shine { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) far: f32, @location(2) color: vec4f }
@vertex fn glow_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) k: u32) -> Shine {
  let d = dots[k];
  let bright = select(smoothstep(1050.0, 2300.0, d.heat), 0.0, in_cylinder(d.at));
  let smoke = select(0.0, saturate(d.petrol) * (1.0 - engine.burning), DIESEL);
  if (d.state != 2u || past_turbine(d.at) || max(bright, smoke) <= 0.01 || engine.blur > 0.0) { return Shine(vec4f(0.0, 0.0, 2.0, 1.0), vec2f(0.0), 0.0, vec4f(0.0)); }
  let own = placed(d.at, hash(vec2f(f32(k), 2.0)));
  let there = shown_at(UNIT * own);
  let far = dot(UNIT * own - eye.at.xyz, eye.ahead.xyz);
  let p = vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0;
  let place = vec4f(there.xy + p * 0.062 * UNIT * eye.right.w / far / (0.5 * eye.middle.zw) * there.w, there.zw);
  return Shine(place, p, far, vec4f(mix(vec3f(1.0, 0.36, 0.08), vec3f(1.0, 0.50, 0.19), smoothstep(1700.0, 2300.0, d.heat)) * bright * mix(0.1, 1.9, hash(vec2f(f32(k), 5.0))) * d.there, 0.42 * smoke * d.there));
}
@fragment fn glow_fragment(in: Shine) -> @location(0) vec4f {
  if (in.far > far_at(vec2i(in_picture(in.at).xy)) + 0.03) { discard; }
  let near = pow(max(0.0, 1.0 - dot(in.p, in.p)), 2.0);
  return vec4f(0.085 * in.color.rgb + vec3f(0.040, 0.034, 0.028) * in.color.a, in.color.a) * near;
}
fn in_cylinder(p: vec2f) -> bool {
  if (WANKEL) { return wk_inside(p); }
  if (HOT_BULB) { return abs(p.y) < HB_HALF && p.x > HB_HEAD && p.x < HB_EX + 0.8; }
  return abs(p.x) < HALF && distance(p, vec2f(0.0, ROOF - BALL)) < BALL;
}
@fragment fn grain_fragment(in: Grain) -> @location(0) vec4f {
  if (in.far > far_at(vec2i(in_picture(in.at).xy)) + 0.004) { discard; }
  let a = in.color.a * smoothstep(1.0, 0.3, length(in.p));
  return vec4f(pow(exposed(in.color.rgb), vec3f(2.2)) * a, 0.7 * a);
}

/** The generator's bulb over the finished picture: clear glass, the filament in it and the glow about it. */
struct Bulb { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) far: f32 }
/** How far the glow reaches, in bulbs' radii. */
const HALO = 3.5;
@vertex fn bulb_vertex(@builtin(vertex_index) corner: u32) -> Bulb {
  let there = shown_at(BULB_AT);
  let far = dot(BULB_AT - eye.at.xyz, eye.ahead.xyz);
  let p = (vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0) * HALO;
  return Bulb(vec4f(there.xy + p * BULB_R * eye.right.w / far / (0.5 * eye.middle.zw) * there.w, there.zw), p, far);
}
/** How far from the straight piece between two places. */
fn off_line(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let along_ = b - a;
  return length(p - a - along_ * saturate(dot(p - a, along_) / dot(along_, along_)));
}
@fragment fn bulb_fragment(in: Bulb) -> @location(0) vec4f {
  // What stands nearer hides it.
  if (in.far - 1.2 * BULB_R > far_at(vec2i(in_picture(in.at).xy))) { discard; }
  // The Wankel's hangs with its socket above.
  let p = in.p * vec2f(1.0, select(1.0, -1.0, WANKEL));
  let d = length(p);
  // Set: as an eye takes a bare filament, which is far brighter than the room: the faint one is lifted and the full one
  // held back, so that a flicker shows and a full bulb does not outshine the fire.
  let shine = filament();
  let glows = shine.rgb * shine.w / (shine.w + 0.05);
  var light = glows * 0.12 * exp(-1.4 * max(0.0, d - 0.7)) * smoothstep(HALO, 1.0, d);
  var cover = 0.0;
  // The globe and the neck down into its socket.
  let neck = p.y < -0.6 && p.y > -1.4 && abs(p.x) < mix(0.40, 0.66, saturate((p.y + 1.4) / 0.7));
  if (d < 1.0 || neck) {
    // Clear glass: the room shows in its rim and in a spot on its side toward the window.
    let rim = smoothstep(0.66, 1.0, min(d, 1.0)) * select(1.0, 0.35, neck && d >= 1.0);
    let glint = exp(-30.0 * dot(p - vec2f(-0.45, 0.45), p - vec2f(-0.45, 0.45))) + 0.35 * exp(-60.0 * dot(p - vec2f(0.55, -0.30), p - vec2f(0.55, -0.30)));
    light += vec3f(0.20, 0.22, 0.26) * rim * rim + vec3f(1.0, 0.86, 0.66) * 0.5 * glint + glows * 1.3 * exp(-1.8 * d * d);
    cover = 0.08 + 0.30 * rim * rim;
    // The filament in a zigzag on its two wires, up from the glass stem.
    var wire = 9.0;
    var hot = 9.0;
    for (var i = 0; i < 6; i++) {
      let x = -0.42 + 0.14 * f32(i);
      hot = min(hot, off_line(p, vec2f(x, select(0.02, 0.26, (i & 1) == 1)), vec2f(x + 0.14, select(0.26, 0.02, (i & 1) == 1))));
    }
    for (var side = -1.0; side <= 1.0; side += 2.0) {
      wire = min(wire, off_line(p, vec2f(side * 0.42, select(0.26, 0.02, side < 0.0)), vec2f(side * 0.10, -0.85)));
    }
    wire = min(wire, off_line(p, vec2f(0.0, -1.3), vec2f(0.0, -0.55)) - 0.09);
    let metal = smoothstep(0.05, 0.015, wire);
    let core = smoothstep(0.085, 0.025, hot);
    light = mix(light, vec3f(0.06, 0.055, 0.05) + glows * 0.5, metal * 0.85);
    light = mix(light, vec3f(0.09, 0.08, 0.07), core * 0.8) + glows * (6.0 * core + 1.2 * exp(-9.0 * hot));
    cover = max(cover, 0.85 * max(core, metal));
  }
  return vec4f(pow(exposed(light), vec3f(2.2)), cover);
}
