// The homes of two scenes by day, drawn with the furniture, the materials and the light of machine-room-set.wgsl, which comes
// before this. draw.mjs works them out once; source/app/home-pictures.ts shows them. Metres from a room's lower left-hand
// corner, with its window in the right-hand wall; the rooms on a house's left are drawn mirrored.

/** Which room `inside` furnishes: the living room of the air conditioner, or one of the house's. */
const LOUNGE = 0.0;
const LIVING = 1.0;
const KITCHEN = 2.0;
const BEDROOM = 3.0;
const BATH = 4.0;
const STAIRS = 5.0;
/** The armchair on its own, which is dragged about. */
const SEAT = 6.0;

const CABINET = 30.0;
const OAK = 31.0;
const STEEL = 32.0;
const WHITE = 33.0;
const LINEN = 34.0;
const DUVET = 35.0;
const CARPET = 36.0;
const MIRROR = 37.0;
const HOB = 38.0;
const FRUIT = 39.0;
const TOWEL = 40.0;
const SETTEE = 41.0;
const FRAME = 42.0;

fn rugAt(p: vec3f, mid: vec2f, half: vec2f, best: vec2f) -> vec2f {
  return nearer(best, block(p - vec3f(mid.x, 0.004, mid.y), vec3f(half.x, 0.011, half.y), 0.005), CARPET);
}
fn curtains(p: vec3f, best: vec2f) -> vec2f {
  var b = best;
  let end = PANE.y + 0.3;
  b = nearer(b, stick(p, vec3f(WIDE - 0.09, HEAD + 0.12, 0.1), vec3f(WIDE - 0.09, HEAD + 0.12, end), 0.011, 0.011), BRASS);
  let folds = p.x - WIDE + 0.1 + 0.026 * sin(58.0 * p.z);
  return nearer(b, 0.45 * block(vec3f(folds, p.y - 0.5 * HEAD - 0.08, p.z - PANE.y - 0.08), vec3f(0.01, 0.5 * HEAD + 0.02, 0.17), 0.006), CLOTH);
}
fn pendant(p: vec3f, at: vec3f, best: vec2f) -> vec2f {
  var b = best;
  b = nearer(b, length(p - at) - 0.14, WHITE);
  b = nearer(b, stick(p, at + vec3f(0.0, 0.14, 0.0), vec3f(at.x, HIGH, at.z), 0.004, 0.004), DARK);
  return nearer(b, drum(p - at - vec3f(0.0, 0.14, 0.0), 0.032, 0.02, 0.006), BRASS);
}

/** A reading chair with a high back, whose headrest is where a seated head is. */
fn reader(p: vec3f, best: vec2f) -> vec2f {
  let q = turned(p, 0.62);
  var b = best;
  b = nearer(b, block(q - vec3f(0.0, 0.3, 0.0), vec3f(0.33, 0.06, 0.34), 0.03), CHAIR);
  b = nearer(b, block(q - vec3f(0.0, 0.42, -0.04), vec3f(0.27, 0.075, 0.32), 0.055), CHAIR);
  let back = leaningBack(q);
  b = nearer(b, block(back - vec3f(0.0, 0.76, 0.3), vec3f(0.31, 0.41, 0.07), 0.065), CHAIR);
  b = nearer(b, block(back - vec3f(0.0, 1.04, 0.215), vec3f(0.21, 0.09, 0.04), 0.038), CHAIR);
  b = nearer(b, block(vec3f(abs(q.x) - 0.325, q.y - 0.44, q.z + 0.03), vec3f(0.045, 0.16, 0.32), 0.04), CHAIR);
  return nearer(b, stick(vec3f(abs(q.x) - 0.26, q.y, abs(q.z) - 0.27), vec3f(0.03, 0.0, 0.03), vec3f(0.0, 0.25, 0.0), 0.012, 0.019), TABLE);
}

