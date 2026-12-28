// The earthquake scenes' pictures: the town on its cut through the ground, and the whole Earth cut open. The ground is
// drawn where the simulated displacement has carried it, enlarged, with the P waves (squeeze) and S waves (shear) in two
// colours; buildings stand on the moving surface and lean by the sway the solver keeps for them (quake-ground.wgsl).
// The town and the land it stands on keep to one scale, 250 m to the unit, and are lit by a low sun at the left
// (countryside.wgsl). The ground under them is drawn 80 times smaller, 20 km to the unit, which gives its waves their true
// speeds: rock at 5 and 2.9 km/s, in real seconds.
// view.quake: [0] the ground's kind, how much the motion is enlarged, the soft depth, 1 for the two wave colours, 2 for the forces
// (0 leaves the Look's own colours in the ground); [1] the x of the house, the tower and the seismograph (negative: none), the
// fault's dip; [2] the quake's origin, its strength, the slices between quakes; [3] the rock's P and S speed,
// the seconds per slice, nodes per world unit; [4] 1 lets the camera shake, 1 shows the seismogram.
const QK_P = vec3f(0.08, 0.66, 1.0);
const QK_S = vec3f(1.0, 0.60, 0.08);
const QK_INK = vec3f(0.018, 0.024, 0.035);

// Strengths of the colours and of the pens, for a quake of strength 1.
const QK_GAIN = 1.7;
const QK_TOWN_GAIN = 0.55; // its several breaks fill the ground with waves, so only the strong ones show fully
const QK_PEN = 0.05;
const QK_HALO_P = 1.0;
const QK_HALO_S = 0.4;

var<private> qk_px: f32; // ground units per device pixel
var<private> qk_size: vec2i; // the grid's nodes, and where its planes start
var<private> qk_first: u32;

fn qk_nodes() -> vec2f {
  return vec2f(qk_size);
}
fn qk_word(planes: u32) -> u32 {
  return qk_first + planes * u32(qk_size.x * qk_size.y);
}
// One value of a plane at a node of the grid; callers stay inside it.
fn qk_read(word: u32, i: vec2i) -> f32 {
  return bitcast<f32>(gridOutputs.data[word + u32(i.y * qk_size.x + i.x)]);
}
// The displacement has two values per node.
fn qk_moved(word: u32, i: vec2i) -> vec2f {
  let a = word + 2u * u32(i.y * qk_size.x + i.x);
  return vec2f(bitcast<f32>(gridOutputs.data[a]), bitcast<f32>(gridOutputs.data[a + 1u]));
}
fn qk_cell(at: vec2f) -> vec2f {
  return clamp(at * view.quake[3].w - 0.5, vec2f(-0.4), qk_nodes() - 0.6);
}
// The enlarged displacement at a point; it varies slowly over a cell.
fn qk_shift(at: vec2f) -> vec2f {
  let cell = clamp(qk_cell(at), vec2f(0.0), qk_nodes() - 1.001);
  let i = vec2i(floor(cell));
  let t = cell - floor(cell);
  let word = qk_word(4u);
  let top = mix(qk_moved(word, i), qk_moved(word, i + vec2i(1, 0)), t.x);
  let low = mix(qk_moved(word, i + vec2i(0, 1)), qk_moved(word, i + 1), t.x);
  let shift = view.quake[0].y * mix(top, low, t.y);
  // A very strong quake stays a picture: the drawn motion levels off.
  return shift / sqrt(1.0 + dot(shift, shift) / 0.0016);
}
// How the ground carries what stands on it: the motion averaged over a house and a half, as a stiff surface moves. The
// waves inside it are shown by their colours. Enlarging it takes the average over many houses, so it never bends more.
fn qk_level(x: f32) -> vec2f {
  let column = x * view.quake[3].w - 0.5;
  let near = vec2f(qk_instrument(0u, column, GROUND_LEVEL), qk_instrument(1u, column, GROUND_LEVEL));
  let wide = vec2f(qk_instrument(0u, column, GROUND_WIDE), qk_instrument(1u, column, GROUND_WIDE));
  let shift = near + (view.quake[0].y - 1.0) * wide;
  return shift / sqrt(1.0 + dot(shift, shift) / 0.0009);
}
// The town's ground: that plate at the top, still far below.
fn qk_carried(at: vec2f, depth: f32) -> vec2f {
  return qk_level(at.x) * (1.0 - smoothstep(0.02, 0.24, depth));
}
// What the buildings at x went through, from the nearest column: a slice number must not be averaged.
fn qk_felt(plane: u32, x: f32, row: u32) -> f32 {
  let column = clamp(i32(x * view.quake[3].w), 0, qk_size.x - 1);
  return qk_read(qk_word(6u + plane), vec2i(column, i32(row)));
}
// Seconds since something broke at x; negative while it is whole.
fn qk_broken(x: f32, row: u32) -> f32 {
  let slice = qk_felt(1u, x, row);
  return select(-1.0, (f32(qk_count()) - slice) * view.quake[3].z, slice > 0.0);
}
fn qk_hash(n: f32) -> f32 {
  return fract(sin(n * 127.1 + 3.7) * 43758.5453);
}
fn qk_instrument(plane: u32, column: f32, row: u32) -> f32 {
  let n = qk_nodes();
  let x = clamp(column, 0.0, n.x - 1.001);
  let word = qk_word(6u + plane);
  let i = vec2i(i32(x), i32(row));
  return mix(qk_read(word, i), qk_read(word, i + vec2i(1, 0)), fract(x));
}
// A building's own sway; however much the motion is enlarged, it stays below `most`.
fn qk_sway(kind: u32, x: f32, most: f32) -> f32 {
  let sway = view.quake[0].y * qk_instrument(0u, x * view.quake[3].w - 0.5, kind);
  return sway / sqrt(1.0 + sway * sway / (most * most));
}
fn qk_count() -> u32 {
  return u32(qk_read(qk_word(6u), vec2i(0, i32(GROUND_ROWS) - 1)));
}
// Seconds since the latest quake; negative before the first.
fn qk_since() -> f32 {
  let count = f32(qk_count()) - f32(GROUND_DELAY);
  let period = view.quake[2].w;
  return view.quake[3].z * select(count, count - period * floor(count / max(period, 1.0)), period > 0.0 && count > 0.0);
}
// Seconds per row of the record.
fn qk_row() -> f32 {
  return f32(GROUND_RECORD_EVERY) * view.quake[3].z;
}
// Both records at a column `age` seconds ago; 0 before Restart.
fn qk_record(column: f32, age: f32) -> vec2f {
  let latest = f32(qk_count()) / f32(GROUND_RECORD_EVERY);
  let at = floor(latest) - age / qk_row();
  if (at < 1.0) {
    return vec2f(0.0);
  }
  let rows = ground_records(u32(qk_nodes().y));
  let k = u32(at);
  let a = GROUND_ROWS + k % rows;
  let b = GROUND_ROWS + (k - 1u) % rows;
  let t = 1.0 - fract(at);
  return vec2f(
    mix(qk_instrument(0u, column, a), qk_instrument(0u, column, b), t),
    mix(qk_instrument(1u, column, a), qk_instrument(1u, column, b), t),
  );
}

fn qk_cover(distance: f32) -> f32 {
  return clamp(0.5 - distance / qk_px, 0.0, 1.0);
}
fn qk_box(p: vec2f, half: vec2f, round: f32) -> f32 {
  let d = abs(p) - half + round;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0) - round;
}
fn qk_line(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let d = b - a;
  return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0));
}
fn qk_noise(at: vec2f) -> f32 {
  let i = floor(at);
  let t = smoothstep(vec2f(0.0), vec2f(1.0), at - i);
  let h = vec4f(dot(i, vec2f(127.1, 311.7)), dot(i + vec2f(1.0, 0.0), vec2f(127.1, 311.7)),
    dot(i + vec2f(0.0, 1.0), vec2f(127.1, 311.7)), dot(i + 1.0, vec2f(127.1, 311.7)));
  let r = fract(sin(h) * 43758.5453);
  return mix(mix(r.x, r.y, t.x), mix(r.z, r.w, t.x), t.y);
}
// Two scales of mottling, the finer one gone before it gets as small as a pixel.
fn qk_grain(at: vec2f, scale: f32) -> f32 {
  let fine = smoothstep(1.5, 4.0, 1.0 / (qk_px * scale * 3.7));
  return 0.6 * qk_noise(at * scale) + 0.4 * mix(0.5, qk_noise(at * scale * 3.7 + 11.0), fine);
}

// How strongly a wave colours the ground, with the faint echoes held back.
fn qk_strong(level: f32) -> f32 {
  return 1.0 - exp(-level * sqrt(level));
}

