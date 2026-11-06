// Per-pixel art: value, then shade, in linear color; field-compose encodes it. Compose after the view passes and a
// display library that defines art_value and art_center over device pixels.
struct ArtValue { components: vec2<f32>, valid: bool, }
struct ArtCenter { value: ArtValue, sourceColor: vec4<f32>, }

const ART_GATE_MARGIN_DEVICE_PX = 1.5;
// Above the smallest slopes real fields reach at low zoom; a larger clamp deletes real lines.
const ART_SLOPE_FLOOR = 1e-30;
const ART_LOG_SLOPE_FLOOR = -69.08;
const ART_LOG_SLOPE_FADED_IN = -55.26;
const ART_RELIEF = 0.25;

// Alpha is line emission, which bloom reads.
fn art_linear(linear: vec3<f32>) -> vec4<f32> { return vec4<f32>(linear,0.0); }
fn art_palette(value: f32) -> vec3<f32> {
  let position=v_palette_position(value)*255.0;
  let low=u32(clamp(floor(position),0.0,255.0));
  let high=min(low+1u,255u);
  return mix(viewPalette[256u+low].rgb,viewPalette[256u+high].rgb,clamp(position-f32(low),0.0,1.0));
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

@fragment
fn field_art_fragment(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let center=art_center(position.xy);
  let value=center.value.components.x;
  // Derivatives need uniform control flow, so they come before any branch or return. A quad that straddles
  // valid and unavailable pixels differentiates against zeros, so its slope is not known.
  let slope=vec2<f32>(dpdxFine(value),dpdyFine(value));
  let validEdge=fwidthFine(f32(center.value.valid));
  let mode=view.controls.x;
  var color=v_decode(view.background.rgb);
  if(mode>=3u) { color=v_decode(center.sourceColor.rgb); }
  if(mode==4u && (viewSampling.nativeKind!=VIEW_VECTOR_KIND || viewSampling.projection!=0u) && validEdge==0.0) {
    // Slope per device pixel, as a world gradient.
    let gradient=slope*view.transform0.x*view.transform1.y/view.transform1.w;
    color=v_decode(art_direction(view.background,gradient).rgb);
  }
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
  var fillCoverage=select(0.0,select(0.0,1.0,value>=threshold),filled);
  if(mode==2u) { color=art_palette(value); }
  if(!slopeKnown) { return art_linear(art_threshold_fill(color,fillCoverage)); }
  if((view.controls.z&16u)!=0u) {
    // Light from the upper left, on a slope measured against the color range, so neither zoom nor field scale moves it.
    let span=view.colors.y-view.colors.x;
    let sloped=(slope.x+slope.y)*view.transform0.x*view.transform1.y/view.transform1.w/span;
    let shade=clamp(1.0+ART_RELIEF*sloped,0.5,1.55);
    color*=shade*shade;
  }

  let devicePerCss=view.transform1.y/view.transform1.w;
  // Far from every source the field runs out of Float32 range and its slope with it: lines fade out there
  // instead of stopping dead where the slope crosses the floor.
  let resolvable=smoothstep(ART_LOG_SLOPE_FLOOR,ART_LOG_SLOPE_FADED_IN,log(perDevicePixel));
  var levelCoverage=0.0;
  var level=0.0;
  var reachDevice=0.0;
  if(view.controls.y>0u) {
    let intervals=f32(view.controls.y+1u);
    let spacing=(view.colors.y-view.colors.x)/intervals;
    let nearest=clamp(round((value-view.colors.x)/spacing),1.0,f32(view.controls.y));
    // Same level positions as marching squares, so the two contour modes agree.
    level=mix(view.colors.x,view.colors.y,nearest/intervals);
    let halfWidth=view.threshold.z*0.5*devicePerCss;
    // Lines closer than their own width merge into a flat tint; fading them also bounds the gate's cost.
    let fade=smoothstep(2.0*(halfWidth+0.5),4.0*(halfWidth+0.5),spacing/perDevicePixel);
    levelCoverage=art_line_coverage(abs(value-level)/perDevicePixel,halfWidth)*fade;
    if(levelCoverage>0.0) { reachDevice=max(reachDevice,halfWidth+ART_GATE_MARGIN_DEVICE_PX); }
  }
  var thresholdCoverage=0.0;
  if((view.controls.z&4u)!=0u) {
    let halfWidth=view.threshold.y*0.5*devicePerCss;
    thresholdCoverage=art_line_coverage(abs(value-threshold)/perDevicePixel,halfWidth);
    if(thresholdCoverage>0.0) { reachDevice=max(reachDevice,halfWidth+ART_GATE_MARGIN_DEVICE_PX); }
  }
  let softFill=clamp((value-threshold)/perDevicePixel+0.5,0.0,1.0);
  let inFillBand=filled && softFill>0.0 && softFill<1.0;
  if(inFillBand) { reachDevice=max(reachDevice,ART_GATE_MARGIN_DEVICE_PX); }
  if(reachDevice==0.0) { return art_linear(art_threshold_fill(color,fillCoverage)); }

  // A soft edge or line needs a real crossing within reach: kinks, plateaus and min/max seams look close by slope alone.
  let offset=direction*reachDevice;
  let below=art_value(position.xy-offset);
  let above=art_value(position.xy+offset);
  if(!below.valid || !above.valid) { return art_linear(art_threshold_fill(color,fillCoverage)); }
  let a=below.components.x;
  let b=above.components.x;
  let crossesThreshold=(a>=threshold)!=(b>=threshold);
  if(inFillBand && crossesThreshold) { fillCoverage=softFill; }
  color=art_threshold_fill(color,fillCoverage);
  var emission=0.0;
  if((a>=level)!=(b>=level)) {
    var lineColor=v_decode(vec3<f32>(238.0/255.0,245.0/255.0,1.0));
    var opacity=0.6;
    if((view.controls.z&8u)!=0u) { lineColor=art_palette(level); opacity=1.0; }
    color=mix(color,lineColor,levelCoverage*opacity*resolvable);
    emission=max(emission,levelCoverage*resolvable*view.threshold.w);
  }
  if(crossesThreshold) {
    color=mix(color,v_decode(view.contour.rgb),thresholdCoverage*resolvable);
    emission=max(emission,thresholdCoverage*resolvable);
  }
  return vec4<f32>(color,emission);
}
