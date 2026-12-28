// A reactor's core in upright section (runtime/field-reactor.ts); the constants of runtime/reactor-core.ts stand before this.
// World units from the core's top left corner, y down. Colours are mixed as the eye sees them and leave through `light_of`.
struct View {
  origin: vec2f, across: vec2f, down: vec2f, raster: vec2f, // pixels: the corner, a unit to the right, a unit down
  risen: f32, lights: f32, power: f32, pad: f32, // how far the water has gone up, less whole laps; the share of the city with light; the power
  rods: array<vec4f, 2>,
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> cells: array<f32>; // heat of every cell, then the glow round it
@group(0) @binding(2) var<storage, read> neutrons: array<vec4f>; // x, y, direction, how far slowed

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + 1.0), w.x), w.y);
}
fn unit() -> f32 { return length(view.across); }
/** How much of a pixel lies inside, from the distance to the rim, negative within. */
fn inside(rim: f32) -> f32 { return clamp(0.5 - rim * unit(), 0.0, 1.0); }
fn placed(world: vec2f) -> vec4f {
  let pixel = view.origin + world.x * view.across + world.y * view.down;
  return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}

fn cell_of(p: vec2f) -> vec2i { return clamp(vec2i(floor(p / CELL)), vec2i(0), CELLS - 1); }
fn is_plate(at: vec2i) -> bool {
  return at.x >= PLATES.x && at.x < PLATES.z && at.y >= PLATES.y && at.y < PLATES.w && (at.x - PLATES.x) % PLATE_PITCH < PLATE_WIDE;
}
fn glow_at(at: vec2i) -> f32 {
  let q = clamp(at, vec2i(0), CELLS - 1);
  return cells[CELLS.x * CELLS.y + q.y * CELLS.x + q.x];
}
fn glow(p: vec2f) -> f32 {
  let g = p / CELL - 0.5;
  let i = vec2i(floor(g));
  let t = fract(g);
  let f = t * t * (3.0 - 2.0 * t);
  return mix(mix(glow_at(i), glow_at(i + vec2i(1, 0)), f.x), mix(glow_at(i + vec2i(0, 1)), glow_at(i + 1), f.x), f.y);
}
/** The share of steam in the water at a place; a plate has none. */
fn steam_in(at: vec2i) -> f32 {
  if (is_plate(at)) {
    return 0.0;
  }
  let dry = clamp((cells[at.y * CELLS.x + at.x] - BOILS) / BOIL_OFF, 0.0, 1.0);
  return dry / (dry + (1.0 - dry) * STEAM_SHARE);
}

/** Bubbles that rise with the water, one in each square of a sheet that moves up: light to add, and how much they cover. */
fn bubbles(p: vec2f, size: f32, own: f32) -> vec4f {
  let q = p + vec2f(own * 0.37 * size, view.risen);
  let square = floor(q / size);
  let laps = LAP / size;
  let name = vec2f(square.x, square.y - laps * floor(square.y / laps)) + own * 57.0;
  let mid = (square + 0.34 + 0.32 * vec2f(hash(name), hash(name + 19.0))) * size - vec2f(own * 0.37 * size, view.risen);
  if (any(mid < vec2f(0.0)) || any(mid >= FIELD)) {
    return vec4f(0.0);
  }
  // The more steam, the more of the squares have one, and the larger it is.
  let steam = steam_in(cell_of(mid));
  let grown = smoothstep(0.0, 0.35, steam - 0.6 * hash(name + 41.0));
  let r = size * (0.16 + 0.17 * hash(name + 7.0)) * grown;
  if (r * unit() < 0.4) {
    return vec4f(0.0);
  }
  let d = (p - mid) / r;
  let far = length(d);
  let cover = inside((far - 1.0) * r);
  let rim = smoothstep(0.55, 0.98, far);
  let shine = smoothstep(0.42, 0.0, length(d - vec2f(-0.38, -0.42)));
  let c = vec3f(0.16, 0.30, 0.40) + rim * vec3f(0.58, 0.68, 0.70) * (0.7 - 0.3 * d.y) + shine * vec3f(0.75);
  return vec4f(c * cover, cover * (0.30 + 0.45 * rim + 0.25 * shine));
}

