// The wind round a tree, joined to grid-lbm.wgsl, whose tunnel it is. Metres and seconds leave here, y up from the ground.
@compute @workgroup_size(8, 8)
fn tree_wind(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= lbm.shape.nodes)) {
    return;
  }
  let index = lbm_node(vec2i(id.xy));
  let u = lbm_state(index).yz * lbm.a.w;
  force[2u * index] = u.x;
  force[2u * index + 1u] = u.y;
}
