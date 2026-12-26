// Elastic waves in 2D (P-SV) on a staggered velocity-stress grid, second order in space and time (Virieux, Geophysics 51,
// 889, 1986): ρ v_t = ∇·σ, σ_t = λ (∇·v) I + μ (∇v + ∇vᵀ). Node (i, j) holds vx at its east face (i+½, j), vy at its
// north face (i, j+½) (north is +j, which draws down), σxx and σyy at the node and σxy at the north-east corner
// (i+½, j+½). State per node, interleaved: vx, vy, σxx, σyy, σxy. The medium planes are the P speed, the S speed and the
// density at the nodes (0 where unset, else the value + 1 so a region's S speed of 0 stays distinct from the ambient);
// λ = ρ(vp² − 2vs²) and μ = ρ vs² are formed at the nodes, with the arithmetic mean of ρ at the velocity points and the
// harmonic mean of μ at the corners (0 beside a liquid, so shear never crosses it). The S speed is held under vp/√2
// (λ ≥ 0).
// A slice is two passes over the three rotating levels: `elastic_velocity` reads `current` and writes the new velocity and
// a copy of the old stress to `third`; `elastic_stress` then updates the stress there in place from the new velocity.
// Open edges: the top row of the extent is a free surface by stress imaging (Levander, Geophysics 53, 1425, 1988): σyy = 0
// there, σxy imaged antisymmetrically across it, and σxx steps with the plane-stress modulus 4μ(λ+μ)/(λ+2μ), which
// follows from σyy = 0. The rows above it are vacuum, held at 0. The other edges absorb in the band: every field is
// scaled by e^(−γ dt) with γ = bandRate · depth², which keeps the impedance, so the band reflects little at any angle.
// The earthquake scenes take their ground from quake-ground.wgsl instead of the ambient medium: its layers, a shaped
// surface with vacuum (all moduli and the density 0) above it, and losses that calm
// the ground: a plain one, and a Kelvin-Voigt viscosity (stress C(strain + τ·strain rate)), which takes short waves
// faster, so the ripples that a stepped boundary scatters fade while the fronts stay. With the means above, a
// vacuum node is a free surface of any shape (Zeng et al., Geophysics 77, T1, 2012).
// Composed after grid-common.wgsl, which wants grid_value and grid_wall (no wall nodes here), and quake-ground.wgsl.

struct Elastic {
  shape: GridShape,
  a: vec4f, // dt/h (the stress and velocity steps per cell), the band's rate at its outer nodes, dt, the source's share of fault slip
  b: vec4f, // the ambient P speed, S speed and density; the Restart source's strength in ambient P moduli
  fill: u32, // init entry only: 1 fills resampled-in nodes (rest), 0 is a first run
  cx: f32, // the Restart source's centre in cells of the extent
  cy: f32,
  width: f32, // its σ in cells
  dip: f32, // the fault's angle to the horizontal
  ground: u32, // the ground's kind (quake-ground.wgsl)
  softDepth: f32, // how deep the town's soft ground reaches
  period: f32, // slices from one quake of the bound origin to the next, 0 for a single one, -1 without an origin
  viscosity: f32, // the ground's viscous time in slices, for rock as fast as the ambient
  rupture: f32, // how far the bound origin's slip runs along the fault, in GROUND_RUPTURE; 0 for one break at the origin
}
// A source per item: centre in cells, strength, σ in cells.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> elastic: Elastic;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
// Planes 0 and 1: the ground's displacement, which settles back within EL_SETTLE seconds as on a seismograph. Planes 2 and
// 3: the instruments (quake-ground.wgsl).
@group(0) @binding(6) var<storage, read_write> motion: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

const EL_X = vec2i(1, 0);
const EL_Y = vec2i(0, 1);
const EL_VX = 0u;
const EL_VY = 1u;
const EL_SXX = 2u;
const EL_SYY = 3u;
const EL_SXY = 4u;
const EL_SETTLE = 1.6;

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return false;
}

fn el_outside(id: vec3u) -> bool {
  return any(id.xy >= elastic.shape.nodes);
}

fn el_node(p: vec2i, c: u32) -> u32 {
  return grid_index(elastic.shape, p) * 5u + c;
}

