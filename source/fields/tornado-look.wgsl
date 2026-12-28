// What the picture of the whirlwind reads, worked out from its air once a frame: the pull of low pressure, dust and the light
// that reaches them, smooth at half the air's cells; the wind; how far the air has carried its cloud. And the loose
// things that fly.

const LOAD = ACROSS * ACROSS * UP;
const SMOOTH = vec3f(f32(ACROSS), f32(ACROSS), f32(UP));

struct Piece {
  /** Where it belongs, and what it is: 0 a sheet of the roof, 1 a rail of the fence, 2 a bale, 3 straw, 4 boards of the wall, 5 a twig, 6 a post of the fence, 7 a frame of the power line; from CLOD on by name. */
  home: vec3f,
  kind: f32,
  size: vec2f,
  turn: f32,
  seed: f32,
}
struct Flight {
  /** Of what falls over or folds: which way. Of a turbine: where it looks, how fast its rotor turns and how far its tower leans. */
  at: vec3f,
  /** 0 in its place, 1 in the air, 2 on the ground. Of a wall: 3 it folds, 4 it lies at its foot. Of a turbine: `mill`. */
  state: f32,
  /** Of a turbine: which way its tower falls, and how fast. */
  speed: vec3f,
  /** Of what falls over, folds or rolls: how far. Of a turbine: the rotor's angle. */
  turned: f32,
}
struct Hour {
  /** Where the storm stands over the land, and how fast it goes. */
  place: vec2f,
  moves: vec2f,
  time: f32,
}

@group(0) @binding(0) var smoothly: sampler;
@group(0) @binding(1) var<storage, read> air: array<vec4f>;
@group(0) @binding(2) var<storage, read> swirl: array<vec4f>;
@group(0) @binding(3) var<storage, read> pressure: array<f32>;
@group(0) @binding(4) var<storage, read> pieces: array<Piece>;
@group(0) @binding(5) var<storage, read_write> flights: array<Flight>;
@group(0) @binding(6) var<storage, read_write> around: array<f32, 1>;
@group(0) @binding(7) var<uniform> hour: Hour;
@group(1) @binding(0) var wind_out: texture_storage_3d<rgba16float, write>;
@group(1) @binding(1) var first_out: texture_storage_3d<rgba16float, write>;
@group(1) @binding(2) var second_out: texture_storage_3d<rgba16float, write>;
@group(1) @binding(3) var rough_out: texture_storage_3d<rgba16float, write>;
@group(2) @binding(0) var rough_in: texture_3d<f32>;
@group(2) @binding(1) var light_out: texture_storage_3d<rgba16float, write>;
@group(2) @binding(2) var light_in: texture_3d<f32>;
@group(2) @binding(3) var fine_out: texture_storage_3d<rgba16float, write>;
@group(3) @binding(0) var<storage, read_write> felt: array<vec2f>;
@group(3) @binding(1) var felt_out: texture_storage_2d<rgba16float, write>;
@group(3) @binding(3) var<storage, read_write> reading: array<atomic<u32>, 4>;
@group(3) @binding(2) var noise_out: texture_storage_3d<rgba8unorm, write>;

fn cell(q: vec3i) -> i32 { return (q.z * ACROSS + q.y) * ACROSS + q.x; }

/** The pressure has no level of its own: its mean along two walls counts as none. */
@compute @workgroup_size(1)
fn level_out() {
  var sum = 0.0;
  for (var k = 0; k < UP; k += 1) {
    for (var i = 0; i < ACROSS; i += 4) {
      sum += pressure[cell(vec3i(i, 0, k))] + pressure[cell(vec3i(i, ACROSS - 1, k))];
    }
  }
  around[0] = sum / f32(UP * ACROSS / 2);
}

@compute @workgroup_size(4, 4, 4)
fn publish(@builtin(global_invocation_id) id: vec3u) {
  let q = vec3i(id);
  let o = cell(q);
  let here = air[o].xyz;
  var far = here;
  if (q.x < ACROSS - 1) { far.x = air[o + 1].x; }
  if (q.y < ACROSS - 1) { far.y = air[o + ACROSS].y; }
  if (q.z < UP - 1) { far.z = air[o + ACROSS * ACROSS].z; }
  textureStore(wind_out, q, vec4f(0.5 * (here + far), 0.0));
  // With the two swirls ride the fall of the pressure and how cold the air is.
  let pull = around[0] - pressure[o];
  textureStore(first_out, q, vec4f(swirl[o].xyz, pull));
  textureStore(second_out, q, vec4f(swirl[LOAD + o].xyz, air[LOAD + o].x));
  textureStore(rough_out, q, vec4f(pull, air[LOAD + o].y, 0.0, 0.0));
}

