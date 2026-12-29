// Cylinders with their valves, chests and ways out, and the metal that steam runs along, as model/line-engine.ts
// lays them out, on top of steam-line.wgsl. What a slice gives and gets is worked out by all from the same moment and then given
// at once. In front of this come CYLINDERS, HOOPS, and what books say of steam and iron (model/steam-facts.ts).
const LAYER = 0.00025; // m: the skin of a casting, which follows every stroke
const JET = 0.62; // the part of a slit that the jet through it fills (Kirchhoff has 0.611 for a free jet)
const ENDS = 6; // covers and faces of the piston by side, then ports
const PLATES_EACH = HOOPS + ENDS;
const PLATES = CYLINDERS * PLATES_EACH;
struct Cylinder {
  rooms: i32, opens: i32, chest: i32, under: i32, // the first of both pipes, of eight openings, and two pipes
  faces: vec2f, port: f32, whole: f32, // m² of the piston, m and m² of the port
  lap: f32, exhaust: f32, relief: f32, relief_area: f32, // m, and Pa at which that valve lifts
  bore: f32, stroke: f32, neck: f32, port_walls: f32,
  leaks: f32, crank: f32, rod: f32, spare: f32, // kg/s for each Pa past the moving valve
}
struct Lining { across: f32, metres: f32, thin: f32, spare: f32, } // of a pipe, m² for each slice; of thinner tubes or not

var<workgroup> takes: array<vec4f, CYLINDERS * 2 * (HOOPS + 3)>; // by side and plate: slice, part of its mass, J, drag
var<workgroup> washed: array<vec2f, CYLINDERS * ENDS>; // kg of water, and J, that go the steam's way

struct Met { turns: f32, gets: f32, gives: f32, drags: f32, lost: f32, }
/**
 * What steam of so many kg in its slice does with a square metre of a wall in this time, `metres` of which it touches, `share` of
 * them all: kg/m² that turn to water, J/m² that the wall gets, that the gas gives (from FLOOR) and lost (from water at 0 °C), and how that slows it.
 * All by the book: Dittus and Boelter for heat, with steam's own numbers as it gets hotter; as much drag as heat (Reynolds and
 * Colburn); Callendar and Nicolson where it turns to water. Very hot steam also shines: the part of a black body's light by its
 * pressure times its depth, within 5 % of B. Leckner (Combustion and Flame 19, 1972) at 8 to 13 bar and 700 to 1300 K, up to
 * 60 % too much at 1 bar, where it is little.
 */
fn meet(g: vec4f, mass: f32, skin: f32, film: f32, metres: f32, share: f32, speed: f32, across: f32, seconds: f32) -> Met {
  let at = saturation(root_of(g.z));
  let push = DRY / (DRY - 1.0);
  let hotter = select(max(0.0, push * (g.z / g.x - g.z / at.y)), 0.0, g.x > at.y);
  let saturated = push * g.z / at.y;
  let own = saturated + hotter;
  let celsius = at.x + hotter / CP_STEAM;
  let colder = at.x - skin;
  let gives = FLOOR + select(saturated - 4200.0 * at.x, own - 4200.0 * skin, colder > 0.0);
  // No more water than is there, and no more steam than a fifth of what is at hand.
  let turns = min(0.2 * mass / metres, max(-film / share, WETS * colder * seconds / gives));
  let hot = celsius + 273.0;
  let rubs = 0.023 * pow(g.x * speed * across / TOUGH, 0.8) * (CONDUCTS_STEAM / across) * pow(hot / 373.0, 0.39) * seconds;
  let layer = 1e-5 * g.z * across;
  let here = 0.01 * hot;
  let there = 0.01 * (skin + 273.0);
  let shines = select(0.0, 0.65 * layer / (layer + 0.17) * 5.67 * (here * here * here * here - there * there * there * there) * seconds, celsius > 300.0);
  let brushes = rubs * (celsius - skin) + shines;
  let holds = select(saturated, own, turns > 0.0);
  return Met(turns, turns * gives + brushes, turns * holds + brushes, rubs / (2100.0 * mass), turns * (holds + FLOOR) + brushes);
}
/** Parts of a slice's mass, J, drag, and the part of the mass that takes its push along. */
fn all_of(turns: f32, joule: f32, drag: f32) -> vec4f { return vec4f(turns, joule, drag, max(0.0, turns)); }
fn keeps_after(h: vec4f, loses: vec4f) -> vec4f {
  return vec4f(h.x * (1.0 - loses.x), h.y * (1.0 - loses.w) / (1.0 + loses.z), h.z - loses.y, 0.0);
}