/** How bright metal bent round an upright axis is, from -1 at its left edge to 1: light from the left front, a line of sheen. */
fn round_metal(x: f32) -> f32 {
  let t = clamp(x, -1.0, 1.0);
  let front = sqrt(1.0 - 0.97 * t * t);
  let line = (t + 0.42) / 0.17;
  return 0.18 + 0.62 * max(0.0, 0.85 * front - 0.42 * t) + 0.75 * exp(-line * line);
}
fn hot(degrees: f32) -> vec3f {
  let h = clamp((degrees - 300.0) / 1000.0, 0.0, 1.0);
  var c = mix(vec3f(0.115, 0.115, 0.13), vec3f(0.34, 0.085, 0.06), smoothstep(0.0, 0.3, h));
  c = mix(c, vec3f(0.78, 0.22, 0.05), smoothstep(0.22, 0.65, h));
  return mix(c, vec3f(1.0, 0.56, 0.18), smoothstep(0.6, 1.0, h));
}
fn heat_down(column: i32, y: f32) -> f32 {
  let g = y / CELL - 0.5;
  let low = clamp(i32(floor(g)), PLATES.y, PLATES.w - 1);
  let next = clamp(i32(floor(g)) + 1, PLATES.y, PLATES.w - 1);
  return mix(cells[low * CELLS.x + column], cells[next * CELLS.x + column], clamp(g - floor(g), 0.0, 1.0));
}
const PLATE_HALF = 0.5 * f32(PLATE_WIDE) * CELL;
const PLATE_STEP = f32(PLATE_PITCH) * CELL;
const PLATE_FIRST = f32(PLATES.x) * CELL + PLATE_HALF;
const CORE_MIDDLE = 0.5 * (CORE_TOP + CORE_BOTTOM);
const CORE_HALF = 0.5 * (CORE_BOTTOM - CORE_TOP);
/** The nearest fuel plate and how far right of its middle a place lies. */
fn plate_near(x: f32) -> vec2f {
  let last = floor(f32(PLATES.z - PLATES.x) / f32(PLATE_PITCH));
  let k = clamp(floor((x - PLATE_FIRST) / PLATE_STEP + 0.5), 0.0, last);
  return vec2f(k, x - PLATE_FIRST - k * PLATE_STEP);
}
/** The distance to the nearest fuel plate, ends included. */
fn plate_far(p: vec2f) -> f32 {
  let q = abs(vec2f(plate_near(p.x).y, p.y - CORE_MIDDLE)) - vec2f(PLATE_HALF, CORE_HALF + 0.012);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0);
}
/** A fuel plate cut open: metal round a stack of fuel, as bright as it is hot. */
fn plates(p: vec2f, behind: vec3f, lit: vec3f) -> vec3f {
  let near = plate_near(p.x);
  let x = near.y;
  let rim = max(abs(x) - PLATE_HALF, abs(p.y - CORE_MIDDLE) - CORE_HALF - 0.012);
  if (rim * unit() > 1.0) {
    return behind;
  }
  let column = PLATES.x + i32(near.x) * PLATE_PITCH;
  let heat = 0.5 * (heat_down(column, p.y) + heat_down(column + 1, p.y));
  // The metal's two cut walls have a bright edge each; the ends are whole metal.
  let wall = 1.0 - clamp((PLATE_HALF - abs(x)) / 0.0042, 0.0, 1.0);
  let end = smoothstep(CORE_HALF - 0.001, CORE_HALF + 0.001, abs(p.y - CORE_MIDDLE));
  let sheen = mix(0.42 + 0.75 * exp(-pow((wall - 0.45) / 0.22, 2.0)) - 0.2 * step(0.0, x), round_metal(x / PLATE_HALF), end);
  let metal = vec3f(0.60, 0.66, 0.71) * sheen + 0.35 * lit;
  // Pellets, darker where two meet, and rounded.
  let fuel = max(abs(x) - PLATE_HALF + 0.0042, abs(p.y - CORE_MIDDLE) - CORE_HALF);
  let joint = abs(fract((p.y - CORE_TOP) / 0.028 + 0.5) - 0.5) * 0.028;
  let t = x / (PLATE_HALF - 0.0042);
  let bent = 0.50 + 0.50 * sqrt(max(0.0, 1.0 - 0.92 * t * t)) - 0.10 * t;
  let glint = 0.07 * exp(-pow((t + 0.45) / 0.22, 2.0));
  let gap = 1.0 - 0.55 * smoothstep(0.0028, 0.0006, joint);
  let stack = (hot(heat) * bent + glint) * gap;
  return mix(behind, mix(metal, stack, inside(fuel)), inside(rim));
}
fn rod_near(x: f32) -> i32 { return clamp(i32(floor((x - ROD_FIRST) / ROD_PITCH + 0.5)), 0, RODS - 1); }
fn rod_tip(k: i32) -> f32 { return CORE_TOP + view.rods[k / 4][k % 4] * 2.0 * CORE_HALF; }
/** The control rods: what swallows neutrons on a thin shaft. */
fn rods(p: vec2f, behind: vec3f, lit: vec3f) -> vec3f {
  let k = rod_near(p.x);
  let x = p.x - ROD_FIRST - f32(k) * ROD_PITCH;
  if (abs(x) > ROD_HALF + 2.0 / unit()) {
    return behind;
  }
  let tip = rod_tip(k);
  let shaft = max(abs(x) - 0.005, p.y - tip + CORE_HALF);
  var c = mix(behind, vec3f(0.66, 0.71, 0.76) * round_metal(x / 0.005), inside(shaft));
  // The lower end narrows a little.
  let body = max(abs(x) - ROD_HALF + 0.35 * max(0.0, p.y - tip + 0.010), abs(p.y - tip + CORE_HALF) - CORE_HALF);
  let bands = smoothstep(0.0022, 0.0008, abs(fract((tip - p.y) / 0.07) - 0.25) * 0.07);
  let end = max(step(tip - 0.018, p.y), step(p.y, tip - 2.0 * CORE_HALF + 0.018));
  var steel = mix(vec3f(0.27, 0.30, 0.34), vec3f(0.62, 0.67, 0.72), max(end, 0.6 * bands)) * round_metal(x / ROD_HALF);
  steel += 0.35 * lit * smoothstep(0.5, 1.0, abs(x) / ROD_HALF);
  return mix(c, steel, inside(body));
}
/** How much light plates and rods in front keep from what is behind the water: they stand between it and a lamp at the upper left. */
fn shade(p: vec2f) -> f32 {
  let q = p - vec2f(0.016, 0.022);
  let k = rod_near(q.x);
  let rod = max(abs(q.x - ROD_FIRST - f32(k) * ROD_PITCH) - ROD_HALF, q.y - rod_tip(k));
  return smoothstep(0.024, -0.014, min(plate_far(q), rod));
}

