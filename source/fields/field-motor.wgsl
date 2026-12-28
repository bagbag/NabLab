// The electric machine cut across (runtime/field-motor.ts), in the units of model/motor-field.ts: its middle at 0, y down.
// All of it is worked out for each pixel, so edges and field lines stay sharp however near one looks.
struct View {
  across: vec2f, down: vec2f, middle: vec2f, raster: vec2f, // pixels: a unit right, a unit down, the machine's middle, the view
  angle: f32, pixel: f32, lines: f32, lamps: f32, // of the magnet; units in a pixel; 1 with field lines; lamps a coil, or -1 on the battery
  current: vec4f, // through each coil, 1 at 150 ampere-turns, above 0 into the picture on the side the angles start from; then the seconds
  passed: vec4f, // what has come through each coil, in steps of the marks that go with it
  glow: vec4f, // of the lamps of each coil, 0 to 1
  hand: vec4f, // 1 while it holds the magnet, where on the magnet it took hold, and where it is now
}
@group(0) @binding(0) var<uniform> view: View;
// What iron and coils add to the magnet's field: A at each node, tesla times units.
@group(0) @binding(1) var<storage, read> added: array<f32>;

const ROUND = 6.2831853;
const THIRD = 2.0943951;
// The field lines are this far apart in A.
const STEP = 0.045;
const TUBE = 0.0085;
// The windings: round wires in rows along the tooth. Each stands for five turns.
const WIRE = 0.90 * MM;
const PITCH = 1.88 * MM;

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
fn stroke(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let way = b - a;
  return length(p - a - way * clamp(dot(p - a, way) / dot(way, way), 0.0, 1.0));
}

/** Where a point lies in the nearest slot: along its middle, off that, off the middle of the tooth beside it, and which tooth. */
struct Slot { along: f32, across: f32, off: f32, tooth: i32, }
fn slot_at(p: vec2f) -> Slot {
  let angle = atan2(p.y, p.x);
  let k = round((angle - 0.5 * THIRD) / THIRD);
  let slant = angle - (k + 0.5) * THIRD;
  let r = length(p);
  let along = r * cos(slant);
  let across = r * sin(slant);
  let tooth = (i32(k) + select(1, 0, across < 0.0) + 3) % 3;
  return Slot(along, across, along * 0.8660254 - abs(across) * 0.5, tooth);
}
fn slot_depth(r: f32, at: Slot) -> f32 { return min(YOKE - r, min(at.along - SLOT, at.off - TOOTH)); }
/** How deep a point lies in iron, below 0 outside: `machineIron` of the model. */
fn iron_depth(p: vec2f) -> f32 {
  let r = length(p);
  let at = slot_at(p);
  let gap = min(min(OPENING - abs(at.across), at.along), SLOT + MM - at.along);
  let stator = min(min(OUTSIDE - r, r - BORE), min(-slot_depth(r, at), -gap));
  return max(stator, min(CORE - r, r - SHAFT));
}

fn spread(t: f32) -> vec4f {
  let s = 1.0 - t;
  return vec4f(s * s * s, 4.0 - 6.0 * t * t + 3.0 * t * t * t, 4.0 - 6.0 * s * s + 3.0 * s * s * s, t * t * t) / 6.0;
}
fn slopes(t: f32) -> vec4f {
  let s = 1.0 - t;
  return vec4f(-0.5 * s * s, 1.5 * t * t - 2.0 * t, 2.0 * s - 1.5 * s * s, 0.5 * t * t);
}
/** A and how it grows to the right and down: a smooth curve through the grid's nodes, and the magnet itself by formula. */
fn field_at(p: vec2f) -> vec3f {
  let node = clamp(p / CELL + 0.5 * (NODES - 1.0), vec2f(1.0), vec2f(NODES - 2.001));
  let low = floor(node);
  let t = node - low;
  let x = spread(t.x);
  let y = spread(t.y);
  let to_right = slopes(t.x);
  let to_below = slopes(t.y);
  let first = vec2i(low) - vec2i(1, 1);
  var sum = vec3f(0.0);
  for (var j = 0; j < 4; j++) {
    for (var i = 0; i < 4; i++) {
      let value = added[(first.y + j) * i32(NODES) + first.x + i];
      sum += value * vec3f(x[i] * y[j], to_right[i] * y[j] / CELL, x[i] * to_below[j] / CELL);
    }
  }
  let apart = dot(p, p);
  let inner = CORE * CORE;
  let outer = MAGNET * MAGNET;
  if (apart > inner) {
    let c = cos(view.angle);
    let s = sin(view.angle);
    let within = apart < outer;
    let share = select(outer / apart, 1.0, within) - inner / apart;
    let less = inner / (apart * apart) - select(outer / (apart * apart), 0.0, within);
    let aside = c * p.y - s * p.x;
    let slope = vec2f(-s, c) * share + 2.0 * aside * less * p;
    sum += 0.5 * REMANENCE * vec3f(aside * share, slope.x, slope.y);
  }
  return sum;
}
/** How much of a field line covers this pixel. */
fn line_at(field: vec3f) -> f32 {
  let strength = length(field.yz);
  let step = field.x / STEP + 0.5;
  let away = abs(step - round(step)) * STEP / max(strength, 1e-5);
  let wide = max(0.0017, 0.6 * view.pixel);
  // Where there is next to no field, a line would be a blot; where they crowd, they would close up.
  return cover(wide - away) * smoothstep(0.012, 0.06, strength) * min(1.0, 0.3 * STEP / (wide * max(strength, 1e-5)));
}

