// The gas as dots on the ways that its flow takes them (fields/petrol-flow.wgsl). How deep behind the cut each is, is drawn.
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
  if (p.x < STORED.x + STORED.y && p.y < STORED.z && BOOST > 0u) {
    // Anywhere across the half that is left of the tank.
    // (The Wankel's turbo is seen with the tank's top close by: there its domes' narrowing counts.)
    let dome = f32(WANKEL) * max(0.0, abs(p.y - STORED.z + 2.75 * STORED.y) / STORED.y - 2.3) / 0.45;
    return vec3f(p + hung(), -0.9 * chance * sqrt(max(0.0, STORED.y * STORED.y * (1.0 - dome * dome) - pow(p.x - STORED.x, 2.0))) - 0.004);
  }
  // The Wankel's as deep as its housing; a turbo's narrow ways are not.
  if (WANKEL) { return vec3f(p, -(WK_HALF - 0.05) * chance * select(1.0, 0.45, BOOST > 0u && !wk_inside(p)) - 0.004); }
  let below = ROOF - BALL + sqrt(max(0.0, BALL * BALL - p.x * p.x)) - p.y;
  let round_ = sqrt(max(0.0, HALF * HALF - p.x * p.x)) * step(abs(p.x), HALF);
  return vec3f(p + vec2f(0.0, engine.rim), -0.95 * chance * mix(0.13, round_, smoothstep(0.02, 0.16, below)) - 0.004);
}
fn drawn_at(p: vec3f) -> vec2f { let q = shown_at(UNIT * p); return q.xy / q.w * 0.5 * eye.middle.zw; }
/** A ribbon along the dot's way, round at its head; only one in four has a long one. */
@vertex fn grain_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) k: u32) -> Grain {
  let d = dots[k];
  if (d.state == 0u) { return Grain(vec4f(0.0, 0.0, 2.0, 1.0), vec2f(0.0), 0.0, vec4f(0.0)); }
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
    color = vec4f(select(AIR * 0.9, spent, d.state == 2u), 0.7);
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