// The strain rates of the P and the S wave at a cell. Rock carries waves many nodes long, so straight lines between the
// nodes show the same picture there as the curves that the short waves of soft ground need.
fn qk_strain(cell: vec2f, short_waves: bool) -> vec2f {
  let i = vec2i(floor(cell));
  let t = cell - floor(cell);
  let last = qk_size - 1;
  let p = qk_word(0u);
  let s = qk_word(1u);
  var sum = vec2f(0.0);
  if (short_waves) {
    let wx = fp_cubic(t.x);
    let wy = fp_cubic(t.y);
    for (var y = 0; y < 4; y++) {
      for (var x = 0; x < 4; x++) {
        let node = clamp(i + vec2i(x, y) - 1, vec2i(0), last);
        sum += wx[x] * wy[y] * vec2f(qk_read(p, node), qk_read(s, node));
      }
    }
  } else {
    let a = clamp(i, vec2i(0), last);
    let b = clamp(i + 1, vec2i(0), last);
    let ab = vec2i(b.x, a.y);
    let ba = vec2i(a.x, b.y);
    sum = mix(mix(vec2f(qk_read(p, a), qk_read(s, a)), vec2f(qk_read(p, ab), qk_read(s, ab)), t.x),
      mix(vec2f(qk_read(p, ba), qk_read(s, ba)), vec2f(qk_read(p, b), qk_read(s, b)), t.x), t.y);
  }
  // A grid that ran away has no value (fp_grid_plane_at_cell).
  return select(vec2f(0.0), sum, abs(sum) < vec2f(1.8e19));
}

// The waves at a rest point laid over the ground's colour. Both are taken as speeds of the ground (strain rate times wave
// speed), so a wave keeps its colour from rock into sand unless the ground really moves more. Crests are lighter.
fn qk_waves(under: vec3f, rest: vec2f, material: vec4f) -> vec3f {
  let strain = qk_strain(qk_cell(rest), material.y < 0.6) * material.xy;
  let p = strain.x;
  let s = strain.y;
  let town = u32(view.quake[0].x) == GROUND_TOWN;
  let gain = select(QK_GAIN, QK_TOWN_GAIN, town) / max(abs(view.quake[2].z) * view.quake[3].x, 1e-6);
  // The P wave of a slip is several times weaker than its S wave, so its colour is raised.
  // Each wave is one bright crest with a fainter trough.
  let pa = qk_strong(2.2 * gain * abs(p)) * select(select(0.5, 0.36, town), 1.0, p < 0.0);
  let sa = qk_strong(gain * abs(s)) * select(select(0.5, 0.36, town), 1.0, s > 0.0);
  // Where they cross, the stronger one keeps its own colour instead of both turning gray.
  let share = smoothstep(0.3, 0.7, sa / max(pa + sa, 1e-5));
  var wave = mix(QK_P * select(0.6, 1.1, p < 0.0), QK_S * select(0.6, 1.05, s > 0.0), share);
  if (town) {
    // The rock still shows in the light of the waves.
    wave *= min(0.45 + 5.0 * dot(under, vec3f(0.3, 0.5, 0.2)), 1.1);
  }
  // The simulated ground ends at the grid's edge; the picture goes on without waves.
  let inset = min(rest, qk_nodes() / view.quake[3].w - rest);
  let known = smoothstep(0.0, 0.03, min(min(inset.x, inset.y), 0.03));
  return mix(under, wave, select(0.86, 0.56, town) * known * max(pa, sa));
}

// The Forces view: the ground's stress as light through a loaded clear model (fringes.wgsl), from how the simulated
// displacement strains the rock: the difference of the principal stresses over the rock's P modulus.
const QK_FRINGE = 90.0;
const QK_TOWN_FRINGE = 35.0; // close to the breaks, so the loads are higher
fn qk_forces(under: vec3f, rest: vec2f, material: vec4f) -> vec3f {
  let cell = clamp(qk_cell(rest), vec2f(1.0), qk_nodes() - 2.001);
  let i = vec2i(floor(cell));
  let t = cell - floor(cell);
  let word = qk_word(4u);
  // The slopes at the four nodes around, so that the bands bend and do not break at a cell's edge.
  var sum = vec2f(0.0);
  for (var k = 0; k < 4; k++) {
    let node = i + vec2i(k & 1, k >> 1);
    let across = qk_moved(word, node + vec2i(1, 0)) - qk_moved(word, node - vec2i(1, 0));
    let down = qk_moved(word, node + vec2i(0, 1)) - qk_moved(word, node - vec2i(0, 1));
    let share = select(1.0 - t, t, vec2<bool>((k & 1) == 1, k > 1));
    sum += share.x * share.y * 0.5 * view.quake[3].w * vec2f(across.x - down.y, across.y + down.x);
  }
  let slow = view.quake[3].y / view.quake[3].x * material.y;
  let load = select(QK_FRINGE, QK_TOWN_FRINGE, u32(view.quake[0].x) == GROUND_TOWN) * 2.0 * material.z * slow * slow * length(sum);
  let rounds = rounds_at(select(0.0, load, load < 1e6));
  let inset = min(rest, qk_nodes() / view.quake[3].w - rest);
  let known = smoothstep(0.0, 0.03, min(min(inset.x, inset.y), 0.03));
  return 0.35 * under + known * pow(0.9 * fringes(rounds, 0.0), vec3f(2.2));
}
// What the ground shows: 1 the two waves, 2 its forces.
fn qk_shown(under: vec3f, rest: vec2f, material: vec4f) -> vec3f {
  if (view.quake[0].w > 1.5) { return qk_forces(under, rest, material); }
  return qk_waves(under, rest, material);
}

fn art_ground_material(world: vec2<f32>, under: vec4<f32>) -> vec4<f32> {
  let kind = u32(view.quake[0].x);
  if (kind == 0u) {
    return under;
  }
  qk_px = view.transform1.w / (view.transform0.x * view.transform1.y);
  qk_size = vec2i(i32(fp_u(ART_QUAKE_GRID + 1u)), i32(fp_u(ART_QUAKE_GRID + 2u)));
  qk_first = fp_u(ART_QUAKE_GRID + 19u);
  var at = (fp_affine(world, ART_QUAKE_GRID + 4u).components + 0.5) / view.quake[3].w;
  if (kind == GROUND_TOWN) {
    if (view.quake[4].x > 0.5) {
      at += qk_jolt();
    }
    return vec4f(qk_town(at, under.rgb), under.a);
  }
  return vec4f(qk_earth(at, under.rgb), under.a);
}

// ---- The town ----

// The camera stands on the same ground: it takes a small jolt from the ground's speed at the middle of the picture.
const QK_SHAKE = 0.04;
fn qk_jolt() -> vec2f {
  let speed = qk_record(0.62 * view.quake[3].w, 0.0);
  return QK_SHAKE * speed / sqrt(1.0 + dot(speed, speed) / 0.006);
}

const QK_METRES = 250.0; // of the town, to the unit
const QK_PLAIN = 0.232; // where the plain meets the cut
const QK_HORIZON = 0.206;
const QK_BACK = 150.0; // metres from the eye to the cut
const QK_SUN = vec3f(-0.70, 0.40, 0.59); // the way to it: right, up, towards the eye
const QK_SUNLIGHT = vec3f(1.45, 0.92, 0.50);
const QK_AIR = vec3f(0.215, 0.275, 0.385);

fn qk_haze(x: f32) -> vec3f {
  return mix(vec3f(0.88, 0.60, 0.36), vec3f(0.47, 0.47, 0.50), smoothstep(-0.05, 0.85, x));
}
fn qk_lit(what: Stand) -> vec3f {
  return what.colour * (QK_AIR * (0.75 + 0.4 * what.lean.y) + QK_SUNLIGHT * stand_lit(what.lean, QK_SUN));
}
fn qk_metre() -> f32 {
  return 0.75 * qk_px * QK_METRES;
}
fn qk_put(under: vec3f, what: Stand) -> vec3f {
  return mix(under, qk_lit(what), what.cover);
}

fn qk_sky(at: vec2f) -> vec3f {
  let up = max(QK_HORIZON - at.y, 0.0);
  var color = mix(vec3f(0.36, 0.45, 0.56), vec3f(0.085, 0.17, 0.33), smoothstep(0.02, 0.24, up));
  color = mix(color, qk_haze(at.x), exp(-up / 0.040));
  color += vec3f(0.55, 0.30, 0.10) * exp(-length(at - vec2f(-0.02, 0.150)) * 5.5);
  // Clouds in rows that run back to the horizon, their left sides in the sun.
  if (up > 0.004) {
    let deep = 1.0 / (up + 0.022);
    let p = vec2f((at.x - 0.5) * deep * 0.62 + 4.0, 0.17 * deep);
    let body = country_octaves(p);
    let sunward = country_octaves(p + vec2f(-0.13, -0.05));
    let much = smoothstep(0.50, 0.70, body) * smoothstep(0.004, 0.04, up);
    let light = clamp(0.5 + 2.8 * (body - sunward), 0.0, 1.0);
    color = mix(color, mix(vec3f(0.27, 0.26, 0.32), vec3f(1.0, 0.74, 0.49), light), 0.80 * much);
  }
  return color;
}