/** The upper bow of an S, open at its lower right. */
fn bow(at: vec2f, size: f32) -> f32 {
  let p = at - vec2f(0.0, size);
  if (p.x > 0.0 && p.y < 0.35 * p.x) { return min(length(p - size * vec2f(0.944, 0.33)), length(p + vec2f(0.0, size))); }
  return abs(length(p) - size);
}
fn letter_s(p: vec2f, size: f32) -> f32 { return min(bow(p, size), bow(-p, size)); }
fn letter_n(p: vec2f, size: f32) -> f32 {
  let w = 0.85 * size;
  let h = 1.9 * size;
  return min(stroke(p, vec2f(-w, h), vec2f(w, -h)), abs(abs(p.x) - w) + max(0.0, abs(p.y) - h));
}
fn magnet(p: vec2f, r: f32) -> vec3f {
  let north = vec2f(cos(view.angle), sin(view.angle));
  let towards = dot(p, north);
  var c = mix(vec3f(0.17, 0.36, 0.74), vec3f(0.80, 0.23, 0.20), smoothstep(-0.05, 0.05, towards));
  // Ground and lacquered: a round edge, and the lamp above in it.
  let round_off = smoothstep(0.0, 1.1 * MM, min(MAGNET - r, r - CORE));
  let lit = dot(p / r, vec2f(-0.55, -0.83));
  c *= 0.72 + 0.28 * round_off;
  c += vec3f(0.20, 0.20, 0.22) * (1.0 - round_off) * max(0.0, lit * select(-1.0, 1.0, r > 0.5 * (MAGNET + CORE)));
  c += vec3f(0.10) * square(square(max(0.0, lit)));
  let up = select(-north, north, towards > 0.0);
  let letter = p - 7.0 * MM * up;
  let q = vec2f(dot(letter, vec2f(-up.y, up.x)), dot(letter, up));
  let size = 0.62 * MM;
  let ink = select(letter_s(q, size), letter_n(q, size), towards > 0.0);
  return mix(c, vec3f(0.97), 0.92 * cover(0.24 * MM - ink));
}

/** How brightly a current is shown: a small one is seen well, or a slow turn would show none. */
fn seen_current(current: f32) -> f32 { return min(1.0, 1.3 * abs(current) / (abs(current) + 0.3)); }

/** The cut wires of a coil's half in a slot, with the current that goes in (a cross) or comes out (a dot). */
fn winding(p: vec2f, at: Slot) -> vec3f {
  let depth = slot_depth(length(p), at);
  // Paper lines the slot, and resin fills it.
  var c = mix(vec3f(0.10, 0.085, 0.07), vec3f(0.72, 0.66, 0.50), cover(0.30 * MM - abs(depth - 0.32 * MM)));
  let u = at.along * 0.5 + abs(at.across) * 0.8660254;
  let row = floor((at.off - TOOTH - 1.45 * MM) / (0.8660254 * PITCH));
  let sign = select(-1.0, 1.0, at.across < 0.0);
  let current = sign * view.current[at.tooth];
  let strong = seen_current(current);
  for (var k = 0; k < 2; k++) {
    let v = row + f32(k);
    let shift = 0.5 * abs(v - 2.0 * round(0.5 * v));
    let off = TOOTH + 1.45 * MM + v * 0.8660254 * PITCH;
    let centre = (round(u / PITCH - shift) + shift) * PITCH;
    let along = centre * 0.5 + off * 0.8660254;
    let across = centre * 0.8660254 - off * 0.5;
    let room = min(min(YOKE - length(vec2f(centre, off)), along - SLOT), off - TOOTH);
    if (v < 0.0 || room < WIRE + 0.5 * MM || across < WIRE + 0.12 * MM) { continue; }
    // In the wire's own terms, 1 at its edge; x across and y towards the outside, as seen on the screen.
    let q = vec2f(u - centre, at.off - off) / WIRE;
    let r = length(q);
    let inside = cover((1.0 - r) * WIRE);
    if (inside <= 0.0) { continue; }
    var wire = mix(vec3f(0.78, 0.43, 0.23), vec3f(0.93, 0.62, 0.40), 0.5 - 0.35 * (q.x + q.y));
    wire = mix(wire, vec3f(0.27, 0.10, 0.05), smoothstep(0.80, 0.90, r));
    wire *= 0.62 + 0.10 * hash(vec2f(centre / PITCH, v));
    // Rings that widen come out of the picture, rings that close go in.
    let ring = square(0.5 + 0.5 * cos(ROUND * (0.8 * r + sign * view.passed[at.tooth])));
    wire += vec3f(1.0, 0.56, 0.16) * strong * (0.35 + 0.50 * ring) * (1.0 - smoothstep(0.70, 0.95, r));
    let mark = select(0.30 - r, 0.13 - min(abs(q.x - q.y), abs(q.x + q.y)) * 0.7071, current > 0.0);
    let there = smoothstep(0.02, 0.12, strong) * cover(mark * WIRE) * (1.0 - smoothstep(0.62, 0.70, r));
    // White on dull copper, dark on a wire that glows.
    wire = mix(wire, mix(vec3f(1.0, 0.97, 0.88), vec3f(0.17, 0.04, 0.01), smoothstep(0.40, 0.50, strong)), there);
    c = mix(c, wire, inside);
  }
  return c;
}

