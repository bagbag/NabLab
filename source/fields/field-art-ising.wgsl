// The published Ising plane has one signed spin per node. Only the skinned Field uses nearest sites.
fn art_ising_cell(world: vec2f) -> vec2f {
  return fp_affine(world, ART_ISING_GRID + 4u).components;
}

fn art_ising_spin(cell: vec2f) -> f32 {
  let n = vec2f(f32(fp_u(ART_ISING_GRID + 1u)), f32(fp_u(ART_ISING_GRID + 2u)));
  if (any(cell < vec2f(-0.5)) || any(cell >= n - 0.5)) { return 0.0; }
  return fp_grid_at(ART_ISING_GRID, fp_u(ART_ISING_GRID), vec2i(floor(cell + 0.5)), 1u).x;
}

fn art_spin_mean(world: vec2f, mean: f32) -> f32 {
  if ((view.controls.z & ART_ISING_BIT) == 0u) { return mean; }
  let spin = art_ising_spin(art_ising_cell(world));
  return select(mean, spin, spin != 0.0);
}

fn art_spin_material(world: vec2f, under: vec4f) -> vec4f {
  if ((view.controls.z & ART_ISING_BIT) == 0u) { return under; }
  let xAxis = vec2f(fp_f(ART_ISING_GRID + 4u), fp_f(ART_ISING_GRID + 5u));
  let siteCss = view.transform0.x / length(xAxis);
  if (siteCss < 10.0) { return under; }
  let cell = art_ising_cell(world);
  let spin = art_ising_spin(cell);
  if (spin == 0.0) { return under; }
  let local = cell - floor(cell + 0.5);
  // Ising has two directions along the grid's x axis. The warm tip points along the signed spin.
  let point = local.x * spin;
  let edge = 0.155 * (1.0 - abs(point) / 0.40) - abs(local.y);
  let onePixel = view.transform1.w / (view.transform1.y * siteCss);
  let outline = smoothstep(-0.7 * onePixel, 0.2 * onePixel, edge);
  let face = smoothstep(0.0, 0.75 * onePixel, edge);
  let metal = select(vec3f(0.17, 0.36, 0.55), vec3f(0.95, 0.74, 0.36), point >= 0.0);
  let needle = mix(vec3f(0.018, 0.025, 0.04), metal, face);
  return vec4f(mix(under.rgb, needle, outline), under.a);
}
