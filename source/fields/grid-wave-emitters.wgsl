// Emitters as the drive of grid-wave.wgsl, with the strength and the lock-in amplitude of what they fill the grid with.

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
@group(0) @binding(8) var<storage, read> sources: GridSources;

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

// A wall fills whole cells.
fn wave_edge(p: vec2i, index: u32, next: f32, walls: vec4f) -> f32 {
  return next;
}

// Running mean (EMA) in grid time, updated every slice: the mean-square strength (fx-i3f9i), of |Z|² with one steady
// carrier (wave_phasor), whose 2ω part is zero, else of 2u², which shimmers. Walls hold none.
fn wave_keep(index: u32, next: f32, u: f32) {
  if (grid_wall(index)) {
    meanSquare[index] = 0.0;
    return;
  }
  var strength = 2.0 * next * next;
  if (sources.lockIn == 2u) {
    let z = wave_phasor(next, u);
    strength = dot(z, z);
  }
  meanSquare[index] += wave.average * (strength - meanSquare[index]);
}

// The two-sample phasor: Re Z = u and Re(Z·(1 − e^(iω dt))/dt) = v = (u − before)/dt give Z. Exact for the discrete
// steady state, since kick-drift makes v the backward difference of u.
fn wave_phasor(u: f32, before: f32) -> vec2f {
  let w = sources.omega * wave.slice;
  return vec2f(u, (u * (1.0 - cos(w)) - (u - before)) / -sin(w));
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
