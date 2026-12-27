// Where a point over the flat picture is seen in the tilted view (model/view-tilt.ts has the same mapping for the pointer
// and the overlays). Lengths are CSS pixels of the flat view.
struct Tilt {
  size: vec4<f32>, // the picture's width and height, the grid's cell, and the depth of the block under the surface
  turn: vec4<f32>, // cosine and sine of the turn, then of the pitch
  place: vec4<f32>, // the point it turns about, how much smaller it is drawn, and how far the block reaches in depth
  height: vec4<f32>, // height per unit of the value, the height never passed, how strongly slopes are lit, the lines' spacing
  world: vec4<f32>, // where the lines count from
  background: vec4<f32>,
}
// How high a value stands.
fn tilt_over(tilt_: Tilt, value: f32) -> f32 {
  return tilt_.height.y*tanh(value*tilt_.height.x/tilt_.height.y);
}
fn tilt_place(tilt_: Tilt, at: vec2<f32>, height: f32) -> vec4<f32> {
  let from_=at-tilt_.place.xy;
  let turned=vec2<f32>(from_.x*tilt_.turn.x-from_.y*tilt_.turn.y,from_.x*tilt_.turn.y+from_.y*tilt_.turn.x);
  let seen=tilt_.place.xy+tilt_.place.z*vec2<f32>(turned.x,turned.y*tilt_.turn.z-height*tilt_.turn.w);
  let near=(turned.y*tilt_.turn.w+height*tilt_.turn.z)/tilt_.place.w;
  let clip=seen/tilt_.size.xy*vec2<f32>(2.0,-2.0)+vec2<f32>(-1.0,1.0);
  return vec4<f32>(clip,0.5-0.5*near,1.0);
}
