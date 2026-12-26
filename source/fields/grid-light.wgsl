// Light as a wave: (1 + E) u_tt + P_tt = ∇²u with glass that rings along, P_tt / w0² + g P_t / w0 + P = D u (a Lorentz resonance),
// so its index rises towards blue and white light parts by itself. Units are cells and slices, light moving nu cells a
// slice: leapfrog in time and the 4th-order Laplacian in space, stable for the slice in model/light.ts. The lamp shines
// harmonics of one period only, so the last `SAMPLES` samples of u over that period hold each colour's
// amplitude exactly; the output pass reads them as light (model/light.ts lightTones).
// Composed after grid-common.wgsl.

struct Light {
  shape: GridShape,
  nu2: f32,
  constant: f32, // E, the glass's permittivity beyond 1 without its resonance
  resonant: f32, // D
  resonance2: f32, // w0² per slice²
  bandRate: f32, // the open band's damping per slice at its outer nodes
  stride: f32, // slices between samples
  slices: f32, // slices per period
  loss: f32, // g w0 / 2 per slice
  fill: u32, // the adapter's word
  walls: f32, // 1 with mirrors bound; without them no tap looks for one
}
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>,
}
struct Tone {
  amplitude: f32,
  number: f32, // wave number per cell
  harmonic: u32,
  pad0: u32,
  rgb: vec4f,
}
// The bound lamp in cells, packed by the host each frame (runtime/grid-solvers/light.ts). It shines one way: two
// lines `gap` apart, the rear one phased to cancel what goes backwards.
struct Lamp {
  center: vec2f,
  along: vec2f, // unit direction
  waist: f32, // the beam's half width at 1/e of its amplitude; 0 without a lamp
  bend: f32, // half the curvature of the wavefront: the beam gathers where it is positive
  gap: f32,
  age: f32, // slices since the lamp was switched on
  slice: u32, // the frame's first slice within the period
  slow: f32, // the time at which the output shows the wave, in slices within the period
  pad0: u32,
  pad1: u32,
  tones: array<Tone, 12>,
}
struct GridSlice {
  k: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
}

@group(0) @binding(0) var<uniform> light: Light;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
// Planes: how much of each cell is glass, and mirrors where positive.
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
// Planes: P, the P before it, then the samples.
@group(0) @binding(6) var<storage, read_write> stores: array<f32>;
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;
@group(0) @binding(8) var<storage, read> lamp: Lamp;
@group(0) @binding(9) var<uniform> sliceIndex: GridSlice;

const SAMPLES = 28u; // lightSamples
const TAU = 6.283185307179586;
const FOOTPRINT = 0.7; // σ of each lamp line in cells
const RAMP = 200.0; // slices of switch-on

fn grid_value(index: u32) -> f32 {
  return current[index];
}
fn grid_wall(index: u32) -> bool {
  return light.walls > 0.0 && medium[light.shape.nodes.x * light.shape.nodes.y + index] > 0.0;
}

// grid_taps and grid_laplacian without their edge arithmetic, which costs most of a slice and only the outer nodes need.
fn light_taps(index: u32, near: u32, far: u32) -> vec2f {
  if (grid_wall(near)) {
    return vec2f(0.0, -current[index]);
  }
  return vec2f(current[near], select(current[far], 0.0, grid_wall(far)));
}
fn light_laplacian(p: vec2i, index: u32) -> f32 {
  if (any(p < vec2i(2)) || any(p >= vec2i(light.shape.nodes) - 2)) {
    return grid_laplacian(light.shape, p);
  }
  let row = light.shape.nodes.x;
  let taps = light_taps(index, index - 1u, index - 2u) + light_taps(index, index + 1u, index + 2u) +
    light_taps(index, index - row, index - 2u * row) + light_taps(index, index + row, index + 2u * row);
  return (16.0 * taps.x - taps.y - 60.0 * current[index]) / 12.0;
}

fn lamp_drive(p: vec2f, slice: u32) -> f32 {
  let d = p - lamp.center;
  let along = dot(d, lamp.along);
  let across = dot(d, vec2f(-lamp.along.y, lamp.along.x));
  if (along < -lamp.gap - 3.5 || along > 3.5 || abs(across) >= 2.6 * lamp.waist) {
    return 0.0;
  }
  let shape = exp(-across * across / (lamp.waist * lamp.waist)) / (sqrt(TAU) * FOOTPRINT);
  let front = exp(-along * along / (2.0 * FOOTPRINT * FOOTPRINT));
  let back = along + lamp.gap;
  let rear = exp(-back * back / (2.0 * FOOTPRINT * FOOTPRINT));
  let period = u32(light.slices);
  var drive = 0.0;
  for (var k = 0u; k < 12u; k++) {
    let tone = lamp.tones[k];
    let phase = TAU * f32((tone.harmonic * slice) % period) / light.slices +
      tone.number * lamp.bend * across * across;
    drive += tone.amplitude * (front * cos(phase) - rear * cos(phase - tone.number * lamp.gap));
  }
  let on = clamp((lamp.age + f32(sliceIndex.k)) / RAMP, 0.0, 1.0);
  return shape * drive * on * on * (3.0 - 2.0 * on);
}

