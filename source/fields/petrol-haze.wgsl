// The gas as a haze, in the head's cut and in a boosted engine's tank alike: as thick as it is dense in the run, as deep as
// the drawn metal leaves room for it, and blue for air or brown for what has burnt, where the flow has carried each
// (fields/petrol-flow.wgsl). Only its two colors and how much a density hides are set.
@group(0) @binding(4) var<storage, read> gas: array<f32>;
struct Haze { @builtin(position) at: vec4f, @location(0) @interpolate(flat) which: u32 }
/** What is added to a place of the head's frame for its place in the picture, in head units. */
fn hung() -> vec2f { return vec2f(0.0, select(engine.rim, 0.0, HOT_BULB || WANKEL)); }
@vertex fn haze_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) which: u32) -> Haze {
  let g = GAS[which];
  var low = vec2f(1e9);
  var high = vec2f(-1e9);
  for (var k = 0u; k < 8u; k++) {
    let p = g.low + hung() + vec2f(f32(k & 1u), f32((k >> 1u) & 1u)) * vec2f(g.size) * g.cell;
    let q = shown_at(UNIT * vec3f(p, select(0.0, -GAS_DEEP, k > 3u)));
    low = min(low, q.xy / q.w);
    high = max(high, q.xy / q.w);
  }
  return Haze(vec4f(select(low.x, high.x, (i & 1u) == 1u), select(low.y, high.y, i > 1u), 0.5, 1.0), which);
}
/** The gas's density and burnt share at a place, from the cells round it that have any. */
fn gas_here(g: GasGrid, p: vec2f) -> vec2f {
  let at = (p - g.low) / g.cell - 0.5;
  if (any(at < vec2f(0.0)) || any(at >= vec2f(g.size) - 1.0)) { return vec2f(0.0); }
  let low = vec2u(at);
  let f = fract(at);
  var sum = vec2f(0.0);
  var all_ = 0.0;
  for (var k = 0u; k < 4u; k++) {
    let c = low + vec2u(k & 1u, k >> 1u);
    let i = c.y * g.size.x + c.x;
    let dense = gas[g.thick + i];
    let w = select(1.0 - f.x, f.x, (k & 1u) == 1u) * select(1.0 - f.y, f.y, k > 1u) * f32(dense > 0.0);
    sum += w * vec2f(dense, gas[g.burnt + i]);
    all_ += w;
  }
  return sum / max(all_, 1e-3);
}
@fragment fn haze_fragment(in: Haze) -> @location(0) vec4f {
  let g = GAS[in.which];
  let at = in_picture(in.at).xy;
  let way = sight(at);
  let start = eye.at.xyz / UNIT;
  let near = max(-start.z / way.z, 0.0);
  let far = min(far_at(vec2i(at)) / UNIT, (-GAS_DEEP - start.z) / way.z);
  if (far <= near) { discard; }
  let long = (far - near) * length(way);
  var tint = vec3f(0.0);
  var clear = 1.0;
  for (var k = 0; k < 3; k++) {
    let p = start + way * mix(near, far, (f32(k) + 0.5) / 3.0);
    let here = gas_here(g, p.xy - hung());
    let hides = 1.0 - exp(-GAS_HIDES * here.x * long / 3.0);
    tint += clear * hides * mix(vec3f(0.045, 0.150, 0.200), vec3f(0.170, 0.095, 0.045), here.y);
    clear *= 1.0 - hides;
  }
  // So fast that single strokes do not show, neither does what one of them holds.
  let shows = 1.0 - saturate(2.0 * engine.blur);
  return vec4f(tint * shows, (1.0 - clear) * shows);
}
