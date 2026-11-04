// The last stage: the linear scene, encoded for the output.
@group(0) @binding(0) var scene: texture_2d<f32>;
override dither = false;

@vertex
fn compose_vertex(@builtin(vertex_index) id: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(vec2<f32>(f32((id<<1u)&2u),f32(id&2u))*2.0-1.0,0.0,1.0);
}
@fragment
fn compose_fragment(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let linear=clamp(textureLoad(scene,vec2<i32>(position.xy),0).rgb,vec3<f32>(0.0),vec3<f32>(1.0));
  let encoded=select(1.055*pow(linear,vec3<f32>(1.0/2.4))-vec3<f32>(0.055),linear*12.92,linear<=vec3<f32>(0.0031308));
  if(!dither) { return vec4<f32>(encoded,1.0); }
  // Interleaved gradient noise: fixed per pixel, so a still frame stays still and repeats exactly. Far enough under
  // half a step that a color on a byte value stays there, after float16's round trip costs it up to 0.04 of a step.
  let noise=fract(52.9829189*fract(dot(floor(position.xy),vec2<f32>(0.06711056,0.00583715))));
  return vec4<f32>(encoded+vec3<f32>((noise-0.5)*0.9/255.0),1.0);
}
