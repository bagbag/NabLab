// A cloud chamber seen from above (runtime/field-cloud-chamber.ts): droplets as fine soft grains in light from the
// side, over a black floor with a breath of fog. Colours are linear light.
struct View {
  across: vec2f, down: vec2f, origin: vec2f, raster: vec2f, // pixels: a cm right, a cm down, the chamber's corner
  source: vec4f, // its place and whether it is there; the time
  plates: array<vec4f, 2>, // middle, thickness and length; length 0 is none
  looks: vec4f, // the plates' materials
}
struct Drop { place: vec3f, radius: f32, weight: f32, reach: f32, cell: u32, rain: f32, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> drops: array<Drop>;

fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + 1.0), w.x), w.y);
}
fn pixels() -> f32 { return length(view.across); }
fn box(p: vec2f, half: vec2f, round: f32) -> f32 {
  let q = abs(p) - half + round;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - round;
}
/** How much of a pixel lies inside an edge at distance `d`. */
fn within(d: f32) -> f32 { return clamp(0.5 - d * pixels(), 0.0, 1.0); }
/** The lamp stands along the far wall and shines through the glass. What stands in the light throws a shadow. */
fn light(p: vec2f) -> f32 {
  var lit = (0.42 + 0.85 * exp(-max(p.y, 0.0) / 5.5)) * (1.0 - 0.35 * pow(abs(p.x - 0.5 * SIZE.x) / (0.5 * SIZE.x), 4.0));
  for (var n = 0; n < 2; n++) {
    let plate = view.plates[n];
    if (plate.w <= 0.0) { continue; }
    let under = p.y - plate.y - 0.5 * plate.w;
    let blur = 0.08 + 0.05 * max(under, 0.0);
    lit *= 1.0 - 0.6 * smoothstep(-0.1, 0.1, under) * smoothstep(blur, -blur, abs(p.x - plate.x) - 0.5 * plate.z) * exp(-max(under, 0.0) / 9.0);
  }
  if (view.source.z > 0.5) {
    let under = p.y - view.source.y;
    let blur = 0.10 + 0.06 * max(under, 0.0);
    lit *= 1.0 - 0.55 * smoothstep(0.1, 0.4, under) * smoothstep(blur, -blur, abs(p.x - view.source.x) - 0.22) * exp(-max(under, 0.0) / 4.0);
  }
  return lit;
}
fn on_screen(pixel: vec2f) -> vec4f { return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0); }

struct Sheet { @builtin(position) at: vec4f, @location(0) world: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.down.y - view.across.y * view.down.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.down.y - away.y * view.down.x, away.y * view.across.x - away.x * view.across.y) / area);
}
const LAMP = vec3f(1.0, 0.86, 0.66);
const BRASS = vec3f(0.47, 0.275, 0.080);
const COPPER = vec3f(0.36, 0.135, 0.055);
// The eye is 60 cm over the floor, so the lid, 5 cm up, looks larger than the floor and the walls lean outwards.
const LEAN = 5.0 / 60.0;
const FRAME = 0.50;
const COIL = 0.75;

