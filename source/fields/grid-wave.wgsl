// Wave equation u_tt + γ u_t = (c0 / n)² ∇²u + Re s(t)·δ, kick-drift written on displacement levels: v_n = (u_n −
// u_{n−1}) / dt, so with a = e^(−γ dt), u_{n+1} = u_n + a (u_n − u_{n−1}) + √a (ν²/n² L4 u_n + (ν⁴/12) c² L2(c² L2 u_n)
// + dt² Re s·g), ν = c0 dt / h and c = 1/n: the modified-equation 4-4 scheme (Dablain), stable to ν = 1/√2. The drive
// stays second order.
// Three levels rotate: each slice reads `current` (u_n) and `previous` (u_{n−1}) and overwrites `third` (u_{n−2})
// with u_{n+1}, so between slices they hold the last three states; the output pass demodulates the two held states
// with their own v, which needs u_{n−2}. The index n ≥ 1 keeps c0 the fastest speed. Weighting the kick by the
// half-slice decay √a keeps every mode stable at any γ and time step below the limit (√a·K < 2(1 + a) whenever
// K < 4) and is second order in γ dt; an unweighted kick diverges once a < K_max/2 − 1, K_max = (16f² − 4f⁴)/3 at time
// step f, which heavy loss reaches above f ≈ 0.647 (fx-0ll review 4), so the slice depends on c0 alone (fx-yino).
// Open edges add graded damping in the band beyond the extent: γ = bandRate · depth², depth 0 at the extent to 1 at
// the outer nodes, with bandRate = 25 c0 / band width (runtime/grid-solvers/wave.ts).
// Composed after grid-common.wgsl, orbital.wgsl and emitter.wgsl (emitter_signal).

struct Wave {
  shape: GridShape,
  courant2: f32, // (c0 dt / h)²
  slice: f32, // dt in scene seconds
  bandRate: f32, // the open band's damping rate at its outer nodes, per scene second
  average: f32, // the mean-square EMA's weight per slice, 1 − e^(−dt / averaging time)
}
// A drop per item: centre in cells, amplitude, σ in cells.
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}
// One version of an emitter, packed by the host each frame (runtime/grid-webgpu.ts): a = waveform (bits), amplitude,
// carrier ω; b = end carrier, phase rate, window, drive (dt² over the footprint's area and gain); c = centre in cells,
// then its signal clock (time since its start) and fade-in clock; d.x = its fade-out clock, d.y its repeat (0: once). Clocks are at the frame's
// first slice, reduced in f64 on the host so f32 never holds raw scene seconds.
struct GridSource {
  a: vec4f,
  b: vec4f,
  c: vec4f,
  d: vec4f,
}
struct GridSources {
  count: u32,
  lockIn: u32, // 0: no steady reference emitter; 1: one; 2: every emitter is steady at its carrier
  omega: f32, // the reference's carrier
  clock: f32, // the reference's signal clock at the current level, wrapped by its period on the host
  items: array<GridSource>, // each emitter's newest version and the one it cross-fades from
}
// Slice k of the frame, through a dynamic offset into a buffer of 0, 1, 2, …: every writeBuffer lands before the
// submit, so the per-slice time cannot be written between dispatches.
struct GridSlice {
  k: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
}

@group(0) @binding(0) var<uniform> wave: Wave;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
// The medium pass's mapped inputs, one plane per role (runtime/grid-solvers/wave.ts), each 0 where its role is
// unbound: the walls input minus its level (a wall node where positive), the index input s ≥ 0 (index n = 1 + s) and
// the loss rate γ.
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
// Running mean (EMA) in grid time, updated every slice: the mean-square strength (fx-i3f9i), of |Z|² with one steady
// carrier (wave_phasor), whose 2ω part is zero, else of 2u², which shimmers.
@group(0) @binding(6) var<storage, read_write> meanSquare: array<f32>;
// Sticky: nonzero once a value ran away (grid_runaway); the adapter reads it back and halts the grid.
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;
@group(0) @binding(8) var<storage, read> sources: GridSources;
@group(0) @binding(9) var<uniform> sliceIndex: GridSlice;

const WAVE_FOOTPRINT = 0.7; // σ in cells (waveFootprint in runtime/grid-solvers/wave.ts)

fn grid_value(index: u32) -> f32 {
  return current[index];
}

fn grid_wall(index: u32) -> bool {
  return medium[index] > 0.0;
}

