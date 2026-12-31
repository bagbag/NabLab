// The gas outside a boosted engine: dots that go along the ways from the mouth through compressor, tank and throttle, and
// from the header through the turbine to the silencer (model/petrol-boost-parts.ts), and those that a blower's rotors
// carry round. Only drawn: they are as far apart and as fast as is easy to follow.

fn way_long(which: u32) -> f32 {
  var long = 0.0;
  for (var k = WAY_AT[which] + 1u; k < WAY_AT[which + 1u]; k++) { long += distance(WAY[k].xyz, WAY[k - 1u].xyz); }
  return long;
}
/** A dot's place so many dm along the way `which`, and the way's radius there. */
fn way_at(which: u32, far: f32) -> vec4f {
  let first = WAY_AT[which];
  let to = WAY_AT[which + 1u];
  var left = far;
  for (var k = first + 1u; k < to; k++) {
    let part = distance(WAY[k].xyz, WAY[k - 1u].xyz);
    if (left <= part) { return mix(WAY[k - 1u], WAY[k], left / max(part, 1e-5)); }
    left -= part;
  }
  return WAY[to - 1u];
}

/** A dot in a pocket between a rotor and the casing, where the rotor takes it round from the one mouth to the other. */
fn carried(k: u32, chance: vec3f) -> vec4f {
  let upper = (k & 1u) == 1u;
  let lobe = BLOWER.w;
  // Too fast to see the rotors, the pockets are shown to go on as the gas does.
  let turned = select(engine.rotor, engine.gone_on * 2.0, engine.rotor_blurs > 0.5);
  let lies = select(-turned, turned + 1.5708, upper);
  // In the rotor's frame: the lobes lie along x, the pockets between them.
  let in_pocket = 0.45 + 2.24 * chance.x + 3.1416 * f32((k >> 1u) & 1u);
  let angle = lies + in_pocket;
  let skin = lobe * (0.62 + 0.38 * pow(cos(in_pocket), 2.0));
  let far = mix(skin, lobe + 0.006, chance.y);
  let shows = select(sin(angle) < 0.2, sin(angle) > -0.2, upper);
  let at = vec2f(BLOWER.x, BLOWER.y + select(-BLOWER.z, BLOWER.z, upper)) + far * vec2f(cos(angle), sin(angle));
  return vec4f(at, -BLOWER_DEEP * 0.6 * chance.z, f32(shows));
}

@vertex fn way_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) k: u32) -> Grain {
  let none = Grain(vec4f(0.0, 0.0, 2.0, 1.0), vec2f(0.0), 0.0, vec4f(0.0));
  let way = k / WAY_DOTS;
  let chance = vec3f(hash(vec2f(f32(k), 3.0)), hash(vec2f(f32(k), 4.0)), hash(vec2f(f32(k), 5.0)));
  var own: vec3f;
  if (way == 3u) {
    if (engine.boost < 1.5 || k % WAY_DOTS >= 160u) { return none; }
    let at = carried(k, chance);
    if (at.w < 0.5) { return none; }
    own = at.xyz;
  } else {
    let which = ((u32(engine.boost) - 1u) * 3u + way) * WAY_TURNS + k % WAY_TURNS;
    if (WAY_AT[which + 1u] == WAY_AT[which]) { return none; }
    let long = way_long(which);
    // As many as its length holds.
    if (f32(k % WAY_DOTS) >= long * WAY_DENSE) { return none; }
    let gone = select(select(engine.gone_out, engine.gone_on, way == 1u), engine.gone_in, way == 0u);
    let far = fract((gone + chance.x * long) / long) * long;
    let at = way_at(which, far);
    // Anywhere across the half that the cut leaves open: aside from the way, and into the depth, or for a way that
    // goes into the depth, aside and up.
    let step = way_at(which, min(far + 0.02, long)).xyz - way_at(which, max(far - 0.02, 0.0)).xyz;
    let along_ = step / max(length(step), 1e-5);
    let deep = abs(along_.z) > 0.8;
    let aside = normalize(select(vec3f(-along_.y, along_.x, 0.0), vec3f(1.0, 0.0, 0.0), deep));
    let other = select(vec3f(0.0, 0.0, -1.0), vec3f(0.0, 1.0, 0.0), deep);
    own = at.xyz + at.w * 0.8 * (aside * (2.0 * chance.y - 1.0) + other * chance.z);
  }
  // The ways were laid for the head where it began.
  own.y += (engine.rim - WAY_RIM) * UNIT;
  let there = shown_at(own);
  let far = dot(own - eye.at.xyz, eye.ahead.xyz);
  let size = max(0.01 * UNIT * eye.right.w / far, 0.8 * eye.ahead.w);
  let p = vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0;
  var color = vec4f(AIR * 0.9, 0.55);
  if (way == 2u) { color = vec4f(glow_at(engine.out_heat), 0.55); }
  return Grain(vec4f(there.xy + p * size / (0.5 * eye.middle.zw) * there.w, there.zw), p, far, color);
}