fn kitchen(p: vec3f, best: vec2f) -> vec2f {
  var b = best;
  b = nearer(b, block(p - vec3f(1.5, 0.48, DEEP - 0.29), vec3f(1.3, 0.38, 0.29), 0.006), CABINET);
  b = nearer(b, block(p - vec3f(1.5, 0.05, DEEP - 0.25), vec3f(1.28, 0.06, 0.24), 0.0), DARK);
  b = nearer(b, block(p - vec3f(1.5, 0.885, DEEP - 0.31), vec3f(1.33, 0.02, 0.32), 0.005), OAK);
  // The hob and its pot, under the hood.
  let hob = p - vec3f(1.14, 0.0, DEEP - 0.33);
  b = nearer(b, block(hob - vec3f(0.0, 0.908, 0.0), vec3f(0.29, 0.006, 0.24), 0.003), HOB);
  b = nearer(b, drum(hob - vec3f(0.0, 0.995, -0.04), 0.13, 0.08, 0.012), STEEL);
  b = nearer(b, drum(hob - vec3f(0.0, 1.082, -0.04), 0.132, 0.006, 0.004), STEEL);
  b = nearer(b, block(vec3f(abs(hob.x) - 0.15, hob.y - 1.03, hob.z + 0.04), vec3f(0.025, 0.007, 0.03), 0.005), DARK);
  b = nearer(b, block(hob - vec3f(0.0, 1.66, 0.09), vec3f(0.3, 0.03, 0.22), 0.004), STEEL);
  b = nearer(b, block(hob - vec3f(0.0, 2.1, 0.17), vec3f(0.13, 0.42, 0.13), 0.004), STEEL);
  // Cupboards on both sides of it.
  b = nearer(b, block(p - vec3f(0.5, 1.88, DEEP - 0.17), vec3f(0.3, 0.38, 0.17), 0.006), CABINET);
  b = nearer(b, block(p - vec3f(2.14, 1.88, DEEP - 0.17), vec3f(0.66, 0.38, 0.17), 0.006), CABINET);
  // The tap, a bottle, a bowl of apples and a board.
  let tap = p - vec3f(2.3, 0.9, DEEP - 0.12);
  b = nearer(b, stick(tap, vec3f(0.0), vec3f(0.0, 0.3, 0.0), 0.012, 0.012), STEEL);
  b = nearer(b, stick(tap, vec3f(0.0, 0.3, 0.0), vec3f(0.0, 0.29, -0.18), 0.012, 0.01), STEEL);
  let bowl = p - vec3f(1.78, 0.955, DEEP - 0.35);
  b = nearer(b, max(egg(bowl, vec3f(0.15, 0.09, 0.15)), bowl.y - 0.025), WHITE);
  for (var k = 0; k < 4; k++) {
    let a = 1.57 * f32(k) + 0.4;
    b = nearer(b, length(bowl - vec3f(0.06 * cos(a), 0.035, 0.06 * sin(a))) - 0.04, FRUIT);
  }
  b = nearer(b, block(leaning(p - vec3f(0.42, 1.07, DEEP - 0.05), 0.06), vec3f(0.13, 0.17, 0.011), 0.01), OAK);
  return b;
}

fn bedroom(p: vec3f, best: vec2f) -> vec2f {
  var b = best;
  let q = p - vec3f(2.2, 0.0, 2.15);
  b = nearer(b, block(q - vec3f(0.0, 0.25, 0.0), vec3f(1.05, 0.08, 0.76), 0.012), OAK);
  b = nearer(b, block(vec3f(abs(q.x) - 0.95, q.y - 0.09, abs(q.z) - 0.66), vec3f(0.03, 0.1, 0.03), 0.004), OAK);
  b = nearer(b, block(q - vec3f(1.06, 0.56, 0.0), vec3f(0.028, 0.46, 0.78), 0.012), OAK);
  b = nearer(b, block(q - vec3f(0.0, 0.42, 0.0), vec3f(1.0, 0.11, 0.73), 0.06), LINEN);
  let heave = 0.012 * sin(9.0 * q.x + 2.0 * q.z) + 0.007 * sin(23.0 * q.x - 9.0 * q.z);
  b = nearer(b, 0.8 * block(q - vec3f(-0.24, 0.5 + heave, 0.0), vec3f(0.79, 0.085, 0.79), 0.07), DUVET);
  b = nearer(b, 0.8 * block(q - vec3f(-0.24, 0.42, -0.755 + 0.6 * heave), vec3f(0.79, 0.15, 0.03), 0.028), DUVET);
  b = nearer(b, block(leaning(vec3f(q.x - 0.8, q.y - 0.63, abs(q.z) - 0.36), 0.5), vec3f(0.2, 0.065, 0.3), 0.06), LINEN);
  // A wardrobe, and a night table with its lamp.
  b = nearer(b, block(p - vec3f(0.52, 1.0, DEEP - 0.31), vec3f(0.48, 0.98, 0.3), 0.006), CABINET);
  let t = p - vec3f(3.56, 0.0, 2.6);
  b = nearer(b, block(t - vec3f(0.0, 0.4, 0.0), vec3f(0.2, 0.1, 0.18), 0.008), OAK);
  b = nearer(b, stick(vec3f(abs(t.x) - 0.16, t.y, abs(t.z) - 0.14), vec3f(0.0), vec3f(0.0, 0.32, 0.0), 0.011, 0.014), OAK);
  b = nearer(b, stick(t, vec3f(0.0, 0.5, 0.0), vec3f(0.0, 0.72, 0.0), 0.012, 0.012), BRASS);
  b = nearer(b, 0.9 * drum(t - vec3f(0.0, 0.8, 0.0), 0.12 - 0.25 * (t.y - 0.8), 0.09, 0.006), LINEN);
  return b;
}

