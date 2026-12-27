// Per-pixel art: value, then shade, in linear color; field-compose encodes it. Compose after the view passes and a
// display library that defines art_value and art_center over device pixels, with offset-rings-art.wgsl.
// margin: how far the pixel lies inside a mask (a grid's walls), FpValue's margin; art covers it by its slope.
struct ArtValue { components: vec2<f32>, valid: bool, margin: f32, }
// `value` is the lines' quantity. `mean` is what the colours read (heatmap palette, relief, slope direction): the
// Field's value, or its local mean where Fade unresolved fades waves (art_filters). `fill` is the Field's value
// itself, which threshold fill reads; it is the lines' value where both read one quantity (ART_SHARED).
struct ArtCenter { value: ArtValue, sourceColor: vec4<f32>, mean: f32, fill: f32, meanValid: bool, }

const ART_GATE_MARGIN_DEVICE_PX = 1.5;
// Above the smallest slopes real fields reach at low zoom; a larger clamp deletes real lines.
const ART_SLOPE_FLOOR = 1e-30;
const ART_LOG_SLOPE_FLOOR = -69.08;
const ART_LOG_SLOPE_FADED_IN = -55.26;
// Light from the upper left, a little above the surface.
const ART_LIGHT = vec3<f32>(-1.0,-1.0,1.4);
// Logarithmic levels: the outermost ring sits at this fraction of a side's extreme, each next at half the last.
const ART_LOG_FIRST_RING = 0.8;
const ART_PI = 3.141592653589793;

// Art samples per pixel along each axis (controls.z bits 13..14): 1, 2 or 4.
fn art_samples() -> u32 { return 1u<<((view.controls.z>>13u)&3u); }
// Fade unresolved (controls.z bit 12): how much of a wave's swing one art sample keeps, from how fast its phase
// turns per world unit. It fades out between a quarter and a half turn per sample, short of where the swing beats
// into moire. The turn comes from the wave's own formula: sampled slopes alias exactly where it matters.
fn art_fading() -> bool { return (view.controls.z&4096u)!=0u; }
fn art_resolved(turnPerWorld: f32) -> f32 {
  if(!art_fading()) { return 1.0; }
  let devicePerWorld=view.transform0.x*view.transform1.y/view.transform1.w;
  let turn=turnPerWorld/(devicePerWorld*f32(art_samples()));
  return 1.0-smoothstep(0.5*ART_PI,ART_PI,turn);
}
// Whether art_center should evaluate the filtered mean: Fade is on and a colour reads it (heatmap, slope direction
// or relief).
fn art_filters() -> bool {
  return art_fading() && (view.controls.x==2u || view.controls.x==4u || view.controls.x>=8u || (view.controls.z&16u)!=0u);
}

