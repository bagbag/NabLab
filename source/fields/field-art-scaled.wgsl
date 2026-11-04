// Scaled Detail's art_value: one clamped Catmull-Rom stencil over a composed fetch. Catmull-Rom interpolates,
// so a pixel center at 100% is exactly its texel and Scaled 100% equals Direct.
@group(1) @binding(3) var artTexture: texture_2d<u32>;

fn art_fetch(ij: vec2<i32>) -> ArtValue {
  let bits=textureLoad(artTexture,clamp(ij,vec2<i32>(0),artTexels.size-vec2<i32>(1)),0).rg;
  if(bits.x==ART_NOT_VALID) { return ArtValue(vec2<f32>(0.0),false,false); }
  return ArtValue(bitcast<vec2<f32>>(bits),true,false);
}
fn art_weights(t: f32) -> vec4<f32> {
  return vec4<f32>(t*(-0.5+t*(1.0-0.5*t)),1.0+t*t*(-2.5+1.5*t),t*(0.5+t*(2.0-1.5*t)),t*t*(-0.5+0.5*t));
}
// Stepped values have no usable slope, so the fragment treats the whole pixel quad as slope unknown.
fn art_nearest(texel: vec2<f32>) -> ArtValue {
  let nearest=art_fetch(vec2<i32>(floor(texel+vec2<f32>(0.5))));
  return ArtValue(nearest.components,nearest.valid,true);
}
fn art_value(pixel: vec2<f32>) -> ArtValue {
  let texel=pixel*artTexels.toTexel+artTexels.margin-vec2<f32>(0.5);
  let base=floor(texel);
  let t=texel-base;
  let ij=vec2<i32>(base);
  if(all(t==vec2<f32>(0.0))) { return art_fetch(ij); }
  let wx=art_weights(t.x);
  let wy=art_weights(t.y);
  var sum=vec2<f32>(0.0);
  for(var y=0;y<4;y++) {
    for(var x=0;x<4;x++) {
      let sample=art_fetch(ij+vec2<i32>(x-1,y-1));
      if(!sample.valid) { return art_nearest(texel); }
      sum+=sample.components*wx[x]*wy[y];
    }
  }
  return ArtValue(sum,true,false);
}
fn art_center(pixel: vec2<f32>) -> ArtCenter { return ArtCenter(art_value(pixel),view.background); }
