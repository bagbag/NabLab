// The gas outside a boosted engine: dots that go along the ways from the mouth through compressor, tank and throttle, and
// from the header through the turbine to the silencer (model/petrol-boost-parts.ts), and those that a blower's rotors
// carry round. They go as fast as the flow of the pipe beside them in the grid and leave the same streaks; where in the
// pipe each one is, is drawn.

/** How many times as much gas a dm of this part of a way holds as a dm of its narrow pipe; set: at most four times. */
fn way_wide(which: u32, k: u32) -> f32 {
  let bore = select(WAY_BORE.x, WAY_BORE.y, which / WAY_TURNS % 3u == 2u);
  let wide = 0.5 * (WAY[k].w + WAY[k - 1u].w) / bore;
  return clamp(wide * wide, 1.0, 4.0);
}
/** The way's length in dm of its narrow pipe. */
fn way_long(which: u32) -> f32 {
  var long = 0.0;
  for (var k = WAY_AT[which] + 1u; k < WAY_AT[which + 1u]; k++) { long += way_wide(which, k) * distance(WAY[k].xyz, WAY[k - 1u].xyz); }
  return long;
}
/** A dot's place so far along the way `which`, and the way's radius there. */
fn way_at(which: u32, far: f32) -> vec4f {
  let first = WAY_AT[which];
  let to = WAY_AT[which + 1u];
  var left = far;
  for (var k = first + 1u; k < to; k++) {
    let part = way_wide(which, k) * distance(WAY[k].xyz, WAY[k - 1u].xyz);
    if (left <= part) { return mix(WAY[k - 1u], WAY[k], left / max(part, 1e-5)); }
    left -= part;
  }
  return WAY[to - 1u];
}
/** Where in the pipe a dot goes, off the middle of its way: anywhere across the half that the cut leaves open, aside
 * from the way and into the depth, or for a way that goes into the depth, aside and up; as a share of the radius. */
fn spread(which: u32, far: f32, long: f32, chance: vec3f) -> vec3f {
  let step = way_at(which, min(far + 0.02, long)).xyz - way_at(which, max(far - 0.02, 0.0)).xyz;
  let along_ = step / max(length(step), 1e-5);
  let deep = abs(along_.z) > 0.8;
  let aside = normalize(select(vec3f(-along_.y, along_.x, 0.0), vec3f(1.0, 0.0, 0.0), deep));
  let other = select(vec3f(0.0, 0.0, -1.0), vec3f(0.0, 1.0, 0.0), deep);
  return 0.8 * (aside * (2.0 * chance.y - 1.0) + other * chance.z);
}

