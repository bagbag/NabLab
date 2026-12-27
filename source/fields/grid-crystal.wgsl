// Crystal: Lennard-Jones atoms in a heat bath (runtime/grid-solvers/crystal.ts lists the passes of a slice). The atoms are
// the shared particle machinery's (grid-particles-common.wgsl, bind group 2). Positions are in cells; everything else is
// in reduced units: atom size σ, bond energy ε, mass 1, so the time unit is τ = σ·sqrt(m/ε), a temperature is in ε and a
// mean kinetic energy per atom equals it. An atom's second vec4 is its force, its smoothed kinetic energy and its
// smoothed neighbour order ψ6 (crystal_pack).
// A node holds (order x, y, temperature), gathered from the atoms around it once per frame.
// Composed after grid-common.wgsl, orbital.wgsl, emitter.wgsl and grid-particles-common.wgsl.

struct Crystal {
  shape: GridShape,
  a: vec4f, // atom size in cells, slice in τ, friction in 1/τ, bath temperature
  b: vec4f, // start (0 spread, 1 one crystal)
  fill: u32,
  // The piston's alone (grid-piston.wgsl), in atom sizes and τ: where it stood before this advance, what it goes in a slice,
  // its speed outward, the steps of the advance, and where it stands after it.
  from_: f32,
  go: f32,
  speed: f32,
  steps: f32,
  length: f32,
}
// A poke per item: centre in cells, radius in cells, a seed.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}

@group(0) @binding(0) var<uniform> crystal: Crystal;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;

const CRYSTAL_CUTOFF = 2.5;
// Atoms this close are the lattice neighbours that count for the order: between the first and second shells.
const CRYSTAL_BOND = 1.5;
// The pair force stops growing here, far up the repulsive wall (43 ε), so atoms pushed together by a Refine or a smaller
// box spring apart instead of blowing up.
const CRYSTAL_CORE = 0.8;
const CRYSTAL_SPEED_LIMIT = 20.0;
// Shell radius of an atom at rest, half the pair distance 2^(1/6): the box walls keep atoms this far in.
const CRYSTAL_RADIUS = 0.5612;
// τ over which an atom's shown order and temperature follow it, so the colours do not flicker with each vibration.
const CRYSTAL_SMOOTHING = 0.5;
const CRYSTAL_POKE_TEMPERATURE = 8.0;

fn grid_value(index: u32) -> f32 { return 0.0; }
fn grid_wall(index: u32) -> bool { return false; }

var<private> crystal_state: u32;

fn crystal_rand() -> f32 {
  crystal_state = crystal_state * 747796405u + 2891336453u;
  let w = ((crystal_state >> ((crystal_state >> 28u) + 4u)) ^ crystal_state) * 277803737u;
  return f32(((w >> 22u) ^ w) >> 8u) / 16777216.0;
}

fn crystal_mix(word: u32) {
  crystal_state = (crystal_state ^ word) * 2654435761u + 1013904223u;
  crystal_rand();
}

// Two normal draws of spread 1 (Box-Muller).
fn crystal_normal() -> vec2f {
  let r = sqrt(-2.0 * log(max(crystal_rand(), 1e-7)));
  let t = 6.2831853 * crystal_rand();
  return r * vec2f(cos(t), sin(t));
}

// ψ6 in one f32 as a whole number under 2^24: the size in 1024 steps, the angle in 16384.
fn crystal_pack(order: vec2f) -> f32 {
  let size = round(min(length(order), 1.0) * 1023.0);
  let turn = fract(atan2(order.y, select(order.x, 1.0, all(order == vec2f(0.0)))) / 6.2831853 + 1.0);
  return size * 16384.0 + min(floor(turn * 16384.0), 16383.0);
}

fn crystal_unpack(packed: f32) -> vec2f {
  let word = u32(packed);
  let turn = (f32(word & 16383u) + 0.5) / 16384.0 * 6.2831853;
  return f32(word >> 14u) / 1023.0 * vec2f(cos(turn), sin(turn));
}

// The bath at a position: the set temperature plus the heat role's at the nearest node.
fn crystal_bath(p: vec2f) -> f32 {
  let q = vec2u(clamp(vec2i(round(p)), vec2i(0), vec2i(gp.nodes) - 1));
  return crystal.a.w + max(medium[gp_cell_index(q)], 0.0);
}

fn crystal_limit(v: vec2f) -> vec2f {
  return v * min(1.0, CRYSTAL_SPEED_LIMIT / max(length(v), 1e-20));
}

fn crystal_low() -> vec2f { return min(vec2f(CRYSTAL_RADIUS * crystal.a.x), 0.5 * (vec2f(gp.nodes) - 1.0)); }