fn plate_colour(material: f32) -> vec3f {
  if (material < 1.5) { return vec3f(0.56, 0.50, 0.39); }
  if (material < 2.5) { return vec3f(0.30, 0.32, 0.34); }
  return vec3f(0.085, 0.092, 0.110);
}
/** Dark walnut in the evening, with the lamp's light that has come through the chamber and a window's on the left. */
fn table(p: vec2f) -> vec3f {
  let board = floor((p.y + 7.0) / 6.4);
  let own = hash(vec2f(board, 3.0));
  let along = vec2f(p.x * 0.10 + 40.0 * own, p.y * 1.3);
  let wave = 2.2 * noise(along * vec2f(0.7, 0.5)) + 0.4 * noise(along * vec2f(2.0, 1.5));
  let ring = 0.5 + 0.5 * sin(14.0 * wave + p.y * 1.7);
  let pores = noise(vec2f(p.x * 1.6, p.y * 26.0 + 90.0 * own));
  var wood = mix(vec3f(0.052, 0.024, 0.0115), vec3f(0.108, 0.053, 0.025), 0.55 * ring + 0.25 * own + 0.2 * noise(along * 3.0));
  wood *= 0.80 + 0.34 * pores;
  let seam = abs(fract((p.y + 7.0) / 6.4) - 0.5) * 6.4 - 3.2;
  wood *= 1.0 - 0.75 * smoothstep(-0.07, 0.0, seam);
  let q = p - 0.5 * SIZE;
  let spill = exp(-pow(q.x / 11.0, 4.0)) * smoothstep(5.6, 8.4, q.y) * exp(-max(q.y - 7.8, 0.0) / 3.6);
  let back = exp(-pow(q.x / 12.0, 4.0)) * exp(-max(-q.y - 7.6, 0.0) / 1.7) * step(q.y, 0.0);
  let slant = vec2f(q.x + 0.55 * q.y, q.y);
  let pane = smoothstep(0.35, 0.0, abs(abs(slant.x + 15.6) - 2.2) - 1.9) * smoothstep(0.5, 0.0, abs(abs(slant.y - 0.6) - 3.8) - 3.45);
  return wood * (vec3f(0.115, 0.125, 0.165) + LAMP * (1.45 * spill + 0.75 * back) + vec3f(0.20, 0.30, 0.52) * 0.8 * pane);
}
/** Brushed brass: `t` runs across a bar from its outer edge to its inner one, `s` along it, `lit` is how far it faces the lamp. */
fn brass(t: f32, s: f32, lit: f32) -> vec3f {
  let brushed = 0.80 + 0.26 * noise(vec2f(s * 0.8, t * 34.0)) + 0.14 * noise(vec2f(s * 0.15, t * 90.0));
  let bevel = smoothstep(0.16, 0.0, t) + smoothstep(0.84, 1.0, t);
  let sweep = pow(0.5 + 0.5 * sin(0.30 * s + 1.0 + 3.0 * noise(vec2f(0.17 * s, 2.0))), 2.0);
  return BRASS * brushed * (0.10 + 0.34 * lit + 0.62 * sweep * lit + 0.40 * bevel * lit) + vec3f(1.0, 0.80, 0.50) * 0.22 * pow(bevel, 3.0) * lit;
}
/** What is round the floor: walls of glass, a brass frame, the magnet's winding and the table. */
fn around(p: vec2f) -> vec3f {
  let q = p - 0.5 * SIZE;
  let lid = 0.5 * SIZE * (1.0 + LEAN);
  let rim = box(q, lid + FRAME, 0.25);
  let coil_in = lid + FRAME + 0.12;
  let coil = box(q, coil_in + COIL, 0.9);
  var c = table(p);
  c *= 1.0 - 0.80 * smoothstep(1.7, -0.3, box(q - vec2f(0.10, 0.40), coil_in + COIL, 0.9));
  // Which side of the winding, and how far across it is from its outer edge.
  let upright = abs(q.x) - coil_in.x > abs(q.y) - coil_in.y;
  let n = select(vec2f(0.0, sign(q.y)), vec2f(sign(q.x), 0.0), upright);
  let s = select(q.x, q.y, upright);
  let t = -coil / COIL;
  // Round over the top, wire by wire.
  let bulge = 2.0 * clamp(t, 0.0, 1.0) - 1.0;
  let wires = 7.0;
  let wire = fract(t * wires) * 2.0 - 1.0;
  let slope = 0.75 * bulge + 0.65 * wire;
  let facing = clamp(0.42 + 0.50 * dot(n, vec2f(0.0, 1.0)) * slope + 0.12 * dot(n, vec2f(1.0, 0.0)) * slope, 0.0, 1.0);
  let near_lamp = 0.55 + 0.65 * exp(-(q.y + 7.6) / 4.6) + 0.25 * smoothstep(5.2, 7.8, q.y);
  let gap = smoothstep(1.0, 0.72, abs(wire));
  let own = 0.86 + 0.22 * noise(vec2f(floor(t * wires) * 7.0, s * 0.25));
  var copper = COPPER * own * (0.10 + 1.05 * facing) * near_lamp * (0.25 + 0.75 * gap);
  copper += vec3f(1.0, 0.62, 0.36) * 0.26 * pow(facing, 5.0) * gap * near_lamp;
  // Bands of black tape hold it together.
  let tape = min(abs(abs(s) - 5.2 * select(1.0, 0.66, upright)) - 0.30, 9.0);
  let cloth = vec3f(0.020, 0.019, 0.020) * (0.7 + 0.6 * noise(vec2f(s * 14.0, t * 22.0))) * (0.5 + 1.2 * clamp(0.5 + 0.6 * dot(n, vec2f(0.0, 1.0)) * bulge, 0.0, 1.0)) * near_lamp;
  copper = mix(copper, cloth, within(tape));
  c = mix(c, copper, within(coil));
  // The frame, mitred at its corners.
  let shade = smoothstep(0.35, 0.0, box(q, lid + FRAME, 0.25));
  c *= 1.0 - 0.7 * shade * step(0.0, rim);
  let bar_up = abs(q.x) - lid.x > abs(q.y) - lid.y;
  let bar_t = clamp(-max(abs(q.x) - lid.x - FRAME, abs(q.y) - lid.y - FRAME) / FRAME, 0.0, 1.0);
  let bar_s = select(q.x, q.y + 50.0, bar_up);
  let faces = select(select(0.95, 0.75, q.y > 0.0), 0.62 + 0.25 * exp(-(q.y + 5.6) / 4.4), bar_up);
  var metal = brass(bar_t, bar_s, faces);
  let mitre = abs(abs(q.x) - lid.x - abs(q.y) + lid.y);
  metal *= 1.0 - 0.5 * smoothstep(0.05, 0.0, mitre) * step(0.0, abs(q.x) - lid.x) * step(0.0, abs(q.y) - lid.y);
  // A centimetre scale is cut into the near bar.
  if (q.y > lid.y && abs(q.x) < 0.5 * SIZE.x + 0.05) {
    let long_one = abs(p.x / 5.0 - round(p.x / 5.0)) < 0.02;
    let tick = abs(p.x - round(p.x)) - 0.03;
    metal *= 1.0 - 0.75 * within(max(tick, q.y - lid.y - select(0.28, 0.48, long_one)));
  }
  let screw = length(abs(q) - lid - 0.5 * FRAME);
  let slot = abs(dot(abs(q) - lid - 0.5 * FRAME, vec2f(0.8, -0.6)));
  metal = mix(metal, BRASS * (0.42 + 0.9 * smoothstep(0.25, -0.25, q.y - sign(q.y) * (lid.y + 0.5 * FRAME))) * (1.0 - 0.75 * step(slot, 0.045)), within(screw - 0.18));
  metal *= 1.0 - 0.55 * smoothstep(0.08, 0.0, abs(screw - 0.20));
  c = mix(c, metal, within(rim));
  // The glass between the lid and the floor: dark, with the lamp's slit behind the far wall and its echoes.
  let pane = max(abs(q.x) - lid.x, abs(q.y) - lid.y);
  let edge = 0.5 * SIZE;
  let high = clamp(max((abs(q.x) - edge.x) / (lid.x - edge.x), (abs(q.y) - edge.y) / (lid.y - edge.y)), 0.0, 1.0);
  let wall_up = (abs(q.x) - edge.x) / (lid.x - edge.x) > (abs(q.y) - edge.y) / (lid.y - edge.y);
  var glass = vec3f(0.0035, 0.0052, 0.0060);
  if (!wall_up && q.y < 0.0) {
    let slit = exp(-pow((high - 0.42) / 0.20, 2.0));
    let ends = smoothstep(10.4, 9.2, abs(q.x));
    glass += LAMP * (1.05 * smoothstep(0.35, 0.8, slit) + 0.16 * slit) * ends + LAMP * 0.03 * (1.0 - high);
  } else if (!wall_up) {
    glass += LAMP * (0.10 * exp(-pow((high - 0.40) / 0.10, 2.0)) * smoothstep(10.0, 7.5, abs(q.x)) + 0.006);
  } else {
    let far = q.y / edge.y;
    glass += LAMP * (0.004 + 0.26 * exp(-pow((high - 0.45) / 0.09, 2.0)) * exp(-(far + 1.0) * 1.6)) + vec3f(0.006, 0.012, 0.012) * noise(vec2f(high * 3.0, p.y * 0.4));
  }
  // Cut edges of glass are green and bright.
  glass += vec3f(0.10, 0.17, 0.15) * (smoothstep(0.10, 0.0, abs(high - 1.0) * (lid.y - edge.y)) + 0.45 * smoothstep(0.05, 0.0, high * (lid.y - edge.y))) * (0.25 + 0.75 * smoothstep(edge.y, -edge.y, q.y));
  return mix(c, glass, within(pane));
}
/** Cold mist that creeps over the floor, thicker along the walls. It is only drawn. */
fn mist(p: vec2f) -> f32 {
  let t = view.source.w;
  let q = p * vec2f(0.15, 0.20);
  let bend = vec2f(noise(q + vec2f(0.020 * t, 0.012 * t)), noise(q + vec2f(9.2, 3.1 - 0.015 * t))) - 0.5;
  let cloud = 0.65 * noise(q + 0.9 * bend + vec2f(-0.024 * t, 0.010 * t)) + 0.35 * noise(2.1 * q + 1.4 * bend + vec2f(0.031 * t, 5.0));
  let wall = min(min(p.x, SIZE.x - p.x), min(p.y, SIZE.y - p.y));
  return (0.45 + 0.55 * cloud) * (0.36 + 0.64 * exp(-max(wall, 0.0) / 1.6));
}
fn inside(p: vec2f) -> vec3f {
  let lit = light(p);
  // Black velvet that catches the lamp near it.
  var c = vec3f(0.0024, 0.0027, 0.0034) * lit + LAMP * 0.012 * exp(-p.y / 1.3);
  c += vec3f(0.019, 0.024, 0.031) * mist(p) * lit;
  let eye = 0.5 * SIZE;
  for (var n = 0; n < 2; n++) {
    let plate = view.plates[n];
    if (plate.w <= 0.0) { continue; }
    // Paper is thinner than can be seen. The plate stands upright, so its top looks a little farther out.
    let half = 0.5 * vec2f(max(plate.z, 0.09), plate.w);
    let grain = 0.86 + 0.28 * noise(p * vec2f(34.0, 1.2)) * step(1.5, view.looks[n]);
    let own = plate_colour(view.looks[n]);
    let foot = box(p - plate.xy, half, 0.01);
    let top_at = eye + (plate.xy - eye) * (1.0 + 0.7 * LEAN);
    let off = p - top_at;
    let top = box(off, half * (1.0 + 0.7 * LEAN), 0.03);
    c = mix(c, own * 0.22 * lit, within(min(foot, box(p - 0.5 * (plate.xy + top_at), half * 1.03, 0.02))));
    let far_edge = smoothstep(0.14, 0.0, off.y + half.y);
    let lit_top = 0.50 + 0.30 * smoothstep(half.y, -half.y, off.y) + 0.9 * far_edge + 0.35 * smoothstep(0.07, 0.0, abs(top + 0.03));
    c = mix(c, own * grain * lit_top * (0.55 + 0.5 * exp(-p.y / 5.5)), within(top));
  }
  if (view.source.z > 0.5) {
    let q = p - view.source.xy;
    let r = length(q);
    let up = -q.y / max(r, 0.01);
    var knob = BRASS * (0.42 + 0.35 * up) + vec3f(1.0, 0.8, 0.5) * 0.35 * smoothstep(0.09, 0.0, abs(r - 0.27)) * pow(max(up, 0.0), 2.0);
    knob = mix(knob, BRASS * 0.10, smoothstep(0.03, 0.0, abs(r - 0.19)));
    knob = mix(knob, vec3f(0.30, 0.31, 0.33) * (0.55 + 0.4 * up), within(r - 0.13));
    c = mix(c, knob, within(r - 0.32));
  }
  return c;
}
@fragment fn sheet_fragment(sheet: Sheet) -> @location(0) vec4f {
  let p = sheet.world;
  let wall = max(max(-p.x, p.x - SIZE.x), max(-p.y, p.y - SIZE.y));
  if (wall > 0.0) { return vec4f(around(p), 1.0); }
  return vec4f(inside(p), 1.0);
}

