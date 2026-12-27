// A radar's antenna as the drive of grid-wave.wgsl: a row of emitters that send a pulse one after the other, and then
// write down what they feel. `meanSquare` is its notebook (runtime/grid-solvers/radar.ts has the same words):
//   0 slices since the pulse began, 1 its number, 2 emitters, 3 its length in periods, 4 slices to write down,
//   from RADAR_ROW each emitter's cell and its delay in periods,
//   from RADAR_VAN_ATTA the middle of a Van Atta row in cells, its direction, its antennas (0 without one), the cells
//   between them, the slices a cable holds, and the slices it has run,
//   from RADAR_PUSH what comes out of each of its antennas' cables in the next slice,
//   from RADAR_CABLE what is on its way in each cable, 512 slices of room each,
//   from RADAR_HEARD each emitter's voltages, all of one after the other.
// wave.own: periods in a slice, what a unit of drive adds, and where the row's middle is in cells.

const RADAR_ROW = 8u;
const RADAR_VAN_ATTA = 72u;
const RADAR_PUSH = 80u;
const RADAR_CABLE = 96u;
const RADAR_HEARD = 8288u;
const RADAR_PLATE = 4.4; // waves from the middle of the metal behind the row to its end (`plateHalf` in model/radar.ts)

// A pulse of a few swings that swells and fades, so that it holds no wave too long or too short for the grid.
fn radar_swing(t: f32, length_: f32) -> f32 {
  let swell = sin(EM_PI * t / length_);
  return select(0.0, swell * swell * sin(EM_TAU * (t - 0.5 * length_)), t > 0.0 && t < length_);
}

// How much of a node belongs to antenna `k` of a Van Atta row: the antennas are pieces of a sheet a cell thick, end to end.
fn van_atta_share(p: vec2f, k: f32) -> f32 {
  let d = p - vec2f(meanSquare[RADAR_VAN_ATTA], meanSquare[RADAR_VAN_ATTA + 1u]);
  let on = vec2f(meanSquare[RADAR_VAN_ATTA + 2u], meanSquare[RADAR_VAN_ATTA + 3u]);
  let pitch = meanSquare[RADAR_VAN_ATTA + 5u];
  let middle = (k - 0.5 * (meanSquare[RADAR_VAN_ATTA + 4u] - 1.0)) * pitch;
  let along = clamp(0.5 * pitch + 0.5 - abs(dot(d, on) - middle), 0.0, 1.0);
  return along * max(1.0 - abs(d.y * on.x - d.x * on.y), 0.0);
}

// How much of a node belongs to the row, and what comes out of its antennas' cables there.
fn van_atta_at(p: vec2f) -> vec2f {
  let count = meanSquare[RADAR_VAN_ATTA + 4u];
  let d = p - vec2f(meanSquare[RADAR_VAN_ATTA], meanSquare[RADAR_VAN_ATTA + 1u]);
  let on = vec2f(meanSquare[RADAR_VAN_ATTA + 2u], meanSquare[RADAR_VAN_ATTA + 3u]);
  if (count == 0.0 || abs(d.y * on.x - d.x * on.y) >= 1.0) {
    return vec2f(0.0);
  }
  let at = floor(dot(d, on) / meanSquare[RADAR_VAN_ATTA + 5u] + 0.5 * count);
  var row = vec2f(0.0);
  for (var k = max(at - 1.0, 0.0); k <= min(at + 1.0, count - 1.0); k += 1.0) {
    row += van_atta_share(p, k) * vec2f(1.0, meanSquare[RADAR_PUSH + u32(k)]);
  }
  return row;
}

fn wave_drive(p: vec2i) -> f32 {
  return 2.0 * van_atta_at(vec2f(p)).y * sqrt(wave.courant2) + radar_drive(p);
}

fn radar_drive(p: vec2i) -> f32 {
  let off = vec2f(p) - wave.own.zw;
  if (abs(off.y) > 4.0) {
    return 0.0;
  }
  var drive = 0.0;
  let t = meanSquare[0] * wave.own.x;
  let count = u32(meanSquare[2]);
  for (var e = 0u; e < count; e++) {
    let at = RADAR_ROW + 4u * e;
    let d = vec2f(p) - vec2f(meanSquare[at], meanSquare[at + 1u]);
    if (dot(d, d) < 25.0 * WAVE_FOOTPRINT * WAVE_FOOTPRINT) {
      drive += wave.own.y * exp(-dot(d, d) / (2.0 * WAVE_FOOTPRINT * WAVE_FOOTPRINT)) *
        radar_swing(t - meanSquare[at + 2u], meanSquare[3]);
    }
  }
  return drive;
}

