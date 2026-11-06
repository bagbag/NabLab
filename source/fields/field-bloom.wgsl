// Bloom chain: dual filter down a mip chain, tent back up with each level added.
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var bilinear: sampler;
// emission: line gain, field gain, field threshold, field full. gain.x: brightness applied before bloom.
struct BloomParams { emission: vec4<f32>, glow: vec4<f32>, gain: vec4<f32>, }
@group(0) @binding(2) var<uniform> params: BloomParams;

struct BloomVertex { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32>, }
@vertex
fn bloom_vertex(@builtin(vertex_index) id: u32) -> BloomVertex {
  let at=vec2<f32>(f32((id<<1u)&2u),f32(id&2u));
  return BloomVertex(vec4<f32>(at*2.0-1.0,0.0,1.0),vec2<f32>(at.x,1.0-at.y));
}
fn bloom_tap(uv: vec2<f32>) -> vec3<f32> { return textureSampleLevel(source,bilinear,uv,0.0).rgb; }
// Scene alpha is line emission: a thin line needs far more gain than a filled area to read after the blur.
// Only bright color glows from the field: in linear, a lift of dark color would show as a grey veil.
fn bloom_emission(uv: vec2<f32>) -> vec3<f32> {
  let scene=textureSampleLevel(source,bilinear,uv,0.0);
  let color=max(scene.rgb,vec3<f32>(0.0))*params.gain.x;
  let bright=smoothstep(params.emission.z,params.emission.w,max(color.r,max(color.g,color.b)));
  return color*(params.emission.y*bright+params.emission.x*scene.a);
}
@fragment
fn bloom_prefilter(vertex: BloomVertex) -> @location(0) vec4<f32> {
  let h=0.5/vec2<f32>(textureDimensions(source));
  return vec4<f32>((bloom_emission(vertex.uv+h*vec2<f32>(-1.0,-1.0))+bloom_emission(vertex.uv+h*vec2<f32>(1.0,-1.0))
    +bloom_emission(vertex.uv+h*vec2<f32>(-1.0,1.0))+bloom_emission(vertex.uv+h*vec2<f32>(1.0,1.0)))*0.25,1.0);
}
@fragment
fn bloom_down(vertex: BloomVertex) -> @location(0) vec4<f32> {
  let h=1.0/vec2<f32>(textureDimensions(source));
  return vec4<f32>((bloom_tap(vertex.uv)*4.0+bloom_tap(vertex.uv+h*vec2<f32>(-1.0,-1.0))+bloom_tap(vertex.uv+h*vec2<f32>(1.0,-1.0))
    +bloom_tap(vertex.uv+h*vec2<f32>(-1.0,1.0))+bloom_tap(vertex.uv+h*vec2<f32>(1.0,1.0)))/8.0,1.0);
}
@fragment
fn bloom_up(vertex: BloomVertex) -> @location(0) vec4<f32> {
  let h=0.5/vec2<f32>(textureDimensions(source));
  return vec4<f32>((bloom_tap(vertex.uv+h*vec2<f32>(-2.0,0.0))+bloom_tap(vertex.uv+h*vec2<f32>(2.0,0.0))
    +bloom_tap(vertex.uv+h*vec2<f32>(0.0,-2.0))+bloom_tap(vertex.uv+h*vec2<f32>(0.0,2.0))
    +2.0*(bloom_tap(vertex.uv+h*vec2<f32>(-1.0,-1.0))+bloom_tap(vertex.uv+h*vec2<f32>(1.0,-1.0))
    +bloom_tap(vertex.uv+h*vec2<f32>(-1.0,1.0))+bloom_tap(vertex.uv+h*vec2<f32>(1.0,1.0))))/12.0,1.0);
}
