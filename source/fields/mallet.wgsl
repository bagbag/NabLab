// The compound Mallet of model/mallet.ts as far as its steam makes it go: steam in slices, valves, metal, cranks, grip and train.
// One dispatch of one workgroup for each picture. Storage is read once at its start and written once at its end; what grows for
// minutes grows in 64 bits on the processor (runtime/mallet-chip.ts), which is told only what this picture added.
struct Wheels { angle: f32, turning: f32, lever: f32, turned: f32, impulse: f32, rubbed: f32, mark: f32, pushes: f32, }
struct Table {
  pipes: array<Laid, PIPES>,
  linings: array<Lining, PIPES>,
  cylinders: array<Cylinder, CYLINDERS>,
  holes: array<Hole, LEVELS * WIDEST>, // by round: no two of one touch the same end or chamber
  areas: array<vec2f, OPENINGS>,
  owner: array<i32, 2 * ((SLICES + 1) / 2)>, // the pipe of each slice
  gear: array<f32>, // m of each unit's valve by angle and lever
}
struct State {
  held: array<vec4f, SLICES>, // kg, kg m/s, J from FLOOR; kg/m² of water on the pipe's wall
  gas: array<vec4f, SLICES>, // kg/m³, m/s, Pa, m³
  lining: array<vec4f, SLICES>, // °C of the pipe's wall by layer
  heats: array<vec4f, SLICES>, // J in this picture: from outside into that wall, and from the steam
  metal: array<vec4f, 2 * PLATES>, // °C by layer
  films: array<vec4f, PLATES>, // kg/m² of water; in this picture J from the steam, kg and J out of the cocks
  stands: array<vec4f, PIPES>, // slices, m to the piston, Pa on it, J that it got in this picture
  passed: array<vec4f, OPENINGS>, // kg, J and N s in this picture
  wheels: array<Wheels, 2>,
  train: vec4f, // m/s, m of the line; m and J at the rail in this picture
  other: vec4f, // whether the front has live steam; kg through the nozzle since the last beat; gas steps in this picture
  log: array<vec4f, LOGS>, // the beats of this picture: kg, and kg/m³ and Pa before the nozzle
  marks: array<vec2f, 2 * MARKS>, // bar on both sides of each unit's near piston
}
struct Asked {
  boiler: vec4f, // kg/m³, Pa, J/kg with its push, how stiff
  wants: vec2f, sands: vec2f, // levers and sand, rear and front
  regulator: f32, cocks: f32, brake: f32, boost: f32, // m², 0 to 1
  flue: f32, brushes: f32, reduced: f32, place: f32, // round the loops; bar over the air's that live steam has for the front; where the train is on this slope:
  slope: f32, bends: f32, mass: f32, rolls: f32, // and how it changes with each m; kg, N, N for each m/s
  faster: f32, steps: u32, began: u32, bare: f32, // the most that a newton on the bare rail grips with
}
@group(0) @binding(0) var<uniform> asked: Asked;
@group(0) @binding(1) var<storage, read> table: Table;
@group(0) @binding(2) var<storage, read_write> state: State;

struct Train { speed: f32, gained: f32, moved: f32, pulled: f32, simple: u32, beat: f32, }
var<workgroup> train: Train;
var<workgroup> wheels: array<Wheels, 2>;
// Pressures that several want to know, each slice adds its part: receiver, the rear's ways out, both sides of each near piston.
var<workgroup> means: array<atomic<u32>, 6>;
const MEANS_FINE = 32.0;
fn mean_of(k: i32) -> f32 { return f32(atomicLoad(&means[k])) / MEANS_FINE; }
/** Adds a slice's part to the mean that it belongs to; of a piston's room, by its share of `room`. */
fn tell(i: i32, which: i32, weight: f32, room: f32) {
  if (which >= 0) { atomicAdd(&means[which], u32(MEANS_FINE * gas[i].z * select(weight, gas[i].w / room, which >= 2))); }
}

fn reservoir(which: i32) -> vec4f { return select(AIR, asked.boiler, which == -1); }