const GRIDS = array(CORE_TOP - 0.030, CORE_BOTTOM + 0.030);
const BARREL = 0.060; // from the outer fuel plates
/** What holds the core: a grid plate above and below, a hole at every channel, straps between the plates, a barrel round all. */
fn frame(p: vec2f, behind: vec3f, lit: vec3f) -> vec3f {
  var c = behind;
  let left = PLATE_FIRST - PLATE_HALF - BARREL;
  let wide = 0.5 * FIELD.x - left;
  let across = (p.x - 0.5 * FIELD.x) / wide;
  // Straps far behind, seen through the water.
  let strap = abs(fract((p.y - CORE_TOP) / 0.175) - 0.5) * 0.175;
  if (abs(across) < 1.0 - BARREL / wide && abs(p.y - CORE_MIDDLE) < CORE_HALF) {
    let up = (fract((p.y - CORE_TOP) / 0.175) - 0.5) * 0.175 / 0.008;
    c = mix(c, vec3f(0.10, 0.14, 0.175) * (1.0 - 0.45 * up) + 0.55 * lit, 0.8 * inside(strap - 0.008) * (1.0 - 0.6 * shade(p)));
  }
  for (var k = 0; k < 2; k++) {
    let y = p.y - GRIDS[k];
    let whole = max(abs(across) * wide - wide, abs(y) - 0.016);
    if (whole * unit() < 1.0) {
      // The far side of a hole lies in the dark; between two holes the plate is cut.
      let hole = 0.028 - abs(abs(plate_near(p.x).y) - 0.5 * PLATE_STEP);
      let far = vec3f(0.075, 0.095, 0.115) * (1.0 - 20.0 * y) + 0.4 * lit;
      let near = vec3f(0.42, 0.47, 0.52) * (0.62 - 16.0 * y + 0.75 * smoothstep(0.004, 0.0, abs(y + 0.0125)));
      let outer = step(0.5 * PLATE_STEP, abs(p.x - 0.5 * FIELD.x) - (0.5 * FIELD.x - PLATE_FIRST));
      c = mix(c, mix(near, far, inside(-hole) * (1.0 - outer)), inside(whole));
    }
  }
  let side = abs(abs(p.x - 0.5 * FIELD.x) - wide) - 0.0055;
  let barrel = max(side, abs(p.y - CORE_MIDDLE) - CORE_HALF - 0.085);
  let x = (abs(p.x - 0.5 * FIELD.x) - wide) / 0.0055 * sign(p.x - 0.5 * FIELD.x);
  return mix(c, vec3f(0.50, 0.56, 0.61) * round_metal(x) + 0.3 * lit, inside(barrel));
}
// What stands round the core is only drawn: the calculation has water up to the edges of its field and no wall in it.
const VESSEL = vec4f(0.95, 0.53, 0.695, 0.495); // its middle, and half of its inside
const THICK = 0.034;
const POOL_LEFT = 0.02;
const POOL_RIGHT = 1.715;
const OUTSIDE = 1.765;
const SURFACE = -0.015;
const FLOOR = 1.066;
const DECK = -0.065;
/** The distance to the vessel's inside, negative within. */
fn vessel_rim(p: vec2f) -> f32 {
  let q = abs(p - VESSEL.xy) - VESSEL.zw + 0.15;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - 0.15;
}
fn line_far(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let d = b - a;
  return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0));
}
fn concrete(p: vec2f) -> vec3f {
  let seam = min(abs(fract(p.y / 0.26 + 0.35) - 0.5) * 0.26, 1.0);
  let grain = 0.80 + 0.22 * noise(p * 9.0) + 0.12 * noise(p * 60.0) + 0.10 * noise(p * vec2f(130.0, 150.0));
  return vec3f(0.225, 0.225, 0.235) * grain * (1.0 - 0.35 * smoothstep(0.003, 0.001, seam));
}