/** Smooth (cubic) between the cells: no kink of theirs may show at an edge of the cloud. */
fn cubic(at: vec3f) -> vec4f {
  let p = at * SMOOTH - 0.5;
  let i = floor(p);
  let f = p - i;
  let g = 1.0 - f;
  let a = g * g * g / 6.0;
  let b = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f);
  let d = f * f * f / 6.0;
  let c = 1.0 - a - b - d;
  let low = a + b;
  let high = c + d;
  let l = (i - 0.5 + b / low) / SMOOTH;
  let h = (i + 1.5 + d / high) / SMOOTH;
  let bottom = mix(
    mix(textureSampleLevel(rough_in, smoothly, vec3f(h.x, h.y, l.z), 0.0), textureSampleLevel(rough_in, smoothly, vec3f(l.x, h.y, l.z), 0.0), low.x),
    mix(textureSampleLevel(rough_in, smoothly, vec3f(h.x, l.y, l.z), 0.0), textureSampleLevel(rough_in, smoothly, vec3f(l.x, l.y, l.z), 0.0), low.x), low.y);
  let top = mix(
    mix(textureSampleLevel(rough_in, smoothly, vec3f(h.x, h.y, h.z), 0.0), textureSampleLevel(rough_in, smoothly, vec3f(l.x, h.y, h.z), 0.0), low.x),
    mix(textureSampleLevel(rough_in, smoothly, vec3f(h.x, l.y, h.z), 0.0), textureSampleLevel(rough_in, smoothly, vec3f(l.x, l.y, h.z), 0.0), low.x), low.y);
  return mix(top, bottom, low.z);
}

/** What of the low sun comes through cloud and dust, and what of the sky's light comes in from the sides. */
@compute @workgroup_size(4, 4, 4)
fn light(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec3f(id) + 0.5) / SMOOTH;
  let own = vec3f(p.xy * 2.0 - 1.0, p.z);
  var ways = 0.0;
  var lit = 0.0;
  for (var n = 0; n < 5; n += 1) {
    var way = SUN;
    if (n > 0) {
      let turn = 1.5707963 * f32(n) + 0.6;
      way = vec3f(0.97 * cos(turn), 0.97 * sin(turn), 0.24);
    }
    var thick = 0.0;
    var last = 0.0;
    for (var k = 0; k < 12; k += 1) {
      let far = 0.012 * (f32(k) + 0.5) * (1.0 + 0.32 * f32(k));
      let at = own + far * way;
      if (at.z > CLOUD * 0.96 || max(abs(at.x), abs(at.y)) > 1.0) { break; }
      let here = textureSampleLevel(rough_in, smoothly, vec3f(at.xy * 0.5 + 0.5, at.z), 0.0);
      let cloud = clamp(6.0 * cloudy(at, here.x), 0.0, 1.0);
      thick += (far - last) * (30.0 * cloud + 60.0 * min(1.0, here.y));
      last = far;
    }
    if (n == 0) { lit = exp(-thick); } else { ways += 0.25 * exp(-0.5 * thick); }
  }
  textureStore(light_out, vec3i(id), vec4f(lit, ways, 0.0, 0.0));
}

@compute @workgroup_size(4, 4, 4)
fn refine(@builtin(global_invocation_id) id: vec3u) {
  let at = (vec3f(id) + 0.5) / (2.0 * SMOOTH);
  let here = cubic(at);
  let lit = textureSampleLevel(light_in, smoothly, at, 0.0);
  textureStore(fine_out, vec3i(id), vec4f(here.x, here.y, lit.x, lit.y));
}