// The land behind the cut: hills, the plain with its fields and the river that comes down it, and the town's far side.
fn qk_land(at: vec2f, under: vec3f) -> vec3f {
  if (at.y < QK_HORIZON - 0.056) {
    return under;
  }
  var color = under;
  let haze = qk_haze(at.x);
  let up = QK_HORIZON - at.y;
  for (var k = 0; k < 3; k++) {
    let near = f32(k);
    let tall = vec3f(0.018, 0.009, 0.003)[k] + vec3f(0.034, 0.024, 0.012)[k] * country_octaves(vec2f(at.x * vec3f(3.1, 5.3, 9.0)[k] + 7.0 * near, 3.0)) +
      0.0016 * country_octaves(vec2f(at.x * vec3f(330.0, 260.0, 190.0)[k], 8.0));
    if (tall < up - qk_px) {
      continue;
    }
    let patch_ = country_octaves(vec2f(at.x * 24.0, 240.0 * (tall - up) + 5.0 * near));
    let own = mix(vec3f(0.070, 0.092, 0.042), vec3f(0.22, 0.20, 0.085), smoothstep(0.52, 0.64, patch_));
    color = mix(color, mix(own * (QK_AIR + 0.6 * QK_SUNLIGHT), haze, vec3f(0.80, 0.62, 0.40)[k]), qk_cover(up - tall));
  }
  if (up < 0.0) {
    let s = max(-up / (QK_PLAIN - QK_HORIZON), 0.012);
    let place = vec2f(QK_METRES * (at.x - 0.46) / s, QK_BACK / s);
    let soft = vec2f(qk_metre() / s, qk_metre() * QK_BACK / ((QK_PLAIN - QK_HORIZON) * QK_METRES * s * s));
    var own = country_fields(place + vec2f(310.0, 0.0), soft) * (0.8 + 0.4 * country_noise(place / vec2f(1.6, 9.0)));
    own *= QK_AIR + 0.62 * QK_SUNLIGHT;
    // The river comes from the hills in bends, lined with willows, and mirrors the sky.
    let bend = place.x + 26.0 * sin(place.y / 95.0 - 1.55) * smoothstep(150.0, 420.0, place.y);
    let bank = smoothstep(9.0, 6.0, abs(bend));
    own = mix(own, vec3f(0.075, 0.100, 0.040) * (QK_AIR + 0.3 * QK_SUNLIGHT), smoothstep(15.0, 10.0, abs(bend)));
    own = mix(own, 0.85 * qk_haze(at.x + 0.25), bank);
    color = mix(own, haze, 0.55 * exp(-s / 0.22));
  }
  // The far rows of the town and the woods between them, smaller the further they are.
  for (var k = 0; k < 2; k++) {
    let s = vec2f(0.34, 0.62)[k];
    let foot = mix(QK_HORIZON, QK_PLAIN, s);
    let p = vec2f(at.x + 0.31 * f32(k), foot - at.y) * QK_METRES / s;
    if (p.y > 15.5 || p.y < -1.0) {
      continue;
    }
    // Under the hill and by the river there are only trees.
    let town = at.x > 0.53;
    let lot = floor(p.x / 17.0);
    let kind = vec3f(country_hash(vec2f(lot, 3.0 + f32(k))), country_hash(vec2f(lot, 17.0)), country_hash(vec2f(lot, 41.0)));
    let own = vec2f(p.x - (lot + 0.5) * 17.0, p.y);
    let dot_ = qk_metre() / s;
    var what = stand_none();
    if (town && kind.z < 0.75) {
      what = country_house(own, fract(kind * 1.31), dot_);
      what.colour = mix(what.colour, vec3f(0.22, 0.26, 0.31), what.glass);
    } else if (abs(at.x - 0.46) > 0.045 && kind.x > 0.25) {
      what = country_tree(own, 8.0 + 6.0 * kind.y, 5.0 * lot, dot_);
    }
    color = mix(color, mix(qk_lit(what), haze, vec2f(0.38, 0.17)[k]), what.cover);
  }
  return color;
}

// The cut itself, raw and lit from the left: beds of rock that lean and are broken by joints, grey clay in thin layers, gravel
// and sand above it.
fn qk_soil(rest: vec2f, depth: f32) -> vec3f {
  let soft = view.quake[0].z;
  let clay = town_clay(rest.x, soft);
  let sand = town_sand(rest.x, soft);
  var color = vec3f(0.0);
  if (depth > clay - qk_px) {
    // Along the beds and across them.
    let bent = 0.030 * country_noise(rest * vec2f(4.0, 5.0)) + 0.006 * country_noise(rest * vec2f(19.0, 15.0));
    let bed = vec2f(rest.x - 0.2 * rest.y, rest.y + 0.20 * rest.x + bent);
    let layer = bed.y * 38.0 + 2.6 * country_noise(vec2f(bed.y * 17.0, 2.0));
    let which = country_hash(vec2f(floor(layer), 5.0));
    let within = fract(layer);
    let rough = country_octaves(vec2f(bed.x * 46.0, bed.y * 150.0));
    let towards = country_octaves(vec2f(bed.x * 46.0 - 0.16, bed.y * 150.0 - 0.22));
    color = mix(vec3f(0.088, 0.094, 0.102), vec3f(0.150, 0.140, 0.122), which) * (0.62 + 0.62 * rough);
    color *= clamp(1.0 + 2.6 * (rough - towards), 0.45, 1.75);
    // Each bed stands out a little over the one below it.
    let shelf = country_noise(vec2f(bed.x * 13.0, floor(layer)));
    color *= 1.0 - (0.18 + 0.42 * shelf) * exp(-within * 13.0) + 0.26 * shelf * exp(-(1.0 - within) * 14.0);
    let joint = bed.x * mix(17.0, 34.0, which) + 0.7 * which + (0.5 * which - 0.2) * within + 0.25 * country_noise(bed * vec2f(60.0, 130.0));
    let broken = abs(fract(joint) - 0.5);
    color *= 1.0 - 0.34 * (1.0 - smoothstep(0.004, 0.034, broken)) * smoothstep(0.55, 0.75, country_hash(vec2f(floor(joint), floor(layer)))) * smoothstep(1.0, 0.7, within);
  }
  if (depth < clay) {
    let seams = country_octaves(vec2f(rest.x * 9.0, (rest.y + 0.004 * country_noise(rest * vec2f(12.0, 3.0))) * 620.0));
    let grain = country_octaves(rest * vec2f(160.0, 420.0));
    let grey = mix(vec3f(0.120, 0.092, 0.068), vec3f(0.205, 0.158, 0.112), 0.65 * seams + 0.35 * grain);
    color = mix(color, grey, qk_cover(depth - clay));
  }
  if (depth < sand) {
    let grain = country_octaves(rest * 260.0);
    let lens = country_octaves(vec2f(rest.x * 13.0, rest.y * 120.0));
    var tan = mix(vec3f(0.265, 0.195, 0.115), vec3f(0.42, 0.325, 0.195), 0.5 * lens + 0.5 * grain);
    // Pebbles, more of them near the clay.
    let cell = rest * vec2f(210.0, 300.0);
    let id = floor(cell);
    let stone = length(cell - id - 0.5 - 0.3 * (vec2f(country_hash(id), country_hash(id + 9.0)) - 0.5)) - 0.36 * country_hash(id + 21.0);
    let there = step(country_hash(id + 33.0), 0.12 + 0.55 * smoothstep(0.55, 1.0, depth / max(sand, 1e-4)));
    tan = mix(tan, vec3f(0.30, 0.275, 0.235) * (0.6 + 0.8 * country_hash(id + 5.0)), there * smoothstep(0.10, -0.10, stone));
    color = mix(color, tan, qk_cover(depth - sand));
  }
  // Damp and darker further down.
  return color * mix(1.30, 0.60, smoothstep(0.0, 0.34, depth));
}