fn crystal_rest(i: u32, p: vec2f, v: vec2f) {
  gp_set(i, vec4f(p, crystal_limit(v)));
  gp_particles[2u * i + 1u] = vec4f(0.0, 0.0, 0.5 * dot(v, v), 0.0);
}

// Restart: a hexagonal lattice, never random places, whose overlaps would explode. Spread out it fills the box, shaken a
// little; as one crystal it sits in the middle at the lattice's rest spacing.
@compute @workgroup_size(64)
fn crystal_init(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= gp.count) { return; }
  crystal_state = 1u;
  crystal_mix(i);
  let sigma = crystal.a.x;
  let low = crystal_low();
  let box = vec2f(gp.nodes) - 1.0 - 2.0 * low;
  let even = sqrt(1.1547005 * box.x * box.y / f32(gp.count));
  let columns = max(1u, u32(round(box.x / even)));
  let rows = (gp.count + columns - 1u) / columns;
  var pitch = box / vec2f(f32(columns), f32(rows));
  if (crystal.b.x >= 0.5) { pitch = min(pitch, vec2f(1.112, 0.963) * sigma); }
  let row = i / columns;
  let site = vec2f(f32(i % columns) + select(0.25, 0.75, (row & 1u) == 1u), f32(row) + 0.5);
  let shake = select(0.15 * max(0.0, even - sigma), 0.0, crystal.b.x >= 0.5);
  let p = 0.5 * (vec2f(gp.nodes) - 1.0) + (site - 0.5 * vec2f(f32(columns), f32(rows))) * pitch +
    shake * (2.0 * vec2f(crystal_rand(), crystal_rand()) - 1.0);
  crystal_rest(i, p, sqrt(crystal_bath(p)) * crystal_normal());
}

// A poke is a touch of heat: the atoms in its disc take the speeds of a hot gas.
@compute @workgroup_size(64)
fn crystal_poke(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= gp.count) { return; }
  let q = gp_get(i);
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    if (distance(q.xy, item.xy) > item.z) { continue; }
    crystal_state = u32(item.w) + k;
    crystal_mix(i);
    gp_set(i, vec4f(q.xy, crystal_limit(sqrt(CRYSTAL_POKE_TEMPERATURE) * crystal_normal())));
  }
}

// Half a slice of free flight, in cells, mirrored at the walls.
fn crystal_fly(q: vec4f) -> vec4f {
  let low = crystal_low();
  let high = vec2f(gp.nodes) - 1.0 - low;
  let x = q.xy + q.zw * (0.5 * crystal.a.y * crystal.a.x);
  let under = x < low;
  let over = x > high;
  let inside = select(select(x, 2.0 * low - x, under), 2.0 * high - x, over);
  return vec4f(clamp(inside, low, high), select(select(q.zw, abs(q.zw), under), -abs(q.zw), over));
}

// BAOAB Langevin (Leimkuhler and Matthews 2013) up to the new positions: half a kick by the last force, half a flight,
// the bath's exact friction and noise, half a flight. Without friction it is velocity Verlet. The noise is seeded from
// the atom's own state, which never repeats, so frame splits do not change a run.
@compute @workgroup_size(64)
fn crystal_drift(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= gp.count) { return; }
  var q = gp_get(i);
  crystal_state = i;
  crystal_mix(bitcast<u32>(q.x));
  crystal_mix(bitcast<u32>(q.y));
  crystal_mix(bitcast<u32>(q.z));
  crystal_mix(bitcast<u32>(q.w));
  q = vec4f(q.xy, crystal_limit(q.zw + 0.5 * crystal.a.y * gp_force_get(i)));
  q = crystal_fly(q);
  if (crystal.a.z > 0.0) {
    let keep = exp(-crystal.a.z * crystal.a.y);
    q = vec4f(q.xy, keep * q.zw + sqrt((1.0 - keep * keep) * crystal_bath(q.xy)) * crystal_normal());
  }
  q = crystal_fly(q);
  if (grid_runaway(q.x) || grid_runaway(q.y)) { atomicOr(&status, 1u); }
  gp_set(i, q);
}

