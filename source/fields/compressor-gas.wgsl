// The gas from the liquid separator through the compressor and the four-way valve (runtime/compressor-gas.ts): particles
// that push each other apart by their pressure and are pushed by the moving metal, and by nothing else. Lengths are the
// machine's units from the compressor's middle, y downwards; densities are particles to a square unit.
struct Frame {
  kind: u32, slots: u32, loops: u32, marked: u32, // loops: what leaves comes in again, while the gas finds its place
  turn: f32, turns: f32, rate: f32, dt: f32,      // at the frame's start, how much a step, turns a second
  seconds: f32, usual: f32, tight: f32, flow: f32, // how dense gas comes, times how dense it leaves, particles a second
  firm: f32, coast: f32, streams: f32, leaves: f32, // the sound's speed in thin gas, the paces at both coils, parcels a second
  suction: f32, discharge: f32, cup: f32, slides: f32, // °C; the middle of the four-way valve's cup, and how fast it slides
  surface: f32, // where the liquid in the separator stands
  straight: f32, // 1 where there is neither separator nor four-way valve: both pipes run straight
}
struct Particle {
  at: vec2f, v: vec2f,
  pace: vec2f, // its speed over the last twentieth of a second: waves that only shake it are not in there
  dense: f32,
  own: f32, // how dense it is where it is, with the room at the walls that no middle of a particle comes to
  reach: f32,
  squeezed: f32, // 0 as dense as in the pipe it comes by, 1 as in the one it leaves by, on a logarithmic scale
  place: u32,
  carries: u32,
}
struct Push { a: vec2f, dense: f32, own: f32, drag: vec2f, } // drag: how much faster those round it go
/** Where the metal is at a turn, and how fast it comes. */
struct Metal { touch: f32, spin: f32, crown: f32, comes: f32, middle: vec2f, drifts: vec2f, }
struct Machine {
  step: u32, wants: u32, draws: u32, lifts: u32,
  now: Metal, then: Metal,
  sound: f32, inlet: f32, outlet: f32, leaving: f32,
  drawn: f32, builds: f32, from_: f32, to_: f32, // the turbo's: how full its inlet is, and times how much denser its outlet; the scale's two ends
}
struct Grain { at: vec2f, way: vec2f, size: f32, kind: f32, celsius: f32, seen: f32, }
struct Room {
  drop: vec2f, held: f32, squeezed: f32, // the one to follow, if it is in here
  place: f32, inlet: f32, outlet: f32, turn: f32, // where the metal stood then
  ways: array<f32, PLACES>, // how far the gas in each place is squeezed; a turbo's from POCKET on by rings from its hub out
  told: array<vec4f, TOLD>, // those that have left: their number and place
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(2) var<storage, read_write> pushes: array<Push>;
@group(0) @binding(3) var<storage, read_write> machine: Machine;
// The first particle of each bin and the one after each particle; then NEAR neighbours a particle.
@group(0) @binding(4) var<storage, read_write> bins: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> lists: array<u32>;
@group(0) @binding(6) var<storage, read_write> tally: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> grains: array<Grain>;
@group(0) @binding(8) var<storage, read_write> room: Room;

const NONE = 0xffffffffu;
const FULL = 6.2831853;
const SUCTION = 0u;
const BEHIND = 1u;
const AHEAD = 2u;
const PRESSED = 3u;
const POCKET = 4u;
/** Handed to the coil: it goes on at the pipe's pace until the flow has taken it over. */
const LEFT = 100u;
const ROLLING = 0u;
const PISTON = 1u;
const SCROLL = 2u;
// What is summed up over all particles, by place: how dense, and how many count for that.
const DENSE = 0u;
const MANY = 5u;
// The furthest up in the open port, twice; how full the chamber is about it; then how dense both pipes are.
const FIRST = 10u;
const TAIL = 12u;
const ENDS = 14u;
const HANDED = 18u;
const MISSED = 19u;
// For each of the PLACES how far its gas is squeezed, then how many there are, then how many parcels they carry.
const WAYS = 20u;
const UNIT = 65536.0;

fn round_of(angle: f32) -> f32 { return select(angle, angle + FULL, angle < 0.0); }
fn turned(p: vec2f) -> f32 { return atan2(p.y, p.x); }
fn summed(k: u32) -> f32 { return f32(atomicLoad(&tally[k])); }

// ---------------------------------------------------------------- what every kind shares

struct Body { at: vec2f, v: vec2f, place: u32, old_y: f32, }
/** Gas that moves away from the metal slower than the metal comes takes its speed. */
fn stop(b: ptr<function, Body>, n: vec2f, comes: f32) { (*b).v += max(0.0, comes - dot((*b).v, n)) * n; }

/** What the walls hide of a particle's surroundings, their push, and the nearest one. */
struct Felt { reach: f32, hidden: f32, push: vec2f, wall: f32, way: vec2f, gap: f32, }
/** Metal at this distance, which pushes along n. */
fn feel(f: ptr<function, Felt>, distance: f32, n: vec2f) { feel_part(f, distance, n, 1.0); }
/** Metal of which only a part is there, beside an opening. */
fn feel_part(f: ptr<function, Felt>, distance: f32, n: vec2f, solid: f32) {
  let h = (*f).reach;
  if (distance >= h) { return; }
  let k = max(0.0, distance) / h * FINE;
  let i = u32(k);
  let part = k - f32(i);
  (*f).hidden += solid * mix(BEHIND_WALL[i], BEHIND_WALL[i + 1u], part);
  (*f).push += solid * mix(WALL_PUSH[i], WALL_PUSH[i + 1u], part) / h * n;
  if (solid < 0.5) { return; }
  // No particle's middle comes near metal: between two walls they lie closer than they fill the gap.
  if (dot((*f).way, n) < -0.5) { (*f).gap = min((*f).gap, (*f).wall + distance); }
  if (distance < (*f).wall) { (*f).wall = distance; (*f).way = n; }
}

/** Whether it is in the bent pipe's open leg, and not in the compressor above it. */
fn in_back(p: vec2f) -> bool { return p.x > TURNS.x && p.y > VESSEL_BOX.z && !straight(); }
fn straight() -> bool { return frame.straight > 0.5; }
/** Which way out of the middle line of the pipe that it comes by a place lies, and how far. */
fn off_line(p: vec2f) -> vec3f {
  if (p.y < TURNS.y || straight()) { return vec3f(1.0, 0.0, p.x - select(PIPE_X, BACK_X, in_back(p))); }
  let q = p - TURNS;
  let r = max(length(q), 1e-6);
  return vec3f(q / r, r - BEND);
}
/** Whether it is where all kinds have the same metal: in the separator with the open end of the bent pipe, or in the four-way valve. */
fn past_all(b: Body) -> bool {
  return b.place == VESSEL || (b.place == SUCTION && in_back(b.at)) || (b.place == PRESSED && b.at.y < VALVE.w + 12.0);
}
fn keep_in_pipe(b: ptr<function, Body>) {
  if ((*b).place == PRESSED) { keep_in_valve(b); return; }
  if ((*b).place == VESSEL) { keep_in_vessel(b); return; }
  let line = off_line((*b).at);
  let past = abs(line.z) - HALF_LOW + NEAR_METAL;
  if (past > 0.0) {
    let side = sign(line.z);
    (*b).at -= side * past * line.xy;
    stop(b, -side * line.xy, 0.0);
  }
  if (straight() && (*b).at.y > TURNS.y - NEAR_METAL) {
    // Where the coil's gas comes in.
    (*b).at.y = TURNS.y - NEAR_METAL;
    stop(b, vec2f(0.0, -1.0), 0.0);
  }
  // Its open end is as open to go out by.
  if (in_back((*b).at) && (*b).at.y < MOUTH) { (*b).place = VESSEL; }
}
/** Under the roof, over the liquid and round the bent pipe, or into its open end. */
fn keep_in_vessel(b: ptr<function, Body>) {
  let beside = BENT_WALL + NEAR_METAL;
  let down = (*b).at.y - MOUTH;
  if (down > -NEAR_METAL && (*b).at.x < BACK_X + beside) {
    let off = (*b).at.x - BACK_X;
    let free = HALF_LOW - NEAR_METAL;
    if (abs(off) < free || ((*b).old_y < MOUTH - NEAR_METAL && abs(off) < free + 3.0)) {
      keep_between(b, BACK_X, free);
      if (down > 0.0) { (*b).place = SUCTION; }
      return;
    }
    if (off > 0.0 && BACK_X + beside - (*b).at.x < down + NEAR_METAL) {
      (*b).at.x = BACK_X + beside;
      stop(b, vec2f(1.0, 0.0), 0.0);
    } else {
      (*b).at.y = MOUTH - NEAR_METAL;
      stop(b, vec2f(0.0, -1.0), 0.0);
    }
  }
  let left = select(PIPE_X, BACK_X, (*b).at.y > MOUTH) + beside;
  keep_between(b, 0.5 * (left + VESSEL_BOX.y - NEAR_METAL), 0.5 * (VESSEL_BOX.y - NEAR_METAL - left));
  let low = frame.surface - NEAR_METAL;
  if ((*b).at.y > low) {
    (*b).at.y = low;
    stop(b, vec2f(0.0, -1.0), 0.0);
  }
  if ((*b).at.y < VESSEL_BOX.z + NEAR_METAL) {
    (*b).at.y = VESSEL_BOX.z + NEAR_METAL;
    stop(b, vec2f(0.0, 1.0), 0.0);
  }
}
fn feel_vessel(f: ptr<function, Felt>, p: vec2f) {
  feel(f, p.y - VESSEL_BOX.z, vec2f(0.0, 1.0));
  feel(f, frame.surface - p.y, vec2f(0.0, -1.0));
  feel(f, VESSEL_BOX.y - p.x, vec2f(-1.0, 0.0));
  let off = p.x - BACK_X;
  if (p.y > MOUTH) {
    feel(f, off - select(-HALF_LOW, BENT_WALL, off > HALF_LOW), vec2f(1.0, 0.0));
    if (off < HALF_LOW) { feel(f, HALF_LOW - off, vec2f(-1.0, 0.0)); }
    return;
  }
  feel(f, p.x - PIPE_X - BENT_WALL, vec2f(1.0, 0.0));
  // The rim of the open end, and the wall between the pipe's two legs.
  if (off < -HALF_LOW || (off > HALF_LOW && off < BENT_WALL)) { feel(f, MOUTH - p.y, vec2f(0.0, -1.0)); }
}
fn feel_pipe(f: ptr<function, Felt>, b: Body) {
  if (b.place == PRESSED) { feel_valve(f, b.at); return; }
  if (b.place == VESSEL) { feel_vessel(f, b.at); return; }
  let line = off_line(b.at);
  feel(f, HALF_LOW - line.z, -line.xy);
  feel(f, HALF_LOW + line.z, line.xy);
  if (straight()) { feel(f, TURNS.y - b.at.y, vec2f(0.0, -1.0)); }
}
fn cup_now() -> f32 { return frame.cup + frame.slides * f32(machine.step) * frame.dt; }
/** The port that the cup leaves open to the chamber. */
fn open_port() -> f32 { return select(LOWER_X, PIPE_X, cup_now() > INLET_X); }
/** Keeps it between two walls about a middle. */
fn keep_between(b: ptr<function, Body>, middle: f32, half: f32) {
  let off = (*b).at.x - middle;
  if (abs(off) > half) {
    (*b).at.x = middle + sign(off) * half;
    stop(b, vec2f(-sign(off), 0.0), 0.0);
  }
}
/** Up the compressor's pipe, about the cup in the valve's chamber, and into the open port. */
fn keep_in_valve(b: ptr<function, Body>) {
  if (straight()) {
    keep_between(b, PIPE_X, HALF_HIGH - NEAR_METAL);
    if ((*b).at.y < VALVE_ENDS + NEAR_METAL) {
      (*b).at.y = VALVE_ENDS + NEAR_METAL;
      stop(b, vec2f(0.0, 1.0), 0.0);
    }
    return;
  }
  let was = (*b).old_y;
  let port = open_port();
  let free = VALVE_PORT - NEAR_METAL;
  let up = abs((*b).at.x - port);
  let down = abs((*b).at.x - PIPE_X);
  if ((*b).at.y < VALVE.z + NEAR_METAL) {
    if (up < free || (was < VALVE.z && up < free + 8.0)) {
      keep_between(b, port, free);
      if ((*b).at.y < VALVE_ENDS + NEAR_METAL) {
        (*b).at.y = VALVE_ENDS + NEAR_METAL;
        stop(b, vec2f(0.0, 1.0), 0.0);
      }
      if ((*b).at.y < VALVE.z) { return; }
    } else {
      (*b).at.y = VALVE.z + NEAR_METAL;
      stop(b, vec2f(0.0, 1.0), 0.0);
    }
  } else if ((*b).at.y > VALVE.w - NEAR_METAL) {
    let half = HALF_HIGH - NEAR_METAL;
    if (down < half || (*b).at.y > VALVE.w + 8.0 || (was > VALVE.w && down < half + 8.0)) {
      keep_between(b, PIPE_X, half);
      return;
    }
    (*b).at.y = VALVE.w - NEAR_METAL;
    stop(b, vec2f(0.0, -1.0), 0.0);
  }
  keep_between(b, 0.5 * (VALVE.x + VALVE.y), 0.5 * (VALVE.y - VALVE.x) - NEAR_METAL);
  let cup = cup_now();
  let off = (*b).at.x - cup;
  let side = CUP.x + NEAR_METAL - abs(off);
  let under = CUP.y + NEAR_METAL - (*b).at.y;
  if (side <= 0.0 || under <= 0.0) { return; }
  let way = sign(off);
  let beside = cup + way * (CUP.x + NEAR_METAL);
  if (side < under && beside > VALVE.x + NEAR_METAL && beside < VALVE.y - NEAR_METAL) {
    (*b).at.x = beside;
    stop(b, vec2f(way, 0.0), way * frame.slides);
  } else {
    (*b).at.y = CUP.y + NEAR_METAL;
    stop(b, vec2f(0.0, 1.0), 0.0);
  }
}
fn feel_valve(f: ptr<function, Felt>, p: vec2f) {
  let port = open_port();
  if (p.y > VALVE.w || straight()) {
    if (straight()) { feel(f, p.y - VALVE_ENDS, vec2f(0.0, 1.0)); }
    feel(f, HALF_HIGH - p.x + PIPE_X, vec2f(-1.0, 0.0));
    feel(f, HALF_HIGH + p.x - PIPE_X, vec2f(1.0, 0.0));
    return;
  }
  if (p.y < VALVE.z) {
    feel(f, VALVE_PORT - p.x + port, vec2f(-1.0, 0.0));
    feel(f, VALVE_PORT + p.x - port, vec2f(1.0, 0.0));
    feel(f, p.y - VALVE_ENDS, vec2f(0.0, 1.0));
    return;
  }
  feel(f, p.x - VALVE.x, vec2f(1.0, 0.0));
  feel(f, VALVE.y - p.x, vec2f(-1.0, 0.0));
  if (abs(p.x - PIPE_X) > HALF_HIGH) { feel(f, VALVE.w - p.y, vec2f(0.0, -1.0)); }
  let off = p.x - cup_now();
  if (abs(off) < CUP.x) {
    feel(f, p.y - CUP.y, vec2f(0.0, 1.0));
  } else {
    if (p.y < CUP.y) { feel(f, abs(off) - CUP.x, vec2f(sign(off), 0.0)); }
    if (abs(p.x - port) > VALVE_PORT) { feel(f, p.y - VALVE.z, vec2f(0.0, 1.0)); }
  }
}
/** Keeps gas in the pipe behind the machine between its middle and the pipe at its edge; how far from the middle it is. */
fn keep_in_duct(b: ptr<function, Body>, side: f32) -> f32 {
  let way = vec2f(DUCT.x, side * DUCT.y);
  let across = vec2f(-way.y, way.x);
  let off = dot((*b).at, across);
  let past = abs(off) - DUCT_HALF + NEAR_METAL;
  if (past > 0.0) {
    (*b).at -= sign(off) * past * across;
    stop(b, -sign(off) * across, 0.0);
  }
  return dot((*b).at, way);
}
fn feel_duct(f: ptr<function, Felt>, p: vec2f, side: f32) {
  let across = vec2f(-side * DUCT.y, DUCT.x);
  let off = dot(p, across);
  feel(f, DUCT_HALF - off, -across);
  feel(f, DUCT_HALF + off, across);
}
fn swing(open: f32, wants: bool) -> f32 { return clamp(open + select(-1.0, 1.0, wants) * frame.dt / SPRINGS, 0.0, 1.0); }

// ---------------------------------------------------------------- a rolling piston

fn lifted(m: Metal, round: f32) -> bool { return machine.outlet > 0.0 && round > m.touch; }
fn keep_rolling(b: ptr<function, Body>, m: Metal) {
  if ((*b).place == SUCTION || (*b).place == PRESSED) {
    let r = length((*b).at);
    if (r < CHAMBER) {
      let round = round_of(turned((*b).at));
      if ((*b).place == SUCTION || lifted(m, round)) {
        (*b).place = select(BEHIND, AHEAD, round > m.touch);
      } else {
        // The closed flap.
        let n = (*b).at / r;
        (*b).at = n * (CHAMBER + NEAR_METAL);
        stop(b, n, 0.0);
      }
    }
    if ((*b).place == SUCTION || (*b).place == PRESSED) {
      keep_in_pipe(b);
      if ((*b).place == PRESSED && length((*b).at) < CHAMBER) {
        // Its side pressed it back to the flap.
        let x = (*b).at.x;
        (*b).at.y = -sqrt((CHAMBER + NEAR_METAL) * (CHAMBER + NEAR_METAL) - x * x);
      }
    }
  }
  if ((*b).place == BEHIND || (*b).place == AHEAD) {
    if ((*b).at.x > 0.0) {
      let side = select(1.0, -1.0, (*b).old_y < 0.0);
      if ((*b).at.y * side < VANE + NEAR_METAL) {
        (*b).at.y = side * (VANE + NEAR_METAL);
        stop(b, vec2f(0.0, side), 0.0);
      }
    }
    var r = length((*b).at);
    let angle = turned((*b).at);
    var round = round_of(angle);
    (*b).place = select(BEHIND, AHEAD, round > m.touch);
    let into = angle > IN_EDGES.x && angle < IN_EDGES.y;
    let grooved = angle < 0.0 && -angle <= OUT_EDGES.x;
    if (r > CHAMBER - NEAR_METAL && (into || (-angle > OUT_EDGES.x && -angle < OUT_EDGES.y && lifted(m, round)))) {
      if (r > CHAMBER) {
        let half = select(HALF_HIGH, HALF_LOW, into) - NEAR_METAL;
        (*b).at.x = clamp((*b).at.x, PIPE_X - half, PIPE_X + half);
        if (length((*b).at) > CHAMBER) { (*b).place = select(PRESSED, SUCTION, into); }
      }
    } else {
      let wall = CHAMBER - NEAR_METAL + select(0.0, GROOVE, grooved);
      let away = round - m.touch;
      if (!grooved && abs(away) < FITS) {
        // Where the roller touches the wall nothing fits between them: it is driven along.
        let side = select(1.0, -1.0, away < 0.0);
        round = m.touch + side * FITS;
        let n = vec2f(cos(round), sin(round));
        stop(b, side * vec2f(-n.y, n.x), side * m.spin * CHAMBER);
        r = min(r, wall);
        (*b).at = r * n;
      }
      if (r > wall) {
        let n = (*b).at / r;
        (*b).at = wall * n;
        stop(b, -n, 0.0);
      }
    }
  }
  if (length((*b).at) < CHAMBER + NEAR_METAL) {
    let q = (*b).at - m.middle;
    let l = max(length(q), 1e-6);
    if (l < ROLLER + NEAR_METAL) {
      let n = q / l;
      (*b).at = m.middle + n * (ROLLER + NEAR_METAL);
      // Its middle goes round.
      stop(b, n, m.spin * (m.middle.x * n.y - m.middle.y * n.x));
    }
  }
}
fn feel_rolling(f: ptr<function, Felt>, b: Body, m: Metal) {
  let r = max(length(b.at), 1e-6);
  let out = b.at / r;
  let angle = turned(b.at);
  if (b.place == SUCTION || b.place == PRESSED) {
    feel_pipe(f, b);
    if (b.place == PRESSED && r < 1.4 * CHAMBER && !lifted(m, round_of(angle))) { feel(f, r - CHAMBER, out); }
    return;
  }
  let into = angle > IN_EDGES.x && angle < IN_EDGES.y;
  if (!into && !(-angle > OUT_EDGES.x && -angle < OUT_EDGES.y && b.place == AHEAD && machine.outlet > 0.0)) {
    feel(f, CHAMBER + select(0.0, GROOVE, angle < 0.0 && -angle <= OUT_EDGES.x) - r, -out);
  }
  let q = b.at - m.middle;
  let l = max(length(q), 1e-6);
  feel(f, l - ROLLER, q / l);
  if (b.at.x > 0.0) {
    let side = select(1.0, -1.0, b.at.y < 0.0);
    feel(f, side * b.at.y - VANE, vec2f(0.0, side));
  }
}

// ---------------------------------------------------------------- a piston in its cylinder, a pipe's room behind the head each

fn crown_at(turn: f32) -> f32 {
  let angle = FULL * turn;
  let u = THROW * sin(angle);
  return CRANK + THROW * cos(angle) + sqrt(ROD * ROD - u * u);
}
fn in_port(down: f32) -> bool { return down > PORT.x && down < PORT.y; }
/** How much of the head a particle feels there with a flap so far open: were it all or nothing, it would be kicked at each edge. */
fn head_at(down: f32, open: f32) -> f32 { return 1.0 - open * smoothstep(-4.0, 4.0, min(down - PORT.x, PORT.y - down)); }
/** Half the width of the pipe's end in the housing. */
fn end_of(place: u32) -> f32 { return select(HALF_HIGH, HALF_PISTON, place == SUCTION); }
/** The right-hand wall of the rooms behind the head. */
fn wall_at(place: u32, y: f32) -> f32 { return max(PIPE_X + end_of(place), sqrt(max(0.0, CHAMBER * CHAMBER - y * y))); }
fn keep_piston(b: ptr<function, Body>, m: Metal) {
  let down = abs((*b).at.y);
  let side = select(-1.0, 1.0, (*b).place == SUCTION || ((*b).place == BEHIND && (*b).at.y > 0.0));
  if ((*b).place != BEHIND) {
    let low = (*b).place == SUCTION;
    if (low && (*b).old_y < ENDS_AT && down > ENDS_AT - NEAR_METAL && abs((*b).at.x - PIPE_X) > HALF_LOW - NEAR_METAL) {
      // Its wide end stands on a shoulder round the bent pipe.
      (*b).at.y = ENDS_AT - NEAR_METAL;
      stop(b, vec2f(0.0, -1.0), 0.0);
    } else if (down > ENDS_AT) {
      keep_in_pipe(b);
      return;
    }
    var across = side * (*b).at.y;
    if (across < BETWEEN + NEAR_METAL) {
      across = BETWEEN + NEAR_METAL;
      stop(b, vec2f(0.0, side), 0.0);
    }
    if ((*b).at.x < PLATE + NEAR_METAL && across < SHELF + NEAR_METAL) {
      if (in_port(across) && (low || machine.outlet > 0.0)) {
        if ((*b).at.x < PLATE) { across = clamp(across, PORT.x + NEAR_METAL, PORT.y - NEAR_METAL); }
        if (low && (*b).at.x < HEAD + NEAR_METAL && machine.inlet == 0.0) {
          (*b).at.x = HEAD + NEAR_METAL;
          stop(b, vec2f(1.0, 0.0), 0.0);
        } else if ((*b).at.x < select(PLATE, HEAD, low)) {
          (*b).place = BEHIND;
        }
      } else if (PLATE - (*b).at.x < SHELF - across) {
        (*b).at.x = PLATE + NEAR_METAL;
        stop(b, vec2f(1.0, 0.0), 0.0);
      } else {
        across = SHELF + NEAR_METAL;
        stop(b, vec2f(0.0, side), 0.0);
      }
    } else if (across > SHELF) {
      let left = PIPE_X - end_of((*b).place) + NEAR_METAL;
      if ((*b).at.x < left) {
        (*b).at.x = left;
        stop(b, vec2f(1.0, 0.0), 0.0);
      }
    }
    let right = wall_at((*b).place, across) - NEAR_METAL;
    if ((*b).at.x > right) {
      (*b).at.x = right;
      stop(b, vec2f(-1.0, 0.0), 0.0);
    }
    (*b).at.y = side * across;
    if ((*b).place != BEHIND) { return; }
  }
  if ((*b).at.x > HEAD - NEAR_METAL) {
    if (in_port(down) && (side < 0.0 || machine.inlet > 0.0)) {
      if ((*b).at.x > HEAD) {
        (*b).at.y = side * clamp(abs((*b).at.y), PORT.x + NEAR_METAL, PORT.y - NEAR_METAL);
        if (side > 0.0) {
          (*b).place = SUCTION;
        } else if (machine.outlet == 0.0 && (*b).at.x > PLATE - NEAR_METAL) {
          (*b).at.x = PLATE - NEAR_METAL;
          stop(b, vec2f(-1.0, 0.0), 0.0);
        } else if ((*b).at.x > PLATE) {
          (*b).place = PRESSED;
        }
      }
    } else {
      (*b).at.x = HEAD - NEAR_METAL;
      stop(b, vec2f(-1.0, 0.0), 0.0);
    }
  }
  if (abs((*b).at.y) > BORE - NEAR_METAL) {
    let up = sign((*b).at.y);
    (*b).at.y = up * (BORE - NEAR_METAL);
    stop(b, vec2f(0.0, -up), 0.0);
  }
  if ((*b).at.x < m.crown + NEAR_METAL) {
    (*b).at.x = m.crown + NEAR_METAL;
    stop(b, vec2f(1.0, 0.0), m.comes);
  }
}
fn feel_piston(f: ptr<function, Felt>, b: Body, m: Metal) {
  let x = b.at.x;
  let down = abs(b.at.y);
  let side = select(1.0, -1.0, b.at.y < 0.0);
  let out = vec2f(0.0, side);
  let right = vec2f(1.0, 0.0);
  if (b.place != BEHIND && down > ENDS_AT) { feel_pipe(f, b); return; }
  if (b.place == BEHIND) {
    feel(f, x - m.crown, right);
    if (x > HEAD) {
      feel(f, down - PORT.x, out);
      feel(f, PORT.y - down, -out);
    } else {
      feel(f, BORE - down, -out);
    }
    if (side > 0.0) {
      feel_part(f, HEAD - x, -right, head_at(down, machine.inlet));
    } else if (in_port(down)) {
      // The outlet's flap lies behind the port.
      feel_part(f, PLATE - x, -right, 1.0 - machine.outlet);
    } else {
      feel_part(f, HEAD - x, -right, head_at(down, machine.outlet));
    }
    return;
  }
  feel(f, wall_at(b.place, b.at.y) - x, -right);
  feel(f, down - BETWEEN, out);
  if (x < PLATE && down < SHELF) {
    feel(f, down - PORT.x, out);
    feel(f, PORT.y - down, -out);
    if (b.place == SUCTION) { feel_part(f, x - HEAD, right, 1.0 - machine.inlet); }
  } else if (down > SHELF) {
    feel(f, x - PIPE_X + end_of(b.place), right);
    if (b.place == SUCTION && abs(x - PIPE_X) > HALF_LOW) { feel(f, ENDS_AT - down, -out); }
    if (x < PLATE) { feel(f, down - SHELF, out); }
  } else if (b.place == PRESSED) {
    feel_part(f, x - PLATE, right, head_at(down, machine.outlet));
  } else if (in_port(down)) {
    feel_part(f, x - HEAD, right, 1.0 - machine.inlet);
  } else {
    feel_part(f, x - PLATE, right, head_at(down, 1.0));
  }
}

// ---------------------------------------------------------------- two spirals

/** Along the standing spiral, how far outside its middle line, and between which walls. */
struct Lies { at: f32, off: f32, low: f32, high: f32, low_there: bool, high_there: bool, inner: bool, place: u32, }
fn winds_at(winds: f32) -> bool { return winds >= SPIRAL.x && winds <= SPIRAL.y; }
fn lies(p: vec2f, m: Metal) -> Lies {
  let wound = sqrt(max(0.0, dot(p, p) / (BASE * BASE) - 1.0));
  let off = turned(p) + atan(wound) - wound;
  let rest = off - FULL * floor(off / FULL + 0.5);
  var l: Lies;
  l.at = wound + rest;
  l.off = -BASE * rest;
  if (l.off < 0.0) { l.at -= FULL; l.off += FULL * BASE; }
  let gap = CIRCLES * (1.0 + sin(l.at - m.touch));
  let there = winds_at(l.at + 0.5 * FULL);
  l.inner = there && l.off > gap + THICK;
  if (l.inner) {
    l.low = gap + 1.5 * THICK;
    l.high = FULL * BASE - 0.5 * THICK;
    l.low_there = true;
    l.high_there = winds_at(l.at + FULL);
  } else {
    l.low = 0.5 * THICK;
    l.high = 0.5 * THICK + gap;
    l.low_there = winds_at(l.at);
    l.high_there = there;
    if (!there && l.off > FULL * BASE - 0.5 * THICK - NEAR_METAL && winds_at(l.at + FULL)) {
      l.high = FULL * BASE - 0.5 * THICK;
      l.high_there = true;
    }
  }
  // The pocket between two places where the walls touch.
  let own = select(l.at, l.at + FULL, l.inner);
  let touch = m.touch + select(-0.25, 0.25, l.inner) * FULL;
  let number = floor((own - touch) / FULL);
  // Both of a pair close and open at once: the inner one lies half a turn further out along the standing spiral.
  let middle = touch + FULL * (number + select(0.5, 0.0, l.inner));
  let outside = l.at + 0.5 * FULL > SPIRAL.y || (!(l.low_there && l.high_there) && own > 0.5 * (SPIRAL.x + SPIRAL.y));
  if (!outside && (middle - 0.5 * FULL < SPIRAL.x || !l.low_there || !l.high_there)) {
    l.place = AHEAD;
  } else if (outside || middle + FULL > SPIRAL.y) {
    l.place = BEHIND;
  } else {
    l.place = POCKET + 2u * u32(number + 4.0) + u32(l.inner);
  }
  return l;
}
fn keep_scroll(b: ptr<function, Body>, m: Metal) {
  if ((*b).place == PRESSED) {
    if ((*b).at.y < -DUCT_OUT) {
      keep_in_pipe(b);
      return;
    }
    // Behind the plate the pipe's end is as wide as the port in it.
    if (length((*b).at) < SCROLL_PORT || keep_in_duct(b, -1.0) >= 0.0) { return; }
    (*b).place = AHEAD;
  }
  var r = length((*b).at);
  if ((*b).place == SUCTION && r > WIDE) { keep_in_pipe(b); return; }
  if (r > WIDE - NEAR_METAL) {
    if ((*b).at.y > 0.0 && abs((*b).at.x - PIPE_X) < HALF_LOW - NEAR_METAL) { (*b).place = SUCTION; return; }
    let n = (*b).at / r;
    r = WIDE - NEAR_METAL;
    (*b).at = n * r;
    stop(b, -n, 0.0);
  }
  let l = lies((*b).at, m);
  (*b).place = l.place;
  if (length((*b).at) < SCROLL_PORT) {
    (*b).place = PRESSED;
    return;
  }
  var winds = l.at;
  var off = l.off;
  let narrow = l.low_there && l.high_there && l.high - l.low < 2.0 * NEAR_METAL;
  let below = l.low_there && off < l.low + NEAR_METAL;
  if (!narrow && !below && !(l.high_there && off > l.high - NEAR_METAL)) { return; }
  if (narrow) {
    // Where the walls touch nothing fits between them: it is driven along.
    let touch = m.touch + select(-0.25, 0.25, l.inner) * FULL;
    let away = winds - touch - FULL * floor((winds - touch) / FULL + 0.5);
    let side = select(1.0, -1.0, away < 0.0);
    winds += side * SCROLL_FITS - away;
    let gap = CIRCLES * (1.0 + sin(winds - m.touch));
    off = select(0.5 * THICK, gap + 1.5 * THICK, l.inner) + NEAR_METAL;
    if (side < 0.0) { stop(b, -vec2f(cos(winds), sin(winds)), -m.spin * BASE * winds); }
  }
  let way = vec2f(cos(winds), sin(winds));
  let out = vec2f(way.y, -way.x);
  if (!narrow) {
    if (below) {
      off = l.low + NEAR_METAL;
      stop(b, out, select(0.0, dot(m.drifts, out), l.inner));
    } else {
      off = l.high - NEAR_METAL;
      stop(b, -out, select(-dot(m.drifts, out), 0.0, l.inner));
    }
  }
  (*b).at = BASE * (way + winds * out) + off * out;
}
fn feel_scroll(f: ptr<function, Felt>, b: Body, m: Metal) {
  let r = max(length(b.at), 1e-6);
  if (b.place == PRESSED) {
    if (b.at.y < -DUCT_OUT) { feel_pipe(f, b); } else if (r > SCROLL_PORT) { feel_duct(f, b.at, -1.0); }
    return;
  }
  if (r > WIDE) {
    feel_pipe(f, b);
    return;
  }
  if (!(b.at.y > 0.0 && abs(b.at.x - PIPE_X) < HALF_LOW)) { feel(f, WIDE - r, -b.at / r); }
  let l = lies(b.at, m);
  let out = vec2f(sin(l.at), -cos(l.at));
  if (l.low_there) { feel(f, l.off - l.low, out); }
  if (l.high_there) { feel(f, l.high - l.off, -out); }
}

// ---------------------------------------------------------------- a turbo's wheel

fn housing_at(p: vec2f) -> f32 { return mix(HOUSING.x, HOUSING.y, fract((WHEEL_OUTLET - turned(p)) / FULL)); }
fn wheel_outlet(p: vec2f) -> bool { return p.y < -OPENS && abs(p.x - PIPE_X) < HALF_HIGH - NEAR_METAL; }
fn keep_turbo(b: ptr<function, Body>) {
  if ((*b).place == SUCTION) {
    if ((*b).at.y > DUCT_OUT) {
      keep_in_pipe(b);
    } else if (keep_in_duct(b, 1.0) < 0.7 * EYE) {
      (*b).place = BEHIND;
    }
    return;
  }
  if ((*b).place == PRESSED) {
    keep_in_pipe(b);
    // What has left stays out: behind it more is coming.
    let out = CHAMBER * CHAMBER - (*b).at.x * (*b).at.x;
    if ((*b).at.y * (*b).at.y < out) {
      (*b).at.y = -sqrt(out);
      stop(b, vec2f(0.0, -1.0), 0.0);
    }
    return;
  }
  let r = max(length((*b).at), 1e-6);
  let n = (*b).at / r;
  let wall = housing_at((*b).at) - NEAR_METAL;
  if (r > wall) {
    if (wheel_outlet((*b).at)) {
      if (r > CHAMBER) { (*b).place = PRESSED; }
      return;
    }
    (*b).at = wall * n;
    stop(b, -n, 0.0);
  } else if (r < HUB + NEAR_METAL) {
    (*b).at = (HUB + NEAR_METAL) * n;
  }
}
fn feel_turbo(f: ptr<function, Felt>, b: Body) {
  if (b.place == SUCTION && b.at.y < DUCT_OUT) {
    feel_duct(f, b.at, 1.0);
  } else if (b.place != BEHIND) {
    feel_pipe(f, b);
  } else {
    let r = max(length(b.at), 1e-6);
    if (!wheel_outlet(b.at)) { feel(f, housing_at(b.at) - r, -b.at / r); }
    feel(f, r - HUB, b.at / r);
  }
}
/**
 * The picture's wheel turns too slowly to throw gas outward: its blades take the gas along, and push as hard as the
 * pressure that the model says they build.
 */
fn drive_turbo(b: ptr<function, Body>, m: Metal) {
  let p = (*b).at;
  var goes: vec2f;
  if ((*b).place == SUCTION && p.y < DUCT_OUT) {
    // Slower when the pipe before it runs empty.
    goes = -frame.flow / frame.usual / (2.0 * DUCT_HALF) * pow(machine.drawn, 6.0) * DUCT;
  } else if ((*b).place == BEHIND) {
    let r = max(length(p), 1e-6);
    let inside = r < RIM;
    let half = 0.5 * log(machine.builds);
    // Half of the pressure comes from the wheel, the other half as the gas slows down round it.
    let rises = half / select(housing_at(p) - RIM, RIM - EYE, inside);
    let dense = frame.usual * exp(select(half + rises * (r - RIM), rises * max(0.0, r - EYE), inside));
    let out = frame.flow / (FULL * r * dense);
    let about = -m.spin * select(0.5 * RIM * RIM / r, r, inside) + select(0.0, LEAN * out, inside);
    let push = select(0.0, machine.sound * machine.sound * rises, r > EYE);
    let outward = out + (push - about * about / r) / GRIP;
    goes = (outward * p + about * vec2f(-p.y, p.x)) / r;
  } else {
    return;
  }
  (*b).v += (goes - (*b).v) * min(1.0, GRIP * frame.dt);
}

// ---------------------------------------------------------------- by kind

fn metal_at(turn: f32) -> Metal {
  let angle = FULL * turn;
  let spin = FULL * frame.rate;
  if (frame.kind == ROLLING) { return Metal(angle, spin, 0.0, 0.0, ARM * vec2f(cos(angle), sin(angle)), vec2f(0.0)); }
  if (frame.kind == PISTON) {
    let u = THROW * sin(angle);
    let comes = -u - u * THROW * cos(angle) / sqrt(ROD * ROD - u * u);
    return Metal(angle, spin, crown_at(turn), comes * spin, vec2f(0.0), vec2f(0.0));
  }
  if (frame.kind == SCROLL) {
    // It circles backwards, so that its rooms move inwards.
    return Metal(-angle, -spin, 0.0, 0.0, vec2f(0.0), CIRCLES * spin * vec2f(-sin(angle), -cos(angle)));
  }
  return Metal(angle, spin, 0.0, 0.0, vec2f(0.0), vec2f(0.0));
}
fn keep(b: ptr<function, Body>, m: Metal) {
  if (past_all(*b)) { keep_in_pipe(b); return; }
  switch frame.kind {
    case ROLLING: { keep_rolling(b, m); }
    case PISTON: { keep_piston(b, m); }
    case SCROLL: { keep_scroll(b, m); }
    default: { keep_turbo(b); }
  }
}
fn feel_metal(b: Body, m: Metal, reach: f32) -> Felt {
  var f = Felt(reach, 0.0, vec2f(0.0), 1e9, vec2f(0.0), 1e9);
  if (past_all(b)) { feel_pipe(&f, b); return f; }
  switch frame.kind {
    case ROLLING: { feel_rolling(&f, b, m); }
    case PISTON: { feel_piston(&f, b, m); }
    case SCROLL: { feel_scroll(&f, b, m); }
    default: { feel_turbo(&f, b); }
  }
  return f;
}
/** Whether there is metal between two. */
fn parted(a: Particle, b: Particle) -> bool {
  if (a.place == b.place) { return false; }
  let low = min(a.place, b.place);
  let high = max(a.place, b.place);
  if (high == VESSEL) {
    // They meet through the bent pipe's open end, not through its wall.
    let out = select(b.at, a.at, a.place == VESSEL);
    let in_ = select(a.at, b.at, a.place == VESSEL);
    return low != SUCTION || !in_back(in_) || out.y > MOUTH || abs(out.x - BACK_X) > HALF_LOW + 4.0;
  }
  switch frame.kind {
    // The roller or the vane, or the flap.
    case ROLLING: { return select(low != SUCTION, low != AHEAD || machine.outlet == 0.0, high == PRESSED); }
    case PISTON: {
      if ((low == SUCTION && high == PRESSED) || select(machine.outlet, machine.inlet, low == SUCTION) == 0.0) { return true; }
      // They meet through the port, not through the head beside it.
      return !in_port(0.5 * abs(a.at.y + b.at.y));
    }
    case SCROLL: {
      if (low == AHEAD && high == PRESSED) {
        // The plate lies between the spirals and the pipe behind them, all but its port. On the pipe's side what is in
        // the port meets the pipe's gas, on the others the spirals': both at once would hold it back.
        let p = select(b.at, a.at, a.place == AHEAD);
        let over_duct = p.x * DUCT.x - p.y * DUCT.y > 0.0 && abs(p.x * DUCT.y + p.y * DUCT.x) < DUCT_HALF;
        return over_duct || length(select(a.at, b.at, b.place == PRESSED)) > SCROLL_PORT;
      }
      return low != SUCTION || high != BEHIND;
    }
    // The pipe that brings gas lies behind the machine.
    default: { return low == SUCTION; }
  }
}

// ---------------------------------------------------------------- the passes

/** Lets the flaps follow the pressure on their two sides. */
fn flaps(dense: array<f32, 5>, turn: f32) {
  if (frame.kind == ROLLING) {
    // It lifts when the room's pressure is above the pipe's, and falls back when it is well below.
    let wants = turn < 1.0 - OUT_EDGES.x / FULL && turn > 0.2 && dense[AHEAD] > dense[PRESSED] * select(1.0, 0.88, machine.wants == 1u);
    machine.wants = u32(wants);
    machine.outlet = swing(machine.outlet, wants);
    machine.inlet = 1.0;
  } else if (frame.kind == PISTON) {
    // Springs pull both shut, before gas goes back.
    let draws = dense[BEHIND] < dense[SUCTION] * select(0.94, 0.97, machine.draws == 1u);
    let lifts = dense[BEHIND] > dense[PRESSED] * select(1.02, 0.85, machine.lifts == 1u);
    machine.draws = u32(draws);
    machine.lifts = u32(lifts);
    machine.inlet = swing(machine.inlet, draws);
    machine.outlet = swing(machine.outlet, lifts);
  } else {
    machine.inlet = 1.0;
    machine.outlet = 1.0;
  }
  machine.drawn = min(1.2, dense[SUCTION] / frame.usual);
  machine.builds = max(1.0, dense[PRESSED] / frame.usual);
}
/** The ones furthest up in the open port go on to the warm coil as evenly as the pipe lets them: a third more or less than usual to fill or empty it. */
fn let_go() {
  let many = summed(TAIL + 1u);
  let fullness = select(0.0, summed(TAIL) / UNIT / max(many, 1.0) / (frame.usual * frame.tight), many > 0.0);
  machine.leaving = min(2.0 * MOST_CARRIED, machine.leaving + frame.dt * (frame.leaves * min(1.35, fullness * fullness) + 60.0 * max(0.0, fullness - 1.15)));
  for (var k = 0u; k < 2u; k++) {
    let key = atomicExchange(&tally[FIRST + k], NONE);
    if (key == NONE || machine.leaving < 1.0) { continue; }
    let i = key & 0xffffu;
    machine.leaving -= f32(particles[i].carries);
    if (frame.loops == 1u) {
      let aside = (2.0 * fract(0.618034 * f32(machine.step + i)) - 1.0) * (HALF_LOW - 2.0);
      particles[i].at = vec2f(INLET_X + aside, VESSEL_BOX.z + NEAR_METAL);
      particles[i].v = vec2f(0.0, frame.streams);
      particles[i].place = VESSEL;
      if (straight()) {
        particles[i].at = vec2f(PIPE_X + aside, TURNS.y - NEAR_METAL);
        particles[i].v = vec2f(0.0, -frame.streams);
        particles[i].place = SUCTION;
      }
      particles[i].squeezed = 0.0;
      particles[i].dense = frame.usual;
    } else {
      particles[i].place = LEFT;
      particles[i].v = vec2f(0.0, -frame.coast);
    }
  }
}
@compute @workgroup_size(1)
fn gas_gate() {
  let turn = fract(frame.turn + f32(machine.step) * frame.turns);
  machine.step++;
  var dense: array<f32, 5>;
  var crowded = frame.usual * frame.tight;
  for (var k = 0u; k < 5u; k++) {
    let many = summed(MANY + k);
    dense[k] = select(select(frame.usual, frame.usual * frame.tight, k == PRESSED), summed(DENSE + k) / UNIT / max(many, 1.0), many > 0.0);
    if (many > 12.0) { crowded = max(crowded, dense[k]); }
  }
  // As stiff as it has to be to fill its rooms evenly while the metal moves. Where liquid is drawn it is crowded: softer then.
  machine.sound = frame.firm * min(1.0, sqrt(THIN / min(crowded, DENSEST * frame.tight * frame.usual)));
  machine.now = metal_at(turn);
  machine.then = metal_at(fract(turn + frame.turns));
  flaps(dense, turn);
  let_go();
  for (var k = 0u; k < FIRST; k++) { atomicStore(&tally[k], 0u); }
  for (var k = TAIL; k < HANDED; k++) { atomicStore(&tally[k], 0u); }
}

fn bin(p: vec2f) -> vec2i { return clamp(vec2i(floor((p - CORNER) / SPAN)), vec2i(0), GRID - 1); }
@compute @workgroup_size(256)
fn gas_empty(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < u32(GRID.x * GRID.y)) { atomicStore(&bins[id.x], NONE); }
}
@compute @workgroup_size(64)
fn gas_bin(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= frame.slots || particles[i].place >= LEFT) { return; }
  // In a narrow channel it would take the walls for ever denser gas.
  let least = 2.2 / sqrt(DENSEST * frame.tight * frame.usual);
  let widest = min(SPAN / 1.12, 2.2 / sqrt(frame.usual));
  particles[i].reach = max(least, min(widest, 2.2 / sqrt(particles[i].dense)));
  let c = bin(particles[i].at);
  atomicStore(&bins[u32(GRID.x * GRID.y) + i], atomicExchange(&bins[c.y * GRID.x + c.x], i));
}
/** Who is near whom, a little further than they reach: it holds for a few steps. */
@compute @workgroup_size(64)
fn gas_list(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= frame.slots || particles[i].place >= LEFT) { return; }
  let p = particles[i].at;
  let reach = particles[i].reach;
  let c = bin(p);
  var filled = 0u;
  for (var n = 0; n < 9; n++) {
    let near = c + vec2i(n % 3, n / 3) - 1;
    if (any(near < vec2i(0)) || any(near >= GRID)) { continue; }
    var j = atomicLoad(&bins[near.y * GRID.x + near.x]);
    for (var guard = 0u; j != NONE && guard < 512u; guard++) {
      let d = particles[j].at - p;
      let h = 0.56 * (reach + particles[j].reach);
      if (j != i && dot(d, d) < h * h) {
        if (filled == NEAR) { atomicAdd(&tally[MISSED], 1u); break; }
        lists[i * NEAR + filled] = j;
        filled++;
      }
      j = atomicLoad(&bins[u32(GRID.x * GRID.y) + j]);
    }
  }
  if (filled < NEAR) { lists[i * NEAR + filled] = NONE; }
}