// Once all have sent, the antenna takes in what it hears, as a receiver that fits its antenna does: a sheet that resists as
// much as the air itself, a quarter wave before the plate, sends nothing back. Else each echo would set off again.
fn radar_sheet(p: vec2i) -> f32 {
  let off = abs(vec2f(p) - wave.own.zw);
  let count = u32(meanSquare[2]);
  if (off.y >= 1.0 || count == 0u ||
    meanSquare[0] * wave.own.x <= meanSquare[3] + max(meanSquare[RADAR_ROW + 2u], meanSquare[RADAR_ROW + 4u * count - 2u])) {
    return 0.0;
  }
  let courant = sqrt(wave.courant2);
  return (1.0 - off.y) * step(off.x, RADAR_PLATE * courant / wave.own.x) * courant;
}

// Metal begins between two cells, where its depth passes 0, a share `d` of a cell from the node. Holding the wave at 0
// there and not at the wall's node adds a spring of c² (1 - d) / d to the node. Taken half from the new level and half from
// the last one, it is stable however stiff. Without it a moving thing would jump from cell to cell, an eighth of a wave
// each, and its echo with it.
fn wave_edge(p: vec2i, index: u32, next: f32, walls: vec4f) -> f32 {
  // How fast the wave moves is taken over both slices too, so that a sheet on a single line of nodes is stable.
  let sheet = 0.5 * (radar_sheet(p) + van_atta_at(vec2f(p)).x * sqrt(wave.courant2));
  if (all(walls == vec4f(0.0))) {
    return (next + sheet * previous[index]) / (1.0 + sheet);
  }
  let here = medium[index];
  let depths = vec4f(
    medium[grid_index(wave.shape, p + vec2i(1, 0))],
    medium[grid_index(wave.shape, p - vec2i(1, 0))],
    medium[grid_index(wave.shape, p + vec2i(0, 1))],
    medium[grid_index(wave.shape, p - vec2i(0, 1))],
  );
  let d = clamp(-here / max(depths - here, vec4f(1e-9)), vec4f(0.001), vec4f(1.0));
  let spring = 0.5 * wave.courant2 * dot(walls, (1.0 - d) / d);
  return (next + (sheet - spring) * previous[index]) / (1.0 + sheet + spring);
}

// The notebook is no picture of the grid.
fn wave_keep(index: u32, next: f32, u: f32) {}

// Runs after every slice, one invocation for each emitter and each antenna of a Van Atta row.
@compute @workgroup_size(16)
fn radar_listen(@builtin(local_invocation_index) e: u32) {
  let heard = u32(meanSquare[0]);
  // The newest level around the emitter, weighted as it pushes.
  if (e < u32(meanSquare[2]) && heard < u32(meanSquare[4])) {
    let place = vec2f(meanSquare[RADAR_ROW + 4u * e], meanSquare[RADAR_ROW + 4u * e + 1u]);
    let low = vec2i(floor(place)) - 3;
    var voltage = 0.0;
    for (var k = 0; k < 64; k++) {
      let p = low + vec2i(k % 8, k / 8);
      let d = vec2f(p) - place;
      voltage += exp(-dot(d, d) / (2.0 * WAVE_FOOTPRINT * WAVE_FOOTPRINT)) * third[grid_index(wave.shape, p)];
    }
    // The drive's factor without the time step: the footprint's area and its gain.
    meanSquare[RADAR_HEARD + e * u32(meanSquare[4]) + heard] = voltage * wave.own.y / wave.courant2;
  }
  // A Van Atta antenna is a sheet that resists as much as the air, so it takes in all of a wave. What it takes in runs
  // down its cable, and what comes out of the cable drives it: then its force is twice that, less how fast the wave
  // moves there, and what goes into the cable is how fast the wave moves less what came out. No power is gained, for the
  // mean over the antenna squared is never more than the mean of the squares, if the speed is that of the same moment as
  // the force (`wave_edge`). Taken from the slice before, it lets a wave between the row and its bar grow without end.
  let count = u32(meanSquare[RADAR_VAN_ATTA + 4u]);
  let cable = max(min(u32(meanSquare[RADAR_VAN_ATTA + 6u]), 512u), 1u);
  let now = u32(meanSquare[RADAR_VAN_ATTA + 7u]) % cable;
  var came = 0.0;
  var next = 0.0;
  var speed = 0.0;
  if (e < count) {
    let on = vec2f(meanSquare[RADAR_VAN_ATTA + 2u], meanSquare[RADAR_VAN_ATTA + 3u]);
    let middle = vec2f(meanSquare[RADAR_VAN_ATTA], meanSquare[RADAR_VAN_ATTA + 1u]) +
      (f32(e) - 0.5 * (f32(count) - 1.0)) * meanSquare[RADAR_VAN_ATTA + 5u] * on;
    let low = vec2i(floor(middle)) - 5;
    var all = 1e-6;
    for (var k = 0; k < 144; k++) {
      let p = low + vec2i(k % 12, k / 12);
      let index = grid_index(wave.shape, p);
      let share = select(van_atta_share(vec2f(p), f32(e)), 0.0, grid_wall(index));
      all += share;
      speed += share * 0.5 * (third[index] - previous[index]);
    }
    speed /= all;
    came = meanSquare[RADAR_CABLE + 512u * (count - 1u - e) + now];
    next = meanSquare[RADAR_CABLE + 512u * (count - 1u - e) + (now + 1u) % cable];
  }
  storageBarrier();
  workgroupBarrier();
  if (e < count) {
    meanSquare[RADAR_CABLE + 512u * e + now] = speed - came;
    meanSquare[RADAR_PUSH + e] = next;
  }
  if (e == 0u) {
    meanSquare[0] += 1.0;
    meanSquare[RADAR_VAN_ATTA + 7u] = f32(now + 1u);
  }
}

