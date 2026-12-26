// A water grid as it looks from above: its bed of sand, rock and grass (or a tiled tank), clear water that darkens with
// depth, sunlight bent by the waves, and the foam and wet sand the solver leaves (grid-shallow-water.wgsl). Every wave,
// current, foam patch and waterline is the solver's; the ground's grain, the trees and the wind ripples too fine for the
// grid are texture. Wave slopes are drawn steeper than they are (SEA_STEEPEN), or a real swell would hardly show.
const SEA_STEEPEN=5.0;
const SEA_SUN=vec3<f32>(-0.55,-0.5,0.67);

fn art_hash(node:vec2<f32>)->f32 {
  var h=bitcast<vec2<u32>>(vec2<i32>(node))*vec2<u32>(1597334673u,3812015801u);
  h.x=(h.x^h.y)*1597334673u;
  h.x^=h.x>>15u;
  return f32((h.x*2246822519u)>>8u)/16777216.0;
}
// Smooth noise in [0,1], then its slope (sea-noise.wgsl, which repeats every 32 nodes).
fn art_noise(at:vec2<f32>)->vec3<f32> {
  let texel=textureSampleLevel(seaNoise,seaRepeat,at/32.0,0.0).xyz;
  return vec3<f32>(texel.x,3.2*(texel.yz-0.5));
}
// Three finer and finer layers of it.
fn art_layers(at:vec2<f32>)->f32 { return textureSampleLevel(seaNoise,seaRepeat,at/32.0,0.0).w; }
const SEA_TURN=mat2x2<f32>(1.6,1.2,-1.2,1.6);
// Distance to the nearest of one random point per cell, and that point's own number.
fn art_cells(at:vec2<f32>)->vec2<f32> {
  let node=floor(at);
  var nearest=vec2<f32>(9.0,0.0);
  for(var i=0; i<9; i++) {
    let c=node+vec2<f32>(f32(i%3-1),f32(i/3-1));
    let n=art_hash(c);
    let to=c+vec2<f32>(n,art_hash(c+vec2<f32>(57.0,113.0)))-at;
    let d=dot(to,to);
    if(d<nearest.x) { nearest=vec2<f32>(d,fract(n*7.31)); }
  }
  return vec2<f32>(sqrt(nearest.x),nearest.y);
}

