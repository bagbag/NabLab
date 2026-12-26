// Golden oil in clear water by daylight, or glowing wax in a lamp (ART_LAMP), from the planes of a two-liquids grid
// (model/grid-field.ts): cells from the surface into the oil, which the grid holds to a fraction of a cell, so the edge is
// drawn sharp at any zoom; and the oil's share blurred, whose slope rounds a drop's body. Light comes from the upper left,
// in the lamp from below. Linear color. app/liquids-skin.ts paints the glass and the room.

fn art_liquids_node(q: vec2<i32>, n: vec2<i32>) -> u32 {
  let c=clamp(q,vec2<i32>(0),n-1);
  return u32(c.y*n.x+c.x);
}
fn art_water(under: vec3<f32>, world: vec2<f32>, cover: f32, slope: vec2<f32>) -> vec3<f32> {
  let b=ART_LIQUIDS_GRID;
  let n=vec2<i32>(i32(fp_u(b+1u)),i32(fp_u(b+2u)));
  let count=u32(n.x*n.y);
  let depthPlane=fp_u(b)+3u*count;
  let cell=fp_affine(world,b+4u).components;
  let at=(cell+0.5)/vec2<f32>(n);
  // Quadratic B-splines over the nine nearest nodes, with slopes per cell.
  let nearest=vec2<i32>(round(cell));
  let t=cell-vec2<f32>(nearest);
  let wx=vec3<f32>(0.5*(0.5-t.x)*(0.5-t.x),0.75-t.x*t.x,0.5*(0.5+t.x)*(0.5+t.x));
  let wy=vec3<f32>(0.5*(0.5-t.y)*(0.5-t.y),0.75-t.y*t.y,0.5*(0.5+t.y)*(0.5+t.y));
  let dx=vec3<f32>(t.x-0.5,-2.0*t.x,t.x+0.5);
  let dy=vec3<f32>(t.y-0.5,-2.0*t.y,t.y+0.5);
  var depth=0.0;
  var body=0.0;
  var rise=vec2<f32>(0.0);
  var swell=vec2<f32>(0.0);
  for(var y=0; y<3; y++) {
    for(var x=0; x<3; x++) {
      let node=art_liquids_node(nearest+vec2<i32>(x-1,y-1),n);
      let d=bitcast<f32>(gridOutputs.data[depthPlane+node]);
      let s=bitcast<f32>(gridOutputs.data[depthPlane+count+node]);
      let w=wx[x]*wy[y];
      let g=vec2<f32>(dx[x]*wy[y],wx[x]*dy[y]);
      depth+=w*d;
      rise+=g*d;
      body+=w*s;
      swell+=g*s;
    }
  }
  let devicePerCell=view.transform0.x*view.transform1.y/view.transform1.w/length(fp_frame_row(b+4u));
  let steep=max(length(rise),0.3);
  let covered=clamp(depth/steep*devicePerCell+0.5,0.0,1.0);
  // The body as a dome: steep at the rim and flat inside, leaning with the blurred share further in.
  let rim=exp(-max(depth,0.0)/3.6);
  let lean=-rise/steep*0.95*rim-swell*14.0*(1.0-rim);
  let normal=normalize(vec3<f32>(lean,max(0.12,1.0-0.8*rim)));
  if(ART_LAMP) {
    // The bulb under the lamp: strong and warm at the bottom, spreading sideways and fading upward.
    let across=(at.x-0.5)*1.3;
    let glow=exp(-1.5*(1.0-at.y))*(1.0-0.55*across*across);
    let liquid=mix(vec3<f32>(0.030,0.006,0.075),vec3<f32>(0.42,0.055,0.060),glow*glow)
      +vec3<f32>(0.5,0.2,0.03)*pow(at.y,9.0)*(1.0-across*across);
    if(covered==0.0) { return liquid; }
    let below=0.5+0.5*normal.y;
    let through=1.0-0.45*body;
    var wax=vec3<f32>(1.0,0.115,0.018)*(0.34+0.95*glow*(0.25+0.75*below)*through);
    wax+=vec3<f32>(1.0,0.42,0.07)*(0.08+glow*glow)*(0.12+0.6*below*below)*through;
    wax+=vec3<f32>(1.0,0.35,0.1)*rim*rim*below*(0.10+0.55*glow);
    let shine=pow(max(dot(normal,normalize(vec3<f32>(-0.45,-0.62,0.75))),0.0),42.0);
    wax+=vec3<f32>(1.0,0.72,0.62)*0.16*shine;
    return mix(liquid,wax,covered);
  }
  let wall=v_decode(mix(vec3<f32>(0.800,0.851,0.863),vec3<f32>(0.925,0.929,0.910),at.y));
  // Clear water takes a little red from the wall behind it, more where the jar's sides are seen through.
  let side=min(at.x,1.0-at.x)*f32(n.x)/f32(n.y);
  let edge=exp(-side*16.0);
  var water=wall*mix(vec3<f32>(0.74,0.92,0.95),vec3<f32>(0.52,0.80,0.88),smoothstep(0.1,1.0,at.y));
  water*=1.0-0.38*edge*vec3<f32>(1.0,0.7,0.6);
  water+=vec3<f32>(0.10,0.12,0.11)*exp(-pow((at.x-0.30-0.35*at.y)*3.4,2.0));
  if(covered==0.0) { return water; }
  let sun=normalize(vec3<f32>(-0.5,-0.62,0.75));
  let facing=dot(normal,sun);
  // Light crosses the oil and gathers on the side away from the sun; where the oil is deep it turns to amber.
  let gathered=pow(clamp(0.5-0.5*dot(normal.xy,normalize(sun.xy)),0.0,1.0),2.0);
  let shaft=exp(-pow((at.x-0.30-0.35*at.y)*3.0,2.0));
  var oil=mix(vec3<f32>(1.0,0.70,0.16),vec3<f32>(0.80,0.33,0.012),smoothstep(0.25,1.0,body)*(1.0-0.45*shaft));
  oil*=(0.66+0.40*facing)*(1.0-0.30*edge);
  oil+=vec3<f32>(0.72,0.44,0.07)*gathered*(1.0-body)*1.5;
  // At a grazing look the surface mirrors the dim side of the room, a thin dark line just inside a bright edge.
  oil*=1.0-0.40*smoothstep(0.55,0.95,rim)*clamp(facing*1.4,0.0,1.0);
  oil+=vec3<f32>(1.0,0.95,0.80)*0.9*pow(max(facing,0.0),70.0)*smoothstep(0.12,0.5,rim);
  return mix(water,oil,covered);
}
