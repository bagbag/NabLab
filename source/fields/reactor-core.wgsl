// The neutrons, the heat and the water of a reactor's core (runtime/reactor-core.ts): the rules of model/reactor.ts, whose
// numbers stand before this as constants. Lengths are world units from the core's top left corner, y down.
struct Step {
  base: u32, late: f32, pad0: u32, pad1: u32, // the lot this step begins with, and the share that comes late
  rods: array<vec4f, 2>, // how far each is in
}
struct Tally { now: u32, next: atomic<u32>, splits: atomic<u32>, pad: u32, } // neutrons there are, those kept so far, and all splits
@group(0) @binding(0) var<uniform> round: Step;
@group(0) @binding(1) var<storage, read> neutrons: array<vec4f>; // x, y, direction, how far slowed
@group(0) @binding(2) var<storage, read_write> kept: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> tally: Tally;
@group(0) @binding(4) var<storage, read_write> splits: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read> cells: array<f32>; // the heat of every cell, then the glow round every cell
@group(0) @binding(6) var<storage, read_write> warmed: array<f32>;
// Workgroups for the neutrons, then what draws them.
@group(1) @binding(0) var<storage, read_write> counts: array<u32, 8>;

var<private> random: u32;
fn scramble(value: u32) -> u32 {
  let state = value * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
/** From 0 up to, never at, 1. */
fn draw() -> f32 {
  random = scramble(random);
  return f32(random >> 8u) / 16777216.0;
}
fn turn() -> f32 { return TURN * draw(); }
/** A whole turn more for the share of them the picture shows. It stays with a neutron for life and changes no flight. */
fn marked(k: u32) -> f32 { return select(0.0, TURN, scramble(random + k) % SHOWN_OF == 0u); }

fn is_plate(at: vec2i) -> bool {
  return at.x >= PLATES.x && at.x < PLATES.z && at.y >= PLATES.y && at.y < PLATES.w && (at.x - PLATES.x) % PLATE_PITCH < PLATE_WIDE;
}
fn density(heat: f32) -> f32 {
  let dry = clamp((heat - BOILS) / BOIL_OFF, 0.0, 1.0);
  let steam = dry / (dry + (1.0 - dry) * STEAM_SHARE);
  return (1.0 - steam) * (1.0 - THINS * (min(heat, BOILS) - INLET)) + steam * STEAM_SHARE;
}
fn in_rod(p: vec2f) -> bool {
  let k = i32(nearest((p.x - ROD_FIRST) / ROD_PITCH));
  if (k < 0 || k >= RODS || p.y >= CORE_BOTTOM || abs(p.x - ROD_FIRST - f32(k) * ROD_PITCH) >= ROD_HALF) {
    return false;
  }
  return p.y < CORE_TOP + round.rods[k / 4][k % 4] * (CORE_BOTTOM - CORE_TOP);
}
fn nearest(x: f32) -> f32 { return floor(x + 0.5); }
fn keep(neutron: vec4f) {
  let n = atomicAdd(&tally.next, 1u);
  // A full buffer drops what is born; the rods fall long before.
  if (n < ROOM) {
    kept[n] = neutron;
  }
}

/** One step of one neutron: it flies, bounces, is swallowed, or splits a nucleus, which lets out two or three. */
@compute @workgroup_size(64)
fn reactor_fly(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= tally.now) {
    return;
  }
  random = scramble(id.x ^ round.base);
  var one = neutrons[id.x];
  if (one.w <= FLASH) {
    // No neutron but the light of a split, which only fades.
    one.w -= STEP / FLASH_TIME;
    if (one.w > FLASH - 1.0) {
      keep(one);
    }
    return;
  }
  var time = STEP;
  if (one.w == WAITING) {
    if (draw() >= LATE_RATE * STEP) {
      keep(one);
      return;
    }
    one.w = 0.0;
    time = STEP * draw();
  }
  // It looks around at random distances as short as the densest material asks for, and passes on where there is less
  // (Woodcock's method). About two looks a step; more than 64 do not happen.
  for (var look = 0; look < 64; look++) {
    let speed = SPEED_FAST + (SPEED_SLOW - SPEED_FAST) * one.w / SLOW;
    let way = -log(1.0 - draw()) / MOST;
    let left = time * speed;
    let p = one.xy + min(way, left) * vec2f(cos(one.z), sin(one.z));
    one = vec4f(p, one.zw);
    if (any(p < vec2f(0.0)) || any(p >= FIELD)) {
      return;
    }
    if (way >= left) {
      break;
    }
    time -= way / speed;
    let lot = draw() * MOST;
    let slow = one.w >= SLOW;
    let at = min(vec2i(p / CELL), CELLS - 1);
    let c = at.y * CELLS.x + at.x;
    let heat = cells[c];
    if (is_plate(at)) {
      var takes = 0.0;
      if (slow) {
        takes = FUEL_TAKES_SLOW;
      } else if (one.w > MIDDLE_FROM && one.w < MIDDLE_TO) {
        takes = FUEL_KEEPS_MIDDLE * (1.0 + BROADENING * (sqrt(heat + 273.0) - sqrt(INLET + 273.0)));
      }
      if (lot < takes) {
        if (slow && draw() < SPLITTING) {
          atomicAdd(&tally.splits, 1u);
          atomicAdd(&splits[c], 1u);
          let out = select(2, 3, draw() < 0.5);
          for (var k = 0; k < out; k++) {
            let slowed = select(0.0, WAITING, draw() < round.late);
            keep(vec4f(p, turn() + marked(u32(k)), slowed));
          }
          if (scramble(random + 7u) % FLASH_OF == 0u) {
            keep(vec4f(p, 0.0, FLASH));
          }
        }
        return;
      }
      if (lot < takes + FUEL_BOUNCE) {
        one.z = turn() + TURN * floor(one.z / TURN);
      }
    } else if (in_rod(p)) {
      if (one.w > MIDDLE_FROM && lot < ROD_SWALLOWS) {
        return;
      }
    } else {
      let dense = density(heat);
      let swallows = select(0.0, WATER_SWALLOWS * dense, slow);
      if (lot < swallows) {
        return;
      }
      if (lot < swallows + WATER_BOUNCE * dense) {
        one.z = turn() + TURN * floor(one.z / TURN);
        one.w = min(SLOW, one.w - BOUNCES_IN_ONE * log(1.0 - draw()));
      }
    }
  }
  keep(one);
}

