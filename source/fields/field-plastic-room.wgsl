// The workshop round the plastic (runtime/field-plastic.ts): a light table with crossed filters on a bench at sunset, and
// the things that load the shape. Places are cells from the grid's lower left corner; a millimetre is 4.27 of them. What
// stands still is drawn once a view into `kept`. Only the plastic, the weights and the fall are worked out.
struct Hanger {
  ring: vec2f, way: vec2f, // the ring's top, and the cosine and sine of the hanger's turn
  count: f32,
  hangs: f32,   // 1 on the hook, which moves it
  spare: f32,   // weights that wait on the bench
  shown: f32,
  time: f32,
  since: f32,   // seconds since something hit the bench
  hard: f32,    // how hard, m/s
  shape: f32,   // in the order of plasticShapes
}
@group(0) @binding(7) var<uniform> hanger: Hanger;
@group(1) @binding(0) var kept: texture_2d<f32>;

const SUN = vec3f(1.0, 0.56, 0.24);
const COOL = vec3f(0.62, 0.80, 1.0);
/** The light table: its middle and half its size, inside its frame. */
const TABLE = vec4f(512.5, 378.5, 462.5, 343.5);
const FRAME = 30.0;
/** The bench: the far edge of its top and the near one. */
const FAR = STAND + 26.0;
const NEAR = STAND - 36.0;

fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.x, p.y, p.x) * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let t = p - i;
  let u = t * t * (3.0 - 2.0 * t);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0)), u.x), u.y);
}
fn clouds(p: vec2f) -> f32 {
  return 0.5 * noise(p) + 0.25 * noise(2.03 * p + vec2f(7.0, 0.0)) + 0.125 * noise(4.1 * p + vec2f(0.0, 3.0)) + 0.125 * noise(8.3 * p);
}
fn bell(x: f32) -> f32 { return exp(-x * x); }
/** Distances to an edge, below 0 inside. */
fn box_from(p: vec2f, middle: vec2f, half_size: vec2f, round_by: f32) -> f32 {
  let d = abs(p - middle) - half_size + round_by;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0) - round_by;
}
fn line_from(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let d = b - a;
  return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0));
}
fn covers(d: f32) -> f32 { return clamp(0.5 - d / view.pixel, 0.0, 1.0); }
fn soft(d: f32, by: f32) -> f32 { return 1.0 - smoothstep(-by, by, d); }
/** Light as a camera takes it: bright places fade into white. */
fn seen(c: vec3f) -> vec3f {
  let x = 0.92 * max(c, vec3f(0.0));
  return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}
/** A steel bar across, from -1 at its left edge to 1 at its right one: the lamp, the window and the wall in it. */
fn steel_bar(n: f32) -> vec3f {
  let z = sqrt(max(0.0, 1.0 - n * n));
  let lamp = pow(max(0.0, 0.55 * n + 0.83 * z), 18.0);
  let window = pow(max(0.0, 0.98 * n + 0.2 * z), 5.0);
  let wall = pow(max(0.0, 0.4 * z - 0.9 * n), 6.0);
  return vec3f(0.10, 0.115, 0.135) * (0.27 + 0.55 * z) + vec3f(0.38, 0.38, 0.40) * lamp + SUN * (0.5 * window) + COOL * (0.13 * wall);
}
/** Brass turned on a lathe, seen from its side. */
fn brass_disc(at: vec2f) -> vec3f {
  let n = at.x;
  let z = sqrt(max(0.0, 1.0 - n * n));
  let lamp = pow(max(0.0, 0.62 * n + 0.78 * z), 24.0);
  let window = pow(max(0.0, 0.96 * n + 0.28 * z), 5.0);
  let wall = pow(max(0.0, 0.5 * z - 0.85 * n), 8.0);
  let c = vec3f(0.62, 0.36, 0.09) * (0.05 + 0.26 * z) + vec3f(0.62, 0.47, 0.22) * lamp + SUN * (0.5 * window) + vec3f(0.06, 0.07, 0.08) * wall;
  return c * (1.0 - 0.45 * smoothstep(0.2, 1.0, -at.y)) + vec3f(0.20, 0.14, 0.06) * smoothstep(0.55, 0.85, at.y) * (0.3 + 0.7 * z);
}

