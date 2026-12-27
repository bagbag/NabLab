// The echo of rain as the sum of the waves of single drops at the antenna (runtime/rain-grid.ts). A drop is not kept: it
// comes out of a hash of its cell, a direction of the beam by a gate of 250 m, and stands for all of its size there. Its
// wave has the phase of its true distance, which a few pulses later is another one since it moves. What each takes out of
// the beam weakens all behind it. So flicker, hiding, the ring of melting snow and what big drops do come out of the sum and are put in nowhere.

@group(0) @binding(0) var<uniform> sky: Sky;
// By kind (drop, hailstone, then flakes by their depth below 0 °C) and width: echo re and im, and mm² taken out
// (`dropTable` in model/rain.ts).
@group(0) @binding(1) var<storage, read> table: array<f32>;
// How high the beam's wave still is at a cell, how high the ground's echo there, mm of rain an hour and hail.
@group(0) @binding(2) var<storage, read_write> path: array<vec4f>;
// The echo of a cell in mm⁶/m³, the scene second it was heard, and how fast in m/s it goes away from the radar.
@group(0) @binding(3) var<storage, read_write> echo: array<vec4f>;
@group(0) @binding(4) var land: texture_2d<f32>;
@group(0) @binding(5) var rain: texture_2d<f32>;
@group(0) @binding(6) var smooth_: sampler;

const PULSES = 32;
const DROPS = 8;
const STONES = 4;
const SIZES = 512.0;
const WIDEST = vec2f(10.0, 40.0);
// Where the table of sizes ends, in mean widths.
const TAIL = 16.0;
// The mean square of the shapes of beam and pulse over all places, so that even rain reads its own strength.
const SHARE = 1.0645 * 0.75;

fn land_at(p: vec2f) -> vec4f {
  return textureSampleLevel(land, smooth_, p / LAND + 0.5, 0.0);
}

struct Drop {
  re: f32,
  im: f32,
  // Root of how many it stands for in a cubic metre.
  many: f32,
  // What they take out of the beam, a metre.
  out: f32,
  // Where in its cell, along and across.
  along: f32,
  side: f32,
  // Turns of its wave at the antenna, and how many more a pulse later.
  turns: f32,
  step: f32,
}
fn drop(ray: i32, gate: i32, j: i32, fall: vec2f) -> Drop {
  let stone = j >= DROPS;
  var h = rain_hash(u32(ray), u32(gate), u32(j), u32(sky.beam.w));
  let a = rain_part(h);
  h = rain_next(h);
  let along = rain_part(h);
  h = rain_next(h);
  let side = rain_part(h);
  h = rain_next(h);
  let far = rain_part(h);
  h = rain_next(h);
  let around = rain_part(h);
  let steps = select(f32(DROPS), f32(STONES), stone);
  // Each takes its own share of all sizes. Marshall and Palmer 1948 for drops, wider ones being fewer at the same rain,
  // and Cheng and English 1983 for hail.
  let x = TAIL * (f32(select(j, j - DROPS, stone)) + a) / steps;
  var slope = 0.22;
  var many = fall.y * 115.0 * pow(slope, 3.63);
  if (!stone) {
    slope = 4.1 * pow(max(fall.x, 1e-3), -0.21) / sky.air.y;
    many = fall.x * pow(slope, 4.67) / 0.10531;
  }
  let width = x / slope;
  let most = select(WIDEST.x, WIDEST.y, stone);
  var made: Drop;
  if (width >= most || many <= 0.0) {
    return made;
  }
  let bell = sqrt(-2.0 * log(1.0 - far));
  // The beam has it at any height within its width, and it is what it is at that height: a drop, a melting flake or snow.
  let metres = (f32(gate) + along) * GATE * 1000.0;
  let high = TOWER + metres * (sky.count.w + metres / BEND + 0.5 * HALF * bell * sin(TAU * around));
  let layer = max(0.0, (FREEZING - high) / MELT_STEP);
  var row = select(0.0, 1.0, stone);
  if (!stone && layer < MELT_STEPS) {
    row = 2.0 + floor(layer);
  }
  let word = 3u * u32(row * SIZES + floor(width / most * SIZES));
  made.re = table[word];
  made.im = table[word + 1u];
  let count = many * exp(-x) * TAIL / steps / slope;
  made.many = sqrt(count);
  made.out = count * table[word + 2u] * 1e-6;
  made.along = along;
  made.side = side;
  // A gate holds a whole number of half waves, so a cell starts at phase 0.
  made.turns = fract(along * 5e5 / sky.air.w);
  let turn = (f32(ray) + 0.5) / f32(RAYS) * TAU;
  let wind = sky.wind.x * dot(WINDWARD, vec2f(sin(turn), -cos(turn))) + 1.5 * bell * cos(TAU * around);
  made.step = 2000.0 * wind * PULSE_SECONDS / sky.air.w;
  return made;
}

