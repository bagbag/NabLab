// How steep the free surface is around a point: the steepness at the nine nearest nodes under a quadratic B-spline, so
// foam has no cell-sized steps and does not break along a crest, where the slope itself passes through zero.
// A dry node's Surface holds the bed, so it cannot contribute to a free-surface slope.
fn art_water_steepness(cell:vec2<f32>,b:u32,surfaceWord:u32,depthWord:u32,wet:f32)->f32 {
  let last=vec2<i32>(i32(fp_u(b+1u))-1,i32(fp_u(b+2u))-1);
  let nearest=vec2<i32>(round(cell));
  // The 5 by 5 nodes around: their heights, and whether each is wet.
  var height: array<f32,25>;
  var isWet: array<f32,25>;
  for(var i=0; i<25; i++) {
    let node=clamp(nearest+vec2<i32>(i%5-2,i/5-2),vec2<i32>(0),last);
    height[i]=fp_grid_at(b,surfaceWord,node,1u).x;
    isWet[i]=select(0.0,1.0,fp_grid_at(b,depthWord,node,1u).x>=wet);
  }
  let perWorld=vec2<f32>(length(fp_frame_row(b+4u)),length(fp_frame_row(b+7u)));
  var steepness=0.0;
  var total=0.0;
  for(var y=-1; y<=1; y++) {
    for(var x=-1; x<=1; x++) {
      let at=12+x+5*y;
      let far=abs(cell-vec2<f32>(nearest+vec2<i32>(x,y)));
      let share=select(0.5*(1.5-far)*(1.5-far),0.75-far*far,far<vec2<f32>(0.5));
      let weight=share.x*share.y*isWet[at];
      let low=vec2<f32>(isWet[at-1],isWet[at-5]);
      let high=vec2<f32>(isWet[at+1],isWet[at+5]);
      let rise=high*(vec2<f32>(height[at+1],height[at+5])-height[at])+low*(height[at]-vec2<f32>(height[at-1],height[at-5]));
      steepness+=weight*length(perWorld*rise/max(low+high,vec2<f32>(1.0)));
      total+=weight;
    }
  }
  return steepness/max(total,1e-6);
}

fn art_ground_hash(node:vec2<f32>)->f32 { return fract(sin(dot(node,vec2<f32>(12.9898,78.233)))*43758.5453); }
fn art_ground_noise(at:vec2<f32>)->f32 {
  let node=floor(at);
  let part=smoothstep(vec2<f32>(0.0),vec2<f32>(1.0),at-node);
  return mix(mix(art_ground_hash(node),art_ground_hash(node+vec2<f32>(1.0,0.0)),part.x),
    mix(art_ground_hash(node+vec2<f32>(0.0,1.0)),art_ground_hash(node+vec2<f32>(1.0,1.0)),part.x),part.y);
}
// Ground grain in [0,1], from patches down to grains. Each scale fades to its mean before it gets finer than a few
// device pixels, so zooming in brings out finer grain instead of growing squares.
fn art_ground_grain(world:vec2<f32>)->f32 {
  let devicePerWorld=view.transform0.x*view.transform1.y/view.transform1.w;
  var at=world*40.0;
  var pitch=devicePerWorld/40.0;
  var grain=0.5;
  for(var scale=0; scale<5; scale++) {
    if(pitch<=1.5) { break; }
    grain+=0.35*(art_ground_noise(at)-0.5)*smoothstep(1.5,4.0,pitch);
    // Turned a little each time, so the scales' lattices never line up.
    at=mat2x2<f32>(2.8,2.1,-2.1,2.8)*at;
    pitch/=3.5;
  }
  return clamp(grain,0.0,1.0);
}

// Both planes are reconstructed on the native water lattice before the ordinary dry mask.
fn art_ground_material(world:vec2<f32>, under:vec4<f32>)->vec4<f32> {
  if((view.controls.z&ART_BEACH_BIT)==0u) { return under; }
  let b=ART_WATER_GRID;
  let cell=fp_affine(world,b+4u).components;
  let surfaceWord=fp_u(b+19u);
  let surface=fp_grid_plane_at_cell(cell,b,surfaceWord,false,1u);
  let depthWord=fp_u(b+16u);
  let depth=fp_grid_plane_at_cell(cell,b,depthWord,false,1u);
  let bed=surface.components.x-depth.components.x;
  let bedFootprint=fwidth(bed);
  let depthFootprint=max(fwidth(depth.components.x),0.00001);
  if(surface.valid==0u || depth.valid==0u) { return under; }

  let wetThreshold=fp_f(b+18u);
  let dry=1.0-smoothstep(wetThreshold-depthFootprint,wetThreshold+depthFootprint,depth.components.x);
  let shallow=1.0-smoothstep(0.004,0.025,depth.components.x);
  var fleck=0.5;
  if(dry>0.0 || shallow>0.0) { fleck=art_ground_grain(world); }
  let sand=mix(vec3<f32>(0.76,0.64,0.40),vec3<f32>(0.85,0.75,0.54),fleck);
  let grass=mix(vec3<f32>(0.31,0.44,0.23),vec3<f32>(0.44,0.56,0.30),fleck);
  let aboveSea=bed-bitcast<f32>(view.controls.w);
  let land=v_decode(mix(sand,grass,smoothstep(0.046,0.055,aboveSea)));

  let band=0.015;
  let bedLine=abs(fract(bed/band+0.5)-0.5)*band;
  let contourWidth=clamp(bedFootprint*1.5,0.00001,band*0.2);
  let contour=0.22*smoothstep(0.0,0.00002,bedFootprint)*(1.0-smoothstep(0.0,contourWidth,bedLine));
  var water=mix(under.rgb,v_decode(vec3<f32>(0.69,0.81,0.84)),contour);
  if(dry<1.0 && shallow>0.0) {
    let steepness=art_water_steepness(cell,b,surfaceWord,depthWord,wetThreshold);
    let foam=shallow*smoothstep(0.05,0.35,steepness)*(0.67+0.33*fleck);
    water=mix(water,v_decode(vec3<f32>(0.93,0.96,0.95)),foam);
  }
  return vec4<f32>(mix(water,land,dry),under.a);
}