fn bath(p: vec3f, best: vec2f) -> vec2f {
  var b = best;
  let q = p - vec3f(1.22, 0.32, 1.05);
  let hollow = block(q - vec3f(0.0, 0.14, 0.0), vec3f(0.67, 0.36, 0.3), 0.14);
  b = nearer(b, max(block(q, vec3f(0.74, 0.29, 0.37), 0.13), -hollow), WHITE);
  b = nearer(b, max(block(q - vec3f(0.0, 0.28, 0.0), vec3f(0.77, 0.018, 0.4), 0.016), -hollow), WHITE);
  // The shower, from the wall beside it.
  b = nearer(b, stick(p, vec3f(0.03, 0.9, 1.05), vec3f(0.03, 2.0, 1.05), 0.011, 0.011), STEEL);
  b = nearer(b, stick(p, vec3f(0.03, 2.0, 1.05), vec3f(0.86, 2.0, 1.05), 0.011, 0.011), STEEL);
  b = nearer(b, drum(p - vec3f(0.86, 1.95, 1.05), 0.12, 0.012, 0.008), STEEL);
  // The basin on its cupboard, the mirror, and a towel on its rail.
  b = nearer(b, block(p - vec3f(3.35, 0.58, DEEP - 0.25), vec3f(0.44, 0.2, 0.24), 0.006), OAK);
  let bowl = p - vec3f(3.35, 0.83, DEEP - 0.25);
  b = nearer(b, max(block(bowl, vec3f(0.3, 0.055, 0.19), 0.04), -block(bowl - vec3f(0.0, 0.04, 0.0), vec3f(0.27, 0.05, 0.16), 0.03)), WHITE);
  b = nearer(b, stick(bowl, vec3f(0.0, 0.0, 0.2), vec3f(0.0, 0.2, 0.2), 0.011, 0.011), STEEL);
  b = nearer(b, stick(bowl, vec3f(0.0, 0.2, 0.2), vec3f(0.0, 0.19, 0.06), 0.011, 0.009), STEEL);
  let glass = p - vec3f(3.35, 1.5, DEEP - 0.02);
  let round = length(glass.xy);
  b = nearer(b, max(round - 0.36, abs(glass.z) - 0.014), select(BRASS, MIRROR, round < 0.345));
  b = nearer(b, stick(p, vec3f(2.4, 1.3, DEEP - 0.07), vec3f(2.8, 1.3, DEEP - 0.07), 0.008, 0.008), STEEL);
  b = nearer(b, 0.8 * block(p - vec3f(2.6, 0.98, DEEP - 0.075 + 0.006 * sin(40.0 * p.x)), vec3f(0.14, 0.33, 0.017), 0.014), TOWEL);
  return b;
}

fn stairs(p: vec3f, best: vec2f) -> vec2f {
  var b = best;
  let run = 0.093;
  let rise = 2.75 / 14.0;
  let k = clamp(round((p.x - 0.1) / run - 0.5), 0.0, 12.0);
  for (var j = -1.0; j < 1.5; j += 1.0) {
    let s = clamp(k + j, 0.0, 12.0);
    b = nearer(b, block(p - vec3f(0.1 + (s + 0.5) * run, (s + 1.0) * rise - 0.02, 2.3), vec3f(0.085, 0.02, 0.5), 0.005), OAK);
    b = nearer(b, stick(p, vec3f(0.1 + (s + 0.5) * run, (s + 1.0) * rise, 1.84), vec3f(0.1 + (s + 0.5) * run, (s + 1.0) * rise + 0.9, 1.84), 0.008, 0.008), DARK);
  }
  // The string they are let into, and the handrail.
  let up = normalize(vec2f(run, rise));
  let q = p - vec3f(0.1 + 6.5 * run, 6.6 * rise, 0.0);
  let along = vec3f(dot(q.xy, up), dot(q.xy, vec2f(up.y, -up.x)), q.z);
  b = nearer(b, block(along - vec3f(0.0, 0.03, 2.79), vec3f(1.42, 0.13, 0.018), 0.004), WHITE);
  return nearer(b, stick(p, vec3f(0.12, rise + 0.92, 1.84), vec3f(0.1 + 12.5 * run, 13.0 * rise + 0.92, 1.84), 0.022, 0.022), OAK);
}

