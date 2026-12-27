// The rock under the soil in an earthquake, joined to grid-elastic.wgsl, whose waves these are: metres and seconds, the
// grid's y down from the soil's floor. Here are only the fault that slips and what the soil and the picture get to see.
struct Rock {
  faults: array<vec4f, QUAKES>, // where it slips, x and metres down, how strongly, and the step of the rock it starts at
}
@group(1) @binding(0) var<uniform> rock: Rock;
// From ROCK_TOP four words a column: how fast the rock's top moves aside and up, and how far off it is.
@group(1) @binding(1) var<storage, read_write> tally: array<atomic<u32>>;
// For the drawing: the squeeze and the shear, in m/s, then how far the rock is off aside and up.
@group(1) @binding(2) var look: texture_storage_2d<rgba16float, write>;

/** How fast the fault slips `since` seconds after the start: uneven patches that break one after the other. */
fn slipping(since: f32) -> f32 {
  var sum = 0.0;
  for (var k = 0u; k < BREAKS; k++) {
    let share = (since - ROCK_BREAKS[k].x) / ROCK_SLIPS;
    if (share > 0.0 && share < 1.0) { sum += ROCK_BREAKS[k].y * (1.0 - cos(6.2831853 * share)) / ROCK_SLIPS; }
  }
  return sum;
}

@compute @workgroup_size(8, 8)
fn rock_slip(@builtin(global_invocation_id) id: vec3u) {
  if (el_outside(id)) { return; }
  let at = el_node(vec2i(id.xy), 0u);
  for (var k = 0u; k < QUAKES; k++) {
    let fault = rock.faults[k];
    if (fault.z == 0.0) { continue; }
    let centre = vec2f(fault.x - ROCK_LEFT, fault.y) / ROCK_CELL + f32(elastic.shape.band) - 0.5;
    if (distance(vec2f(id.xy), centre) > 6.0 * elastic.width) { continue; }
    let slip = slipping((f32(el_count()) - fault.w) * elastic.a.z);
    let add = el_source(id.xy, centre, elastic.width, fault.z * slip * elastic.a.z);
    third[at + EL_SXX] += add.x;
    third[at + EL_SYY] += add.y;
    third[at + EL_SXY] += add.z;
  }
}

@compute @workgroup_size(64)
fn rock_top(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ROCK_COLUMNS) { return; }
  let p = vec2u(id.x, 0u) + elastic.shape.band;
  let way = vec2f(motion[el_motion(0u, p)], -motion[el_motion(1u, p)]);
  // The way settles, so its speed is that of the rock less that.
  let speed = vec2f(el_new(vec2i(p), EL_VX), -el_new(vec2i(p), EL_VY)) - way / EL_SETTLE;
  let words = bitcast<vec4u>(vec4f(speed, way));
  for (var k = 0u; k < 4u; k++) { atomicStore(&tally[ROCK_TOP + 4u * id.x + k], words[k]); }
}

@compute @workgroup_size(8, 8)
fn rock_look(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(look))) { return; }
  let p = vec2i(id.xy + elastic.shape.band);
  let at = el_node(p, 0u);
  let west = el_node(p - EL_X, 0u);
  let north = el_node(p - EL_Y, 0u);
  // Nothing presses on the rock's top, so there it widens downwards as it narrows aside.
  let aside = current[at + EL_VX] - current[west + EL_VX];
  let ratio = elastic.b.y / elastic.b.x;
  let squeeze = select(aside + current[at + EL_VY] - current[north + EL_VY], 2.0 * ratio * ratio * aside, id.y == 0u);
  let shear = current[el_node(p + EL_Y, EL_VX)] - current[at + EL_VX] - current[el_node(p + EL_X, EL_VY)] + current[at + EL_VY];
  // Over the time that each wave takes for a cell, both are speeds.
  textureStore(look, id.xy, vec4f(squeeze * elastic.b.x, shear * elastic.b.y, motion[el_motion(0u, vec2u(p))], -motion[el_motion(1u, vec2u(p))]));
}