fn qk_town(at: vec2f, look: vec3f) -> vec3f {
  let soft = view.quake[0].z;
  // The drawn motion stays below 0.04, so no ground reaches this high.
  if (at.y < 0.155) {
    return qk_origin(at, qk_open_air(at));
  }
  // The point of the ground that the motion has carried here.
  var rest = at;
  for (var k = 0; k < 2; k++) {
    let below = vec2f(rest.x, max(rest.y, town_surface(rest.x) + 0.003));
    let moved = qk_carried(below, below.y - town_surface(below.x));
    rest = at - moved;
    if (dot(moved, moved) < 0.1 * qk_px * qk_px) {
      break;
    }
  }
  let depth = rest.y - town_surface(rest.x);
  let ground = qk_cover(-depth);
  var color = vec3f(0.0);
  if (ground < 1.0) {
    color = qk_open_air(at);
  }
  if (ground > 0.0) {
    var soil = look;
    if (view.quake[0].w > 0.5) {
      let inside = vec2f(rest.x, max(rest.y, town_surface(rest.x) + 0.0035));
      soil = qk_shown(qk_soil(rest, max(depth, 0.0)), inside, town_material(inside, soft));
    } else {
      let edge = min(abs(depth - town_clay(rest.x, soft)), abs(depth - town_sand(rest.x, soft)));
      soil = mix(soil, vec3f(0.5), 0.5 * qk_cover(edge - 0.0005));
    }
    // Dark earth with roots, thin on the rock, and the grass that hangs over the cut.
    if (depth < 0.0120) {
      let ragged = country_octaves(vec2f(rest.x * 190.0, 1.0));
      let earth = 0.0040 + 0.0030 * smoothstep(0.35, 0.5, rest.x) + 0.0036 * ragged;
      let clod = country_octaves(rest * 430.0);
      soil = mix(soil, vec3f(0.105, 0.072, 0.046) * (0.45 + 1.0 * clod), smoothstep(0.0012, -0.0012, depth - earth));
      let blades = 0.0011 + 0.0022 * country_noise(vec2f(rest.x * 1400.0, 1.0)) * ragged;
      soil = mix(soil, vec3f(0.150, 0.175, 0.055) * (0.5 + 0.9 * country_noise(rest * vec2f(1500.0, 420.0))), qk_cover(depth - blades));
    }
    color = mix(color, soil, ground);
  }
  return qk_origin(at, color);
}

// The quake's origin: a crack along the fault with a star, and a flash when it breaks.
fn qk_origin(at: vec2f, under: vec3f) -> vec3f {
  let p = at - view.quake[2].xy;
  let far = length(p);
  if (far > 0.09) {
    return under;
  }
  let since = qk_since();
  let flash = select(0.0, exp(-since * 3.5), since >= 0.0);
  var color = under;
  var dip = view.quake[1].w;
  if (u32(view.quake[0].x) == GROUND_EARTH) {
    let up = view.quake[2].xy - EARTH_CENTRE;
    dip -= atan2(up.x, -up.y);
  }
  let along = vec2f(cos(dip), -sin(dip));
  let crack = abs(dot(p, vec2f(along.y, -along.x)) + 0.0014 * sin(dot(p, along) * 620.0));
  let reach = abs(dot(p, along));
  color = mix(color, vec3f(0.01), 0.9 * qk_cover(crack - 0.0011 * (1.0 - reach / 0.036)) * step(reach, 0.036));
  color += vec3f(1.0, 0.45, 0.12) * (0.22 + 1.6 * flash) * exp(-far * 90.0);
  let angle = atan2(p.x, -p.y);
  let point = cos(5.0 * angle);
  let star = far - 0.0092 * mix(0.52, 1.0, pow(0.5 + 0.5 * point, 1.6)) * (1.0 + 0.5 * flash);
  color = mix(color, QK_INK, qk_cover(star - 0.0016));
  return mix(color, vec3f(1.0, 0.86, 0.42), qk_cover(star));
}

// Everything above the ground: the sky, the land behind the cut, and what stands at its edge.
fn qk_open_air(at: vec2f) -> vec3f {
  let sites = view.quake[1];
  var color = qk_sky(at);
  if (at.y > 0.040) {
    color = qk_land(at, color);
    if (abs(at.x - 0.46) < 0.08) {
      color = qk_river(at, color);
    }
    for (var k = 0u; k < 8u; k++) {
      let tree = QK_TREES[k];
      if (abs(at.x - tree.x) < 0.045 && at.y > 0.10) {
        color = qk_tree(at, tree, color);
      }
    }
    for (var k = 0u; k < 8u; k++) {
      let x = QK_HOMES[k];
      if (abs(at.x - x) < 0.050) {
        color = qk_house(at, x, vec3f(country_hash(vec2f(f32(k), 3.0)), 0.36 + 0.64 * country_hash(vec2f(f32(k), 8.0)), 0.3), color);
      }
    }
    if (abs(at.x - QK_NEIGHBOUR) < 0.075) {
      color = qk_house(at, QK_NEIGHBOUR, QK_KIND, color);
    }
    if (sites.x >= 0.0 && abs(at.x - sites.x) < 0.075) {
      color = qk_house(at, sites.x, QK_KIND, color);
    }
    if (sites.y >= 0.0 && abs(at.x - sites.y) < 0.085) {
      color = qk_tower(at, sites.y, color);
    }
    if (sites.z >= 0.0 && abs(at.x - sites.z) < 0.02) {
      color = qk_station(at, sites.z, color);
    }
    color = qk_birds(at, qk_dust(at, color));
  }
  if (sites.z >= 0.0 && view.quake[4].y > 0.5) {
    color = qk_seismogram(at, sites.z, color);
  }
  return color;
}

// Birds sit in two of the trees and fly up when the P wave gets there, before people feel much.
fn qk_birds(at: vec2f, under: vec3f) -> vec3f {
  var color = under;
  let quake = qk_since();
  for (var f = 0u; f < 2u; f++) {
    let tree = QK_TREES[select(4u, 2u, f == 1u)];
    let home = vec2f(tree.x, town_surface(tree.x) - 0.95 * tree.y);
    let since = select(-1.0, quake - distance(home, view.quake[2].xy) / view.quake[3].x, quake > 0.0);
    let way = select(1.0, -1.0, f == 1u);
    let t = max(since, 0.0);
    let middle = home + vec2f(way * (0.030 * t + 0.008 * t * t), -0.045 * t - 0.004 * t * t);
    if (t > 6.0 || distance(at, middle) > 0.016 + 0.012 * t) {
      continue;
    }
    for (var k = 0u; k < 6u; k++) {
      let n = f32(k) + 10.0 * f32(f);
      let own = max(since - 0.22 * qk_hash(n), 0.0);
      let perch = tree.y * vec2f(0.55 * (qk_hash(n + 1.0) - 0.5), 0.10 * qk_hash(n + 2.0));
      let spread = vec2f(way * 0.012 * (qk_hash(n + 3.0) - 0.4), -0.016 * (qk_hash(n + 4.0) - 0.3));
      let wobble = 0.0015 * vec2f(sin(5.0 * own + n), sin(7.0 * own + 2.0 * n)) * min(own, 1.0);
      let p = at - home - perch - vec2f(way * (0.030 * own + 0.008 * own * own), -0.045 * own - 0.004 * own * own) - own * spread - wobble;
      let size = 0.0034;
      let flap = select(0.0, 0.85 * sin(own * (19.0 + 4.0 * qk_hash(n + 5.0)) + n), own > 0.0);
      let wings = select(1.0, qk_line(vec2f(abs(p.x), p.y), vec2f(0.0), size * vec2f(cos(flap), -sin(flap))) - 0.0005, own > 0.0);
      let body = length(p / vec2f(1.6, 1.0)) - 0.0008;
      color = mix(color, vec3f(0.045, 0.050, 0.065), qk_cover(min(wings, body)));
    }
  }
  return color;
}

// Dust that the shaking throws up: it hangs over the ground where that moved fast a moment ago, and rises as it ages.
fn qk_dust(at: vec2f, under: vec3f) -> vec3f {
  let up = town_surface(at.x) - at.y;
  if (up > 0.06 || up < -0.02) {
    return under;
  }
  let column = at.x * view.quake[3].w - 0.5;
  var thick = 0.0;
  for (var k = 0; k < 4; k++) {
    let age = 0.10 + 0.40 * f32(k);
    let speed = length(qk_record(column, age));
    let high = 0.008 + 0.018 * age;
    thick += 1.7 * smoothstep(0.012, 0.045, speed) * exp(-max(up, 0.0) / high) * exp(-0.55 * age);
  }
  if (thick < 0.01) {
    return under;
  }
  let now = f32(qk_count()) * view.quake[3].z;
  let slant = vec2f(0.8 * at.x + 0.6 * at.y, 0.8 * at.y - 0.6 * at.x);
  let cloud = 0.5 * qk_noise(slant * 62.0 + vec2f(0.0, 1.0 * now)) + 0.3 * qk_noise(slant.yx * 141.0 + vec2f(1.9 * now, 5.0))
    + 0.2 * qk_noise(at * 330.0 + vec2f(0.0, 4.0 * now));
  return mix(under, vec3f(0.60, 0.50, 0.37), clamp(thick * smoothstep(0.15, 0.95, cloud), 0.0, 0.8));
}