struct Grain { @builtin(position) at: vec4f, @location(0) off: vec2f, @location(1) @interpolate(flat) peak: f32, @location(2) @interpolate(flat) colour: vec3f, }
@vertex fn grain_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Grain {
  let d = drops[i];
  if (d.radius <= 0.0) { return Grain(vec4f(0.0, 0.0, 2.0, 1.0), vec2f(0.0), 0.0, vec3f(0.0)); }
  let at = d.place;
  let micrometres = d.radius * 1e4;
  // Far smaller than a pixel: each is a soft spot that keeps its light, wider where the lens is out of focus.
  let sharp = GRAIN * pixels();
  let spread = max(0.7, sharp * (1.0 + 0.5 * abs(at.z - 1.3)));
  // Uneven from droplet to droplet and along a trail, which one droplet for several ions would iron out.
  let odd = fract(f32(i) * 0.61803398875);
  let lump = 0.65 * noise(at.xy * 5.0 + vec2f(3.0 * at.z, 0.0)) + 0.35 * noise(at.xy * 14.0 + vec2f(0.0, 5.0 * at.z));
  let trail = (0.25 + 2.2 * odd * odd * odd) * (0.45 + 1.7 * lump * lump);
  // The rain is an even, dim grain: as bright as a trail's droplets it would look like stars.
  let vary = mix(trail, 0.04 * (0.7 + 0.6 * odd), d.rain);
  // A droplet that stands for several counts for less than all of them: an alpha's trail stays soft inside.
  // The light grazes the layer of trails and leaves the rain on the floor dim.
  let lit = light(at.xy) * min(1.0, 0.12 + at.z * at.z / 0.81);
  let peak = min(0.85, GAIN * vary * lit * select(3.4, 1.4, d.weight > 1.5) * micrometres * micrometres * sharp / spread);
  let corner = (vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0) * 2.6;
  let pixel = view.origin + at.x * view.across + at.y * view.down + corner * spread;
  // Cool while it is fresh and high in the light, grey as it sinks.
  let colour = mix(vec3f(0.66, 0.72, 0.78), vec3f(0.70, 0.88, 1.0), smoothstep(0.7, 1.6, at.z));
  return Grain(on_screen(pixel), corner, peak, colour);
}
/** Laid over one another, not added up, so that a dense trail comes out white and soft and never glares. */
@fragment fn grain_fragment(grain: Grain) -> @location(0) vec4f {
  let cover = grain.peak * exp(-0.5 * dot(grain.off, grain.off));
  return vec4f(grain.colour * cover, cover);
}