/** Pushes by how dense it was a step ago, and sums up how dense it is now. */
@compute @workgroup_size(64)
fn gas_gather(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= frame.slots) { return; }
  let g = particles[i];
  if (g.place >= LEFT) { return; }
  let firm = machine.sound * machine.sound;
  let thick = THICKNESS * machine.sound;
  var dense = 2.2281692 / (g.reach * g.reach);
  var a = vec2f(0.0);
  var drag = vec2f(0.0);
  var weight = 0.0;
  for (var k = i * NEAR; k < (i + 1u) * NEAR; k++) {
    let j = lists[k];
    if (j == NONE) { break; }
    let o = particles[j];
    var d = g.at - o.at;
    // The tip of a narrow gap puts several at the same point.
    if (d.x == 0.0) { d.x = select(0.01, -0.01, i < j); }
    let h = 0.5 * (g.reach + o.reach);
    let far = dot(d, d);
    if (far >= h * h || o.place >= LEFT || parted(g, o)) { continue; }
    let r = sqrt(far) + 1e-3;
    let q = r / h;
    let rest = 1.0 - q;
    let thrice = rest * rest * rest;
    let each = 1.0 / (h * h);
    dense += 2.2281692 * thrice * rest * (4.0 * q + 1.0) * each;
    drag += rest * (o.v - g.v);
    weight += rest;
    // Two at one spot are pushed as hard as at a quarter of their reach, where it is hardest: they would stay a pair.
    let steep = select(0.10546875, q * thrice, q > 0.25);
    a += 44.563384 * steep * each * (1.0 / g.dense + 1.0 / o.dense) * (firm - thick * dot(g.v - o.v, d) / r) / (h * r) * d;
  }
  let f = feel_metal(Body(g.at, g.v, g.place, g.at.y), machine.now, g.reach);
  dense /= 1.0 - min(0.75, f.hidden);
  let own = dense * select(1.0, max(0.2, 1.0 - 2.0 * NEAR_METAL / f.gap), f.gap < 1e8);
  pushes[i] = Push(a + 2.0 * firm * f.push, dense, own, drag / max(weight, 1.0));
}

