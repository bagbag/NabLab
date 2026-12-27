// The air of the street after a charge, joined to grid-gas-dynamics.wgsl, whose gas it is: metres and seconds, y up,
// densities and pressures over concrete's density. Here is only what the street does to it, and what the street reads.
struct Street {
  charge: vec4f, // where it goes off, its radius and its pressure
  density: f32, // of the charge
  fresh: f32, // whether the air was at rest before it
  hole: f32, // whether the charge still keeps its own place free of walls
  count: u32,
  fade: f32, // of the picture as the air comes to rest
  deep: f32, // how much soil the street lies on
}
struct StreetPiece { off: vec2f, vel: vec2f, angle: f32, spin: f32, metre: i32, info: u32, }
@group(1) @binding(0) var<uniform> street: Street;
@group(1) @binding(1) var<storage, read> street_pieces: array<StreetPiece>;
// How much of each cell the pieces fill, in 1024ths.
@group(1) @binding(2) var<storage, read_write> cover: array<atomic<u32>>;
@group(1) @binding(3) var<storage, read_write> walls: array<f32>;
@group(1) @binding(4) var seen: texture_2d<f32>;
// How far the pressure is over that at rest, the wind, and by what share the density is: -1 in a wall.
@group(1) @binding(5) var shown: texture_storage_2d<rgba16float, write>;
@group(1) @binding(6) var<storage, read_write> tally: array<atomic<u32>>;
// For the drawing: how fast the density changes to the right and up, over itself and in a cell, then how far the
// pressure is over that at rest and by what share the density is, -1 in a wall.
@group(1) @binding(7) var look: texture_storage_2d<rgba16float, write>;

fn air_place(id: vec3u) -> vec2f { return vec2f(AIR_LEFT, 0.0) + AIR_CELL * (vec2f(id.xy) + vec2f(0.5, 0.5 - AIR_GROUND)); }

@compute @workgroup_size(64)
fn air_cover(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= street.count) { return; }
  let p = street_pieces[id.x];
  let kind = p.info & 7u;
  let held = ((p.info >> 4u) & 7u) > 0u;
  // A pane or a thin wall closes the air until it breaks.
  if ((p.info & 128u) != 0u || (!held && COVER[kind] < 1.0)) { return; }
  let half = select(SIDE, SOIL_GRAIN, kind == SOIL) * select(LOOSE[kind] * (1.0 - f32(p.info >> 8u) / 512.0), 0.5, held);
  let at = (vec2f(vec2i((p.metre << 16u) >> 16u, p.metre >> 16u)) + p.off - vec2f(AIR_LEFT, 0.0)) / AIR_CELL + vec2f(0.0, AIR_GROUND);
  let low = at - half / AIR_CELL;
  let high = at + half / AIR_CELL;
  for (var y = floor(low.y); y < high.y; y += 1.0) {
    for (var x = floor(low.x); x < high.x; x += 1.0) {
      let c = vec2i(vec2f(x, y));
      if (any(c < vec2i(0)) || any(c >= vec2i(gas.shape.nodes))) { continue; }
      let part = min(high, vec2f(x, y) + 1.0) - max(low, vec2f(x, y));
      atomicAdd(&cover[gd_node_index(c)], u32(1024.0 * part.x * part.y));
    }
  }
}

// Where a wall was there is room for the air to run into: some at rest, so that no push comes from nowhere.
@compute @workgroup_size(8, 8)
fn air_walls(@builtin(global_invocation_id) id: vec3u) {
  if (gd_outside(id)) { return; }
  let index = gd_node_index(vec2i(id.xy));
  let was = walls[index] > 0.0;
  let at = air_place(id);
  var solid = atomicExchange(&cover[index], 0u) > 512u && (street.hole == 0.0 || distance(at, street.charge.xy) > street.charge.z);
  // Rock, and the soil past its last grains.
  solid = solid || at.y < 0.0 || (at.y < street.deep && (at.x < SOIL_LEFT || at.x > SOIL_RIGHT));
  walls[index] = select(0.0, 1.0, solid);
  if (was && !solid) { air_put(index, gd_conserved(gas.a.y, vec2f(0.0), gas.a.z)); }
}