// The medium plane k at p, the ambient value where the plane is unset.
fn el_plane(p: vec2i, k: u32, ambient: f32) -> f32 {
  let m = medium[k * elastic.shape.nodes.x * elastic.shape.nodes.y + grid_index(elastic.shape, p)];
  return select(ambient, m - 1.0, m != 0.0);
}

fn el_at(p: vec2i) -> vec2f {
  return (vec2f(p - vec2i(i32(elastic.shape.band))) + 0.5) * elastic.a.z / elastic.a.x;
}

// The P speed, S speed, density and loss at p; all 0 above the ground.
fn el_material(p: vec2i) -> vec4f {
  let ground = ground_material(elastic.ground, el_at(p), elastic.softDepth, elastic.b.xyz);
  if (ground.x <= 0.0) {
    return vec4f(0.0);
  }
  let vp = el_plane(p, 0u, ground.x);
  return vec4f(vp, min(el_plane(p, 1u, ground.y), 0.70710678 * vp), max(el_plane(p, 2u, ground.z), 1e-3), ground.w);
}

fn el_mu(m: vec4f) -> f32 {
  return m.z * m.y * m.y;
}

// μ at the corner north-east of p: the harmonic mean of the four nodes around it, 0 when one is a liquid or vacuum.
fn el_mu_corner(p: vec2i, a: f32) -> f32 {
  let b = el_mu(el_material(p + EL_X));
  let c = el_mu(el_material(p + EL_Y));
  let d = el_mu(el_material(p + EL_X + EL_Y));
  if (min(min(a, b), min(c, d)) <= 0.0) {
    return 0.0;
  }
  return 4.0 / (1.0 / a + 1.0 / b + 1.0 / c + 1.0 / d);
}

fn el_keep(p: vec2i, loss: f32) -> f32 {
  let depth = grid_band_depth(elastic.shape, p);
  return exp(-(elastic.a.y * depth * depth + loss) * elastic.a.z);
}

// A node of motion plane `plane`.
fn el_motion(plane: u32, p: vec2u) -> u32 {
  return (plane * elastic.shape.nodes.y + p.y) * elastic.shape.nodes.x + p.x;
}

// Whole slices since Restart, counted by the velocity pass.
fn el_count() -> u32 {
  return u32(motion[el_motion(2u, vec2u(0u, GROUND_ROWS - 1u))]);
}

fn el_check(x: f32) {
  if (grid_runaway(x)) {
    atomicOr(&status, 1u);
  }
}