/** How much hotter the layers of a pipe's wall get by J/m² from the steam and by what is round it, and J/m² from there. */
struct Warmed { by: vec4f, outside: f32, }
fn warm_pipe(layers: vec4f, gets: f32, around: f32, brushes: f32, thin: bool, seconds: f32) -> Warmed {
  let depths = select(vec4f(0.001, 0.002, 0.003, 0.004), vec4f(0.001, 0.0015, 0.0015, 1.0), thin);
  let outside = brushes * (around - select(layers.w, layers.z, thin)) * seconds;
  let on = CONDUCTS * seconds * (layers.xyz - layers.yzw) / (0.5 * (depths.xyz + depths.yzw));
  let into = select(vec4f(gets, on), vec4f(gets, on.xy, 0.0), thin);
  let leaves = select(vec4f(on, -outside), vec4f(on.xy, -outside, 0.0), thin);
  return Warmed((into - leaves) / (depths * HOLDS), outside);
}

fn piston_from(its: Cylinder, angle: f32) -> f32 { // `pistonAt`, without a small difference of big numbers
  let half = sin(0.5 * angle);
  let across = its.crank * sin(angle);
  return 2.0 * its.crank * half * half + across * across / (its.rod + sqrt(its.rod * its.rod - across * across));
}
/** m² that let as much through as a port open so far. The jet into it narrows behind the edge, gives back a part of its speed as it widens again, and loses the rest in the cylinder (Borda and Carnot). */
fn into_port(by: f32, its: Cylinder) -> f32 {
  let fills = JET * clamp(by / its.port, 0.0, 1.0);
  let r = 1.0 / max(fills, 1e-9) - 1.0;
  return select(0.0, its.whole / sqrt(r * r + 1.0), fills > 0.0);
}
/** The jet out of it narrows the less the wider it is open (J. Weisbach). */
fn out_of(by: f32, its: Cylinder) -> f32 {
  let part = clamp(by / its.port, 0.0, 1.0);
  return (JET + (1.0 - JET) * part * part * part) * part * its.whole;
}
/** Puts valve, cock, relief valve and piston of one side where they are at the end of the next run. */
fn set_side(its: Cylinder, laid: Laid, side: i32, angle: f32, valve: f32, cock: f32, seconds: f32) {
  let room = its.rooms + side;
  let long = pipes[room].long;
  let pressure = gas[laid.first].z;
  let piston = piston_from(its, angle);
  let goes = select(valve, -valve, side == 1);
  let at = its.opens + side;
  areas[at] = vec2f(into_port(goes - its.lap, its), out_of(goes - its.lap, its));
  areas[at + 2] = vec2f(out_of(-goes - its.exhaust, its), into_port(-goes - its.exhaust, its));
  areas[at + 4] = vec2f(cock);
  areas[at + 6] = vec2f(its.relief_area * clamp(20.0 * pressure / its.relief - 20.0, 0.0, 1.0), 0.0);
  pipes[room].speed = (its.neck + select(piston, its.stroke - piston, side == 1) - long) / seconds;
  pipes[room].push = 0.0;
}
/** N on the piston away from its first side in the last run. */
fn force_on(its: Cylinder) -> f32 {
  return pipes[its.rooms].push * its.faces.x - pipes[its.rooms + 1].push * its.faces.y - AIR.y * (its.faces.x - its.faces.y);
}