fn air_put(index: u32, u: vec4f) {
  gd_watch(u);
  for (var k = 0u; k < 4u; k++) { current[4u * index + k] = u[k]; }
}

@compute @workgroup_size(8, 8)
fn air_charge(@builtin(global_invocation_id) id: vec3u) {
  if (gd_outside(id)) { return; }
  let index = gd_node_index(vec2i(id.xy));
  if (street.fresh > 0.0) { air_put(index, gd_conserved(gas.a.y, vec2f(0.0), gas.a.z)); }
  if (!gd_is_wall(index) && distance(air_place(id), street.charge.xy) < street.charge.z) {
    air_put(index, gd_conserved(street.density, vec2f(0.0), street.charge.w));
  }
}

// After every slice: the blast spreads in depth too, as far from the charge as to the sides, so it thins by another
// 1/r, which is exact for a round blast. Then what the pieces and the picture see of the air.
@compute @workgroup_size(8, 8)
fn air_show(@builtin(global_invocation_id) id: vec3u) {
  if (gd_outside(id)) { return; }
  let index = gd_node_index(vec2i(id.xy));
  if (all(id == vec3u(0u))) {
    // Slices cut short push for a shorter time.
    atomicStore(&tally[AIR_PACE], bitcast<u32>(bitcast<f32>(atomicLoad(&haste[1])) / gas.a.x));
  }
  if (gd_is_wall(index)) {
    textureStore(shown, id.xy, vec4f(0.0, 0.0, 0.0, -1.0));
    return;
  }
  let b = 4u * index;
  var u = vec4f(third[b], third[b + 1u], third[b + 2u], third[b + 3u]);
  let way = air_place(id) - street.charge.xy;
  let dt = bitcast<f32>(atomicLoad(&haste[1])) * AIR_CELL;
  let thins = clamp(dot(u.yz, way) / u.x / max(dot(way, way), 0.25) * dt, -0.2, 0.2);
  u = vec4f(u.xyz * (1.0 - thins), u.w - (u.w + gd_pressure(u)) * thins);
  // The street is only so deep: what is pent up finds its way out to the front and the back, and air comes in there.
  let leaves = dt / AIR_LEAVES;
  let wind = u.yz / u.x;
  u = gd_conserved(mix(u.x, gas.a.y, leaves), wind, mix(gd_pressure(u), gas.a.z, leaves));
  // What is left of the fire is hot and so thin that sound races in it, and all the air would have to wait for its short
  // slices. It takes in some air, at the same pressure and speed, until sound is no faster there than AIR_FASTEST.
  let thick = min(GD_GAMMA * gd_pressure(u) / (AIR_FASTEST * AIR_FASTEST), 0.4 * gas.a.y);
  if (u.x < thick) { u = gd_conserved(thick, u.yz / u.x, gd_pressure(u)); }
  if (gd_valid(u)) {
    for (var k = 0u; k < 4u; k++) { third[b + k] = u[k]; }
  }
  textureStore(shown, id.xy, vec4f(clamp(gd_pressure(u) - gas.a.z, -60000.0, 60000.0), u.yz / u.x, max(u.x / gas.a.y - 1.0, -0.99)));
}

// Once a frame.
@compute @workgroup_size(8, 8)
fn air_look(@builtin(global_invocation_id) id: vec3u) {
  if (gd_outside(id)) { return; }
  let c = vec2i(id.xy);
  let here = textureLoad(seen, c, 0);
  var slope = vec2f(0.0);
  for (var k = 0; k < 4; k++) {
    let way = array(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1))[k];
    let there = textureLoad(seen, clamp(c + way, vec2i(0), vec2i(gas.shape.nodes) - 1), 0).w;
    if (there > -1.0 && here.w > -1.0) { slope += 0.5 * vec2f(way) * (there - here.w); }
  }
  textureStore(look, id.xy, vec4f(street.fade * slope / max(1.0 + here.w, 0.3), here.x, here.w));
}
