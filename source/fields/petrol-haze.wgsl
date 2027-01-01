// The gas as a haze, in the head's cut and in a boosted engine's tank and pipes alike: as thick as it is dense in the run, as deep as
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
const AIR_HAZE = vec3f(0.045, 0.150, 0.200);
const BURNT_HAZE = vec3f(0.170, 0.095, 0.045);
/** The same in the closed pipes outside the grids, where the cut opens them: strips along the gas's ways
 * (model/petrol-boost-parts.ts), by the density that the run has on each. */
struct PipeHaze { @builtin(position) at: vec4f, @location(0) @interpolate(flat) way: u32, @location(1) @interpolate(flat) deep: f32 }
@vertex fn pipes_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> PipeHaze {
  let none = PipeHaze(vec4f(0.0, 0.0, 2.0, 1.0), 0u, 0.0);
  let way = n / WAY_MOST;
  let which = ((u32(engine.boost) - 1u) * 4u + way) * WAY_TURNS;
  let k = WAY_AT[which] + n % WAY_MOST;
  if (engine.boost < 0.5 || k + 1u >= WAY_AT[which + 1u]) { return none; }
  // What lies behind the cut is shut; before the compressor the air is the room's; and a scroll or a blower is no pipe.
  if (way == 0u || (way == 1u && n % WAY_MOST == 0u) || min(WAY[k].z, WAY[k + 1u].z) < -0.3 * WAY[k].w || abs(WAY[k].w - WAY[k + 1u].w) > 0.001) { return none; }
  let j = k + (i >> 1u);
  let p = WAY[j].xyz + WAY_ACROSS[j] * WAY[j].w * (f32(i & 1u) * 2.0 - 1.0);
  return PipeHaze(shown_at(vec3f(p.xy, 0.0) + vec3f(0.0, (engine.rim - WAY_RIM) * UNIT, 0.0)), way, WAY[j].w);
}
@fragment fn pipes_fragment(in: PipeHaze) -> @location(0) vec4f {
  let at = in_picture(in.at).xy;
  let way = sight(at);
  let near = max(-eye.at.z / way.z, 0.0);
  let far = min(far_at(vec2i(at)), (-1.1 * in.deep - eye.at.z) / way.z);
  if (far <= near) { discard; }
  let hides = (1.0 - exp(-GAS_HIDES * engine.dense_on[in.way] * (far - near) * length(way) / UNIT)) * (1.0 - saturate(2.0 * engine.blur));
  return vec4f(hides * select(AIR_HAZE, BURNT_HAZE, in.way == 3u), hides);
}
/** The gas's density and burnt share at a place, from the cells round it that have any. */
fn gas_here(g: GasGrid, p: vec2f) -> vec2f {
  let cells = (p - g.low) / g.cell;
  if (any(cells < vec2f(0.0)) || any(cells > vec2f(g.size))) { return vec2f(0.0); }
  let at = clamp(cells - 0.5, vec2f(0.0), vec2f(g.size) - 1.001);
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
const VAPOR_HAZE = vec3f(0.34, 0.25, 0.07);
/** The hot bulb's fire: what has burnt shines by how strongly the run's fire burns just now and by how hot the gas is, so it
 * goes where the flow takes it, out through the neck. Its colors, its clouds and how bright it is are drawn. */
fn fire_at(p: vec3f, burnt: f32) -> vec3f {
  let clouds = soft3(p * 3.2 + vec3f(-engine.time * 2.0, 0.0, engine.time)) * 0.65 + soft3(p * 8.0 + vec3f(-engine.time * 4.0, 3.0, 0.0)) * 0.35;
  let burns = 1.0 - exp(-engine.rate / 4.0);
  let glows = 0.12 * smoothstep(900.0, 1700.0, engine.heat) * f32(engine.done > 0.02);
  return burnt * burnt * (burns * mix(vec3f(0.75, 0.16, 0.015), vec3f(5.5, 2.9, 0.85), smoothstep(0.3, 0.68, clouds)) + glows * vec3f(1.6, 0.55, 0.12));
}
/** Where the haze of the pipe that goes on from a grid begins. */
fn elsewhere(which: u32, p: vec2f) -> bool {
  return select(past_turbine(p), p.y > TANK_TOP || p.x > TANK_ROUND.x + 1.05 * TANK_ROUND.y, which == 1u);
}
@fragment fn haze_fragment(in: Haze) -> @location(0) vec4f {
  let g = GAS[in.which];
  let at = in_picture(in.at).xy;
  let way = sight(at);
  let start = eye.at.xyz / UNIT;
  let near = max(-start.z / way.z, 0.0);
  let far = min(far_at(vec2i(at)) / UNIT, (-GAS_DEEP - start.z) / way.z);
  if (far <= near) { discard; }
  // Through the cut one looks into it, never round the edge of what it is in.
  if (gas_here(g, (start + way * near).xy - hung()).x <= 0.0) { discard; }
  let long = (far - near) * length(way);
  var tint = vec3f(0.0);
  var clear = 1.0;
  for (var k = 0; k < 3; k++) {
    let p = start + way * mix(near, far, (f32(k) + 0.5) / 3.0);
    if (elsewhere(in.which, p.xy - hung())) { continue; }
    let here = gas_here(g, p.xy - hung());
    var hides = 1.0 - exp(-GAS_HIDES * here.x * long / 3.0);
    var color = mix(AIR_HAZE, BURNT_HAZE, here.y);
    if (HOT_BULB && p.x < engine.crown && abs(p.y) < HB_HALF) {
      if (distance(p.xy, HOT_AT.xy) < HOT_R) {
        let steam = 1.0 - exp(-engine.vapor / 90.0 * long / 3.0);
        color = mix(color, VAPOR_HAZE, steam);
        hides = max(hides, 0.8 * steam);
      }
      let light = fire_at(p, here.y) * long / 3.0;
      tint += clear * pow(exposed(light), vec3f(2.2));
      hides = max(hides, min(0.9, light.x));
    }
    tint += clear * hides * color;
    clear *= 1.0 - hides;
  }
  // So fast that single strokes do not show, neither does what one of them holds.
  let shows = 1.0 - saturate(2.0 * engine.blur);
  return vec4f(tint * shows, (1.0 - clear) * shows);
}