fn heat_at(at: vec2i) -> f32 { return cells[at.y * CELLS.x + at.x]; }
fn glow_at(at: vec2i) -> f32 {
  let q = clamp(at, vec2i(0), CELLS - 1);
  return cells[CELLS.x * CELLS.y + q.y * CELLS.x + q.x];
}
/** Heat from the splits into the plates, from them into the water, up with the water and across it. */
@compute @workgroup_size(8, 8)
fn reactor_warm(@builtin(global_invocation_id) id: vec3u) {
  let at = vec2i(id.xy);
  if (any(at >= CELLS)) {
    return;
  }
  let c = at.y * CELLS.x + at.x;
  // Against the mean of all plate cells at full power.
  let share = f32(atomicExchange(&splits[c], 0u)) * f32(PLATE_CELLS) / FULL_POWER;
  let here = cells[c];
  let sides = array(vec2i(max(at.x - 1, 0), at.y), vec2i(min(at.x + 1, CELLS.x - 1), at.y));
  var gain = 0.0;
  if (is_plate(at)) {
    for (var k = 0; k < 2; k++) {
      let there = heat_at(sides[k]);
      gain -= select(HAND_OVER * (here - min(there, BOILS)), MIXING * (here - there), is_plate(sides[k]));
    }
    warmed[c] = here + FUEL_WARMING * share + STEP * gain;
  } else {
    let under = at + vec2i(0, 1);
    var below = INLET;
    if (under.y < CELLS.y && !is_plate(under)) {
      below = heat_at(under);
    }
    gain = RISE / CELL * (below - here);
    for (var k = 0; k < 2; k++) {
      let there = heat_at(sides[k]);
      gain += select(MIXING * (there - here), WATER_WARMING * HAND_OVER * (there - min(here, BOILS)), is_plate(sides[k]));
    }
    warmed[c] = here + STEP * gain;
  }
  // The glow follows the splits round it within a quarter of a second. Only the picture has it.
  let around = 0.2 * (glow_at(at) + glow_at(at - vec2i(1, 0)) + glow_at(at + vec2i(1, 0)) + glow_at(at - vec2i(0, 1)) + glow_at(at + vec2i(0, 1)));
  warmed[CELLS.x * CELLS.y + c] = mix(around, share / STEP, 0.07);
}

/** Closes a step: the steady source adds its neutrons, and what was kept is what there is. */
@compute @workgroup_size(1)
fn reactor_turn() {
  for (var k = 0u; k < SOURCE; k++) {
    random = scramble(round.base ^ (0x5bd1e995u + k));
    keep(vec4f(0.6 + 0.7 * draw(), 0.35 + 0.4 * draw(), turn() + marked(0u), 0.0));
  }
  let now = min(atomicExchange(&tally.next, 0u), ROOM);
  tally.now = now;
  counts[0] = (now + 63u) / 64u;
  counts[5] = now;
}