const QK_THROW = 0.065; // seconds

// A building's own coordinates before it leans: x from its middle, y up from its foot, which the ground carries.
fn qk_stand(at: vec2f, x: f32) -> vec2f {
  // The fast part of the motion under its own foot, taken from the ground's speed, throws it about on top of that.
  let speed = QK_THROW * qk_record(x * view.quake[3].w - 0.5, 0.0);
  let base = vec2f(x, town_surface(x)) + qk_level(x) + speed / sqrt(1.0 + dot(speed, speed) / 0.00003);
  return vec2f(at.x - base.x, base.y - at.y);
}
// A stiff body rocks as a whole over the corner of its foot that it leans to. `half` is half its width.
fn qk_rock(p: vec2f, angle: f32, half: f32) -> vec2f {
  let corner = vec2f(half * sign(angle), 0.0);
  let d = p - corner;
  return corner + vec2f(d.x - angle * d.y, d.y + angle * d.x) / sqrt(1.0 + angle * angle);
}

// The trees at the cut: where, how high, and which.
const QK_TREES = array<vec3f, 8>(vec3f(0.082, 0.040, 0.2), vec3f(0.288, 0.054, 0.9), vec3f(0.326, 0.044, 0.4),
  vec3f(0.366, 0.036, 0.7), vec3f(0.602, 0.050, 0.1), vec3f(0.868, 0.052, 0.6), vec3f(0.803, 0.038, 0.3), vec3f(0.935, 0.046, 0.8));

fn qk_tree(at: vec2f, tree: vec3f, under: vec3f) -> vec3f {
  // The whole tree swings stiffly over its foot.
  let p = qk_rock(qk_stand(at, tree.x), qk_sway(2u, tree.x, 0.006) / tree.y * 0.8, 0.0);
  return qk_put(under, country_tree(p * QK_METRES, tree.y * QK_METRES, 37.0 * tree.z, qk_metre()));
}

// The other houses of the town. Each is shaken and broken by the ground under it.
const QK_HOMES = array<f32, 8>(0.040, 0.108, 0.169, 0.560, 0.838, 0.902, 0.968, 1.030);
// The same house stands on the soft ground, to compare.
const QK_NEIGHBOUR = 0.640;
const QK_KIND = vec3f(0.55, 0.60, 0.3); // of countryside.wgsl: two storeys, its eaves towards the eye

// How much more than the solver's sway the house rocks and the tower leans in the picture.
const QK_ROCK = 2.4;
const QK_LEAN = 1.5;

// A jagged crack from a, `reach` long and turned by `turn`, that has grown by `grown` (0 to 1).
fn qk_crack(p: vec2f, a: vec2f, turn: vec2f, reach: f32, grown: f32) -> f32 {
  let d = p - a;
  let along = dot(d, turn);
  let bend = 0.0022 * (abs(fract(along * 190.0 + a.x * 70.0) - 0.5) + 0.6 * abs(fract(along * 430.0) - 0.5) - 0.4);
  let width = 0.00065 * grown * (1.0 - along / max(reach * grown, 1e-5));
  return select(1.0, abs(dot(d, vec2f(-turn.y, turn.x)) - bend) - width, along > 0.0 && along < reach * grown);
}

// A brick or tile that broke off `since` seconds ago: it slides and falls, and lies on the ground from then on.
fn qk_fallen(from_at: vec2f, speed: vec2f, floor_at: f32, since: f32) -> vec3f {
  let gravity = 0.32;
  let landing = (speed.y + sqrt(speed.y * speed.y + 2.0 * gravity * (from_at.y - floor_at))) / gravity;
  let t = min(since, landing);
  let turn = select(9.0 * speed.x / 0.03, 0.0, since >= landing);
  return vec3f(from_at + vec2f(speed.x * t, speed.y * t - 0.5 * gravity * t * t), turn * t);
}
fn qk_piece(p: vec2f, piece: vec3f, half: vec2f) -> f32 {
  let c = cos(piece.z);
  let s = sin(piece.z);
  let d = p - piece.xy;
  return qk_box(vec2f(c * d.x + s * d.y, c * d.y - s * d.x), half, 0.0);
}

// A puff of dust `since` seconds after something hit the ground at `middle`.
fn qk_puff(p: vec2f, middle: vec2f, since: f32, size: f32) -> f32 {
  if (since < 0.0 || since > 3.0) {
    return 0.0;
  }
  let wide = size * (0.35 + 1.1 * sqrt(since));
  let d = (p - middle - vec2f(0.0, 0.35 * wide)) / vec2f(wide, 0.62 * wide);
  // Another puff for a quake elsewhere.
  let own = 700.0 * view.quake[2].xy;
  let cloud = qk_noise(p * 160.0 + own - vec2f(0.0, 5.0 * since)) * 0.6 + qk_noise(p * 370.0 + own - vec2f(0.0, 9.0 * since)) * 0.4;
  return clamp(1.9 * exp(-dot(d, d) * 1.6) * (0.25 + cloud) - 0.28, 0.0, 1.0) * exp(-since * 1.1);
}

// A broken pane: a dark opening with jagged teeth of glass standing in the bottom of its frame and one hanging from the
// top. The opening keeps the pane's own shape, so that it stays readable when small.
fn qk_shards(d: vec2f, half: vec2f, seed: f32, whole: vec3f) -> vec3f {
  let more = fract(seed * vec4f(13.7, 29.3, 47.9, 71.1));
  // u runs over the pane from -1 to 1; every pane breaks its own way.
  let u = d / half * vec2f(select(-1.0, 1.0, more.x > 0.5), 1.0);
  let tall = (u.y + 1.0) / (0.9 + 0.7 * more.y) + abs(u.x + 0.75) / (0.55 + 0.35 * more.z) - 1.0;
  let low = (u.y + 1.0) / (0.4 + 0.5 * more.z) + abs(u.x - 0.45) / 0.6 - 1.0;
  let hanging = (1.0 - u.y) / (0.35 + 0.5 * more.w) + abs(u.x - 0.7 + 0.5 * more.y) / 0.35 - 1.0;
  // A pane of a few pixels has no room for teeth and is only dark.
  let glass = qk_cover(min(tall, min(low, hanging)) * 0.4 * half.x) * smoothstep(3.0, 6.0, half.x / qk_px);
  return mix(vec3f(0.022, 0.030, 0.042), mix(whole, vec3f(0.42, 0.46, 0.50), 0.8), glass);
}

// A building's colour with its windows: lit rooms, the evening sky in the others, or what is left of a broken pane.
fn qk_windows(what: Stand, room: vec2f, across: vec2f, half: vec2f, lit: bool, broken: bool) -> vec3f {
  let sky = mix(vec3f(0.055, 0.070, 0.095), vec3f(0.60, 0.42, 0.27), smoothstep(0.35, 0.75, country_noise(room * 0.7 + across / half)));
  var look = select(sky, vec3f(1.15, 0.66, 0.25) * (0.75 + 0.35 * country_hash(room + 2.0)), lit);
  if (broken) {
    look = qk_shards(across, half, country_hash(room + 4.0), look);
  }
  return mix(qk_lit(what), look, what.glass);
}