fn inside(p: vec3f) -> vec2f {
  var b = vec2f(1e3, 0.0);
  if (which == LOUNGE) {
    b = rugAt(p, vec2f(1.95, 2.3), vec2f(1.2, 0.8), b);
    b = sofa(p + vec3f(0.35, 0.0, 0.0), b);
    if (b.y == SOFA) { b.y = SETTEE; }
    b = table(p, b);
    b = plant(p + vec3f(0.26, 0.0, 0.0), b);
    b = shelf(p + vec3f(0.4, 0.0, 0.0), b);
    b = pendant(p, vec3f(3.1, 2.25, 1.7), b);
    return curtains(p, b);
  }
  if (which == LIVING) {
    b = rugAt(p, vec2f(1.8, 1.75), vec2f(1.15, 0.62), b);
    b = sofa(p + vec3f(0.5, 0.0, 0.94), b);
    if (b.y == SOFA) { b.y = SETTEE; }
    b = table(p, b);
    b = plant(p - vec3f(2.95, 0.0, -0.78), b);
    b = pendant(p, vec3f(1.8, 1.98, 1.5), b);
    return curtains(p, b);
  }
  if (which == KITCHEN) { return kitchen(p, b); }
  if (which == BEDROOM) { return curtains(p, pendant(p, vec3f(1.6, 2.1, 1.6), bedroom(p, b))); }
  if (which == BATH) { return bath(p, b); }
  if (which == STAIRS) { return stairs(p, b); }
  return reader(p - vec3f(2.9, 0.0, 0.6), b);
}