// Alpha is line emission, which bloom reads.
fn art_linear(linear: vec3<f32>) -> vec4<f32> { return vec4<f32>(linear,0.0); }
// The palette (linear) from LUT entry `base` at a position in [0,1].
fn art_palette_at(base: u32, normalized: f32) -> vec3<f32> {
  let position=normalized*255.0;
  let low=u32(clamp(floor(position),0.0,255.0));
  let high=min(low+1u,255u);
  return mix(viewPalette[base+low].rgb,viewPalette[base+high].rgb,clamp(position-f32(low),0.0,1.0));
}
// The Field's palette, and the level lines' (their own scale where they read another quantity).
fn art_palette(value: f32) -> vec3<f32> { return art_palette_at(256u,v_scale_position(value,view.fieldColors,view.fieldScale)); }
fn art_line_palette(value: f32) -> vec3<f32> { return art_palette_at(512u,v_scale_position(value,view.colors,view.lineScale)); }
// Smoke and fire read the value as an amount from 0 to the top of the Field's range; 0 and below is clear air.
fn art_amount(value: f32) -> f32 {
  return select(0.0,clamp(value/view.fieldColors.y,0.0,1.0),value>0.0 && view.fieldColors.y>0.0);
}
const ART_SMOKE = vec3<f32>(0.6,0.64,0.7);
// Smoke scatters light, so it takes only half of the relief a hard surface would.
fn art_smoke(under: vec3<f32>, amount: f32, light: f32) -> vec3<f32> {
  return mix(under,ART_SMOKE*mix(1.0,light,0.5),1.0-exp(-2.2*amount));
}
// Thin flame is deep red, then orange, with a pale yellow core. It adds light and hides nothing.
fn art_fire(under: vec3<f32>, amount: f32) -> vec3<f32> {
  return under+vec3<f32>(smoothstep(0.05,0.5,amount),0.75*pow(smoothstep(0.1,0.9,amount),1.5),
    0.35*pow(smoothstep(0.4,1.0,amount),2.0));
}
// The value times the strength is the air's warmth above its surroundings, as a share of their absolute temperature. At constant pressure
// the refractive index less one goes as one over that temperature (Gladstone-Dale), and light bends up its slope.
const ART_SCHLIEREN = 0.05;
fn art_schlieren(value: f32, slope: vec2<f32>) -> vec3<f32> {
  let warmth=max(1.0+length(view.schlieren.xy)*value,0.2);
  let bend=clamp(-ART_SCHLIEREN*slope/(warmth*warmth),vec2<f32>(-4.0),vec2<f32>(4.0));
  // What bends toward the knife is cut off as well.
  if(view.schlieren.w==1.0) { return v_decode(vec3<f32>(clamp(1.0-view.schlieren.z-dot(bend,view.schlieren.xy),0.0,1.0))); }
  let clear=vec3<f32>(0.8);
  if(view.schlieren.w==0.0) { return v_decode(clear); }
  // The wheel turns with the knife's angle: hue by the way light bends, colour by how far.
  let across=vec2<f32>(dot(bend,view.schlieren.xy),dot(bend,vec2<f32>(-view.schlieren.y,view.schlieren.x)));
  let turn=select(atan2(across.y,across.x),0.0,all(across==vec2<f32>(0.0)));
  let hue=0.55+0.45*cos(turn-vec3<f32>(0.0,2.0944,4.1888));
  return v_decode(mix(clear,hue,tanh(2.0*length(across))));
}
fn art_line_coverage(distanceDevice: f32, halfWidthDevice: f32) -> f32 {
  return 1.0-smoothstep(halfWidthDevice-0.5,halfWidthDevice+0.5,distanceDevice);
}
fn art_threshold_fill(color: vec3<f32>, coverage: f32) -> vec3<f32> {
  return mix(color,v_decode(vec3<f32>(57.0/255.0,188.0/255.0,156.0/255.0)),coverage*155.0/255.0);
}

fn art_direction(under: vec4<f32>, direction: vec2<f32>) -> vec4<f32> {
  let largest=max(abs(direction.x),abs(direction.y));
  if(!(largest>0.0) || !all(abs(direction)<=vec2<f32>(0x1.fffffep+127))) { return under; }
  // tanh already rounds to one in Float32 here; avoid squaring huge finite vectors.
  var weight=1.0;
  if(largest<16.0) { weight=tanh(length(direction)); }
  let strength=select(smoothstep(0.0,0.08,weight),weight,view.density.w!=0.0);
  return mix(under,v_cyclic(atan2(direction.y,direction.x)),strength);
}

