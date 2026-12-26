// The temperature a room's air shares with the things in it, on top of the open mode of grid-lbm.wgsl: solids conduct, the
// flow carries, and a face between two nodes passes on exactly what one loses, so no heat is lost or made. It is kept as °C
// above the room, 0 at rest and beyond the edges. Conductivities are in units of the air's own.
// A plane behind the picture holds metal that does not stand in the air's way, a heat pipe or a back plate. It meets the
// solids in front of it and nothing else.
// The accumulator's planes (`force`): the velocity x and y in nodes a step, then the temperature after and before this step,
// then the same two of the metal behind. lbm_step moves "after" to "before", so one more pass is enough.
// AIR_GIVE and AIR_LEAST come with it: a source gives in over that many °C past its limit, down to that share.
// The medium's planes: the solids' conductivity (0 is air), the metal's behind, the heat sources and the fan.

// Air's viscosity over its diffusivity of heat.
const AIR_PRANDTL = 0.7;
// The vapour in a heat pipe takes the heat along in leaps of this many nodes, beside the way from node to node.
const AIR_LEAP = 16;
// What conducts this many times better than air is metal, which may start warm.
const AIR_METAL = 10.0;

fn air_count() -> u32 {
  return lbm.shape.nodes.x * lbm.shape.nodes.y;
}
fn air_diffusivity() -> f32 {
  return (lbm.a.x - 0.5) / (3.0 * AIR_PRANDTL);
}
// What a node conducts, held to what an explicit step can take.
fn air_conductivity(plane: u32, index: u32) -> f32 {
  return min(air_diffusivity() * medium[plane * air_count() + index], 0.2 * lbm.b.w);
}
fn air_before(index: u32) -> f32 {
  return force[3u * air_count() + index];
}

// The air starts at rest and as warm as the room.
@compute @workgroup_size(8, 8)
fn air_init(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= lbm.shape.nodes)) {
    return;
  }
  let index = lbm_node(vec2i(id.xy));
  let count = air_count();
  force[2u * count + index] = select(0.0, lbm.angle, medium[index] > AIR_METAL);
  force[4u * count + index] = select(0.0, lbm.angle, medium[count + index] > AIR_METAL);
}

// The heat a step takes from node a to its neighbour a + d.
fn air_flux(a: vec2i, d: vec2i) -> f32 {
  let i = lbm_node(a);
  let j = lbm_node(a + d);
  let walls = vec2<bool>(grid_wall(i), grid_wall(j));
  let k = select(vec2f(air_diffusivity()), vec2f(air_conductivity(0u, i), air_conductivity(0u, j)), walls);
  let conducted = 2.0 * k.x * k.y / (k.x + k.y) * (air_before(i) - air_before(j));
  if (any(walls)) {
    return conducted;
  }
  let u = vec2f(force[i] + force[j], force[air_count() + i] + force[air_count() + j]);
  let speed = 0.5 * dot(vec2f(d), u);
  // The temperature at the face, from the node the air comes from and a slope that never overshoots (van Leer).
  let ahead = speed > 0.0;
  let near = air_before(select(j, i, ahead));
  let next = air_before(select(i, j, ahead)) - near;
  let far = select(a + 2 * d, a - d, ahead);
  var slope = 0.0;
  if (all(far >= vec2i(0)) && all(far < vec2i(lbm.shape.nodes)) && !grid_wall(lbm_node(far))) {
    let last = near - air_before(lbm_node(far));
    if (last * next > 0.0) {
      slope = 2.0 * last * next / (last + next);
    }
  }
  return conducted + speed * (near + 0.5 * (1.0 - abs(speed)) * slope);
}

@compute @workgroup_size(8, 8)
fn air_heat(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (any(id.xy >= lbm.shape.nodes) || air_rim(p)) {
    return;
  }
  let index = lbm_node(p);
  let count = air_count();
  let t = air_before(index);
  let behind = air_conductivity(1u, index);
  let there = force[5u * count + index];
  var gain = air_flux(p - vec2i(1, 0), vec2i(1, 0)) - air_flux(p, vec2i(1, 0)) +
    air_flux(p - vec2i(0, 1), vec2i(0, 1)) - air_flux(p, vec2i(0, 1));
  var crossing = 0.0;
  if (grid_wall(index)) {
    if (behind > 0.0) {
      crossing = 0.2 * lbm.b.w * (there - t);
    }
    let share = clamp(1.0 - (t - lbm.a.z) / AIR_GIVE, AIR_LEAST, 1.0);
    gain = (gain + crossing + medium[2u * count + index] * lbm.b.z * share) / lbm.b.w;
  }
  let result = t + gain;
  force[2u * count + index] = result;
  if (grid_runaway(result)) {
    atomicOr(&status, 1u);
  }
  if (behind > 0.0) {
    var carried = -crossing;
    for (var k = 0; k < 8; k++) {
      let d = select(vec2i(1, 0), vec2i(0, 1), (k & 2) != 0) * select(1, -1, (k & 1) != 0) * select(1, AIR_LEAP, k > 3);
      let q = p + d;
      if (all(q >= vec2i(0)) && all(q < vec2i(lbm.shape.nodes))) {
        let other = air_conductivity(1u, lbm_node(q));
        if (other > 0.0) {
          carried += 0.25 * (behind + other) * (force[5u * count + lbm_node(q)] - there);
        }
      }
    }
    force[4u * count + index] = there + carried / lbm.b.w;
  }
}

@compute @workgroup_size(8, 8)
fn air_output(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= lbm.shape.nodes)) {
    return;
  }
  let index = lbm_node(vec2i(id.xy));
  let count = air_count();
  gridOutputs[output.offset + index] = lbm.b.y + force[2u * count + index];
  gridOutputs[output.offset + count + 2u * index] = force[index] * lbm.a.w;
  gridOutputs[output.offset + count + 2u * index + 1u] = force[count + index] * lbm.a.w;
}
