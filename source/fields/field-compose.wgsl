// The last stage: the linear scene, with bloom screened over it, encoded for the output.
@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var bloomChain: texture_2d<f32>;
@group(0) @binding(2) var bilinear: sampler;
// glow.rgb: tint in linear. glow.w: brightness applied after bloom. gain.x: brightness applied before it.
// gain.y: HDR only, the most color may go over white, as a multiple of white.
struct ComposeParams { emission: vec4<f32>, glow: vec4<f32>, gain: vec4<f32>, }
@group(0) @binding(3) var<uniform> params: ComposeParams;
override dither = false;
override bloom = false;
// The canvas is Display P3: the scene's sRGB primaries are converted, or they would show oversaturated.
override p3 = false;
// The canvas is float16 and may show over white: nothing clamps at 1, bloom adds, and gain.y caps the result.
override hdr = false;
const srgbToP3 = mat3x3<f32>(
  vec3<f32>(0.8224621, 0.0331941, 0.0170827),
  vec3<f32>(0.1775380, 0.9668058, 0.0723974),
  vec3<f32>(0.0, 0.0, 0.9105199),
);

@vertex
fn compose_vertex(@builtin(vertex_index) id: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(vec2<f32>(f32((id<<1u)&2u),f32(id&2u))*2.0-1.0,0.0,1.0);
}
// Over the cap the whole color is scaled down, so its hue holds.
fn compose_fit(color: vec3<f32>, cap: f32) -> vec3<f32> {
  let over=max(color,vec3<f32>(0.0));
  let peak=max(over.r,max(over.g,over.b));
  return select(over,over*(cap/peak),peak>cap);
}
@fragment
fn compose_fragment(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  if(hdr) {
    var over=max(textureLoad(scene,vec2<i32>(position.xy),0).rgb*params.gain.x,vec3<f32>(0.0));
    if(bloom) {
      let uv=position.xy/vec2<f32>(textureDimensions(scene));
      let glow=textureSampleLevel(bloomChain,bilinear,uv,0.0).rgb/f32(textureNumLevels(bloomChain));
      over+=max(glow*params.glow.rgb,vec3<f32>(0.0));
    }
    return finish(compose_fit(over*params.glow.w,max(params.gain.y,1.0)),position);
  }
  var linear=compose_fit(textureLoad(scene,vec2<i32>(position.xy),0).rgb*params.gain.x,1.0);
  if(bloom) {
    // Screen, not add: it cannot pass 1, so no tone map is needed, and a color bloom does not reach stays exact.
    let uv=position.xy/vec2<f32>(textureDimensions(scene));
    let glow=textureSampleLevel(bloomChain,bilinear,uv,0.0).rgb/f32(textureNumLevels(bloomChain));
    linear+=clamp(glow*params.glow.rgb,vec3<f32>(0.0),vec3<f32>(1.0))*(vec3<f32>(1.0)-linear);
  }
  return finish(compose_fit(linear*params.glow.w,1.0),position);
}
fn finish(color: vec3<f32>, position: vec4<f32>) -> vec4<f32> {
  var linear=color;
  if(p3) { linear=srgbToP3*linear; }
  let encoded=select(1.055*pow(linear,vec3<f32>(1.0/2.4))-vec3<f32>(0.055),linear*12.92,linear<=vec3<f32>(0.0031308));
  if(!dither) { return vec4<f32>(encoded,1.0); }
  // Interleaved gradient noise: fixed per pixel, so a still frame stays still and repeats exactly. Far enough under
  // half a step that a color on a byte value stays there, after float16's round trip costs it up to 0.04 of a step.
  let noise=fract(52.9829189*fract(dot(floor(position.xy),vec2<f32>(0.06711056,0.00583715))));
  return vec4<f32>(encoded+vec3<f32>((noise-0.5)*0.9/255.0),1.0);
}
