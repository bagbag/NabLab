// A radar's antenna as the drive of grid-wave.wgsl: a row of emitters that send a pulse one after the other, and then
// write down what they feel. `meanSquare` is its notebook (runtime/grid-solvers/radar.ts has the same words):
//   0 slices since the pulse began, 1 its number, 2 emitters, 3 its length in periods, 4 slices to write down,
//   from RADAR_ROW each emitter's cell and its delay in periods,
//   from RADAR_HEARD each emitter's voltages, all of one after the other.
// wave.own: periods in a slice, what a unit of drive adds, and where the row's middle is in cells.

const RADAR_ROW = 8u;
const RADAR_HEARD = 72u;
const RADAR_PLATE = 4.4; // waves from the middle of the metal behind the row to its end (`plateHalf` in model/radar.ts)

// A pulse of a few swings that swells and fades, so that it holds no wave too long or too short for the grid.
fn radar_swing(t: f32, length_: f32) -> f32 {
  let swell = sin(EM_PI * t / length_);
  return select(0.0, swell * swell * sin(EM_TAU * (t - 0.5 * length_)), t > 0.0 && t < length_);
}

fn wave_drive(p: vec2i) -> f32 {
  let off = vec2f(p) - wave.own.zw;
  if (abs(off.y) > 4.0) {
    return 0.0;
  }
  var drive = 0.0;
  let t = meanSquare[0] * wave.own.x;
  let count = u32(meanSquare[2]);
  // Once all have sent, the antenna takes in what it hears, as a receiver that fits its antenna does: a sheet that resists as
  // much as the air itself, a quarter wave before the plate, sends nothing back. Else each echo would set off again.
  if (count > 0u && t > meanSquare[3] + max(meanSquare[RADAR_ROW + 2u], meanSquare[RADAR_ROW + 4u * count - 2u])) {
    let index = grid_index(wave.shape, p);
    let ends = RADAR_PLATE * sqrt(wave.courant2) / wave.own.x;
    let sheet = max(1.0 - abs(off.y), 0.0) * step(abs(off.x), ends);
    return -sheet * sqrt(wave.courant2) * (current[index] - previous[index]);
  }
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

// The notebook is no picture of the grid.
fn wave_keep(index: u32, next: f32, u: f32) {}

// Runs after every slice: the newest level around each emitter, weighted as the emitter pushes.
@compute @workgroup_size(1)
fn radar_listen() {
  let heard = u32(meanSquare[0]);
  if (heard < u32(meanSquare[4])) {
    for (var e = 0u; e < u32(meanSquare[2]); e++) {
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
  }
  meanSquare[0] += 1.0;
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
  } else if (index < RADAR_HEARD) {
    meanSquare[index] = pokes.items[1u + (index - RADAR_ROW) / 4u][index % 4u];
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
// it, and how deep the node lies in a thing. A wave that runs outwards falls in time as it rises outwards, one that comes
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
}
