// A Stirling engine cut along its axis (runtime/field-stirling.ts), in millimetres from the inside of its hot end, y down.
// The room and what stands still are drawn once for a view and kept; the engine's moving parts, the flame, the ice, the glow
// and the frost are drawn over them, and the air as dots over those.
struct View {
  across: vec2f, down: vec2f, middle: vec2f, raster: vec2f, // pixels: a millimetre right and down, where 0 is, the view
  pixel: f32, angle: f32, swing: f32, time: f32, // millimetres in a pixel; the piston's crank and its throw; seconds
  under: f32, brake: f32, mesh: f32, frost: f32, // 0 air, 1 flame, 2 ice; the brake 0 to 1; 1 with the mesh; how white the end is
  hot: f32, cold: f32, displacer: f32, piston: f32, // kelvin of the ends; where the displacer and the piston's face begin
  spare: vec4f,
  gas: array<vec4f, CELLS>, // kelvin of each cell, and which shares of all the air, counted from the hot end, are in it
}
@group(0) @binding(0) var<uniform> view: View;
@group(1) @binding(0) var kept: texture_2d<f32>;

const ROUND = 6.2831853;
const BENCH = 130.0; // the top of the bench
const FRONT = 188.0; // where its front edge begins
const COLLAR = 92.0; // where the steel cap ends and the finned body begins
const WHEEL = 110.0;

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn square(x: f32) -> f32 { return x * x; }
fn cover(depth: f32) -> f32 { return clamp(depth / view.pixel + 0.5, 0.0, 1.0); }
fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), w.x), w.y);
}
/** How deep a point lies in a box with round corners, below 0 outside. */
fn box(p: vec2f, low: vec2f, high: vec2f, round: f32) -> f32 {
  let q = abs(p - 0.5 * (low + high)) - 0.5 * (high - low) + round;
  return round - length(max(q, vec2f(0.0))) - min(max(q.x, q.y), 0.0);
}
fn bar(p: vec2f, a: vec2f, b: vec2f, wide_a: f32, wide_b: f32) -> f32 {
  let way = b - a;
  let t = clamp(dot(p - a, way) / dot(way, way), 0.0, 1.0);
  return mix(wide_a, wide_b, t) - length(p - a - way * t);
}

// The light: a window on the left behind, high.
const DAY = vec3f(1.0, 0.95, 0.86);
/** Round metal seen from the side: how it shines `u` of the way from its upper to its lower edge. */
fn turned(u: f32, p: vec2f, tone: vec3f) -> vec3f {
  let streak = 0.93 + 0.14 * noise(vec2f(p.x * 0.05, p.y * 9.0));
  let bright = 0.16 + 0.95 * exp(-square((u - 0.24) / 0.13)) + 0.42 * smoothstep(0.75, 0.15, u) + 0.22 * exp(-square((u - 0.93) / 0.06));
  return light_of(tone) * bright * streak * DAY;
}
/** Metal cut through: flat, bright, with the fine marks of the saw. */
fn cut(p: vec2f, tone: vec3f, depth: f32) -> vec3f {
  let marks = 0.94 + 0.10 * noise(vec2f((p.x + p.y) * 2.6, (p.x - p.y) * 0.10));
  return light_of(tone) * marks * (0.82 + 0.45 * smoothstep(0.7, 0.0, depth)) * DAY;
}
const STEEL = vec3f(0.74, 0.76, 0.79);
const ALUMINIUM = vec3f(0.86, 0.87, 0.88);
const BRASS = vec3f(0.90, 0.70, 0.36);
const IRON = vec3f(0.17, 0.27, 0.25);