const BANK = 0.885;
/** A row of houses: how much of the place it covers, and the light of its windows. The houses get their light one after the other. */
fn houses(p: vec2f, wide: f32, tall: f32, pane: vec2f, seed: f32) -> vec2f {
  let k = floor(p.x / wide);
  let u = fract(p.x / wide);
  let own = hash(vec2f(k, seed));
  let up = BANK - p.y;
  let top = tall * (0.34 + 0.66 * own * own) + select(0.0, 0.016, abs(u - 0.42) < 0.13 && own > 0.35);
  let covers = inside(up - top) * inside((u - 0.88 - 0.12 * hash(vec2f(k, seed + 2.0))) * wide);
  let cell = vec2f(p.x, up) / pane;
  let name = floor(cell) + seed * 31.0;
  let q = abs(fract(cell) - 0.5);
  let home = step(0.40, hash(name));
  let has = step(0.04 + 0.80 * hash(vec2f(k, seed + 5.0)) + 0.14 * hash(name + 3.0), view.lights);
  let on = home * has * inside((q.x - 0.27) * pane.x) * inside((q.y - 0.25) * pane.y) * step(up, top - 0.022) * step(0.012, up);
  return vec2f(covers, on * (0.65 + 0.35 * hash(name + 9.0)));
}
fn city(p: vec2f) -> vec3f {
  let up = BANK - p.y;
  // Night, with the last light low in the sky and the city's own over its roofs.
  var c = mix(vec3f(0.225, 0.205, 0.315), vec3f(0.050, 0.070, 0.145), smoothstep(0.0, 0.62, up));
  c = mix(c, vec3f(0.026, 0.036, 0.085), smoothstep(0.5, 1.2, up));
  let cloud = 0.65 * noise(p * vec2f(3.2, 13.0) + vec2f(view.risen / LAP * 3.0, 4.0)) + 0.35 * noise(p * vec2f(9.0, 31.0));
  c += vec3f(0.050, 0.044, 0.070) * smoothstep(0.42, 0.85, cloud) * smoothstep(0.10, 0.4, up);
  c += vec3f(0.30, 0.17, 0.06) * view.lights * exp(-max(up - 0.05, 0.0) / 0.20);
  let star = floor(p * 46.0);
  let spot = length(fract(p * 46.0) - 0.2 - 0.6 * vec2f(hash(star), hash(star + 5.0))) / 46.0;
  c += vec3f(0.55, 0.62, 0.75) * step(0.93, hash(star + 11.0)) * smoothstep(0.0016, 0.0004, spot) * smoothstep(0.45, 0.8, up) * (1.0 - 0.6 * view.lights);
  let far = houses(p + vec2f(0.013, 0.0), 0.052, 0.40, vec2f(0.0078, 0.0105), 3.0);
  c = mix(c, mix(vec3f(0.105, 0.105, 0.175), vec3f(0.19, 0.145, 0.15), view.lights), far.x);
  c = mix(c, vec3f(0.92, 0.66, 0.36), 0.75 * far.x * far.y);
  let near = houses(p, 0.088, 0.29, vec2f(0.0125, 0.0165), 8.0);
  c = mix(c, vec3f(0.052, 0.058, 0.098) + 0.03 * view.lights, near.x);
  c = mix(c, vec3f(1.0, 0.80, 0.48), near.x * near.y);
  // Lamps along the bank.
  let lamp = vec2f((fract(p.x / 0.062) - 0.5) * 0.062, up - 0.020);
  let lit = step(0.05 + 0.9 * hash(vec2f(floor(p.x / 0.062), 77.0)), view.lights);
  c = mix(c, vec3f(0.04, 0.045, 0.07), inside(up - 0.009));
  return c + lit * vec3f(1.0, 0.72, 0.38) * (smoothstep(0.0032, 0.0014, length(lamp)) + 0.22 * exp(-length(lamp) / 0.008));
}
/** Outside the hall: a city over the river, whose lights follow the power, and the line that carries it there. */
fn outdoors(p: vec2f) -> vec3f {
  var c: vec3f;
  if (p.y < BANK) {
    c = city(p);
  } else {
    let down = p.y - BANK;
    let wave = noise(vec2f(p.x * 34.0, down * 420.0 / (1.0 + 5.0 * down) - view.risen * 4.0)) - 0.5;
    let m = vec2f(p.x + wave * (0.004 + 0.045 * down), BANK - 1.25 * down - 0.022 * wave);
    c = city(m) * (0.60 - 1.3 * down) + vec3f(0.012, 0.022, 0.040) + 0.030 * max(wave, 0.0);
  }
  // A mast of steel before it, and its wires.
  let mast = vec2f(1.92, 0.99);
  let q = p - mast;
  let high = clamp(-q.y / 0.66, 0.0, 1.0);
  let half = mix(0.052, 0.006, pow(high, 0.75));
  var bar = abs(abs(q.x) - half) - 0.0016;
  let part = fract(high * 9.0);
  bar = min(bar, min(abs(q.x - half * (2.0 * part - 1.0)), abs(q.x + half * (2.0 * part - 1.0))) - 0.0009);
  bar = max(bar, max(-q.y - 0.66, q.y));
  let dark = vec3f(0.024, 0.028, 0.046);
  for (var k = 0; k < 3; k++) {
    let y = -0.44 - 0.085 * f32(k);
    let arm = 0.085 - 0.017 * f32(k);
    bar = min(bar, max(abs(q.y - y - 0.10 * abs(q.x)) - 0.0022, abs(q.x) - arm));
    for (var side = -1; side < 2; side += 2) {
      let hang = mast + vec2f(f32(side) * arm, y + 0.10 * arm + 0.022);
      bar = min(bar, line_far(p, hang - vec2f(0.0, 0.022), hang) - 0.0018);
      // To the hall on the left, away over the river on the right.
      let left = (hang.x - p.x) / (hang.x - OUTSIDE + 0.02);
      let right = (p.x - hang.x) / 0.62;
      let wire = select(hang.y + 0.26 * right - 0.52 * right * (1.0 - right) * -0.45, hang.y - 0.02 * left + 0.16 * left * (1.0 - left), p.x < hang.x);
      c = mix(c, dark, 0.8 * clamp(0.0011 * unit(), 0.35, 1.0) * inside(abs(p.y - wire) - 0.0010));
    }
  }
  c = mix(c, dark + vec3f(0.05, 0.055, 0.075) * smoothstep(0.0, -0.05, q.x), inside(bar));
  // The near bank.
  let grass = 1.035 + 0.010 * noise(vec2f(p.x * 14.0, 2.0)) + 0.006 * noise(vec2f(p.x * 160.0, 5.0)) - 0.035 * smoothstep(0.20, 0.0, abs(p.x - mast.x));
  c = mix(c, vec3f(0.030, 0.043, 0.044) * (0.8 + 0.5 * noise(p * vec2f(170.0, 60.0))), inside(grass - p.y));
  return c;
}
/** The hall over the pool: lamps under its roof, a walkway with a rail 1.1 m high, as the core is 3.7 m. */
fn hall(p: vec2f) -> vec3f {
  let bay = (fract(p.x / 0.34 + 0.21) - 0.5) * 0.34;
  let lamp = vec2f(bay, p.y + 0.40);
  let light = exp(-length(lamp * vec2f(1.5, 1.0)) / 0.13);
  var c = mix(vec3f(0.070, 0.082, 0.098), vec3f(0.115, 0.125, 0.140), smoothstep(-0.40, -0.02, p.y));
  c *= 1.0 - 0.18 * smoothstep(0.0025, 0.001, abs(fract(p.x / 0.0425) - 0.5) * 0.0425);
  c += vec3f(0.50, 0.40, 0.26) * light;
  let post = abs(abs(bay) - 0.17) - 0.010;
  c = mix(c, vec3f(0.050, 0.058, 0.070) + 0.05 * light, inside(post));
  // The blue of the water below, thrown up at the wall.
  c += vec3f(0.01, 0.06, 0.13) * min(view.power, 1.2) * exp((p.y - SURFACE) / 0.10);
  return c;
}
fn pool(p: vec2f) -> vec3f {
  let deep = (p.y - SURFACE) / (FLOOR - SURFACE);
  var c = mix(vec3f(0.115, 0.290, 0.335), vec3f(0.030, 0.095, 0.130), pow(clamp(deep, 0.0, 1.0), 0.55));
  // Sheets of steel line it; the lamps throw a moving net of light on them.
  let sheet = min(abs(fract(p.x / 0.105 + 0.3) - 0.5) * 0.105, abs(fract(p.y / 0.23) - 0.5) * 0.23);
  c *= 1.0 - 0.16 * smoothstep(0.0026, 0.0010, sheet);
  let t = TURN * view.risen / 3.0;
  let net = sin(p.x * 61.0 + 2.6 * sin(p.y * 23.0 + t)) + sin(p.y * 47.0 - p.x * 29.0 + 2.2 * sin(p.x * 31.0 - t));
  c += vec3f(0.10, 0.17, 0.17) * pow(max(0.0, 1.0 - abs(net) * 0.8), 3.0) * exp(-3.2 * deep);
  // The vessel's shadow.
  c *= 1.0 - 0.45 * smoothstep(0.09, 0.0, vessel_rim(p - vec2f(0.020, 0.030)) - THICK);
  c *= 1.0 - 0.5 * smoothstep(0.03, 0.0, FLOOR - p.y);
  return c;
}
/** All that is in front of the pool and the hall, up to the vessel. */
fn surroundings(p: vec2f, water: vec3f, rim: f32) -> vec3f {
  let k = rod_near(p.x);
  let x = p.x - ROD_FIRST - f32(k) * ROD_PITCH;
  let tube = max(abs(x) - ROD_HALF - 0.009, p.y - 0.050);
  if (rim < -2.0 / unit() && tube > 2.0 / unit()) {
    return water;
  }
  if (p.x > OUTSIDE + 1.0 / unit()) {
    return outdoors(p);
  }
  let ripple = SURFACE + 0.0011 * sin(p.x * 53.0 + TURN * view.risen) + 0.0008 * sin(p.x * 97.0 - 2.0 * TURN * view.risen);
  var c = mix(hall(p), pool(p), inside(ripple - p.y));
  c = mix(c, vec3f(0.60, 0.80, 0.84), 0.75 * inside(abs(p.y - ripple) - 0.0016));
  // A ladder down into the pool, a rung every 30 cm.
  let step_x = abs(p.x - 0.115);
  let rail = max(abs(step_x - 0.036) - 0.0045, max(p.y - 0.80, DECK - p.y));
  let rung = max(max(abs(fract(p.y / 0.056) - 0.5) * 0.056 - 0.0035, step_x - 0.036), max(p.y - 0.79, DECK - p.y));
  let wet = mix(vec3f(0.62, 0.67, 0.70), vec3f(0.17, 0.33, 0.38), smoothstep(SURFACE - 0.002, 0.10, p.y)) * (1.0 - 0.45 * smoothstep(0.1, 0.8, p.y));
  c = mix(c, wet * (0.75 + 0.35 * smoothstep(0.003, -0.003, rung)), inside(rung));
  c = mix(c, wet * round_metal((p.x - 0.115 - 0.036 * sign(p.x - 0.115)) / 0.0045), inside(rail));
  // The walkway behind the rods' housings.
  let post = max(abs(fract(p.x / 0.2 + 0.25) - 0.5) * 0.2 - 0.0042, max(p.y - DECK, -0.275 - p.y));
  let bars = min(abs(p.y + 0.275), abs(p.y + 0.170)) - 0.0045;
  let steel = vec3f(0.50, 0.46, 0.33);
  c = mix(c, steel * 0.72, inside(post));
  c = mix(c, steel * (1.0 - 90.0 * (p.y + select(0.170, 0.275, p.y < -0.22))), inside(bars));
  let deck = abs(p.y - DECK) - 0.010;
  let grate = 0.55 + 0.45 * step(0.3, fract(p.x / 0.011));
  c = mix(c, mix(vec3f(0.21, 0.235, 0.26) * grate, vec3f(0.60, 0.62, 0.62), smoothstep(-0.0050, -0.0075, p.y - DECK)), inside(deck));
  // The steam's way out to the turbine, and the water's way in.
  let pipe = max(abs(p.y - 0.165) - 0.032, VESSEL.x + VESSEL.z - p.x);
  c = mix(c, vec3f(0.50, 0.56, 0.60) * round_metal((p.y - 0.165) / 0.032), inside(pipe));
  let feed = max(abs(p.y - 0.830) - 0.022, p.x - VESSEL.x + VESSEL.z);
  c = mix(c, vec3f(0.30, 0.40, 0.45) * round_metal((p.y - 0.830) / 0.022), inside(feed));
  // Concrete round the pool, lined with steel, and the hall's own wall.
  let ground = max(POOL_LEFT - p.x, max(p.x - POOL_RIGHT, p.y - FLOOR));
  let solid = select(ground, min(ground, p.y - DECK + 0.010), p.x < POOL_RIGHT);
  c = mix(c, concrete(p) * (1.0 - 0.30 * smoothstep(0.2, 0.9, p.y)), inside(-solid));
  c = mix(c, vec3f(0.50, 0.57, 0.60), inside(abs(solid - 0.004) - 0.0035) * step(DECK, p.y));
  if (p.x > OUTSIDE - 1.0 / unit()) {
    c = mix(outdoors(p), c, inside(p.x - OUTSIDE));
  }
  // The vessel: thick steel with a bright lining. Light falls on it from the upper left.
  let deep = rim / THICK;
  var wall = vec3f(0.36, 0.385, 0.415) * (1.12 - 0.22 * p.x - 0.30 * p.y) * (1.05 - 0.45 * deep);
  wall *= 0.94 + 0.12 * noise(vec2f(p.x + p.y, 6.0 * (p.x - p.y)) * 40.0);
  wall += vec3f(0.35, 0.37, 0.38) * smoothstep(0.0045, 0.0, THICK - rim) * step(p.y + 0.6 * p.x, 0.95);
  wall = mix(wall, vec3f(0.62, 0.67, 0.71) * (1.1 - 0.25 * p.x), smoothstep(0.0065, 0.0045, rim));
  wall *= 1.0 - 0.5 * smoothstep(0.0012, 0.0, abs(rim - 0.0065));
  // The head's flange with its bolts.
  let away = abs(p.x - VESSEL.x) - VESSEL.z;
  let flange = max(abs(p.y - 0.235) - 0.022, abs(away - 0.026) - 0.026);
  c = mix(c, wall, inside(rim - THICK));
  c = mix(c, vec3f(0.44, 0.47, 0.50) * (1.0 - 9.0 * (p.y - 0.235)) * (1.0 - 0.6 * smoothstep(0.0016, 0.0006, abs(p.y - 0.235))), inside(flange) * inside(0.007 - rim));
  c = mix(c, water, inside(rim));
  // A housing over each rod, cut open.
  let bore = abs(x) - ROD_HALF - 0.003;
  let metal = mix(vec3f(0.50, 0.55, 0.60) * round_metal(x / (ROD_HALF + 0.009)), vec3f(0.025, 0.035, 0.045), inside(bore));
  return mix(c, rods(p, metal, vec3f(0.0)), inside(tube));
}