fn sky(y: f32) -> vec3f {
  return mix(vec3f(0.62, 0.23, 0.06), mix(vec3f(0.26, 0.11, 0.16), vec3f(0.040, 0.062, 0.16), smoothstep(330.0, 760.0, y)), smoothstep(100.0, 430.0, y));
}
fn hammer(p: vec2f) -> f32 {
  return min(line_from(p, vec2f(0.0, -190.0), vec2f(0.0, 150.0)) - 14.0, box_from(p, vec2f(0.0, 165.0), vec2f(74.0, 27.0), 12.0));
}
fn spanner(p: vec2f) -> f32 {
  let jaw = max(length(p - vec2f(0.0, 165.0)) - 47.0, -box_from(p, vec2f(0.0, 205.0), vec2f(20.0, 48.0), 4.0));
  let ring = max(length(p + vec2f(0.0, 185.0)) - 37.0, 19.0 - length(p + vec2f(0.0, 185.0)));
  return min(line_from(p, vec2f(0.0, -165.0), vec2f(0.0, 130.0)) - 17.0, min(jaw, ring));
}
fn driver(p: vec2f) -> f32 {
  return min(line_from(p, vec2f(0.0, -10.0), vec2f(0.0, 140.0)) - 20.0, line_from(p, vec2f(0.0, -150.0), vec2f(0.0, 0.0)) - 7.0);
}
fn tools(p: vec2f) -> f32 {
  return min(min(hammer(p - vec2f(-102.0, 470.0)), spanner(p - vec2f(-262.0, 440.0))), min(driver(p - vec2f(-376.0, 500.0)), hammer(p - vec2f(-500.0, 440.0))));
}
fn wall(p: vec2f) -> vec3f {
  let away = p - vec2f(1400.0, 420.0);
  let glow = exp(-0.0000016 * dot(away, away * vec2f(1.0, 1.3)));
  var c = (vec3f(0.018, 0.026, 0.034) + SUN * (0.09 * glow)) * (0.85 + 0.3 * clouds(0.006 * p));
  // Tools on the wall, far behind and out of focus.
  c *= 1.0 - 0.45 * soft(tools(p + vec2f(24.0, 18.0)) - 4.0, 32.0);
  c = mix(c, vec3f(0.036, 0.038, 0.042) + 0.032 * SUN, 0.60 * soft(tools(p), 20.0));
  // The window: evening, far away.
  let hole = box_from(p, vec2f(1480.0, 440.0), vec2f(385.0, 370.0), 6.0);
  c = mix(c, vec3f(0.062, 0.040, 0.028) + 0.035 * SUN, soft(hole - 32.0, 14.0));
  if (hole < 20.0) {
    var o = sky(p.y);
    o = mix(o, vec3f(0.045, 0.036, 0.050), soft(p.y - 150.0 - 40.0 * sin(0.0065 * p.x + 1.0) - 22.0 * sin(0.017 * p.x), 22.0));
    let t = p - vec2f(1330.0, 250.0);
    let tree = min(length(t * vec2f(1.0, 0.85)) - 92.0, line_from(t, vec2f(0.0, -150.0), vec2f(0.0)) - 9.0) + 34.0 * (clouds(0.03 * p) - 0.5);
    o = mix(o, vec3f(0.036, 0.032, 0.036), soft(tree, 20.0));
    let s = p - vec2f(1206.0, 236.0);
    o += vec3f(0.95, 0.50, 0.15) * exp(-0.00042 * dot(s, s)) + vec3f(0.32, 0.115, 0.025) * exp(-0.00004 * dot(s, s));
    c = mix(c, 0.70 * mix(vec3f(dot(o, vec3f(0.3, 0.6, 0.1))), o, 0.82), soft(hole, 16.0));
    let bars = min(abs(p.x - 1392.0) - 12.0, abs(p.y - 500.0) - 11.0);
    c = mix(c, vec3f(0.050, 0.033, 0.026), soft(hole, 16.0) * soft(bars, 9.0));
  }
  // A little of the table's light finds its way round its frame.
  let from_table = max(box_from(p, TABLE.xy, TABLE.zw + FRAME, 26.0), 0.0);
  return c + COOL * (0.065 * exp(-from_table / 20.0) + 0.032 * exp(-from_table / 120.0));
}
fn grain(p: vec2f) -> f32 {
  let w = clouds(p * vec2f(0.0035, 0.05));
  return 0.62 * (0.5 + 0.5 * sin(60.0 * w + 0.12 * p.y)) + 0.38 * noise(p * vec2f(0.02, 1.3));
}
/** The top of the bench seen flat, and its front. */
fn wood(p: vec2f) -> vec3f {
  let near = (FAR - p.y) / (FAR - NEAR);
  if (near < 1.0) {
    let depth = 1.0 / (1.25 - 0.62 * near);
    let g = grain(vec2f((p.x - 512.0) * depth + 700.0, 620.0 * depth));
    var c = mix(vec3f(0.105, 0.048, 0.020), vec3f(0.27, 0.135, 0.055), g) * (0.30 + 1.05 * smoothstep(-400.0, 1500.0, p.x));
    c += SUN * (0.14 * smoothstep(500.0, 1500.0, p.x) * (0.5 + 0.5 * g));
    let table = bell((p.x - TABLE.x) / 500.0) * (1.0 - near);
    return c + mix(vec3f(0.05, 0.08, 0.11), vec3f(0.14, 0.15, 0.15), 1.0 - view.filters) * table;
  }
  let below = NEAR - p.y;
  let c = mix(vec3f(0.050, 0.023, 0.010), vec3f(0.125, 0.060, 0.025), grain(vec2f(p.x, 0.9 * p.y + 400.0)));
  return c * (0.45 + 0.55 * smoothstep(-200.0, 1500.0, p.x)) * (1.0 - 0.45 * smoothstep(0.0, 70.0, below)) + SUN * (0.5 * bell(below / 3.0) * smoothstep(-200.0, 1300.0, p.x));
}
/** The shade of a thing on the bench: it stands from `a` to `b`. */
fn shade_on(p: vec2f, a: f32, b: f32, y: f32) -> f32 {
  let d = vec2f(max(max(a - 34.0 - p.x, p.x - b), 0.0), 2.4 * (p.y - y));
  return 1.0 - smoothstep(0.0, 34.0, length(d));
}
/** A slotted screw, its slot turned by `way`. */
fn screw(c: vec3f, z: vec2f, way: vec2f) -> vec3f {
  let r = length(z);
  if (r > 12.0) { return c; }
  let along = dot(z, way);
  let across = z.y * way.x - z.x * way.y;
  var k = vec3f(0.24, 0.26, 0.29) * (0.6 + 0.55 * dot(z, vec2f(0.6, 0.7)) / 9.0) + SUN * (0.5 * smoothstep(4.0, 9.0, z.x));
  k *= 1.0 - 0.82 * covers(max(abs(across) - 1.5, abs(along) - 6.5));
  return mix(c, k * (1.0 - 0.6 * smoothstep(7.5, 9.5, r)), covers(r - 9.0));
}
/** The table's steel frame, brushed along its sides. */
fn frame_steel(p: vec2f, outside: f32, inside: f32) -> vec3f {
  let q = p - TABLE.xy;
  let upright = abs(q.x) - TABLE.z > abs(q.y) - TABLE.w;
  let brushed = select(noise(p * vec2f(0.02, 0.9)), noise(p * vec2f(0.9, 0.02)), upright);
  let facing = select(select(-0.5, 0.45, q.y > 0.0), sign(q.x), upright);
  let outer = bell((outside + 3.0) / 2.2);
  let inner = bell((inside - 3.0) / 2.0);
  var c = vec3f(0.050, 0.058, 0.070) * (0.62 + 0.6 * brushed) + SUN * (0.09 * smoothstep(200.0, 1000.0, p.x) * brushed);
  c += SUN * (outer * max(0.0, facing) * 0.9 + inner * max(0.0, -facing) * 0.5) + COOL * (outer * max(0.0, -facing) * 0.2 + inner * 0.12);
  for (var k = 0; k < 8; k++) {
    let side = array<vec2f, 8>(vec2f(-1.0), vec2f(0.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 0.0), vec2f(1.0, 0.0), vec2f(-1.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0))[k];
    let turn = 0.6 * side.x + 1.1 * side.y;
    c = screw(c, q - side * (TABLE.zw + 0.5 * FRAME), vec2f(cos(turn), sin(turn)));
  }
  return c;
}
/** A steel rule up the left side of the frame, a line a millimetre. */
fn rule(p: vec2f) -> vec3f {
  let mm = (p.y - 30.0) / MILLIMETRE;
  let near = floor(mm + 0.5);
  let ten = near - 10.0 * floor(near / 10.0);
  let long_by = select(select(6.0, 9.0, ten == 5.0), 14.0, ten == 0.0);
  let mark = covers(max(abs(mm - near) * MILLIMETRE - 0.75, 45.0 - long_by - p.x)) * clamp(2.4 - view.pixel, 0.0, 1.0);
  return (vec3f(0.17, 0.175, 0.18) * (0.8 + 0.3 * noise(p * vec2f(0.9, 0.02)))) * (1.0 - 0.8 * mark) + SUN * (0.25 * bell((p.x - 44.0) / 1.6));
}
/** All that stands still. `bench` is the ground of the plain view (field-plastic.wgsl). */
fn room(p: vec2f) -> vec3f {
  var c = wall(p);
  if (p.y < FAR + 2.0) {
    var top = wood(p);
    if (p.y > NEAR) {
      top *= 1.0 - 0.6 * max(shade_on(p, 40.0, 180.0, STAND + 14.0), shade_on(p, 850.0, 985.0, STAND + 14.0));
    }
    c = mix(c, top, covers(p.y - FAR));
  }
  for (var side = -1.0; side < 2.0; side += 2.0) {
    let x = TABLE.x + 402.0 * side;
    if (p.y < 20.0) { c = mix(c, steel_bar((p.x - x) / 15.0), covers(max(abs(p.x - x) - 15.0, STAND + 14.0 - p.y))); }
    let foot = box_from(p, vec2f(x, STAND + 14.0), vec2f(64.0, 9.0), 5.0);
    let steel = vec3f(0.10, 0.11, 0.125) * (1.0 + 0.5 * smoothstep(-10.0, 8.0, p.y - STAND - 14.0)) + SUN * (0.4 * smoothstep(20.0, 64.0, p.x - x));
    c = mix(c, steel, covers(foot));
  }
  let outside = box_from(p, TABLE.xy, TABLE.zw + FRAME, 26.0);
  let inside = box_from(p, TABLE.xy, TABLE.zw, 10.0);
  if (outside < 2.0) {
    var steel = frame_steel(p, outside, inside);
    steel = mix(steel, rule(p), covers(box_from(p, vec2f(35.0, 378.5), vec2f(10.0, 328.0), 2.0)));
    c = mix(c, steel, covers(outside));
  }
  if (inside < 2.0) {
    let q = p - TABLE.xy;
    let rim = smoothstep(-26.0, 0.0, inside) * mix(0.4, 1.0, smoothstep(-250.0, 250.0, q.y));
    // The window in the filter's glass.
    let glass = vec3f(0.010, 0.011, 0.014) * smoothstep(0.55, 1.0, sin(0.0062 * (0.7 * p.x + p.y) + 0.6));
    let dark = vec3f(0.0034, 0.0050, 0.0088) * (1.5 + 1.4 * exp(-0.000011 * dot(q, q))) + glass;
    let lit = vec3f(0.42, 0.46, 0.48) * (0.62 + 0.38 * exp(-0.000006 * dot(q, q))) + glass;
    var pane = mix(lit, dark, view.filters) * (1.0 - 0.6 * rim);
    // What holds the steel parts: an arm for the hook, and feet for the lower grips.
    let shape = u32(hanger.shape);
    if (shape == 0u) {
      pane = mix(pane, 0.9 * steel_bar((p.x - 512.0) / 20.0), covers(max(abs(p.x - 512.0) - 20.0, 625.0 - p.y)));
    } else if (shape > 2u) {
      for (var side = -1.0; side < 2.0; side += 2.0) {
        let x = 512.0 + 190.0 * side;
        pane = mix(pane, 0.9 * steel_bar((p.x - x) / 16.0), covers(max(abs(p.x - x) - 16.0, p.y - 90.0)));
      }
    }
    c = mix(c, pane, covers(inside));
  }
  return c;
}
@fragment fn room_fragment(in: Sheet) -> @location(0) vec4f { return vec4f(seen(room(in.home)), 1.0); }
@fragment fn kept_fragment(in: Sheet) -> @location(0) vec4f { return textureLoad(kept, vec2i(in.at.xy), 0); }

