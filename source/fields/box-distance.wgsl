/** How far a place is from a box round the middle, `half` its half sides; less than 0 inside. */
fn box_distance(p: vec2f, half: vec2f) -> f32 {
  let d = abs(p) - half;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}