/** The walls' paint, or the tiles of kitchen and bath. */
fn painted(p: vec3f, n: vec3f) -> Stuff {
  let mottle = 0.96 + 0.08 * cloudy(3.0 * vec2f(p.x + p.z, p.y), 55u);
  var c = vec3f(0.62, 0.62, 0.57);
  if (which == LOUNGE) { c = vec3f(0.56, 0.61, 0.57); }
  if (which == LIVING) { c = vec3f(0.6, 0.63, 0.58); }
  if (which == BEDROOM) { c = vec3f(0.64, 0.61, 0.56); }
  let tiled = (which == KITCHEN && p.y > 0.9 && p.y < 1.5 && n.z < 0.0 && p.x < 2.8) || (which == BATH && p.y < 1.25);
  if (tiled) {
    let size = vec2f(0.2, 0.1);
    let at = vec2f(p.x + p.z, p.y) / size;
    let row = floor(at.y);
    let q = vec2f(at.x + 0.5 * (row - 2.0 * floor(0.5 * row)), at.y);
    let joint = min(abs(q.x - round(q.x)) * size.x, abs(q.y - round(q.y)) * size.y);
    let own = chance(vec2i(floor(q)), 61u);
    let glaze = select(vec3f(0.6, 0.63, 0.6), vec3f(0.42, 0.55, 0.53), which == BATH) * (0.92 + 0.14 * own);
    return Stuff(mix(vec3f(0.5, 0.49, 0.46), glaze, smoothstep(0.001, 0.0035, joint)), 0.25, 60.0);
  }
  if (p.y < 0.08) { return Stuff(vec3f(0.62, 0.6, 0.56) * mix(0.55, 1.0, smoothstep(0.0, 0.006, 0.08 - p.y)), 0.08, 30.0); }
  return Stuff(c * mottle, 0.03, 20.0);
}
fn oak(p: vec3f, seed: u32) -> vec3f {
  let rings = cloudy(vec2f(2.2 * p.x + 1.3 * p.z, 34.0 * (p.y + 0.4 * p.z)), seed);
  return mix(vec3f(0.42, 0.27, 0.145), vec3f(0.27, 0.155, 0.075), rings);
}
fn matter(what: f32, p: vec3f, n: vec3f) -> Stuff {
  let kind = floor(what);
  if (kind == PLASTER) { return painted(p, n); }
  if (kind == CEILING) { return Stuff(vec3f(0.72, 0.71, 0.67), 0.02, 20.0); }
  if (kind == WOOD) {
    if (which == BATH || which == KITCHEN) {
      let q = p.xz / 0.3;
      let joint = min(abs(q.x - round(q.x)), abs(q.y - round(q.y))) * 0.3;
      let own = 0.9 + 0.2 * chance(vec2i(floor(q)), 62u) + 0.12 * (cloudy(5.0 * p.xz, 63u) - 0.5);
      return Stuff(mix(vec3f(0.24, 0.22, 0.2), vec3f(0.44, 0.38, 0.31) * own, smoothstep(0.001, 0.004, joint)), 0.2, 60.0);
    }
    let boards = stuff(what, p, n);
    // Pale oak: through dark boards the cold air on the floor would not show.
    let tone = clamp(boards.colour.x / 0.33, 0.3, 1.2);
    return Stuff(vec3f(0.67, 0.52, 0.35) * (0.55 + 0.45 * tone), 0.5 * boards.shine, boards.sharp);
  }
  if (kind == SHELF) {
    let s = stuff(what, p + vec3f(0.4, 0.0, 0.0), n);
    // Light oak, its back too, for the same reason.
    if (s.colour.x < 0.04) { return Stuff(vec3f(0.44, 0.36, 0.27), 0.0, 10.0); }
    return Stuff(select(s.colour, oak(p, 64u) * 1.2, s.shine > 0.11), s.shine, s.sharp);
  }
  if (kind == CABINET) {
    // Doors with fine gaps between them, and round knobs.
    let wide = select(0.52, 0.48, which == BEDROOM);
    let from = select(0.2, 0.04, which == BEDROOM);
    let x = (p.x - from) / wide;
    var gap = abs(x - round(x)) * wide;
    if (which == KITCHEN && p.y < 0.9) { gap = min(gap, abs(p.y - 0.68)); }
    let paint = select(vec3f(0.3, 0.38, 0.32), vec3f(0.56, 0.53, 0.46), which == BEDROOM);
    let knob = length(vec2f((fract(x) - select(0.88, 0.12, fract(0.5 * floor(x)) > 0.25)) * wide, p.y - select(select(1.56, 0.6, p.y < 0.9), 1.05, which == BEDROOM)));
    if (knob < 0.013 && n.z < -0.5) { return Stuff(vec3f(0.4, 0.25, 0.1), 0.6, 40.0); }
    return Stuff(paint * mix(0.3, 1.0, smoothstep(0.0015, 0.004, gap)), 0.1, 30.0);
  }
  if (kind == OAK) { return Stuff(oak(p, 64u), 0.12, 40.0); }
  if (kind == STEEL) { return Stuff(vec3f(0.36, 0.37, 0.38), 0.8, 40.0); }
  if (kind == WHITE) { return Stuff(vec3f(0.74, 0.73, 0.7), 0.3, 70.0); }
  if (kind == LINEN) { return Stuff(vec3f(0.7, 0.67, 0.61) * (0.92 + 0.16 * grain(180.0 * p.xy, 65u)), 0.03, 6.0); }
  if (kind == DUVET) { return Stuff(vec3f(0.19, 0.29, 0.31) * (0.86 + 0.28 * grain(vec2f(220.0 * (p.x + p.y), 220.0 * (p.z + p.y)), 66u)), 0.03, 6.0); }
  if (kind == SETTEE) { return Stuff(vec3f(0.52, 0.5, 0.44) * (0.84 + 0.32 * grain(vec2f(250.0 * (p.x + 0.6 * p.z), 250.0 * (p.y + 0.4 * p.z)), 67u)), 0.04, 6.0); }
  if (kind == CARPET) { return Stuff(vec3f(0.5, 0.44, 0.35) * (0.7 + 0.35 * grain(230.0 * p.xz, 57u) + 0.25 * cloudy(5.0 * p.xz, 58u)), 0.0, 20.0); }
  if (kind == MIRROR) { return Stuff(vec3f(0.55, 0.6, 0.6) * (0.75 + 0.35 * smoothstep(1.1, 1.9, p.y + 0.4 * p.x - 1.3)), 0.4, 30.0); }
  if (kind == HOB) { return Stuff(vec3f(0.02), 0.5, 80.0); }
  if (kind == FRUIT) { return Stuff(mix(vec3f(0.45, 0.09, 0.05), vec3f(0.4, 0.36, 0.08), grain(18.0 * p.xz, 68u)), 0.2, 40.0); }
  if (kind == TOWEL) { return Stuff(vec3f(0.5, 0.2, 0.1) * (0.8 + 0.4 * grain(260.0 * p.xy, 69u)), 0.0, 6.0); }
  return stuff(what, p, n);
}
fn hangings(q: vec3f, bare: Stuff) -> Stuff {
  if (which == LOUNGE) { return pictures(q + vec3f(0.35, 0.0, 0.0), bare); }
  if (which == LIVING) { return pictures(q + vec3f(0.5, 0.08, 0.0), bare); }
  if (which == BEDROOM) { return pictures(q + vec3f(0.1, 0.05, 0.0), bare); }
  if (which == STAIRS && q.x < 1.25) { return pictures(q + vec3f(1.18, -2.35, 0.0), bare); }
  return bare;
}