/** What moves, a rectangle each. */
struct Prop {
  @builtin(position) at: vec4f,
  @location(0) p: vec2f,
  @location(1) @interpolate(flat) what: u32,
  @location(2) @interpolate(flat) held: vec2f, // how far the place it is fixed to has moved
}
const SCREW = 0u;
const SHADE = 1u;
const CRANK = 2u;
const HANGER = 3u;
const SPARE = 4u;
const DUST = 5u;
/** Where the hand turns the right gear, and its axle. */
const GEAR = vec4f(714.0, 384.0, 873.6, 445.4);
/** Where the screw pulls or presses: the top of the upper plate. */
fn screw_foot() -> vec2f { return vec2f(512.0, select(700.0, 696.0, hanger.shape > 4.5)); }
@vertex fn prop_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) what: u32) -> Prop {
  let corner = array<vec2f, 6>(vec2f(-1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0))[k];
  var out: Prop;
  out.what = what;
  var middle = vec2f(0.0);
  var size = vec2f(0.0);
  var place = vec2f(0.0);
  let shape = u32(hanger.shape);
  switch what {
    case SCREW: {
      if (shape > 2u) {
        let foot = screw_foot();
        out.held = moved_at(vec2u(vec2f(foot.x, foot.y - 8.0)));
        middle = 0.5 * (foot + out.held + vec2f(512.0, 900.0));
        size = vec2f(50.0 + 0.5 * abs(out.held.x), 0.5 * abs(900.0 - foot.y - out.held.y) + 14.0);
      }
    }
    case SHADE: {
      middle = vec2f(512.0, 0.5 * (FAR + NEAR));
      size = vec2f(700.0, 0.5 * (FAR - NEAR));
    }
    case CRANK: {
      if (shape == 1u) {
        out.held = moved_at(vec2u(GEAR.zw));
        middle = 0.5 * (GEAR.xy + GEAR.zw + out.held);
        size = vec2f(140.0, 90.0);
      }
    }
    case HANGER: {
      if (hanger.shown > 0.0) {
        middle = vec2f(0.0, -124.0);
        size = vec2f(106.0, 136.0);
        if (hanger.hangs > 0.0) { out.held = moved_at(vec2u(HANGS)); }
      }
    }
    case SPARE: {
      if (hanger.spare > 0.0) {
        middle = vec2f(WAITS, STAND + 60.0);
        size = vec2f(116.0, 66.0);
      }
    }
    default: {
      middle = vec2f(1075.0, 300.0);
      size = vec2f(330.0, 400.0);
    }
  }
  out.p = middle + corner * size;
  place = out.p;
  if (what == HANGER) { place = hanger.ring + out.held + vec2f(hanger.way.x * place.x - hanger.way.y * place.y, hanger.way.y * place.x + hanger.way.x * place.y); }
  out.at = placed(place);
  return out;
}
fn over(under: vec4f, c: vec3f, cover: f32) -> vec4f { return under * (1.0 - cover) + vec4f(seen(c), 1.0) * cover; }

