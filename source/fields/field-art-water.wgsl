// Splashing water seen from the side, over a pale wall: the surface where the cover passes one half, the colour from how
// much water light has crossed to get there, white where it foams. The planes follow the cover in the order of the
// row's outputs (model/grid-field.ts): velocity, the water above and the foam. Linear color.
const ART_WATER_SHALLOW = vec3<f32>(0.06,0.40,0.52);
const ART_WATER_DEEP = vec3<f32>(0.004,0.055,0.155);
const ART_WATER_FOAM = vec3<f32>(0.87,0.94,0.96);

fn art_water_plane(cell: vec2<f32>, first: u32) -> f32 {
  let i=vec2<i32>(floor(cell));
  let t=cell-floor(cell);
  let b=ART_SPLASH_GRID;
  return mix(mix(fp_grid_at(b,first,i,1u).x,fp_grid_at(b,first,i+vec2<i32>(1,0),1u).x,t.x),
    mix(fp_grid_at(b,first,i+vec2<i32>(0,1),1u).x,fp_grid_at(b,first,i+vec2<i32>(1,1),1u).x,t.x),t.y);
}
fn art_water_wall(y: f32) -> vec3<f32> {
  // As app/water-skin.ts paints it around the grid.
  return v_decode(mix(vec3<f32>(0.737,0.812,0.851),vec3<f32>(0.894,0.918,0.918),clamp(y,0.0,1.0)));
}
fn art_water(under: vec3<f32>, world: vec2<f32>, cover: f32, slope: vec2<f32>) -> vec3<f32> {
  let b=ART_SPLASH_GRID;
  let cell=fp_affine(world,b+4u).components;
  let nodes=vec2<f32>(f32(fp_u(b+1u)),f32(fp_u(b+2u)));
  let back=art_water_wall(cell.y/nodes.y);
  if(cover<0.05) { return back; }
  let first=fp_u(b);
  let plane=fp_u(b+1u)*fp_u(b+2u);
  let steep=max(length(slope),1e-6);
  let inside=(cover-0.5)/steep;
  let covered=clamp(inside+0.5,0.0,1.0);
  if(covered==0.0) { return back; }
  let devicePerCss=view.transform1.y/view.transform1.w;
  let above=art_water_plane(cell,first+3u*plane);
  let foam=art_water_plane(cell,first+4u*plane);
  // Light fades with the water it has crossed; red goes first.
  var color=mix(ART_WATER_DEEP,ART_WATER_SHALLOW,exp(-5.0*above));
  color=mix(color,back*vec3<f32>(0.45,0.86,0.92),0.6*exp(-11.0*above));
  // The surface turns up to the light: a bright lip, and a soft band under it.
  let up=clamp(slope.y/steep*0.8-slope.x/steep*0.25+0.1,0.0,1.0);
  let near=inside/devicePerCss;
  color=mix(color,vec3<f32>(0.62,0.86,0.9),0.45*up*(1.0-smoothstep(1.5,9.0,near)));
  color=mix(color,vec3<f32>(0.95,1.0,1.0),0.85*up*(1.0-smoothstep(0.8,2.2,near)));
  // Under an overhang or a drop the rim is dark, which gives them their body.
  color*=1.0-0.35*clamp(-slope.y/steep,0.0,1.0)*(1.0-smoothstep(0.5,5.0,near));
  // Bubbles are white at the surface and take the water's colour below it.
  let bubbles=mix(vec3<f32>(0.24,0.58,0.68),ART_WATER_FOAM,exp(-7.0*above));
  color=mix(color,bubbles,0.9*smoothstep(0.08,0.6,foam));
  return mix(back,color,covered);
}