fn grip_at(slip: f32, speed: f32, sand: f32, bare: f32) -> f32 { // `gripAt` for a newton
  let w = abs(slip);
  let rubs = vec2f(bare, GRIP_SANDED) * ((1.0 - GRIP_FALLS) * exp(-GRIP_BY * w) + GRIP_FALLS);
  let e = GRIP_STEEP / rubs * w / max(GRIP_SLOW, abs(speed));
  let f = GRIP_FIRM * e;
  return sign(slip) * dot(vec2f(1.0 - sand, sand), 2.0 * rubs / PI * (f / (1.0 + f * f) + atan(GRIP_SLIDES * e)));
}
/** Turns one unit's wheels with both of its cylinders at once. */
fn turn(u: i32, near: Cylinder, away: Cylinder) {
  var its = wheels[u];
  let speed = train.speed + train.gained;
  let force = vec2f(force_on(near), force_on(away));
  let sand = asked.sands[u];
  let holds_all = BEARINGS + asked.brake * DRIVEN[u] * BLOCKS * WHEEL;
  let slides = SLIDES[u];
  let rings = RINGS[u];
  its.lever += clamp(asked.wants[u] - its.lever, -SLOW, SLOW);
  var impulse = 0.0;
  for (var n = 0; n < TURNS; n++) {
    let was = its.turning;
    its.turned += was * STEP;
    let grips = 9.81 * DRIVEN[u] * grip_at(was * WHEEL - speed, speed, sand, asked.bare);
    impulse += grips * STEP;
    let s = sin(its.angle + its.turned);
    let c = cos(its.angle + its.turned);
    let across = near.crank * vec2f(s, c);
    let on = near.crank * vec2f(c, -s);
    let reach = 1.0 / sqrt(near.rod * near.rod - across * across);
    let lever = across + across * on * reach;
    let bends = on + (on * on - across * across) * reach + across * across * on * on * reach * reach * reach;
    let inertia = INERTIA + slides * dot(lever, lever);
    let drive = -grips * WHEEL + dot(force - slides * bends * was * was, lever);
    let holds = holds_all + rings * (abs(lever.x) + abs(lever.y));
    if (was == 0.0) {
      its.turning = select(0.0, (drive - sign(drive) * holds) / inertia * STEP, abs(drive) > STICKS * holds);
    } else {
      // Friction stops metal, it never turns it back.
      let next = was + (drive - sign(was) * holds) / inertia * STEP;
      its.turning = select(next, 0.0, next * was <= 0.0);
      its.rubbed += holds * abs(was) * STEP;
    }
  }
  its.pushes = impulse;
  its.impulse += impulse;
  wheels[u] = its;
}
/** m that the valve is ahead of its middle, from the table of the gear's rods. */
fn valve_at(u: i32, angle: f32, lever: f32) -> f32 {
  let x = fract(angle / ROUND) * f32(GEAR_TURNS);
  let y = (clamp(lever, -1.0, 1.0) + 1.0) * 0.5 * f32(GEAR_LEVERS);
  let i = min(GEAR_TURNS - 1, i32(x));
  let j = min(GEAR_LEVERS - 1, i32(y));
  let at = (u * (GEAR_TURNS + 1) + i) * (GEAR_LEVERS + 1) + j;
  let next = at + GEAR_LEVERS + 1;
  let v = mix(vec2f(table.gear[at], table.gear[next]), vec2f(table.gear[at + 1], table.gear[next + 1]), y - f32(j));
  return mix(v.x, v.y, x - f32(i));
}
/** Regulator, intercepting and reducing valve. */
fn set_ways() {
  let waits = mean_of(0) * 1e-5 - 1.013;
  let spent = mean_of(1) * 1e-5 - 1.013;
  let boost = asked.boost > 0.5;
  // The rear's exhaust pushes on the larger side of the valve. It falls back once nothing is left to hold it.
  let simple = select(select(train.simple == 1u, false, spent > REDUCES_TURNS * waits), true, boost || (waits < REDUCES_FALLS && spent < REDUCES_FALLS));
  train.simple = u32(simple);
  let joins = vec2f(select(JOIN_AREA, 0.0, simple));
  let parts = vec2f(select(0.0, PART_AREA, boost));
  areas[REGULATOR] = vec2f(asked.regulator);
  areas[REDUCER] = vec2f(select(0.0, REDUCES_AREA * clamp((asked.reduced - waits) / REDUCES_FADES, 0.0, 1.0), simple), 0.0);
  areas[JOINS] = joins;
  areas[JOINS + 1] = joins;
  areas[PARTS] = parts;
  areas[PARTS + 1] = parts;
}
/** The train on its slope. What it gains in a picture is kept by itself, or a small gain on a high speed would be lost. */
fn roll(from_place: f32) {
  let speed = train.speed + train.gained;
  let impulse = wheels[0].pushes + wheels[1].pushes;
  var on = train.moved + from_place - asked.place;
  on -= HILL_LONG * round(on / HILL_LONG);
  let gains = impulse / asked.mass - 9.81 * (asked.slope + asked.bends * on) * SLOW;
  let holds = (asked.rolls + asked.faster * abs(speed) + WIND * speed * speed) / asked.mass * SLOW;
  let free = speed + gains;
  // What only holds stops the train and never turns it round.
  let gained = select(-train.speed, train.gained + gains - sign(free) * holds, abs(free) > holds);
  train.gained = gained;
  train.moved += (train.speed + gained) * SLOW;
  train.pulled += impulse * (train.speed + gained);
}
fn note(u: i32) {
  let its = wheels[u];
  let mark = min(MARKS - 1, i32(fract((its.angle + its.turned) / ROUND) * f32(MARKS)));
  if (f32(mark) != its.mark) {
    wheels[u].mark = f32(mark);
    state.marks[u * MARKS + mark] = 1e-5 * vec2f(mean_of(2 + 2 * u), mean_of(3 + 2 * u));
  }
}