fn qk_house(at: vec2f, x: f32, kind: vec3f, under: vec3f) -> vec3f {
  let size = country_house_size(kind);
  let stand = qk_stand(at, x);
  let p = qk_rock(stand, QK_ROCK * qk_sway(0u, x, 0.0045) / 0.045, (size.half_ + 0.5 * size.side) / QK_METRES);
  let m = p * QK_METRES;
  var color = under;
  if (abs(m.x) < size.half_ + size.side + 1.0 && m.y < size.ridge + 2.0 && m.y > -1.0) {
    let force = qk_felt(0u, x, GROUND_HOUSE);
    let slid = qk_broken(x, GROUND_TILES);
    let dot_ = qk_metre();
    var house = country_house(m, kind, dot_);
    // The chimney, or its stump.
    if (qk_broken(x, GROUND_HOUSE) >= 0.0) {
      house.cover *= 1.0 - smoothstep(-dot_, dot_, m.y - size.ridge - 0.30 - 0.25 * step(0.5, fract(2.7 * m.x)));
    }
    let front = m.x + 0.5 * size.side;
    // Where tiles are gone the dark boards show, in patches that grow with the force.
    let up = m.y - size.wall;
    if (slid >= 0.0 && up > 0.1 && m.y < size.ridge - 0.1 && m.x < size.half_ - 0.5 * size.side * (1.0 - up / (size.ridge - size.wall))) {
      let gone = country_octaves(floor(vec2f(front / 0.6, up / 0.4)) * vec2f(0.23, 0.31) + 40.0 * x);
      let share = 0.40 + 0.17 * smoothstep(GROUND_BREAKS.z, 3.5, force);
      let boards = vec3f(0.060, 0.042, 0.028) * (0.6 + 0.9 * step(0.18, fract(up / 0.4)));
      house.colour = mix(house.colour, boards, step(gone, share * smoothstep(0.0, 0.7, slid)));
    }
    let room = vec2f(floor(front / 2.45 + 0.5), clamp(floor(m.y / 2.6), 0.0, 1.0));
    let lot = room + floor(vec2f(500.0 * x, 0.0));
    let across = vec2f(front - 2.45 * room.x, m.y - 1.55 - 2.6 * room.y) / QK_METRES;
    // One window after the other breaks, and a very strong quake cuts the power.
    let shown = qk_windows(house, lot, across, vec2f(0.55, 0.68) / QK_METRES, (country_hash(lot) > 0.45) && (force < 3.6), (force > 0.8 + 1.5 * country_hash(lot + 6.0)));
    color = mix(color, shown, house.cover);
    // Cracks run from the corners of the windows, longer the harder it was shaken.
    let grown = smoothstep(0.50, 2.0, force);
    if (grown > 0.0 && m.y < size.wall && abs(front) < size.half_) {
      let q = vec2f(front, m.y) / QK_METRES;
      let crack = min(min(qk_crack(q, vec2f(-1.9, 2.3) / QK_METRES, vec2f(0.55, 0.835), 0.013, grown), qk_crack(q, vec2f(1.9, 3.4) / QK_METRES, vec2f(-0.6, -0.8), 0.014, grown)),
        min(qk_crack(q, vec2f(3.1, 0.9) / QK_METRES, vec2f(0.6, -0.8), 0.010, grown), qk_crack(q, vec2f(-4.3, 4.6) / QK_METRES, vec2f(-0.5, -0.866), 0.012, grown)));
      color = mix(color, vec3f(0.055, 0.040, 0.030), 0.85 * qk_cover(crack));
    }
  }
  return qk_debris(stand, x, size, color);
}
// What broke off falls to the ground beside the house.
fn qk_debris(stand: vec2f, x: f32, size: House, under: vec3f) -> vec3f {
  var color = under;
  let slid = qk_broken(x, GROUND_TILES);
  let fell = qk_broken(x, GROUND_HOUSE);
  let eaves = vec2f(size.half_ + 0.5, size.wall) / QK_METRES;
  if (slid >= 0.0 && stand.y < eaves.y + 0.004) {
    for (var k = 0u; k < 7u; k++) {
      let n = f32(k);
      let since = slid - 0.16 * n - 0.1 * qk_hash(n);
      if (since > 0.0) {
        let way = select(-1.0, 1.0, k % 2u == 0u);
        let tile = qk_fallen(vec2f(way * eaves.x, eaves.y), vec2f(way * (0.006 + 0.016 * qk_hash(n + 9.0)), 0.004), 0.0008, since);
        color = mix(color, vec3f(0.30, 0.125, 0.075) * (0.7 + 0.6 * qk_hash(n + 2.0)), qk_cover(qk_piece(stand, tile, vec2f(0.0016, 0.0006))));
      }
    }
  }
  if (fell >= 0.0) {
    // The chimney topples over the roof's right side in three pieces.
    for (var k = 0u; k < 3u; k++) {
      let n = f32(k);
      let piece = qk_fallen(vec2f(0.010, size.ridge / QK_METRES + 0.0022 * n), vec2f(0.026 + 0.007 * n, 0.012 + 0.012 * n), 0.0016, fell);
      color = mix(color, vec3f(0.27, 0.135, 0.09) * (0.8 + 0.3 * n), qk_cover(qk_piece(stand, piece, vec2f(0.0019, 0.0015))));
    }
    color = mix(color, vec3f(0.56, 0.45, 0.33), 0.85 * qk_puff(stand, vec2f(0.034, 0.0), fell - 0.55, 0.026));
    color = mix(color, vec3f(0.44, 0.33, 0.26), 0.7 * qk_puff(stand, vec2f(0.012, 0.036), fell, 0.010));
  }
  return color;
}

// A block of flats of 12 storeys and 35 m: concrete slabs, bands of windows, balconies, a lift room on its roof.
const QK_STOREYS = 12.0;
fn qk_tower(at: vec2f, x: f32, under: vec3f) -> vec3f {
  let h = 0.142;
  var p = qk_stand(at, x);
  // A frame of stiff floors: each storey stays level and stands a little aside from the one below.
  let storey = (h - 0.012) / QK_STOREYS;
  let level = clamp(floor((p.y - 0.010) / storey) + 1.0, 0.0, QK_STOREYS + 1.0);
  p.x -= QK_LEAN * qk_sway(1u, x, 0.017) * level / QK_STOREYS;
  let force = qk_felt(0u, x, GROUND_TOWER);
  let broke = qk_broken(x, GROUND_TOWER);
  let m = p * QK_METRES;
  let dot_ = qk_metre();
  var color = under;
  if (abs(m.x) < 9.5 && m.y < 45.0) {
    let high = h * QK_METRES;
    let grain = country_octaves(m * vec2f(0.5, 0.22));
    let concrete = vec3f(0.46, 0.43, 0.38) * (0.72 + 0.5 * grain);
    var what = stand_over(stand_none(), vec3f(0.25), vec2f(-0.3, 0.0), 0.0, country_cover(country_box(m - vec2f(2.2, high + 3.0), vec2f(0.05, 3.0)), dot_));
    what = stand_over(what, concrete * 0.85, vec2f(0.0), 0.0, country_cover(country_box(m - vec2f(-0.6, high + 1.1), vec2f(2.6, 1.4)), dot_));
    // The side that is turned away from the sun.
    what = stand_over(what, concrete * 0.9, vec2f(0.92, 0.0), 0.0, country_cover(country_box(m - vec2f(5.3, 0.5 * high), vec2f(1.0, 0.5 * high)), dot_));
    what = stand_over(what, concrete, vec2f(-0.06, 0.0), 0.0, country_cover(country_box(m - vec2f(-0.6, 0.5 * high), vec2f(4.9, 0.5 * high)), dot_));
    let i = vec2f(floor((m.x + 5.1) / 2.25), floor((p.y - 0.010) / storey));
    var room = i + floor(vec2f(500.0 * x, 0.0));
    let across = vec2f(m.x + 5.1 - 2.25 * (i.x + 0.5), m.y - 2.5 - (i.y + 0.5) * storey * QK_METRES);
    var lit = false;
    var broken = false;
    if (i.x >= 0.0 && i.x < 4.0 && i.y >= 0.0 && i.y < QK_STOREYS) {
      let seed = country_hash(room + 13.0);
      // The lights flicker once glass breaks, and a very strong quake cuts the power.
      let dark = select(0.0, step(0.45, qk_noise(vec2f(broke * 13.0, 0.5))) * step(broke, 1.1), broke >= 0.0);
      lit = seed > 0.55 && dark < 0.5 && force < 0.95;
      broken = 0.72 * force * sqrt(country_hash(room + 3.0)) > GROUND_BREAKS.y;
      what = stand_over(what, vec3f(0.3), vec2f(0.0), 1.0, country_cover(country_box(across - vec2f(0.0, 0.15), vec2f(0.86, 0.72)), dot_));
      what = stand_over(what, vec3f(0.55, 0.53, 0.49), vec2f(0.0), 0.0, country_cover(abs(across.x + 0.2) - 0.035, dot_) * country_cover(abs(across.y - 0.15) - 0.72, dot_));
      // Two of the four have a balcony.
      if (i.x == 1.0 || i.x == 2.0) {
        what = stand_over(what, concrete * 0.55, vec2f(0.0, -0.6), 0.0, country_cover(country_box(across - vec2f(0.0, -1.34), vec2f(1.12, 0.12)), dot_));
        what = stand_over(what, vec3f(0.30, 0.17, 0.11) * (0.8 + 0.3 * grain), vec2f(-0.1, 0.1), 0.0, country_cover(country_box(across - vec2f(0.0, -0.78), vec2f(1.06, 0.46)), dot_));
      } else {
        what = stand_over(what, concrete * 0.7, vec2f(0.0), 0.0, country_cover(country_box(across - vec2f(0.0, -1.34), vec2f(1.12, 0.05)), dot_));
      }
    }
    let door = country_box(m - vec2f(-0.6, 1.25), vec2f(1.5, 1.2));
    what = stand_over(what, vec3f(0.3), vec2f(0.0), 1.0, country_cover(door, dot_));
    lit = lit || (door < 0.0 && force < 0.95);
    what = stand_over(what, concrete * 1.1, vec2f(0.0, 0.5), 0.0, country_cover(country_box(m - vec2f(-0.6, 2.75), vec2f(2.1, 0.12)), dot_));
    what.cover *= smoothstep(-dot_, dot_, m.y);
    color = mix(color, qk_windows(what, room, across / QK_METRES, vec2f(0.86, 0.72) / QK_METRES, lit, broken), what.cover);
    // Cracks where the lower floors carry the most.
    let grown = smoothstep(0.30, 1.1, force);
    if (grown > 0.0 && p.y < 0.05 && abs(m.x + 0.6) < 4.9) {
      let crack = min(qk_crack(p, vec2f(-0.0218, 0.004), vec2f(0.55, 0.835), 0.045, grown), qk_crack(p, vec2f(0.0170, 0.012), vec2f(-0.6, 0.8), 0.036, grown));
      color = mix(color, vec3f(0.04, 0.036, 0.034), qk_cover(crack - 0.0002));
    }
  }
  // Glass falls past the front.
  if (broke >= 0.0 && broke < 2.6) {
    for (var k = 0u; k < 9u; k++) {
      let n = f32(k);
      let since = broke - 0.14 * n;
      let way = select(-1.0, 1.0, k % 2u == 0u);
      if (since > 0.0 && since < 1.3) {
        let piece = qk_fallen(vec2f(way * (0.006 + 0.016 * qk_hash(n)), 0.03 + 0.1 * qk_hash(n + 5.0)), vec2f(way * 0.008, 0.0), 0.0, since);
        color = mix(color, vec3f(0.80, 0.78, 0.74), 0.9 * qk_cover(qk_piece(qk_stand(at, x), piece, vec2f(0.0009, 0.0005))));
      }
    }
  }
  return color;
}

