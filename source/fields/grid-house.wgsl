// What the air of a house carries besides its warmth, composed after grid-fluid.wgsl, whose passes move the air: how
// stale it is (1 the air it starts with, 0 fresh) and its vapour in g per kg, two passive amounts that follow the same
// flow. Behind a cold face the wall's first cell keeps the water that lies on it, as the vapour it was.
// They live in the accumulator after the pressure: planes 1 and 2 are the latest, 3 and 4 the slice before. Outdoors is
// where the leaks' plane has a rate; there the air turns fresh at that rate, as it turns to the outside temperature.

fn house_carried(slot: u32, index: u32) -> vec2f {
  let count = fluid_count();
  return vec2f(pressure[slot * count + index], pressure[(slot + 1u) * count + index]);
}

fn house_set(slot: u32, index: u32, v: vec2f) {
  let count = fluid_count();
  pressure[slot * count + index] = v.x;
  pressure[(slot + 1u) * count + index] = v.y;
}

// Nodes to a world unit.
fn house_size() -> f32 {
  return round(fluid.cells / fluid.slice);
}

// A box of the house in nodes, its first and those past its last, from world units off the grid's middle: the house
// keeps its place at any size and extent.
fn house_nodes(box: vec4f) -> vec4i {
  return vec4i(round(0.5 * vec4f(fluid.shape.nodes.xyxy) + house_size() * box));
}

fn house_in(p: vec2i, box: vec4f) -> bool {
  let nodes = house_nodes(box);
  return all(p >= nodes.xy) && all(p < nodes.zw);
}

fn house_count(box: vec4f) -> f32 {
  let nodes = house_nodes(box);
  return f32((nodes.z - nodes.x) * (nodes.w - nodes.y));
}

fn house_celsius(z: f32) -> f32 {
  return HOUSE_ZERO + HOUSE_PER_UNIT * z;
}

// The most vapour that air holds, as in model/humidity.ts.
fn house_saturation(celsius: f32) -> f32 {
  let p = MAGNUS_SCALE * exp(MAGNUS_RISE * celsius / (MAGNUS_OFFSET + celsius));
  return VAPOUR_SHARE * p / (AIR_PRESSURE - p);
}

// The water that goes in this slice from the air `off` cells before a cold face to the film on it, or back while there is
// a film. The cells before the face share in it by a smooth curve.
fn house_settles(film: u32, air: u32, off: i32, cold: f32) -> f32 {
  if (!grid_wall(film) || grid_wall(air)) {
    return 0.0;
  }
  let wave = sin(3.14159265 * f32(off) / f32(HOUSE_REACH + 1));
  let part = 2.0 * wave * wave / f32(HOUSE_REACH + 1);
  let room = current_state(air).z;
  // A wall in a sultry summer is no warmer than the house.
  let face = min(house_celsius(room + cold * (fluid.outside - room)), HOUSE_ZERO);
  let over = house_carried(1u, air).y - house_saturation(face);
  let wet = house_carried(1u, film).y;
  return part * clamp(over * (1.0 - exp(-HOUSE_SETTLING * fluid.slice)), -wet, max(0.0, HOUSE_FILM - wet));
}

// What the film at p gains, or the air at p loses.
fn house_dew(p: vec2i, wall: bool) -> f32 {
  for (var k = 0; k < HOUSE_FACES; k++) {
    // The wall's cells along the face's line.
    let into = HOUSE_FACE_INTO[k];
    var face = house_nodes(HOUSE_FACE[k]);
    face = vec4i(face.xy - max(into, vec2i(0)), face.zw + max(-into, vec2i(0)));
    let off = dot(p - face.xy, into);
    let behind = p - off * into;
    if (off < 0 || off > HOUSE_REACH || any(behind < face.xy) || any(behind >= face.zw)) {
      continue;
    }
    let film = fluid_node(behind);
    if (!wall) {
      return house_settles(film, fluid_node(p), off, HOUSE_FACE_COLD[k]);
    }
    if (off > 0) {
      continue;
    }
    var gain = 0.0;
    for (var n = 1; n <= HOUSE_REACH; n++) {
      gain += house_settles(film, fluid_node(p + n * into), n, HOUSE_FACE_COLD[k]);
    }
    return gain;
  }
  return 0.0;
}

fn house_outdoors(index: u32) -> f32 {
  return medium[3u * fluid_count() + index];
}

// `fluid_cubic`, whose smoothing fades out as the air comes to rest: held within its neighbours it does not quite add
// up, and air that rests in a shut room must keep all it carries.
fn house_cubic(t: f32, moved: f32) -> vec4f {
  return fluid_cubic(t) - 0.0125 * (1.0 - moved) * (1.0 - 2.0 * t) * vec4f(1.0, -3.0, 3.0, -1.0);
}