/** What one sees of a room through a place of the cut, and how much of it lets the air's colours through. */
fn room_view(at: vec2f, eye: vec3f) -> vec4f {
  let p = vec3f(at, 0.0);
  let way = normalize(p - eye);
  var end = DEEP / way.z;
  var n = vec3f(0.0, 0.0, -1.0);
  var kind = PLASTER;
  let side = select(-p.x / way.x, (WIDE - p.x) / way.x, way.x > 0.0);
  if (side < end) { end = side; n = vec3f(-sign(way.x), 0.0, 0.0); }
  let level = select(-p.y / way.y, (HIGH - p.y) / way.y, way.y > 0.0);
  if (level < end) { end = level; n = vec3f(0.0, -sign(way.y), 0.0); kind = select(WOOD, CEILING, way.y > 0.0); }
  var t = 0.0;
  for (var k = 0; k < 160; k++) {
    let q = p + t * way;
    let hit = inside(q);
    if (hit.x < 0.0006) {
      let m = facing(q, true);
      return vec4f(roomLight(q, m, way, matter(hit.y, q, m)), 0.9);
    }
    t += 0.9 * hit.x;
    if (t > end) { break; }
  }
  if (which == SEAT) { return vec4f(0.0, 0.0, 0.0, -1.0); }
  let q = p + end * way;
  if (which != STAIRS && which != BATH && n.x < 0.0 && q.y > SILL && q.y < HEAD && q.z > PANE.x && q.z < PANE.y) {
    let frame = pane(q, way);
    if (frame.w > 0.0) { return vec4f(frame.xyz, 0.6); }
    // Bright daylight, whatever the season.
    return vec4f(mix(vec3f(0.62, 0.68, 0.72), vec3f(0.85, 0.95, 1.05), smoothstep(-0.15, 0.1, way.y / way.x)), 0.0);
  }
  var s = matter(kind, q, n);
  if (kind == PLASTER && n.z < 0.0) { s = hangings(q, s); }
  return vec4f(roomLight(q, n, way, s), 1.0);
}

// The house's section, in metres from the foot of its left-hand wall.