fn steel(p: vec2f, depth: f32, strength: f32) -> vec3f {
  let r = length(p);
  // Rolled sheet: fine streaks one way, and a sheen across the disc. It pales where the field fills it.
  let grain = noise(vec2f(9.0, 240.0) * p) - 0.5 + 0.6 * (noise(vec2f(30.0, 700.0) * p) - 0.5) * smoothstep(0.004, 0.0015, view.pixel);
  let sheen = dot(p, vec2f(-0.55, -0.83));
  var c = vec3f(0.290, 0.325, 0.375) + vec3f(0.115, 0.120, 0.125) * smoothstep(0.1, 1.5, strength);
  c += vec3f(0.24, 0.20, 0.13) * smoothstep(1.35, 1.9, strength);
  c *= 1.0 + 0.10 * grain + 0.13 * sheen;
  // Its edges are broken, and catch the light from above.
  let edge = 1.0 - smoothstep(0.0, 0.32 * MM, depth);
  if (edge > 0.0) {
    let e = 0.1 * MM;
    let slope = vec2f(iron_depth(p + vec2f(e, 0.0)) - depth, iron_depth(p + vec2f(0.0, e)) - depth) / e;
    c += 0.24 * edge * dot(slope, vec2f(0.45, 0.80));
  }
  return c;
}
fn shaft(p: vec2f, r: f32) -> vec3f {
  let turned = 0.5 + 0.5 * cos(2.0 * (atan2(p.y, p.x) + 0.9));
  var c = vec3f(0.40, 0.42, 0.46) + 0.22 * square(turned) + 0.02 * sin(r / MM * 26.0) * smoothstep(0.006, 0.002, view.pixel);
  c *= mix(0.55, 1.0, smoothstep(0.0, 0.5 * MM, SHAFT - r));
  // The hole that the lathe held it by.
  c = mix(c, vec3f(0.12, 0.13, 0.15) + 0.2 * clamp(p.y / MM, 0.0, 1.0), cover(0.8 * MM - r));
  // A flat, which shows that it turns.
  let north = vec2f(cos(view.angle), sin(view.angle));
  return mix(c, vec3f(0.22, 0.24, 0.28), cover(dot(p, north) - 2.75 * MM));
}

/** What each coil's two wires do: out of their slots at these angles, then in a wide bend along the rim at these radii to the foot. */
const LEAVES = array<vec2f, 3>(vec2f(-0.349, 0.349), vec2f(2.443, 1.745), vec2f(4.538, 3.840));
const LIES = array<vec2f, 3>(vec2f(0.980, 0.952), vec2f(0.980, 0.952), vec2f(1.036, 1.008));
const FOOT = array<f32, 3>(1.46, 1.68, 1.68);
const BEND = 0.19;
fn harness(under: vec3f, p: vec2f) -> vec3f {
  let r = length(p);
  if (r < 0.60 || r > 1.09) { return under; }
  var angle = atan2(p.y, p.x);
  if (angle < -0.25 * ROUND) { angle += ROUND; }
  var c = under;
  for (var k = 0; k < 3; k++) {
    let current = view.current[k];
    for (var way = 0; way < 2; way++) {
      let leaves = LEAVES[k][way];
      let lies = LIES[k][way];
      let on = select(-1.0, 1.0, FOOT[k] > leaves) * (angle - leaves);
      // Beside the straight part and beyond the rim, both from where the bend begins.
      let q = vec2f(r * on - BEND, r - lies + BEND);
      let end = lies * abs(FOOT[k] - leaves) - BEND;
      var off = length(vec2f(q.x + BEND, max(0.0, 0.647 - r)));
      var gone = r;
      if (q.y > 0.0) {
        off = abs(length(q) - BEND);
        gone = lies - BEND + BEND * atan2(q.y, -q.x);
        if (q.x > 0.0) {
          off = length(vec2f(q.y - BEND, max(0.0, q.x - end)));
          gone = lies + 0.5708 * BEND + q.x;
        }
      }
      c *= 1.0 - 0.45 * smoothstep(3.0 * TUBE, 0.6 * TUBE, off);
      let tube = cover(TUBE - off);
      if (tube > 0.0) {
        let bead = square(square(0.5 + 0.5 * cos(ROUND * ((1.0 - 2.0 * f32(way)) * gone / 0.07 - view.passed[k]))));
        let round_top = 1.0 - square(off / TUBE);
        let wire = light_of(vec3f(0.66, 0.34, 0.17) * (0.5 + 0.6 * round_top));
        c = mix(c, wire + vec3f(1.0, 0.50, 0.13) * seen_current(current) * (0.12 + 1.6 * bead) * round_top, tube);
      }
    }
  }
  return c;
}

