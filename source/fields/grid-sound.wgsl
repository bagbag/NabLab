// Sound over land: p_tt + γ p_t = c² ∇²p by the 4-4 scheme of grid-wave.wgsl, but the land is hard: nothing flows through
// a cell's side to rock, so a front comes back with its sign and a listener on the ground hears it. Every difference
// over such a side is 0, in the corrections too, which keeps the operator symmetric and the step stable.
// `kept` (the runtime's accumulator, which Restart clears) holds what a strike takes with it: plane 0 the latest change
// of pressure, which fades; from the flash on, plane 1 the land's depth in metres and plane 2 how close the bolt is. So a thing dragged during the thunder waits for the next strike.
// Composed after grid-common.wgsl; runtime/grid-solvers/sound.ts.

struct Sound {
  shape: GridShape,
  courant2: f32, // (c dt / h)²
  slice: f32, // dt in scene seconds
  bandRate: f32, // the open band's damping rate at its outer nodes, per scene second
  fade: f32, // what is left of the latest change after a slice
  metres: f32, // along a cell
  left: f32, // metres from the picture's middle to node column 0, below 0
  high: f32, // metres from the ground up to node row 0
  width: f32, // the pulse's σ in cells
}
struct GridPokes {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  items: array<vec4f, 64>, // x: metres from the picture's middle to the bolt's foot
}
@group(0) @binding(0) var<uniform> sound: Sound;
@group(0) @binding(1) var<storage, read_write> current: array<f32>;
@group(0) @binding(2) var<storage, read_write> previous: array<f32>;
@group(0) @binding(3) var<uniform> pokes: GridPokes;
@group(0) @binding(4) var<storage, read> medium: array<f32>;
@group(0) @binding(5) var<storage, read_write> third: array<f32>;
@group(0) @binding(6) var<storage, read_write> kept: array<f32>;
@group(0) @binding(7) var<storage, read_write> status: atomic<u32>;


fn grid_value(index: u32) -> f32 {
  return current[index];
}
fn grid_wall(index: u32) -> bool {
  return false;
}
fn sound_count() -> u32 {
  return sound.shape.nodes.x * sound.shape.nodes.y;
}

// The most a smooth slope loses, in metres.
const SOUND_ROUGH = 45.0;

// Cliffs with ledges between them, in metres off a smooth slope (`carve` in model/thunder-scene.ts).
fn sound_carve(x: f32, up: f32) -> f32 {
  if (up <= 0.0) {
    return 0.0;
  }
  let low = up + 40.0 * sin(x / 163.0 + 0.6) + 9.0 * sin(x / 41.0 + 1.7);
  let part = fract((low + 30.0 * sin(low / 83.0)) / 118.0);
  let step_ = select((part - 0.72) / 0.28, 1.0 - part / 0.72, part < 0.72);
  let rough = 4.0 * sin(x / 31.0 + up / 43.0) + 2.0 * sin(x / 11.0 - up / 15.0) + sin(x / 5.3 + up / 6.1);
  return saturate(up / 20.0) * (30.0 * step_ + 8.0 + rough);
}
fn sound_place(p: vec2f) -> vec2f {
  return vec2f(sound.left + p.x * sound.metres, sound.high - p.y * sound.metres);
}

fn sound_open(p: vec2i) -> bool {
  if (any(p < vec2i(0)) || any(p >= vec2i(sound.shape.nodes))) {
    return false;
  }
  return kept[sound_count() + u32(p.y) * sound.shape.nodes.x + u32(p.x)] <= 0.0;
}
fn sound_at(p: vec2i) -> f32 {
  return current[u32(p.y) * sound.shape.nodes.x + u32(p.x)];
}
// The second difference along an axis at an open cell.
fn sound_axis(p: vec2i, d: vec2i) -> f32 {
  let u = sound_at(p);
  var sum = 0.0;
  if (sound_open(p + d)) {
    sum += sound_at(p + d) - u;
  }
  if (sound_open(p - d)) {
    sum += sound_at(p - d) - u;
  }
  return sum;
}