struct ArtSea {
  depth:f32, bed:f32, slope:vec2<f32>, curve:f32, bedSlope:vec2<f32>, ridge:f32, velocity:vec2<f32>, foam:f32, wet:f32,
}
// The surface runs as a cubic B-spline, whose curvature has no cell-sized steps for the light to pick up; the rest takes the
// nine nearest nodes under a quadratic one. Slopes are per world unit. The planes follow each other as the solver writes
// them: surface, depth, velocity, foam, wetness.
fn art_sea_at(cell:vec2<f32>)->ArtSea {
  let n=vec2<i32>(i32(fp_u(ART_WATER_GRID+1u)),i32(fp_u(ART_WATER_GRID+2u)));
  let count=u32(n.x*n.y);
  let first=fp_u(ART_WATER_GRID+19u);
  let perWorld=length(fp_frame_row(ART_WATER_GRID+4u));
  var out=ArtSea();
  var surfaceSlope=vec2<f32>(0.0);
  let corner=vec2<i32>(floor(cell));
  let f=cell-vec2<f32>(corner);
  let g=1.0-f;
  let cx=vec4<f32>(g.x*g.x*g.x,(3.0*f.x-6.0)*f.x*f.x+4.0,(3.0*g.x-6.0)*g.x*g.x+4.0,f.x*f.x*f.x)/6.0;
  let cy=vec4<f32>(g.y*g.y*g.y,(3.0*f.y-6.0)*f.y*f.y+4.0,(3.0*g.y-6.0)*g.y*g.y+4.0,f.y*f.y*f.y)/6.0;
  let sx=vec4<f32>(-g.x*g.x,(3.0*f.x-4.0)*f.x,(4.0-3.0*g.x)*g.x,f.x*f.x)/2.0;
  let sy=vec4<f32>(-g.y*g.y,(3.0*f.y-4.0)*f.y,(4.0-3.0*g.y)*g.y,f.y*f.y)/2.0;
  let bx=vec4<f32>(g.x,3.0*f.x-2.0,3.0*g.x-2.0,f.x);
  let by=vec4<f32>(g.y,3.0*f.y-2.0,3.0*g.y-2.0,f.y);
  let columns=vec4<u32>(clamp(vec4<i32>(corner.x)+vec4<i32>(-1,0,1,2),vec4<i32>(0),vec4<i32>(n.x-1)));
  for(var j=0; j<4; j++) {
    let row=first+u32(clamp(corner.y+j-1,0,n.y-1)*n.x);
    let nodes=vec4<f32>(bitcast<f32>(gridOutputs.data[row+columns.x]),bitcast<f32>(gridOutputs.data[row+columns.y]),
      bitcast<f32>(gridOutputs.data[row+columns.z]),bitcast<f32>(gridOutputs.data[row+columns.w]));
    let value=dot(cx,nodes);
    surfaceSlope+=vec2<f32>(cy[j]*dot(sx,nodes),sy[j]*value);
    out.curve+=cy[j]*dot(bx,nodes)+by[j]*value;
  }
  let nearest=vec2<i32>(round(cell));
  let t=cell-vec2<f32>(nearest);
  let wx=vec3<f32>(0.5*(0.5-t.x)*(0.5-t.x),0.75-t.x*t.x,0.5*(0.5+t.x)*(0.5+t.x));
  let wy=vec3<f32>(0.5*(0.5-t.y)*(0.5-t.y),0.75-t.y*t.y,0.5*(0.5+t.y)*(0.5+t.y));
  let dx=vec3<f32>(t.x-0.5,-2.0*t.x,t.x+0.5);
  let dy=vec3<f32>(t.y-0.5,-2.0*t.y,t.y+0.5);
  for(var y=0; y<3; y++) {
    for(var x=0; x<3; x++) {
      let node=clamp(nearest+vec2<i32>(x-1,y-1),vec2<i32>(0),n-1);
      let k=first+u32(node.y*n.x+node.x);
      let depth=bitcast<f32>(gridOutputs.data[k+count]);
      let bed=bitcast<f32>(gridOutputs.data[k])-depth;
      let w=wx[x]*wy[y];
      out.depth+=w*depth;
      out.bed+=w*bed;
      out.bedSlope+=vec2<f32>(dx[x]*wy[y],wx[x]*dy[y])*bed;
      out.ridge+=0.5*(select(1.0,-2.0,x==1)*wy[y]+wx[x]*select(1.0,-2.0,y==1))*bed;
      out.foam+=w*bitcast<f32>(gridOutputs.data[k+4u*count]);
    }
  }
  // Ground under water is wet.
  out.wet=1.0;
  if(out.depth<0.0016) {
    out.wet=0.0;
    for(var i=0; i<9; i++) {
      let node=clamp(nearest+vec2<i32>(i%3-1,i/3-1),vec2<i32>(0),n-1);
      out.wet+=wx[i%3]*wy[i/3]*bitcast<f32>(gridOutputs.data[first+u32(node.y*n.x+node.x)+5u*count]);
    }
  }
  let node=clamp(nearest,vec2<i32>(0),n-1);
  let v=first+2u*(count+u32(node.y*n.x+node.x));
  out.velocity=vec2<f32>(bitcast<f32>(gridOutputs.data[v]),bitcast<f32>(gridOutputs.data[v+1u]));
  out.slope=surfaceSlope*perWorld;
  out.bedSlope*=perWorld;
  // How much the slope turns over a cell: a sharp crest is level at its top and still rock.
  out.ridge=abs(out.ridge)*perWorld;
  out.curve*=perWorld*perWorld;
  return out;
}