struct Plate { upper: vec4f, lower: vec4f, film: f32, lost: f32, water: f32, water_heat: f32, } // °C by layer; kg/m²; J and kg since the start
/** What steam and one plate do to each other in this time: a ring of the bore, a cover, a face of the piston or a port. */
fn soak(metal: Plate, cylinder: i32, plate: i32, its: Cylinder, laid: array<Laid, 2>, cocks: f32, seconds: f32) -> Plate {
  let ring = its.stroke / f32(HOOPS);
  let end = plate - HOOPS;
  let is_port = end >= 4;
  let all = select(select(select(its.faces.x, its.faces.y, end >= 2), its.port_walls, is_port), PI * its.bore * ring, end < 0);
  var next = metal;
  var both = laid;
  let skin = metal.upper.x;
  var gets = 0.0;
  for (var side = 0; side < 2; side++) {
    if (end >= 0 && select(end / 2, end - 4, is_port) != side) { continue; }
    let first = both[side].first;
    let now = pipes[its.rooms + side].now;
    let k = select(select(HOOPS + end % 2, HOOPS + 2, is_port), select(plate, HOOPS - 1 - plate, side == 1), end < 0);
    let at = (2 * cylinder + side) * (HOOPS + 3) + k;
    var i = first + select(0, now - 1, end == 1 || end == 3);
    var metres = all;
    if (end < 0) {
      let begins = its.neck + f32(k) * ring;
      let ends = min(begins + ring, pipes[its.rooms + side].long);
      metres = PI * its.bore * (ends - begins);
      i = first + min(now - 1, i32(0.5 * (begins + ends) / both[side].slice));
    }
    if (metres <= 0.0) {
      takes[at] = vec4f(-1.0);
      continue;
    }
    let g = gas[i];
    let mass = held[i].x;
    // The steam in a chamber goes half as fast as its piston, and in a port as fast as it fills or leaves the cylinder.
    let speed = select(select(0.5 * abs(pipes[its.rooms + side].speed), abs(g.y), now > 1),
      abs(went[its.opens + side] - went[its.opens + 2 + side]) / (seconds * g.x * its.whole), is_port);
    let share = metres / all;
    let met = meet(g, mass, skin, next.film, metres, share, speed, select(its.bore, 2.0 * its.port, is_port), seconds);
    next.film += met.turns * share;
    next.lost += met.lost * metres;
    gets += met.gets * share;
    takes[at] = vec4f(f32(i), met.turns * metres / mass, met.gives * metres, met.drags * metres);
  }
  // Each layer is half as thick again as the one before.
  let depths = LAYER * vec4f(1.0, 1.5, 2.25, 3.375);
  let on_upper = CONDUCTS * seconds * (metal.upper - vec4f(metal.upper.yzw, metal.lower.x)) / (1.25 * depths);
  let on_lower = vec4f(CONDUCTS * seconds * (metal.lower.xyz - metal.lower.yzw) / (1.25 * 5.0625 * depths.xyz), LAGGING * (metal.lower.w - 20.0) * seconds);
  next.upper += (vec4f(gets, on_upper.xyz) - on_upper) / (depths * HOLDS);
  next.lower += (vec4f(on_upper.w, on_lower.xyz) - on_lower) / (5.0625 * depths * HOLDS);
  if (end >= 0) {
    // Set: half a millimetre of water stays; the rest goes in a third of a second, and with open cocks in half a one.
    let along = min(next.film, 3.0 * max(0.0, next.film - 0.5) * seconds);
    let down = min(next.film - along, 2.0 * cocks * next.film * seconds);
    let warm = 4200.0 * next.upper.x;
    next.film -= along + down;
    next.water += down * all;
    next.water_heat += down * all * warm;
    washed[cylinder * ENDS + end] = vec2f(along * all, along * all * (warm - FLOOR));
  }
  return next;
}
fn taken_at(i: i32, begins: i32, k: i32) -> vec4f {
  let t = takes[begins + clamp(k, 0, HOOPS + 2)];
  return select(vec4f(0.0), all_of(t.y, t.z, t.w), k >= 0 && i32(t.x) == i);
}
/** What slice `q` of a side of the cylinder loses to all the plates that it touches. */
fn lost_to_metal(i: i32, q: i32, side: i32, its: Cylinder, laid: Laid) -> vec4f {
  let around = i32(floor((f32(q) * laid.slice - its.neck) / its.stroke * f32(HOOPS)));
  let begins = side * (HOOPS + 3);
  var sum = taken_at(i, begins, HOOPS) + taken_at(i, begins, HOOPS + 1) + taken_at(i, begins, HOOPS + 2);
  // The last slice is up to twice as long.
  for (var k = around - 1; k < min(HOOPS, around + 5); k++) { sum += taken_at(i, begins, k); }
  return sum;
}
/** kg that slip past the moving valve from each slice of the chest. */
fn slips_past(its: Cylinder, chest: Laid, under: Laid, turning: f32, seconds: f32) -> f32 {
  return min(1.0, abs(turning)) * its.leaks * max(0.0, gas[chest.first].z - gas[under.first].z) * seconds / f32(chest.slices);
}