// The amounts carried to p from a position in cells, sampled as `fluid_sample` samples the warmth.
fn house_sample(q: vec2f, p: vec2i, own: vec2f) -> vec2f {
  let moved = min(1.0, 4.0 * distance(q, vec2f(p)));
  let i = vec2i(floor(q));
  let t = fract(q);
  let wx = house_cubic(t.x, moved);
  let wy = house_cubic(t.y, moved);
  var smoothed = vec2f(0.0);
  var sum = vec2f(0.0);
  var air = 0.0;
  var low = vec2f(1e9);
  var high = vec2f(-1e9);
  var plain = any(i < vec2i(2)) || any(i > vec2i(fluid.shape.nodes) - vec2i(4));
  for (var k = 0; k < 16; k++) {
    let x = k & 3;
    let y = k >> 2u;
    let inner = x > 0 && x < 3 && y > 0 && y < 3;
    if (plain && !inner) {
      continue;
    }
    let node = grid_index(fluid.shape, i + vec2i(x - 1, y - 1));
    let wall = grid_wall(node);
    let s = house_carried(1u, node);
    plain = plain || wall;
    smoothed += wx[x] * wy[y] * s;
    if (inner && !wall) {
      let share = select(1.0 - t.x, t.x, x == 2) * select(1.0 - t.y, t.y, y == 2);
      sum += share * s;
      air += share;
      low = min(low, s);
      high = max(high, s);
    }
  }
  if (!plain) {
    return clamp(smoothed, low, high);
  }
  return select(own, sum / max(air, 1e-4), air > 1e-4);
}

// Indoors the air starts at the comfortable 0, as stale as it gets; outdoors as the air outside.
@compute @workgroup_size(8, 8)
fn house_init(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let index = fluid_node(vec2i(id.xy));
  let indoors = house_outdoors(index) == 0.0;
  let rest = vec4f(0.0, 0.0, select(fluid_surroundings(), 0.0, indoors), 0.0);
  let b = 4u * index;
  for (var k = 0u; k < 4u; k++) {
    current[b + k] = rest[k];
    previous[b + k] = rest[k];
  }
  set_third(index, rest);
  // Half of what the rooms' air can hold.
  var carried = select(vec2f(0.0, fluid.damp), vec2f(1.0, 0.5 * house_saturation(HOUSE_ZERO)), indoors);
  if (grid_wall(index)) {
    carried = vec2f(0.0);
  }
  house_set(1u, index, carried);
  house_set(3u, index, carried);
}

// What the ventilation unit does at p: 1 it gives air to a room, 2 it draws a room's, 3 it takes air in outside, 4 it
// blows the stale air out.
fn house_port(p: vec2i) -> u32 {
  if (fluid.unitFlow == 0.0) {
    return 0u;
  }
  if (house_in(p, HOUSE_LIVING) || house_in(p, HOUSE_BEDROOM)) {
    return 1u;
  }
  if (house_in(p, HOUSE_KITCHEN) || house_in(p, HOUSE_BATH)) {
    return 2u;
  }
  return select(select(0u, 4u, house_in(p, HOUSE_EXHAUST)), 3u, house_in(p, HOUSE_INTAKE));
}

fn house_drawn_from(box: vec4f) -> vec3f {
  let port = house_nodes(box);
  var sum = vec3f(0.0);
  for (var y = port.y; y < port.w; y++) {
    for (var x = port.x; x < port.z; x++) {
      let node = fluid_node(vec2i(x, y));
      sum += vec3f(current_state(node).z, house_carried(1u, node));
    }
  }
  let size = port.zw - port.xy;
  return sum / f32(size.x * size.y);
}

// The air an opening of the unit gives: its temperature, stale share and vapour. The exchanger brings the two streams'
// temperatures together without mixing them.
fn house_given(kind: u32) -> vec3f {
  let drawn = 0.5 * (house_drawn_from(HOUSE_KITCHEN) + house_drawn_from(HOUSE_BATH));
  let back = fluid.recovered * (drawn.x - fluid.outside);
  if (kind == 1u) {
    return vec3f(fluid.outside + back, 0.0, fluid.damp);
  }
  return vec3f(drawn.x - back, drawn.yz);
}