@compute @workgroup_size(WIDE_GROUP)
fn mallet(@builtin(local_invocation_index) index: u32) {
  let me = i32(index);
  // ---- What each invocation is, from storage: a slice, an opening, a plate of a cylinder, and some have a part of the engine ----
  let is_slice = me < SLICES;
  var own = Laid(0, 1, 1.0, 1.0);
  var lining = Lining();
  var of_pipe = 0;
  var cylinder = -1;
  var part = -1; // of that cylinder: its left room (0), its right one (1), its chest (2) or its way out (3)
  var its = Cylinder();
  var wall = vec4f(0.0);
  var film = 0.0;
  var heats = vec2f(0.0);
  if (is_slice) {
    of_pipe = table.owner[me];
    own = table.pipes[of_pipe];
    lining = table.linings[of_pipe];
    wall = state.lining[me];
    film = state.held[me].w;
    held[me] = vec4f(state.held[me].xyz, 0.0);
    gas[me] = state.gas[me];
    for (var k = 0; k < CYLINDERS; k++) {
      let one = table.cylinders[k];
      let at = of_pipe - one.rooms;
      let which = select(select(select(-1, at, at == 0 || at == 1), 2, of_pipe == one.chest), 3, of_pipe == one.under);
      if (which >= 0) {
        cylinder = k;
        part = which;
        its = one;
      }
    }
  }
  let q = me - own.first;
  let chest = table.pipes[its.chest];
  let under = table.pipes[its.under];
  // The mean that this slice's pressure is a part of, and its weight there.
  var mean = -1;
  var weight = 1.0 / f32(own.slices);
  if (is_slice && of_pipe == RECEIVER) { mean = 0; }
  if (part == 3 && cylinder < 2) {
    mean = 1;
    weight *= 0.5;
  }
  if ((part == 0 || part == 1) && cylinder % 2 == 0) { mean = 2 + cylinder + part; }
  var hole = Hole();
  hole.own = -1;
  if (me < LEVELS * WIDEST) { hole = table.holes[me]; }
  let round_of = select(-1, me / WIDEST, hole.own >= 0);
  var passes = vec3f(0.0);
  if (me < OPENINGS) { areas[me] = table.areas[me]; }

  let plate_of = min(me / PLATES_EACH, CYLINDERS - 1);
  let is_plate = me < PLATES;
  var plate = Plate();
  let plates = table.cylinders[plate_of];
  let rooms = array(table.pipes[plates.rooms], table.pipes[plates.rooms + 1]);
  if (is_plate) { plate = Plate(state.metal[2 * me], state.metal[2 * me + 1], state.films[me].x, 0.0, 0.0, 0.0); }
  // Valves and pistons, eight, and two for the wheels, each in a row of 32 of its own, where nobody waits for others.
  let is_side = me < 2 * CYLINDERS;
  let side_of = table.cylinders[min(me / 2, CYLINDERS - 1)];
  let side_laid = table.pipes[side_of.rooms + me % 2];
  let unit = select(-1, me / 64 - 1, me == 64 || me == 128);
  let near_one = table.cylinders[2 * max(unit, 0)];
  let away_one = table.cylinders[2 * max(unit, 0) + 1];
  if (unit >= 0) {
    let w = state.wheels[unit];
    wheels[unit] = Wheels(w.angle, w.turning, w.lever, 0.0, 0.0, 0.0, w.mark, 0.0);
  }
  if (me < PIPES) {
    let stands = state.stands[me];
    pipes[me] = Moving(i32(stands.x), stands.y, 0.0, stands.z, 0.0, 0.0, 0.0, 0.0, 0.0);
  }
  let place = state.train.y;
  if (me == 0) { train = Train(state.train.x, 0.0, 0.0, 0.0, u32(state.other.x), state.other.y); }
  workgroupBarrier();
  if (is_slice && q < pipes[of_pipe].now) { tell(me, mean, weight, own.area * pipes[of_pipe].long); }
  var count = 0u;
  var beats = 0u;

  for (var step = 0u; step < asked.steps; step++) {
    workgroupBarrier();
    if (unit >= 0) { turn(unit, near_one, away_one); }
    workgroupBarrier();
    if (is_side) {
      let u = me / 4;
      let angle = wheels[u].angle + wheels[u].turned + f32(me / 2 % 2) * ROUND / 4.0;
      set_side(side_of, side_laid, me % 2, angle, valve_at(u, angle, wheels[u].lever), asked.cocks * COCK, SLOW);
    }
    if (me == 32) { set_ways(); }
    if (me == 0) {
      atomicStore(&fastest, 0u);
      more = 1u;
    }
    workgroupBarrier();
    if (me < 6) { atomicStore(&means[me], 0u); }
    var through = vec3f(0.0);
    count += run_gas(me, own, of_pipe, hole, round_of, SLOW, &through);
    passes += through;
    workgroupBarrier();

    // ---- What the gas and all round it do to each other ----
    if (is_plate) { plate = soak(plate, plate_of, me % PLATES_EACH, plates, rooms, asked.cocks, SLOW); }
    let here = is_slice && q < pipes[of_pipe].now;
    var loses = vec4f(0.0);
    var gets = vec2f(0.0);
    if (here) { tell(me, mean, weight, own.area * pipes[of_pipe].long); }
    if (is_slice && lining.metres > 0.0) {
      let g = gas[me];
      let h = held[me];
      let loops = lining.thin > 0.0;
      let met = meet(g, h.x, wall.x, film, lining.metres, 1.0, abs(g.y), lining.across, SLOW);
      let on = warm_pipe(wall, met.gets, select(20.0, asked.flue, loops), select(LAGGING, asked.brushes, loops), loops, SLOW);
      film += met.turns;
      wall += on.by;
      heats += lining.metres * vec2f(on.outside, met.lost);
      loses = lining.metres * all_of(met.turns / h.x, met.gives, met.drags);
      if (part == 2 || (part == 3 && q == 0)) {
        let kg = slips_past(its, chest, under, wheels[cylinder / 2].turning, SLOW);
        if (part == 2) {
          // It takes its heat along, and the push of the steam behind it.
          loses += vec4f(kg / h.x, kg * (h.z + g.z * g.w) / h.x, 0.0, kg / h.x);
        } else {
          for (var i = chest.first; i < chest.first + chest.slices; i++) {
            gets += vec2f(kg, kg * (held[i].z + gas[i].z * gas[i].w) / held[i].x);
          }
        }
      }
    }
    workgroupBarrier();
    if (here) {
      if (part == 0 || part == 1) { loses = lost_to_metal(me, q, 2 * cylinder + part, its, own); }
      if (part == 3 && q == 0) {
        let w = cylinder * ENDS;
        gets += washed[w] + washed[w + 1] + washed[w + 2] + washed[w + 3] + washed[w + 4] + washed[w + 5];
      }
      held[me] = keeps_after(held[me], loses) + vec4f(gets.x, 0.0, gets.y, 0.0);
    }
    if (unit >= 0) { note(unit); }
    if (me == 32) { roll(place); }
    if (me == 192) {
      train.beat += went[NOZZLE];
      if ((asked.began + step + 1u) % BEAT_STEPS == 0u) {
        let g = gas[EXHAUST_LAST];
        state.log[beats] = vec4f(train.beat, g.x, g.z, 0.0);
        train.beat = 0.0;
        beats++;
      }
    }
  }
  workgroupBarrier();

  // ---- Back to storage ----
  if (is_slice) {
    state.held[me] = vec4f(held[me].xyz, film);
    state.gas[me] = gas[me];
    state.lining[me] = wall;
    state.heats[me] = vec4f(heats, 0.0, 0.0);
  }
  if (is_plate) {
    state.metal[2 * me] = plate.upper;
    state.metal[2 * me + 1] = plate.lower;
    state.films[me] = vec4f(plate.film, plate.lost, plate.water, plate.water_heat);
  }
  if (round_of >= 0) { state.passed[hole.own] = vec4f(passes, 0.0); }
  if (me < PIPES) { state.stands[me] = vec4f(f32(pipes[me].now), pipes[me].long, pipes[me].push, pipes[me].work); }
  if (unit >= 0) {
    var to = wheels[unit];
    to.angle = ROUND * fract((to.angle + to.turned) / ROUND);
    state.wheels[unit] = to;
  }
  if (me == 0) {
    let now = place + train.moved;
    state.train = vec4f(train.speed + train.gained, now - HILL_LONG * floor(now / HILL_LONG), train.moved, train.pulled);
    state.other = vec4f(f32(train.simple), train.beat, f32(count), 0.0);
  }
}
