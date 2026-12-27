// Shallow water on a staggered grid with one signed flux per face (fx-evrb; probes sw-face2.mjs, sw-runup.mjs): depth h
// lives in the cells, the flux q across a cell's west and south faces beside it, positive towards +x and +y. A slice
// forms every face's new flux from the old depths, q += g dt/h · hf · (eta_a − eta_b) with eta = ground + depth and hf the
// depth of the cell the water leaves (the higher surface, so a dry cell passes nothing), caps each cell's outflow at
// its depth, then moves the depth by the fluxes: waves run at sqrt(g·h), depth never goes negative and water climbs a
// beach and drains back. The plain slice (`water_step`) has no advection term. Each cell recomputes the limits of itself and its four
// neighbours; every face comes from one function in one argument order, so the two
// cells sharing it get the same flux.
// State per node, interleaved: h, qx (west face), qy (south face), the bed height the step saw. The ground is the
// medium's plane 0: bed height + deepest, so its absence (0) is the flat bed at -deepest.
// The sea slice (`water_sea_*`, taken when the grid is open, or has Advection or Bottom drag) adds what surf
// needs: the momentum the water carries along, a bore's losses, drag on the bed, open edges that let a swell
// in and waves out, and the foam and wet sand they leave.
// Composed after grid-common.wgsl, which wants grid_value and grid_wall: no wall nodes here, land is dry ground.

struct Water {
  shape: GridShape,
  a: vec4f, // g·dt/h, dt/h, the ground clamp's depth, the sea level at Restart
  b: vec4f, // f0·dt (the zero-rotation slice does not read it), dt, advection, bottom drag
  fill: u32, // 1 while an init fills resampled-in nodes
  swellHeight: f32,
  swellOmega: f32,
  swellDirection: f32,
  open: f32, // 1 with open edges
  clock: f32, // the grid time of the frame's first slice
  dye: f32, // 1 where the foam planes carry dye, signed for its two colours
  margin: f32, // how far above the sea level the slice allows for
}
// Slice k of the frame, through a dynamic offset (grid-wave.wgsl).
struct GridSlice {
  k: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
}
// Two items per poke: centre in cells, a drop's amplitude, σ in cells; then the hand's velocity in world units per
// second and 1 where the poke stirs.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> water: Water;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
// Per node: the original momentum residual (x, y), then alternate corrections or the provisional flux (x, y). After those
// four planes come the sea slice's own: the foam a slice reads, the foam it writes and how wet the ground is.
@group(0) @binding(6) var<storage, read_write> rotation: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;
@group(0) @binding(9) var<uniform> sliceIndex: GridSlice;

const SW_X = vec2i(1, 0);
const SW_Y = vec2i(0, 1);
// Depths at or below this are dry: nothing leaves such a cell.
const SW_DRY = 1e-6;

fn grid_value(index: u32) -> f32 {
  return 0.0;
}

fn grid_wall(index: u32) -> bool {
  return false;
}

fn sw_outside(id: vec3u) -> bool {
  return any(id.xy >= water.shape.nodes);
}

fn sw_depth(p: vec2i) -> f32 {
  return current[grid_index(water.shape, p) * 4u];
}

fn sw_ground(p: vec2i) -> f32 {
  return medium[grid_index(water.shape, p)] - water.a.z;
}

// The new flux across the face between a = b − d and b, from the old flux q: the surface slope times the depth of the
// cell the water leaves. Zero when that cell is dry.
fn sw_flux(b: vec2i, d: vec2i, q: f32, increment: bool) -> f32 {
  let a = b - d;
  let ha = sw_depth(a);
  let hb = sw_depth(b);
  let ea = sw_ground(a) + ha;
  let eb = sw_ground(b) + hb;
  let leaving = select(hb, ha, ea >= eb);
  let pressure = water.a.x * leaving * (ea - eb);
  if (increment) {
    return select(-q, pressure, leaving > SW_DRY);
  }
  return select(0.0, q + pressure, leaving > SW_DRY);
}

// The face on the low side of cell b along d, stored at b (c = 1 for d = x, 2 for y). Reflect closes the box: no flux
// through its outer faces, including the one past the last cell, which the mirror would read as that cell's own.
fn sw_closed(b: vec2i, d: vec2i) -> bool {
  let along = dot(b, d);
  return water.shape.edges == 0u && (along <= 0 || along >= dot(vec2i(water.shape.nodes), d));
}