// The river's bed where the cut crosses it, and a road bridge of 29 m over it.
fn qk_river(at: vec2f, under: vec3f) -> vec3f {
  let a = 0.402;
  let b = 0.518;
  let move_a = qk_level(a);
  let move_b = qk_level(b);
  var color = under;
  let t = clamp((at.x - a) / (b - a), 0.0, 1.0);
  let shift = mix(move_a, move_b, t);
  // The banks run back from the cut on both sides; the river's surface tips with them.
  let bank = abs(at.x - 0.46 - 0.002);
  if (at.y > QK_PLAIN && bank < 0.075) {
    let grass = vec3f(0.095, 0.115, 0.042) * (0.5 + 0.8 * country_octaves(at * vec2f(260.0, 520.0)));
    color = grass * (QK_AIR + QK_SUNLIGHT * select(0.12, 0.62, at.x > 0.46));
  }
  let level = 0.2505 + 0.5 * mix(move_a.y, move_b.y, t);
  let far = level - 0.0085;
  let ripple = country_octaves(vec2f(at.x * 160.0, (at.y - far) * 1900.0));
  let water = mix(vec3f(0.060, 0.080, 0.090), 0.95 * qk_haze(at.x + 0.2), 0.35 + 0.5 * ripple);
  color = mix(color, water, qk_cover(far - at.y) * smoothstep(0.034, 0.032, bank - 0.4 * (at.y - far)));
  // The stiff deck rides on both banks and bounces on its bearings; its piers stand in the water.
  let swing = 0.6 * qk_sway(3u, 0.46, 0.004);
  let deck = mix(town_surface(a), town_surface(b), t) - 0.0030 + shift.y + swing;
  let m = vec2f(at.x - 0.46 - shift.x, deck - at.y) * QK_METRES;
  let dot_ = qk_metre();
  let stone = vec3f(0.40, 0.36, 0.30) * (0.7 + 0.5 * country_octaves(m * vec2f(1.7, 3.4)));
  var bridge = stand_over(stand_none(), stone * 0.8, vec2f(clamp((abs(m.x) - 5.2) * 1.2, -0.7, 0.7) * sign(m.x), 0.0), 0.0, country_cover(country_box(vec2f(abs(m.x) - 5.2, m.y + 4.0), vec2f(0.55 + 0.05 * abs(m.y), 3.6)), dot_));
  // Girders that get deeper over the piers, the road's edge, and a railing.
  let deep = 0.55 + 0.75 * exp(-pow((abs(m.x) - 5.2) / 2.6, 2.0));
  bridge = stand_over(bridge, vec3f(0.095, 0.125, 0.115), vec2f(0.0, -0.1), 0.0, country_cover(country_box(vec2f(m.x, m.y + 0.25 + 0.5 * deep), vec2f(14.6, 0.5 * deep)), dot_));
  bridge = stand_over(bridge, stone * 1.15, vec2f(0.0, 0.3), 0.0, country_cover(country_box(m, vec2f(15.2, 0.26)), dot_));
  let post = abs(fract(m.x / 1.5) - 0.5) * 1.5;
  let rail = min(country_box(vec2f(m.x, m.y - 1.25), vec2f(15.0, 0.05)), country_box(vec2f(post, m.y - 0.7), vec2f(0.04, 0.6)) + step(15.0, abs(m.x)));
  bridge = stand_over(bridge, vec3f(0.16, 0.19, 0.18), vec2f(-0.2, 0.3), 0.0, 0.85 * country_cover(rail, dot_));
  return qk_put(color, bridge);
}

// The first arrival at a station, by the time along the straight way through the ground.
fn qk_travel(station: vec2f) -> vec2f {
  let origin = view.quake[2].xy;
  let way = station - origin;
  var time = vec2f(0.0);
  for (var k = 0; k < 24; k++) {
    let at = origin + way * (f32(k) + 0.5) / 24.0;
    let material = town_material(vec2f(at.x, max(at.y, town_surface(at.x) + 0.001)), view.quake[0].z);
    time += 1.0 / (material.xy * view.quake[3].xy);
  }
  return time * length(way) / 24.0;
}

fn qk_letter(p: vec2f, shear: bool) -> f32 {
  if (!shear) {
    // P: a stem with a bowl.
    let bowl = abs(length(max(vec2f(p.x - 0.05, 0.0), vec2f(0.0)) + vec2f(0.0, p.y - 0.22)) - 0.26);
    return min(qk_line(p, vec2f(-0.22, -0.5), vec2f(-0.22, 0.48)),
      select(min(qk_line(p, vec2f(-0.22, 0.48), vec2f(0.05, 0.48)), qk_line(p, vec2f(-0.22, -0.04), vec2f(0.05, -0.04))), bowl, p.x > 0.05));
  }
  // S: two arcs turned against each other.
  let q = select(p, -p, p.y < 0.0) - vec2f(0.0, 0.245);
  let angle = atan2(q.y, q.x);
  if (angle > 0.35 || angle < -1.5708) {
    return abs(length(q) - 0.25);
  }
  return min(length(q - 0.25 * vec2f(cos(0.35), sin(0.35))), length(q - vec2f(0.0, -0.25)));
}

const QK_PAPER = vec4f(0.5, 0.077, 0.150, 0.036); // centre and half size
const QK_SPAN = 6.0; // seconds on the paper

// The station: a small hut with a panel for its power, and the instrument on the ground in it.
fn qk_station(at: vec2f, x: f32, under: vec3f) -> vec3f {
  let m = qk_stand(at, x) * QK_METRES;
  let dot_ = qk_metre();
  var hut = stand_over(stand_none(), vec3f(0.42, 0.44, 0.41) * (0.85 + 0.15 * step(0.2, fract(m.x / 0.34))), vec2f(0.0), 0.0, country_cover(country_box(m - vec2f(0.0, 1.15), vec2f(1.45, 1.15)), dot_));
  hut = stand_over(hut, vec3f(0.12, 0.15, 0.14), vec2f(0.0), 0.0, country_cover(country_box(m - vec2f(0.45, 0.95), vec2f(0.42, 0.9)), dot_));
  hut = stand_over(hut, vec3f(0.20), vec2f(-0.3, 0.7), 0.0, country_cover(country_box(m - vec2f(0.0, 2.38), vec2f(1.7, 0.10)), dot_));
  hut = stand_over(hut, vec3f(0.35), vec2f(-0.3, 0.0), 0.0, country_cover(country_box(m - vec2f(1.1, 3.4), vec2f(0.05, 1.0)), dot_));
  hut = stand_over(hut, vec3f(0.045, 0.065, 0.12), vec2f(-0.5, 0.6), 0.0, country_cover(country_box(vec2f(m.x - 1.0 + 0.45 * (m.y - 4.2), m.y - 4.2), vec2f(0.09, 0.62)), dot_));
  hut.cover *= smoothstep(-dot_, dot_, m.y);
  return qk_put(under, hut);
}

