// A dry neighbor's Surface holds the bed, so it cannot contribute to a free-surface slope.
fn art_water_slope(center:vec2<i32>,step:vec2<i32>,b:u32,surfaceWord:u32,depthWord:u32,wet:f32)->f32 {
  let low=center-step;
  let high=center+step;
  let lowWet=fp_grid_at(b,depthWord,low,1u).x>=wet;
  let highWet=fp_grid_at(b,depthWord,high,1u).x>=wet;
  let middle=fp_grid_at(b,surfaceWord,center,1u).x;
  let below=select(middle,fp_grid_at(b,surfaceWord,low,1u).x,lowWet);
  let above=select(middle,fp_grid_at(b,surfaceWord,high,1u).x,highWet);
  let span=select(0.0,1.0,lowWet)+select(0.0,1.0,highWet);
  return (above-below)/max(span,1.0);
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
  let fleck=fract(sin(dot(floor(world*480.0),vec2<f32>(12.9898,78.233)))*43758.5453);
  let sand=mix(vec3<f32>(0.76,0.64,0.40),vec3<f32>(0.85,0.75,0.54),fleck);
  let grass=mix(vec3<f32>(0.31,0.44,0.23),vec3<f32>(0.44,0.56,0.30),fleck);
  let aboveSea=bed-bitcast<f32>(view.controls.w);
  let land=v_decode(mix(sand,grass,smoothstep(0.046,0.055,aboveSea)));

  let band=0.015;
  let bedLine=abs(fract(bed/band+0.5)-0.5)*band;
  let contourWidth=clamp(bedFootprint*1.5,0.00001,band*0.2);
  let contour=0.22*smoothstep(0.0,0.00002,bedFootprint)*(1.0-smoothstep(0.0,contourWidth,bedLine));
  var water=mix(under.rgb,v_decode(vec3<f32>(0.69,0.81,0.84)),contour);
  let shallow=1.0-smoothstep(0.004,0.025,depth.components.x);
  if(dry<1.0 && shallow>0.0) {
    let last=vec2<i32>(i32(fp_u(b+1u))-1,i32(fp_u(b+2u))-1);
    let center=clamp(vec2<i32>(round(cell)),vec2<i32>(0),last);
    if(fp_grid_at(b,depthWord,center,1u).x>=wetThreshold) {
      let dx=art_water_slope(center,vec2<i32>(1,0),b,surfaceWord,depthWord,wetThreshold);
      let dy=art_water_slope(center,vec2<i32>(0,1),b,surfaceWord,depthWord,wetThreshold);
      let perWorld=vec2<f32>(length(fp_frame_row(b+4u)),length(fp_frame_row(b+7u)));
      let slope=length(vec2<f32>(dx,dy)*perWorld);
      let foam=shallow*smoothstep(0.025,0.12,slope)*(0.67+0.33*fleck);
      water=mix(water,v_decode(vec3<f32>(0.93,0.96,0.95)),foam);
    }
  }
  return vec4<f32>(mix(water,land,dry),under.a);
}