// Dry ground in sunlight: sand by the water, rock where it is steep, grass and then trees higher up.
fn art_land(world:vec2<f32>,s:ArtSea,aboveSea:f32)->vec3<f32> {
  let sun=normalize(SEA_SUN);
  let patches=art_layers(world*13.0);
  let grain=art_layers(world*95.0);
  var color=mix(v_decode(vec3<f32>(0.85,0.76,0.57)),v_decode(vec3<f32>(0.96,0.90,0.74)),0.5*grain+0.5*patches);
  var slope=1.6*s.bedSlope*smoothstep(-0.03,0.0,aboveSea);
  let steep=max(length(s.bedSlope),s.ridge);
  // Sand lies over the foot of a rock.
  let rock=smoothstep(0.25,0.4,steep+0.12*(patches-0.5))*smoothstep(-0.035,-0.004,aboveSea+0.02*(patches-0.5));
  if(rock>0.0) {
    let crags=art_layers(world*42.0);
    let bump=art_noise(world*75.0).yz+0.6*art_noise(world*170.0).yz;
    color=mix(color,mix(v_decode(vec3<f32>(0.25,0.24,0.23)),v_decode(vec3<f32>(0.63,0.57,0.50)),crags),rock);
    slope+=rock*0.5*bump;
  }
  let green=smoothstep(0.0125,0.0155,aboveSea+0.008*(patches-0.5))*(1.0-smoothstep(0.36,0.5,steep));
  if(green>0.0) {
    let growth=patches+(aboveSea-0.02)*9.0-0.6*(1.0-green);
    var plants=mix(v_decode(vec3<f32>(0.42,0.52,0.25)),v_decode(vec3<f32>(0.58,0.63,0.35)),grain);
    if(growth>0.38) {
      // Round crowns, lit on the sunny side and dark between them; the wood ends crown by crown.
      let crown=art_cells(world*58.0);
      let woods=smoothstep(0.0,0.05,growth-0.4-0.25*crown.x);
      let shade=art_cells(world*58.0-0.45*sun.xy);
      let dome=clamp(1.0-1.25*crown.x,0.0,1.0);
      let leaves=mix(v_decode(vec3<f32>(0.09,0.20,0.10)),v_decode(vec3<f32>(0.36,0.50,0.20)),
        dome*(0.55+0.45*crown.y)*clamp(0.75+1.3*(shade.x-crown.x),0.35,1.35)+0.12*(grain-0.5));
      plants=mix(plants,leaves,woods);
    }
    color=mix(color,plants,green);
  }
  let light=max(dot(normalize(vec3<f32>(-slope,1.0)),sun),0.0)/sun.z;
  let damp=smoothstep(0.05,0.8,s.wet)*(1.0-green);
  return color*mix(1.0,0.5,damp)*(0.35+0.65*light);
}

// A pale tiled floor, for water without a ground.
fn art_tiles(world:vec2<f32>)->vec3<f32> {
  let at=world*12.0;
  let tile=floor(at);
  let edge=min(fract(at),1.0-fract(at));
  let grout=1.0-smoothstep(0.02,0.05,min(edge.x,edge.y));
  return mix(v_decode(vec3<f32>(0.66,0.80,0.83)),v_decode(vec3<f32>(0.80,0.90,0.91)),art_hash(tile))*(1.0-0.5*grout);
}