fn sw_face(b: vec2i, d: vec2i, c: u32, rotating: bool) -> f32 {
  if (sw_closed(b, d)) {
    return 0.0;
  }
  let at = grid_index(water.shape, b) * 4u;
  if (rotating) {
    return rotation[at + c + 1u];
  }
  return sw_flux(b, d, current[at + c], false);
}

// The share of cell p's outflow its depth allows: 1 unless the four faces would take more than it holds.
fn sw_limit(p: vec2i, rotating: bool) -> f32 {
  let out = max(-sw_face(p, SW_X, 1u, rotating), 0.0) + max(sw_face(p + SW_X, SW_X, 1u, rotating), 0.0) +
    max(-sw_face(p, SW_Y, 2u, rotating), 0.0) + max(sw_face(p + SW_Y, SW_Y, 2u, rotating), 0.0);
  let h = sw_depth(p);
  return select(1.0, h / (out * water.a.y), out * water.a.y > h);
}

fn sw_step(id: vec3u, rotating: bool) {
  if (sw_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * water.shape.nodes.x + id.x;
  // A face's flux is capped by the limit of the cell it leaves.
  let here = sw_limit(p, rotating);
  let qw = sw_face(p, SW_X, 1u, rotating);
  let qe = sw_face(p + SW_X, SW_X, 1u, rotating);
  let qs = sw_face(p, SW_Y, 2u, rotating);
  let qn = sw_face(p + SW_Y, SW_Y, 2u, rotating);
  let w = qw * select(here, sw_limit(p - SW_X, rotating), qw > 0.0);
  let e = qe * select(sw_limit(p + SW_X, rotating), here, qe > 0.0);
  let s = qs * select(here, sw_limit(p - SW_Y, rotating), qs > 0.0);
  let n = qn * select(sw_limit(p + SW_Y, rotating), here, qn > 0.0);
  let depth = max(current[index * 4u] + water.a.y * (w - e + s - n), 0.0);
  third[index * 4u] = depth;
  third[index * 4u + 1u] = w;
  third[index * 4u + 2u] = s;
  third[index * 4u + 3u] = sw_ground(p);
  if (grid_runaway(depth) || grid_runaway(w) || grid_runaway(s)) {
    atomicOr(&status, 1u);
  }
}

@compute @workgroup_size(8, 8)
fn water_step(@builtin(global_invocation_id) id: vec3u) {
  sw_step(id, false);
}

@compute @workgroup_size(8, 8)
fn water_rotating_step(@builtin(global_invocation_id) id: vec3u) {
  sw_step(id, true);
}

// The wet face's sqrt(depth) makes the staggered Coriolis operator skew-symmetric in q / sqrt(depth).
fn sw_weight(p: vec2i, d: vec2i) -> f32 {
  if (sw_closed(p, d)) {
    return 0.0;
  }
  let a = sw_depth(p - d);
  let b = sw_depth(p);
  return select(0.0, sqrt((a + b) * 0.5), min(a, b) > SW_DRY);
}

const SW_CURRENT = 0u;
const SW_RESIDUAL = 1u;
const SW_CORRECTION = 2u;
const SW_THIRD = 3u;

fn sw_normalized(p: vec2i, d: vec2i, c: u32, source: u32) -> f32 {
  let weight = sw_weight(p, d);
  if (weight == 0.0) {
    return 0.0;
  }
  let at = grid_index(water.shape, p) * 4u;
  var flux: f32;
  switch source {
    case SW_CURRENT: { flux = current[at + c]; }
    case SW_RESIDUAL: { flux = rotation[at + c - 1u]; }
    case SW_CORRECTION: { flux = rotation[at + c + 1u]; }
    default: { flux = third[at + c]; }
  }
  return flux / weight;
}

fn sw_turn(p: vec2i, source: u32) -> vec2f {
  let w = p - SW_X;
  let s = p - SW_Y;
  let y = sw_normalized(w, SW_Y, 2u, source) + sw_normalized(p, SW_Y, 2u, source) +
    sw_normalized(w + SW_Y, SW_Y, 2u, source) + sw_normalized(p + SW_Y, SW_Y, 2u, source);
  let x = sw_normalized(s, SW_X, 1u, source) + sw_normalized(p, SW_X, 1u, source) +
    sw_normalized(s + SW_X, SW_X, 1u, source) + sw_normalized(p + SW_X, SW_X, 1u, source);
  return water.b.x * 0.25 * vec2f(sw_weight(p, SW_X) * y, -sw_weight(p, SW_Y) * x);
}

fn sw_pressure_increment(p: vec2i, d: vec2i, q: f32) -> f32 {
  if (sw_closed(p, d)) {
    return -q;
  }
  return sw_flux(p, d, q, true);
}

// Solve the coupled midpoint flux increment with three local corrections to the pressure–Coriolis residual.
@compute @workgroup_size(8, 8)
fn water_rotation_residual(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let at = (id.y * water.shape.nodes.x + id.x) * 4u;
  let pressure = vec2f(
    sw_pressure_increment(p, SW_X, current[at + 1u]),
    sw_pressure_increment(p, SW_Y, current[at + 2u]),
  );
  let residual = pressure + sw_turn(p, SW_CURRENT);
  rotation[at] = residual.x;
  rotation[at + 1u] = residual.y;
}

fn sw_correct(p: vec2i, at: u32, source: u32) -> vec2f {
  return vec2f(rotation[at], rotation[at + 1u]) + 0.5 * sw_turn(p, source);
}

@compute @workgroup_size(8, 8)
fn water_rotation_first(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let at = (id.y * water.shape.nodes.x + id.x) * 4u;
  let corrected = sw_correct(vec2i(id.xy), at, SW_RESIDUAL);
  rotation[at + 2u] = corrected.x;
  rotation[at + 3u] = corrected.y;
}

@compute @workgroup_size(8, 8)
fn water_rotation_second(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let at = (id.y * water.shape.nodes.x + id.x) * 4u;
  let corrected = sw_correct(vec2i(id.xy), at, SW_CORRECTION);
  third[at + 1u] = corrected.x;
  third[at + 2u] = corrected.y;
}

@compute @workgroup_size(8, 8)
fn water_rotation_flux(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let at = (id.y * water.shape.nodes.x + id.x) * 4u;
  let flux = vec2f(current[at + 1u], current[at + 2u]) + sw_correct(vec2i(id.xy), at, SW_THIRD);
  rotation[at + 2u] = flux.x;
  rotation[at + 3u] = flux.y;
}

// --- The sea slice ---

const SEA_THIN = 3e-4; // below this depth, velocities divide by it, so a film does not race
const SEA_FASTEST = 0.45; // cells a slice: a flow faster than the slice can carry is held to it
// The share of a flow's fourth difference that a slice takes away.
const SEA_CALM = 0.02;

fn sea_count() -> u32 {
  return water.shape.nodes.x * water.shape.nodes.y;
}

// The swell arriving over the deepest water: five plane waves of nearby periods and directions, so its crests are short
// and come in sets. Surface height, then the flux along x and y.
const SEA_WAVES = array<vec4f, 5>( // share of the height, period ratio, turn in radians, phase
  vec4f(0.46, 1.0, 0.0, 0.0), vec4f(0.2, 1.13, 0.16, 1.7), vec4f(0.16, 0.89, -0.13, 4.1),
  vec4f(0.1, 1.27, -0.24, 2.6), vec4f(0.08, 0.79, 0.21, 5.3),
);
fn sea_swell(p: vec2f, t: f32) -> vec3f {
  let g = water.a.x / water.a.y;
  let c = sqrt(g * max(water.a.w + water.a.z, 0.0));
  let cell = water.a.y / water.b.y; // cells per world unit
  let waves = SEA_WAVES;
  var sum = vec3f(0.0);
  for (var i = 0u; i < 5u; i++) {
    let wave = waves[i];
    let omega = water.swellOmega / wave.y;
    let angle = water.swellDirection + wave.z;
    let along = vec2f(cos(angle), sin(angle));
    let height = 0.5 * water.swellHeight * wave.x * cos(omega / c * dot(along, p) / cell - omega * t + wave.w);
    sum += vec3f(height, c * height * along);
  }
  return sum;
}

// The flux through the open outer face of end cell p, positive along +d: the swell's own, plus whatever the surface
// stands above it running out at the local wave speed (Flather), so waves leave and the sea level holds. The swell only
// comes in over deep water; near a coast the edge just lets waves out.
fn sea_open_face(p: vec2i, d: vec2i, side: f32) -> f32 {
  let h = sw_depth(p);
  if (h <= 1e-4) {
    return 0.0;
  }
  let bed = sw_ground(p);
  let t = water.clock + f32(sliceIndex.k) * water.b.y;
  let arriving = smoothstep(0.3, 0.7, (water.a.w - bed) / max(water.a.w + water.a.z, 1e-6)) *
    sea_swell(vec2f(p) + 0.5 * side * vec2f(d), t);
  let c = sqrt(water.a.x / water.a.y * h);
  return dot(arriving.yz, vec2f(d)) + side * c * (bed + h - water.a.w - arriving.x);
}

fn sea_edge(b: vec2i, d: vec2i) -> f32 {
  if (water.open == 0.0) {
    return 0.0;
  }
  if (dot(b, d) <= 0) {
    return sea_open_face(b, d, -1.0);
  }
  return sea_open_face(b - d, d, 1.0);
}

fn sea_inside(p: vec2i, d: vec2i, c: u32) -> f32 {
  return select(current[grid_index(water.shape, p) * 4u + c], 0.0, sw_closed(p, d));
}

// Velocity through the face of p along d, held to half a cell a slice.
fn sea_speed(p: vec2i, d: vec2i, c: u32) -> f32 {
  let h = 0.5 * (sw_depth(p) + sw_depth(p - d));
  let bound = SEA_FASTEST / water.a.y;
  return clamp(sea_inside(p, d, c) / max(h, SEA_THIN), -bound, bound);
}

// Van Leer's limited half slope, and the value between b and c that a flux f carries (a, b, c, d in a row). The faster it
// crosses a cell, the less of the slope it keeps: with the whole slope this forward step grows grid noise where the water runs fast.
// From a quarter of a cell a slice it carries the plain upwind value.
fn sea_slope(a: f32, b: f32) -> f32 {
  return select(0.0, a * b / (a + b), a * b > 0.0);
}
fn sea_carried(a: f32, b: f32, c: f32, d: f32, f: f32, h: f32) -> f32 {
  let keep = max(1.0 - 4.0 * abs(f) * water.a.y / h, 0.0);
  return select(c - keep * sea_slope(c - b, d - c), b + keep * sea_slope(b - a, c - b), f >= 0.0);
}

// The pressure that stops a cell from being squeezed (von Neumann and Richtmyer): nothing in smooth water, and at a
// steep front it spreads the jump over a few cells and takes the energy a real bore loses to breaking. `inflow` is what
// the cell gains, in flux. The slice stays stable while (c·dt)² + 2·(this viscosity)·dt + 8·SEA_CALM < 1/2 in cells, so it
// is held below that, with room for the flow.
fn sea_squeeze(h: f32, inflow: f32) -> f32 {
  if (inflow <= 0.0 || h <= 1e-4) {
    return 0.0;
  }
  let rate = inflow / max(h, SEA_THIN);
  let room = 0.4 * max(0.5 - 8.0 * SEA_CALM - water.a.x * water.a.y * h, 0.0) / water.a.y;
  return h * rate * min(2.0 * rate + 0.25 * sqrt(water.a.x / water.a.y * h), room);
}

// One slice's change of the flux through the face of p along d, without rotation. `across` is the other axis.
fn sea_increment(p: vec2i, d: vec2i, c: u32) -> f32 {
  let q = current[grid_index(water.shape, p) * 4u + c];
  if (sw_closed(p, d)) {
    return -q;
  }
  let a = p - d;
  let ha = sw_depth(a);
  let hb = sw_depth(p);
  let za = sw_ground(a);
  let zb = sw_ground(p);
  let ea = za + ha;
  let eb = zb + hb;
  let leaving = select(hb, ha, ea >= eb);
  if (leaving <= SW_DRY) {
    return -q;
  }
  // Over a wet face the mean depth makes a bore keep its momentum; where one side runs dry the leaving depth takes over.
  let sill = max(za, zb);
  let sa = max(ea - sill, 0.0);
  let sb = max(eb - sill, 0.0);
  let mean = 0.5 * (ha + hb);
  let wet = clamp(2.0 * min(sa, sb) / max(max(sa, sb), 1e-9), 0.0, 1.0);
  var change = water.a.x * mix(leaving, mean, wet) * (ea - eb);

  let across = SW_X + SW_Y - d;
  let o = 3u - c;
  let before = sea_inside(a, d, c);
  let after = sea_inside(p + d, d, c);
  let lowA = sea_inside(a, across, o);
  let lowB = sea_inside(p, across, o);
  let highA = sea_inside(a + across, across, o);
  let highB = sea_inside(p + across, across, o);
  change -= water.a.y * (sea_squeeze(hb, q - after + lowB - highB) - sea_squeeze(ha, before - q + lowA - highA));

  let h = max(mean, SEA_THIN);
  if (water.b.z > 0.0 && mean > 2e-4) {
    let u = sea_speed(p, d, c);
    let back = sea_speed(a, d, c);
    let ahead = sea_speed(p + d, d, c);
    let left = sea_speed(p - across, d, c);
    let right = sea_speed(p + across, d, c);
    let back2 = sea_speed(a - d, d, c);
    let ahead2 = sea_speed(p + 2 * d, d, c);
    let left2 = sea_speed(p - 2 * across, d, c);
    let right2 = sea_speed(p + 2 * across, d, c);
    let fromLow = 0.5 * (before + q);
    let fromHigh = 0.5 * (q + after);
    let west = fromLow * sea_carried(back2, back, u, ahead, fromLow, h);
    let east = fromHigh * sea_carried(back, u, ahead, ahead2, fromHigh, h);
    let low = 0.5 * (lowA + lowB);
    let high = 0.5 * (highA + highB);
    let south = low * sea_carried(left2, left, u, right, low, h);
    let north = high * sea_carried(left, u, right, right2, high, h);
    change -= water.b.z * water.a.y * (east - west + north - south);
    // A steep front leaves ripples a few cells long behind it, which are the grid's and not the water's. The fourth
    // difference takes them away and leaves the swell.
    change -= SEA_CALM * h * (back2 + ahead2 + left2 + right2 - 4.0 * (back + ahead + left + right) + 12.0 * u);
  }
  // Drag Cd·|u|·u on the bed, taken at the new flux so a thin film stops instead of turning round.
  let drag = water.b.y * water.b.w * length(vec2f(q, 0.25 * (lowA + lowB + highA + highB))) / (h * h);
  let most = max(ha, hb) * SEA_FASTEST / water.a.y;
  return clamp((q + change) / (1.0 + drag), -most, most) - q;
}

fn sea_change(p: vec2i, index: u32) -> vec2f {
  // What this slice reads of the foam is what the last one wrote.
  rotation[4u * sea_count() + index] = rotation[5u * sea_count() + index];
  return vec2f(sea_increment(p, SW_X, 1u), sea_increment(p, SW_Y, 2u));
}

@compute @workgroup_size(8, 8)
fn water_sea_flux(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let index = id.y * water.shape.nodes.x + id.x;
  let flux = vec2f(current[index * 4u + 1u], current[index * 4u + 2u]) + sea_change(vec2i(id.xy), index);
  rotation[index * 4u + 2u] = flux.x;
  rotation[index * 4u + 3u] = flux.y;
}

// Its rotating twin starts the midpoint solve that `water_rotation_first`, `_second` and `_flux` finish.
@compute @workgroup_size(8, 8)
fn water_sea_residual(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * water.shape.nodes.x + id.x;
  let residual = sea_change(p, index) + sw_turn(p, SW_CURRENT);
  rotation[index * 4u] = residual.x;
  rotation[index * 4u + 1u] = residual.y;
}

fn sea_face(b: vec2i, d: vec2i, c: u32) -> f32 {
  if (sw_closed(b, d)) {
    return sea_edge(b, d);
  }
  return rotation[grid_index(water.shape, b) * 4u + c + 1u];
}

fn sea_limit(p: vec2i) -> f32 {
  if (water.shape.edges == 0u && (any(p < vec2i(0)) || any(p >= vec2i(water.shape.nodes)))) {
    return 1.0;
  }
  let out = max(-sea_face(p, SW_X, 1u), 0.0) + max(sea_face(p + SW_X, SW_X, 1u), 0.0) +
    max(-sea_face(p, SW_Y, 2u), 0.0) + max(sea_face(p + SW_Y, SW_Y, 2u), 0.0);
  let h = sw_depth(p);
  return select(1.0, h / (out * water.a.y), out * water.a.y > h);
}

// The dye that flux f carries between b and c (a, b, c, d in a row), sharper than the upwind value alone.
fn sea_dyed(a: f32, b: f32, c: f32, d: f32, f: f32, h: f32) -> f32 {
  let keep = max(1.0 - abs(f) * water.a.y / max(h, 1e-3), 0.0);
  return select(c - keep * sea_slope(c - b, d - c), b + keep * sea_slope(b - a, c - b), f >= 0.0);
}
// Scene seconds in which the dye fades and a dyed tank's level settles, by a factor of e.
const SEA_DYE_LIFE = 60.0;
const SEA_LEVEL_LIFE = 40.0;

fn sea_foam(p: vec2i) -> f32 {
  return rotation[4u * sea_count() + grid_index(water.shape, p)];
}

@compute @workgroup_size(8, 8)
fn water_sea_step(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * water.shape.nodes.x + id.x;
  let here = sea_limit(p);
  let qw = sea_face(p, SW_X, 1u);
  let qe = sea_face(p + SW_X, SW_X, 1u);
  let qs = sea_face(p, SW_Y, 2u);
  let qn = sea_face(p + SW_Y, SW_Y, 2u);
  let w = qw * select(here, sea_limit(p - SW_X), qw > 0.0);
  let e = qe * select(sea_limit(p + SW_X), here, qe > 0.0);
  let s = qs * select(here, sea_limit(p - SW_Y), qs > 0.0);
  let n = qn * select(sea_limit(p + SW_Y), here, qn > 0.0);
  let old = current[index * 4u];
  let k = water.a.y;
  let dt = water.b.y;
  var depth = max(old + k * (w - e + s - n), 0.0);
  // A dyed tank slowly finds back to its level, so drops by hand never fill it up.
  if (water.dye > 0.5 && depth > SW_DRY) {
    depth = max(depth - dt / SEA_LEVEL_LIFE * (depth + sw_ground(p) - water.a.w), 0.0);
  }
  third[index * 4u] = depth;
  third[index * 4u + 1u] = w;
  third[index * 4u + 2u] = s;
  third[index * 4u + 3u] = sw_ground(p);
  if (grid_runaway(depth) || grid_runaway(w) || grid_runaway(s)) {
    atomicOr(&status, 1u);
  }

  // Foam rides with the water: what stays keeps its share, what flows in brings the neighbour's.
  let g = water.a.x / k;
  let inflow = k * vec4f(max(w, 0.0), max(-e, 0.0), max(s, 0.0), max(-n, 0.0));
  let total = old + dot(inflow, vec4f(1.0));
  var foam = sea_foam(p);
  if (total > SW_DRY) {
    foam = (old * foam + dot(inflow, vec4f(sea_foam(p - SW_X), sea_foam(p + SW_X), sea_foam(p - SW_Y), sea_foam(p + SW_Y)))) / total;
  }
  // A front whose jump is a good part of the depth breaks: water piles up in a cell faster than a wave could carry it.
  let covered = depth > 1e-3;
  let h = max(depth, SEA_THIN);
  let breaking = select(0.0, smoothstep(0.04, 0.16, (depth - old) / (k * h * sqrt(g * h))), depth > 5e-4);
  foam *= exp(-dt / select(1.0, 2.2, covered));
  rotation[5u * sea_count() + index] = foam + (1.0 - foam) * (1.0 - exp(-14.0 * dt * breaking));
  if (water.dye > 0.5) {
    let own = sea_foam(p);
    let l = sea_foam(p - SW_X);
    let r = sea_foam(p + SW_X);
    let lower = sea_foam(p - SW_Y);
    let upper = sea_foam(p + SW_Y);
    let gained = w * sea_dyed(sea_foam(p - 2 * SW_X), l, own, r, w, old) - e * sea_dyed(l, own, r, sea_foam(p + 2 * SW_X), e, old) +
      s * sea_dyed(sea_foam(p - 2 * SW_Y), lower, own, upper, s, old) - n * sea_dyed(lower, own, upper, sea_foam(p + 2 * SW_Y), n, old);
    let dye = select(own, (old * own + k * gained) / h, depth > 1e-3);
    rotation[5u * sea_count() + index] = clamp(dye, -1.0, 1.0) * exp(-dt / SEA_DYE_LIFE);
  }
  let wetAt = 6u * sea_count() + index;
  rotation[wetAt] = max(rotation[wetAt] * exp(-dt / 7.0), min(depth / 1.5e-3, 1.0));
}

fn sw_set(index: u32, depth: f32, bed: f32) {
  for (var c = 0u; c < 4u; c++) {
    let value = select(select(0.0, bed, c == 3u), depth, c == 0u);
    current[index * 4u + c] = value;
    previous[index * 4u + c] = value;
    third[index * 4u + c] = value;
  }
}

// Still water at the sea level over the ground, at Restart and creation.
@compute @workgroup_size(8, 8)
fn water_init(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let index = id.y * water.shape.nodes.x + id.x;
  let bed = sw_ground(vec2i(id.xy));
  let still = max(water.a.w - bed, 0.0);
  sw_set(index, still, bed);
  if (water.dye > 0.5 && water.fill == 0u) {
    let at = (vec2f(id.xy) - 0.5 * vec2f(water.shape.nodes)) * water.b.y / water.a.y;
    let stripe = sin(dot(at, vec2f(0.34, 0.94)) * 21.0);
    rotation[5u * sea_count() + index] = sign(stripe) * smoothstep(0.35, 0.6, abs(stripe));
  }
  // An open sea starts with its swell under way, fading towards the shore.
  if (water.open > 0.0 && water.swellHeight > 0.0 && water.fill == 0u && still > 0.0) {
    let swell = sea_swell(vec2f(id.xy), water.clock) * smoothstep(0.0, 0.25, still / (water.a.w + water.a.z));
    let depth = max(still + swell.x, 0.0);
    let flux = swell.yz * sqrt(still / (water.a.w + water.a.z));
    current[index * 4u] = depth;
    previous[index * 4u] = depth;
    current[index * 4u + 1u] = flux.x;
    previous[index * 4u + 1u] = flux.x;
    current[index * 4u + 2u] = flux.y;
    previous[index * 4u + 2u] = flux.y;
  }
}

// The share of the way a stir takes a flux towards the hand's, at the hand; the fastest it drags water, in wave speeds
// (`handFroude`, runtime/grid-solvers/shallow-water.ts); and the depth below which it takes no hold.
const SW_STIR_SHARE = 0.5;
const SW_STIR_FROUDE = 0.5;
const SW_WET = 1e-3;

// The hand drags the face of p along d (component c) with it, between two wet cells only. The flux changes and no
// depth, so no water is made or lost.
fn sw_stir(p: vec2i, d: vec2i, c: u32, at: vec2f, hand: vec2f, sigma: f32) {
  if (sw_closed(p, d)) {
    return;
  }
  let h = min(sw_depth(p), sw_depth(p - d));
  if (h <= SW_WET) {
    return;
  }
  var away = vec2f(p) - 0.5 * vec2f(d) - at;
  if (water.shape.edges == 1u) {
    let n = vec2f(water.shape.nodes);
    away -= n * round(away / n);
  }
  let share = SW_STIR_SHARE * exp(-dot(away, away) / (2.0 * sigma * sigma));
  let fastest = SW_STIR_FROUDE * sqrt(water.a.x / water.a.y * h);
  let speed = dot(hand, vec2f(d)) * min(1.0, fastest / max(length(hand), 1e-9));
  let flux = grid_index(water.shape, p) * 4u + c;
  current[flux] = mix(current[flux], h * speed, share);
}

// A drop raises the water by a Gaussian (a negative one drains it, to the ground at most), in every level so it starts
// at rest.
@compute @workgroup_size(8, 8)
fn water_poke(@builtin(global_invocation_id) id: vec3u) {
  if (sw_outside(id)) {
    return;
  }
  let index = id.y * water.shape.nodes.x + id.x;
  var add = 0.0;
  let dyeAt = 5u * sea_count() + index;
  for (var k = 0u; k + 1u < pokes.count; k += 2u) {
    let item = pokes.items[k];
    let drag = pokes.items[k + 1u];
    if (drag.z > 0.5) {
      sw_stir(vec2i(id.xy), SW_X, 1u, item.xy, drag.xy, item.w);
      sw_stir(vec2i(id.xy), SW_Y, 2u, item.xy, drag.xy, item.w);
      continue;
    }
    var d = vec2f(id.xy) - item.xy;
    if (water.shape.edges == 1u) {
      let n = vec2f(water.shape.nodes);
      d -= n * round(d / n);
    }
    add += item.z * exp(-dot(d, d) / (2.0 * item.w * item.w));
    if (water.dye > 0.5) {
      // The dye falls beside the middle of the drop, so a whirl winds it up.
      let out = item.xy - 0.5 * vec2f(water.shape.nodes);
      let beside = d - 0.8 * item.w * normalize(vec2f(-out.y, out.x) + vec2f(1e-3, 0.0));
      let share = smoothstep(0.15, 0.6, exp(-dot(beside, beside) / (0.9 * item.w * item.w)));
      rotation[dyeAt] = mix(rotation[dyeAt], sign(item.z), share);
    }
  }
  // However many drops fall, they lift the water to twice the margin at most: the slice has that much to spare.
  let full = water.a.w + 2.0 * water.margin - current[index * 4u + 3u];
  current[index * 4u] = clamp(current[index * 4u] + add, 0.0, max(current[index * 4u], full));
  previous[index * 4u] = clamp(previous[index * 4u] + add, 0.0, max(previous[index * 4u], full));
  third[index * 4u] = max(third[index * 4u] + add, 0.0);
  if (grid_runaway(current[index * 4u])) {
    atomicOr(&status, 1u);
  }
}

// The surface (bed plus depth), depth, interleaved velocity, foam and wetness in the shared `gridOutputs`, the extent's nodes only:
// the previous and current states mixed by the leftover slice fraction, so the picture lands on scene time one slice
// behind grid time.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

fn sw_velocity(p: vec2i, at: u32, latest: bool) -> vec2f {
  let h = select(previous[at], current[at], latest);
  if (h <= SW_DRY) {
    return vec2f(0.0);
  }
  let e = grid_index(water.shape, p + SW_X) * 4u + 1u;
  let n = grid_index(water.shape, p + SW_Y) * 4u + 2u;
  let west = select(previous[at + 1u], current[at + 1u], latest);
  let south = select(previous[at + 2u], current[at + 2u], latest);
  let east = select(select(previous[e], current[e], latest), 0.0, sw_closed(p + SW_X, SW_X));
  let north = select(select(previous[n], current[n], latest), 0.0, sw_closed(p + SW_Y, SW_Y));
  return vec2f(west + east, south + north) * (0.5 / h);
}

@compute @workgroup_size(8, 8)
fn water_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = water.shape.nodes - vec2u(2u * water.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let p = id.xy + vec2u(water.shape.band);
  let at = (p.y * water.shape.nodes.x + p.x) * 4u;
  let node = id.y * extent.x + id.x;
  let count = extent.x * extent.y;
  let k = output.offset + node;
  gridOutputs[k] = mix(previous[at] + previous[at + 3u], current[at] + current[at + 3u], output.blend);
  gridOutputs[k + count] = mix(previous[at], current[at], output.blend);
  let velocity = mix(sw_velocity(vec2i(p), at, false), sw_velocity(vec2i(p), at, true), output.blend);
  let v = output.offset + 2u * (count + node);
  gridOutputs[v] = velocity.x;
  gridOutputs[v + 1u] = velocity.y;
  let own = p.y * water.shape.nodes.x + p.x;
  gridOutputs[k + 4u * count] = rotation[5u * sea_count() + own];
  gridOutputs[k + 5u * count] = rotation[6u * sea_count() + own];
}