/** Out of the window, far out of focus: a garden in the morning. */
fn garden(p: vec2f) -> vec3f {
  let q = p * 0.011;
  let high = smoothstep(70.0, -170.0, p.y);
  var c = mix(vec3f(0.17, 0.25, 0.15), vec3f(0.62, 0.72, 0.74), smoothstep(0.35, 0.95, high + 0.35 * (noise(q * 1.3 + 3.0) - 0.5)));
  c = mix(c, vec3f(0.36, 0.44, 0.20), 0.55 * smoothstep(0.45, 0.8, noise(q * 2.1 + 9.0)) * (1.0 - high));
  // Lights that the leaves let through, as large soft discs.
  for (var k = 0; k < 14; k++) {
    let at = vec2f(-190.0 + 470.0 * hash(vec2f(f32(k), 3.0)), -170.0 + 210.0 * hash(vec2f(f32(k), 8.0)));
    let size = 13.0 + 15.0 * hash(vec2f(f32(k), 5.0));
    c += vec3f(0.17, 0.17, 0.09) * smoothstep(size, size - 5.0, length(p - at)) * hash(vec2f(f32(k), 1.0));
  }
  return light_of(c);
}
fn wood(p: vec2f) -> vec3f {
  let deep = 260.0 / (p.y - BENCH + 95.0);
  let q = vec2f((p.x - 190.0) * deep * 0.02, 5.0 * deep);
  let ring = noise(vec2f(q.x * 0.5, q.y * 3.0));
  let grain = 0.6 * noise(vec2f(q.x * 2.2, q.y * 46.0 + 9.0 * ring)) + 0.4 * noise(vec2f(q.x * 9.0, q.y * 150.0));
  let bands = 0.5 + 0.5 * sin(ROUND * (q.y * 2.4 + 1.9 * ring));
  return mix(vec3f(0.25, 0.165, 0.11), vec3f(0.50, 0.355, 0.235), 0.2 + 0.45 * grain + 0.3 * bands * ring);
}
fn room(p: vec2f) -> vec3f {
  var c: vec3f;
  if (p.y < BENCH - 24.0) {
    // The wall right of the window, in its own shade.
    let wall = vec3f(0.27, 0.30, 0.31) * (0.72 + 0.35 * smoothstep(620.0, 260.0, p.x)) * (0.97 + 0.05 * noise(p * 0.35));
    c = light_of(wall);
    let pane = min(262.0 - p.x, 70.0 - p.y);
    let bars = max(5.0 - abs(p.x - 46.0), 4.0 - abs(p.y + 118.0));
    let frame = max(cover(12.0 - abs(pane + 0.0)), cover(bars) * step(0.0, pane));
    c = mix(c, 0.62 * garden(p), cover(pane));
    let round_edge = 0.65 + 0.5 * noise(p * vec2f(0.02, 0.4)) * 0.2 + 0.25 * smoothstep(12.0, 0.0, abs(pane));
    c = mix(c, light_of(vec3f(0.47, 0.48, 0.46)) * round_edge, frame);
    // The sill, then the wall down to the bench.
    c = mix(c, light_of(vec3f(0.55, 0.56, 0.53)) * (1.0 - 0.45 * smoothstep(78.0, 88.0, p.y)), cover(box(p, vec2f(-400.0, 76.0), vec2f(284.0, 88.0), 2.0)));
    c *= 1.0 - 0.45 * smoothstep(88.0, 130.0, p.y);
  } else {
    let edge = p.y > FRONT;
    let way = vec2f(p.x, min(p.y, FRONT));
    let near = way + vec2f(0.0, 24.0);
    c = light_of(wood(near)) * mix(1.25, 0.65, smoothstep(-150.0, 560.0, p.x)) * DAY;
    // The window lies on the varnish.
    let gleam = smoothstep(290.0, 180.0, p.x + 0.4 * (p.y - BENCH)) * exp(-max(0.0, p.y - BENCH + 24.0) / 34.0);
    c += 0.13 * light_of(vec3f(0.75, 0.80, 0.76)) * gleam * (0.55 + 0.9 * noise(p * vec2f(0.05, 1.3)));
    if (edge) { c *= 0.34 + 0.35 * exp(-(p.y - FRONT) / 2.0); }
    c += light_of(vec3f(0.6, 0.5, 0.38)) * 0.5 * smoothstep(1.0, 0.0, abs(p.y - FRONT));
  }
  return c;
}
/** What lies on the bench: a box of matches, 53 mm long, and a steel rule. */
fn things(under: vec3f, p: vec2f) -> vec3f {
  var c = under;
  let m = p - vec2f(-104.0, 125.0);
  c *= 1.0 - 0.55 * smoothstep(9.0, -2.0, -box(m, vec2f(2.0, 11.0), vec2f(62.0, 17.0), 3.0)) * step(-4.0, m.y);
  c = mix(c, light_of(vec3f(0.80, 0.70, 0.50)) * (0.75 + 0.2 * noise(m * vec2f(0.1, 2.0))), cover(box(m, vec2f(0.0), vec2f(53.0, 14.5), 0.5)));
  c = mix(c, light_of(vec3f(0.33, 0.17, 0.13) * (0.8 + 0.4 * hash(floor(m * 1.4)))), cover(box(m, vec2f(0.0, 2.6), vec2f(53.0, 11.9), 0.2)));
  // Its top, seen from a little above.
  let top = box(vec2f(m.x - 0.7 * m.y - 6.0 + 6.0, m.y), vec2f(0.0, -9.0), vec2f(53.0, 0.0), 0.3);
  c = mix(c, light_of(vec3f(0.72, 0.33, 0.20)) * (0.95 + 0.25 * smoothstep(0.0, -9.0, m.y)), cover(top));
  c = mix(c, light_of(vec3f(0.90, 0.82, 0.62)), 0.9 * cover(min(top - 1.5, 7.0 - abs(m.x - 0.7 * m.y - 26.0))));
  let r = p - vec2f(60.0, 163.0);
  let rule = box(r, vec2f(0.0), vec2f(300.0, 11.0), 0.6);
  c *= 1.0 - 0.45 * smoothstep(3.5, -1.0, -box(r, vec2f(1.0, 2.0), vec2f(303.0, 13.0), 1.0));
  if (rule > -view.pixel) {
    var s = light_of(vec3f(0.70, 0.71, 0.71)) * (0.55 + 0.75 * exp(-square((r.x - 70.0) / 60.0)) + 0.1 * noise(r * vec2f(0.03, 5.0)));
    let mark = round(r.x);
    let tall = select(select(2.4, 3.6, abs(mark % 5.0) < 0.5), 5.2, abs(mark % 10.0) < 0.5);
    let line = cover(0.16 - abs(r.x - mark)) * step(r.y, tall) * step(4.5, r.x) * step(r.x, 296.0);
    s *= 1.0 - 0.85 * line * clamp(0.45 / view.pixel, 0.0, 1.0);
    c = mix(c, s, cover(rule));
  }
  return c;
}
/** The burner under the cap: a brass bowl with a wick. */
fn burner(under: vec3f, p: vec2f) -> vec3f {
  var c = under;
  let q = p - vec2f(24.0, 0.0);
  c *= 1.0 - 0.5 * smoothstep(34.0, 10.0, length((q - vec2f(4.0, 131.0)) * vec2f(1.0, 4.0)));
  let bowl = min(box(q, vec2f(-27.0, 96.0), vec2f(27.0, BENCH), 11.0), BENCH - p.y);
  c = mix(c, turned(clamp((q.x + 27.0) / 54.0, 0.0, 1.0), p.yx, BRASS) * (0.75 + 0.35 * smoothstep(118.0, 98.0, p.y)), cover(bowl));
  c = mix(c, turned(clamp((q.x + 9.0) / 18.0, 0.0, 1.0), p.yx, BRASS), cover(box(q, vec2f(-9.0, 84.0), vec2f(9.0, 97.0), 1.5)));
  c = mix(c, light_of(vec3f(0.55, 0.38, 0.17)) * step(0.5, fract(q.y * 0.5)), 0.4 * cover(box(q, vec2f(-9.0, 86.0), vec2f(9.0, 94.0), 0.5)));
  return mix(c, light_of(vec3f(0.80, 0.77, 0.68)) * (0.5 + 0.5 * noise(q * vec2f(1.6, 0.3))), cover(box(q, vec2f(-6.0, 76.0), vec2f(6.0, 85.0), 2.0)));
}
/** What carries the engine: the bed with its two stands. */
fn bed(under: vec3f, p: vec2f) -> vec3f {
  var c = under;
  c *= 1.0 - 0.6 * smoothstep(12.0, -3.0, -box(p, vec2f(112.0, 128.0), vec2f(544.0, 137.0), 5.0));
  let paint = light_of(IRON) * (0.9 + 0.25 * noise(p * 0.9)) * DAY;
  // The stand of the cylinder and that of the shaft, wider towards the bed.
  let y = clamp((p.y - 30.0) / 88.0, 0.0, 1.0);
  let one = min(14.0 + 20.0 * y * y - abs(p.x - 158.0), min(p.y - 28.0, 119.0 - p.y));
  let two = min(15.0 + 26.0 * y * y - abs(p.x - CRANK), min(p.y + 20.0, 119.0 - p.y));
  for (var k = 0; k < 2; k++) {
    let depth = select(two, one, k == 0);
    let off = p.x - select(CRANK, 158.0, k == 0);
    c = mix(c, paint * (0.75 + 1.5 * smoothstep(3.0, 0.5, depth) * step(off, 0.0) + 0.5 * smoothstep(20.0, -30.0, off)), cover(depth));
  }
  c = mix(c, turned(clamp((p.x - CRANK - 146.0) / 8.0, 0.0, 1.0), p.yx, STEEL), cover(box(p, vec2f(CRANK + 146.0, 0.0), vec2f(CRANK + 154.0, 119.0), 0.5)));
  let slab = box(p, vec2f(108.0, 117.0), vec2f(538.0, BENCH), 2.5);
  c = mix(c, paint * (0.8 + 3.0 * smoothstep(2.6, 0.4, p.y - 117.0)), cover(slab));
  for (var k = 0; k < 4; k++) {
    let at = vec2f(array<f32, 4>(122.0, 194.0, 326.0, 502.0)[k], 117.0);
    c = mix(c, turned(clamp((p.x - at.x + 5.0) / 10.0, 0.0, 1.0), p, STEEL), cover(box(p, at + vec2f(-5.0, -5.0), at + vec2f(5.0, 0.6), 1.0)));
  }
  return c;
}
/** How deep a point lies in the steel of the cap. */
fn cap_depth(p: vec2f) -> f32 {
  let outer = box(p, vec2f(-2.6, -BORE - 2.6), vec2f(COLLAR + 30.0, BORE + 2.6), 5.0);
  let inner = box(p, vec2f(0.0, -BORE), vec2f(COLLAR + 60.0, BORE), 2.6);
  return min(min(outer, -inner), COLLAR + 6.0 - p.x);
}
/** The cylinder with its fins, cut open: what is behind it, then its cut walls. */
fn cylinder(under: vec3f, p: vec2f) -> vec3f {
  var c = under;
  let y = abs(p.y);
  // The bore's far wall.
  let inside = box(p, vec2f(0.0, -BORE), vec2f(OPEN_END, BORE), 1.0);
  c = mix(c, turned(clamp(0.5 + p.y / (2.0 * BORE), 0.0, 1.0), p, vec3f(0.34, 0.36, 0.39)) * 0.34, cover(inside));
  c = mix(c, cut(p, STEEL, cap_depth(p)), cover(cap_depth(p)));
  // Fins of aluminium, round the cold part.
  let start = COLLAR + 6.0;
  let at = p.x - start;
  let fin_at = clamp(round((at - 6.0) / 7.0), 1.0, 15.0) * 7.0 + 6.0;
  let fin = min(1.25 + 0.012 * (56.0 - y) - abs(at - fin_at), min(56.0 - y, y - BORE));
  // Between the fins one sees the far side of the ones behind.
  let far = min(min(at - 12.0, 112.0 - at), min(53.0 - y, y - BORE));
  c = mix(c, light_of(ALUMINIUM) * (0.05 + 0.10 * smoothstep(0.0, -53.0, p.y)) * DAY, cover(far));
  let body = min(min(p.x - COLLAR, OPEN_END - p.x), min(y - BORE, BORE + 5.0 - y));
  let flange = max(box(vec2f(p.x, y), vec2f(COLLAR, BORE), vec2f(COLLAR + 9.0, 50.0), 1.0), box(vec2f(p.x, y), vec2f(OPEN_END - 7.0, BORE), vec2f(OPEN_END, 41.0), 1.0));
  let metal = max(max(body, flange), fin);
  c = mix(c, cut(p, ALUMINIUM, metal) * mix(1.0, 0.72, smoothstep(-50.0, 50.0, p.y)), cover(metal));
  // A bolt through each side of the flange.
  let bolt = max(box(vec2f(p.x, y), vec2f(COLLAR - 5.0, 41.0), vec2f(COLLAR, 47.5), 0.8), box(vec2f(p.x, y), vec2f(COLLAR - 7.0, 42.8), vec2f(COLLAR + 13.0, 45.8), 0.6));
  return mix(c, turned(clamp((y - 41.0) / 6.5, 0.0, 1.0), p, STEEL), cover(bolt));
}