// The half-cosine over the emitter's 2.5-period switch-on: its fade-in after Restart (fx-zm8vy) or a change, and its
// fade-out as one minus it.
fn wave_fade(t: f32, omega: f32) -> f32 {
  let ramp = EM_RAMP_PERIODS * EM_TAU / omega;
  return select(select(0.5 - 0.5 * cos(EM_PI * t / ramp), 0.0, t <= 0.0), 1.0, t >= ramp);
}

// Σ dt²·Re s(t)·g over the emitters at this slice's grid time, g each one's normalized Gaussian footprint divided by
// its gain at the carrier; beyond 5σ (e^(−12.5)) a footprint is left out.
fn wave_drive(p: vec2i) -> f32 {
  let n = vec2f(wave.shape.nodes);
  let since = f32(sliceIndex.k) * wave.slice;
  var drive = 0.0;
  for (var e = 0u; e < sources.count; e++) {
    let s = sources.items[e];
    var d = vec2f(p) - s.c.xy;
    if (wave.shape.edges == 1u) {
      d -= n * round(d / n);
    }
    let r2 = dot(d, d);
    if (r2 >= 25.0 * WAVE_FOOTPRINT * WAVE_FOOTPRINT) {
      continue;
    }
    let em = Emitter(bitcast<u32>(s.a.x), s.a.yz, s.a.w, s.b.x, s.b.y, s.b.z, 0.0, s.d.y, vec3<f32>(0.0));
    let signal = emitter_signal(em, emitter_pulse_time(em, s.c.z + since));
    let fade = wave_fade(s.c.w + since, s.a.w) * (1.0 - wave_fade(s.d.x + since, s.a.w));
    drive += s.b.w * exp(-r2 / (2.0 * WAVE_FOOTPRINT * WAVE_FOOTPRINT)) * fade * signal.x;
  }
  return drive;
}

// One node of the 13-point neighbourhood: its value (0 at a wall node), 1 at a wall node else 0, and (1/n)².
fn wave_tap(p: vec2i) -> vec3f {
  let index = grid_index(wave.shape, p);
  let wall = grid_wall(index);
  let n = 1.0 + medium[wave.shape.nodes.x * wave.shape.nodes.y + index];
  return vec3f(select(current[index], 0.0, wall), select(0.0, 1.0, wall), 1.0 / (n * n));
}

@compute @workgroup_size(8, 8)
fn wave_step(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= wave.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * wave.shape.nodes.x + id.x;
  if (grid_wall(index)) {
    third[index] = 0.0;
    meanSquare[index] = 0.0;
    return;
  }
  let count = wave.shape.nodes.x * wave.shape.nodes.y;
  let u = current[index];
  let n = 1.0 + medium[count + index];
  let depth = grid_band_depth(wave.shape, p);
  let keep = exp(-(medium[2u * count + index] + wave.bandRate * depth * depth) * wave.slice);
  // The 13 nodes are loaded once. Walls follow grid_taps (grid-common.wgsl): a wall node reads 0, and behind one at
  // distance 1 the distance-2 tap reads −u (odd image); L2 at a wall node is 0, so the correction also stays blocked.
  let e = wave_tap(p + vec2i(1, 0));
  let w = wave_tap(p - vec2i(1, 0));
  let nn = wave_tap(p + vec2i(0, 1));
  let s = wave_tap(p - vec2i(0, 1));
  let ee = wave_tap(p + vec2i(2, 0)).x;
  let ww = wave_tap(p - vec2i(2, 0)).x;
  let nnn = wave_tap(p + vec2i(0, 2)).x;
  let ss = wave_tap(p - vec2i(0, 2)).x;
  let ne = wave_tap(p + vec2i(1, 1)).x;
  let nw = wave_tap(p + vec2i(-1, 1)).x;
  let se = wave_tap(p + vec2i(1, -1)).x;
  let sw = wave_tap(p + vec2i(-1, -1)).x;
  let far = select(ee, -u, e.y > 0.0) + select(ww, -u, w.y > 0.0) + select(nnn, -u, nn.y > 0.0) +
    select(ss, -u, s.y > 0.0);
  let l4 = (16.0 * (e.x + w.x + nn.x + s.x) - far - 60.0 * u) / 12.0;
  // c² L2 u at the four neighbours (0 at a wall) and the centre, then L2 of it: the (ν⁴/12) c² L2(c² L2 u) term.
  let le = select((ee + u + ne + se - 4.0 * e.x) * e.z, 0.0, e.y > 0.0);
  let lw = select((ww + u + nw + sw - 4.0 * w.x) * w.z, 0.0, w.y > 0.0);
  let ln = select((nnn + u + ne + nw - 4.0 * nn.x) * nn.z, 0.0, nn.y > 0.0);
  let ls = select((ss + u + se + sw - 4.0 * s.x) * s.z, 0.0, s.y > 0.0);
  let lc = (e.x + w.x + nn.x + s.x - 4.0 * u) / (n * n);
  let correction = wave.courant2 * wave.courant2 / 12.0 * (le + lw + ln + ls - 4.0 * lc) / (n * n);
  let next = u + keep * (u - previous[index]) +
    sqrt(keep) * (wave.courant2 / (n * n) * l4 + correction + wave_drive(p));
  third[index] = next;
  var strength = 2.0 * next * next;
  if (sources.lockIn == 2u) {
    let z = wave_phasor(next, u);
    strength = dot(z, z);
  }
  meanSquare[index] += wave.average * (strength - meanSquare[index]);
  if (grid_runaway(next)) {
    atomicOr(&status, 1u);
  }
}

