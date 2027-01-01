// The petrol engine on its bench (model/petrol-parts.ts): where its parts are, what they are made of, the workshop's light
// and that of the flame. Decimetres.
struct Engine {
  // All lengths are head units (model/petrol-parts.ts), `UNIT` decimetres each.
  time: f32, crown: f32, rim: f32, // seconds; heights of the piston's crown and of the roof's rim
  radius: f32, // the flame's
  burning: f32, // 1 while a flame runs, then sinks as the gas cools
  burnt: f32, // share of the gas
  fine: f32, // how small the flame's wrinkles are, dm
  knocks: f32, // 1 where `field` has the pressures of the moment, 2 where it has how strongly they ring
  turbo_blurs: f32, // 1 where the turbo's blades pass too fast to be seen
  dense: f32, // against air outside
  heat: f32, out_heat: f32, // K, in the cylinder and in the exhaust
  damage: f32, spark: f32,
  blur: f32, // 1: so fast that the eye sees all strokes at once
  runs: f32, // 1 while the flame's front does
  // The diesel's: how far its jets reach, how much they widen, how much of them is still liquid, 0.1 MW of burning (also the hot bulb's).
  reach: f32, widens: f32, liquid: f32, rate: f32,
  // Share of the fuel burnt, mg of soot, K of the glow plug's tip, mg of fuel injected.
  done: f32, soot: f32, glow: f32, fuel: f32,
  // A carburettor's: dm of petrol in its bowl, 1 while its main and its idle jet flow, 0 to 1 how wet the pipe's wall is.
  level: f32, mains: f32, idles: f32, wet: f32,
  // How far the diesel's liquid jets reach, 0 while its nozzle has not sprayed since the last picture.
  tips: f32,
  boost: f32, // 1 turbo, 2 belt
  lamp: f32, // 1 while the hot bulb's blowlamp burns; `glow` is then the bulb's K
  rotor: f32, // radians of a blower's rotors
  // A boosted engine's gas on its ways outside the grid (boostWays): dm that it has gone, counted in the way's narrow
  // pipe; the dm from one place of its trail to the next; and its density over the outside air's.
  gone: vec4f, mark: vec4f, dense_on: vec4f,
  rotor_blurs: f32, // 1 where the blower's rotors do
  film: f32, vapor: f32, // the hot bulb's: mg of fuel on its iron, and of its vapour
  // The generator's load: K of its ten coils, then the bulb's warmth by its rating and how many coils are switched on.
  bank: array<vec4f, 3>,
}
struct Placed { at: vec2f, x: vec2f }
@group(0) @binding(0) var<uniform> engine: Engine;
@group(0) @binding(1) var<storage, read> places: array<Placed, GROUPS>;
/** Seen from above, half of the bore: how far the pressure is off its mean, bar, and the burnt share. */
@group(0) @binding(2) var<storage, read> field: array<vec2f>;
/** The gas, as fields/petrol-flow.wgsl moves it: in the cut, dm of the head's frame. */
struct Dot { at: vec2f, state: u32, there: f32, heat: f32, goes: f32, petrol: f32, depth: f32, speed: vec2f, from_: vec2f, trail: array<vec2f, TRAIL> }
@group(0) @binding(3) var<storage, read> dots: array<Dot>;

struct Corner { @location(0) at: vec3f, @location(1) normal: vec4f, @location(2) word: u32 }
struct Part { q: vec3f, n: vec3f }
fn part_of(corner: Corner) -> Part {
  let group = (corner.word >> 8u) & 255u;
  let place = places[group];
  // The turbo's shaft lies in the cut along x: what it turns goes round that.
  if (group == BY_TURBO || group == BY_BLADES) {
    let turn = mat2x2f(place.x.x, place.x.y, -place.x.y, place.x.x);
    let normal = corner.normal.xyz;
    return Part(vec3f(place.at.x + corner.at.x, vec2f(place.at.y, 0.0) + turn * corner.at.yz), vec3f(normal.x, turn * normal.yz));
  }
  let along_ = normalize(place.x);
  let up = vec2f(-along_.y, along_.x);
  let n = corner.normal.xyz;
  return Part(vec3f(place.at + corner.at.x * place.x + corner.at.y * up, corner.at.z), vec3f(n.x * along_ + n.y * up, n.z));
}
struct Seen { @invariant @builtin(position) at: vec4f, @location(0) world: vec3f, @location(1) own: vec3f, @location(2) n: vec3f, @location(3) @interpolate(flat) word: u32 }
@vertex fn solid_vertex(corner: Corner) -> Seen {
  let part = part_of(corner);
  return Seen(shown_at(part.q), part.q, corner.at, part.n, corner.word);
}
@vertex fn shadow_vertex(corner: Corner) -> @builtin(position) vec4f { return vec4f(shadow_at(part_of(corner).q), 1.0); }

