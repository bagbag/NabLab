// Ordered, already-evaluated signed contributions. Host owns enabled/group/preview semantics.
// Mode IDs: weighted=0, additive=1, linear=2, oklab=3, screen=4, dominant=5.
const SC_NO_WINNER: u32 = 0xffffffffu;
struct ScAccumulator { channels: vec3<f32>, weight: f32, winner: u32 }
struct ScResult { rgba: vec4<u32>, winner: u32 }

fn sc_srgbToLinear(channel: f32) -> f32 {
  let value = channel / 255.0;
  if (value <= 0.04045) { return value / 12.92; }
  return pow((value + 0.055) / 1.055, 2.4);
}
fn sc_linearToSrgb(channel: f32) -> f32 {
  let value = clamp(channel, 0.0, 1.0);
  var encoded = 255.0 * 12.92 * value;
  if (value > 0.0031308) { encoded = 255.0 * (1.055 * pow(value, 1.0 / 2.4) - 0.055); }
  // Retain source/colors.ts's near-integer snap before background/half-byte rounding.
  let byte = floor(encoded + 0.5);
  if (abs(encoded - byte) < 0.001) { return byte; }
  return encoded;
}
fn sc_linearToOklab(rgb: vec3<f32>) -> vec3<f32> {
  let l = pow(dot(vec3<f32>(0.4122214708, 0.5363325363, 0.0514459929), rgb), 1.0 / 3.0);
  let m = pow(dot(vec3<f32>(0.2119034982, 0.6806995451, 0.1073969566), rgb), 1.0 / 3.0);
  let s = pow(dot(vec3<f32>(0.0883024619, 0.2817188376, 0.6299787005), rgb), 1.0 / 3.0);
  return vec3<f32>(0.2104542553*l + 0.7936177850*m - 0.0040720468*s,
    1.9779984951*l - 2.4285922050*m + 0.4505937099*s,
    0.0259040371*l + 0.7827717662*m - 0.8086757660*s);
}
fn sc_oklabToLinear(lab: vec3<f32>) -> vec3<f32> {
  let lr = lab.x + 0.3963377774*lab.y + 0.2158037573*lab.z;
  let mr = lab.x - 0.1055613458*lab.y - 0.0638541728*lab.z;
  let sr = lab.x - 0.0894841775*lab.y - 1.2914855480*lab.z;
  let l = lr*lr*lr; let m = mr*mr*mr; let s = sr*sr*sr;
  return vec3<f32>(4.0767416621*l - 3.3077115913*m + 0.2309699292*s,
    -1.2684380046*l + 2.6097574011*m - 0.3413193965*s,
    -0.0041960863*l - 0.7034186147*m + 1.7076147010*s);
}
fn sc_begin(mode: u32) -> ScAccumulator {
  return ScAccumulator(select(vec3<f32>(0.0), vec3<f32>(1.0), mode == 4u), 0.0, SC_NO_WINNER);
}
fn sc_add(previous: ScAccumulator, contribution: f32, rgb255: vec3<f32>, sourceIndex: u32, mode: u32) -> ScAccumulator {
  var next = previous;
  let weight = abs(contribution);
  if (mode == 5u) {
    // Categorical selection precedes coloring. Strict > preserves the first source on a tie.
    if (weight > previous.weight) { next = ScAccumulator(rgb255, weight, sourceIndex); }
    return next;
  }
  if (mode == 4u) {
    next.channels *= vec3<f32>(1.0) - min(weight, 1.0) * rgb255 / 255.0;
  } else {
    var color = rgb255;
    if (mode == 2u || mode == 3u) {
      color = vec3<f32>(sc_srgbToLinear(color.r), sc_srgbToLinear(color.g), sc_srgbToLinear(color.b));
      if (mode == 3u) { color = sc_linearToOklab(color); }
    }
    next.channels += color * weight;
  }
  next.weight += weight;
  return next;
}
fn sc_finish(state: ScAccumulator, mode: u32) -> ScResult {
  let brightness = min(state.weight, 1.0);
  var hue = vec3<f32>(0.0);
  if (state.weight > 0.0) {
    switch mode {
      case 0u: { hue = state.channels / state.weight; }
      case 1u: { hue = min(vec3<f32>(255.0), state.channels); }
      case 2u, 3u: {
        var linear = state.channels / state.weight;
        if (mode == 3u) { linear = sc_oklabToLinear(linear); }
        hue = vec3<f32>(sc_linearToSrgb(linear.r), sc_linearToSrgb(linear.g), sc_linearToSrgb(linear.b));
      }
      case 4u: { hue = 255.0 * (vec3<f32>(1.0) - state.channels); }
      case 5u: { hue = state.channels; }
      default: {} // Caller validates the six supported IDs.
    }
  }
  let encoded = (1.0 - brightness) * vec3<f32>(16.0, 23.0, 37.0) + brightness * hue;
  // Math.round for nonnegative channels, then Uint8ClampedArray range behavior.
  let bytes = vec3<u32>(floor(clamp(encoded, vec3<f32>(0.0), vec3<f32>(255.0)) + 0.5));
  return ScResult(vec4<u32>(bytes, 255u), state.winner);
}