struct Place { @builtin(position) at: vec4f, @location(0) p: vec2f, }
@vertex fn view_vertex(@builtin(vertex_index) k: u32) -> Place {
  let corner = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let offset = corner * view.raster - view.middle;
  let size = view.across.x * view.down.y - view.across.y * view.down.x;
  let p = vec2f(offset.x * view.down.y - offset.y * view.down.x, view.across.x * offset.y - view.across.y * offset.x) / size;
  return Place(vec4f(corner * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), p);
}
@fragment fn still_fragment(in: Place) -> @location(0) vec4f {
  let c = cylinder(bed(things(room(in.p), in.p), in.p), in.p);
  return vec4f(sqrt(clamp(c, vec3f(0.0), vec3f(1.0))) + (hash(in.at.xy) - 0.5) / 1023.0, 1.0);
}

/** The colour of air by its warmth: pale as the room, blue where it is colder, amber and red where it is hotter. */
fn warmth(kelvin: f32) -> vec3f {
  let off = kelvin - 293.0;
  let pale = vec3f(0.66, 0.74, 0.74);
  if (off < 0.0) { return mix(pale, vec3f(0.08, 0.40, 1.0), clamp(sqrt(-off / 45.0), 0.0, 1.0)); }
  let t = clamp(sqrt(off / 560.0), 0.0, 1.0);
  return mix(mix(pale, vec3f(1.0, 0.60, 0.20), clamp(2.0 * t, 0.0, 1.0)), vec3f(1.0, 0.17, 0.03), clamp(2.0 * t - 1.0, 0.0, 1.0));
}
/** What metal so hot sends out. */
fn glow(kelvin: f32) -> vec3f {
  let t = clamp((kelvin - 700.0) / 420.0, 0.0, 1.6);
  return vec3f(1.5, 0.30 * t, 0.05 * t * t) * t * t;
}
/** Which cell of the air lies so far along the gap, 0 to 1. */
fn cell_along(share: f32) -> f32 {
  return clamp(2.0 + (share - ENDS) / (1.0 - 2.0 * ENDS) * f32(CELLS - 4), 1.0, f32(CELLS - 2));
}
fn wheel(under: vec3f, p: vec2f) -> vec3f {
  let q = p - vec2f(CRANK, 0.0);
  let r = length(q);
  var c = under;
  if (r > WHEEL + 12.0) { return c; }
  let lit = 0.62 - 0.38 * dot(q / max(r, 1.0), vec2f(0.62, 0.78));
  let around = atan2(q.y, q.x) - view.angle;
  let spoke = around - ROUND / 6.0 * round(around * 6.0 / ROUND);
  let arm = min(min(r * cos(spoke), 92.0 - r), 6.5 - 0.025 * r - abs(r * sin(spoke)));
  let steel = light_of(vec3f(0.60, 0.62, 0.64));
  c = mix(c, light_of(IRON) * (0.6 + 2.2 * lit * smoothstep(-6.0, 6.0, -r * sin(spoke))) * DAY, cover(arm));
  let rim = min(WHEEL - r, r - 88.0);
  // The turned rim shines in two streaks that stay where the light is.
  let shine = 0.30 + 0.9 * pow(abs(cos(atan2(q.y, q.x) + 0.92)), 14.0) + 0.35 * lit;
  c = mix(c, steel * shine * (0.93 + 0.14 * noise(vec2f(r * 6.0, 1.0))) * DAY, cover(rim));
  c *= 1.0 - 0.55 * smoothstep(0.9, 0.0, abs(r - 91.5)) * cover(rim);
  // A line on the rim shows how it turns.
  c = mix(c, light_of(vec3f(0.95, 0.93, 0.85)), cover(min(rim - 1.0, 1.6 - abs(r * sin(around - 0.5236)))) * step(0.0, cos(around - 0.5236)));
  return c;
}
/** The magnet of the brake, which slides over the rim from the right. */
fn magnet(under: vec3f, p: vec2f) -> vec3f {
  let along = p.x - CRANK - 112.0 + 21.0 * view.brake;
  var c = under;
  let arm = min(3.2 - abs(p.y), min(along - 20.0, 156.0 + CRANK - p.x));
  c = mix(c, turned(clamp(0.5 + p.y / 6.4, 0.0, 1.0), p, STEEL), cover(arm));
  let body = box(vec2f(along, abs(p.y)), vec2f(2.0, -16.0), vec2f(24.0, 16.0), 2.5);
  let paint = mix(light_of(vec3f(0.58, 0.13, 0.11)), light_of(STEEL), smoothstep(9.0, 8.0, along));
  c = mix(c, paint * (0.45 + 0.7 * smoothstep(3.0, 0.0, body) * step(p.y, 0.0) + 0.45 * smoothstep(16.0, -16.0, p.y)) * DAY, cover(body));
  // The head of its post, which the arm slides through.
  let head = box(p, vec2f(CRANK + 143.0, -9.0), vec2f(CRANK + 157.0, 9.0), 2.0);
  return mix(c, turned(clamp((p.y + 9.0) / 18.0, 0.0, 1.0), p, BRASS), cover(head));
}
fn rod(under: vec3f, p: vec2f, a: vec2f, b: vec2f, wide: f32, tone: vec3f) -> vec3f {
  let depth = bar(p, a, b, wide, wide * 1.25);
  let ends = max(wide * 1.9 - length(p - a), wide * 2.3 - length(p - b));
  let whole = max(depth, ends);
  var c = under * (1.0 - 0.4 * smoothstep(5.0, 0.0, -max(bar(p - vec2f(1.5, 3.0), a, b, wide, wide), -9.0)) * step(whole, 0.0));
  let way = normalize(b - a);
  let side = dot(p - a, vec2f(-way.y, way.x));
  let flank = 0.5 + 0.5 * clamp(side / (wide * 1.3), -1.0, 1.0);
  c = mix(c, light_of(tone) * (0.42 + 0.8 * smoothstep(1.6, 0.0, whole) * step(side, 0.0) + 0.5 * (1.0 - flank)) * DAY, cover(whole));
  // The bushes and pins at both ends.
  for (var k = 0; k < 2; k++) {
    let r = length(p - select(b, a, k == 0)) / select(1.2, 1.0, k == 0);
    c = mix(c, light_of(BRASS) * 0.8, cover(wide * 1.2 - r));
    c = mix(c, light_of(STEEL) * (0.9 - 0.5 * smoothstep(0.0, wide, r)), cover(wide * 0.8 - r));
  }
  return c;
}
fn piston(under: vec3f, p: vec2f) -> vec3f {
  let x = p.x - view.piston;
  let y = abs(p.y);
  if (x < -2.0 || x > 44.0 || y > BORE) { return under; }
  // A cup of graphite, open to the crank, with a brass gland for the displacer's rod.
  let solid = min(box(vec2f(x, p.y), vec2f(0.0, -BORE + 0.15), vec2f(40.0, BORE - 0.15), 1.2), -box(vec2f(x, p.y), vec2f(17.0, -21.0), vec2f(60.0, 21.0), 4.0));
  var c = mix(under, light_of(vec3f(0.12, 0.125, 0.135)), cover(box(vec2f(x, p.y), vec2f(16.0, -22.0), vec2f(40.0, 22.0), 1.0)));
  c = mix(c, cut(p, vec3f(0.36, 0.37, 0.40), solid), cover(solid));
  let groove = min(0.7 - abs(abs(x - 26.0) - 5.0), y - BORE + 1.3);
  c = mix(c, vec3f(0.01), cover(groove));
  return mix(c, cut(p, BRASS, 1.0), cover(min(min(x - 1.0, 23.0 - x), min(8.0 - y, y - 3.0))));
}
fn plug(under: vec3f, p: vec2f) -> vec3f {
  let x = p.x - view.displacer;
  let y = abs(p.y);
  let r = BORE - GAP;
  if (x < -1.0 || x > LONG + 1.0 || y > BORE) { return under; }
  var c = under;
  let q = vec2f(x, p.y);
  let shell = box(q, vec2f(0.0, -r), vec2f(LONG, r), 2.0);
  let hollow = box(q, vec2f(1.3, -r + 1.3), vec2f(LONG - 1.3, r - 1.3), 1.4);
  // Empty but for thin sheets that keep the heat of one end from shining on the other.
  let end = mix(view.hot, view.cold, clamp(x / LONG, 0.0, 1.0));
  c = mix(c, turned(clamp(0.5 + p.y / (2.0 * r), 0.0, 1.0), p, vec3f(0.42, 0.43, 0.45)) * 0.42 + 0.35 * glow(end), cover(hollow));
  let sheet = min(0.45 - abs(x - 26.0 * clamp(round(x / 26.0), 1.0, 4.0)), hollow);
  c = mix(c, light_of(STEEL) * 0.75, cover(sheet));
  c = mix(c, cut(p, STEEL, 0.4) + 0.5 * glow(end), cover(min(shell, -hollow)));
  // The mesh: fine wires in the gap round its middle.
  let along = min(x - ENDS * LONG, (1.0 - ENDS) * LONG - x);
  let sleeve = min(along, min(y - r, BORE - 0.2 - y));
  if (view.mesh > 0.5 && sleeve > -view.pixel) {
    let weave = max(abs(sin(1.9 * (x + y))), abs(sin(1.9 * (x - y))));
    let near = i32(cell_along(x / LONG));
    let wires = mix(warmth(view.gas[near].x), vec3f(0.7), 0.35);
    c = mix(c, light_of(wires) * (0.18 + 0.85 * smoothstep(0.80, 0.98, weave)), cover(sleeve));
  }
  return c;
}
/** Heat that shines, and where the cap is white with frost. */
fn cap(under: vec3f, p: vec2f) -> vec3f {
  let depth = cap_depth(p);
  let share = smoothstep(COLLAR, 30.0, p.x);
  var c = under;
  if (depth > -view.pixel) {
    let warm = mix(view.cold, view.hot, share);
    c = mix(c, c * vec3f(0.85, 0.42, 0.30) + glow(warm + 60.0), cover(depth) * smoothstep(640.0, 880.0, warm));
  }
  let outside = box(p, vec2f(-2.6, -BORE - 2.6), vec2f(COLLAR + 40.0, BORE + 2.6), 5.0);
  let fur = 2.8 * view.frost * share * (0.35 + 0.9 * noise(p * 1.3) + 0.5 * noise(p * 4.0));
  let white = min(min(outside + fur, -outside + 1.6), COLLAR - p.x);
  return mix(c, light_of(vec3f(0.90, 0.95, 1.0)) * (0.7 + 0.4 * noise(p * 5.0)), 0.95 * cover(white) * smoothstep(0.02, 0.25, view.frost));
}
/** Light and cover of the flame: it rises from the wick, spreads under the cap and closes round its end. */
fn flame(p: vec2f) -> vec4f {
  if (p.y > 80.0 || p.y < -64.0 || p.x < -30.0 || p.x > 84.0) { return vec4f(0.0); }
  let t = view.time;
  let up = clamp((80.0 - p.y) / 46.0, 0.0, 1.0); // 0 at the wick, 1 at the cap
  // Eddies that rise with it bend its edges.
  let eddy = vec2f(noise(vec2f(p.x * 0.07, p.y * 0.055 + 2.9 * t)), noise(vec2f(p.x * 0.07 + 9.0, p.y * 0.055 + 2.9 * t))) - 0.5;
  let fine = noise(vec2f(p.x * 0.19, p.y * 0.12 + 4.6 * t)) - 0.5;
  let q = p + vec2f(11.0, 7.0) * eddy * (0.25 + up) + 3.5 * fine * up;
  var depth = -9.0;
  if (p.y > BORE + 2.6 || p.x < -2.6) {
    depth = 6.5 + 7.5 * smoothstep(0.0, 0.45, up) + 17.0 * pow(up, 4.0) - abs(q.x - 24.0 + 7.0 * up * up) - 0.6 * max(0.0, BORE + 2.6 - p.y);
  }
  if (p.x < -2.6) {
    let past = (BORE + 2.6 - q.y) / 82.0;
    depth = max(depth, 15.0 * sqrt(max(0.0, 1.0 - past)) * (1.0 - 0.45 * past) * smoothstep(-0.16, 0.06, past) - 4.0 * smoothstep(0.55, 1.0, past) - 4.0 * smoothstep(0.06, -0.16, past) - (-2.6 - q.x));
  }
  let body = smoothstep(-1.5, 8.0, depth) * smoothstep(-60.0, -14.0, p.y);
  let core = smoothstep(2.0, 13.0, depth);
  // Blue where it starts and at its edge, yellow where soot glows.
  let soot = smoothstep(0.14, 0.62, up) * (0.45 + 0.55 * core);
  let c = mix(vec3f(0.10, 0.26, 0.95) * 0.7, mix(vec3f(1.25, 0.34, 0.05), vec3f(1.9, 1.15, 0.42), core), soot);
  return vec4f(c * body * (0.72 + 0.5 * noise(vec2f(p.x * 0.10, p.y * 0.07 + 3.6 * t))), 0.7 * body * soot);
}
/** Salted ice in a glass dish that the cap reaches into. */
fn ice(under: vec3f, p: vec2f) -> vec3f {
  let low = vec2f(-36.0, -40.0);
  let high = vec2f(64.0, 72.0);
  var c = under;
  // A block of wood under the dish.
  let block_depth = box(p, vec2f(-28.0, 76.0), vec2f(58.0, BENCH), 1.5);
  c *= 1.0 - 0.5 * smoothstep(10.0, -2.0, -box(p, vec2f(-26.0, 126.0), vec2f(64.0, 135.0), 3.0));
  c = mix(c, light_of(vec3f(0.62, 0.47, 0.30)) * (0.62 + 0.4 * noise(p * vec2f(0.03, 0.7)) + 0.3 * smoothstep(82.0, 76.0, p.y)) * DAY, cover(block_depth));
  let outer = min(box(p, low - vec2f(4.0, 30.0), high + vec2f(4.0, 4.0), 7.0), p.y + 56.0);
  let inner = min(box(p, low - vec2f(0.0, 30.0), high, 4.0), p.y + 60.0);
  let cap_out = box(p, vec2f(-2.6, -BORE - 2.6), vec2f(COLLAR + 20.0, BORE + 2.6), 5.0);
  if (cap_out > 0.0) { return c; }
  let heap = p.y + 42.0 + 7.0 * (noise(vec2f(p.x * 0.08, 2.0)) - 0.5);
  let filled = min(inner, heap);
  if (filled > -view.pixel) {
    // Lumps: the nearest and the second nearest of strewn points.
    let q = p / 11.5;
    var first = 9.0;
    var second = 9.0;
    var which = vec2f(0.0);
    for (var j = -1; j <= 1; j++) {
      for (var i = -1; i <= 1; i++) {
        let cell = floor(q) + vec2f(f32(i), f32(j));
        let at = cell + 0.15 + 0.7 * vec2f(hash(cell), hash(cell + 31.0));
        let d = length(q - at);
        if (d < first) { second = first; first = d; which = cell; } else if (d < second) { second = d; }
      }
    }
    let edge = second - first;
    let face = hash(which + 7.0);
    let tone = mix(vec3f(0.42, 0.58, 0.68), vec3f(0.86, 0.94, 0.98), 0.25 + 0.45 * face + 0.3 * smoothstep(0.35, 0.02, edge) * step(0.4, face) + 0.2 * noise(p * 0.5));
    let lump = light_of(tone) * (0.35 + 0.65 * smoothstep(0.0, 0.10, edge)) * mix(1.05, 0.7, smoothstep(-40.0, 72.0, p.y));
    c = mix(c, lump, 0.94 * cover(filled));
  }
  let glass = min(outer, -inner);
  c = mix(c, c * 0.55 + light_of(vec3f(0.62, 0.74, 0.78)) * (0.35 + 0.5 * smoothstep(2.0, 0.3, glass)), cover(glass));
  return c;
}