// A tank on a turntable, seen by a camera that turns with it: a pale floor with a dial, two dyes in shallow clear water,
// and a metal rim. The room passing by outside shows as a light that runs round the rim. view.quake holds the tank: its
// middle and radius in world units, then its spin on the screen in radians per scene second and the angle turned so far.
fn art_world_pixel()->f32 { return view.transform1.w/(view.transform1.y*view.transform0.x); }
const TANK_LIP=0.01;
const TANK_RIM=0.034;
// The rim and the table round the tank over the color inside it.
fn art_tank_rim(world:vec2<f32>,inside:vec3<f32>)->vec3<f32> {
  let sun=normalize(SEA_SUN);
  let out=world-view.quake[0].xy;
  let radius=length(out);
  let pixel=art_world_pixel();
  let wall=radius-view.quake[0].z;
  let background=v_decode(view.background.rgb);
  if(wall>TANK_RIM+0.04) { return background; }
  if(wall>-TANK_LIP-pixel) {
    let across=clamp((wall+TANK_LIP)/(TANK_RIM+TANK_LIP),0.0,1.0);
    let outward=out/max(radius,1e-4);
    let normal=normalize(vec3<f32>(outward*(2.0*across-1.0)*1.1,1.0));
    let light=max(dot(normal,sun),0.0);
    let glint=pow(max(dot(normal,normalize(sun+vec3<f32>(0.0,0.0,1.0))),0.0),40.0);
    var metal=v_decode(vec3<f32>(0.44,0.48,0.54))*(0.25+0.85*light)+vec3<f32>(0.35)*glint;
    // The light runs against the spin; its tail is as long as what it passed in a third of a second.
    let angle=atan2(out.y,out.x)+view.quake[1].y;
    let speed=-view.quake[1].x;
    let behind=6.2831853*fract(select(angle,-angle,speed>=0.0)/6.2831853);
    let ahead=min(behind,6.2831853-behind)*radius;
    let along=wall-0.5*(TANK_RIM-TANK_LIP);
    let tail=smoothstep(0.012,0.004,abs(along))*exp(-behind/max(0.33*abs(speed),1e-3))*step(0.01,abs(speed));
    let bead=smoothstep(0.0125,0.0095,length(vec2<f32>(ahead,along)));
    let lamp=v_decode(vec3<f32>(1.0,0.80,0.36));
    metal+=lamp*(0.75*tail+0.35*exp(-6000.0*(ahead*ahead+along*along)));
    metal=mix(metal,lamp*1.15,bead);
    // A soft shadow falls on the table.
    let table=background*mix(0.45,1.0,smoothstep(TANK_RIM,TANK_RIM+0.04,wall));
    metal=mix(metal,table,smoothstep(TANK_RIM-pixel,TANK_RIM+pixel,wall));
    return mix(inside,metal,min((wall+TANK_LIP+pixel)/(2.0*pixel),1.0));
  }
  return inside;
}
fn art_tank(world:vec2<f32>,cell:vec2<f32>)->vec3<f32> {
  let out=world-view.quake[0].xy;
  let radius=length(out);
  if(radius>view.quake[0].z) { return art_tank_rim(world,vec3<f32>(0.0)); }
  return art_tank_rim(world,art_tank_water(out,radius,cell));
}
fn art_tank_water(out:vec2<f32>,radius:f32,cell:vec2<f32>)->vec3<f32> {
  let s=art_sea_at(cell);
  let sun=normalize(SEA_SUN);
  let steep=SEA_STEEPEN*s.slope;
  let slope=steep/sqrt(1.0+dot(steep,steep)/0.6);
  let normal=normalize(vec3<f32>(-slope,1.0));
  let light=dot(normal,sun)/sun.z;
  // Rings and spokes on the floor, bent by the water above.
  let seen=out-0.5*s.depth*slope;
  let far=length(seen);
  let line=max(art_world_pixel(),0.0012);
  let ring=abs(fract(far/0.1+0.5)-0.5)*0.1;
  let turn=atan2(seen.y,seen.x)/6.2831853*12.0;
  let spoke=abs(fract(turn+0.5)-0.5)*6.2831853/12.0*far;
  let mark=(1.0-smoothstep(0.5*line,1.5*line,min(ring,select(spoke,1.0,far<0.1))));
  let floor_=v_decode(vec3<f32>(0.86,0.94,0.94))*(1.0-0.22*mark);
  let bend=0.5*s.depth*s.curve;
  let focus=bend/(1.0+abs(bend));
  let bright=1.0-focus*select(1.0,0.5,focus>0.0);
  let through=exp(-vec3<f32>(9.0,1.6,1.1)*s.depth);
  var color=floor_*through*bright;
  let dye=smoothstep(0.03,0.75,abs(s.foam));
  let pigment=select(v_decode(vec3<f32>(0.13,0.20,0.56)),v_decode(vec3<f32>(0.95,0.33,0.24)),s.foam>0.0);
  color=mix(color,pigment*mix(1.0,bright,0.5),0.9*dye);
  color*=clamp(0.3+0.7*light,0.35,1.8);
  // The wall shades the water at its foot, wider on the sun's side.
  let shade=0.025+0.02*dot(out,normalize(sun.xy))/max(radius,1e-4);
  color*=mix(0.6,1.0,smoothstep(0.0,shade+0.01,view.quake[0].z-TANK_LIP-radius));
  color+=v_decode(vec3<f32>(0.62,0.78,0.90))*min(0.5*(1.0-normal.z),0.15);
  let glint=max(dot(normal,normalize(sun+vec3<f32>(0.0,0.0,1.0))),0.0);
  return color+vec3<f32>(1.0,0.97,0.92)*(0.35*pow(glint,160.0)+0.05*pow(glint,20.0));
}