@compute @workgroup_size(64)
fn gas_move(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= frame.slots) { return; }
  var g = particles[i];
  if (g.place > LEFT) { return; }
  if (g.place == LEFT) { particles[i].at += g.v * frame.dt; return; }
  let push = pushes[i];
  // It comes to rest with the machine.
  let slows = 1.0 - select(1.5, 8.0, frame.turns == 0.0) * frame.dt;
  var b = Body(g.at, (g.v + push.a * frame.dt + push.drag * min(0.5, CALMS * frame.dt)) * slows, g.place, g.at.y);
  if (frame.kind > SCROLL && !past_all(b)) { drive_turbo(&b, machine.then); }
  b.v *= min(1.0, machine.sound / max(length(b.v), 1e-6));
  b.at += b.v * frame.dt;
  keep(&b, machine.then);
  g.at = b.at;
  g.v = b.v;
  g.place = b.place;
  g.dense = push.dense;
  g.own = push.own;
  particles[i] = g;
  let where_ = min(4u, g.place);
  let dense = u32(min(4.0, g.dense) * UNIT);
  let piped = g.place == SUCTION || g.place == PRESSED;
  // Of a pipe only what is near the compressor: before the piston's inlet flap just what stands at it.
  let close = select(130.0, 0.9 * CHAMBER, frame.kind == PISTON && g.place == SUCTION);
  if ((!piped && g.place != VESSEL) || (piped && abs(g.at.y) < close && !in_back(g.at))) {
    atomicAdd(&tally[DENSE + where_], dense);
    atomicAdd(&tally[MANY + where_], 1u);
  }
  if (piped && abs(g.at.y) > 80.0 && !(g.place == SUCTION && g.at.x > TURNS.x)) {
    let hot = u32(g.place == PRESSED);
    atomicAdd(&tally[ENDS + hot], u32(min(4.0, g.own) * UNIT));
    atomicAdd(&tally[ENDS + 2u + hot], 1u);
  }
  if (g.place == PRESSED && abs(g.at.x - open_port()) < 2.0 * VALVE_PORT && g.at.y < CUP.y) {
    atomicAdd(&tally[TAIL], dense);
    atomicAdd(&tally[TAIL + 1u], 1u);
    if (g.at.y < VALVE.z) { atomicMin(&tally[FIRST + (i & 1u)], (u32((g.at.y - VALVE_ENDS) * 1024.0) << 16u) | i); }
  }
}