@compute @workgroup_size(8, 8)
fn sound_step(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= sound.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let nx = sound.shape.nodes.x;
  let index = id.y * nx + id.x;
  let count = sound_count();
  let depth = kept[count + index];
  if (depth > 0.0) {
    third[index] = 0.0;
    return;
  }
  let u = current[index];
  let nu2 = sound.courant2;
  var push: f32;
  if (depth < -3.0 * sound.metres - SOUND_ROUGH && all(p > vec2i(1)) && all(p < vec2i(sound.shape.nodes) - 2)) {
    let s1 = current[index + 1u] + current[index - 1u] + current[index + nx] + current[index - nx];
    let s2 = current[index + 2u] + current[index - 2u] + current[index + 2u * nx] + current[index - 2u * nx];
    let sd = current[index + nx + 1u] + current[index + nx - 1u] + current[index - nx + 1u] + current[index - nx - 1u];
    push = nu2 * (s1 - 4.0 * u - (s2 - 4.0 * s1 + 12.0 * u) / 12.0) +
      nu2 * nu2 / 12.0 * (s2 + 2.0 * sd - 8.0 * s1 + 20.0 * u);
  } else {
    let across = sound_axis(p, vec2i(1, 0));
    let down = sound_axis(p, vec2i(0, 1));
    var bent = 0.0;
    var both = 0.0;
    for (var k = 0; k < 4; k++) {
      let d = select(vec2i(0, 1), vec2i(1, 0), k < 2) * select(1, -1, (k & 1) == 1);
      let q = p + d;
      if (sound_open(q)) {
        let along = sound_axis(q, abs(d));
        bent += along - select(down, across, k < 2);
        both += along + sound_axis(q, abs(d.yx)) - across - down;
      }
    }
    push = nu2 * (across + down - bent / 12.0) + nu2 * nu2 / 12.0 * both;
  }
  let band = grid_band_depth(sound.shape, p);
  var next = 2.0 * u - previous[index] + push;
  if (band > 0.0) {
    let keep = exp(-sound.bandRate * band * band * sound.slice);
    next = u + keep * (u - previous[index]) + sqrt(keep) * push;
  }
  third[index] = next;
  kept[index] = max(abs(next - u) * sound.width / sqrt(nu2), kept[index] * sound.fade);
  if (grid_runaway(next)) {
    atomicOr(&status, 1u);
  }
}

// The flash: what is left of older thunder goes, the land is taken as it stands, and the whole bolt pushes at once, a pulse
// across it whose mean is 0, as a real one's is. In waves this long a stroke's strength goes with its energy: a thin
// branch's shorter pulse lies mostly above what the cells carry.
@compute @workgroup_size(8, 8)
fn sound_poke(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= sound.shape.nodes)) {
    return;
  }
  let index = id.y * sound.shape.nodes.x + id.x;
  let count = sound_count();
  let place = sound_place(vec2f(id.xy));
  let depth = medium[index] * SOUND_METRES - sound_carve(place.x, place.y);
  let at = place - vec2f(pokes.items[pokes.count - 1u].x, 0.0);
  let sigma = sound.width * sound.metres;
  let edge = 0.85 / sigma;
  var glow = 0.0;
  var pulse = 0.0;
  if (depth <= 0.0 && all(at > SOUND_BOLT_LOW) && all(at < SOUND_BOLT_HIGH)) {
    for (var k = 0u; k < SOUND_PIECES; k++) {
      let piece = sound_bolt[k];
      let span = distance(piece.xy, piece.zw);
      let along = (piece.zw - piece.xy) / span;
      let off = at - piece.xy;
      let s = dot(off, along);
      let energy = sound_energy[k];
      glow = max(glow, sqrt(energy) * (1.0 - length(off - clamp(s, 0.0, span) * along) / 60.0));
      let across = (off.x * along.y - off.y * along.x) / sigma;
      if (energy < 0.05 || abs(across) > 5.0) {
        continue;
      }
      // −σ²∇² of a smooth stroke, so the pieces join and hold no wave too short for the grid.
      let start = tanh(clamp(edge * s, -9.0, 9.0));
      let end = tanh(clamp(edge * (span - s), -9.0, 9.0));
      let bend = start * (1.0 - start * start) + end * (1.0 - end * end);
      pulse += energy * exp(-across * across / 2.0) *
        (0.5 * (start + end) * (1.0 - across * across) + 0.7225 * bend);
    }
  }
  current[index] = pulse;
  previous[index] = pulse;
  third[index] = pulse;
  kept[index] = 0.0;
  kept[count + index] = depth;
  kept[2u * count + index] = max(glow, 0.0);
}

struct GridOutput {
  offset: u32,
  blend: f32,
  pad0: u32,
  pad1: u32,
}
@group(1) @binding(0) var<uniform> output: GridOutput;
@group(1) @binding(1) var<storage, read_write> gridOutputs: array<f32>;

// Published over the extent: the pressure; then for the picture (`instruments`) how fast it changes, the latest change,
// the land as it stands and as the thunder found it, both in metres of depth, and the bolt.
@compute @workgroup_size(8, 8)
fn sound_output(@builtin(global_invocation_id) id: vec3u) {
  let size = sound.shape.nodes - 2u * sound.shape.band;
  if (any(id.xy >= size)) {
    return;
  }
  let n = size.x * size.y;
  let to = output.offset + id.y * size.x + id.x;
  let p = id.xy + sound.shape.band;
  let index = p.y * sound.shape.nodes.x + p.x;
  let count = sound_count();
  let place = sound_place(vec2f(p));
  let now = medium[index] * SOUND_METRES - sound_carve(place.x, place.y);
  gridOutputs[to] = mix(previous[index], current[index], output.blend);
  gridOutputs[to + n] = mix(previous[index] - third[index], current[index] - previous[index], output.blend) *
    sound.width / sqrt(sound.courant2);
  gridOutputs[to + 2u * n] = kept[index];
  gridOutputs[to + 3u * n] = now;
  gridOutputs[to + 4u * n] = kept[count + index];
  gridOutputs[to + 5u * n] = kept[2u * count + index];
}