@compute @workgroup_size(8, 8)
fn light_step(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= light.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = id.y * light.shape.nodes.x + id.x;
  let count = light.shape.nodes.x * light.shape.nodes.y;
  let u = current[index];
  let slice = (lamp.slice + sliceIndex.k) % u32(light.slices);
  let stride = u32(light.stride);
  if (slice % stride == 0u) {
    stores[(2u + slice / stride) * count + index] = u;
  }
  if (grid_wall(index)) {
    third[index] = 0.0;
    return;
  }
  let glass = medium[index];
  var kick = 0.0;
  if (glass > 0.0) {
    let now = stores[index];
    let before = stores[count + index];
    let after = (light.resonance2 * (light.resonant * glass * u - now) + 2.0 * now - before * (1.0 - light.loss)) /
      (1.0 + light.loss);
    kick = after - 2.0 * now + before;
    stores[count + index] = now;
    stores[index] = after;
  } else if (slice % stride == 0u) {
    // Glass that moved away takes its ringing along.
    stores[index] = 0.0;
    stores[count + index] = 0.0;
  }
  let depth = grid_band_depth(light.shape, p);
  let keep = exp(-light.bandRate * depth * depth);
  let force = light.nu2 * light_laplacian(p, index) - kick + lamp_drive(vec2f(p), slice);
  let next = u + keep * (u - previous[index]) + sqrt(keep) * force / (1.0 + glass * light.constant);
  third[index] = next;
  if (grid_runaway(next)) {
    atomicOr(&status, 1u);
  }
}

// A drop of light: the wave grid's zero-mean Mexican hat.
@compute @workgroup_size(8, 8)
fn light_poke(@builtin(global_invocation_id) id: vec3u) {
  let index = id.y * light.shape.nodes.x + id.x;
  if (any(id.xy >= light.shape.nodes) || grid_wall(index)) {
    return;
  }
  var add = 0.0;
  for (var k = 0u; k < pokes.count; k++) {
    let item = pokes.items[k];
    let d = vec2f(id.xy) - item.xy;
    let s = dot(d, d) / (2.0 * item.w * item.w);
    add += item.z * (1.0 - s) * exp(-s);
  }
  current[index] += add;
  previous[index] += add;
}

struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

// The published outputs in the row's order: the wave in slow motion, the light's brightness, then its linear red, green
// and blue. The samples go through one Goertzel recurrence per tone.
@compute @workgroup_size(8, 8)
fn light_output(@builtin(global_invocation_id) id: vec3u) {
  let extent = light.shape.nodes - vec2u(2u * light.shape.band);
  if (any(id.xy >= extent)) {
    return;
  }
  let index = (id.y + light.shape.band) * light.shape.nodes.x + id.x + light.shape.band;
  let count = light.shape.nodes.x * light.shape.nodes.y;
  let harmonics = mat3x4f(15.0, 16.0, 17.0, 18.0, 19.0, 20.0, 21.0, 22.0, 23.0, 24.0, 25.0, 26.0);
  var c = mat3x4f();
  var s = mat3x4f();
  var one = mat3x4f();
  var two = mat3x4f();
  for (var v = 0; v < 3; v++) {
    c[v] = cos(TAU / f32(SAMPLES) * harmonics[v]);
    s[v] = sin(TAU / f32(SAMPLES) * harmonics[v]);
  }
  for (var j = 0u; j < SAMPLES; j++) {
    let x = stores[(2u + j) * count + index];
    let a = x + 2.0 * c[0] * one[0] - two[0];
    let b = x + 2.0 * c[1] * one[1] - two[1];
    let d = x + 2.0 * c[2] * one[2] - two[2];
    two = one;
    one = mat3x4f(a, b, d);
  }
  var wave = 0.0;
  var color = vec3f(0.0);
  let turn = TAU * lamp.slow / light.slices;
  for (var v = 0; v < 3; v++) {
    // Σ x e^(−iθj) with a real x: (cos θ, sin θ) s₁ − (1, 0) s₂.
    let re = 2.0 / f32(SAMPLES) * (c[v] * one[v] - two[v]);
    let im = 2.0 / f32(SAMPLES) * (s[v] * one[v]);
    let power = re * re + im * im;
    wave += dot(re, cos(turn * harmonics[v])) - dot(im, sin(turn * harmonics[v]));
    for (var k = 0; k < 4; k++) {
      color += power[k] * lamp.tones[4 * v + k].rgb.xyz;
    }
  }
  let nodes = extent.x * extent.y;
  let at = output.offset + id.y * extent.x + id.x;
  gridOutputs[at] = wave;
  gridOutputs[at + nodes] = dot(color, vec3f(0.2126, 0.7152, 0.0722));
  gridOutputs[at + 2u * nodes] = color.r;
  gridOutputs[at + 3u * nodes] = color.g;
  gridOutputs[at + 4u * nodes] = color.b;
}