fn scatter(p: vec3i, seed: u32) -> vec3f {
  var n = u32(p.x) * 374761393u + u32(p.y) * 668265263u + u32(p.z) * 1440662683u + seed * 2654435769u;
  n = (n ^ (n >> 15u)) * 2246822519u;
  n = (n ^ (n >> 13u)) * 3266489917u;
  n = n ^ (n >> 16u);
  return vec3f(f32(n & 1023u), f32((n >> 10u) & 1023u), f32((n >> 20u) & 1023u)) / 1023.0;
}
/** Hills of a size that repeats after `turns` of them. */
fn hills(p: vec3f, turns: i32, seed: u32) -> f32 {
  let q = p * f32(turns);
  let i = vec3i(floor(q));
  let f = q - vec3f(i);
  let s = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  var sum = 0.0;
  for (var n = 0; n < 8; n += 1) {
    let c = vec3i(n & 1, (n >> 1u) & 1, n >> 2u);
    let way = scatter((i + c) % turns, seed) * 2.0 - 1.0;
    let w = mix(1.0 - s, s, vec3f(c));
    sum += w.x * w.y * w.z * dot(way, f - vec3f(c));
  }
  return sum;
}
/** Round heads, as a cloud has them: 1 at a middle, falling away from it. */
fn heads(p: vec3f, turns: i32, seed: u32) -> f32 {
  let q = p * f32(turns);
  let i = vec3i(floor(q));
  let f = q - vec3f(i);
  var least = 1.0;
  for (var n = 0; n < 27; n += 1) {
    let c = vec3i(n % 3, (n / 3) % 3, n / 9) - 1;
    let away = vec3f(c) + scatter((i + c + turns) % turns, seed) - f;
    least = min(least, dot(away, away));
  }
  return 1.0 - sqrt(least);
}
/** A block of noise that fits its own edges: hills and heads, each from coarse to fine. */
@compute @workgroup_size(4, 4, 4)
fn noise(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec3f(id) + 0.5) / NOISE;
  var soft = 0.0;
  var fine = 0.0;
  var round = 0.0;
  var part = 0.5;
  for (var n = 0; n < 4; n += 1) {
    soft += part * hills(p, 4 << u32(n), 1u + u32(n));
    fine += part * hills(p, 12 << u32(min(n, 2)), 11u + u32(n));
    part *= 0.55;
  }
  part = 0.55;
  for (var n = 0; n < 3; n += 1) {
    round += part * heads(p, 4 << u32(n), 21u + u32(n));
    part *= 0.5;
  }
  textureStore(noise_out, vec3i(id), vec4f(0.5 + 0.8 * soft, 0.5 + 0.8 * fine, round, 1.0));
}

/** The wind over the land. */
fn wind_at(p: vec3f) -> vec3f {
  let q = clamp((vec3f(p.xy - hour.place + 1.0, p.z)) * CELLS - 0.5, vec3f(0.0), SMOOTH - 1.001);
  let i = vec3i(floor(q));
  let f = q - vec3f(i);
  let o = cell(i);
  let k = ACROSS * ACROSS;
  let low = mix(mix(air[o].xyz, air[o + 1].xyz, f.x), mix(air[o + ACROSS].xyz, air[o + ACROSS + 1].xyz, f.x), f.y);
  let high = mix(mix(air[o + k].xyz, air[o + k + 1].xyz, f.x), mix(air[o + k + ACROSS].xyz, air[o + k + ACROSS + 1].xyz, f.x), f.y);
  return mix(low, high, f.z) + vec3f(hour.moves, 0.0);
}

/** The strongest wind the ground has felt since the start, and which way it blew: it shows the way the whirlwind took. */
@compute @workgroup_size(8, 8)
fn mark(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec2f(id.xy) + 0.5) / f32(MARKS) * 2.0 - 1.0;
  let o = i32(id.y) * MARKS + i32(id.x);
  if (max(abs(p.x - hour.place.x), abs(p.y - hour.place.y)) < 0.97) {
    let wind = wind_at(vec3f(p, 0.0)).xy;
    if (length(wind) > length(felt[o])) { felt[o] = wind; }
  }
  textureStore(felt_out, vec2i(id.xy), vec4f(length(felt[o]), felt[o], 0.0));
}