fn box(p: vec2f, half_size: vec2f, soft: f32) -> f32 {
  let q = abs(p) - half_size + soft;
  return soft - length(max(q, vec2f(0.0))) - min(max(q.x, q.y), 0.0);
}
const EVENING = vec3f(1.0, 0.60, 0.26);
const GROUND = 0.40; // where the houses stand
const SILL = 0.61; // where the window ends
/** A house by its place in the street, from the machine outwards on the left (below 0) and right: middle, half width, eaves, ridge. */
fn house_at(place: i32) -> vec4f {
  let side = select(-1.0, 1.0, place >= 0);
  let k = f32(select(-place - 1, place, place >= 0));
  let chance = vec3f(hash(vec2f(f32(place) + 40.0, 1.0)), hash(vec2f(f32(place) + 40.0, 2.0)), hash(vec2f(f32(place) + 40.0, 3.0)));
  return vec4f(side * (1.02 + 0.265 * k + 0.02 * chance.x), 0.102 + 0.022 * chance.y, GROUND - 0.235 - 0.045 * chance.z, 0.050 + 0.035 * chance.x);
}
/** The light of a house: which coil feeds it, and nothing while the street has fewer. */
fn house_light(place: i32) -> f32 {
  let k = select(-place - 1, place, place >= 0);
  if (k > 5) { return 0.0; }
  let n = 2 * k + select(0, 1, place >= 0);
  return select(0.0, view.glow[n % 3], f32(n / 3) < view.lamps);
}
fn nearest_house(x: f32) -> i32 {
  let k = i32(clamp(round((abs(x) - 1.03) / 0.265), 0.0, 9.0));
  return select(-k - 1, k, x >= 0.0);
}
fn fir(p: vec2f, height: f32) -> f32 {
  let up = p.y / height;
  let wide = 0.30 * height * (1.0 - up) * (0.72 + 0.28 * fract(up * 5.0 + 0.1)) ;
  return min(wide - abs(p.x), min(p.y, height - p.y));
}
/** The street in the snow outside the window. In light. */
fn street(p: vec2f) -> vec3f {
  let now = view.current.w;
  let high = clamp((GROUND - p.y) / 1.9, 0.0, 1.0);
  var c = mix(light_of(vec3f(0.54, 0.54, 0.68)), light_of(vec3f(0.18, 0.26, 0.45)), smoothstep(0.0, 0.85, high));
  c += light_of(vec3f(0.66, 0.40, 0.30)) * exp(-high * 6.0) * 0.8;
  // Clouds that drift, and stars between them.
  let cloud = smoothstep(0.50, 0.88, 0.65 * noise(vec2f(1.1 * p.x + 0.02 * now, 4.2 * p.y)) + 0.35 * noise(vec2f(2.7 * p.x + 0.03 * now, 10.0 * p.y) + 7.0));
  let spot = floor(p * 26.0);
  let star = length(p * 26.0 - spot - vec2f(hash(spot), hash(spot + 9.0)) * 0.8 - 0.1);
  c += vec3f(0.55, 0.62, 0.8) * step(0.80, hash(spot + 3.0)) * hash(spot + 5.0) * smoothstep(0.07, 0.01, star) * 0.3 * high * (1.0 - cloud);
  c = mix(c, light_of(vec3f(0.23, 0.26, 0.40)), 0.6 * cloud * smoothstep(0.02, 0.3, high));
  // Two ridges under snow, the nearer one wooded.
  let far = 0.05 + 0.10 * noise(vec2f(1.3 * p.x + 3.0, 1.0)) + 0.03 * noise(vec2f(6.0 * p.x, 2.0));
  c = mix(c, light_of(vec3f(0.33, 0.38, 0.52)) * (0.8 + 0.3 * noise(p * vec2f(9.0, 22.0))), cover(p.y - far));
  let near = 0.19 + 0.09 * noise(vec2f(1.7 * p.x + 20.0, 4.0));
  c = mix(c, light_of(vec3f(0.40, 0.46, 0.60)), cover(p.y - near));
  for (var row = 0; row < 2; row++) {
    let wide = 0.075 + 0.03 * f32(row);
    let tree = floor(p.x / wide);
    let chance = hash(vec2f(tree, 60.0 + f32(row)));
    let foot = near + 0.02 + 0.05 * f32(row) + 0.03 * chance;
    let shape = fir(vec2f(p.x - (tree + 0.5) * wide - (chance - 0.5) * 0.02, foot - p.y), (0.10 + 0.07 * chance) * (1.0 + 0.3 * f32(row)));
    let snowed = smoothstep(0.35, 0.8, noise(p * vec2f(60.0, 90.0)));
    c = mix(c, mix(light_of(vec3f(0.12, 0.17, 0.24)), light_of(vec3f(0.36, 0.42, 0.54)), 0.55 * snowed), cover(shape) * step(0.3, chance));
  }
  // The snow of the street, lit from the houses.
  let place = nearest_house(p.x);
  var pool = 0.0;
  var haze = 0.0;
  for (var by = -2; by <= 2; by++) {
    let other = place + by;
    if (abs(p.x) < 1.2 && (other >= 0) != (place >= 0)) { continue; }
    let light = house_light(other);
    let h = house_at(other);
    let lantern = p - vec2f(h.x + h.y + 0.028, GROUND - 0.16);
    pool += light * (exp(-square((p.x - h.x) / 0.10) - square((p.y - GROUND - 0.025) / 0.055)) + 0.9 * exp(-square(lantern.x / 0.07) - square((p.y - GROUND - 0.03) / 0.035)));
    haze += light * (0.55 * exp(-length(lantern) / 0.045) + 0.13 * exp(-length(lantern) / 0.16));
  }
  let drift = noise(p * vec2f(5.0, 26.0)) * 0.6 + noise(p * vec2f(40.0, 160.0)) * 0.4;
  let snow = light_of(mix(vec3f(0.44, 0.50, 0.66), vec3f(0.30, 0.35, 0.50), smoothstep(GROUND, SILL, p.y)) * (0.86 + 0.24 * drift));
  c = mix(c, snow + EVENING * pool * (0.60 + 0.3 * drift), cover(p.y - GROUND + 0.012 * noise(vec2f(9.0 * p.x, 0.0))));
  // The house itself.
  let h = house_at(place);
  let q = vec2f(p.x - h.x, p.y);
  let light = house_light(place);
  let chance = hash(vec2f(f32(place) + 40.0, 8.0));
  let wall = min(h.y - abs(q.x), min(q.y - h.z, GROUND + 0.006 - q.y));
  // Most roofs run along the street and show a slope under snow; the others turn their gable to it.
  let gabled = hash(vec2f(f32(place) + 40.0, 9.0)) > 0.65;
  let run = select(0.30, 1.0, gabled) * h.y;
  let roof_y = h.z - h.w * clamp((h.y - abs(q.x)) / run, 0.0, 1.0);
  let gable = min(q.y - roof_y, h.z + 0.002 - q.y);
  let front = max(wall, min(gable, h.y - abs(q.x)));
  if (front > -0.03) {
    let paint = mix(mix(vec3f(0.27, 0.20, 0.18), vec3f(0.38, 0.37, 0.35), step(0.33, chance)), vec3f(0.24, 0.26, 0.28), step(0.66, chance));
    let boards = 0.94 + 0.08 * noise(q * 90.0);
    var body = light_of(paint * boards * (0.80 + 0.22 * smoothstep(-h.y, h.y, q.x)));
    body += EVENING * light * 0.30 * exp(-length(p - vec2f(h.x + h.y + 0.028, GROUND - 0.16)) / 0.09) * light_of(paint * 2.0);
    // Windows with bars, curtains and a table lamp behind them; the door has a pane.
    let grid = vec2f(abs(q.x) - 0.45 * h.y, q.y - h.z - 0.065 - select(0.0, 0.115, q.y > h.z + 0.122));
    let ground_floor = q.y > h.z + 0.122;
    let door = ground_floor && q.x < 0.0;
    var pane = box(grid, vec2f(0.021, 0.030), 0.002);
    if (door) { pane = box(q - vec2f(-0.45 * h.y, GROUND - 0.050), vec2f(0.021, 0.050), 0.002); }
    if (h.z > GROUND - 0.29 && ground_floor && !door) { pane = box(q - vec2f(0.38 * h.y, GROUND - 0.075), vec2f(0.028, 0.028), 0.002); }
    body = mix(body, light_of(vec3f(0.62, 0.63, 0.66) * 0.62), cover(pane + 0.006));
    let bars = min(abs(grid.x), abs(grid.y));
    let inside = 0.62 + 0.38 * noise(vec2f(f32(place) * 9.0, 0.0) + q * vec2f(60.0, 34.0));
    let dark = light_of(vec3f(0.10, 0.13, 0.20)) * (1.0 + 1.2 * smoothstep(0.02, -0.03, grid.x + grid.y));
    let lit = EVENING * vec3f(1.0, 1.08, 1.15) * light * (1.9 * inside);
    if (door) {
      let glass = box(q - vec2f(-0.45 * h.y, GROUND - 0.075), vec2f(0.012, 0.016), 0.002);
      body = mix(body, light_of(vec3f(0.17, 0.12, 0.10)), cover(pane));
      body = mix(body, dark + lit, cover(glass));
    } else {
      body = mix(body, (dark + lit) * mix(0.35, 1.0, cover(bars - 0.0012)), cover(pane));
    }
    if (!gabled) { body = mix(body, light_of(vec3f(0.42, 0.47, 0.60)) * (0.85 + 0.25 * noise(q * vec2f(40.0, 140.0))), cover(h.z - q.y)); }
    c = mix(c, body, cover(front));
    // Snow on the roof, one side of it a little brighter.
    let slope = (q.y - roof_y) * h.y / length(vec2f(h.y, h.w));
    let cap = min(0.009 + 0.004 * noise(vec2f(50.0 * q.x, f32(place))) - abs(slope + 0.004), min(h.y + 0.018 - abs(q.x), h.z + 0.022 - q.y));
    c = mix(c, light_of(vec3f(0.62, 0.68, 0.82) * select(0.74, 1.0, q.x > 0.0)) + EVENING * haze * 0.4, cover(cap));
    let stack = box(q - vec2f(0.45 * h.y, h.z - 0.72 * h.w), vec2f(0.012, 0.045), 0.001);
    if (slope < -0.012) { c = mix(c, light_of(vec3f(0.30, 0.20, 0.18)), cover(stack)); }
  }
  // A lantern beside each house.
  let post = p - vec2f(h.x + h.y + 0.028, GROUND - 0.16);
  let iron = min(0.0030 + 0.003 * step(0.145, post.y) - abs(post.x), post.y);
  c = mix(c, light_of(vec3f(0.08, 0.09, 0.12)), cover(min(iron, 0.17 - post.y)));
  let head = min(0.011 - 0.25 * post.y - abs(post.x), 0.014 - abs(post.y));
  c = mix(c, light_of(vec3f(0.13, 0.14, 0.18)) + vec3f(1.0, 0.72, 0.40) * 3.2 * light, cover(head));
  c = mix(c, light_of(vec3f(0.07, 0.08, 0.11)), cover(min(0.004 - abs(post.y + 0.016), 0.015 - abs(post.x))));
  c += EVENING * haze;
  // Snow falls, in three depths.
  for (var layer = 1; layer < 4; layer++) {
    let size = 4.0 + 5.0 * f32(layer);
    let moved = p * size + vec2f(0.35 * sin(0.3 * now + f32(layer)) , -now * (0.55 + 0.12 * f32(layer))) + 13.0 * f32(layer);
    let cell = floor(moved);
    let at = moved - cell - 0.2 - 0.6 * vec2f(hash(cell), hash(cell + 31.0));
    c += (light_of(vec3f(0.50, 0.55, 0.66)) + EVENING * haze) * smoothstep(0.060, 0.01, length(at)) * step(0.62, hash(cell + 5.0)) * (0.2 + 0.6 * hash(cell + 6.0));
  }
  return c;
}

