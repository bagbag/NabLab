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
// Composed after grid-common.wgsl, which wants grid_value and grid_wall: no wall nodes here.

struct Elastic {
  shape: GridShape,
  a: vec4f, // dt/h (the stress and velocity steps per cell), the band's rate at its outer nodes, dt, 1 for a fault slip
  b: vec4f, // the ambient P speed, S speed and density; the Restart source's strength in ambient P moduli
  fill: u32, // init entry only: 1 fills resampled-in nodes (rest), 0 is a first run
  cx: f32, // the Restart source's centre in cells of the extent
  cy: f32,
  width: f32, // its σ in cells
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
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

const EL_X = vec2i(1, 0);
const EL_Y = vec2i(0, 1);
const EL_VX = 0u;
const EL_VY = 1u;
const EL_SXX = 2u;
const EL_SYY = 3u;
const EL_SXY = 4u;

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

fn el_rho(p: vec2i) -> f32 {
  return max(el_plane(p, 2u, elastic.b.z), 1e-3);
}

fn el_vp(p: vec2i) -> f32 {
  return el_plane(p, 0u, elastic.b.x);
}

fn el_vs(p: vec2i) -> f32 {
  return min(el_plane(p, 1u, elastic.b.y), 0.70710678 * el_vp(p));
}

fn el_mu(p: vec2i) -> f32 {
  let vs = el_vs(p);
  return el_rho(p) * vs * vs;
}

// μ at the corner north-east of p: the harmonic mean of the four nodes around it, 0 when one is a liquid.
fn el_mu_corner(p: vec2i) -> f32 {
  let a = el_mu(p);
  let b = el_mu(p + EL_X);
  let c = el_mu(p + EL_Y);
  let d = el_mu(p + EL_X + EL_Y);
  if (min(min(a, b), min(c, d)) <= 0.0) {
    return 0.0;
  }
  return 4.0 / (1.0 / a + 1.0 / b + 1.0 / c + 1.0 / d);
}

fn el_keep(p: vec2i) -> f32 {
  let depth = grid_band_depth(elastic.shape, p);
  return exp(-elastic.a.y * depth * depth * elastic.a.z);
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
    return;
  }
  let top = p.y == band;
  let sxyHere = current[at + EL_SXY];
  // The corner south of the surface row is its image.
  let sxySouth = select(current[el_node(p - EL_Y, EL_SXY)], -sxyHere, top);
  let rhoX = 0.5 * (el_rho(p) + el_rho(p + EL_X));
  let rhoY = 0.5 * (el_rho(p) + el_rho(p + EL_Y));
  let dvx = elastic.a.x / rhoX * (current[el_node(p + EL_X, EL_SXX)] - current[at + EL_SXX] + sxyHere - sxySouth);
  let dvy = elastic.a.x / rhoY *
    (sxyHere - current[el_node(p - EL_X, EL_SXY)] + current[el_node(p + EL_Y, EL_SYY)] - current[at + EL_SYY]);
  let keep = el_keep(p);
  let vx = keep * (current[at + EL_VX] + dvx);
  let vy = keep * (current[at + EL_VY] + dvy);
  third[at + EL_VX] = vx;
  third[at + EL_VY] = vy;
  third[at + EL_SXX] = current[at + EL_SXX];
  third[at + EL_SYY] = current[at + EL_SYY];
  third[at + EL_SXY] = sxyHere;
  el_check(vx);
  el_check(vy);
}

@compute @workgroup_size(8, 8)
fn elastic_stress(@builtin(global_invocation_id) id: vec3u) {
  if (el_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let at = el_node(p, 0u);
  let band = i32(elastic.shape.band);
  if (p.y < band) {
    return;
  }
  let top = p.y == band;
  let rho = el_rho(p);
  let vp = el_vp(p);
  let mu = el_mu(p);
  let modulus = rho * vp * vp;
  let lambda = modulus - 2.0 * mu;
  let dxvx = third[at + EL_VX] - third[el_node(p - EL_X, EL_VX)];
  let dyvy = third[at + EL_VY] - third[el_node(p - EL_Y, EL_VY)];
  let shear = third[el_node(p + EL_Y, EL_VX)] - third[at + EL_VX] + third[el_node(p + EL_X, EL_VY)] - third[at + EL_VY];
  let keep = el_keep(p);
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
  let muCorner = el_mu_corner(p);
  let sxy = select(0.0, third[at + EL_SXY] + elastic.a.x * muCorner * shear, muCorner > 0.0);
  third[at + EL_SXX] = keep * sxx;
  third[at + EL_SYY] = keep * syy;
  third[at + EL_SXY] = keep * sxy;
  el_check(sxx);
  el_check(syy);
  el_check(sxy);
}

// The stress a source of `strength` ambient P moduli adds at node p (its σxy at the corner, half a cell on): an isotropic
// stress in σxx and σyy, or a shear stress in σxy. Nothing in the vacuum, and σyy stays 0 on the surface.
fn el_source(p: vec2u, centre: vec2f, width: f32, strength: f32) -> vec3f {
  let band = elastic.shape.band;
  if (p.y < band) {
    return vec3f(0.0);
  }
  let amplitude = strength * elastic.b.z * elastic.b.x * elastic.b.x;
  let at = select(vec2f(p), vec2f(p) + 0.5, elastic.a.w > 0.5);
  let d = at - centre;
  let g = amplitude * exp(-dot(d, d) / (2.0 * width * width));
  if (elastic.a.w > 0.5) {
    return vec3f(0.0, 0.0, g);
  }
  return vec3f(g, select(g, 0.0, p.y == band), 0.0);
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

// The state at rest plus the Restart source, in every level; on a fill of resampled-in nodes, rest.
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
  if (elastic.fill == 0u) {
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
  let dxvx = el_velocity(p, EL_VX) - el_velocity(p - EL_X, EL_VX);
  var divergence = dxvx;
  var vy = el_velocity(p, EL_VY);
  var curl = el_corner_curl(p - EL_X) + el_corner_curl(p);
  if (top) {
    let modulus = el_rho(p) * el_vp(p) * el_vp(p);
    divergence *= 1.0 - (modulus - 2.0 * el_mu(p)) / modulus;
    curl *= 0.5;
  } else {
    let above = el_velocity(p - EL_Y, EL_VY);
    divergence += vy - above;
    vy = 0.5 * (vy + above);
    curl = 0.25 * (curl + el_corner_curl(p - EL_Y - EL_X) + el_corner_curl(p - EL_Y));
  }
  let count = extent.x * extent.y;
  let node = id.y * extent.x + id.x;
  gridOutputs[output.offset + node] = divergence * rate;
  gridOutputs[output.offset + count + node] = curl * rate;
  gridOutputs[output.offset + 2u * count + 2u * node] = 0.5 * (el_velocity(p, EL_VX) + el_velocity(p - EL_X, EL_VX));
  gridOutputs[output.offset + 2u * count + 2u * node + 1u] = vy;
}