/** The side of a long thing that the wind pushes it to. */
fn square_to(piece: Piece, wind: vec2f) -> vec2f {
  let across = vec2f(-sin(piece.turn), cos(piece.turn));
  return select(-1.0, 1.0, dot(wind, across) > 0.0) * across;
}
/** A wall folds at its foot, as one that has lost its roof does. Boards tear loose on the way in a wind still stronger, bricks come to lie. */
fn fold(piece: Piece, before: Flight) -> Flight {
  var wall = before;
  let wind = wind_at(piece.home).xy;
  let holds = held(i32(piece.kind)) * (0.8 + 0.5 * fract(piece.seed * 7.31));
  if (wall.state == 0.0) {
    if (length(wind) < holds) { return wall; }
    wall = Flight(vec3f(square_to(piece, wind), 0.0), 3.0, vec3f(0.0), 0.06);
  }
  let high = piece.home.z + 0.5 * piece.size.y;
  wall.speed.x += STEP * 1.5 * BUOYANCY / high * sin(wall.turned);
  wall.turned += STEP * wall.speed.x;
  if (i32(piece.kind) == WALL && wall.turned > 0.5 && length(wind) > 1.1 * holds) {
    let up = vec3f(piece.home.xy + sin(wall.turned) * piece.home.z * wall.at.xy, max(0.001, cos(wall.turned) * piece.home.z));
    return Flight(up, 1.0, vec3f(0.3 * wind, LIFT_OFF * length(wind)), wall.turned);
  }
  if (wall.turned > 1.5) { wall = Flight(wall.at, 4.0, vec3f(0.0), 1.5); }
  return wall;
}
/** A frame of the power line, a water tower, a steeple or a span of the irrigation machine breaks at its foot and falls over the way the wind blows, by its own weight: a pole as long as `size.y`, thin and even. */
fn topple(piece: Piece, before: Flight) -> Flight {
  var frame = before;
  if (frame.state == 0.0) {
    let wind = wind_at(piece.home + vec3f(0.0, 0.0, 0.8 * piece.size.y)).xy;
    if (length(wind) < held(i32(piece.kind)) * (0.9 + 0.2 * piece.seed)) { return frame; }
    var way = normalize(wind);
    if (i32(piece.kind) == SPAN) { way = square_to(piece, wind); }
    frame = Flight(vec3f(way, 0.0), 1.0, vec3f(0.0), 0.05);
  }
  if (frame.state == 1.0) {
    frame.speed.x += STEP * 1.5 * BUOYANCY / piece.size.y * sin(frame.turned);
    frame.turned += STEP * frame.speed.x;
    if (frame.turned > 1.55) { frame = Flight(frame.at, 2.0, vec3f(0.0), 1.55); }
  }
  return frame;
}
/** A wind turbine. 0 not begun, 1 at work, 2 braked in too strong a wind, 3 a blade has broken off, 4 its tower falls, 5 it lies. */
fn mill(piece: Piece, before: Flight) -> Flight {
  var one = before;
  let wind = wind_at(piece.home + vec3f(0.0, 0.0, piece.size.y)).xy;
  let speed = length(wind);
  let into = atan2(-wind.y, -wind.x);
  if (one.state == 0.0) { one = Flight(vec3f(into, rotor_pace(speed), 0.0), 1.0, vec3f(0.0), 0.0); }
  if (one.state < 3.0) {
    // It turns into the wind by its motors, as slowly as real ones do: a whirlwind is faster.
    let off = into - one.at.x;
    one.at.x += clamp(atan2(sin(off), cos(off)), -STEP * MILL_YAWS, STEP * MILL_YAWS);
    if (speed > MILL_BRAKES) { one.state = 2.0; }
    if (speed < 0.8 * MILL_BRAKES) { one.state = 1.0; }
    if (speed > held(BLADE)) { one.state = 3.0; }
  }
  if (one.state < 4.0 && speed > held(MILL)) {
    one.state = 4.0;
    one.speed = vec3f(wind / speed, 0.0);
    one.at.z = 0.03;
  }
  if (one.state == 4.0) {
    one.speed.z += STEP * 1.5 * BUOYANCY / piece.size.y * sin(one.at.z);
    one.at.z += STEP * one.speed.z;
    if (one.at.z > 1.54) {
      one.at.z = 1.54;
      one.state = 5.0;
    }
  }
  one.at.y += 2.5 * STEP * (select(0.0, rotor_pace(speed), one.state == 1.0) - one.at.y);
  one.turned = 6.2831853 * fract((one.turned + STEP * one.at.y) / 6.2831853);
  return one;
}
/** A vehicle slides and rolls once the wind pushes harder than its weight holds it. */
fn roll(piece: Piece, before: Flight) -> Flight {
  var one = before;
  if (one.state == 0.0) { one.at = piece.home; }
  let falls = sinks(i32(piece.kind));
  let wind = wind_at(one.at).xy;
  if (one.state != 1.0) {
    if (dot(wind, wind) < RUBS * falls * falls) { return one; }
    one.speed = 0.01 * vec3f(normalize(wind), 0.0);
    one.state = 1.0;
  }
  let past = wind - one.speed.xy;
  let pace = length(one.speed.xy);
  let way = one.speed.xy / pace;
  let next = one.speed.xy + STEP * BUOYANCY * (length(past) * past / (falls * falls) - RUBS * way);
  one.at += vec3f(STEP * next, 0.0);
  one.turned += STEP * pace / (0.5 * piece.size.y);
  if (dot(next, way) <= 0.002) {
    // It comes to rest on a side.
    return Flight(one.at, 2.0, vec3f(1e-3 * way, 0.0), round(one.turned / 1.5707963) * 1.5707963);
  }
  one.speed = vec3f(next, 0.0);
  return one;
}
/** A loose thing tears off where the wind passes what holds it, flies with the air and its own weight, and comes to lie. */
@compute @workgroup_size(64)
fn fly(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&pieces)) { return; }
  let piece = pieces[id.x];
  var flight = flights[id.x];
  let kind = i32(piece.kind);
  if (kind == FIXED) { return; }
  if (kind == 7 || falls_over(kind)) {
    flights[id.x] = topple(piece, flight);
    return;
  }
  if (kind == MILL) {
    flights[id.x] = mill(piece, flight);
    return;
  }
  if (rolls(kind)) {
    flights[id.x] = roll(piece, flight);
    return;
  }
  if ((kind == WALL || kind == MASONRY) && (flight.state == 0.0 || flight.state > 2.5)) {
    if (flight.state < 3.5) { flights[id.x] = fold(piece, flight); }
    return;
  }
  var holds = held(kind) * (0.8 + 0.5 * fract(piece.seed * 7.31));
  if (flight.state != 1.0) {
    let place = select(flight.at, piece.home, flight.state == 0.0);
    if (flight.state == 0.0 && kind == 0) {
      // A roof opens from the edge the wind lifts first; each sheet that has gone lets air in under the next.
      holds *= 0.9;
    }
    let wind = wind_at(place);
    let speed = length(wind.xy);
    if (speed < holds) {
      flight.at = place;
      flights[id.x] = flight;
      return;
    }
    flight.at = place;
    flight.speed = vec3f(0.3 * wind.xy, LIFT_OFF * speed);
    flight.state = 1.0;
  }
  // Turbulence below the cells' size, which throws light things about.
  let beat = floor(hour.time * 6.0 + piece.seed * 5.0);
  let kick = scatter(vec3i(i32(id.x), i32(beat), 7), 3u) * 2.0 - 1.0;
  let wind = wind_at(flight.at);
  let air_speed = wind + EDDIES * length(wind) * kick;
  let falls = sinks(kind);
  let rate = min(200.0, BUOYANCY * length(air_speed - flight.speed) / (falls * falls));
  flight.speed = (flight.speed + STEP * (rate * air_speed - vec3f(0.0, 0.0, BUOYANCY))) / (1.0 + STEP * rate);
  flight.at += STEP * flight.speed;
  flight.turned += STEP * (4.0 + 30.0 * length(air_speed - flight.speed));
  let edge = 0.5 * piece.size.y;
  if (flight.at.z < edge) {
    flight.at.z = edge;
    flight.speed = vec3f(0.0);
    flight.state = 2.0;
    // The river has more of it.
    if (kind == SPRAY) { flight = Flight(piece.home, 0.0, vec3f(0.0), 0.0); }
  }
  flights[id.x] = flight;
}

/** For the numbers beside the picture: the strongest wind over the ground, the deepest fall of the pressure, both in thousandths, how many cells the cloud's foot is up (its thin edge does not count), and how cold it gets at the ground. */
@compute @workgroup_size(4, 4, 4)
fn measure(@builtin(global_invocation_id) id: vec3u) {
  let q = vec3i(id);
  let o = cell(q);
  let falls = around[0] - pressure[o];
  atomicMax(&reading[1], u32(max(0.0, 1000.0 * falls)));
  if (q.z == 0) { atomicMax(&reading[3], u32(1000.0 * max(0.0, air[LOAD + o].x))); }
  if (q.x < ACROSS - 1 && q.y < ACROSS - 1 && q.z < 34) {
    let wind = 0.5 * vec2f(air[o].x + air[o + 1].x, air[o].y + air[o + ACROSS].y) + hour.moves;
    atomicMax(&reading[0], u32(1000.0 * length(wind)));
  }
  let p = (vec3f(q) + 0.5) / CELLS - vec3f(1.0, 1.0, 0.0);
  if (cloudy(p, falls) > 0.05) { atomicMin(&reading[2], u32(q.z)); }
}