fn bricks(p: vec2f, bare: vec3f) -> vec3f {
  let size = vec2f(0.12, 0.0833);
  let row = floor(p.y / size.y);
  let q = vec2f(p.x / size.x + 0.5 * (row - 2.0 * floor(0.5 * row)), p.y / size.y);
  let joint = min(abs(q.x - round(q.x)) * size.x, abs(q.y - round(q.y)) * size.y);
  let c = bare * (0.78 + 0.4 * chance(vec2i(floor(q)), 80u)) * (0.85 + 0.3 * grain(110.0 * p, 81u));
  return mix(vec3f(0.36, 0.33, 0.29), c, smoothstep(0.003, 0.007, joint));
}
fn concrete(p: vec2f) -> vec3f {
  let stone = smoothstep(0.6, 0.72, grain(90.0 * p, 84u));
  return mix(vec3f(0.29, 0.28, 0.265), vec3f(0.33, 0.32, 0.3), stone) * (0.86 + 0.28 * grain(150.0 * p, 81u));
}
fn timber(p: vec2f, seed: u32) -> vec3f { return mix(vec3f(0.44, 0.29, 0.16), vec3f(0.29, 0.175, 0.09), cloudy(p, seed)); }
/** Light, and 1 where something is cut or stands behind; 0 where the air of the rooms, the flue or the garden is. */
fn section(p: vec2f) -> vec4f {
  // The chimney and the stove's pipe beside the house.
  if (p.x > 11.0 && p.x < 12.75 && p.y > 0.0 && p.y < 9.25) {
    let flue = p.x > 12.25 && p.x < 12.5 && p.y > 0.25;
    let pipe = p.x < 12.5 && p.y > 0.25 && p.y < 0.75;
    if (flue || pipe) { return vec4f(0.0); }
    if (p.x > 12.0 || p.y < 1.0) { return vec4f(bricks(p, vec3f(0.36, 0.17, 0.11)) * mix(1.0, 0.8, step(p.x, 12.0)), 1.0); }
  }
  let middle = 5.5;
  let slope = 3.1 / 5.9;
  let line = 8.6 - abs(p.x - middle) * slope;
  let over = (p.y - line) * 0.885;
  // The roof: rafters, battens, clay tiles that lap over each other.
  if (abs(p.x - middle) < 6.15 && over > -0.02 && over < 0.3) {
    let along = abs(p.x - middle) / 0.885;
    let tile = fract(along / 0.33);
    let rises = 0.19 + 0.035 * tile;
    if (over < 0.13) { return vec4f(0.8 * timber(vec2f(3.0 * along, 60.0 * over), 71u), 1.0); }
    if (over < rises) {
      let lath = abs(fract(along / 0.33) - 0.5) * 0.33 < 0.025;
      return vec4f(select(vec3f(0.07, 0.055, 0.045), 0.8 * timber(20.0 * p, 72u), lath), 1.0);
    }
    if (over < rises + 0.035) { return vec4f(mix(vec3f(0.2, 0.075, 0.045), vec3f(0.42, 0.18, 0.105), (over - rises) / 0.035) * (0.8 + 0.4 * grain(50.0 * p, 73u)), 1.0); }
  }
  if (length((p - vec2f(middle, 8.84)) * vec2f(1.0, 1.4)) < 0.11) { return vec4f(vec3f(0.42, 0.18, 0.105) * (0.75 + 0.5 * smoothstep(8.76, 8.92, p.y)), 1.0); }
  // The attic: boards on the gable behind, posts, a tie, and wool on the ceiling.
  if (over < 0.0 && p.y > 5.5) {
    let shade = 0.42 + 0.4 * smoothstep(0.0, 1.3, -over);
    if (p.y < 5.74) {
      let puff = cloudy(vec2f(9.0 * p.x, 14.0 * p.y), 74u);
      if (p.y < 5.7 + 0.05 * puff) { return vec4f(vec3f(0.52, 0.45, 0.31) * (0.6 + 0.5 * puff), 1.0); }
    }
    let post = abs(abs(p.x - middle) - 1.6);
    if (post < 0.06) { return vec4f(timber(vec2f(40.0 * p.x, 2.0 * p.y), 75u) * mix(1.05, 0.7, smoothstep(-0.06, 0.06, p.x - middle - sign(p.x - middle) * 1.6)), 1.0); }
    if (p.y > 7.07 && p.y < 7.19) { return vec4f(timber(vec2f(2.0 * p.x, 40.0 * p.y), 76u), 1.0); }
    let board = p.x / 0.17;
    let gap = abs(board - round(board)) * 0.17;
    let falls = exp(-max(post - 0.06, 0.0) / 0.05);
    return vec4f(timber(vec2f(26.0 * p.x + 7.0 * floor(board), 1.4 * p.y), 77u) * shade * (0.82 + 0.3 * chance(vec2i(i32(floor(board)), 3), 78u)) * mix(0.45, 1.0, smoothstep(0.002, 0.007, gap)) * (1.0 - 0.3 * falls), 1.0);
  }
  if (p.x < 0.0 || p.x > 11.0 || p.y > 5.5 || p.y < -0.4) { return vec4f(0.0); }
  let well = p.x > 4.75 && p.x < 6.25;
  let rooms = (p.x > 0.25 && p.x < 4.5) || (p.x > 6.5 && p.x < 10.75);
  let upper = p.y > 2.75 && p.y < 5.25;
  if (p.y > 0.0 && ((well && p.y < 5.25) || (rooms && (p.y < 2.5 || upper)))) { return vec4f(0.0); }
  // The gaps of the windows, the doors and the stove's pipe.
  let outer = p.x < 0.25 || p.x > 10.75;
  if (outer && ((p.y > 1.0 && p.y < 2.25) || (p.x < 0.25 && p.y > 3.75 && p.y < 5.0) || (p.x > 10.75 && p.y > 0.25 && p.y < 0.75))) { return vec4f(0.0); }
  if (!outer && !well && !rooms && ((p.y > 0.0 && p.y < 2.0) || (p.y > 2.75 && p.y < 4.75))) { return vec4f(0.0); }
  if (p.y > 0.0 && !rooms && !well && p.y < 5.25) {
    if (outer) {
      let base = min(p.x, 11.0 - p.x);
      if (base < 0.016) { return vec4f(0.6, 0.57, 0.5, 1.0); }
      if (base < 0.1) { return vec4f(vec3f(0.52, 0.44, 0.3) * (0.75 + 0.35 * cloudy(16.0 * p, 79u)), 1.0); }
      if (base > 0.236) { return vec4f(0.6, 0.58, 0.53, 1.0); }
    }
    let skin = min(min(abs(p.x - 4.5), abs(p.x - 4.75)), min(abs(p.x - 6.25), abs(p.x - 6.5)));
    if (!outer && skin < 0.014) { return vec4f(0.6, 0.58, 0.53, 1.0); }
    return vec4f(bricks(p, vec3f(0.4, 0.2, 0.13)), 1.0);
  }
  // The floors: boards on concrete, plaster below.
  let top = select(select(5.5, 2.75, p.y < 3.0), 0.0, p.y < 0.5);
  let deep = top - p.y;
  if (top < 5.0 && deep < 0.035) { return vec4f(timber(vec2f(5.0 * p.x, 200.0 * p.y), 82u) * 0.9, 1.0); }
  if (top > 1.0 && deep > 0.234) { return vec4f(0.6, 0.58, 0.53, 1.0); }
  if (top < 1.0 && deep > 0.2) { return vec4f(vec3f(0.52, 0.44, 0.3) * (0.75 + 0.35 * cloudy(16.0 * p, 79u)) * 0.8, 1.0); }
  return vec4f(concrete(p), 1.0);
}
/** The section of the walls round the living room with the air conditioner: the outer wall on its right is thin. */
fn walls(p: vec2f) -> vec4f {
  if (p.x > 0.0 && p.x < WIDE && p.y > 0.0 && p.y < HIGH) { return vec4f(0.0); }
  if (p.x < -0.3 || p.x > WIDE + THIN + 0.0 || p.y < -0.42 || p.y > HIGH + 0.36) { return vec4f(0.0); }
  if (p.x > WIDE && p.y > SILL && p.y < HEAD) { return vec4f(0.0); }
  if (p.y > HIGH) {
    let up = p.y - HIGH;
    if (up < 0.014) { return vec4f(0.6, 0.58, 0.53, 1.0); }
    if (up < 0.2) { return vec4f(concrete(p), 1.0); }
    if (up < 0.335) { return vec4f(vec3f(0.52, 0.44, 0.3) * (0.75 + 0.35 * cloudy(16.0 * p, 79u)), 1.0); }
    return vec4f(0.33, 0.33, 0.33, 1.0);
  }
  if (p.y < 0.0) {
    if (p.y > -0.035) { return vec4f(timber(vec2f(5.0 * p.x, 200.0 * p.y), 82u) * 0.9, 1.0); }
    if (p.y > -0.24) { return vec4f(concrete(p), 1.0); }
    return vec4f(vec3f(0.52, 0.44, 0.3) * (0.75 + 0.35 * cloudy(16.0 * p, 79u)) * 0.8, 1.0);
  }
  let base = max(-p.x, p.x - WIDE);
  let thick = select(0.3, THIN, p.x > WIDE);
  if (base < 0.012) { return vec4f(0.6, 0.58, 0.53, 1.0); }
  if (base > thick - 0.014) { return vec4f(0.6, 0.57, 0.5, 1.0); }
  if (base > 0.17) { return vec4f(vec3f(0.52, 0.44, 0.3) * (0.75 + 0.35 * cloudy(16.0 * p, 79u)), 1.0); }
  return vec4f(bricks(p, vec3f(0.4, 0.2, 0.13)), 1.0);
}

