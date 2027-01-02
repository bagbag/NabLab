// The gas itself, looked through along the way of sight, in every engine the same. Haze: as thick as it is dense in the run,
// as deep as the drawn metal leaves room for it, blue for air or brown for what has burnt. Fire: what the fire has had shines
// by the run's heat, and where it burns just now there is its front; both where the flow has carried them
// (fields/petrol-flow.wgsl). Drawn are the colors, how much a density hides, and the clouds and wrinkles of the fire.
@group(0) @binding(4) var<storage, read> gas: array<vec4f>;
fn gas_at(i: u32) -> f32 { return gas[i / 4u][i % 4u]; }
struct Haze { @builtin(position) at: vec4f }
/** What is added to a place of the head's frame for its place in the picture, in head units. */
fn hung() -> vec2f { return vec2f(0.0, select(engine.rim, 0.0, HOT_BULB || WANKEL)); }
@vertex fn haze_vertex(@builtin(vertex_index) i: u32) -> Haze {
  let g = GAS;
  var low = vec2f(1e9);
  var high = vec2f(-1e9);
  for (var k = 0u; k < 8u; k++) {
    let p = g.low + hung() + vec2f(f32(k & 1u), f32((k >> 1u) & 1u)) * vec2f(g.size) * g.cell;
    let q = shown_at(UNIT * vec3f(p, select(0.0, -GAS_DEEP, k > 3u)));
    low = min(low, q.xy / q.w);
    high = max(high, q.xy / q.w);
  }
  return Haze(vec4f(select(low.x, high.x, (i & 1u) == 1u), select(low.y, high.y, i > 1u), 0.5, 1.0));
}
const AIR_HAZE = vec3f(0.045, 0.150, 0.200);
const BURNT_HAZE = vec3f(0.170, 0.095, 0.045);
fn field_at(p: vec3f) -> vec2f {
  let at = vec2f((p.x / HALF * 0.5 + 0.5) * 64.0, -p.z / HALF * 32.0) - 0.5;
  let i = clamp(vec2i(floor(at)), vec2i(0), vec2i(62, 30));
  let f = clamp(at - vec2f(i), vec2f(0.0), vec2f(1.0));
  let k = i.y * 64 + i.x;
  return mix(mix(field[k], field[k + 1], f.x), mix(field[k + 64], field[k + 65], f.x), f.y);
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

/** What the cells round a place that have any gas say of it: its density, its burnt share and a diesel's soot,
 * and how it shines and burns. */
struct Here { dense: f32, burnt: f32, petrol: f32, shines: f32, burns: f32 }
fn gas_here(g: GasGrid, p: vec2f) -> Here {
  let cells = (p - g.low) / g.cell;
  if (any(cells < vec2f(0.0)) || any(cells > vec2f(g.size))) { return Here(); }
  let at = clamp(cells - 0.5, vec2f(0.0), vec2f(g.size) - 1.001);
  let low = vec2u(at);
  let f = fract(at);
  var seen = vec4f(0.0);
  var petrol = 0.0;
  var all_ = 0.0;
  for (var k = 0u; k < 4u; k++) {
    let c = low + vec2u(k & 1u, k >> 1u);
    let i = c.y * g.size.x + c.x;
    let own = gas[g.seen / 4u + i];
    // (One sees through the Wankel's rotor where it has holes, and there is no gas behind them.)
    var free = own.w > 0.0;
    if (WANKEL && free) { free = gas_at(g.room + i) > 0.0; }
    let w = select(1.0 - f.x, f.x, (k & 1u) == 1u) * select(1.0 - f.y, f.y, k > 1u) * f32(free);
    seen += w * own;
    if (DIESEL) { petrol += w * gas_at(g.petrol + i); }
    all_ += w;
  }
  seen /= max(all_, 1e-3);
  return Here(seen.w, seen.z, petrol / max(all_, 1e-3), seen.x, seen.y);
}
const VAPOR_HAZE = vec3f(0.42, 0.27, 0.045);
/** Fuel that meets its air only as it burns makes soot, and that shines yellow; mixed before, it burns blue and leaves clear
 * gas with a fainter glow. */
const SOOTY = DIESEL || HOT_BULB;
/** How fast the gas is seen to go at a place. */
fn goes_at(p: vec2f) -> vec2f {
  let at = clamp((p - GAS.low) / GAS.cell - 0.5, vec2f(0.0), vec2f(GAS.size) - 1.001);
  let low = vec2u(at);
  let f = fract(at);
  let i = GAS.trails + low.y * GAS.size.x + low.x;
  let up = GAS.size.x;
  var v = vec2f(0.0);
  for (var k = 0u; k < 2u; k++) {
    let a = i + k * GAS.size.x * GAS.size.y;
    v[k] = mix(mix(gas_at(a), gas_at(a + 1u), f.x), mix(gas_at(a + up), gas_at(a + up + 1u), f.x), f.y);
  }
  return v;
}
/** 0 to 1: the lumps and threads of soot in a fire, which the gas takes along. Two patterns take turns, each drawn out by the
 * flow for `LASTS` s and new while it is not seen. */
const LASTS = 0.4;
fn soot_at(p: vec3f) -> f32 {
  let v = goes_at(p.xy - hung());
  let way = v * min(1.0, 2.0 * GAS_DEEP / max(length(v), 1e-4));
  var sum = 0.0;
  for (var k = 0; k < 2; k++) {
    let turn = engine.time / LASTS + 0.5 * f32(k);
    let t = fract(turn);
    let q = (p - vec3f(way * (t - 0.5) * LASTS, 0.0)) * 9.0 / GAS_DEEP + vec3f(7.3, 3.1, 5.7) * (floor(turn) % 16.0) + 2.5 * f32(k);
    let lumps = 0.50 * soft3(q) + 0.30 * soft3(q * 2.3) + 0.20 * soft3(q * 5.1);
    sum += (1.0 - abs(2.0 * t - 1.0)) * lumps;
  }
  return smoothstep(0.30, 0.68, sum);
}
/** Light that as much fire as the engine is deep sends out. */
fn fire_at(p: vec3f, here: Here) -> vec3f {
  if (here.shines + here.burns <= 0.0) { return vec3f(0.0); }
  let q = p * 8.0 / GAS_DEEP;
  let t = engine.time;
  if (SOOTY) {
    let soot = soot_at(p);
    // As it cools it goes from yellow to red.
    let cooler = vec3f(1.0, pow(saturate(here.shines), 0.35), pow(saturate(here.shines), 0.9));
    return here.shines * cooler * mix(vec3f(1.5, 0.42, 0.04), vec3f(7.5, 4.0, 1.1), soot)
      + here.burns * mix(vec3f(1.6, 0.55, 0.07), vec3f(6.0, 4.2, 1.9), soot);
  }
  let clouds = 0.6 + 0.8 * soft3(q + vec3f(0.0, t, 0.0));
  return BURNT_WARM * 2.6 * here.shines * clouds + FRONT_BLUE * 7.0 * here.burns;
}
@fragment fn haze_fragment(in: Haze) -> @location(0) vec4f {
  let g = GAS;
  let at = in_picture(in.at).xy;
  let way = sight(at);
  let start = eye.at.xyz / UNIT;
  let near = max(-start.z / way.z, 0.0);
  let far = min(far_at(vec2i(at)) / UNIT, (-GAS_DEEP - start.z) / way.z);
  let face_ = (start + way * near).xy - hung();
  let gap = distance(face_, KINDLES) / GAS_DEEP;
  let spark = engine.spark * vec3f(0.55, 0.62, 1.0) * (6.0 * exp(-gap * 77.0) + 0.5 * exp(-gap * 14.0));
  // Through the cut one looks into it, never round the edge of what it is in.
  // (The mean of all strokes fills the whole bore: it ends at the piston that is drawn.)
  let under = !HOT_BULB && !WANKEL && engine.blur > 0.5 && abs(face_.x) < HALF && (start + way * near).y < engine.crown - bowl_at(abs(face_.x));
  if (far <= near || under || gas_here(g, face_).dense <= 0.0) {
    if (spark.b < 0.004) { discard; }
    return vec4f(pow(exposed(spark), vec3f(2.2)), 0.0);
  }
  let long = (far - near) * length(way) / 3.0;
  // How deep the fire is here by the engine's own depth. One with soot hides what is behind it, so that a third of that
  // shines nearly as the whole.
  let deep = 3.0 * long / GAS_DEEP;
  let thick = select(deep, 1.0 - exp(-4.0 * deep), SOOTY) / 3.0;
  var tint = vec3f(0.0);
  var light = vec3f(0.0);
  var clear = 1.0;
  for (var k = 0; k < 3; k++) {
    let p = start + way * mix(near, far, (f32(k) + 0.5) / 3.0);
    let here = gas_here(g, p.xy - hung());
    var hides = 1.0 - exp(-GAS_HIDES * here.dense * long);
    var color = mix(AIR_HAZE, BURNT_HAZE, here.burnt);
    if (HOT_BULB && p.x < engine.crown && distance(p.xy, HOT_AT.xy) < HOT_R) {
      // Its fuel's vapour, until the fire has it.
      let steam = (1.0 - exp(-engine.vapor / 25.0 * long)) * (1.0 - saturate(3.0 * here.shines));
      color = mix(color, VAPOR_HAZE, steam);
      hides = max(hides, 0.9 * steam);
    }
    // Before and behind the cut the eddies fold the fire otherwise.
    let q = p / max(engine.fine, 0.06 * GAS_DEEP) + vec3f(0.0, 0.0, 0.7 * engine.time);
    let folds = gas_here(g, p.xy - hung() + GAS_DEEP * 0.07 * (vec2f(soft3(q), soft3(q + 7.3)) - 0.5));
    var fire = here;
    if (folds.dense > 0.0) { fire = folds; }
    if (DIESEL) {
      // Cooled soot is smoke.
      let smoke = saturate(here.petrol) * (1.0 - saturate(3.0 * fire.shines));
      color = mix(color, 0.2 * SMOKE, smoke);
      hides = max(hides, 1.0 - exp(-4.0 * smoke * long / GAS_DEEP));
    }
    var shines = fire_at(p, fire);
    if (engine.knocks > 0.0 && in_cylinder(p.xy - hung())) {
      // The rest lights by itself: a flash where it does, and the waves that it sends round the bore: squeezed gas shines more.
      let f = field_at(p);
      shines = (shines + 4.5 * f.y * vec3f(0.30, 0.50, 1.0)) * clamp(1.0 + 0.06 * f.x, 0.15, 3.0);
    }
    light += clear * shines * thick;
    hides = max(hides, 1.0 - exp(-select(1.5, 4.0, SOOTY) * max(fire.shines, fire.burns) * thick));
    tint += clear * hides * color;
    clear *= 1.0 - hides;
  }
  // As single strokes become too fast to be seen, their haze goes, and that of their mean comes.
  let shows = abs(1.0 - 2.0 * engine.blur);
  var seen = tint * shows + pow(exposed(light + spark), vec3f(2.2));
  if (DIESEL && engine.tips > 0.0 && abs(face_.x) < HALF) {
    let jets = liquid_at(start, way, far);
    seen = seen * (1.0 - jets.a) + jets.rgb;
    clear *= 1.0 - jets.a;
  }
  return vec4f(seen, 1.0 - clear);
}