/** Planed boards, seen a little from above. */
fn planks(p: vec2f) -> vec3f {
  let deep = 1.0 / (p.y + 0.55);
  let q = vec2f(p.x * deep * 1.55, 3.2 * deep);
  let board = floor(q.y / 0.30);
  let along = q.x + 3.7 * hash(vec2f(board, 2.0));
  let ring = noise(vec2f(along * 1.3, q.y * 9.0 + board * 7.0));
  let grain = 0.55 * noise(vec2f(along * 5.0, q.y * 150.0 + 14.0 * ring)) + 0.45 * noise(vec2f(along * 22.0, q.y * 420.0));
  let bands = 0.5 + 0.5 * sin(ROUND * (q.y * 7.0 + 2.6 * ring));
  var c = mix(vec3f(0.30, 0.185, 0.115), vec3f(0.55, 0.375, 0.235), 0.25 + 0.40 * grain + 0.30 * bands * (0.4 + 0.6 * ring));
  c *= 0.90 + 0.18 * hash(vec2f(board, 5.0));
  let seam = abs(q.y / 0.30 - round(q.y / 0.30)) * 0.30;
  c *= mix(0.32, 1.0, smoothstep(0.003, 0.012, seam));
  // Years of work: scratches and dark spots.
  c *= 1.0 - 0.30 * smoothstep(0.62, 0.85, noise(q * vec2f(3.0, 7.0) + 5.0));
  return c;
}
/** The work lamp hangs over the bench on the left, out of the picture. */
fn work_light(p: vec2f) -> vec3f {
  let away = (p - vec2f(-0.75, 0.55)) * vec2f(0.62, 1.0);
  return vec3f(1.0, 0.86, 0.68) / (1.0 + dot(away, away) / 0.85);
}
/** The room: the window with the street in it, the sill and the bench. In light, before the machine. */
fn room(p: vec2f) -> vec3f {
  let shine = work_light(p);
  var c: vec3f;
  let bar = min(abs(p.x + 1.62), min(abs(p.x - 1.62), abs(p.x))) - 0.028;
  let beam = abs(p.y + 0.98) - 0.026;
  if (p.y < SILL) {
    c = street(p);
    // Frost in the corners of the panes, and the lamp in the glass.
    let corner = min(min(bar, beam), SILL - p.y);
    c = mix(c, light_of(vec3f(0.60, 0.67, 0.80)), 0.42 * smoothstep(0.16, 0.0, corner + 0.10 * noise(p * 22.0) + 0.05 * noise(p * 70.0)) );
    let frame = cover(-min(bar, beam));
    let round_edge = clamp(-min(bar, beam) / 0.012, 0.0, 1.0);
    c = mix(c, light_of(vec3f(0.40, 0.40, 0.40) * (0.62 + 0.38 * round_edge)) * (0.22 + 1.0 * shine), frame);
  } else {
    let away = max(0.0, p.y - 1.13);
    let board = select(planks(p), planks(vec2f(p.x, 1.13)) * 0.55, away > 0.0);
    c = light_of(board) * (vec3f(0.05, 0.065, 0.10) + 1.55 * shine);
    // Varnish: the evening lies on it, and the light of the houses.
    var gleam = light_of(vec3f(0.30, 0.34, 0.48)) * 0.30;
    for (var by = -1; by <= 1; by++) {
      let place = nearest_house(p.x) + by;
      gleam += EVENING * 0.30 * house_light(place) * exp(-square((p.x - house_at(place).x) / 0.11));
    }
    c += gleam * exp(-(p.y - SILL) / 0.17) * (0.6 + 0.8 * noise(p * vec2f(9.0, 160.0))) * step(away, 0.0);
    c = mix(c, light_of(vec3f(0.46, 0.44, 0.42)) * (0.18 + 1.0 * shine) * (0.75 + 0.5 * smoothstep(SILL + 0.045, SILL, p.y)), cover(SILL + 0.045 - p.y));
    c *= 1.0 - 0.5 * smoothstep(0.03, 0.0, abs(p.y - SILL - 0.055)) * step(SILL + 0.045, p.y);
    c += light_of(vec3f(0.65, 0.48, 0.33)) * shine * smoothstep(0.006, 0.0, abs(p.y - 1.13));
  }
  return c;
}
const FAN = vec3f(1.44, 0.12, 0.35); // its middle and how far its blades reach
/** A fan that a belt from behind the machine turns once for each turn of the magnet. */
fn fan(under: vec3f, p: vec2f) -> vec3f {
  var c = under;
  let shine = work_light(p);
  let q = p - FAN.xy;
  if (p.x < 0.80 || p.x > 1.90 || q.y < -0.50) { return c; }
  let r = length(q);
  let steel = light_of(vec3f(0.60, 0.62, 0.64));
  // Its foot and the post.
  let foot = length((p - vec2f(FAN.x, 0.815)) * vec2f(1.0, 3.6));
  c *= 1.0 - 0.6 * smoothstep(0.34, 0.18, length((p - vec2f(FAN.x + 0.03, 0.845)) * vec2f(1.0, 3.6)));
  let enamel = light_of(vec3f(0.115, 0.27, 0.225));
  c = mix(c, enamel * (0.10 + 0.9 * shine), cover((0.20 - length((p - vec2f(FAN.x, 0.835)) * vec2f(1.0, 3.6))) * 0.5));
  c = mix(c, enamel * (0.12 + 1.6 * shine), cover((0.20 - foot) * 0.5));
  c = mix(c, enamel * (0.12 + 1.6 * shine * (0.6 + 9.0 * (0.026 - abs(q.x)))), cover(min(0.026 - abs(q.x), min(q.y, 0.70 - q.y))));
  // The belt round both pulleys, with a mark every so often that goes along.
  let belt = abs(abs(q.y) - 0.105) + 9.0 * max(0.0, max(q.x, -0.64 - q.x));
  let ends = select(9.0, abs(r - 0.105), q.x > 0.0);
  let rides = 0.5 + 0.5 * cos(ROUND * (q.x * select(-1.0, 1.0, q.y > 0.0) + 0.105 * view.angle) / 0.055);
  c = mix(c, light_of(vec3f(0.20, 0.13, 0.09) + 0.13 * rides) * (0.3 + 1.4 * shine), cover(0.011 - min(belt, ends)));
  // Five blades of brass, each twisted: one side catches the light.
  let turned = atan2(q.y, q.x) - view.angle - 0.9 * r;
  let blade = turned - ROUND / 5.0 * round(turned * 5.0 / ROUND);
  let half_blade = 0.44 * sqrt(clamp(r / FAN.z, 0.0, 1.0));
  let edge = min(r * (half_blade - abs(blade)), FAN.z - r - 0.05 * square(blade / 0.44));
  c *= 1.0 - 0.25 * smoothstep(-0.02, 0.03, min(edge, 0.03));
  let facing = 0.5 + 0.5 * cos(atan2(q.y, q.x) + 2.2);
  let brass = light_of(mix(vec3f(0.50, 0.33, 0.13), vec3f(0.98, 0.78, 0.42), 0.18 + 0.42 * facing + 0.38 * smoothstep(-0.44, 0.44, blade)));
  c = mix(c, brass * (0.10 + 1.7 * shine) + 0.5 * steel * shine * smoothstep(0.008, 0.0, edge), cover(edge));
  c = mix(c, brass * (0.3 + 1.6 * shine) * (0.65 + 5.0 * max(0.0, 0.07 - length(q + 0.02))), cover(0.060 - r));
  // The guard: rings, and spokes that hold them.
  let ring = min(min(abs(r - 0.385), abs(r - 0.28)), abs(r - 0.17));
  let spoke = abs(sin(4.0 * atan2(q.y, q.x))) * 0.25 * r + 9.0 * max(0.0, max(r - 0.385, 0.06 - r));
  c = mix(c, steel * (0.12 + 1.3 * shine), cover(min(0.0045, select(0.0045, 0.009, r > 0.35)) - ring));
  return mix(c, steel * (0.10 + 1.1 * shine), 0.9 * cover(0.0035 - spoke));
}
/** A 6 V block as cameras used them, with the electronics that switch it under its cap. */
fn battery(under: vec3f, p: vec2f) -> vec3f {
  let q = p - vec2f(-1.20, 0.50);
  let shine = work_light(p);
  var c = under * (1.0 - 0.6 * smoothstep(0.10, -0.02, length(max(abs(q - vec2f(0.03, 0.33)) - vec2f(0.15, 0.01), vec2f(0.0)))));
  let body = box(q, vec2f(0.165, 0.33), 0.022);
  if (body < -0.02) { return c; }
  let round_side = 0.62 + 0.5 * exp(-square((q.x + 0.07) / 0.07)) - 1.6 * max(0.0, q.x - 0.09);
  var paint = select(vec3f(0.12, 0.13, 0.15), vec3f(0.80, 0.42, 0.17), q.y < -0.13);
  paint = mix(paint, vec3f(0.92, 0.88, 0.78), cover(0.004 - abs(q.y + 0.13)));
  // Its two signs, and a bolt.
  let plus = q - vec2f(-0.075, -0.225);
  let minus = q - vec2f(0.075, -0.225);
  let signs = max(max(min(0.030 - abs(plus.x), 0.007 - abs(plus.y)), min(0.007 - abs(plus.x), 0.030 - abs(plus.y))), min(0.030 - abs(minus.x), 0.007 - abs(minus.y)));
  paint = mix(paint, vec3f(0.13, 0.08, 0.05), cover(signs));
  let bolt = min(stroke(q, vec2f(0.035, -0.03), vec2f(-0.03, 0.075)), min(stroke(q, vec2f(-0.03, 0.075), vec2f(0.03, 0.075)), stroke(q, vec2f(0.03, 0.075), vec2f(-0.035, 0.18))));
  paint = mix(paint, vec3f(0.93, 0.66, 0.24), cover(0.010 - bolt));
  return mix(c, light_of(paint) * round_side * (0.12 + 1.6 * shine), cover(body));
}
/** The cables, out to the street or to the battery, and there the fan and the battery. */
fn things(under: vec3f, p: vec2f) -> vec3f {
  var c = under;
  let shine = work_light(p);
  for (var way = 0; way < 2; way++) {
    let side = 1.0 - 2.0 * f32(way);
    if (view.lamps < 0.0 && way == 0) { continue; }
    let x = (side * p.x - 0.55) / 0.72;
    let y = 0.965 - select(0.332, 0.20, view.lamps < 0.0) * smoothstep(0.0, 1.0, x) + 0.018 * sin(7.0 * x);
    let slope = 0.42 * 6.0 * clamp(x, 0.0, 1.0) * clamp(1.0 - x, 0.0, 1.0);
    let off = abs(p.y - y) / sqrt(1.0 + slope * slope) + 9.0 * max(0.0, max(-x, x - 1.0));
    // Out to the street it goes through a bushing in the sill.
    if (view.lamps >= 0.0) { c = mix(c, light_of(vec3f(0.10, 0.10, 0.11)) * (0.3 + shine), cover(0.024 - length(vec2f(side * p.x - 1.27, p.y - 0.633)))); }
    c *= 1.0 - 0.5 * smoothstep(1.0, 0.85, x) * smoothstep(0.035, 0.008, off - 0.004 + 0.3 * (y - p.y));
    c = mix(c, (light_of(vec3f(0.14, 0.14, 0.15)) + 0.25 * light_of(vec3f(0.6)) * exp(-square((p.y - y + 0.006) / 0.004))) * (0.2 + shine), cover(0.015 - off));
  }
  if (view.lamps < 0.0) { c = battery(fan(c, p), p); }
  return c;
}
/** The cast stand that the machine rests in, on the bench. */
fn stand(under: vec3f, p: vec2f) -> vec3f {
  var c = under;
  let x = abs(p.x);
  c *= 1.0 - 0.75 * smoothstep(0.0, 1.0, 1.0 - length((p - vec2f(0.16, 1.055)) / vec2f(0.98, 0.115)));
  let plate = box(p - vec2f(0.0, 1.010), vec2f(0.66, 0.036), 0.012);
  let arm = min(min(0.645 - 0.42 * max(0.0, 0.96 - p.y) - x, p.y - 0.60), min(1.01 - p.y, length(p) - 0.90));
  let hollow = length((p - vec2f(0.0, 1.10)) * vec2f(1.0, 1.0)) - 0.27;
  let depth = max(plate, min(arm, hollow));
  let e = 0.004;
  let left = p + vec2f(-e, -e);
  let left_x = abs(left.x);
  let before = max(box(left - vec2f(0.0, 1.010), vec2f(0.66, 0.036), 0.012), min(min(min(0.645 - 0.42 * max(0.0, 0.96 - left.y) - left_x, left.y - 0.60), min(1.01 - left.y, length(left) - 0.90)), length(left - vec2f(0.0, 1.10)) - 0.27));
  let slant = clamp((depth - before) / e, -1.5, 1.5) * (1.0 - smoothstep(0.0, 0.020, depth));
  let shine = work_light(p);
  let enamel = vec3f(0.115, 0.27, 0.225) * (0.92 + 0.10 * noise(p * 60.0));
  c = mix(c, light_of(enamel) * (0.10 + 1.5 * shine) + light_of(vec3f(0.55)) * shine * max(0.0, slant) * 0.55, cover(depth));
  // The block where all wires end.
  let block = box(p - vec2f(0.0, 0.985), vec2f(0.190, 0.052), 0.010);
  c = mix(c, light_of(vec3f(0.13, 0.085, 0.07)) * (0.2 + shine) + light_of(vec3f(0.40)) * shine * smoothstep(0.012, 0.0, block) * step(p.y, 0.97), cover(block));
  let screw = vec2f(p.x - clamp(round(p.x / 0.056 - 0.5) + 0.5, -2.5, 2.5) * 0.056, p.y - 0.997);
  let head = length(screw);
  let brass = vec3f(0.82, 0.66, 0.36) * (0.72 - 9.0 * (screw.x + screw.y));
  c = mix(c, light_of(brass) * (0.15 + 1.2 * shine), cover(0.017 - head));
  return mix(c, light_of(vec3f(0.16, 0.10, 0.05)), cover(min(0.017 - head, 0.0025 - abs(screw.x * 0.8 + screw.y * 0.6))));
}