// A new pulse goes into still air: an echo that is late from the last one would seem near.
@compute @workgroup_size(8, 8)
fn radar_poke(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= wave.shape.nodes)) {
    return;
  }
  let index = id.y * wave.shape.nodes.x + id.x;
  current[index] = 0.0;
  previous[index] = 0.0;
  third[index] = 0.0;
  let head = pokes.items[0];
  if (index < RADAR_ROW) {
    meanSquare[index] = array<f32, 8>(0.0, head.x, head.y, head.z, head.w, 0.0, 0.0, 0.0)[index];
  } else if (index < RADAR_VAN_ATTA) {
    meanSquare[index] = pokes.items[1u + (index - RADAR_ROW) / 4u][index % 4u];
  } else if (index > RADAR_VAN_ATTA + 6u && index < RADAR_HEARD) {
    meanSquare[index] = 0.0;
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

// The wave `s` slices after u_{n−1}, by the parabola through the three levels.
fn radar_at(p: vec2i, s: f32) -> f32 {
  let index = grid_index(wave.shape, p);
  let mean = 0.5 * (current[index] - third[index]);
  let bend = current[index] - 2.0 * previous[index] + third[index];
  return previous[index] + s * (mean + 0.5 * s * bend);
}

// The wave, then for the picture (`instruments`) the part of it that runs away from the antenna, the part that runs towards
// it, how deep the node lies in metal, and how fast it swallows waves. A wave that runs outwards falls in time as it rises outwards, one that comes
// back does both alike, so half the sum and half the difference of the two slopes tell them apart.
@compute @workgroup_size(8, 8)
fn radar_output(@builtin(global_invocation_id) id: vec3u) {
  let size = wave.shape.nodes - 2u * wave.shape.band;
  if (any(id.xy >= size)) {
    return;
  }
  let n = size.x * size.y;
  let to = output.offset + id.y * size.x + id.x;
  let p = vec2i(id.xy + wave.shape.band);
  let index = grid_index(wave.shape, p);
  let s = output.blend - 0.5;
  let turn = EM_TAU * wave.own.x; // in time a slice
  let k = turn / sqrt(wave.courant2); // along a cell
  let slope = vec2f(
    8.0 * (radar_at(p + vec2i(1, 0), s) - radar_at(p - vec2i(1, 0), s)) - radar_at(p + vec2i(2, 0), s) + radar_at(p - vec2i(2, 0), s),
    8.0 * (radar_at(p + vec2i(0, 1), s) - radar_at(p - vec2i(0, 1), s)) - radar_at(p + vec2i(0, 2), s) + radar_at(p - vec2i(0, 2), s),
  ) / (8.0 * sin(k) - sin(2.0 * k)) / 2.0;
  let rise = (0.5 * (current[index] - third[index]) + s * (current[index] - 2.0 * previous[index] + third[index])) / sin(turn);
  let out = vec2f(p) - wave.own.zw;
  let along = dot(slope, out) / max(length(out), 1.0);
  gridOutputs[to] = radar_at(p, s);
  gridOutputs[to + n] = 0.5 * (along - rise);
  gridOutputs[to + 2u * n] = 0.5 * (along + rise);
  gridOutputs[to + 3u * n] = medium[index];
  gridOutputs[to + 4u * n] = medium[2u * wave.shape.nodes.x * wave.shape.nodes.y + index];
}