/** A lit opening of the room, seen this way: `at` its middle, `size` half its width and height, both as shares of the way there. */
fn opening(n: vec3f, at: vec3f, side: vec3f, size: vec2f, rough: f32) -> f32 {
  let ahead = dot(n, at);
  let p = vec2f(dot(n, side), dot(n, cross(at, side))) / max(ahead, 0.05);
  let soft = mix(0.03, 0.9, rough);
  let edge = smoothstep(vec2f(soft), vec2f(-soft), abs(p) - size);
  // Bars between its panes.
  let bars = abs(fract(p / size * 1.5 + 0.5) - 0.5) * size;
  let pane = mix(smoothstep(0.012, 0.03, min(bars.x, bars.y)), 0.9, smoothstep(0.05, 0.3, rough));
  return edge.x * edge.y * step(0.0, ahead) * pane * mix(1.0, 0.45, rough);
}
/** The room: dim walls and a ceiling, a dark floor, tall windows on the left before and behind the engine, a lamp above. */
fn around(n: vec3f, rough: f32) -> vec3f {
  let soft = mix(0.12, 0.8, rough);
  let wall = mix(vec3f(0.085, 0.090, 0.098), vec3f(0.150, 0.152, 0.158), smoothstep(-0.6, 0.6, n.y));
  var c = mix(vec3f(0.045, 0.040, 0.036), wall, smoothstep(-soft, soft, n.y + 0.15));
  c *= 1.0 - 0.45 * smoothstep(-0.4, 0.8, n.x);
  c += vec3f(1.25, 1.00, 0.74) * opening(n, normalize(vec3f(-0.75, 0.42, 0.62)), normalize(vec3f(0.62, 0.0, 0.75)), vec2f(0.42, 0.75), rough);
  c += vec3f(0.42, 0.58, 0.82) * opening(n, normalize(vec3f(-0.55, 0.30, -0.80)), normalize(vec3f(-0.80, 0.0, 0.55)), vec2f(0.30, 0.42), rough);
  c += vec3f(0.42, 0.36, 0.28) * opening(n, normalize(vec3f(0.80, 0.48, 0.35)), normalize(vec3f(0.35, 0.0, -0.80)), vec2f(0.12, 0.50), rough);
  return c;
}

const FRONT_BLUE = vec3f(0.13, 0.40, 1.0);
const BURNT_WARM = vec3f(1.0, 0.46, 0.15);
/** What the flame throws on the chamber and a little beyond it: at `q` in head units. */
fn flamelight(q: vec3f, n: vec3f) -> vec3f {
  if (engine.burning <= 0.0) { return vec3f(0.0); }
  let top = engine.rim + ROOF;
  if (abs(q.x) > HALF + 0.45 || q.y > top + 0.35 || q.y < engine.crown - 0.35) { return vec3f(0.0); }
  let wide = min(engine.radius, HALF);
  var light = vec3f(0.0);
  for (var k = 0; k < 5; k++) {
    let x = (f32(k) - 2.0) * 0.4 * wide;
    let to = vec3f(x, 0.5 * (engine.crown + engine.rim + ROOF * (1.0 - x * x / HALF / HALF)), -0.12) - q;
    let d2 = dot(to, to);
    light += mix(BURNT_WARM, FRONT_BLUE, 0.35 * f32(abs(k - 2)) / 2.0) * (0.25 + 0.75 * max(0.0, dot(n, to) / sqrt(d2))) / (0.018 + d2);
  }
  // Metal keeps most of it from what lies outside; on what stands before the cut only a glimmer falls.
  let inside_ = step(abs(q.x), HALF + 0.006) * step(q.y, top + 0.02) * step(engine.crown - 0.02, q.y) * smoothstep(-0.004, -0.03, q.z);
  let off = max(abs(q.x) - HALF, max(engine.crown - q.y, q.y - top));
  return light * engine.burning * mix(0.010 * smoothstep(0.34, 0.0, off), 0.014, inside_);
}
/** The light of the hot bulb's iron by its heat: nothing below 750 K (480 °C), dark red at 823, cherry at 973, orange
 * from some 1123 K. It is hottest where the blowlamp strikes it from below and darker towards the neck. */