struct Place { @builtin(position) at: vec4f, @location(0) p: vec2f, }
@vertex fn machine_vertex(@builtin(vertex_index) k: u32) -> Place {
  let corner = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let offset = corner * view.raster - view.middle;
  let size = view.across.x * view.down.y - view.across.y * view.down.x;
  let p = vec2f(offset.x * view.down.y - offset.y * view.down.x, view.across.x * offset.y - view.across.y * offset.x) / size;
  return Place(vec4f(corner * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), p);
}
@fragment fn machine_fragment(in: Place) -> @location(0) vec4f {
  let p = in.p;
  let r = length(p);
  // What the street sends back into the room, and the work lamp above on the left.
  let warm = EVENING;
  let lamps = 0.05 * max(0.0, view.lamps) * (view.glow.x + view.glow.y + view.glow.z) / 3.0;
  let lit = vec3f(1.0, 0.90, 0.76) * (1.25 - 0.52 * dot(p, vec2f(0.60, 0.80)));
  var c = vec3f(0.0);
  // What the machine hides is not worked out.
  if (r > OUTSIDE - view.pixel) { c = stand(things(room(p), p), p); }
  // The stack goes on behind the front sheet: the edges of the sheets, seen from a little to the left and above.
  let back = vec2f(0.020, 0.030);
  let middle = clamp(dot(p, back) / dot(back, back), 0.0, 1.0);
  if (r > OUTSIDE - view.pixel && length(p - middle * back) < OUTSIDE + view.pixel) {
    let reach = dot(p, back);
    let far = dot(back, back);
    let depth = clamp((reach - sqrt(max(0.0, reach * reach - far * (r * r - OUTSIDE * OUTSIDE)))) / far, 0.0, 1.0);
    // Nine sheets; where they are seen too much from the front to tell apart, they blend.
    let sheets = 0.72 + 0.28 * cos(ROUND * 9.0 * depth) * smoothstep(1.5, 3.0, reach / (r * 9.0 * view.pixel));
    let side = light_of(vec3f(0.30, 0.33, 0.38) * sheets * (1.0 - 0.45 * depth));
    c = mix(c, side * (lit + 3.0 * warm * lamps), cover(OUTSIDE - length(p - middle * back)));
  }
  if (r < OUTSIDE + view.pixel) {
    let field = field_at(p);
    let at = slot_at(p);
    let depth = iron_depth(p);
    var body = vec3f(0.035, 0.040, 0.050);
    var line = vec3f(0.80, 0.90, 1.0);
    var clear = 0.34;
    if (r < SHAFT + view.pixel) {
      body = shaft(p, r);
      clear = 0.0;
    } else if (r < MAGNET + view.pixel) {
      body = mix(body, magnet(p, r), cover(MAGNET - r));
      line = vec3f(1.0, 0.95, 0.93);
      clear = 0.42;
    } else if (slot_depth(r, at) > 0.0) {
      body = winding(p, at);
    }
    let iron = cover(depth);
    if (iron > 0.0) {
      body = mix(body, steel(p, depth, length(field.yz)), iron);
      clear = mix(clear, 0.58, iron);
    }
    body = mix(body, line, clear * line_at(field) * view.lines);
    c = mix(c, light_of(body) * (lit + 2.0 * warm * lamps), cover(OUTSIDE - r));
  }
  c = harness(c, p);
  // The hand, in the gap round the magnet: a pin where it took hold, a bead where it is by now, and what pulls between them.
  let gap = 0.5 * (MAGNET + BORE);
  if (view.hand.x > 0.0 && abs(r - gap) < 0.06) {
    let lag = view.hand.z - view.hand.y;
    let along = atan2(p.y, p.x) - view.hand.y;
    let turn = along - ROUND * round((along - 0.5 * lag) / ROUND);
    let on = view.hand.y + clamp(turn, min(0.0, lag), max(0.0, lag));
    let band = length(p - gap * vec2f(cos(on), sin(on)));
    let pulled = mix(vec3f(1.0, 0.78, 0.16), vec3f(1.0, 0.42, 0.04), smoothstep(0.05, 0.9, abs(lag)));
    let taken = view.hand.y;
    let pin = 0.010 - stroke(p, (MAGNET - 0.7 * MM) * vec2f(cos(taken), sin(taken)), gap * vec2f(cos(taken), sin(taken)));
    let tip = length(p - gap * vec2f(cos(view.hand.z), sin(view.hand.z)));
    let mark = max(max(0.010 - band, pin), 0.021 - tip);
    c = mix(c, vec3f(0.03, 0.02, 0.01), 0.8 * cover(mark + 0.005));
    c = mix(c, pulled, cover(mark));
  }
  return vec4f(c, 1.0);
}
