// Sound over land: p_tt + γ p_t = c² ∇²p by the 4-4 scheme of grid-wave.wgsl, but the land is hard: nothing flows through
// a cell's side to rock, so a front comes back with its sign and a listener on the ground hears it. Every difference
// over such a side is 0, in the corrections too, which keeps the operator symmetric and the step stable.
// `kept` (the runtime's accumulator, which Restart clears) holds what a strike takes with it: plane 0 the latest change
// of pressure, which fades; plane 1 the land's depth in metres as the last flash found it, so a thing dragged during the
// thunder waits for the next strike; planes 2 to 5 how far four bolts are, and planes 6 to 9 what the nearest piece of each
// is, both in six bits a bolt and at half a cell's distance: a bolt's crooks are finer than its sound. Four planes hold
// the rows of one with twice the nodes each way.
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
  // `strikeItems` in runtime/storm-grid.ts. First what they do (0 pushes the air, 1 the same at a flash, 2 marks the bolt),
  // the bolt's place among the four and the number of groups. A group is the box around its 8 pieces, then for each its two
  // ends in metres from the picture's middle and above the ground, its push, its light and when it lights.
  items: array<vec4f, 4095>,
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
  let index = id.y * sound.shape.nodes.x + id.x;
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
    push = grid_plain_push(sound.shape, index, nu2);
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

const SOUND_METRES = 2000.0; // in a world unit

fn sound_fine(plane: u32, fine: vec2u) -> u32 {
  return plane * sound_count() + fine.y * 2u * sound.shape.nodes.x + fine.x;
}
fn sound_mark(at: u32, slot: u32, bits: u32) {
  kept[at] = f32((u32(kept[at]) & ~(63u << (6u * slot))) | (bits << (6u * slot)));
}

// A strike, added to the thunder that still runs. Its bolt pushes a pulse across every piece whose mean is 0, as a real
// one's is. In waves this long a piece's strength goes with its energy: a thin branch's shorter pulse lies mostly above
// what the cells carry.
var<workgroup> close: array<u32, 256>;
var<workgroup> closes: u32;

// Marks how far the bolt is from a place among the marks' nodes, and what its nearest piece is.
fn sound_light(fine: vec2u, at: vec2f, near: u32) {
  var least = 1e9;
  var far = 60.0;
  var lit = 0.0;
  for (var c = 0u; c < near; c++) {
    let first = 1u + 17u * close[c];
    for (var k = 0u; k < 8u; k++) {
      let piece = pokes.items[first + 1u + 2u * k];
      let more = pokes.items[first + 2u + 2u * k];
      let along = piece.zw - piece.xy;
      let off = at - piece.xy;
      // Beside a strong piece a weaker one does not show.
      let away = length(off - saturate(dot(off, along) / max(dot(along, along), 0.01)) * along);
      if (away - more.y < least) {
        least = away - more.y;
        far = away;
        lit = 8.0 * more.y + more.z;
      }
    }
  }
  let slot = u32(pokes.items[0].y);
  // Finer close by; 63 is out of reach.
  sound_mark(sound_fine(2u, fine), slot, select(63u, u32(round(62.0 * sqrt(far / 60.0))), far < 60.0));
  sound_mark(sound_fine(6u, fine), slot, u32(lit));
}

@compute @workgroup_size(8, 8)
fn sound_poke(
  @builtin(global_invocation_id) id: vec3u,
  @builtin(workgroup_id) tile: vec3u,
  @builtin(local_invocation_index) own: u32,
) {
  let head = pokes.items[0];
  let marks = head.x > 1.5;
  let sigma = sound.width * sound.metres;
  let reach = select(5.0 * sigma, 60.0 + sound.metres, marks);
  // Which groups come near these 64 cells: few of some hundred do.
  if (own == 0u) {
    let a = sound_place(vec2f(8u * tile.xy));
    let b = sound_place(vec2f(8u * tile.xy + 7u));
    var n = 0u;
    for (var g = 0u; g < u32(head.z); g++) {
      let box = pokes.items[1u + 17u * g];
      if (all(max(a, b) >= box.xy - reach) && all(min(a, b) <= box.zw + reach)) {
        close[n] = g;
        n++;
      }
    }
    closes = n;
  }
  let near = workgroupUniformLoad(&closes);
  if (any(id.xy >= sound.shape.nodes)) {
    return;
  }
  let index = id.y * sound.shape.nodes.x + id.x;
  if (marks) {
    for (var q = 0u; q < 4u; q++) {
      let part = vec2u(q & 1u, q >> 1u);
      sound_light(2u * id.xy + part, sound_place(vec2f(id.xy) + 0.5 * vec2f(part) - 0.25), near);
    }
    return;
  }
  let count = sound_count();
  let at = sound_place(vec2f(id.xy));
  let edge = 0.85 / sigma;
  var pulse = 0.0;
  for (var c = 0u; c < near; c++) {
    let first = 1u + 17u * close[c];
    for (var k = 0u; k < 8u; k++) {
      let piece = pokes.items[first + 1u + 2u * k];
      let more = pokes.items[first + 2u + 2u * k];
      let span = max(distance(piece.xy, piece.zw), 0.1);
      let along = (piece.zw - piece.xy) / span;
      let off = at - piece.xy;
      let s = dot(off, along);
      let across = (off.x * along.y - off.y * along.x) / sigma;
      if (abs(across) > 5.0) {
        continue;
      }
      // −σ²∇² of a smooth stroke, so the pieces join and hold no wave too short for the grid.
      let start = tanh(clamp(edge * s, -9.0, 9.0));
      let end = tanh(clamp(edge * (span - s), -9.0, 9.0));
      let bend = start * (1.0 - start * start) + end * (1.0 - end * end);
      pulse += more.x * exp(-across * across / 2.0) *
        (0.5 * (start + end) * (1.0 - across * across) + 0.7225 * bend);
    }
  }
  if (head.x > 0.5) {
    kept[count + index] = medium[index] * SOUND_METRES - sound_carve(at.x, at.y);
  }
  if (kept[count + index] > 0.0) {
    current[index] = 0.0;
    previous[index] = 0.0;
    third[index] = 0.0;
  } else {
    current[index] += pulse;
    previous[index] += pulse;
    third[index] += pulse;
  }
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
// the depth of the land's smooth slopes in metres, how much deeper the thunder found it (far below 0 before any), and the
// marks of the four bolts, whose nodes are twice as many each way.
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
  let land = medium[index] * SOUND_METRES;
  let found = kept[count + index];
  gridOutputs[to] = mix(previous[index], current[index], output.blend);
  gridOutputs[to + n] = mix(previous[index] - third[index], current[index] - previous[index], output.blend) *
    sound.width / sqrt(sound.courant2);
  gridOutputs[to + 2u * n] = kept[index];
  gridOutputs[to + 3u * n] = land;
  gridOutputs[to + 4u * n] = select(found - land + sound_carve(place.x, place.y), -1e4, found == 0.0);
  for (var q = 0u; q < 4u; q++) {
    let part = vec2u(q & 1u, q >> 1u);
    let fine = 2u * id.xy + part;
    let mark = output.offset + 5u * n + fine.y * 2u * size.x + fine.x;
    gridOutputs[mark] = kept[sound_fine(2u, 2u * p + part)];
    gridOutputs[mark + 4u * n] = kept[sound_fine(6u, 2u * p + part)];
  }
}