// Level placement, in closed form from the colour range: the gap of From threshold spacing, and the rings per side
// and the ring positions of Logarithmic spacing.
fn art_even_gap() -> f32 { return (view.colors.y-view.colors.x)/f32(view.controls.y+1u); }
fn art_log_rings() -> f32 {
  let sides=select(0.0,1.0,view.colors.x<0.0)+select(0.0,1.0,view.colors.y>0.0);
  return ceil(f32(view.controls.y)/sides);
}
fn art_log_level(extreme: f32, ring: f32) -> f32 { return extreme*ART_LOG_FIRST_RING*exp2(-ring); }
// The level nearest `value` and its gap to the neighbouring levels; a gap of zero means no level here. A level
// within half its gap of the threshold is dropped, since the threshold line owns that spot.
fn art_nearest_level(value: f32, threshold: f32) -> vec2<f32> {
  let low=view.colors.x;
  let high=view.colors.y;
  var level=0.0;
  var gap=0.0;
  if((view.controls.z&32u)!=0u) {
    let extreme=select(low,high,value>=0.0);
    if(value!=0.0 && extreme*value>0.0) {
      let rings=art_log_rings();
      let ring=clamp(round(-log2(abs(value/extreme)/ART_LOG_FIRST_RING)),0.0,rings-1.0);
      level=art_log_level(extreme,ring);
      gap=abs(level)*0.5;
    }
  } else {
    gap=art_even_gap();
    level=threshold+round((value-threshold)/gap)*gap;
  }
  if(!(level>low && level<high) || abs(level-threshold)<0.5*gap) { return vec2<f32>(level,0.0); }
  return vec2<f32>(level,gap);
}
// The `index`th level that may lie between `lowest` and `highest`, as art_nearest_level places and keeps it; a gap of zero
// means none. Indices run below 2*levels+2.
fn art_level_between(index: u32, lowest: f32, highest: f32, threshold: f32) -> vec2<f32> {
  var position=0.0;
  if((view.controls.z&32u)!=0u) {
    let rings=art_log_rings();
    let side=f32(index)>=rings;
    let extreme=select(view.colors.x,view.colors.y,side);
    if(f32(index)>=2.0*rings || select(extreme>=0.0,extreme<=0.0,side)) { return vec2<f32>(0.0); }
    position=art_log_level(extreme,f32(index)-select(0.0,rings,side));
  } else {
    let gap=art_even_gap();
    // From the colour range's low end at the lowest: a corner far below it would spend every index out of range.
    position=threshold+(ceil((max(lowest,view.colors.x)-threshold)/gap)+f32(index))*gap;
  }
  if(!(position>=lowest && position<=highest)) { return vec2<f32>(0.0); }
  return art_nearest_level(position,threshold);
}
// Opacity and width in CSS pixels. `side` is the level against its side's extreme: 0 at zero, 1 at the peak.
fn art_level_style(side: f32, luminance: f32) -> vec2<f32> {
  switch((view.controls.z>>6u)&3u) {
    case 1u: { return vec2<f32>(0.12+0.88*side,0.75+1.25*side); }
    case 2u: { return vec2<f32>(0.6,0.6+1.8*side); }
    case 3u: { return vec2<f32>(0.72,1.1); }
    default: { return vec2<f32>(0.4+0.45*min(1.0,luminance/0.35),1.25); }
  }
}

fn art_level_color(level: f32) -> vec3<f32> {
  if((view.controls.z&8u)!=0u) { return art_line_palette(level); }
  if(((view.controls.z>>6u)&3u)==3u) { return v_decode(vec3<f32>(32.0,24.0,21.0)/255.0); }
  return v_decode(vec3<f32>(238.0,245.0,255.0)/255.0);
}

