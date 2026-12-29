// A cylinder of attracting atoms with a piston moved by hand (runtime/grid-solvers/piston.ts). Between the atoms acts the
// Lennard-Jones force, cut off at 2.5σ and shifted so that it ends at zero there; the walls are mirrors. Boiling, drops,
// their warmth and the pressure follow. Composed after grid-crystal.wgsl, whose random numbers, limits and units it shares:
// positions in cells, all else in atom sizes σ, bond energies ε and τ. Of `crystal`, a is the atom size in cells, the step, the glass's rate and temperature; b.x the
// height the atoms' centres have, b.y their weight; the words after `fill` are the piston's.
// An atom's second vec4 is its force, the heat it has taken from the glass since the start, and its liquid share and kinetic
// energy, smoothed for the picture (piston_pack).

struct PistonSlice { index: u32, }
@group(0) @binding(6) var<storage, read_write> gauges: array<f32>;
@group(0) @binding(9) var<uniform> piston_slice: PistonSlice;

// The sorting lasts a slice, in which an atom goes at most this far.
const PISTON_SKIN = 0.5;
// The pair force at the cutoff, which is taken off everywhere so that it ends at zero.
const PISTON_END = -0.03899948;
// τ over which the shown liquid and warmth of an atom follow it.
const PISTON_SMOOTHING = 3.0;
// The densities of the liquid and the way that of its vapour grows, for the start only.
const PISTON_LIQUID_ROOM = 1.4;
const PISTON_VAPOUR_ROOM = 23.8;

// Rounded up or down by the draw `luck`, so that a slow change is not lost.
fn piston_pack(liquid: f32, energy: f32, luck: f32) -> f32 {
  return floor(clamp(liquid, 0.0, 1.0) * 1023.0 + luck) * 16384.0 + min(floor(clamp(energy / 4.0, 0.0, 1.0) * 16383.0 + luck), 16383.0);
}
fn piston_unpack(packed: f32) -> vec2f {
  let word = u32(packed);
  return vec2f(f32(word >> 14u) / 1023.0, f32(word & 16383u) / 16383.0 * 4.0);
}
fn piston_low() -> vec2f { return vec2f(CRYSTAL_RADIUS * crystal.a.x); }

// The k-th of `sites` places of a lattice in the `room`, a little shaken; never random places, whose overlaps would explode.
fn piston_place(k: u32, sites: u32, room: vec2f) -> vec2f {
  let pitch = sqrt(1.1547005 * room.x * room.y / f32(max(sites, 1u)));
  let columns = max(1u, u32(round(room.x / pitch)));
  let rows = max(1u, (sites + columns - 1u) / columns);
  let row = k / columns;
  let shake = 0.3 * max(0.0, pitch - 1.1) * (2.0 * vec2f(crystal_rand(), crystal_rand()) - 1.0);
  return vec2f(f32(k % columns) + select(0.25, 0.75, row % 2u == 1u), f32(row) + 0.5) * room / vec2f(f32(columns), f32(rows)) + shake;
}

// Liquid and its vapour at the glass's temperature: a pool on the floor as large as the room asks for, vapour over it.
@compute @workgroup_size(64)
fn piston_init(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= gp.count) { return; }
  crystal_state = 1u;
  crystal_mix(i);
  let room = vec2f(crystal.from_, crystal.b.x);
  let each = room.x * room.y / f32(gp.count);
  let warm = crystal.a.w;
  let vapour = PISTON_VAPOUR_ROOM * exp(32.0 * (0.38 - warm));
  let share = select(clamp((each - PISTON_LIQUID_ROOM) / (vapour - PISTON_LIQUID_ROOM), 0.0, 1.0), 1.0, warm > 0.415);
  let pool = u32((1.0 - share) * f32(gp.count));
  let deep = min(f32(pool) * PISTON_LIQUID_ROOM / room.x, room.y);
  let above = max(room.y - deep - select(0.0, 1.0, pool > 0u), 0.5);
  var p: vec2f;
  if (i < pool) {
    p = vec2f(0.0, room.y - deep) + piston_place(i, pool, vec2f(room.x, deep));
  } else {
    p = piston_place(i - pool, gp.count - pool, vec2f(room.x, above));
  }
  gp_set(i, vec4f(piston_low() + clamp(p, vec2f(0.0), room) * crystal.a.x, crystal_limit(sqrt(warm) * crystal_normal())));
  gp_particles[2u * i + 1u] = vec4f(0.0, 0.0, 0.0, piston_pack(f32(i < pool), warm, 0.5));
}

// Half a step of free flight, mirrored at the walls and at the piston, which hands on its own speed.
fn piston_fly(q: vec4f) -> vec4f {
  let low = piston_low();
  let at = crystal.from_ + (f32(piston_slice.index) + 1.0) * crystal.go;
  let high = low + vec2f(at, crystal.b.x) * crystal.a.x;
  let x = q.xy + q.zw * (0.5 * crystal.a.y * crystal.a.x);
  var v = q.zw;
  if (x.x > high.x) { v.x = min(v.x, 2.0 * crystal.speed - v.x); }
  if (x.x < low.x) { v.x = abs(v.x); }
  if (x.y > high.y) { v.y = -abs(v.y); }
  if (x.y < low.y) { v.y = abs(v.y); }
  let inside = select(select(x, 2.0 * low - x, x < low), 2.0 * high - x, x > high);
  return vec4f(clamp(inside, low, high), v);
}