/** A threaded rod from the upper plate through a brass nut on the frame. */
fn screw_drawn(p: vec2f, held: vec2f) -> vec4f {
  let foot = screw_foot() + held;
  let far_end = vec2f(512.0, max(902.0, foot.y + 40.0));
  let way = normalize(far_end - foot);
  let q = p - foot;
  let along = dot(q, way);
  let n = (q.x * way.y - q.y * way.x) / 13.0;
  // The thread goes along with the rod, and climbs a little from side to side.
  let thread = 0.5 + 0.5 * sin(0.9 * (along + 3.0 * n));
  var c = over(vec4f(0.0), steel_bar(n) * mix(1.0, 0.55 + 0.6 * thread, clamp(3.0 - view.pixel, 0.0, 1.0)), covers(max(abs(n) * 13.0 - 13.0 + 0.8 * thread, -along - 6.0)));
  c = over(c, steel_bar(n * 13.0 / 25.0), covers(box_from(vec2f(13.0 * n, along), vec2f(0.0, 4.0), vec2f(25.0, 9.0), 3.0)));
  let nut = vec2f(512.0, TABLE.y + TABLE.w + 14.0);
  let k = (p - nut) / vec2f(44.0, 11.0);
  // The nut turns once for every six millimetres that the rod goes.
  let knurl = 0.5 + 0.5 * sin(28.0 * asin(clamp(k.x, -1.0, 1.0)) + 1.1 * held.y);
  return over(c, brass_disc(k) * (0.7 + 0.4 * knurl), covers(box_from(p, nut, vec2f(44.0, 11.0), 3.0)));
}
fn crank_drawn(p: vec2f, held: vec2f) -> vec4f {
  let end = GEAR.zw + held;
  let d = end - GEAR.xy;
  let way = normalize(d);
  let q = p - GEAR.xy;
  let across = q.x * way.y - q.y * way.x;
  let arm = line_from(p, GEAR.xy, end) - 11.0;
  var c = over(vec4f(0.0), steel_bar(clamp(across / 11.0, -1.0, 1.0)), covers(arm));
  let z = (p - end) / 22.0;
  let r = length(z);
  let bright = pow(max(0.0, dot(vec3f(z, sqrt(max(0.0, 1.0 - r * r))), normalize(vec3f(0.5, 0.45, 0.74)))), 20.0);
  let knob = vec3f(0.62, 0.36, 0.09) * (0.08 + 0.3 * sqrt(max(0.0, 1.0 - r * r))) + vec3f(0.7, 0.54, 0.27) * bright + SUN * (0.4 * smoothstep(0.55, 1.0, r) * max(0.0, z.x));
  c = over(c, knob, covers(22.0 * r - 22.0));
  return c;
}
/** Brass discs on each other from `low` on. */
fn discs(under: vec4f, p: vec2f, low: f32, count: f32) -> vec4f {
  let k = clamp(floor((p.y - low) / HIGH), 0.0, count - 1.0);
  // Nobody stacks them quite straight.
  let middle = vec2f(2.4 * sin(2.3 * k + 1.0), low + (k + 0.5) * HIGH);
  let at = p - middle;
  return over(under, brass_disc(at / vec2f(DISC, 0.5 * HIGH)), covers(box_from(at, vec2f(0.0), vec2f(DISC, 0.5 * HIGH - 0.4), 2.5)));
}
fn hanger_drawn(p: vec2f) -> vec4f {
  // The ring lies round the hook, seen nearly from its side, so only its near half shows.
  let d = box_from(p, vec2f(0.0, -68.0), vec2f(RING, 68.0), RING);
  let n = clamp(d / 4.4, -1.0, 1.0) * select(-1.0, 1.0, p.x > 0.0);
  var c = over(vec4f(0.0), steel_bar(n), covers(abs(d) - 4.4));
  c = over(c, steel_bar(p.x / 5.0), covers(box_from(p, vec2f(0.0, -0.5 * (134.0 + FOOT)), vec2f(5.0, 0.5 * (FOOT - 134.0)), 2.0)));
  c = over(c, brass_disc((p - vec2f(0.0, -138.0)) / vec2f(12.0, 7.0)), covers(box_from(p, vec2f(0.0, -138.0), vec2f(12.0, 7.0), 3.0)));
  c = over(c, brass_disc((p - vec2f(0.0, 0.5 * (-DISCS - FOOT))) / vec2f(58.0, 3.5)), covers(box_from(p, vec2f(0.0, 0.5 * (-DISCS - FOOT)), vec2f(58.0, 3.0), 2.0)));
  if (hanger.count > 0.0) { c = discs(c, p, -DISCS, hanger.count); }
  return c;
}
@fragment fn prop_fragment(in: Prop) -> @location(0) vec4f {
  let p = in.p;
  switch in.what {
    case SCREW: { return screw_drawn(p, in.held); }
    case SHADE: {
      var dark = 0.0;
      if (hanger.spare > 0.0) { dark = shade_on(p, WAITS - DISC, WAITS + DISC, STAND); }
      if (hanger.shown > 0.0) {
        // The higher it hangs, the paler and wider.
        let foot = hanger.ring - FOOT * vec2f(-hanger.way.y, hanger.way.x);
        dark = max(dark, shade_on(p, foot.x - DISC, foot.x + DISC, STAND) / (1.0 + 0.012 * max(0.0, foot.y - STAND)));
      }
      return vec4f(0.0, 0.0, 0.0, 0.6 * dark);
    }
    case CRANK: { return crank_drawn(p, in.held); }
    case HANGER: { return hanger_drawn(p); }
    case SPARE: {
      // A blow on the bench makes them hop.
      let hop = min(1.0, hanger.hard) * 9.0 * abs(sin(32.0 * hanger.since)) * exp(-9.0 * hanger.since);
      return discs(vec4f(0.0), p - vec2f(WAITS, 0.0), STAND + hop, hanger.spare);
    }
    default: {
      // Dust in the light of the low sun, right of the table.
      let q = p + vec2f(7.0 * sin(0.21 * hanger.time + 0.01 * p.y), -5.0 * hanger.time);
      let g = floor(q / 58.0);
      let h = hash(g + vec2f(91.0, 17.0));
      let spot = (g + 0.2 + 0.6 * vec2f(hash(g.yx), hash(g + vec2f(5.0, 9.0)))) * 58.0;
      let free = smoothstep(20.0, 60.0, box_from(p, TABLE.xy, TABLE.zw + FRAME, 26.0)) * smoothstep(0.0, 60.0, 330.0 - abs(p.x - 1075.0));
      let shines = step(0.72, h) * (0.5 + 0.5 * sin(0.8 * hanger.time + 40.0 * h));
      return vec4f(SUN * (0.13 * bell(length(q - spot) / 1.7) * free * shines), 0.0);
    }
  }
}