// Follows the beam outwards along one direction: rain and ground weaken it cell by cell.
@compute @workgroup_size(1)
fn rain_path(@builtin(global_invocation_id) id: vec3u) {
  let ray = (i32(sky.beam.y) - 1 + i32(id.x) + RAYS) % RAYS;
  let turn = (f32(ray) + 0.5) / f32(RAYS) * TAU;
  let way = vec2f(sin(turn), -cos(turn));
  let antenna = land_at(vec2f(0.0)).x + TOWER;
  let up = sky.count.w;
  var lost = 0.0;
  var ridge = -1.0;
  var before = antenna - TOWER;
  for (var gate = 0; gate < GATES; gate++) {
    let far = (f32(gate) + 0.5) * GATE;
    let p = way * far;
    let ground = land_at(p);
    let metres = far * 1000.0;
    // As the beam sees it over the round Earth, whose air bends it a little down.
    let slope = (ground.x - antenna) / metres - metres / BEND;
    var spot = 0.0;
    if (slope >= ridge && gate > 3) {
      // Rough ground throws back as much as it faces the beam (constant gamma: -10 dB on wooded hills, -20 dB on plains,
      // next to nothing on water).
      let facing = clamp((ground.x - before) / (GATE * 1000.0) - slope, 0.0, 1.0);
      let rough = mix(0.01, 0.1, smoothstep(180.0, 380.0, ground.x)) * (1.0 - 0.98 * ground.z);
      let wave = sky.air.w * 1e-3;
      let across = exp(-2.0 * (slope - up) * (slope - up) / (HALF * HALF));
      spot = rough * facing * across * wave * wave * wave * wave * 3.51e15 / (metres * TAU / f32(RAYS));
    }
    ridge = max(ridge, slope);
    before = ground.x;
    let high = (ridge - up) / HALF;
    let open = 0.5 - 0.5 * tanh(1.2 * high);
    let fall = textureSampleLevel(rain, smooth_, p / SKY + 0.5, 0.0).xy;
    path[ray * GATES + gate] = vec4f(exp(-lost) * open, exp(-lost) * sqrt(spot), fall);
    if (fall.x > 0.0) {
      var took = 0.0;
      for (var j = 0; j < DROPS + select(0, STONES, fall.y > 0.0); j++) {
        took += drop(ray, gate, j, fall).out;
      }
      // There and back in power is once in height.
      lost += took * GATE * 1000.0;
    }
  }
}

// What the antenna hears from each gate of a direction, over all its pulses.
@compute @workgroup_size(60)
fn rain_listen(@builtin(global_invocation_id) id: vec3u) {
  let to = i32(id.x);
  let ray = (i32(sky.beam.y) + i32(id.y)) % RAYS;
  var sums: array<vec2f, PULSES>;
  for (var b = -1; b <= 1; b++) {
    let there = (ray + b + RAYS) % RAYS;
    for (var o = -1; o <= 1; o++) {
      let gate = to + o;
      if (gate < 0 || gate >= GATES) { continue; }
      let cell = path[there * GATES + gate];
      let drops = select(0, DROPS + select(0, STONES, cell.w > 0.0), cell.z > 0.0);
      for (var j = 0; j < drops; j++) {
        let one = drop(there, gate, j, cell.zw);
        let x = one.along - 0.5 + f32(o);
        if (one.many <= 0.0 || abs(x) >= 1.0) { continue; }
        let side = f32(b) + one.side - 0.5;
        let c = cos(0.25 * TAU * x);
        let high = cell.x * one.many * c * c * exp(-1.385 * side * side);
        let turn = vec2f(cos(TAU * one.turns), -sin(TAU * one.turns));
        var wave = high * vec2f(one.re * turn.x - one.im * turn.y, one.re * turn.y + one.im * turn.x);
        let step = vec2f(cos(TAU * one.step), -sin(TAU * one.step));
        for (var pulse = 0; pulse < PULSES; pulse++) {
          sums[pulse] += wave;
          wave = vec2f(wave.x * step.x - wave.y * step.y, wave.x * step.y + wave.y * step.x);
        }
      }
      // Six spots of ground, which stand still.
      for (var j = 0; j < select(0, 6, cell.y > 0.0); j++) {
        var h = rain_hash(u32(there), u32(gate), u32(j), 77u);
        let x = rain_part(h) - 0.5 + f32(o);
        h = rain_next(h);
        let side = f32(b) + rain_part(h) - 0.5;
        h = rain_next(h);
        if (abs(x) >= 1.0) { continue; }
        let c = cos(0.25 * TAU * x);
        let high = cell.y / sqrt(6.0) * c * c * exp(-1.385 * side * side);
        let turns = TAU * rain_part(h);
        for (var pulse = 0; pulse < PULSES; pulse++) {
          sums[pulse] += high * vec2f(cos(turns), sin(turns));
        }
      }
    }
  }
  // What stands still comes back the same from every pulse, so a receiver can take it out, though never all of it. Rain
  // is another one a few pulses later and loses next to nothing.
  var still = vec2f(0.0);
  for (var pulse = 0; pulse < PULSES; pulse++) { still += sums[pulse] / f32(PULSES); }
  // The receiver's own noise: as much as rain of -10 dBZ at the far edge.
  let far = (f32(to) + 0.5) / f32(GATES);
  let hiss = far * sqrt(0.1 * SHARE);
  var power = 0.0;
  // How the wave turns from each pulse to the next: all that is known of the speed. Half a turn either way looks the same.
  var turned = vec2f(0.0);
  var last = vec2f(0.0);
  for (var pulse = 0; pulse < PULSES; pulse++) {
    let h = rain_hash(u32(ray), u32(to), u32(pulse) + 1000u, u32(sky.beam.w));
    let size = hiss * sqrt(-log(1.0 - rain_part(h)));
    let turns = TAU * rain_part(rain_next(h));
    let heard = sums[pulse] - sky.wind.z * still + size * vec2f(cos(turns), sin(turns));
    power += dot(heard, heard);
    turned += vec2f(dot(last, heard), last.y * heard.x - last.x * heard.y);
    last = heard;
  }
  let speed = atan2(turned.y, turned.x) / TAU * sky.air.w / (2000.0 * PULSE_SECONDS);
  echo[ray * GATES + to] = vec4f(power / f32(PULSES) / SHARE, sky.air.x, speed, 0.0);
}
