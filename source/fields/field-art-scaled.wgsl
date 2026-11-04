// Scaled Detail's art_value: one clamped Catmull-Rom stencil over a composed fetch. Catmull-Rom interpolates,
// so a pixel center at 100% is exactly its texel, in value and slope. Gate samples between pixels go through
// the stencil, so a line can still differ from Direct's where the field bends sharply.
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
  var low=vec2<f32>(0x1.fffffep+127);
  var high=-low;
  for(var y=0;y<4;y++) {
    for(var x=0;x<4;x++) {
      let sample=art_fetch(ij+vec2<i32>(x-1,y-1));
      if(!sample.valid) { return art_nearest(texel); }
      sum+=sample.components*wx[x]*wy[y];
      if(x>=1 && x<=2 && y>=1 && y<=2) {
        low=min(low,sample.components);
        high=max(high,sample.components);
      }
    }
  }
  // Undershoot on a steep tail changes sign between same-sign texels, and the gate would confirm that false
  // crossing. Held to the four nearest texels, a value crosses a level only where the texels themselves do.
  return ArtValue(clamp(sum,low,high),true,false);
}
fn art_center(pixel: vec2<f32>) -> ArtCenter { return ArtCenter(art_value(pixel),view.background); }