/** The head of a bolt with six sides on its washer. */
fn bolt(q: vec2f, r: f32) -> vec3f {
  let d = length(q);
  let way = q / max(d, 1e-3);
  let streaks = pow(abs(dot(way, vec2f(0.73, 0.68))), 10.0) * vec3f(0.36, 0.36, 0.38) + pow(abs(dot(way, vec2f(0.62, -0.78))), 14.0) * 0.22 * SUN;
  var c = vec3f(0.12, 0.135, 0.155) * (0.8 + 0.2 * sin(2.4 * d)) + streaks;
  let six = max(abs(q.x), 0.5 * abs(q.x) + 0.866 * abs(q.y)) / r;
  let lit = 0.5 + 0.5 * dot(q, vec2f(0.6, 0.8)) / (0.6 * r);
  let slant = vec3f(0.10, 0.11, 0.13) + vec3f(0.36, 0.36, 0.37) * lit * lit + SUN * (0.35 * smoothstep(0.1, 1.0, q.x / (0.6 * r)));
  let head = mix(slant, vec3f(0.21, 0.225, 0.25) * (0.6 + 0.7 * lit), 1.0 - smoothstep(0.42, 0.48, six));
  c = mix(c * (1.0 - 0.65 * (1.0 - smoothstep(0.60, 0.70, six))), head, covers((six - 0.6) * r));
  return c;
}
/** The steel parts of each shape, with their edges turned to the light. `deep` is how far inside its edge a place lies. */
fn steel_at(p: vec2f, deep: f32, facing: vec2f) -> vec3f {
  let shape = u32(hanger.shape);
  let edge = 1.0 - smoothstep(1.0, 7.0, deep);
  let window = max(0.0, dot(facing, vec2f(0.95, 0.3)));
  let above = max(0.0, dot(facing, vec2f(-0.35, 0.94)));
  let rim = edge * (SUN * (0.55 * window) + COOL * (0.20 * above)) - 0.05 * edge;
  if (shape == 0u) { return bolt(p - vec2f(512.0, 624.6), 41.0) + rim; }
  if (shape == 1u) { return bolt(p - vec2f(select(714.0, 304.0, p.x < 512.0), 384.0), 50.0) + rim; }
  if (shape == 2u) {
    // A nut on its bolt, whose end is seen.
    let q = p - vec2f(240.6, 409.6);
    let r = length(q);
    let lit = 0.5 + 0.5 * dot(q, vec2f(0.6, 0.8)) / 67.0;
    let face = vec3f(0.13, 0.145, 0.165) * (0.65 + 0.7 * lit) * (0.94 + 0.06 * sin(1.9 * r));
    let thread = vec3f(0.10, 0.11, 0.125) * (0.8 + 0.6 * lit) + 0.05 * sin(1.6 * r);
    return mix(mix(face, vec3f(0.018), covers(r - 40.0)), thread, covers(r - 34.0)) + rim;
  }
  // Grips and plates, brushed from side to side.
  let brushed = noise(p * vec2f(0.02, 0.9));
  let middle = select(vec2f(102.4, 665.6), vec2f(92.2, 655.4), shape == 5u);
  let y = p.y - select(middle.x, middle.y, p.y > 384.0);
  var c = vec3f(0.085, 0.097, 0.114) * (0.65 + 0.6 * brushed) + vec3f(0.12) * bell((y - 13.0) / 9.0) + SUN * (0.10 * smoothstep(450.0, 850.0, p.x) * brushed);
  for (var k = -1.0; k < 2.0; k += 2.0) {
    c = screw(c, vec2f(p.x - 512.0 - 262.0 * k, y), vec2f(0.8, 0.6 * k));
    c = screw(c, vec2f(p.x - 512.0 - 130.0 * k, y), vec2f(0.3 * k, 0.95));
  }
  return c + max(rim, vec3f(-0.04));
}
/** The plastic in the workshop: clear, with a thick edge that bends what is behind it, and the stripes where it is loaded. */
@fragment fn piece_fragment(in: Sheet) -> @location(0) vec4f {
  let depth = depth_of(in.home);
  let cover = smoothstep(0.0, 1.0, max(depth.x, depth.y) / view.pixel);
  let own = stress_of(in.home);
  let light = stripes(view.delay * length(own));
  let right = depth_of(in.home + vec2f(1.0, 0.0));
  let up = depth_of(in.home + vec2f(0.0, 1.0));
  // Which way is out, for the plastic and for the steel.
  let slope = vec2f(depth.x - right.x, depth.x - up.x);
  let out = slope / max(length(slope), 1e-3);
  let steel_slope = vec2f(depth.y - right.y, depth.y - up.y);
  let bevel = 1.0 - smoothstep(0.0, EDGE, depth.x);
  // In the edge one sees what lies further out, and the stripes from further in.
  let t = clamp(depth.x / EDGE, 0.0, 1.0);
  let inner = stripes(view.delay * length(stress_of(in.home - out * (14.0 * (1.0 - t)))));
  let there = clamp(in.at.xy + (out.x * view.across + out.y * view.up) * (22.0 * bevel * (1.0 - t)), vec2f(0.0), view.raster - 1.0);
  let behind = textureLoad(kept, vec2i(there), 0).rgb;
  // Where the piece is now, not where its plastic was: stripes need the table's filtered light behind them.
  let pixel = in.at.xy - view.origin;
  let det = view.across.x * view.up.y - view.across.y * view.up.x;
  let p = vec2f(pixel.x * view.up.y - pixel.y * view.up.x, view.across.x * pixel.y - view.across.y * pixel.x) / det;
  let lit = soft(box_from(p, TABLE.xy, TABLE.zw, 10.0), 2.0) * view.filters;
  let window = max(0.0, dot(out, vec2f(0.9, 0.43)));
  let shade = max(0.0, dot(out, vec2f(-0.8, 0.5)));
  let line = bell((depth.x - 13.0) / 1.5);
  let rim = bell((depth.x - 1.6) / 1.5);
  let gleam = smoothstep(0.55, 1.0, sin(0.013 * (0.7 * in.home.x + in.home.y) - 1.1)) * (1.0 - bevel);
  var glow = mix(light * (0.93 - 0.28 * bevel), 0.75 * inner, 0.7 * bevel) * lit;
  glow += SUN * (window * (0.80 * rim + 0.24 * line + 0.08 * bevel)) + COOL * (shade * (0.42 * rim + 0.16 * line + 0.05 * bevel) + 0.07 * rim + 0.035 * line);
  glow += vec3f(0.008, 0.012, 0.017) + vec3f(0.032, 0.029, 0.032) * gleam;
  var c = behind * (0.90 - mix(0.55, 0.22, view.filters) * bevel) * (1.0 - 0.75 * lit * max(light.r, max(light.g, light.b))) + seen(glow);
  let steel = steel_at(in.home, depth.y, steel_slope / max(length(steel_slope), 1e-3));
  // Steel reaches a little over the plastic beside it, as in `cell_fragment`.
  c = mix(c, seen(steel), smoothstep(0.0, 1.0, (depth.y + LAP) / view.pixel));
  return vec4f(c * cover, cover);
}