struct Whole { @builtin(position) at: vec4f, @location(0) world: vec2f, }
@vertex
fn vessel_vertex(@builtin(vertex_index) n: u32) -> Whole {
  let corner = vec2f(f32((n << 1u) & 2u), f32(n & 2u));
  let away = corner * view.raster - view.origin;
  let scale = dot(view.across, view.across);
  var out: Whole;
  out.at = vec4f(corner * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
  out.world = vec2f(dot(away, view.across), dot(away, view.down)) / scale;
  return out;
}
@fragment
fn vessel_fragment(in: Whole) -> @location(0) vec4f {
  let p = in.world;
  let rim = vessel_rim(p);
  if (rim * unit() > 1.0) {
    return vec4f(light_of(surroundings(p, vec3f(0.0), rim)), 1.0);
  }
  // Dark water before the round back of the vessel, a little lighter in the middle and at the top.
  let bow = (p.x - VESSEL.x) / VESSEL.z;
  var c = mix(vec3f(0.040, 0.125, 0.175), vec3f(0.018, 0.062, 0.098), p.y / FIELD.y) * (1.12 - 0.6 * bow * bow);
  c *= 1.0 - 0.5 * smoothstep(-0.05, 0.0, rim);
  c *= 1.0 - 0.55 * shade(p);
  // Water round working fuel glows blue: by the splits nearby, and brightest at the metal itself.
  let far = max(plate_far(p), 0.0);
  let shine = max(glow(p), 0.0) * (0.42 + 0.75 * exp(-far / 0.020));
  let blue = 1.0 - exp(-1.7 * shine);
  let lit = vec3f(0.03, 0.36, 0.92) * blue + vec3f(0.20, 0.34, 0.10) * blue * blue * blue;
  c = frame(p, c + lit, lit);
  let steam = steam_in(cell_of(p));
  c = mix(c, vec3f(0.30, 0.44, 0.54), 0.12 * steam);
  for (var k = 0; k < 3; k++) {
    let size = array(0.012, 0.03, 0.02)[k];
    let b = bubbles(p, size, f32(k));
    c = c * (1.0 - b.a) + b.rgb * (0.55 + 0.45 * b.a);
  }
  c = rods(p, plates(p, c, lit), lit);
  return vec4f(light_of(surroundings(p, c, rim)), 1.0);
}

struct Neutron {
  @builtin(position) at: vec4f,
  @location(0) local: vec2f, // in radii, the head at 0, its trail along -x
  @location(1) @interpolate(flat) light: vec3f,
  @location(2) @interpolate(flat) trail: f32,
  @location(3) @interpolate(flat) flash: f32,
}
/** One of SHOWN_OF neutrons, those with the mark, as long as it is in the vessel, and the light of one of FLASH_OF splits. */
@vertex
fn neutron_vertex(@builtin(vertex_index) n: u32, @builtin(instance_index) i: u32) -> Neutron {
  let one = neutrons[i];
  var out: Neutron;
  let flash = one.w <= FLASH;
  if ((!flash && one.z < TURN) || vessel_rim(one.xy) > 0.0) {
    out.at = vec4f(2.0, 2.0, 0.0, 1.0);
    return out;
  }
  let slowed = clamp(one.w / SLOW, 0.0, 1.0);
  let fast = 1.0 - smoothstep(0.0, 0.7, slowed);
  var r = 0.0021;
  out.trail = 20.0 * fast;
  out.light = light_of(mix(vec3f(1.0, 0.78, 0.40), vec3f(0.30, 0.85, 1.0), smoothstep(0.35, 1.0, slowed))) * mix(0.42, 0.95, fast);
  if (one.w == WAITING) {
    // Those still to come stay where they are and shimmer, each in its own time.
    let own = hash(one.xy * 4096.0);
    r = 0.0017;
    out.trail = 0.0;
    out.light = light_of(vec3f(0.68, 0.48, 1.0)) * (0.05 + 0.40 * pow(0.5 + 0.5 * sin(TURN * (view.risen + own)), 6.0));
  }
  if (flash) {
    let left = 1.0 + one.w - FLASH;
    r = 0.015 * (1.25 - 0.25 * left);
    out.trail = 0.0;
    out.flash = 1.0;
    out.light = light_of(vec3f(1.0, 0.90, 0.68)) * 1.6 * left * left;
  }
  r = max(r, 1.2 / unit());
  let side = vec2f(f32(n & 1u), f32(n >> 1u));
  out.local = vec2f(mix(-1.0 - out.trail, 1.0, side.x), mix(-1.0, 1.0, side.y));
  let ahead = vec2f(cos(one.z), sin(one.z));
  out.at = placed(one.xy + r * (out.local.x * ahead + out.local.y * vec2f(-ahead.y, ahead.x)));
  return out;
}
@fragment
fn neutron_fragment(in: Neutron) -> @location(0) vec4f {
  let far = length(in.local);
  var light = 1.0 - smoothstep(0.35, 1.0, far);
  if (in.flash > 0.0) {
    // A small bright heart in a wide soft light.
    let wide = max(0.0, 1.0 - far);
    light = 1.0 - smoothstep(0.10, 0.24, far) + 0.30 * wide * wide;
  } else if (in.trail > 0.0 && in.local.x < 0.0) {
    let along = 1.0 + in.local.x / (in.trail + 1.0);
    light = max(light, 0.50 * along * along * along * (1.0 - smoothstep(0.1, 0.6, abs(in.local.y))));
  }
  // Light only: nothing behind is covered.
  return vec4f(in.light * light, 0.0);
}