@fragment fn engine_fragment(in: Place) -> @location(0) vec4f {
  let p = in.p;
  let still = textureLoad(kept, vec2i(in.at.xy), 0).rgb;
  var c = still * still;
  if (p.x < -60.0 || p.y < -190.0 || p.x > 545.0) { return vec4f(c, 1.0); }
  if (p.x > 225.0) {
    c = magnet(wheel(c, p), p);
  }
  if (p.x > view.piston - 2.0 && p.y > -70.0 && p.y < 70.0) {
    // The crank and its two rods; the piston's runs behind the displacer's.
    let shaft = vec2f(CRANK, 0.0);
    let own = shaft + view.swing * vec2f(cos(view.angle), sin(view.angle));
    let other = shaft + THROW * vec2f(-sin(view.angle), cos(view.angle));
    let q = p - shaft;
    let web = max(bar(p, shaft, own, 15.0, 11.0), bar(p, shaft, other, 15.0, 11.0));
    c = mix(c, light_of(vec3f(0.46, 0.48, 0.50)) * (0.40 + 0.9 * smoothstep(2.2, 0.0, web) + 0.35 * smoothstep(30.0, -30.0, q.x + q.y)) * DAY, cover(web));
    c = piston(c, p);
    c = rod(c, p, vec2f(view.piston + PIN, 0.0), own, 4.2, vec3f(0.62, 0.64, 0.67));
    let head = vec2f(view.displacer + LONG + CRANK_HEAD, 0.0);
    c = mix(c, turned(clamp(0.5 + p.y / 5.6, 0.0, 1.0), p, STEEL), cover(min(min(p.x - view.piston + 1.0, head.x - p.x), 2.8 - abs(p.y))));
    c = rod(c, p, head, other, 3.6, vec3f(0.80, 0.80, 0.78));
    c = mix(c, light_of(STEEL) * (1.0 - 0.06 * length(q)), cover(7.5 - length(q)));
  }
  let y = abs(p.y);
  if (p.x > 0.0 && p.x < view.piston && y < BORE) {
    // The air tints what it fills.
    let share = (p.x - view.displacer) / LONG;
    let at = select(select(cell_along(share), f32(CELLS - 1), share > 1.0), 0.0, share < 0.0);
    let low = i32(at);
    let kelvin = mix(view.gas[low].x, view.gas[min(low + 1, CELLS - 1)].x, select(0.0, fract(at), share > 0.0 && share < 1.0));
    c = mix(c, light_of(warmth(kelvin)) * 0.30, 0.62);
    c = plug(c, p);
    // The displacer's rod on its way to the piston.
    c = mix(c, turned(clamp(0.5 + p.y / 5.6, 0.0, 1.0), p, STEEL), cover(min(p.x - view.displacer - LONG + 0.5, 2.8 - y)));
  }
  if (p.x < COLLAR + 8.0) {
    if (view.under > 1.5) { c = ice(c, p); } else { c = burner(c, p); }
    c = cap(c, p);
    if (view.under > 0.5 && view.under < 1.5) {
      let fire = flame(p);
      c = c * (1.0 - fire.a) + fire.rgb;
      // Its light on what stands near.
      c += c * vec3f(1.0, 0.55, 0.2) * 2.0 * square(smoothstep(78.0, 0.0, length(p - vec2f(21.0, 60.0))));
    }
  }
  return vec4f(c, 1.0);
}