fn art_sea(world:vec2<f32>)->vec3<f32> {
  let cell=fp_affine(world,ART_WATER_GRID+4u).components;
  if(!fp_grid_contains(cell,ART_WATER_GRID)) { return v_decode(view.background.rgb); }
  if((view.controls.z&ART_TANK_BIT)!=0u) { return art_tank(world,cell); }
  let s=art_sea_at(cell);
  let aboveSea=s.bed-bitcast<f32>(view.controls.w);
  let hasLand=(view.controls.z&ART_BEACH_BIT)!=0u;
  let time=view.latticeX.w;
  let covered=smoothstep(0.0006,0.0014,s.depth);
  let depth=max(s.depth,0.0);

  // Wind ripples ride over the waves: two crossing sheets, calmer in thin water.
  let sheetA=art_noise(world*46.0+vec2<f32>(-0.9,0.5)*time).yz;
  let sheetB=art_noise((SEA_TURN*world)*41.0+vec2<f32>(0.6,0.8)*time).yz;
  let ripple=(sheetA+sheetB)*smoothstep(0.0,0.02,depth);
  // A bore's front levels off instead of turning into a wall.
  let steep=SEA_STEEPEN*s.slope;
  let slope=steep/sqrt(1.0+dot(steep,steep)/0.4)+0.045*ripple;
  let normal=normalize(vec3<f32>(-slope,1.0));
  let sun=normalize(SEA_SUN);

  // The bed shows where refraction carries the line of sight.
  let seen=world-0.35*depth*slope;
  let deepness=vec3<f32>(70.0,20.0,11.0)*depth;
  let through=exp(-deepness);
  var ground=vec3<f32>(0.0);
  if(through.y>0.02 || covered<1.0) {
    if(hasLand) { ground=art_land(seen,s,aboveSea); } else { ground=art_tiles(seen); }
  }
  var color=ground;
  if(covered>0.0) {
    // Waves bunch the sunlight on the bed: a crest focuses it, a trough spreads it.
    let focus=0.5*depth*s.curve/(1.0+abs(0.5*depth*s.curve));
    var bright=1.0-focus*select(1.0,0.4,focus>0.0);
    if(depth<0.04) {
      let drift=world*30.0+0.25*(sheetA+sheetB);
      let net=abs(art_noise(drift+vec2<f32>(0.5,0.3)*time).x+art_noise(SEA_TURN*drift-vec2<f32>(0.4,0.6)*time).x-1.0);
      bright+=0.5*exp(-13.0*net)*smoothstep(0.001,0.008,depth)*(1.0-smoothstep(0.02,0.04,depth));
    }
    let glow=v_decode(vec3<f32>(0.13,0.70,0.70))*(1.0-exp(-38.0*depth))*exp(-28.0*depth);
    let deep=v_decode(vec3<f32>(0.01,0.24,0.42))*(vec3<f32>(1.0)-through);
    let light=dot(normal,sun)/sun.z;
    var water=(ground*through*mix(1.0,bright,covered)+(glow+deep))*clamp(0.35+0.65*light,0.45,1.9);
    // Light shines through the thin front of a steep wave.
    water+=v_decode(vec3<f32>(0.24,0.62,0.58))*0.8*smoothstep(0.2,0.8,length(steep));
    // The sky mirrored in slopes that lean away, and the sun in the few that face it.
    let sky=1.0-normal.z;
    water+=v_decode(vec3<f32>(0.62,0.78,0.90))*min(0.4*sky,0.12);
    let glint=max(dot(normal,normalize(sun+vec3<f32>(0.0,0.0,1.0))),0.0);
    water+=vec3<f32>(1.0,0.96,0.88)*(0.5*pow(glint,220.0)+0.05*pow(glint,24.0));
    color=mix(ground,water,covered);
  }
  if(s.foam>0.02) {
    // Foam tears into a net as it thins. The net rides with the water, two copies fading into each other.
    var net=0.0;
    for(var i=0; i<2; i++) {
      let turn=0.7*time+0.5*f32(i);
      let phase=fract(turn);
      let at=world-s.velocity*(phase-0.5)/0.7+7.0*floor(turn);
      let bubbles=art_cells(at*52.0+1.3*art_noise(at*31.0).yz).x;
      net+=(1.0-abs(2.0*phase-1.0))*(0.75*bubbles+0.25*art_noise(at*230.0).x);
    }
    let foam=max(smoothstep(0.78-0.75*s.foam,1.05-0.75*s.foam,net)*smoothstep(0.02,0.25,s.foam),smoothstep(0.6,0.95,s.foam));
    let light=clamp(0.55+0.45*dot(normal,sun)/sun.z,0.45,1.25);
    color=mix(color,vec3<f32>(0.90,0.94,0.95)*light,foam*mix(0.35,1.0,covered));
  }
  return color;
}

