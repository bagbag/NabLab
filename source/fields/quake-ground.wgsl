// The ground of the earthquake scenes, shared by the elastic solver and the picture so both see the same rock.
// Points are in world units from the extent's top left corner. Kinds: 0 uniform, 1 the town's cut, 2 the whole Earth.
const GROUND_TOWN = 1u;
const GROUND_EARTH = 2u;
const EARTH_CENTRE = vec2f(0.5);
const EARTH_RADIUS = 0.375; // world units for 6371 km
const EARTH_INNER_CORE = 0.19173;
const EARTH_CORE = 0.54622;
const EARTH_CRUST = 0.984; // drawn and simulated about 100 km thick, three times the real crust

// Buildings stand on every column of the ground as damped oscillators (house, tower, tree, bridge deck), and the
// surface's motion is recorded over time. Both live in the two instrument planes: a kind's sway in its row, the
// count of slices at the end of these rows, then the record, one row every GROUND_RECORD_EVERY slices.
const GROUND_KINDS = 4u;
const GROUND_ROWS = 16u;
const GROUND_RECORD_EVERY = 9u;
// Hz and share of critical damping. The tower's falls near the soft ground's own.
const GROUND_BUILDINGS = array<vec2f, 4>(vec2f(3.4, 0.08), vec2f(1.25, 0.035), vec2f(2.1, 0.07), vec2f(1.7, 0.05));
// Slices between Restart and the quake.
const GROUND_DELAY = 60u;
// A fault that the slip runs along breaks in uneven patches, one after the other from the origin on, slower than its S
// waves. Each: how far up the fault in world units, seconds after the first, strength.
const GROUND_RUPTURE = array<vec3f, 6>(vec3f(0.0, 0.0, 2.2), vec3f(-0.02, 0.32, 0.6), vec3f(0.02, 0.50, 2.2),
  vec3f(-0.04, 0.72, 1.7), vec3f(0.045, 0.95, 0.85), vec3f(0.06, 1.35, 2.0));
const GROUND_RUPTURE_REACH = 0.1;

// Rows of the instrument planes that keep what each column's buildings went through in this quake. The force on a
// building is its oscillator's ω² q, as in an engineer's response spectrum.
const GROUND_HOUSE = 4u; // the house's largest force; the slice when its chimney broke
const GROUND_LEVEL = 5u; // the ground's motion sideways and up, averaged over 32 nodes each way
const GROUND_TOWER = 6u; // the tower's largest force; the slice when its first windows broke
const GROUND_TILES = 7u; // the slice when the house's first tiles slid
const GROUND_WIDE = 8u; // the same over 112 nodes each way
const GROUND_BREAKS = vec3f(1.10, 0.30, 0.75); // chimney, windows of the tower, tiles

fn ground_records(rows: u32) -> u32 {
  return min(512u, max(rows, GROUND_ROWS + 1u) - GROUND_ROWS);
}

// The town's surface: a rock hill at the left, a river valley, then a plain. groundSurface in model/quake-ground.ts
// is the same curve.
fn town_surface(x: f32) -> f32 {
  let valley = (x - 0.46) / 0.032;
  return 0.232 - 0.036 * (1.0 - smoothstep(0.2, 0.4, x)) + 0.03 * exp(-valley * valley);
}

// How deep the clay reaches below the surface; the sand fills its upper part.
fn town_clay(x: f32, softDepth: f32) -> f32 {
  return softDepth * smoothstep(0.5, 0.67, x);
}
fn town_sand(x: f32, softDepth: f32) -> f32 {
  return 0.42 * town_clay(x, softDepth) * smoothstep(0.55, 0.7, x);
}

// P speed, S speed and density relative to the rock's, and the loss per second; 0 above the ground.
fn town_material(at: vec2f, softDepth: f32) -> vec4f {
  let depth = at.y - town_surface(at.x);
  if (depth < 0.0) {
    return vec4f(0.0);
  }
  if (depth < town_sand(at.x, softDepth)) {
    return vec4f(0.42, 0.3, 0.68, 0.12);
  }
  if (depth < town_clay(at.x, softDepth)) {
    return vec4f(0.6, 0.47, 0.78, 0.12);
  }
  return vec4f(1.0, 1.0, 1.0, 0.06);
}

// The reference Earth of Dziewonski and Anderson (PREM, 1981) at radius x of the surface's: km/s and g/cm³. Waves
// bend because these speeds change with depth. The crust and the upper mantle's lid are simplified.
fn earth_material(x: f32) -> vec4f {
  let x2 = x * x;
  let x3 = x2 * x;
  if (x > 1.0) {
    return vec4f(0.0);
  }
  if (x < EARTH_INNER_CORE) {
    return vec4f(11.2622 - 6.364 * x2, 3.6678 - 4.4475 * x2, 13.0885 - 8.8381 * x2, 0.1);
  }
  if (x < EARTH_CORE) {
    return vec4f(11.0487 - 4.0362 * x + 4.8023 * x2 - 13.5732 * x3, 0.0,
      12.5815 - 1.2638 * x - 3.6426 * x2 - 5.5281 * x3, 0.1);
  }
  let deep = 7.9565 - 6.4761 * x + 5.5283 * x2 - 3.0807 * x3;
  if (x < 0.56977) {
    return vec4f(15.3891 - 5.3181 * x + 5.5242 * x2 - 2.5514 * x3,
      6.9254 + 1.4672 * x - 2.0834 * x2 + 0.9783 * x3, deep, 0.18);
  }
  if (x < 0.89484) {
    return vec4f(24.952 - 40.4673 * x + 51.4832 * x2 - 26.6419 * x3,
      11.1671 - 13.7818 * x + 17.4575 * x2 - 9.2777 * x3, deep, 0.18);
  }
  if (x < 0.93722) {
    return vec4f(39.7027 - 32.6166 * x, 22.3512 - 18.5856 * x, 11.2494 - 8.0298 * x, 0.18);
  }
  if (x < EARTH_CRUST) {
    return vec4f(20.3926 - 12.2569 * x, 8.9496 - 4.4597 * x, 7.1089 - 3.8045 * x, 0.3);
  }
  return vec4f(6.5, 3.75, 2.9, 0.6);
}

// P speed, S speed, density and loss of the ground at a point, for the rock (or the Earth's fastest mantle) given.
fn ground_material(kind: u32, at: vec2f, softDepth: f32, rock: vec3f) -> vec4f {
  switch (kind) {
    case GROUND_TOWN: {
      return vec4f(rock, 1.0) * town_material(at, softDepth);
    }
    case GROUND_EARTH: {
      let earth = earth_material(distance(at, EARTH_CENTRE) / EARTH_RADIUS);
      return vec4f(rock / vec3f(13.7166, 7.2647, 5.0), 1.0) * earth;
    }
    default: {
      return vec4f(rock, 0.0);
    }
  }
}
