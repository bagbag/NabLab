// The rock under the soil in an earthquake, joined to grid-elastic.wgsl, whose waves these are: metres and seconds, the
// grid's y down from the soil's floor. Here are only the fault that slips, how far the rock is off its place, and what the
// soil and the picture get to see. The elastic motion planes 2 and 3 keep how far; plane 2 also the count of steps, in the band.
struct Rock {
  faults: array<vec4f, QUAKES>, // where each slips first, x and metres down, how far, and the step of the rock it starts at
}
@group(1) @binding(0) var<uniform> rock: Rock;
// From ROCK_TOP two words a sample: how fast the rock's top moves aside and up; behind all of them, how far off it is.
@group(1) @binding(1) var<storage, read_write> tally: array<atomic<u32>>;
// For the drawing: the squeeze and the shear, in m/s, then how far the rock is off aside and up.
@group(1) @binding(2) var look: texture_storage_2d<rgba16float, write>;

// Along the fault, up; then across it.
const FAULT_UP = vec2f(cos(ROCK_DIP), -sin(ROCK_DIP));
const FAULT_ACROSS = vec2f(sin(ROCK_DIP), cos(ROCK_DIP));

/** The metres of a place in the grid. */
fn metres(p: vec2f) -> vec2f { return (p - f32(elastic.shape.band) + 0.5) * ROCK_CELL + vec2f(ROCK_LEFT, 0.0); }
/** How far a place is across a fault, and how far down along it from the rock's top. */
fn beside(at: vec2f, fault: vec4f) -> vec2f {
  let gap = at - fault.xy;
  return vec2f(dot(gap, FAULT_ACROSS), fault.y / sin(ROCK_DIP) - dot(gap, FAULT_UP));
}
/** How fast a fault slips `since` seconds after the start, `down` metres along it: patch after patch, and once at the top. */
fn slipping(since: f32, down: f32, first: f32) -> f32 {
  var sum = 0.0;
  for (var k = 0u; k < BREAKS; k++) {
    // After how long, how far down (below 0: where it starts), half how wide, how far it slips.
    let part = ROCK_BREAKS[k];
    let lasts = select(ROCK_PATCH_LASTS, ROCK_TOP_LASTS, k == 0u);
    let begins = select(part.x, first / RUPTURE, k == 0u);
    let share = (since - begins) / lasts;
    let off = (down - select(part.y, first, part.y < 0.0)) / part.z;
    if (share > 0.0 && share < 1.0 && abs(off) < 1.0) {
      sum += part.w * (1.0 - cos(6.2831853 * share)) / lasts * 0.5 * (1.0 + cos(3.1415927 * off));
    }
  }
  return sum;
}

@compute @workgroup_size(8, 8)
fn rock_slip(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (el_outside(id) || p.y < i32(elastic.shape.band)) { return; }
  let at = el_node(p, 0u);
  let here = el_material(p);
  let mu = el_mu(here);
  let modulus = here.z * here.x * here.x;
  let lambda = modulus - 2.0 * mu;
  for (var k = 0u; k < QUAKES; k++) {
    let fault = rock.faults[k];
    let since = (f32(el_count()) - fault.w) * elastic.a.z;
    if (fault.z == 0.0 || since > ROCK_LASTS) { continue; }
    let first = fault.y / sin(ROCK_DIP);
    // The strain that the slip makes up for, over a line a good cell wide; the shear half a cell on, at the corner.
    let node = beside(metres(vec2f(p)), fault);
    let corner = beside(metres(vec2f(p) + 0.5), fault);
    if (min(abs(node.x), abs(corner.x)) > 3.0 * ROCK_CELL || node.y < -3.0) { continue; }
    let wide = 0.7 * ROCK_CELL;
    let across = exp(-vec2f(node.x * node.x, corner.x * corner.x) / (2.0 * wide * wide)) / (2.5066283 * wide);
    let strain = fault.z * elastic.a.z * across * vec2f(slipping(since, node.y, first), slipping(since, corner.y, first));
    let x = FAULT_ACROSS.x * FAULT_UP.x * strain.x;
    let y = FAULT_ACROSS.y * FAULT_UP.y * strain.x;
    if (p.y == i32(elastic.shape.band)) {
      third[at + EL_SXX] -= 4.0 * mu * (lambda + mu) / modulus * x;
    } else {
      third[at + EL_SXX] -= modulus * x + lambda * y;
      third[at + EL_SYY] -= lambda * x + modulus * y;
    }
    third[at + EL_SXY] -= el_mu_corner(p, mu) * (FAULT_ACROSS.x * FAULT_UP.y + FAULT_ACROSS.y * FAULT_UP.x) * strain.y;
  }
}