// Other Looks keep their colours on the water, over the same ground, with lines of equal depth.
fn art_ground_material(world:vec2<f32>, under:vec4<f32>)->vec4<f32> {
  if((view.controls.z&ART_TANK_BIT)!=0u && view.controls.x!=11u) {
    let wall=length(world-view.quake[0].xy)-view.quake[0].z;
    let rim=vec4<f32>(art_tank_rim(world,under.rgb),max(under.a,step(-TANK_LIP,wall)));
    return select(rim,under,wall>TANK_RIM+0.04);
  }
  if((view.controls.z&ART_BEACH_BIT)==0u || view.controls.x==11u) { return under; }
  let cell=fp_affine(world,ART_WATER_GRID+4u).components;
  let inside=fp_grid_contains(cell,ART_WATER_GRID);
  let s=art_sea_at(cell);
  let bedFootprint=fwidth(s.bed);
  let depthFootprint=max(fwidth(s.depth),0.00001);
  if(!inside) { return under; }
  let threshold=fp_f(ART_WATER_GRID+18u);
  let dry=1.0-smoothstep(threshold-depthFootprint,threshold+depthFootprint,s.depth);
  let band=0.015;
  let bedLine=abs(fract(s.bed/band+0.5)-0.5)*band;
  let width=clamp(bedFootprint*1.5,0.00001,band*0.2);
  let contour=0.22*smoothstep(0.0,0.00002,bedFootprint)*(1.0-smoothstep(0.0,width,bedLine));
  let water=mix(under.rgb,v_decode(vec3<f32>(0.69,0.81,0.84)),contour);
  if(dry==0.0) { return vec4<f32>(water,under.a); }
  return vec4<f32>(mix(water,art_land(world,s,s.bed-bitcast<f32>(view.controls.w)),dry),under.a);
}