struct Dot { @builtin(position) at: vec4f, @location(0) @interpolate(flat) c: vec3f, @location(1) offset: vec2f, }
/** Each dot stands for the same share of the air, counted from the hot end, and lies where the engine has that share now. */
@vertex fn dot_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) which: u32) -> Dot {
  let id = f32(which);
  let chance = hash(vec2f(id, 11.0));
  let t = view.time;
  let share = clamp((id + 0.5) / DOTS + 0.006 * sin(0.9 * t + 40.0 * chance), 0.0, 0.99999);
  var cell = 0;
  while (cell < CELLS - 1 && share >= view.gas[cell].z) { cell++; }
  let here = view.gas[cell];
  let part = clamp((share - here.y) / max(here.z - here.y, 1e-6), 0.0, 1.0);
  let side = select(-1.0, 1.0, (which & 1u) == 0u);
  // In the spaces the air comes together at the edge of the displacer, where the gap begins: a dot runs straight there.
  let turn = 0.5 + 0.5 * sin(ROUND * hash(vec2f(id, 5.0)) + (0.25 + 0.3 * chance) * t);
  let even = abs(2.0 * fract(hash(vec2f(id, 7.0)) + 0.08 * turn) - 1.0);
  let ray = select(vec2f(1.0, 2.0 - 2.0 * even), vec2f(2.0 * even, 1.0), even < 0.5);
  var p: vec2f;
  if (cell == 0) {
    let off = sqrt(1.0 - part) * ray;
    p = vec2f(view.displacer - 1.0 - off.x * max(0.0, view.displacer - 2.0), BORE - 1.6 - off.y * (BORE - 1.6));
  } else if (cell == CELLS - 1) {
    let base = view.displacer + LONG;
    let off = sqrt(part) * ray;
    p = vec2f(base + 1.0 + off.x * max(0.0, view.piston - base - 2.0), BORE - 1.6 - off.y * (BORE - 6.0));
  } else {
    let along = select(select(ENDS + (f32(cell - 2) + part) * (1.0 - 2.0 * ENDS) / f32(CELLS - 4), 1.0 - ENDS + ENDS * part, cell == CELLS - 2), ENDS * part, cell == 1);
    p = vec2f(view.displacer + along * LONG, BORE - 0.9 - (GAP - 1.8) * chance);
  }
  p.y *= side;
  let corner = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  let size = max(0.62, 1.1 * view.pixel);
  let q = p + corner * size;
  let at = view.middle + q.x * view.across + q.y * view.down;
  return Dot(vec4f(at / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), light_of(warmth(here.x)) * 1.35, corner * size);
}
@fragment fn dot_fragment(in: Dot) -> @location(0) vec4f {
  let r = length(in.offset);
  let a = 0.9 * smoothstep(0.0, 0.5, max(0.62, 1.1 * view.pixel) - r);
  return vec4f(in.c * a, a);
}