/** Once a frame. The two pipes are the ends of the scale: what the model says there holds. */
@compute @workgroup_size(1)
fn gas_scale() {
  let start = machine.from_ == 0.0 && machine.to_ == 0.0;
  let ease = select(min(1.0, 2.0 * frame.seconds), 1.0, start);
  if (summed(ENDS + 2u) > 0.0) { machine.from_ = mix(machine.from_, log(summed(ENDS) / UNIT / summed(ENDS + 2u)), ease); }
  if (summed(ENDS + 3u) > 0.0) { machine.to_ = mix(machine.to_, log(summed(ENDS + 1u) / UNIT / summed(ENDS + 3u)), ease); }
  room.inlet = machine.inlet;
  room.outlet = machine.outlet;
  room.held = 0.0;
  atomicStore(&tally[HANDED], 0u);
  for (var k = 0u; k < 3u * PLACES; k++) { atomicStore(&tally[WAYS + k], 0u); }
}
/** How dense it is about a particle, on a logarithmic scale: single ones shake, and what lies round them evens that out. */
fn dense_about(i: u32) -> f32 {
  let g = particles[i];
  var sum = log(g.own);
  var weight = 1.0;
  for (var k = i * NEAR; k < (i + 1u) * NEAR; k++) {
    let j = lists[k];
    if (j == NONE) { break; }
    let o = particles[j];
    let d = o.at - g.at;
    let part = 1.0 - dot(d, d) / (g.reach * g.reach);
    if (part <= 0.0 || o.place >= LEFT || parted(g, o)) { continue; }
    sum += part * part * log(o.own);
    weight += part * part;
  }
  return sum / weight;
}
/** The place that a particle counts for in `ways`. */
fn way_place(g: Particle) -> u32 {
  if (frame.kind > SCROLL && g.place == BEHIND) {
    return POCKET + u32(clamp((length(g.at) - HUB) / (HOUSING.y - HUB), 0.0, 0.999) * f32(PLACES - POCKET));
  }
  return select(min(g.place, PLACES - 1u), SUCTION, g.place == VESSEL);
}
fn stray(k: u32) -> f32 { return fract(sin(12.9898 * f32(k % 4099u)) * 43758.547); }
/** Each tints the gas round it, and its first two parcels are streaks. */
@compute @workgroup_size(64)
fn gas_show(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= frame.slots) { return; }
  var g = particles[i];
  grains[i].size = 0.0;
  for (var n = 0u; n < 2u; n++) { grains[frame.slots + 2u * i + n].size = 0.0; }
  if (g.place > LEFT) { return; }
  if (g.place == LEFT) {
    let n = atomicAdd(&tally[HANDED], 1u);
    if (n < TOLD) { room.told[n] = vec4f(f32(i), g.at, 0.0); }
  } else {
    // Slower than this it would lag behind the metal.
    // In the separator all is at the coil's pressure, however little room its liquid leaves the drawn gas.
    let calm = g.place == VESSEL || (g.place == SUCTION && in_back(g.at));
    let squeezed = select((dense_about(i) - machine.from_) / max(0.2, machine.to_ - machine.from_), 0.0, calm);
    g.squeezed += (squeezed - g.squeezed) * min(1.0, 90.0 * frame.seconds);
    g.pace += (g.v - g.pace) * min(1.0, 20.0 * frame.seconds);
    particles[i].squeezed = g.squeezed;
    particles[i].pace = g.pace;
    let place = way_place(g);
    atomicAdd(&tally[WAYS + place], u32(clamp(1.0 + g.squeezed, 0.0, 4.0) * UNIT));
    atomicAdd(&tally[WAYS + PLACES + place], 1u);
    atomicAdd(&tally[WAYS + 2u * PLACES + place], g.carries);
  }
  // On its way in it is as cool as it comes, however it surges; the coil takes it as warm as the model says.
  let warmed = select(clamp(g.squeezed, 0.0, 1.0), 0.0, g.place == SUCTION || g.place == VESSEL);
  let celsius = mix(frame.suction, frame.discharge, warmed);
  let at = MIDDLE_AT + g.at;
  let apart = 1.0 / sqrt(g.dense);
  if (i == frame.marked) {
    room.drop = at;
    room.held = 1.0;
    room.squeezed = warmed;
    room.place = f32(g.place);
  }
  grains[i] = Grain(at, vec2f(0.0), min(18.0, 1.5 * apart), HAZE, celsius, g.squeezed);
  let trail = min(TRAIL, 1.6 * apart / max(1.0, length(g.pace)));
  let about = FULL * stray(3u * i);
  for (var n = 0u; n < min(2u, g.carries); n++) {
    let own = stray(3u * i + 1u + n);
    let off = select(0.0, 0.25 * apart, g.carries > 1u) * select(1.0, -1.0, n == 1u);
    grains[frame.slots + 2u * i + n] = Grain(at + off * vec2f(cos(about), sin(about)), g.pace * trail, 0.5 + 0.6 * own, STREAK, celsius, 0.08 + 0.55 * own * own);
  }
}
/** What the picture's rooms and the processor get to know of all of them. */
@compute @workgroup_size(1)
fn gas_rooms() {
  room.turn = fract(frame.turn + f32(machine.step) * frame.turns);
  for (var k = 0u; k < PLACES; k++) {
    let many = summed(WAYS + PLACES + k);
    if (many > 0.0) { room.ways[k] = summed(WAYS + k) / UNIT / many - 1.0; }
  }
}