fn art_ms_distance(cell: MsCell, point: vec2<f32>) -> f32 {
  var distance=1e6;
  if(cell.segment_count>0u) { distance=v_distance(point,cell.first_start,cell.first_end); }
  if(cell.segment_count>1u) { distance=min(distance,v_distance(point,cell.second_start,cell.second_end)); }
  return distance;
}
// Marching squares contours: the fill and level lines come from the analysis cells by ms_cell, the rule the contour
// pass draws the threshold line with, so all three agree cell by cell. Outside the grid there are no cells to draw.
// No derivatives here: callers reach this after per-pixel returns.
fn art_marching_squares(pixel: vec2<f32>, under: vec3<f32>, filled: bool) -> vec4<f32> {
  var color=under;
  if(!filled && view.controls.y==0u) { return art_linear(color); }
  let lattice=v_lattice_index(v_world(pixel));
  if(!v_inside(lattice)) { return art_linear(color); }
  let last=vec2<f32>(f32(viewNumeric.nx-2u),f32(viewNumeric.ny-2u));
  // The four cells around the nearest node hold every segment within half a cell of the pixel.
  let first=round(lattice)-vec2<f32>(1.0);
  var values: array<vec4<f32>,4>;
  var valid=array<bool,4>(false,false,false,false);
  var low=0x1.fffffep+127;
  var high=-0x1.fffffep+127;
  for(var i=0u; i<4u; i++) {
    let around=first+vec2<f32>(f32(i&1u),f32(i>>1u));
    if(any(around<vec2<f32>(0.0)) || any(around>last)) { continue; }
    let corners=v_cell_samples(vec2<u32>(around));
    if(!v_cell_valid(corners)) { continue; }
    values[i]=v_values(corners);
    valid[i]=true;
    low=min(low,min(min(values[i].x,values[i].y),min(values[i].z,values[i].w)));
    high=max(high,max(max(values[i].x,values[i].y),max(values[i].z,values[i].w)));
  }
  let cell=min(floor(lattice),last);
  let own=u32(cell.x-first.x)+2u*u32(cell.y-first.y);
  if(!valid[own]) { return art_linear(color); }
  let local=lattice-cell;
  let threshold=view.threshold.x;
  let ambiguity=u32(view.density.z);
  let devicePerCss=view.transform1.y/view.transform1.w;
  // Lattice cells are square in world space.
  let devicePerCell=view.latticeX.x*view.transform0.x*devicePerCss;
  if(filled) {
    let inside=ms_high_distance(ms_cell(values[own],threshold,ambiguity),threshold,local)*devicePerCell;
    color=art_threshold_fill(color,clamp(inside+0.5,0.0,1.0));
  }
  if(view.controls.y==0u) { return art_linear(color); }
  // The nearest level segment among every level crossing these cells: on a coarse grid a segment can lie far
  // from where the pixel's own value would put its level.
  var distance=1e6;
  var nearest=vec2<f32>(0.0);
  for(var index=0u; index<2u*view.controls.y+2u; index++) {
    let candidate=art_level_between(index,low,high,threshold);
    if(candidate.y==0.0) { continue; }
    for(var i=0u; i<4u; i++) {
      if(!valid[i]) { continue; }
      let around=first+vec2<f32>(f32(i&1u),f32(i>>1u));
      let reach=art_ms_distance(ms_cell(values[i],candidate.x,ambiguity),lattice-around);
      if(reach<distance) { distance=reach; nearest=candidate; }
    }
  }
  if(nearest.y==0.0) { return art_linear(color); }
  let level=nearest.x;
  let side=clamp(level/select(view.colors.x,view.colors.y,level>=0.0),0.0,1.0);
  let style=art_level_style(side,dot(under,vec3<f32>(0.2126,0.7152,0.0722)));
  let halfWidth=style.y*0.5*devicePerCss;
  // Lines closer than their own width merge into a flat tint, as for field lines; the slope is the cell's own.
  let corners=values[own];
  let slope=length(vec2<f32>(mix(corners.y-corners.x,corners.z-corners.w,local.y),
    mix(corners.w-corners.x,corners.z-corners.y,local.x)))/devicePerCell;
  let fade=smoothstep(2.0*(halfWidth+0.5),4.0*(halfWidth+0.5),nearest.y/slope);
  let coverage=art_line_coverage(distance*devicePerCell,halfWidth)*fade;
  return vec4<f32>(mix(color,art_level_color(level),coverage*style.x),coverage*view.threshold.w);
}

// The heights of the tilted view (field-tilt.wgsl), as raw values: one pixel per point of its grid, reliefColumns
// (model/view-tilt.ts) along the longer side.
override RELIEF_COLUMNS = 640.0;
@fragment
fn field_relief_fragment(@builtin(position) position: vec4<f32>) -> @location(0) f32 {
  let size=view.transform1.yz;
  return art_height(min(floor(position.xy)*max(size.x,size.y)/RELIEF_COLUMNS,size));
}