// As crystal_drift, but the glass acts only across the piston's way: along it, it would hold the gas back, and the piston
// would push against that drag instead of the pressure.
@compute @workgroup_size(64)
fn piston_drift(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= gp.count) { return; }
  var q = gp_get(i);
  crystal_state = i;
  crystal_mix(bitcast<u32>(q.x));
  crystal_mix(bitcast<u32>(q.y));
  crystal_mix(bitcast<u32>(q.z));
  crystal_mix(bitcast<u32>(q.w));
  q = piston_fly(vec4f(q.xy, crystal_limit(q.zw + 0.5 * crystal.a.y * gp_force_get(i))));
  if (crystal.a.z > 0.0) {
    let keep = exp(-crystal.a.z * crystal.a.y);
    let across = keep * q.w + sqrt((1.0 - keep * keep) * crystal.a.w) * crystal_normal().x;
    gp_particles[2u * i + 1u].z += 0.5 * (across * across - q.w * q.w);
    q.w = across;
  }
  q = piston_fly(q);
  if (grid_runaway(q.x) || grid_runaway(q.y)) { atomicOr(&status, 1u); }
  gp_set(i, q);
}

// As crystal_force, with the force shifted to end at zero, and with the atom's share of the pressure on the piston.
@compute @workgroup_size(64)
fn piston_force(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= gp.count) { return; }
  let q = gp_get(i);
  let sigma = crystal.a.x;
  let reach = i32(ceil((CRYSTAL_CUTOFF + PISTON_SKIN) * sigma));
  let c = vec2i(gp_cell(q.xy));
  let last = vec2i(gp.nodes) - 1;
  let from_ = u32(max(c.x - reach, 0));
  let to = u32(min(c.x + reach, last.x));
  var force = vec2f(0.0, crystal.b.y);
  var virial = 0.0;
  var near = 0.0;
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
      let push = d * (24.0 * core * core6 * (2.0 * core6 - 1.0) - PISTON_END / sqrt(r2));
      force += push;
      virial += 0.5 * d.x * push.x;
      if (r2 < CRYSTAL_BOND * CRYSTAL_BOND) {
        near += 1.0;
        heat += piston_unpack(gp_particles[2u * j + 1u].w).y;
      }
    }
  }
  let v = crystal_limit(q.zw + 0.5 * crystal.a.y * force);
  let old = gp_particles[2u * i + 1u];
  let shown = piston_unpack(old.w);
  let own = 0.5 * dot(v, v);
  // Shown only: half its own kinetic energy and half its neighbours' smoothed one.
  let mixed = vec2f(f32(near >= 4.0), mix(own, heat / max(near, 1.0), select(0.0, 0.5, near > 0.0)));
  let next = mix(shown, mixed, crystal.a.y / PISTON_SMOOTHING);
  crystal_state = i;
  crystal_mix(bitcast<u32>(q.x));
  gp_particles[2u * i + 1u] = vec4f(force, old.z, piston_pack(next.x, next.y, crystal_rand()));
  gauges[gp_cells() + i] += v.x * v.x + virial;
  gp_set(i, vec4f(q.xy, v));
}

// Once an advance: the pressure over its steps, by the virial theorem along the cylinder, and the atoms' means.
@compute @workgroup_size(1)
fn piston_gauge() {
  var sum = vec4f(0.0);
  for (var i = 0u; i < gp.count; i++) {
    let v = gp_get(i).zw;
    let held = gp_particles[2u * i + 1u];
    sum += vec4f(gauges[gp_cells() + i], 0.5 * dot(v, v), piston_unpack(held.w).x, held.z);
    gauges[gp_cells() + i] = 0.0;
  }
  let at = gp_cells() - 8u;
  if (crystal.steps > 0.0) { gauges[at] = sum.x / (crystal.steps * crystal.length * crystal.b.x); }
  gauges[at + 1u] = sum.y / f32(gp.count);
  gauges[at + 2u] = sum.z / f32(gp.count);
  gauges[at + 3u] = sum.w / f32(gp.count);
}

// Once an advance: each node's temperature from the atoms around it, weighted by a Gaussian; the glass's where there are none.
@compute @workgroup_size(8, 8)
fn piston_publish(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= gp.nodes)) { return; }
  let spread = max(1.0, 1.5 * crystal.a.x);
  let reach = i32(ceil(2.0 * spread));
  let last = vec2i(gp.nodes) - 1;
  var sum = 0.02 * crystal.a.w;
  var weight = 0.02;
  for (var y = max(i32(id.y) - reach, 0); y <= min(i32(id.y) + reach, last.y); y++) {
    let row = u32(y) * gp.nodes.x;
    let end = gp_range(row + u32(min(i32(id.x) + reach, last.x))).y;
    for (var s = gp_range(row + u32(max(i32(id.x) - reach, 0))).x; s < end; s++) {
      let j = gp_sorted(s);
      let d = (gp_get(j).xy - vec2f(id.xy)) / spread;
      let w = exp(-dot(d, d));
      sum += w * piston_unpack(gp_particles[2u * j + 1u].w).y;
      weight += w;
    }
  }
  current[id.y * gp.nodes.x + id.x] = sum / weight;
}

@compute @workgroup_size(8, 8)
fn piston_output(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= crystal.shape.nodes)) { return; }
  let index = id.y * crystal.shape.nodes.x + id.x;
  gridOutputs[output.offset + index] = current[index];
}