fn hot_glow(p: vec3f) -> vec3f {
  let from_lamp = saturate(distance(p, HOT_AT + vec3f(-0.3, -HOT_R, 0.0)) / (2.0 * HOT_R));
  let neck = smoothstep(0.2, HOT_R, p.x - HOT_AT.x);
  let kelvin = engine.glow + mix(35.0, -45.0, from_lamp) * (0.4 + 0.6 * engine.lamp) - 70.0 * neck;
  var c = mix(vec3f(0.0), vec3f(0.055, 0.002, 0.0), smoothstep(750.0, 830.0, kelvin));
  c = mix(c, vec3f(0.34, 0.016, 0.001), smoothstep(830.0, 975.0, kelvin));
  c = mix(c, vec3f(1.35, 0.20, 0.006), smoothstep(1010.0, 1160.0, kelvin));
  return mix(c, vec3f(2.0, 0.55, 0.03), smoothstep(1160.0, 1300.0, kelvin));
}
/** What the bulb and the blowlamp throw on what is near them. */
fn hot_light(q: vec3f, n: vec3f) -> vec3f {
  if (!HOT_BULB) { return vec3f(0.0); }
  let to = HOT_AT + vec3f(0.0, -0.3, 0.5) - q;
  let d2 = dot(to, to);
  let lamp = engine.lamp * vec3f(0.55, 0.30, 0.16) * (0.85 + 0.15 * sin(engine.time * 23.0));
  return (0.9 * hot_glow(HOT_AT) + lamp) * (0.25 + 0.75 * max(0.0, dot(n, to) / sqrt(d2))) * 1.1 / (d2 + 0.6);
}
/** Which coil, and switch, of the load bank is at x. */
fn coil_at(x: f32) -> u32 {
  return u32(clamp(round((x - COIL_AT.x) / COIL_PITCH), 0.0, 9.0));
}
/** The light of a coil of resistance wire at its temperature: nothing below some 550 °C, then dark red to orange. */
fn incandescence(k: u32) -> vec3f {
  let warm = clamp((engine.bank[k / 4u][k % 4u] - 823.0) / 350.0, 0.0, 1.15);
  return mix(vec3f(0.55, 0.012, 0.0), vec3f(1.15, 0.13, 0.004), min(warm, 1.0)) * warm * warm;
}
/** The bulb's filament: its colour, and in w its light, which rises as the power to the 1.75. */
fn filament() -> vec4f {
  let warm = engine.bank[2].z;
  return vec4f(mix(vec3f(1.0, 0.20, 0.015), vec3f(1.0, 0.62, 0.30), smoothstep(0.1, 1.0, warm)), pow(max(warm, 0.0), 1.75));
}
/** What the coils and the bulb throw on what is near them, in the world's decimetres. */
fn bank_light(q: vec3f, n: vec3f) -> vec3f {
  let far = 8.0 * COIL_PITCH;
  let low = vec3f(COIL_AT.x, COIL_AT.y, min(COIL_AT.z, BULB_AT.z));
  if (any(q < low - far) || any(q > vec3f(BULB_AT.x, COIL_AT.y, BULB_AT.z) + far)) { return vec3f(0.0); }
  var light = vec3f(0.0);
  for (var k = 0u; k < 10u; k++) {
    // From the coil as from a standing rod, a little before its frame.
    let at = vec3f(COIL_AT.x + f32(k) * COIL_PITCH, clamp(q.y, COIL_AT.y - 1.4 * COIL_PITCH, COIL_AT.y + 1.4 * COIL_PITCH), COIL_AT.z);
    let to = at - q;
    let d2 = dot(to, to);
    light += incandescence(k) * (0.3 + 0.7 * max(0.0, dot(n, to) / sqrt(d2))) * 0.45 * COIL_PITCH * COIL_PITCH / (d2 + 0.3 * COIL_PITCH * COIL_PITCH);
  }
  let to = BULB_AT - q;
  let d2 = dot(to, to);
  let shine = filament();
  return light + shine.rgb * shine.w * (0.25 + 0.75 * max(0.0, dot(n, to) / sqrt(d2))) * 0.8 * BULB_R * BULB_R / (d2 + BULB_R * BULB_R);
}
/** What a part is made of. */
fn look_of(word: u32, own: vec3f, q: vec3f, n: vec3f) -> Look {
  let stuff = word & 255u;
  if (stuff == OF_WALL) {
    // Whitewashed brick over a dado of oil paint. A photograph's metre is ten of ours.
    let at = vec2f(q.x, -q.y) * 0.1;
    let stone = material(BRICK, at, dpdx(at), dpdy(at));
    let broad = noise3(q * 0.23) * 0.6 + noise3(q * 0.9) * 0.4;
    let worn = smoothstep(0.62, 0.72, noise3(q * 0.55 + 9.0) * 0.7 + noise3(q * 3.1) * 0.3);
    let dado = smoothstep(1.24, 1.20, q.y);
    let line_ = smoothstep(0.10, 0.07, abs(q.y - 1.3));
    var c = mix(vec3f(0.265, 0.250, 0.215) * (0.72 + 0.5 * broad), vec3f(0.060, 0.082, 0.080) * (0.85 + 0.3 * broad), dado);
    c = mix(c, vec3f(0.20, 0.175, 0.150), 0.20 * worn * (1.0 - dado));
    c = mix(c, vec3f(0.030, 0.034, 0.032), line_);
    c *= mix(vec3f(1.0), stone.color, 0.35) * (0.80 + 0.28 * stone.height);
    // The far wall lies out of the window's light.
    c *= 0.30;
    return Look(c, 0.0, mix(0.9, 0.50, dado), normalize(n + 0.35 * vec3f(stone.normal.xy * vec2f(1.0, -1.0), 0.0)), vec3f(0.0));
  }
  if (stuff == OF_FLOOR) { return Look(vec3f(0.070, 0.064, 0.058) * (0.7 + 0.6 * noise3(q * 0.4)), 0.0, 0.5, n, vec3f(0.0)); }
  if (stuff == OF_PANE) {
    // Old glass; behind it roofs and trees stand before an evening sky, out of focus.
    let ridge = 1.2 + 1.7 * noise3(vec3f(q.x * 0.55, 0.0, 3.0)) + 0.7 * noise3(vec3f(q.x * 1.9, 0.0, 8.0));
    let sky = mix(vec3f(0.80, 0.44, 0.20), vec3f(0.10, 0.17, 0.31), smoothstep(-1.0, 7.0, q.y)) * (0.40 + 0.10 * noise3(vec3f(q.xy * 0.6, 0.0)));
    return Look(vec3f(0.02), 0.0, 0.22, n, mix(vec3f(0.030, 0.034, 0.042), sky, smoothstep(-0.55, 0.65, q.y - ridge)));
  }
  let s = touch_at(own, n, f32((word >> 16u) & 255u) / 255.0, 0.25);
  let small_ = own / UNIT;
  if (((word >> 8u) & 255u) == BY_PISTON && small_.y > CROWN - 0.09) {
    // Knocking eats pits into the crown, from its edge inward.
    let edge = smoothstep(0.1, 0.48, length(small_.xz));
    let pit = smoothstep(0.02, -0.05, noise3(own * 42.0) * 0.6 + noise3(own * 95.0) * 0.4 - engine.damage * (0.25 + 0.6 * edge) - 0.09);
    if (pit * engine.damage > 0.02) {
      return Look(mix(vec3f(0.42, 0.40, 0.375), vec3f(0.020, 0.016, 0.014), pit), 0.4 * (1.0 - pit), 0.7, dented(s, -0.006 * pit), vec3f(0.0));
    }
  }
  switch stuff {
    // Clean and oiled, as a test bench keeps it.
    case OF_STEEL: { return Look(vec3f(0.62, 0.615, 0.60) * (0.9 + 0.12 * s.broad), 1.0, 0.24 + 0.02 * s.small + 0.05 * s.fine, n, vec3f(0.0)); }
    case OF_FORGED: { return Look(vec3f(0.285, 0.28, 0.275) * (0.88 + 0.22 * s.broad), 0.95, 0.36 + 0.04 * s.small, dented(s, 0.00015 * s.small), vec3f(0.0)); }
    case OF_IRON: { return Look(vec3f(0.17, 0.17, 0.175) * (0.85 + 0.25 * s.broad), 0.85, 0.40 + 0.08 * s.fine, n, vec3f(0.0)); }
    case OF_CAST: {
      // Aluminium as it comes from sand, wiped with oil.
      let c = mix(vec3f(0.33, 0.335, 0.34), vec3f(0.225, 0.215, 0.20), 0.4 * smoothstep(0.35, 0.8, s.broad));
      return Look(c, 0.75, 0.50 + 0.16 * s.small, dented(s, 0.0006 * s.fine + 0.0006 * s.small), vec3f(0.0));
    }
    // The Wankel's intake pipe: dark cast aluminium, nearly smooth.
    case OF_DUCT: { return Look(vec3f(0.11, 0.112, 0.115) * (0.9 + 0.2 * s.broad), 0.3, 0.75, n, vec3f(0.0)); }
    // Behind the Wankel's chambers: takes no light from anywhere, so that the gas stands on an even dark ground.
    case OF_BACKING: { return Look(vec3f(0.004), 1.0, 1.0, n, vec3f(0.006, 0.0062, 0.0068)); }
    case OF_BRIGHT: { return Look(vec3f(0.80, 0.80, 0.80) * (0.85 + 0.2 * s.broad), 1.0, 0.30 + 0.08 * s.fine, dented(s, 0.0002 * s.small), vec3f(0.0)); }
    case OF_ROOF: {
      let c = mix(vec3f(0.42, 0.40, 0.375), vec3f(0.12, 0.10, 0.088), smoothstep(0.35, 0.75, s.broad * 0.6 + s.small * 0.4));
      return Look(c, 0.6, 0.45 + 0.2 * s.small, n, vec3f(0.0));
    }
    // Cast iron as the machine left it: what turns in the cut, where the housing's is painted red.
    case OF_BARE: { return Look(vec3f(0.23, 0.228, 0.224) * (0.9 + 0.2 * s.broad), 0.9, 0.36 + 0.06 * s.fine, n, vec3f(0.0)); }
    case OF_INSIDE: { return Look(vec3f(0.105, 0.100, 0.095) * (0.7 + 0.5 * s.broad), 0.4, 0.55, dented(s, 0.0012 * s.small), vec3f(0.0)); }
    case OF_BRASS: { return brass(s); }
    case OF_COPPER: { return copper(s, 0.35); }
    case OF_HOT: {
      // The Wankel's exhaust pipe is rusty, and glows from the port on as hot as the gas in it.
      if (WANKEL) {
        let near = clamp(1.0 - (-q.x / UNIT - 1.0) / 2.4, 0.0, 1.0);
        let hot = saturate((engine.out_heat - 750.0) / 450.0) * near;
        return Look(mix(vec3f(0.19, 0.085, 0.040), vec3f(0.13, 0.10, 0.085), smoothstep(0.35, 0.65, s.broad)), 0.6, 0.62, dented(s, 0.0006 * s.small), vec3f(0.60, 0.085, 0.008) * hot * hot * 0.3);
      }
      // Steel tempered straw and blue where it gets hot; it glows a dull red by the port and on the valve's neck.
      let valve = ((word >> 8u) & 255u) == BY_EXHAUST;
      let near = select(clamp(1.0 - (q.x / UNIT - 0.8) / 2.6, 0.0, 1.0), smoothstep(0.75, 0.05, own.x / UNIT), valve) + 0.10 * (s.broad - 0.5);
      let straw = mix(vec3f(0.50, 0.48, 0.45), vec3f(0.50, 0.38, 0.23), smoothstep(0.15, 0.5, near));
      let c = mix(straw, vec3f(0.255, 0.25, 0.265), smoothstep(0.5, 0.8, near));
      return Look(c, 0.95, 0.30 + 0.08 * s.small, n, vec3f(0.60, 0.13, 0.015) * pow(clamp(near, 0.0, 1.0), 5.0) * 0.07);
    }
    // A turbine's housing: dark cast iron, tempered by the heat, and glowing dull red as hot as the gas in it is.
    case OF_TURBINE: {
      let c = mix(vec3f(0.135, 0.12, 0.11), vec3f(0.17, 0.11, 0.075), smoothstep(0.35, 0.65, s.broad));
      let hot = saturate((engine.out_heat - 850.0) / 450.0);
      return Look(c * (0.85 + 0.3 * s.fine), 0.8, 0.5 + 0.1 * s.small, dented(s, 0.0006 * s.small), vec3f(0.55, 0.055, 0.006) * hot * hot * 0.22);
    }
    // Resistance alloy: dark grey when cold.
    case OF_COIL: { return Look(vec3f(0.11, 0.105, 0.10), 0.85, 0.45, n, incandescence(coil_at(q.x))); }
    case OF_SHUT, OF_OPEN: { return copper(s, 0.35); }
    case OF_SHUT_GRIP, OF_OPEN_GRIP: { return Look(vec3f(0.014, 0.014, 0.015), 0.0, 0.35, n, vec3f(0.0)); }
    case OF_RUBBER: { return Look(vec3f(0.014, 0.014, 0.015), 0.0, 0.48 + 0.2 * s.small, n, vec3f(0.0)); }
    case OF_BED: { return enamel(s, vec3f(0.052, 0.082, 0.076)); }
    case OF_RED: { return enamel(s, vec3f(0.33, 0.030, 0.018)); }
    case OF_CHINA: { return Look(vec3f(0.80, 0.79, 0.75), 0.0, 0.12, n, vec3f(0.0)); }
    case OF_WHITE: { return Look(vec3f(0.80, 0.78, 0.70), 0.0, 0.5, n, vec3f(0.0)); }
    // Its tip: dark steel that shines as hot as it is.
    case OF_GLOW: { let hot = max(0.0, engine.glow - 750.0) / 400.0; return Look(vec3f(0.20, 0.19, 0.185), 0.9, 0.4, n, vec3f(2.6, 0.62, 0.10) * hot * hot); }
    // Unmachined cast iron, scaled by the fire, that shines as hot as it is. Its sawn face is left dark, not red as the
    // other cuts are, so that what glows is not taken for one. What faces into the bulb shines less: the fire shows there.
    case OF_HOTBULB, OF_HOTCUT: {
      let scale_ = 0.55 * s.broad + 0.45 * s.fine;
      let sawn_ = f32(stuff == OF_HOTCUT);
      var c = mix(vec3f(0.024, 0.021, 0.020), vec3f(0.098, 0.062, 0.046), smoothstep(0.3, 0.72, scale_));
      c = mix(c, vec3f(0.052, 0.050, 0.050) * (0.75 + 0.5 * s.small), sawn_);
      // (By the world's place: what is turned has a frame of its own.)
      let inside_ = smoothstep(-0.05, -0.2, q.z) * (1.0 - sawn_);
      let glows = hot_glow(q) * (0.35 + 1.3 * smoothstep(0.25, 0.75, scale_)) * (1.0 - 0.85 * inside_);
      // The fuel lies as a film where the spray strikes, opposite the nozzle, and boils off it.
      let below = dot(normalize(q - HOT_AT), vec3f(0.0, -1.0, 0.0));
      let wet = inside_ * (1.0 - engine.blur) * smoothstep(0.15, 0.6, below + 0.25 * (s.broad - 0.5)) * saturate(engine.film / 60.0);
      c = mix(c, vec3f(0.42, 0.17, 0.010), 0.85 * wet);
      let boils = wet * smoothstep(0.55, 0.8, soft3(vec3f(q.xy * 16.0, engine.time * 6.0)));
      return Look(c, mix(mix(0.45, 0.7, sawn_), 0.0, wet), mix(mix(0.62, 0.45, sawn_) + 0.2 * s.small, 0.07, wet), dented(s, 0.006 * s.small * (1.0 - sawn_) + 0.004 * boils), glows + vec3f(0.10, 0.040, 0.003) * wet);
    }
    // Steel that has rusted brown in the weather, tempered blue and straw above the flange where the gas is hottest.
    case OF_RUST: {
      let patchy = 0.65 * s.broad + 0.35 * s.small;
      var c = mix(vec3f(0.040, 0.028, 0.024), vec3f(0.135, 0.058, 0.028), smoothstep(0.35, 0.68, patchy));
      let near = saturate(1.0 - (own.y - 2.0) / 2.2 + 0.25 * (s.broad - 0.5));
      c = mix(c, vec3f(0.050, 0.056, 0.085), smoothstep(0.55, 0.9, near));
      c = mix(c, vec3f(0.095, 0.066, 0.036), smoothstep(0.2, 0.45, near) * smoothstep(0.7, 0.45, near));
      return Look(c, 0.45, 0.66 + 0.15 * s.fine, dented(s, 0.003 * s.fine), vec3f(0.0));
    }
    case OF_SAWN: { return sawn(s, vec3f(0.120, 0.019, 0.016)); }
    case OF_SAWN_STEEL: { return Look(vec3f(0.34, 0.34, 0.34), 0.9, 0.42 + 0.06 * s.fine, n, vec3f(0.0)); }
    case OF_WOOD: {
      let at = select(vec2f(own.x, own.z), own.xy, abs(n.z) > 0.6).yx * 0.1;
      let board = material(BOARDS, at, dpdx(at), dpdy(at));
      return Look(vec3f(0.070, 0.046, 0.030) * board.color * (0.6 + 0.6 * board.height), 0.0, 0.62, n, vec3f(0.0));
    }
    case OF_LEATHER: { return Look(vec3f(0.16, 0.085, 0.040) * (0.75 + 0.45 * s.broad), 0.0, 0.55 + 0.2 * s.small, dented(s, 0.0008 * s.small), vec3f(0.0)); }
    case OF_CONCRETE: { return Look(vec3f(0.090, 0.090, 0.086) * (0.65 + 0.5 * s.broad + 0.2 * s.fine), 0.0, 0.85, dented(s, 0.004 * s.small), vec3f(0.0)); }
    case OF_PETROL: { return Look(PETROL_COLOR * 0.55, 0.0, 0.06, n, PETROL_COLOR * 0.10); }
    case OF_GASOIL: { return Look(vec3f(0.30, 0.11, 0.006), 0.0, 0.06, n, vec3f(0.055, 0.019, 0.001)); }
    case OF_DIAL: { return Look(vec3f(0.115, 0.062, 0.014), 0.0, 0.05, n, vec3f(0.0)); }
    default: { return Look(vec3f(0.2), 0.0, 0.5, n, vec3f(0.0)); }
  }
}
const PETROL_COLOR = vec3f(0.66, 0.29, 0.025);
/** Metal with petrol before it or on it: in the bowl up to its level, and as a film that runs along the pipe's floor. */
fn wetted(look: Look, word: u32, own: vec3f, n: vec3f) -> Look {
  var out = look;
  let stuff = word & 255u;
  if (stuff == OF_PETROL) { return out; }
  let above = own.y - TANK.z - engine.level;
  if (own.x > TANK.x - 0.001 && own.x < TANK.y + 0.001 && own.y > TANK.z - 0.001 && own.y < TANK.w && own.z < -0.003 && above < 0.0 && engine.level > 0.002) {
    // The deeper it lies behind, the more petrol the light goes through.
    let deep = saturate(0.35 + 3.2 * -own.z);
    out.color = mix(look.color, 0.25 * look.color + 0.5 * PETROL_COLOR, 0.9 * deep);
    out.metal *= 1.0 - 0.6 * deep;
    // One sees the petrol's smooth front, not the rough casting behind.
    out.n = normalize(mix(look.n, n, 0.85));
    out.rough = mix(look.rough, 0.12, deep);
    // Light that goes round in it.
    out.glows += PETROL_COLOR * (0.05 + 0.16 * deep + 0.45 * smoothstep(0.010, 0.0, -above));
    return out;
  }
  if (engine.wet > 0.0 && own.x > PLATE_AT && own.y > 0.1 && own.y < 0.62 && own.z < -0.003 && n.y > -0.2) {
    // Rivulets, thicker towards the floor.
    let runs = noise3(vec3f(own.x * 7.0, own.z * 34.0, own.y * 20.0)) * 0.7 + noise3(own * 60.0) * 0.3;
    let film = smoothstep(0.62, 0.42, runs + 0.42 * (1.0 - engine.wet) - 0.25 * saturate(n.y));
    out.color = mix(look.color, look.color * PETROL_COLOR * 1.5, 0.75 * film);
    out.rough = mix(look.rough, 0.07, film);
    out.glows += PETROL_COLOR * 0.02 * film;
  }
  return out;
}
/** The roof is open where a valve sits in it. */
fn in_seat(own: vec3f, way: vec2f, wide: f32) -> bool {
  let p = own - vec3f(0.0, ROOF - BALL, 0.0);
  let along_ = dot(p.xy, way);
  return length(p - vec3f(way * along_, 0.0)) < wide - 0.012;
}
/** Where a piece is open: a knife switch as it does not stand, petrol that is not there, the roof at its valves. */
fn is_open(in: Seen) -> bool {
  let by = (in.word >> 8u) & 255u;
  // Of what turns too fast to be seen, only what it sweeps.
  if ((by == BY_BLADES && engine.turbo_blurs > 0.5) || (by == BY_SMEAR && engine.turbo_blurs < 0.5)) { return true; }
  if (((by == BY_LOBE || by == BY_OTHER) && (in.word & 255u) == OF_BRIGHT && engine.rotor_blurs > 0.5) || (by == BY_STILL && engine.rotor_blurs < 0.5) || (by == BY_JOINT && engine.rotor_blurs > 0.5)) { return true; }
  let part = in.word & 255u;
  let h = in.world / UNIT;
  // The head's frame: its rim is 0.
  let own = vec3f(h.x, h.y - engine.rim, h.z);
  // Of each knife switch only the blade as it stands, shut or open.
  if (part >= OF_SHUT && part <= OF_OPEN_GRIP) {
    return (engine.bank[2].w > f32(coil_at(in.world.x)) + 0.05) != (part <= OF_SHUT_GRIP);
  }
  if (MIXER && part == OF_PETROL && ((in.word >> 8u) & 255u) != BY_POOL) {
    // The jets' tubes are full as high as the bowl, or as far as their mouths while they are drawn.
    let main = h.x < TANK.y - 0.1;
    return engine.level < 0.004 || (own.y > TANK.z + engine.level && select(engine.idles, engine.mains, main) == 0.0);
  }
  return part == OF_ROOF && (in_seat(own, INTAKE_WAY, INTAKE_WIDE) || in_seat(own, EXHAUST_WAY, EXHAUST_WIDE));
}
/** Finds what stands in front, before `solid_fragment` paints only that: a shader that can leave pixels out keeps the
 * chip from skipping what is hidden, and painting all of it took three times as long. */