@fragment
fn field_art_fragment(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  fp_faceted=(view.controls.z&131072u)!=0u;
  let samples=art_samples();
  // Each sample shades as a whole pixel at its own offset, so lines keep their width and only edges soften.
  var sum=vec4<f32>(0.0);
  if(!art_ground_covers() || ART_LINES_ONLY) {
    for(var j=0u; j<samples; j++) {
      for(var i=0u; i<samples; i++) {
        sum+=art_shade(position.xy+(vec2<f32>(f32(i),f32(j))+0.5)/f32(samples)-0.5);
      }
    }
  }
  let world=v_world(position.xy);
  var shaded=sum/f32(samples*samples);
  if(!ART_LINES_ONLY) {
    shaded=art_spin_material(world,art_ground_material(world,shaded));
  } else if(art_ground_covers()) {
    // The ground's own draw has the offset rings.
    return shaded;
  }
  // Offset rings (offset-rings-art.wgsl) go over the averaged pixel, once: they carry their own coverage, so
  // supersampling would only multiply their cost.
  let devicePerCss=view.transform1.y/view.transform1.w;
  if((view.controls.z&1048576u)!=0u) {
    // The same native Depth margin the wet mask uses. It still exists on the dry side of the line.
    let edge=art_value(position.xy);
    let slope=vec2<f32>(dpdxFine(edge.margin),dpdyFine(edge.margin));
    let slopeSize=length(slope);
    let halfWidth=view.threshold.y*0.5*devicePerCss;
    if(edge.valid && slopeSize>0.0 && slopeSize<1e30) {
      let coverage=art_line_coverage(abs(edge.margin)/slopeSize,halfWidth);
      if(coverage>0.0) {
        let reach=slope/slopeSize*(halfWidth+ART_GATE_MARGIN_DEVICE_PX);
        let below=art_value(position.xy-reach);
        let above=art_value(position.xy+reach);
        if(below.valid && above.valid && ((below.margin>=0.0)!=(above.margin>=0.0))) {
          shaded=vec4<f32>(mix(shaded.rgb,v_decode(view.contour.rgb),coverage),max(shaded.a,coverage));
        }
      }
    }
  }
  return art_offset_rings(world,view.transform0.x*devicePerCss,devicePerCss,v_decode(view.contour.rgb),shaded);
}

// A solid wall: a dull slate slab with a rim lit from the upper left. `inside` is the distance from its edge in CSS
// pixels and `outward` the unit direction out of it.
const ART_WALL = vec3<f32>(66.0,75.0,92.0)/255.0;
const ART_WALL_LIT = vec3<f32>(168.0,181.0,200.0)/255.0;
const ART_WALL_SHADED = vec3<f32>(33.0,39.0,51.0)/255.0;
fn art_wall(inside: f32, outward: vec2<f32>) -> vec3<f32> {
  let facing=dot(outward,normalize(ART_LIGHT.xy));
  let rim=mix(ART_WALL_SHADED,ART_WALL_LIT,0.5+0.5*facing);
  let share=0.35*(1.0-smoothstep(0.0,7.0,inside))+0.65*(1.0-smoothstep(1.0,2.0,inside));
  return v_decode(mix(ART_WALL,rim,share));
}
// A mask covers the shaded pixel by the margin's slope distance estimate, as field contours are drawn, so a wall edge
// stays sharp at any zoom however the value overshoots near it. A wall shows as a solid; a dry point of a water grid
// (ART_SOLID_WALLS false) shows the Look's no-value background.
// Real water (field-art-sea.wgsl) paints wet and dry points alike, so its mask covers nothing.
var<private> art_sea_color=vec3<f32>(0.0);
fn art_shade(pixel: vec2<f32>) -> vec4<f32> {
  if(view.controls.x==11u) {
    art_sea_color=art_sea(v_world(pixel));
    // Without lines or relief over it the water is the whole picture.
    if(view.controls.y==0u && (view.controls.z&2068u)==0u) { return art_linear(art_sea_color); }
  }
  let center=art_center(pixel);
  let value=center.value.components.x;
  // Derivatives need uniform control flow, so they come before any branch or return. A quad that straddles
  // valid and unavailable pixels differentiates against zeros, so its slope is not known.
  let slope=vec2<f32>(dpdxFine(value),dpdyFine(value));
  let meanSlope=vec2<f32>(dpdxFine(center.mean),dpdyFine(center.mean));
  let margin=center.value.margin;
  let marginRise=vec2<f32>(dpdxFine(margin),dpdyFine(margin));
  let marginSlope=length(marginRise);
  let shaded=art_shade_center(pixel,center,slope,meanSlope);
  if(!center.value.valid || margin<=-1e30 || ART_LINES_ONLY) { return shaded; }
  // Unmasked neighbours in the quad carry FP_NO_MASK, so a huge slope means no estimate: cover by the sign.
  var covered=select(0.0,1.0,margin>0.0);
  let edgeKnown=marginSlope>0.0 && marginSlope<1e30;
  if(edgeKnown) { covered=clamp(0.5+margin/marginSlope,0.0,1.0); }
  if(covered==0.0) { return shaded; }
  if(view.controls.x==11u) { return vec4<f32>(mix(shaded.rgb,art_sea_color,covered),shaded.a*(1.0-covered)); }
  var solid=v_decode(view.background.rgb);
  if(ART_SOLID_WALLS) {
    solid=v_decode(ART_WALL);
    if(edgeKnown) { solid=art_wall(margin/marginSlope*view.transform1.w/view.transform1.y,-marginRise/marginSlope); }
  }
  return vec4<f32>(mix(shaded.rgb,solid,covered),shaded.a*(1.0-covered));
}

