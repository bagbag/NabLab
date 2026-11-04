// Scaled Detail: writes the field's raw value bits, so reconstruction upsamples values, never colors.
@fragment
fn field_art_fill(@builtin(position) position: vec4<f32>) -> @location(0) vec4<u32> {
  let v=fp_art(v_world((position.xy-artTexels.margin)/artTexels.toTexel));
  if(v.valid==0u || v.rejected!=0u) { return vec4<u32>(ART_NOT_VALID,0u,0u,0u); }
  return vec4<u32>(bitcast<vec2<u32>>(v.components),0u,0u);
}