fn qk_seismogram(at: vec2f, x: f32, under: vec3f) -> vec3f {
  var color = under;
  let paper = at - QK_PAPER.xy;
  let frame = qk_box(paper - vec2f(0.0, 0.001), QK_PAPER.zw, 0.0015);
  if (frame > 0.012) {
    return color;
  }
  color *= 1.0 - 0.42 * exp(-max(frame, 0.0) / 0.0035);
  let inside = qk_box(paper, QK_PAPER.zw, 0.0015);
  if (inside > qk_px) {
    return color;
  }
  // Newest at the right, under the pens; the paper's time lines move with it.
  let age = (QK_PAPER.x + QK_PAPER.z - 0.006 - at.x) / (2.0 * QK_PAPER.z - 0.006) * QK_SPAN;
  let per_second = (2.0 * QK_PAPER.z - 0.006) / QK_SPAN;
  let now = f32(qk_count()) * view.quake[3].z;
  var sheet = vec3f(0.80, 0.78, 0.71);
  let tick = abs(fract(now - age + 0.5) - 0.5) * per_second;
  sheet = mix(sheet, vec3f(0.52, 0.50, 0.45), 0.6 * qk_cover(tick - 0.0002));
  let middle = 0.45 * QK_PAPER.w;
  let column = x * view.quake[3].w - 0.5;
  if (age >= 0.0) {
    let step = max(qk_px / per_second, 0.4 * qk_row());
    let newer = qk_record(column, max(age - step, 0.0));
    let older = qk_record(column, age + step);
    let here = qk_record(column, age);
    let scale = 0.0105 / max(abs(view.quake[2].z) * QK_PEN * view.quake[3].x, 1e-6);
    // Upper pen: up and down. Lower pen: from side to side.
    for (var k = 0; k < 2; k++) {
      let c = 1 - k;
      let y = paper.y - select(middle, -middle, k == 0);
      let trace = scale * vec3f(newer[c], here[c], older[c]);
      let level = trace / sqrt(1.0 + trace * trace / 0.00022);
      let rise = (level.x - level.z) / (2.0 * step * per_second);
      let gap = abs(y - level.y) / sqrt(1.0 + rise * rise);
      sheet = mix(sheet, vec3f(0.035, 0.035, 0.05), qk_cover(gap - 0.00055));
    }
    // Flags where the P and the S wave of the latest quake come in.
    let since = qk_since();
    // No wave is faster than in rock, so older paper than that has no flag.
    let station = vec2f(x, town_surface(x));
    let soonest = distance(station, view.quake[2].xy) / view.quake[3].x;
    var arrival = vec2f(1e6);
    if (since - soonest > age - 0.02 / per_second) {
      arrival = qk_travel(station);
    }
    for (var k = 0; k < 2; k++) {
      let ago = since - arrival[k];
      if (since < 0.0 || ago < 0.0 || ago > QK_SPAN) {
        continue;
      }
      let q = vec2f((ago - age) * per_second, paper.y);
      let tint = select(vec3f(0.62, 0.30, 0.01), vec3f(0.01, 0.27, 0.56), k == 0);
      sheet = mix(sheet, tint, qk_cover(abs(q.x) - 0.0006));
      let flag = q + vec2f(0.0060, QK_PAPER.w - 0.0070);
      sheet = mix(sheet, tint, qk_cover(qk_box(flag, vec2f(0.0060, 0.0062), 0.001)));
      sheet = mix(sheet, vec3f(1.0), qk_cover((qk_letter(vec2f(flag.x, -flag.y) / 0.0085, k == 1) - 0.085) * 0.0085));
    }
  }
  return mix(color, sheet, qk_cover(inside));
}

// ---- The whole Earth ----

const QK_HALO = vec2f(1.045, 1.30); // the record's ring, in Earth radii
const QK_HALO_SPAN = 6.0; // seconds across it

fn qk_space(at: vec2f) -> vec3f {
  let star_at = at * 95.0;
  let i = floor(star_at);
  let seed = fract(sin(dot(i, vec2f(41.3, 289.1))) * 43758.5);
  let centre = 0.5 + 0.3 * (vec2f(fract(seed * 91.7), fract(seed * 47.3)) - 0.5);
  let star = step(0.90, seed) * exp(-length(star_at - i - centre) * 30.0) * (0.3 + 4.0 * (seed - 0.9));
  return vec3f(0.0045, 0.0065, 0.014) + vec3f(0.8, 0.88, 1.0) * star;
}

fn qk_magma(rest: vec2f, x: f32) -> vec3f {
  let d = rest - EARTH_CENTRE;
  let n = qk_noise(d * 26.0 + 9.0) * 0.6 + qk_noise(d * 61.0) * 0.4;
  if (x < EARTH_INNER_CORE) {
    return mix(vec3f(1.0, 0.86, 0.50), vec3f(1.0, 0.70, 0.27), smoothstep(0.0, EARTH_INNER_CORE, x)) * (0.92 + 0.12 * n);
  }
  if (x < EARTH_CORE) {
    let t = (x - EARTH_INNER_CORE) / (EARTH_CORE - EARTH_INNER_CORE);
    // Streaks of the flowing metal.
    let flow = qk_noise(d / length(d) * 2.5 + 1.5 * qk_noise(d * 12.0) + x * vec2f(23.0, 19.0));
    return mix(vec3f(0.95, 0.36, 0.055), vec3f(0.66, 0.145, 0.022), t) * (0.72 + 0.5 * flow);
  }
  if (x < EARTH_CRUST) {
    let t = (x - EARTH_CORE) / (EARTH_CRUST - EARTH_CORE);
    let deep = mix(vec3f(0.225, 0.034, 0.016), vec3f(0.070, 0.013, 0.014), pow(t, 0.7));
    return deep * (0.72 + 0.6 * n);
  }
  return vec3f(0.13, 0.085, 0.055) * (0.8 + 0.4 * n);
}

fn qk_earth(at: vec2f, look: vec3f) -> vec3f {
  let rest = at - qk_shift(EARTH_CENTRE + (at - EARTH_CENTRE) * min(1.0, 0.985 * EARTH_RADIUS / max(distance(at, EARTH_CENTRE), 1e-4)));
  let d = at - EARTH_CENTRE;
  let x = length(d) / EARTH_RADIUS;
  let angle = atan2(d.x, -d.y);
  let r = distance(rest, EARTH_CENTRE) / EARTH_RADIUS;
  let ball = qk_cover((r - 1.0) * EARTH_RADIUS);
  var color = qk_space(at);
  if (ball < 1.0) {
    // A breath of air, then the ring of records: what each part of the surface felt, newest at the ground.
    color += vec3f(0.10, 0.28, 0.52) * exp(-max(x - 1.0, 0.0) * 55.0);
    let out = (x - QK_HALO.x) / (QK_HALO.y - QK_HALO.x);
    if (out > -0.01 && out < 1.01) {
      let columns = qk_nodes().x;
      let column = fract(angle / 6.2831853 + 1.0) * columns - 0.5;
      let felt = qk_record(column, clamp(out, 0.0, 1.0) * QK_HALO_SPAN);
      let gain = 1.0 / max(abs(view.quake[2].z), 1e-6);
      let p = qk_strong(QK_HALO_P * gain * abs(felt.x));
      let s = qk_strong(QK_HALO_S * gain * abs(felt.y));
      let wave = mix(QK_P, QK_S, smoothstep(0.3, 0.7, s / max(p + s, 1e-5)));
      var ring = mix(vec3f(0.012, 0.017, 0.030), wave, max(p, s));
      ring *= 1.0 - 0.35 * out;
      color = mix(color, ring, qk_cover(max((x - QK_HALO.y), (QK_HALO.x - x)) * EARTH_RADIUS));
    }
  }
  if (ball > 0.0) {
    var inside = look;
    if (view.quake[0].w > 0.5) {
      let deep = min(1.0, 0.990 / max(r, 1e-4));
      let still = EARTH_CENTRE + (rest - EARTH_CENTRE) * deep;
      let material = earth_material(min(r, 0.99)) / vec4f(13.7166, 7.2647, 5.0, 1.0);
      inside = qk_shown(qk_magma(rest, r), still, material);
    }
    let edge = min(abs(r - EARTH_CORE), abs(r - EARTH_INNER_CORE)) * EARTH_RADIUS;
    inside = mix(inside, vec3f(1.0, 0.66, 0.28), 0.55 * qk_cover(edge - 0.0006) + 0.12 * exp(-edge * 160.0));
    // Seas and land on the skin of the crust.
    let land = smoothstep(0.46, 0.54, qk_noise(vec2f(cos(angle), sin(angle)) * 3.1 + 5.0));
    let skin = mix(vec3f(0.035, 0.17, 0.36), vec3f(0.10, 0.23, 0.065), land);
    inside = mix(inside, skin, qk_cover((0.9925 - r) * EARTH_RADIUS));
    color = mix(color, inside, ball);
  }
  return qk_origin(at, color);
}