// The new force from every atom within the cutoff, then BAOAB's last half kick. The cells of a row are neighbours in the
// sorted order, so each row of the search is one run of slots. The same loop sums the neighbours' bond angles into
// ψ6 = Σ e^(6iθ) / n, whose size is 1 in a perfect crystal and whose angle is the lattice's turn times six; fewer than
// six neighbours count as six, so a lone pair is not order.
@compute @workgroup_size(64)
fn crystal_force(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= gp.count) { return; }
  let q = gp_get(i);
  let sigma = crystal.a.x;
  let reach = i32(ceil(CRYSTAL_CUTOFF * sigma));
  let c = vec2i(gp_cell(q.xy));
  let last = vec2i(gp.nodes) - 1;
  let from_ = u32(max(c.x - reach, 0));
  let to = u32(min(c.x + reach, last.x));
  var force = vec2f(0.0);
  var order = vec2f(0.0);
  var bonds = 0.0;
  var heat = 0.0;
  for (var y = max(c.y - reach, 0); y <= min(c.y + reach, last.y); y++) {
    let row = u32(y) * gp.nodes.x;
    let end = gp_range(row + to).y;
    for (var s = gp_range(row + from_).x; s < end; s++) {
      let j = gp_sorted(s);
      let d = (q.xy - gp_get(j).xy) / sigma;
      let r2 = dot(d, d);
      if (j == i || r2 >= CRYSTAL_CUTOFF * CRYSTAL_CUTOFF || r2 == 0.0) { continue; }
      let core = 1.0 / max(r2, CRYSTAL_CORE * CRYSTAL_CORE);
      let core6 = core * core * core;
      force += d * (24.0 * core * core6 * (2.0 * core6 - 1.0));
      if (r2 < CRYSTAL_BOND * CRYSTAL_BOND) {
        // (d / |d|)^6 as a complex power: the square cubed.
        let z = vec2f(d.x * d.x - d.y * d.y, 2.0 * d.x * d.y) / r2;
        let z2 = vec2f(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y);
        order += vec2f(z2.x * z.x - z2.y * z.y, z2.x * z.y + z2.y * z.x);
        bonds += 1.0;
        heat += gp_particles[2u * j + 1u].z;
      }
    }
  }
  let v = crystal_limit(q.zw + 0.5 * crystal.a.y * force);
  let old = gp_particles[2u * i + 1u];
  let follow = min(1.0, crystal.a.y / CRYSTAL_SMOOTHING);
  // Shown only: half its own kinetic energy and half its neighbours' smoothed one.
  let near = select(old.z, heat / max(bonds, 1.0), bonds > 0.0);
  gp_particles[2u * i + 1u] = vec4f(
    force,
    mix(old.z, 0.5 * (0.5 * dot(v, v) + near), follow),
    crystal_pack(mix(crystal_unpack(old.w), order / max(bonds, 6.0), follow)),
  );
  gp_set(i, vec4f(q.xy, v));
}

// Once per frame: each node's order and temperature from the atoms within three cells, weighted by a Gaussian. Where
// there are none the order is 0 and the temperature the bath's; a lone atom's own energy hardly moves it.
@compute @workgroup_size(8, 8)
fn crystal_publish(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= gp.nodes)) { return; }
  let node = vec2f(id.xy);
  let last = vec2i(gp.nodes) - 1;
  let spread = max(1.0, crystal.a.x);
  let reach = i32(ceil(2.0 * spread));
  var sum = vec3f(0.0);
  var weight = 0.05;
  for (var y = max(i32(id.y) - reach, 0); y <= min(i32(id.y) + reach, last.y); y++) {
    let row = u32(y) * gp.nodes.x;
    let end = gp_range(row + u32(min(i32(id.x) + reach, last.x))).y;
    for (var s = gp_range(row + u32(max(i32(id.x) - reach, 0))).x; s < end; s++) {
      let j = gp_sorted(s);
      let d = (gp_get(j).xy - node) / spread;
      let w = exp(-dot(d, d));
      let shown = gp_particles[2u * j + 1u];
      sum += w * vec3f(crystal_unpack(shown.w), shown.z);
      weight += w;
    }
  }
  let at = 3u * (id.y * gp.nodes.x + id.x);
  current[at] = sum.x / weight;
  current[at + 1u] = sum.y / weight;
  current[at + 2u] = (sum.z + 0.5 * crystal_bath(node)) / (weight + 0.45);
}

// The published outputs at word `offset` of the shared `gridOutputs`, in the row's order (gridOutputPlane in
// model/grid-field.ts): the order interleaved, then the temperature.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

@compute @workgroup_size(8, 8)
fn crystal_output(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= crystal.shape.nodes)) { return; }
  let index = id.y * crystal.shape.nodes.x + id.x;
  let count = crystal.shape.nodes.x * crystal.shape.nodes.y;
  gridOutputs[output.offset + 2u * index] = current[3u * index];
  gridOutputs[output.offset + 2u * index + 1u] = current[3u * index + 1u];
  gridOutputs[output.offset + 2u * count + index] = current[3u * index + 2u];
}
