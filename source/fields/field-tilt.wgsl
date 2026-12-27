// The finished flat picture on a surface of the field's heights, seen at an angle in parallel projection
// (model/view-tilt.ts has the same mapping for the pointer and the overlays). Lengths are CSS pixels of the flat view.
struct Tilt {
  size: vec4<f32>, // the picture's width and height, the grid's cell, and the depth of the block under the surface
  turn: vec4<f32>, // cosine and sine of the turn, then of the pitch
  place: vec4<f32>, // the point it turns about, how much smaller it is drawn, and how far the block reaches in depth
  height: vec4<f32>, // height per unit of the value, the height never passed, how strongly slopes are lit, the lines' spacing
  world: vec4<f32>, // where the lines count from
  background: vec4<f32>,
}
@group(0) @binding(0) var<uniform> tilt: Tilt;
@group(0) @binding(1) var heights: texture_2d<f32>;
@group(0) @binding(2) var picture: texture_2d<f32>;
@group(0) @binding(3) var smoothly: sampler;

struct TiltVertex {
  @builtin(position) position: vec4<f32>,
  // Taken inside the triangle: at an edge-on slope the pixel's middle can lie far off it.
  @location(0) @interpolate(perspective, centroid) flat_: vec2<f32>,
  // The slope of the surface, per pixel of the flat view.
  @location(1) @interpolate(perspective, centroid) slope: vec2<f32>,
  // 0 on the surface, 1 at the foot of the block's side.
  @location(2) down: f32,
  // The same point at the pixel's middle, whose change from pixel to pixel is even.
  @location(3) even: vec2<f32>,
}

fn tilt_height(node: vec2<i32>) -> f32 {
  let last=vec2<i32>(textureDimensions(heights))-1;
  let value=textureLoad(heights,clamp(node,vec2<i32>(0),last),0).x;
  return tilt.height.y*tanh(value*tilt.height.x/tilt.height.y);
}

// Each instance is one strip between two rows. The outermost row and column on every side are the block's side: they
// lie under the nodes at the edge.
@vertex fn tilt_vertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) strip: u32) -> TiltVertex {
  let grid=vec2<i32>(textureDimensions(heights));
  let ring=vec2<i32>(i32(vertex/2u)-1,i32(strip+(vertex&1u))-1);
  let node=clamp(ring,vec2<i32>(0),grid-1);
  let at=min(vec2<f32>(node)*tilt.size.z,tilt.size.xy);
  let side=any(ring!=node);
  let height=select(tilt_height(node),-tilt.size.w,side);
  let slope=vec2<f32>(tilt_height(node+vec2<i32>(1,0))-tilt_height(node-vec2<i32>(1,0)),
    tilt_height(node+vec2<i32>(0,1))-tilt_height(node-vec2<i32>(0,1)))/(2.0*tilt.size.z);
  let from_=at-tilt.place.xy;
  let turned=vec2<f32>(from_.x*tilt.turn.x-from_.y*tilt.turn.y,from_.x*tilt.turn.y+from_.y*tilt.turn.x);
  let seen=tilt.place.xy+tilt.place.z*vec2<f32>(turned.x,turned.y*tilt.turn.z-height*tilt.turn.w);
  let near=(turned.y*tilt.turn.w+height*tilt.turn.z)/tilt.place.w;
  let clip=seen/tilt.size.xy*vec2<f32>(2.0,-2.0)+vec2<f32>(-1.0,1.0);
  return TiltVertex(vec4<f32>(clip,0.5-0.5*near,1.0),at,slope,f32(side),at);
}

@fragment fn tilt_fragment(in: TiltVertex) -> @location(0) vec4<f32> {
  let picture_=textureSampleLevel(picture,smoothly,in.flat_/tilt.size.xy,0.0);
  let spacing=tilt.height.w;
  var line=0.0;
  if(spacing>0.0) {
    let at=(in.flat_-tilt.world.xy)/spacing;
    let width=max(fwidth(in.even/spacing),vec2<f32>(1e-6));
    let near=abs(fract(at+0.5)-0.5)/width;
    line=max(1.0-smoothstep(0.35,1.1,near.x),1.0-smoothstep(0.35,1.1,near.y));
  }
  if(in.down>0.0) {
    return vec4<f32>(mix(mix(picture_.rgb,vec3<f32>(0.045,0.075,0.10),0.6)*0.6,tilt.background.rgb,0.7*in.down),0.0);
  }
  // Light from the upper left of the screen, whichever way the picture is turned. Level ground keeps its colour.
  let slope=vec2<f32>(in.slope.x*tilt.turn.x-in.slope.y*tilt.turn.y,in.slope.x*tilt.turn.y+in.slope.y*tilt.turn.x);
  let normal=normalize(vec3<f32>(-slope,1.0));
  let sun=normalize(vec3<f32>(-0.6,-0.45,0.8));
  // Slivers seen edge-on along a crest keep the picture's color, or they would show as a row of dots.
  let seen=smoothstep(0.0,0.3,dot(normal,vec3<f32>(0.0,tilt.turn.w,tilt.turn.z)));
  let facing=seen*(dot(normal,sun)/sun.z-1.0);
  let lit=clamp(1.0+tilt.height.z*facing,0.3,1.7);
  let color=picture_.rgb*lit+vec3<f32>(0.03,0.052,0.08)*line*clamp(1.0+1.4*facing,0.35,2.0);
  return vec4<f32>(color,picture_.a);
}