@compute @workgroup_size(8, 8)
fn elastic_velocity(@builtin(global_invocation_id) id: vec3u) {
  if (el_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let at = el_node(p, 0u);
  let band = i32(elastic.shape.band);
  if (p.y < band) {
    for (var c = 0u; c < 5u; c++) {
      third[at + c] = 0.0;
    }
    el_advance_count(id.xy);
    return;
  }
  let top = p.y == band;
  let sxyHere = current[at + EL_SXY];
  // The corner south of the surface row is its image.
  let sxySouth = select(current[el_node(p - EL_Y, EL_SXY)], -sxyHere, top);
  let here = el_material(p);
  let rhoX = 0.5 * (here.z + el_material(p + EL_X).z);
  let rhoY = 0.5 * (here.z + el_material(p + EL_Y).z);
  let dvx = select(0.0, elastic.a.x / rhoX, rhoX > 0.0) * (current[el_node(p + EL_X, EL_SXX)] - current[at + EL_SXX] + sxyHere - sxySouth);
  let dvy = select(0.0, elastic.a.x / rhoY, rhoY > 0.0) *
    (sxyHere - current[el_node(p - EL_X, EL_SXY)] + current[el_node(p + EL_Y, EL_SYY)] - current[at + EL_SYY]);
  let keep = el_keep(p, here.w);
  let vx = keep * (current[at + EL_VX] + dvx);
  let vy = keep * (current[at + EL_VY] + dvy);
  third[at + EL_VX] = vx;
  third[at + EL_VY] = vy;
  third[at + EL_SXX] = current[at + EL_SXX];
  third[at + EL_SYY] = current[at + EL_SYY];
  third[at + EL_SXY] = sxyHere;
  let settle = exp(-elastic.a.z / EL_SETTLE);
  let x = el_motion(0u, id.xy);
  let y = el_motion(1u, id.xy);
  motion[x] = settle * (motion[x] + elastic.a.z * vx);
  motion[y] = settle * (motion[y] + elastic.a.z * vy);
  el_advance_count(id.xy);
  el_check(vx);
  el_check(vy);
}

fn el_advance_count(id: vec2u) {
  if (all(id == vec2u(0u, GROUND_ROWS - 1u))) {
    motion[el_motion(2u, id)] += 1.0;
  }
}

@compute @workgroup_size(8, 8)
fn elastic_stress(@builtin(global_invocation_id) id: vec3u) {
  if (el_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let at = el_node(p, 0u);
  let band = i32(elastic.shape.band);
  el_instruments(id.xy);
  if (p.y < band) {
    return;
  }
  let top = p.y == band;
  let here = el_material(p);
  if (here.x <= 0.0) {
    third[at + EL_SXX] = 0.0;
    third[at + EL_SYY] = 0.0;
    third[at + EL_SXY] = 0.0;
    return;
  }
  let mu = el_mu(here);
  let modulus = here.z * here.x * here.x;
  let lambda = modulus - 2.0 * mu;
  // The strain step, and with viscosity the change of the strain rate; the stresses held include their viscous part.
  var strain = vec3f(
    third[at + EL_VX] - third[el_node(p - EL_X, EL_VX)],
    third[at + EL_VY] - third[el_node(p - EL_Y, EL_VY)],
    third[el_node(p + EL_Y, EL_VX)] - third[at + EL_VX] + third[el_node(p + EL_X, EL_VY)] - third[at + EL_VY],
  );
  if (elastic.viscosity > 0.0) {
    let before = vec3f(
      current[at + EL_VX] - current[el_node(p - EL_X, EL_VX)],
      current[at + EL_VY] - current[el_node(p - EL_Y, EL_VY)],
      current[el_node(p + EL_Y, EL_VX)] - current[at + EL_VX] + current[el_node(p + EL_X, EL_VY)] - current[at + EL_VY],
    );
    // The Earth's stepped layers scatter the most where waves are slow, so its viscous time grows there. Soft ground below
    // a town has a shorter one: more would take away the stronger shaking it is known for.
    let ratio = elastic.b.x / here.x;
    let slow = select(1.0 / ratio, ratio * ratio, elastic.ground == GROUND_EARTH);
    strain += elastic.viscosity * slow * (strain - before);
  }
  let dxvx = strain.x;
  let dyvy = strain.y;
  let shear = strain.z;
  let keep = el_keep(p, here.w);
  var sxx: f32;
  var syy = 0.0;
  if (top) {
    sxx = third[at + EL_SXX] + elastic.a.x * 4.0 * mu * (lambda + mu) / modulus * dxvx;
  } else {
    sxx = third[at + EL_SXX] + elastic.a.x * (modulus * dxvx + lambda * dyvy);
    syy = third[at + EL_SYY] + elastic.a.x * (lambda * dxvx + modulus * dyvy);
  }
  // A liquid carries no shear stress and only a pressure (0 on its surface): a stress state it cannot hold would stay and
  // push it for ever.
  if (mu <= 0.0) {
    let pressure = select(0.5 * (sxx + syy), 0.0, top);
    sxx = pressure;
    syy = pressure;
  }
  let muCorner = el_mu_corner(p, mu);
  let sxy = select(0.0, third[at + EL_SXY] + elastic.a.x * muCorner * shear, muCorner > 0.0);
  let quake = el_quake(p, muCorner > 0.0);
  third[at + EL_SXX] = keep * sxx + quake.x;
  third[at + EL_SYY] = keep * syy + quake.y;
  third[at + EL_SXY] = keep * sxy + quake.z;
  el_check(sxx);
  el_check(syy);
  el_check(sxy);
}

// The stresses of a source at node p, its σxy at the corner half a cell on: a push of g in all directions, a slip along
// the fault, or a mix. `reach` holds the Gaussian at the node and at the corner. Vacuum takes none.
fn el_stress(p: vec2i, reach: vec2f, strength: f32, dip: f32) -> vec3f {
  let band = i32(elastic.shape.band);
  if (p.y < band || el_material(p).x <= 0.0) {
    return vec3f(0.0);
  }
  let amplitude = strength * elastic.b.z * elastic.b.x * elastic.b.x;
  let slip = clamp(elastic.a.w, 0.0, 1.0);
  let push = (1.0 - slip) * reach.x;
  let pull = slip * sin(2.0 * dip) * reach.x;
  // σyy stays 0 on the flat surface.
  return amplitude * vec3f(push - pull, select(push + pull, 0.0, p.y == band), slip * cos(2.0 * dip) * reach.y);
}

fn el_source(p: vec2u, centre: vec2f, width: f32, strength: f32) -> vec3f {
  let d = vec2f(p) - centre;
  let c = d + 0.5;
  return el_stress(vec2i(p), exp(-vec2f(dot(d, d), dot(c, c)) / (2.0 * width * width)), strength, elastic.dip);
}

// Slices since the latest quake began, negative before the first; -1 without a bound origin.
fn el_since() -> i32 {
  let count = i32(el_count()) - i32(GROUND_DELAY);
  let period = i32(max(elastic.period, 0.0));
  return select(-1, select(count, count % max(period, 1), period > 0 && count > 0), elastic.period >= 0.0);
}

// The stress that the quake adds in this slice.
fn el_quake(p: vec2i, sheared: bool) -> vec3f {
  let since = el_since();
  if (elastic.rupture <= 0.0) {
    if (since == 0) {
      return el_break(p, vec3f(0.0, 0.0, 1.0), sheared);
    }
    return vec3f(0.0);
  }
  var sum = vec3f(0.0);
  for (var k = 0u; k < 6u; k++) {
    let piece = GROUND_RUPTURE[k] * vec3f(elastic.rupture, elastic.rupture, 1.0);
    if (since == i32(piece.y / elastic.a.z)) {
      sum += el_break(p, piece, sheared);
    }
  }
  return sum;
}

// One break of the fault. The way from the origin follows from the squares of the distances to it.
fn el_break(p: vec2i, slip: vec3f, sheared: bool) -> vec3f {
  let size = elastic.a.x / elastic.a.z;
  let far = el_far(p);
  if (far > 6.0 * elastic.width + GROUND_RUPTURE_REACH * elastic.rupture * size) {
    return vec3f(0.0);
  }
  // On the round Earth the fault keeps its angle to the ground there.
  var dip = elastic.dip;
  if (elastic.ground == GROUND_EARTH) {
    let up = el_at(p) - EARTH_CENTRE;
    dip += atan2(up.x, -up.y);
  }
  let east = el_far(p + EL_X);
  let south = el_far(p + EL_Y);
  let way = 0.5 * (vec2f(east * east, south * south) - far * far - 1.0);
  let d = way - slip.x * size * vec2f(cos(dip), -sin(dip));
  let c = d + 0.5;
  let stress = el_stress(p, exp(-vec2f(dot(d, d), dot(c, c)) / (2.0 * elastic.width * elastic.width)), slip.z * elastic.b.w, dip);
  return vec3f(stress.xy, select(0.0, stress.z, sheared));
}

// The distance to the bound quake origin in cells; medium plane 3 holds it in world units plus 1.
fn el_far(p: vec2i) -> f32 {
  let far = medium[3u * elastic.shape.nodes.x * elastic.shape.nodes.y + grid_index(elastic.shape, p)];
  return select(1e6, (far - 1.0) * elastic.a.x / elastic.a.z, far > 0.0);
}

// One velocity component of the slice in progress, whole after the velocity pass.
fn el_new(p: vec2i, c: u32) -> f32 {
  return third[el_node(p, c)];
}

fn el_instruments(id: vec2u) {
  let band = elastic.shape.band;
  if (elastic.ground == 0u || id.x < band || id.x >= elastic.shape.nodes.x - band) {
    return;
  }
  let size = elastic.a.x / elastic.a.z;
  let column = f32(id.x - band) + 0.5;
  if (id.y < GROUND_KINDS && elastic.ground == GROUND_TOWN) {
    // q'' = -a - 2ζω q' - ω² q for the ground's acceleration a: sideways, or up and down for the bridge.
    let surface = vec2i(i32(id.x), i32(ceil(town_surface(column / size) * size)) + i32(band));
    let c = select(EL_VX, EL_VY, id.y == 3u);
    let push = el_new(surface, c) - current[el_node(surface, c)];
    let omega = 6.2831853 * GROUND_BUILDINGS[id.y].x;
    let q = el_motion(2u, id);
    let rate = el_motion(3u, id);
    motion[rate] += -push - elastic.a.z * omega * (2.0 * GROUND_BUILDINGS[id.y].y * motion[rate] + omega * motion[q]);
    motion[q] += elastic.a.z * motion[rate];
    return;
  }
  if (id.y >= GROUND_KINDS && id.y <= GROUND_WIDE && elastic.ground == GROUND_TOWN) {
    el_damage(id);
    return;
  }
  let count = el_count();
  let rows = ground_records(elastic.shape.nodes.y - 2u * band);
  if (count % GROUND_RECORD_EVERY != 0u || id.y != GROUND_ROWS + count / GROUND_RECORD_EVERY % rows) {
    return;
  }
  // The town records the motion sideways and up; the Earth the squeeze and the shear under each part of its round surface.
  var record = vec2f(0.0);
  if (elastic.ground == GROUND_TOWN) {
    let surface = vec2i(i32(id.x), i32(ceil(town_surface(column / size) * size)) + i32(band));
    record = vec2f(el_new(surface, EL_VX), el_new(surface, EL_VY));
  } else {
    let angle = 6.2831853 * column / f32(elastic.shape.nodes.x - 2u * band);
    let at = EARTH_CENTRE + 0.965 * EARTH_RADIUS * vec2f(sin(angle), -cos(angle));
    let p = vec2i(at * size) + i32(band);
    record = vec2f(
      el_new(p, EL_VX) - el_new(p - EL_X, EL_VX) + el_new(p, EL_VY) - el_new(p - EL_Y, EL_VY),
      el_new(p + EL_Y, EL_VX) - el_new(p, EL_VX) - el_new(p + EL_X, EL_VY) + el_new(p, EL_VY),
    ) * size;
  }
  motion[el_motion(2u, id)] = record.x;
  motion[el_motion(3u, id)] = record.y;
}

// What this column's buildings went through since the quake began, and how the ground moves as a whole under them.
fn el_damage(id: vec2u) {
  let first = el_motion(2u, id);
  let second = el_motion(3u, id);
  if (id.y == GROUND_LEVEL || id.y == GROUND_WIDE) {
    let step = select(2, 7, id.y == GROUND_WIDE);
    let band = i32(elastic.shape.band);
    let size = elastic.a.x / elastic.a.z;
    var sum = vec2f(0.0);
    for (var k = -16 * step; k <= 16 * step; k += step) {
      let x = clamp(i32(id.x) + k, band, i32(elastic.shape.nodes.x) - band - 1);
      let y = i32(ceil(town_surface((f32(x - band) + 0.5) / size) * size)) + band;
      let node = vec2u(vec2i(x, y));
      sum += vec2f(motion[el_motion(0u, node)], motion[el_motion(1u, node)]);
    }
    let level = sum / 33.0;
    motion[first] = level.x;
    motion[second] = level.y;
    return;
  }
  if (el_since() == 0) {
    motion[first] = 0.0;
    motion[second] = 0.0;
    return;
  }
  let kind = select(0u, 1u, id.y == GROUND_TOWER);
  let omega = 6.2831853 * GROUND_BUILDINGS[kind].x;
  let force = omega * omega * abs(motion[el_motion(2u, vec2u(id.x, kind))]);
  let limit = GROUND_BREAKS[select(kind, 2u, id.y == GROUND_TILES)];
  motion[first] = max(motion[first], force);
  if (motion[second] == 0.0 && force > limit) {
    motion[second] = f32(el_count());
  }
}

fn el_set_stress(at: u32, add: vec3f) {
  current[at + EL_SXX] += add.x;
  previous[at + EL_SXX] += add.x;
  third[at + EL_SXX] += add.x;
  current[at + EL_SYY] += add.y;
  previous[at + EL_SYY] += add.y;
  third[at + EL_SYY] += add.y;
  current[at + EL_SXY] += add.z;
  previous[at + EL_SXY] += add.z;
  third[at + EL_SXY] += add.z;
}

// The state at rest plus the Restart source, in every level; on a fill of resampled-in nodes and with a bound quake
// origin, rest.
@compute @workgroup_size(8, 8)
fn elastic_init(@builtin(global_invocation_id) id: vec3u) {
  if (el_outside(id)) {
    return;
  }
  let at = el_node(vec2i(id.xy), 0u);
  for (var c = 0u; c < 5u; c++) {
    current[at + c] = 0.0;
    previous[at + c] = 0.0;
    third[at + c] = 0.0;
  }
  if (elastic.fill == 0u && elastic.period < 0.0) {
    el_set_stress(
      at,
      el_source(id.xy, vec2f(elastic.cx, elastic.cy) + f32(elastic.shape.band), elastic.width, elastic.b.w),
    );
  }
}

// A source per item at rest, added to every level.
@compute @workgroup_size(8, 8)
fn elastic_poke(@builtin(global_invocation_id) id: vec3u) {
  if (el_outside(id)) {
    return;
  }
  var add = vec3f(0.0);
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    add += el_source(id.xy, item.xy, item.w, item.z);
  }
  let at = el_node(vec2i(id.xy), 0u);
  el_set_stress(at, add);
  el_check(current[at + EL_SXX]);
  el_check(current[at + EL_SXY]);
}

// The divergence of the velocity (P), the curl (S, positive counterclockwise as drawn) and the velocity at the extent's
// nodes, at word `offset` of the shared `gridOutputs`: the previous and current states mixed by the leftover slice
// fraction, so the picture lands on scene time one slice behind grid time. The surface row has no vacuum row to
// difference into: its divergence follows from σyy = 0 (∂vy/∂y = −λ/(λ+2μ) ∂vx/∂x), its curl takes the two corners below
// and its vy is the face's.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

fn el_velocity(p: vec2i, c: u32) -> f32 {
  let at = el_node(p, c);
  return mix(previous[at], current[at], output.blend);
}

// ∂vx/∂y − ∂vy/∂x at the corner north-east of p: the curl, counterclockwise as drawn (y down).
fn el_corner_curl(p: vec2i) -> f32 {
  return el_velocity(p + EL_Y, EL_VX) - el_velocity(p, EL_VX) - el_velocity(p + EL_X, EL_VY) + el_velocity(p, EL_VY);
}

@compute @workgroup_size(8, 8)
fn elastic_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = elastic.shape.nodes - vec2u(2u * elastic.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let p = vec2i(id.xy + vec2u(elastic.shape.band));
  let top = id.y == 0u;
  let rate = elastic.a.x / elastic.a.z;
  let here = el_material(p);
  let dxvx = el_velocity(p, EL_VX) - el_velocity(p - EL_X, EL_VX);
  var divergence = dxvx;
  var vy = el_velocity(p, EL_VY);
  var curl = el_corner_curl(p - EL_X) + el_corner_curl(p);
  if (top && here.x > 0.0) {
    let modulus = here.z * here.x * here.x;
    divergence *= 1.0 - (modulus - 2.0 * el_mu(here)) / modulus;
    curl *= 0.5;
  } else {
    let above = el_velocity(p - EL_Y, EL_VY);
    divergence += vy - above;
    vy = 0.5 * (vy + above);
    curl = 0.25 * (curl + el_corner_curl(p - EL_Y - EL_X) + el_corner_curl(p - EL_Y));
  }
  // Beside vacuum the corners hold no shear to read.
  if (elastic.ground != 0u && min(min(el_material(p - EL_X - EL_Y).x, el_material(p + EL_X + EL_Y).x),
    min(el_material(p + EL_X - EL_Y).x, el_material(p - EL_X + EL_Y).x)) <= 0.0) {
    curl = 0.0;
    divergence = 0.0;
  }
  let count = extent.x * extent.y;
  let node = id.y * extent.x + id.x;
  gridOutputs[output.offset + node] = divergence * rate;
  gridOutputs[output.offset + count + node] = curl * rate;
  gridOutputs[output.offset + 2u * count + 2u * node] = 0.5 * (el_velocity(p, EL_VX) + el_velocity(p - EL_X, EL_VX));
  gridOutputs[output.offset + 2u * count + 2u * node + 1u] = vy;
  let state = vec2u(p);
  gridOutputs[output.offset + 4u * count + 2u * node] = motion[el_motion(0u, state)];
  gridOutputs[output.offset + 4u * count + 2u * node + 1u] = motion[el_motion(1u, state)];
  let row = vec2u(select(state.x, 0u, id.x == 0u && id.y == GROUND_ROWS - 1u), id.y);
  gridOutputs[output.offset + 6u * count + node] = motion[el_motion(2u, row)];
  gridOutputs[output.offset + 7u * count + node] = motion[el_motion(3u, row)];
}