@fragment fn front_fragment(in: Seen) { if (is_open(in)) { discard; } }
@fragment fn solid_fragment(in: Seen) -> @location(0) vec4f {
  let way = normalize(in.world - eye.at.xyz);
  var n = normalize(in.n);
  if (dot(n, way) > 0.0) { n = -n; }
  let q = in.world;
  // The same place in head units, as all of the engine's own numbers are.
  let h = q / UNIT;
  var look = look_of(in.word, in.own, q, n);
  if (MIXER && h.x < -0.6 && h.z > -0.3) { look = wetted(look, in.word, vec3f(h.x, h.y - engine.rim, h.z), n); }
  // Within the housings little of the room is left.
  let housed = step(abs(h.x), 0.86) * step(h.y, engine.rim + 1.5) * step(-0.8, h.y);
  let chamber = step(abs(h.x), HALF + 0.004) * step(engine.crown - 0.01, h.y) * step(h.y, engine.rim + ROOF) * step(h.z, -0.01);
  let open = mix(1.0, 0.60 + 0.40 * smoothstep(-0.55, 0.0, h.z), housed) * (1.0 - 0.6 * chamber);
  return vec4f(exposed(lit(look, q, way, flamelight(h, n) + bank_light(q, n) + hot_light(q, n), open)), 1.0);
}