/** The garden and the ground cut open, by the slopes the eye looks at them under; the ground begins at `foot`. */
fn grounds(u: f32, v: f32, foot: f32) -> vec3f {
  let way = normalize(vec3f(u, v, 1.0));
  if (v > -0.004) { return horizon(way); }
  if (v > foot) {
    // In metres of a house 22 m away.
    let level = 2.6 / -v;
    let q = vec3f(u * level, 0.0, level - 22.0);
    let near = 1.0 / (1.0 + 0.12 * q.z);
    let haze = smoothstep(10.0, 260.0, q.z);
    let sunny = smoothstep(0.4, 0.58, cloudy(vec2f(0.16 * q.x + 0.05 * q.z, 0.3 * q.z), 93u));
    if (SUMMER) { return mix(lawn(q, near) * (0.75 * SKY + 1.0 * sunny * SUNLIGHT), vec3f(0.17, 0.215, 0.08), haze); }
    return mix(snow(q, near) * (0.62 * SKY + 0.6 * sunny * SUNLIGHT), vec3f(0.7, 0.75, 0.82), haze);
  }
  let p = 22.0 * vec2f(u, v - foot);
  let deep = -p.y + 0.03 * (cloudy(vec2f(1.1 * p.x, 7.0), 86u) - 0.5);
  let speck = grain(80.0 * p, 81u);
  if (SUMMER) {
    let blade = 0.05 + 0.07 * grain(vec2f(70.0 * p.x, 2.0), 90u);
    if (deep < blade) { return mix(vec3f(0.28, 0.32, 0.07), vec3f(0.05, 0.085, 0.02), deep / blade) * (0.75 + 0.5 * speck); }
  } else if (deep < 0.12) { return mix(vec3f(0.9, 0.88, 0.85), vec3f(0.36, 0.46, 0.64), deep / 0.12) * (0.93 + 0.14 * speck); }
  let rough = cloudy(5.0 * p, 82u);
  let stones = 0.6 * smoothstep(0.64, 0.7, cloudy(vec2f(5.0 * p.x, 7.5 * p.y), 87u));
  let soil = mix(mix(vec3f(0.12, 0.08, 0.055), vec3f(0.06, 0.042, 0.034), smoothstep(0.1, 1.2, deep)) * (0.6 + 0.8 * rough), vec3f(0.1, 0.09, 0.085) * (0.7 + 0.6 * rough), stones);
  return soil * (0.8 + 0.4 * speck) * mix(1.0, 0.6, smoothstep(0.5, 3.0, deep));
}