/** The share of its way a second that rock moves back. Where a fault broke through near the top, it stays off. */
fn back(at: vec2f) -> f32 {
  var stays = 0.0;
  for (var k = 0u; k < QUAKES; k++) {
    let fault = rock.faults[k];
    let place = beside(at, fault);
    if (fault.z == 0.0 || abs(place.x) > 6.0) { continue; }
    stays = max(stays, (1.0 - smoothstep(2.5, 6.0, abs(place.x))) * (1.0 - smoothstep(0.5 * ROCK_BREAKS[0].z, ROCK_BREAKS[0].z, place.y)));
  }
  return (1.0 - stays) / ROCK_SETTLES;
}
@compute @workgroup_size(8, 8)
fn rock_way(@builtin(global_invocation_id) id: vec3u) {
  let band = elastic.shape.band;
  if (any(id.xy < vec2u(band)) || any(id.xy >= elastic.shape.nodes - band)) { return; }
  let p = vec2i(id.xy);
  let x = el_motion(2u, id.xy);
  let y = el_motion(3u, id.xy);
  let returns = back(metres(vec2f(p)));
  motion[x] += elastic.a.z * (el_new(p, EL_VX) - returns * motion[x]);
  motion[y] += elastic.a.z * (el_new(p, EL_VY) - returns * motion[y]);
}

/** Where to read the rock for a place, so that nothing is mixed across a fault: the grid smears its edge over some cells. */
fn own_side(at: vec2f) -> vec2f {
  var place = at;
  for (var k = 0u; k < QUAKES; k++) {
    let fault = rock.faults[k];
    let off = beside(place, fault).x;
    if (fault.z == 0.0 || abs(off) > 2.0 * ROCK_CELL) { continue; }
    place += FAULT_ACROSS * (select(-2.0, 2.0, off > 0.0) * ROCK_CELL - off);
  }
  return place;
}
/** A place in metres between the grid's nodes: the first of four, and the shares of the next. */
fn between(at: vec2f) -> vec4f {
  let p = (at - vec2f(ROCK_LEFT, 0.0)) / ROCK_CELL - 0.5;
  let most = vec2f(f32(ROCK_COLUMNS), f32(ROCK_ROWS)) - 1.001;
  let inside = clamp(p, vec2f(0.0), most);
  return vec4f(floor(inside) + f32(elastic.shape.band), fract(inside));
}
fn way_at(at: vec2f) -> vec2f {
  let b = between(at);
  let p = vec2u(b.xy);
  let q = array(p, p + vec2u(1u, 0u), p + vec2u(0u, 1u), p + vec2u(1u, 1u));
  var way: array<vec2f, 4>;
  for (var k = 0u; k < 4u; k++) { way[k] = vec2f(motion[el_motion(2u, q[k])], -motion[el_motion(3u, q[k])]); }
  return mix(mix(way[0], way[1], b.z), mix(way[2], way[3], b.z), b.w);
}

@compute @workgroup_size(64)
fn rock_top(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ROCK_SAMPLES) { return; }
  let place = own_side(vec2f(ROCK_LEFT + (f32(id.x) + 0.5) * ROCK_SAMPLE, 0.0));
  let at = vec2f(place.x, 0.0);
  let b = between(at);
  let p = vec2i(b.xy);
  let way = way_at(at);
  let speed = mix(vec2f(el_new(p, EL_VX), -el_new(p, EL_VY)), vec2f(el_new(p + EL_X, EL_VX), -el_new(p + EL_X, EL_VY)), b.z)
    - back(at) * way;
  for (var k = 0u; k < 2u; k++) {
    atomicStore(&tally[ROCK_TOP + 2u * id.x + k], bitcast<u32>(speed[k]));
    atomicStore(&tally[ROCK_TOP + 2u * (ROCK_SAMPLES + id.x) + k], bitcast<u32>(way[k]));
  }
}

/** The squeeze and the shear at a node, over the time that each wave takes for a cell: both are speeds. */
fn waves_at(p: vec2i) -> vec2f {
  let at = el_node(p, 0u);
  // Nothing presses on the rock's top, so there it widens downwards as it narrows aside.
  let aside = current[at + EL_VX] - current[el_node(p - EL_X, EL_VX)];
  let here = el_material(p);
  let ratio = here.y / here.x;
  let squeeze = select(aside + current[at + EL_VY] - current[el_node(p - EL_Y, EL_VY)], 2.0 * ratio * ratio * aside, p.y == i32(elastic.shape.band));
  let shear = current[el_node(p + EL_Y, EL_VX)] - current[at + EL_VX] - current[el_node(p + EL_X, EL_VY)] + current[at + EL_VY];
  return vec2f(squeeze * here.x, shear * here.y);
}
@compute @workgroup_size(8, 8)
fn rock_look(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(look))) { return; }
  let at = vec2f(ROCK_LEFT, 0.0) + (vec2f(id.xy) + 0.5) * ROCK_SAMPLE;
  let b = between(at);
  let p = vec2i(b.xy);
  let waves = mix(mix(waves_at(p), waves_at(p + EL_X), b.z), mix(waves_at(p + EL_Y), waves_at(p + EL_X + EL_Y), b.z), b.w);
  textureStore(look, id.xy, vec4f(waves, way_at(own_side(at))));
}