/** A dot in a pocket between a rotor and the casing, where the rotor takes it round from the one mouth to the other. */
fn carried(k: u32, chance: vec3f) -> vec4f {
  let upper = (k & 1u) == 1u;
  let lobe = BLOWER.w;
  // Too fast to see the rotors, the pockets are shown to go on as the gas does.
  let turned = select(engine.rotor, engine.time * 6.0, engine.rotor_blurs > 0.5);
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

/** A ribbon along the dot's way, round at its head, as the grid's dots have it (grain_vertex). */
@vertex fn way_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) k: u32) -> Grain {
  let none = Grain(vec4f(0.0, 0.0, 2.0, 1.0), vec2f(0.0), 0.0, vec4f(0.0));
  let way = k / WAY_DOTS;
  let chance = vec3f(hash(vec2f(f32(k), 3.0)), hash(vec2f(f32(k), 4.0)), hash(vec2f(f32(k), 5.0)));
  let n = corner / 2u;
  let last = select(3u, TRAIL, (k / WAY_TURNS) % 4u == 0u);
  // Place 0 is the round end before the dot, 1 the dot itself.
  let i = min(max(n, 1u) - 1u, last);
  var own: vec3f;
  var next: vec3f;
  if (way == 3u) {
    if (engine.boost < 1.5 || k % WAY_DOTS >= 160u) { return none; }
    let at = carried(k, chance);
    if (at.w < 0.5) { return none; }
    own = at.xyz;
    next = at.xyz;
  } else {
    let which = ((u32(engine.boost) - 1u) * 3u + way) * WAY_TURNS + k % WAY_TURNS;
    if (WAY_AT[which + 1u] == WAY_AT[which]) { return none; }
    let long = way_long(which);
    // As many as it holds.
    if (f32(k % WAY_DOTS) >= long * WAY_DENSE) { return none; }
    let gone = select(select(engine.gone_out, engine.gone_on, way == 1u), engine.gone_in, way == 0u);
    let mark = select(select(engine.mark_out, engine.mark_on, way == 1u), engine.mark_in, way == 0u);
    let far = fract((gone + chance.x * long) / long) * long;
    // The trail ends where the way does; a header's starts in the pipe before it, where the grid's dots leave off.
    let back = select(0.0, -long, way == 2u);
    let here = clamp(far - mark * f32(i - min(i, 1u)), back, long);
    let there_ = clamp(far - mark * f32(select(i, i - min(i, 2u), i == last)), back, long);
    // Where the dot is says on which side of the pipe its whole trail runs, or it would kink at each corner of the way.
    let side_ = spread(which, far, long, chance);
    let one = way_at(which, here);
    let two = way_at(which, there_);
    own = one.xyz + one.w * side_;
    next = two.xyz + two.w * side_;
  }
  // The ways were laid for the head where it began.
  let rises = vec3f(0.0, (engine.rim - WAY_RIM) * UNIT, 0.0);
  own += rises;
  next += rises;
  let there = shown_at(own);
  let far = dot(own - eye.at.xyz, eye.ahead.xyz);
  let size = max(0.0062 * UNIT * eye.right.w / far, 0.8 * eye.ahead.w);
  let seen = shown_at(next);
  var along_ = (there.xy / there.w - seen.xy / seen.w) * 0.5 * eye.middle.zw;
  if (i == last) { along_ = -along_; }
  let long = length(along_);
  let ahead = select(vec2f(1.0, 0.0), along_ / max(long, 1e-4), long > 0.01);
  let side = f32(corner & 1u) * 2.0 - 1.0;
  // A carried dot has no trail: round at both ends.
  let ends = select(select(0.0, size, n == 0u), select(-size, size, n == 0u), way == 3u && n != 1u);
  let off = ahead * ends + vec2f(-ahead.y, ahead.x) * side * size;
  var color = vec4f(AIR * 0.9, 0.62);
  if (way == 2u) { color = vec4f(glow_at(engine.out_heat), 0.62); }
  if (way != 3u) { color.a *= 1.0 - f32(i) / f32(last); }
  return Grain(vec4f(there.xy + off / (0.5 * eye.middle.zw) * there.w, there.zw), vec2f(select(0.0, 1.0, n == 0u || (way == 3u && n != 1u)), side), far, color);
}

/** What the blades' edges of a wheel sweep, too fast to be seen: see-through, with faint bands round the shaft. */
@vertex fn veil_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) band: u32) -> Grain {
  if (engine.boost != 1.0 || engine.turbo_blurs < 0.5) { return Grain(vec4f(0.0, 0.0, 2.0, 1.0), vec2f(0.0), 0.0, vec4f(0.0)); }
  let driven = band >= 8u;
  let edge = band % 8u + (corner & 1u);
  let t = f32(edge) / 8.0;
  let wide = select(WHEELS.y, WHEELS.w, driven);
  let at = select(WHEELS.x - 0.52 * wide + 0.64 * wide * t * t * t, WHEELS.z + 0.55 * wide - 0.75 * wide * t, driven);
  let out = wide * select(0.74 + 0.26 * t * t, 0.72 + 0.28 * t, driven);
  let round_ = 6.2832 * f32(corner >> 1u) / 64.0;
  let way = vec3f(0.0, cos(round_), sin(round_));
  let own = vec3f(at, SHAFT + (engine.rim - WAY_RIM) * UNIT, 0.0) + out * way;
  let toward = normalize(eye.at.xyz - own);
  let metal = select(vec3f(0.80, 0.82, 0.85), vec3f(0.42, 0.33, 0.24), driven);
  let lit = 0.25 + 0.75 * pow(max(0.0, dot(way, toward)), 3.0);
  let banded = 0.16 + 0.2 * hash(vec2f(f32(edge), f32(driven)));
  return Grain(shown_at(own), vec2f(0.0), dot(own - eye.at.xyz, eye.ahead.xyz), vec4f(metal * lit, banded));
}