// The two-sample phasor: Re Z = u and Re(Z·(1 − e^(iω dt))/dt) = v = (u − before)/dt give Z. Exact for the discrete
// steady state, since kick-drift makes v the backward difference of u.
fn wave_phasor(u: f32, before: f32) -> vec2f {
  let w = sources.omega * wave.slice;
  return vec2f(u, (u * (1.0 - cos(w)) - (u - before)) / -sin(w));
}

// Zero-mean Mexican hat (1 − s)·e^(−s), s = r²/2σ², added to every level so the drop starts at rest. Wall nodes stay
// at rest.
@compute @workgroup_size(8, 8)
fn wave_poke(@builtin(global_invocation_id) id: vec3u) {
  let index = id.y * wave.shape.nodes.x + id.x;
  if (any(id.xy >= wave.shape.nodes) || grid_wall(index)) {
    return;
  }
  let n = vec2f(wave.shape.nodes);
  var add = 0.0;
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    var d = vec2f(id.xy) - item.xy;
    if (wave.shape.edges == 1u) {
      d -= n * round(d / n);
    }
    let s = dot(d, d) / (2.0 * item.w * item.w);
    add += item.z * (1.0 - s) * exp(-s);
  }
  current[index] += add;
  previous[index] += add;
  third[index] += add;
  if (grid_runaway(current[index])) {
    atomicOr(&status, 1u);
  }
}

// The published outputs at word `offset` of the shared `gridOutputs`, the extent's nodes only (the open band is not
// published), in the row's order (gridOutputPlane in model/grid-field.ts): the value, u_{n−1} and u_n mixed by the
// leftover slice fraction so the picture lands on scene time one slice behind grid time; the mean-square strength;
// the lock-in amplitude, interleaved.
struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

// The lock-in amplitude A = Z·e^(iωt) at the state's reference clock t.
fn wave_lock_in(u: f32, before: f32, clock: f32) -> vec2f {
  return ho_multiply(wave_phasor(u, before), ho_phase(sources.omega * clock));
}

@compute @workgroup_size(8, 8)
fn wave_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = wave.shape.nodes - vec2u(2u * wave.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let index = (id.y + wave.shape.band) * wave.shape.nodes.x + id.x + wave.shape.band;
  let k = output.offset + id.y * extent.x + id.x;
  let count = extent.x * extent.y;
  gridOutputs[k] = mix(previous[index], current[index], output.blend);
  gridOutputs[k + count] = meanSquare[index];
  // Each held state demodulated at its own slice time, then blended: blending u and v first would ripple by about
  // (ω dt)²/8. Without a steady reference, sqrt of the mean square at zero phase, so |A|² stays the strength.
  var amplitude = vec2f(sqrt(max(meanSquare[index], 0.0)), 0.0);
  if (sources.lockIn != 0u) {
    amplitude = mix(
      wave_lock_in(previous[index], third[index], sources.clock - wave.slice),
      wave_lock_in(current[index], previous[index], sources.clock),
      output.blend,
    );
  }
  let pair = output.offset + 2u * count + 2u * (id.y * extent.x + id.x);
  gridOutputs[pair] = amplitude.x;
  gridOutputs[pair + 1u] = amplitude.y;
}