// The air that a node of such an opening gives or takes per second and per its volume: both streams move as much, however
// many nodes their openings have.
fn house_rate(kind: u32) -> f32 {
  var nodes = house_count(HOUSE_EXHAUST);
  if (kind == 1u) {
    nodes = house_count(HOUSE_LIVING) + house_count(HOUSE_BEDROOM);
  } else if (kind == 2u) {
    nodes = house_count(HOUSE_KITCHEN) + house_count(HOUSE_BATH);
  } else if (kind == 3u) {
    nodes = house_count(HOUSE_INTAKE);
  }
  return fluid.unitFlow * house_size() * house_size() / nodes;
}

// The openings let air appear and vanish: the pressure is asked to spread it instead of taking the divergence away.
@compute @workgroup_size(8, 8)
fn house_ports(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let kind = house_port(p);
  if (kind > 0u) {
    let given = select(-1.0, 1.0, kind == 1u || kind == 4u);
    third[4u * fluid_node(p) + 3u] -= given * house_rate(kind) * fluid.slice / fluid.cells;
  }
}

// Carries the amounts along the way the warmth has just gone (`current` still holds the speeds it went by), and lets the
// walls and radiators bring the air indoors back to 0.
@compute @workgroup_size(8, 8)
fn house_carry(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let p = vec2i(id.xy);
  let index = fluid_node(p);
  if (grid_wall(index)) {
    house_set(3u, index, vec2f(0.0, house_carried(1u, index).y + house_dew(p, true)));
    return;
  }
  let own = current_state(index);
  let origin = fluid_origin(p, own.xy);
  let outdoors = house_outdoors(index);
  let fresh = max(fluid_past(origin), 1.0 - exp(-outdoors * fluid.slice));
  var carried = house_sample(fluid_inside(origin), p, house_carried(1u, index));
  carried = mix(carried, vec2f(0.0, fluid.damp), fresh);
  carried.y += house_mixed(p, house_carried(1u, index).y) - house_dew(p, false);
  if (outdoors == 0.0) {
    third[4u * index + 2u] *= fluid.warming;
  }
  let steam = select(select(0.0, fluid.pot, house_in(p, HOUSE_POT)), fluid.shower, house_in(p, HOUSE_SHOWER));
  if (steam > 0.0) {
    // Warm, so that it rises.
    carried.y += steam * fluid.slice;
    let warm = (HOUSE_STEAM - HOUSE_ZERO) / HOUSE_PER_UNIT;
    third[4u * index + 2u] = mix(third[4u * index + 2u], warm, 1.0 - exp(-fluid.slice));
  }
  let kind = house_port(p);
  if (kind == 1u || kind == 4u) {
    let given = house_given(kind);
    let share = 1.0 - exp(-house_rate(kind) * fluid.slice);
    carried = mix(carried, given.yz, share);
    third[4u * index + 2u] = mix(third[4u * index + 2u], given.x, share);
  }
  house_set(3u, index, carried);
}

// The vapour that the air at p gains from its open neighbours by swirls too small for the grid. What one gains, the other
// loses.
fn house_mixed(p: vec2i, own: f32) -> f32 {
  let cells = house_size() / HOUSE_METRES;
  let share = min(0.2, HOUSE_MIXING * fluid.slice * cells * cells);
  var gain = 0.0;
  for (var k = 0; k < 4; k++) {
    let beside = p + array(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1))[k];
    if (any(beside < vec2i(0)) || any(beside >= vec2i(fluid.shape.nodes))) {
      continue;
    }
    let index = fluid_node(beside);
    if (!grid_wall(index)) {
      gain += share * (house_carried(1u, index).y - own);
    }
  }
  return gain;
}

// The latest and the slice before change places.
@compute @workgroup_size(8, 8)
fn house_keep(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let index = fluid_node(vec2i(id.xy));
  let next = house_carried(3u, index);
  house_set(3u, index, house_carried(1u, index));
  house_set(1u, index, next);
}

// The velocity, the temperature in °C, the stale share, the relative humidity in % and the vapour, blended as in `fluid_output`.
@compute @workgroup_size(8, 8)
fn house_output(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= fluid.shape.nodes)) {
    return;
  }
  let index = fluid_node(vec2i(id.xy));
  let count = fluid_count();
  let s = mix(previous_state(index), current_state(index), output.blend);
  gridOutputs[output.offset + 2u * index] = s.x;
  gridOutputs[output.offset + 2u * index + 1u] = s.y;
  let celsius = house_celsius(s.z);
  gridOutputs[output.offset + 2u * count + index] = celsius;
  let carried = mix(house_carried(3u, index), house_carried(1u, index), output.blend);
  gridOutputs[output.offset + 3u * count + index] = carried.x;
  gridOutputs[output.offset + 4u * count + index] = min(100.0, 100.0 * carried.y / house_saturation(celsius));
  gridOutputs[output.offset + 5u * count + index] = carried.y;
}