fn art_shade_center(pixel: vec2<f32>, center: ArtCenter, slope: vec2<f32>, meanSlope: vec2<f32>) -> vec4<f32> {
  let value=center.value.components.x;
  // The share of the slope the fade keeps: exactly 1 where nothing is filtered. Direction (Color only) and relief
  // show any steep slope about alike, so they fade by it too, as Wave phase validity fades by its resolved share.
  let slopeScale=max(abs(slope.x),abs(slope.y));
  var slopeShare=1.0;
  if(slopeScale>0.0 && slopeScale<=0x1.fffffep+127 && any(meanSlope!=slope)) {
    slopeShare=clamp(length(meanSlope/slopeScale)/length(slope/slopeScale),0.0,1.0);
  }
  let validEdge=fwidthFine(f32(center.value.valid));
  let mode=select(view.controls.x,0u,ART_LINES_ONLY);
  var color=select(v_decode(view.background.rgb),vec3<f32>(0.0),ART_LINES_ONLY);
  if(mode>=3u) { color=v_decode(center.sourceColor.rgb); }
  if(mode==4u && (viewSampling.nativeKind!=VIEW_VECTOR_KIND || viewSampling.projection!=0u) && validEdge==0.0) {
    // Slope per device pixel, as a world gradient.
    let gradient=meanSlope*view.transform0.x*view.transform1.y/view.transform1.w;
    let share=select(slopeShare,1.0,view.density.w!=0.0);
    color=v_decode(mix(view.background,art_direction(view.background,gradient),share).rgb);
  }
  if(mode==11u) { color=art_sea_color; }
  if(mode==7u && center.meanValid) { color=v_decode(v_cyclic(center.mean).rgb); }
  if(!center.value.valid) { return art_linear(color); }
  // Plain length underflows at low zoom, where slopes per device pixel are tiny.
  let largest=max(abs(slope.x),abs(slope.y));
  let slopeKnown=validEdge==0.0 && largest>=ART_SLOPE_FLOOR && largest<=0x1.fffffep+127;
  var perDevicePixel=0.0;
  var direction=vec2<f32>(0.0);
  if(slopeKnown) {
    let scaled=slope/largest;
    let size=length(scaled);
    perDevicePixel=largest*size;
    direction=scaled/size;
  }
  let threshold=view.threshold.x;
  let filled=mode==1u;
  var fillCoverage=select(0.0,select(0.0,1.0,center.fill>=view.fieldScale.x),filled);
  if(mode==2u) { color=art_palette(center.mean); }
  if(mode==10u) { return art_linear(art_water(color,v_world(pixel),center.mean,slope)); }
  if(mode==9u) { color=art_fire(color,art_amount(center.mean)); }
  if(mode==12u) {
    let still=validEdge!=0.0;
    color=art_schlieren(center.mean,select(meanSlope*view.transform0.x*view.transform1.y/view.transform1.w,vec2<f32>(0.0),still));
    if((view.controls.z&4194304u)!=0u) {
      let at=(v_world(pixel)-view.quake[0].xy)/view.quake[0].zw;
      color=mix(color,v_decode(view.background.rgb),smoothstep(0.4,0.95,length(at)));
    }
  }
  var lit=1.0;
  if(slopeKnown && (view.controls.z&16u)!=0u) {
    // Shade by the angle between surface and light. The height is the value against the color range, so neither zoom
    // nor field scale moves it; threshold.z (relief strength) is how steep that makes the surface.
    let span=view.fieldColors.y-view.fieldColors.x;
    // Clamped so that squaring it in normalize stays finite.
    let gradient=clamp(meanSlope*view.transform0.x*view.transform1.y/view.transform1.w/span*view.threshold.z,vec2<f32>(-1e18),vec2<f32>(1e18));
    let normal=normalize(vec3<f32>(-gradient,1.0));
    let light=normalize(ART_LIGHT);
    lit=mix(1.0,clamp(0.35+0.65*max(dot(normal,light),0.0)/light.z,0.35,1.5),slopeShare);
  }
  // Relief lights the smoke itself, not the backdrop behind it.
  if(mode==8u) { color=art_smoke(color,art_amount(center.mean),lit); } else { color*=lit; }
  if(ART_MARCHING_SQUARES && (view.controls.z&2048u)!=0u && !ART_LINES_ONLY) { return art_marching_squares(pixel,color,filled); }
  if(!slopeKnown) { return art_linear(art_threshold_fill(color,fillCoverage)); }

  let devicePerCss=view.transform1.y/view.transform1.w;
  // Far from every source the field runs out of Float32 range and its slope with it: lines fade out there
  // instead of stopping dead where the slope crosses the floor.
  let resolvable=smoothstep(ART_LOG_SLOPE_FLOOR,ART_LOG_SLOPE_FADED_IN,log(perDevicePixel));
  var levelCoverage=0.0;
  var level=0.0;
  var levelStyle=vec2<f32>(0.0);
  var reachDevice=0.0;
  if(view.controls.y>0u) {
    let nearest=art_nearest_level(value,threshold);
    level=nearest.x;
    if(nearest.y>0.0) {
      let side=clamp(level/select(view.colors.x,view.colors.y,level>=0.0),0.0,1.0);
      levelStyle=art_level_style(side,select(dot(color,vec3<f32>(0.2126,0.7152,0.0722)),1.0,ART_LINES_ONLY));
      let halfWidth=levelStyle.y*0.5*devicePerCss;
      // Lines closer than their own width merge into a flat tint; fading them also bounds the gate's cost.
      let fade=smoothstep(2.0*(halfWidth+0.5),4.0*(halfWidth+0.5),nearest.y/perDevicePixel);
      levelCoverage=art_line_coverage(abs(value-level)/perDevicePixel,halfWidth)*fade;
      if(levelCoverage>0.0) { reachDevice=max(reachDevice,halfWidth+ART_GATE_MARGIN_DEVICE_PX); }
    }
  }
  var thresholdCoverage=0.0;
  let contourAt=view.lineScale.x;
  if((view.controls.z&4u)!=0u) {
    let halfWidth=view.threshold.y*0.5*devicePerCss;
    thresholdCoverage=art_line_coverage(abs(value-contourAt)/perDevicePixel,halfWidth);
    if(thresholdCoverage>0.0) { reachDevice=max(reachDevice,halfWidth+ART_GATE_MARGIN_DEVICE_PX); }
  }
  let softFill=clamp((value-threshold)/perDevicePixel+0.5,0.0,1.0);
  // The soft edge confirms its crossing on the lines' value, so it shows only where the fill reads that quantity.
  let inFillBand=ART_SHARED && filled && softFill>0.0 && softFill<1.0;
  if(inFillBand) { reachDevice=max(reachDevice,ART_GATE_MARGIN_DEVICE_PX); }
  if(reachDevice==0.0) { return art_linear(art_threshold_fill(color,fillCoverage)); }

  // A soft edge or line needs a real crossing within reach: kinks, plateaus and min/max seams look close by slope alone.
  let offset=direction*reachDevice;
  let below=art_value(pixel-offset);
  let above=art_value(pixel+offset);
  if(!below.valid || !above.valid) { return art_linear(art_threshold_fill(color,fillCoverage)); }
  let a=below.components.x;
  let b=above.components.x;
  let crossesThreshold=(a>=threshold)!=(b>=threshold);
  if(inFillBand && crossesThreshold) { fillCoverage=softFill; }
  color=art_threshold_fill(color,fillCoverage);
  var emission=0.0;
  var cover=0.0;
  if((a>=level)!=(b>=level)) {
    color=mix(color,art_level_color(level),levelCoverage*levelStyle.x*resolvable);
    cover=levelCoverage*levelStyle.x*resolvable;
    emission=max(emission,levelCoverage*resolvable*view.threshold.w);
  }
  if((a>=contourAt)!=(b>=contourAt)) {
    color=mix(color,v_decode(view.contour.rgb),thresholdCoverage*resolvable);
    cover=mix(cover,1.0,thresholdCoverage*resolvable);
    emission=max(emission,thresholdCoverage*resolvable);
  }
  if(ART_LINES_ONLY) { return vec4<f32>(color,cover); }
  return vec4<f32>(color,emission);
}
