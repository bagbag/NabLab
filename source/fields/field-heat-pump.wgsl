// A cooling circuit cut open (runtime/field-heat-pump.ts). The machine's own units, y down. Colours are mixed as the eye
// sees them and leave through `light_of`, as the picture is linear.
struct View {
  across: vec2f, down: vec2f, origin: vec2f, raster: vec2f, // pixels: a unit right, a unit down, the machine's corner
  turn: f32, crown: f32, spray: f32, opening: f32, // turns of the piston, and where its crown is; the valve, below 0 where it sprays up
  suction: f32, discharge: f32, liquid: f32, kind: f32, // °C before and behind the compressor; share of liquid drawn; which compressor: rolling, piston, scroll, turbo
  drop: vec2f, at_valve: vec2f, // °C in the upper and the lower coil's pipe at the valve
  circled: f32, by_pressure: f32, bars: vec2f, // the angle that a scroll has come to; 1 where propane is coloured by pressure; ln of bar on both sides
  fill: vec4f, // how much of the pipes is liquid: the upper coil's to the compressor and to the valve, the lower one's to the valve and to the compressor
  kilowatts: vec4f, // of heat: from the air into the lower coil, of the compressor, from the upper coil into the house, each below 0 the other way; and the electricity
  run: vec4f, // units that the water, the air and the heat have come, and turns of the water pump
  water: f32, fans: f32, outdoor: f32, indoor: f32, // 1 where there is water indoors; turns of the fans; °C of what comes in on both sides
  metal: vec4f, // °C of the compressor's; 1 where the upper coil has the higher pressure; the middle of the four-way valve's cup; 1 where there is neither that valve nor a separator: both pipes run straight
  separator: vec4f, // how high liquid stands in it, 0 to 1, how much of the pipe out of it is liquid, and how much its surface shakes
  tank: vec4f, // 1 where there is a tank, 1 while its tap is open, units that the tap's water has come, and 1 with a coil in it
  branch: vec4f, // of gas injection: 1 where there is its branch, ln of bar in it, °C at which it boils and of its gas
  joins: vec4f, // how far its valve is open, °C of the main liquid behind the double pipe, how far up in there all has boiled, how far the port's flap is open
  turning: vec4f, // 1 where the pool lies in the lower coil, how well it is seen, 0 to 1, and how far the propane in the upper and in the lower coil is squeezed
  cells: array<vec4f, CELLS>, // °C, vapour, kW from the air, °C of the metal; the upper coil first
  passed: array<vec4f, CELLS>, // °C of the water or air that has passed each cell, and the kW of all cells on its left
  piped: array<vec4f, PIPED>, // °C along each coil's pipe to the four-way valve, from the coil on, the upper one's first
}
struct Grain { at: vec2f, way: vec2f, size: f32, kind: f32, celsius: f32, seen: f32, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> grains: array<Grain>;
@group(0) @binding(2) var<storage, read> levels: array<f32>; // the liquid over each coil's floor, by column
// The gas in the compressor, as it is on the graphics chip (compressor-gas.wgsl): the one to follow if it is in there, how far
// inlet and outlet stand open, 0 to 1, and how far the gas in each of its places is squeezed.
struct Room { drop: vec2f, held: f32, squeezed: f32, place: f32, inlet: f32, outlet: f32, turn: f32, ways: array<f32, PLACES>, }
@group(0) @binding(3) var<storage, read> room: Room;

// The liquid in the cold coil and its bubbles (coil-pool.wgsl), by unit from the coil's upper left corner: over 0.5 is liquid.
@group(0) @binding(4) var<storage, read> pool: array<f32>;
// The tank's water (heat-tank.wgsl): °C by cell; and by row, then what the machine and the tap draw, what the machine sends and into which row, what the tap took, and the °C in the coil by cut.
@group(0) @binding(5) var<storage, read> tank_water: array<f32>;
@group(0) @binding(6) var<storage, read> tank_told: array<f32>;

const ROUND = 6.2831853;
// Places in the compressor, as in compressor-gas.wgsl.
const SUCTION = 0u;
const BEHIND = 1u;
const AHEAD = 2u;
const PRESSED = 3u;
const POCKET = 4u;
fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn over(c: vec3f, a: f32) -> vec4f { return vec4f(light_of(c) * a, a); }
fn square(x: f32) -> f32 { return x * x; }
fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + 1.0), w.x), w.y);
}
fn placed(at: vec2f) -> vec4f {
  let pixel = view.origin + at.x * view.across + at.y * view.down;
  return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
/** How far the propane on the side of a coil is squeezed: 0 at the low pressure, 1 at the high one. */
fn hot_side(upper: bool) -> f32 { return select(view.turning.w, view.turning.z, upper); }
/** How well the pool is seen in a coil: elsewhere the liquid's level is drawn. */
fn pooled(upper: bool) -> f32 { return select(0.0, view.turning.y, upper == (view.turning.x < 0.5)); }
/** Whether a coil gives heat off, to the house or to the air. */
fn gives_heat(upper: bool) -> bool { return select((view.kilowatts.x < 0.0), (view.kilowatts.z > 0.0), upper); }
/** Units of the machine in one of what is drawn: the valve and the compressor have their own. */
var<private> measure: f32 = 1.0;
/** Units a pixel is wide. */
fn pixel() -> f32 { return 1.0 / length(view.across); }
/** How much of a pixel lies inside, for a distance to the edge. */
fn within(d: f32) -> f32 { return clamp(0.5 - d * measure / pixel(), 0.0, 1.0); }
fn box(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + r;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
/** How much of the pipe back to the liquid separator is liquid. */
fn cold_fill() -> f32 { return mix(view.fill.x, view.fill.w, clamp((view.metal.z - 0.5 * (PORTS.x + PORTS.y)) / (0.5 * (PORTS.z - PORTS.x)), 0.0, 1.0)); }
fn heat_colour(celsius: f32) -> vec3f {
  for (var k = 1; k < HEAT_COUNT; k++) {
    if (celsius < HEAT[k].x) {
      return mix(HEAT[k - 1].yzw, HEAT[k].yzw, clamp((celsius - HEAT[k - 1].x) / (HEAT[k].x - HEAT[k - 1].x), 0.0, 1.0));
    }
  }
  return HEAT[HEAT_COUNT - 1].yzw;
}
fn pressure_colour(bar: f32) -> vec3f {
  for (var k = 1; k < PRESSURE_COUNT; k++) {
    if (bar < PRESSURE[k].x) {
      return mix(PRESSURE[k - 1].yzw, PRESSURE[k].yzw, clamp((bar - PRESSURE[k - 1].x) / (PRESSURE[k].x - PRESSURE[k - 1].x), 0.0, 1.0));
    }
  }
  return PRESSURE[PRESSURE_COUNT - 1].yzw;
}
/** Propane: `squeezed` is 0 at the low pressure behind the valve and 1 at the high one before it. */
fn propane_colour(celsius: f32, squeezed: f32) -> vec3f {
  if (view.by_pressure > 0.5) { return pressure_colour(mix(view.bars.x, view.bars.y, squeezed)); }
  return heat_colour(celsius);
}
fn gas_of(celsius: f32, squeezed: f32) -> vec3f {
  return mix(vec3f(0.03, 0.045, 0.06), propane_colour(celsius, squeezed), select(0.34, 0.5, view.by_pressure > 0.5) + 0.08 * clamp(squeezed, 0.0, 1.0));
}
/** What fills a pipe, as round as that: `t` is how far out from its middle, -1 to 1, and `lit` how far that is towards the light. */
fn in_pipe(stuff: vec3f, t: f32, lit: f32) -> vec3f {
  return stuff * (1.0 - 0.55 * t * t * t * t) + 0.16 * exp(-square((lit - 0.55) / 0.16));
}
fn liquid_of(celsius: f32, squeezed: f32) -> vec3f { return propane_colour(celsius, squeezed) * vec3f(0.84, 0.78, 0.82); }
/** Dark metal, lit from the upper left: `d` is the distance to its edge, `n` the way out there. */
fn metal(base: vec3f, d: f32, n: vec2f, wide: f32, p: vec2f) -> vec3f {
  let lit = dot(n, vec2f(-0.45, -0.89));
  let rim = smoothstep(-wide, 0.0, d);
  let brushed = 0.94 + 0.12 * noise(p * vec2f(0.05, 1.3));
  return base * brushed * (1.0 + 0.75 * rim * lit) + 0.20 * pow(max(rim * lit, 0.0), 3.0);
}
const STEEL = vec3f(0.35, 0.40, 0.44);
const DARK = vec3f(0.155, 0.185, 0.215);
const COPPER = vec3f(0.60, 0.335, 0.215);
/** Metal in the hue of its temperature, as bright as it was: propane keeps the colours that shine. */
fn warmed(c: vec3f, celsius: f32) -> vec3f {
  // Hot steel turns rust red: with its own blue in it, it would be the pink of the heat.
  let hue = heat_colour(celsius) * vec3f(1.0, 1.0, mix(1.0, 0.1, smoothstep(45.0, 90.0, celsius)));
  return c * mix(vec3f(1.0), hue / dot(hue, vec3f(0.3, 0.59, 0.11)), 0.36);
}
fn bolt(p: vec2f, r: f32, under: vec3f) -> vec3f {
  let d = length(p) - r;
  let n = p / max(length(p), 0.001);
  var c = mix(under, under * 0.45, within(length(p - vec2f(0.8, 1.6)) - r - 1.4));
  c = mix(c, metal(vec3f(0.42, 0.47, 0.51), d, n, r * 0.6, p * 7.0), within(d));
  let hex = max(abs(p.x), max(abs(0.5 * p.x + 0.866 * p.y), abs(0.5 * p.x - 0.866 * p.y))) - 0.5 * r;
  return mix(c, vec3f(0.10, 0.12, 0.14), within(hex));
}
fn straight() -> bool { return view.metal.w > 0.5; }
fn gas_ports() -> vec2f { return select(GAS_PIPES.xy, GAS_PIPES.zw, straight()); }
/** °C in a coil's pipe to the four-way valve, so far from the coil. */
fn piped_at(upper: bool, along: f32) -> f32 {
  let pieces = 2.0 * f32(PIPED);
  let at = clamp(along / select(gas_ports().y, gas_ports().x, upper) * pieces - 0.5, 0.0, pieces - 1.001);
  let k = u32(at) + select(u32(pieces), 0u, upper);
  let next = k + 1u;
  return mix(view.piped[k / 4u][k % 4u], view.piped[next / 4u][next % 4u], fract(at));
}
fn coil_state(x: f32, coil: i32) -> vec4f {
  let at = clamp((COIL.y - x) / (COIL.y - COIL.x) * PIECES - 0.5, 0.0, PIECES - 1.0);
  let k = min(i32(at), i32(PIECES) - 2);
  let first = k + coil * i32(PIECES);
  var state = mix(view.cells[first], view.cells[first + 1], at - f32(k));
  // Towards its ends it comes to what is in the pipes.
  let ends = vec2f(view.at_valve[coil], piped_at(coil == 0, 0.0));
  let half = 0.5 * (COIL.y - COIL.x) / PIECES;
  state.x = mix(ends.x, state.x, clamp((x - COIL.x) / half, 0.0, 1.0));
  state.x = mix(ends.y, state.x, clamp((COIL.y - x) / half, 0.0, 1.0));
  return state;
}
/** What has passed the coil here: its °C, and the kW that all the cells on the left have taken in. */
fn passed_at(x: f32, coil: i32) -> vec2f {
  let at = clamp((COIL.y - x) / (COIL.y - COIL.x) * PIECES, 0.0, PIECES);
  let k = min(i32(at), i32(PIECES) - 1);
  let here = view.passed[k + coil * i32(PIECES)];
  // A cell's right edge has what passed it; its left one what came to it.
  return mix(here.xy, here.zw, at - f32(k));
}
fn level_at(x: f32, coil: i32) -> f32 {
  let at = clamp((x - COIL.x) / (COIL.y - COIL.x) * f32(COLUMNS) - 0.5, 0.0, f32(COLUMNS) - 1.0);
  let k = min(i32(at), COLUMNS - 2);
  let first = coil * COLUMNS + k;
  return mix(levels[first], levels[first + 1], smoothstep(0.0, 1.0, at - f32(k)));
}
fn pool_cell(p: vec2i) -> f32 {
  let q = clamp(p, vec2i(0), POOL - 1);
  return pool[q.y * POOL.x + q.x];
}
fn pool_at(p: vec2f) -> f32 {
  let q = p - vec2f(COIL.x, select(UPPER, LOWER, view.turning.x > 0.5) - HALF) - 0.5;
  let base = vec2i(floor(q));
  let t = q - floor(q);
  return mix(mix(pool_cell(base), pool_cell(base + vec2i(1, 0)), t.x),
    mix(pool_cell(base + vec2i(0, 1)), pool_cell(base + vec2i(1, 1)), t.x), t.y);
}
/** How deep a place lies in the pool's liquid, in units and only near its edge, and the way further in. */
fn pool_depth(p: vec2f) -> vec3f {
  let e = 0.8;
  let slope = vec2f(pool_at(p + vec2f(e, 0.0)) - pool_at(p - vec2f(e, 0.0)), pool_at(p + vec2f(0.0, e)) - pool_at(p - vec2f(0.0, e))) / (2.0 * e);
  let steep = length(slope);
  return vec3f((pool_at(p) - 0.5) / max(steep, 0.06), slope / max(steep, 1e-4));
}
fn injected() -> bool { return view.branch.x > 0.5; }
/** Propane at the middle pressure. */
fn middle_colour(celsius: f32) -> vec3f {
  if (view.by_pressure > 0.5) { return pressure_colour(view.branch.y); }
  return heat_colour(celsius);
}
fn middle_gas(celsius: f32) -> vec3f { return mix(vec3f(0.03, 0.045, 0.06), middle_colour(celsius), select(0.42, 0.85, view.by_pressure > 0.5)); }
/** °C in a coil's pipe to the liquid's valve: the double pipe cools the one from the upper coil. */
fn liquid_celsius(y: f32) -> f32 {
  if (y > VALVE.y) { return view.at_valve.y; }
  return mix(view.at_valve.x, view.joins.y, view.branch.x * clamp((y - JACKET.x) / (JACKET.y - JACKET.x), 0.0, 1.0));
}
/** Half as wide as it is inside. */
fn liquid_half(p: vec2f) -> f32 {
  if (p.y > VALVE.y) { return PIPE.y; }
  let deep = min(p.y - JACKET.x, JACKET.y - p.y);
  return mix(PIPE.x, JACKET.z, view.branch.x * smoothstep(-2.0, 9.0, deep));
}
/** How far out of the middle line of the pipes to the liquid's valve. */
fn liquid_line(p: vec2f) -> f32 {
  return box(p - vec2f(VALVE.x + 400.0, MIDDLE), vec2f(400.0, LOWER - MIDDLE), PIPE.z);
}
/** Of a pipe: the way out of its middle line, how far out, and how far along it. */
struct Line { n: vec2f, off: f32, along: f32, }
/** From a coil to the four-way valve. */
fn gas_line(p: vec2f, upper: bool) -> Line {
  let side = select(-1.0, 1.0, upper); // where the valve is, down or up
  let level = select(LOWER, UPPER, upper);
  let x = select(PORTS.z, PORTS.x, upper || straight());
  let away = side * (p.y - level);
  let along = p.x - COIL.y + max(away, 0.0);
  let q = vec2f(p.x - x + PIPE.z, PIPE.z - away);
  if (q.x < 0.0) { return Line(vec2f(0.0, -side), -away, along); }
  if (q.y < 0.0) { return Line(vec2f(1.0, 0.0), p.x - x, along); }
  let r = max(length(q), 0.01);
  return Line(vec2f(q.x, -side * q.y) / r, r - PIPE.z, along);
}
/** Half as wide as a straight one is inside: it narrows down to the compressor's. */
fn straight_half(y: f32) -> f32 {
  if (y < COMPRESSOR.y) { return mix(PIPE.y, PIPE.x, smoothstep(NARROWS.x - 12.0, NARROWS.x + 12.0, y)); }
  return mix(PIPE.w, PIPE.y, smoothstep(NARROWS.y - 12.0, NARROWS.y + 12.0, y));
}
/** Whether a place is on the compressor's own pipe, or on the one that comes down to the separator. */
fn at_compressor(p: vec2f) -> bool { return p.y > VESSEL.z || p.x < 0.5 * (PORTS.x + PORTS.y); }
/** From the four-way valve down into the separator; the bent pipe out of it, up to the compressor and out of that again. */
fn back_line(p: vec2f) -> Line {
  if (!at_compressor(p)) { return Line(vec2f(1.0, 0.0), p.x - PORTS.y, 0.0); }
  let bend = 0.5 * (BENT.x - PORTS.x);
  let q = p - vec2f(PORTS.x + bend, BENT.z);
  // Its open leg is in the separator only.
  if (q.y < 0.0) { return Line(vec2f(1.0, 0.0), p.x - select(PORTS.x, BENT.x, q.x > 0.0 && p.y > VESSEL.z), 0.0); }
  let r = max(length(q), 0.01);
  return Line(q / r, r - bend, 0.0);
}
/** Half as wide as those pipes are inside: the squeezed gas's, the bent one and the one from the four-way valve. */
fn back_half(p: vec2f) -> f32 { return select(PIPE.y, select(PIPE.w, PIPE.x, p.y < COMPRESSOR.y), at_compressor(p)); }
fn vessel_box(p: vec2f) -> f32 {
  if (straight()) { return 1000.0; }
  return box(p - 0.5 * (VESSEL.xz + VESSEL.yw), 0.5 * (VESSEL.yw - VESSEL.xz), 15.0);
}
/** How far a place in the separator is from the bent pipe: below 0 in it or in its wall. */
fn bent_wall(p: vec2f) -> f32 {
  let away = abs(back_line(p).off) - PIPE.w - 3.0;
  return select(away, max(away, BENT.y - p.y), p.x > 0.5 * (PORTS.x + BENT.x));
}
/** Where a pipe from behind bends over into the four-way valve: its inside, `more` for its wall. */
fn bent_over(p: vec2f, x: f32, more: f32) -> f32 {
  if (straight()) { return 1000.0; }
  return box(p - vec2f(x, BENDS + 40.0), vec2f(PIPE.y, 40.0) + more, PIPE.y - 4.0 + more);
}
fn chamber_box(p: vec2f) -> f32 {
  if (straight()) { return 1000.0; }
  return box(p - 0.5 * (ROOM4.xz + ROOM4.yw), 0.5 * (ROOM4.yw - ROOM4.xz), 5.0);
}
/** The inside of the cup, or with `more` its outside. */
fn cup_box(p: vec2f, more: f32) -> f32 {
  let half = vec2f(CUP.x - CUP.z + more, CUP.y - CUP.z + more);
  return max(box(p - vec2f(view.metal.z, ROOM4.z), half, 9.0 + more), ROOM4.z - FOUR_WALL - p.y);
}
/** How deep inside one of the four-way valve's openings: each reaches 24 into the chamber, so that no edge is drawn where they join. */
fn turner_opening(p: vec2f) -> f32 {
  let roof = FOUR_PORT - min(abs(p.x - PORTS.x), min(abs(p.x - PORTS.y), abs(p.x - PORTS.z)));
  return max(min(roof, ROOM4.z + 24.0 - p.y), min(PIPE.x - abs(p.x - PORTS.x), p.y - ROOM4.w + 24.0));
}
/** Of what is open to gas on the right side: how deep inside, how far out from a pipe's middle, -1 to 1, and whether it is squeezed. */
fn gas_ways(p: vec2f) -> vec3f {
  if (straight()) {
    let upper = p.y < COMPRESSOR.y;
    let off = gas_line(p, upper).off;
    let half = straight_half(p.y);
    return vec3f(half - abs(off), off / half, hot_side(upper));
  }
  // Only at the chamber itself: the openings go on without an end.
  let opening = select(-1000.0, turner_opening(p), chamber_box(p) < FOUR_WALL + 9.0);
  var best = vec3f(max(-chamber_box(p), opening), 0.0, 1.0);
  if (cup_box(p, 0.0) < 0.0) { return vec3f(max(-cup_box(p, 0.0), opening), 0.0, 0.0); }
  let from_upper = gas_line(p, true);
  let from_lower = gas_line(p, false);
  let back = back_line(p);
  if (p.y < ROOM4.z + 2.0 && PIPE.y - abs(from_upper.off) > best.x) { best = vec3f(PIPE.y - abs(from_upper.off), from_upper.off / PIPE.y, hot_side(true)); }
  if (p.y > ROOM4.w && PIPE.y - abs(from_lower.off) > best.x) { best = vec3f(PIPE.y - abs(from_lower.off), from_lower.off / PIPE.y, hot_side(false)); }
  if (p.y < ROOM4.z + 2.0 && -bent_over(p, PORTS.z, 0.0) > best.x) { best = vec3f(-bent_over(p, PORTS.z, 0.0), 0.0, hot_side(false)); }
  if (p.y < ROOM4.z + 2.0 && -bent_over(p, PORTS.y, 0.0) > best.x) { best = vec3f(-bent_over(p, PORTS.y, 0.0), 0.0, 0.0); }
  let up = p.y < COMPRESSOR.y && at_compressor(p);
  let half = back_half(p);
  if (vessel_box(p) < 0.0 && bent_wall(p) > 0.0) { return vec3f(min(-vessel_box(p), bent_wall(p)) + 6.0, 0.0, 0.0); }
  if (p.y > ROOM4.w && half - abs(back.off) > best.x) { best = vec3f(half - abs(back.off), back.off / half, f32(up)); }
  return best;
}

/** How much of the compressor's or the four-way valve's gas is open to see: its grains are drawn there, under the metal. */
var<private> bare: f32 = 0.0;
/** And how much of it is liquid that it drew, which covers the gas but is no metal. */
var<private> soaked: f32 = 0.0;
/** Puts something over the gas. */
fn lay(under: vec3f, c: vec3f, a: f32) -> vec3f {
  bare *= 1.0 - a;
  soaked *= 1.0 - a;
  return mix(under, c, a);
}

struct Sheet { @builtin(position) at: vec4f, @location(0) p: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.down.y - view.across.y * view.down.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.down.y - away.y * view.down.x, away.y * view.across.x - away.x * view.across.y) / area);
}
/** The room: a wall with light from the upper left, the floor, and the shadow of the machine on it. */
@fragment fn sheet_fragment(s: Sheet) -> @location(0) vec4f {
  let p = s.p;
  let low = p.y - GROUND;
  var c = mix(vec3f(0.086, 0.141, 0.180), vec3f(0.160, 0.250, 0.310), smoothstep(-200.0, GROUND, p.y));
  c += vec3f(0.095, 0.115, 0.120) * exp(-square(length((p - vec2f(560.0, 260.0)) / vec2f(900.0, 560.0))));
  if (low > 0.0) {
    c = mix(vec3f(0.235, 0.300, 0.340), vec3f(0.090, 0.140, 0.170), smoothstep(0.0, 260.0, low));
    let q = (p - vec2f(0.5 * (CASE.x + CASE.y) + 20.0, GROUND + 10.0)) / vec2f(0.5 * (CASE.y - CASE.x) + 60.0, 26.0);
    c *= 1.0 - 0.72 * exp(-dot(q, q) * dot(q, q));
    let beside = (p - vec2f(0.5 * (TANK.x + TANK.y) + 14.0, GROUND + 8.0)) / vec2f(0.5 * (TANK.y - TANK.x) + 40.0, 20.0);
    c *= 1.0 - 0.72 * view.tank.x * exp(-dot(beside, beside) * dot(beside, beside));
  }
  c *= 1.0 - 0.35 * exp(-square(low / 5.0));
  c += (hash(s.at.xy) - 0.5) * 0.012;
  return vec4f(light_of(c), 1.0);
}

struct Part { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) @interpolate(flat) which: u32, }
fn corner(k: u32) -> vec2f { return vec2f(f32(k & 1u), f32(k >> 1u)); }
fn quad(k: u32, low: vec2f, high: vec2f, which: u32) -> Part {
  let p = mix(low, high, corner(k));
  return Part(placed(p), p, which);
}

const LIGHT = vec2f(-0.45, -0.89);
/** Bright sheet metal, the light on it falling off to the lower right. */
fn enamel(p: vec2f) -> vec3f {
  let far = clamp(dot(p - vec2f(CASE.x, CASE.z), vec2f(0.0006, 0.0006)), 0.0, 1.0);
  return mix(vec3f(1.25, 1.31, 1.34), vec3f(0.66, 0.74, 0.79), far);
}
/** How far the shadow of a thing reaches here, `d` being the distance to it, moved to where its shadow falls. */
fn shade(d: f32) -> f32 { return 1.0 - 0.5 * smoothstep(20.0, -14.0, d); }
@vertex fn casing_vertex(@builtin(vertex_index) k: u32) -> Part {
  return quad(k, vec2f(CASE.x - 2.0, CASE.z - 2.0), vec2f(CASE.y + 2.0, GROUND + 4.0), 0u);
}
/** The casing, cut open: its shell, the back wall with its slits, the shelf that parts warm and cold, its feet. */
@fragment fn casing_fragment(s: Part) -> @location(0) vec4f {
  let middle = vec2f(0.5 * (CASE.x + CASE.y), 0.5 * (CASE.z + CASE.w));
  let half = vec2f(0.5 * (CASE.y - CASE.x), 0.5 * (CASE.w - CASE.z));
  let p = s.p - middle;
  let outer = box(p, half, 26.0);
  if (outer > 0.5) {
    // Its feet.
    let q = vec2f(abs(p.x) - half.x + 150.0, s.p.y);
    let leg = max(abs(q.x) - 32.0, CASE.w - q.y - 4.0);
    let sole = box(q - vec2f(0.0, GROUND - 7.0), vec2f(41.0, 8.0), 4.0);
    var c = mix(vec3f(0.50, 0.56, 0.60), vec3f(0.20, 0.25, 0.29), smoothstep(-32.0, 32.0, q.x)) * (0.45 + 0.55 * smoothstep(CASE.w, CASE.w + 26.0, s.p.y));
    c = mix(c, vec3f(0.055, 0.080, 0.100), within(sole));
    return over(c, max(within(max(leg, s.p.y - GROUND + 8.0)), within(sole)));
  }
  let inner = box(p, half - SHELL, 14.0);
  // The back wall, warm above the shelf and cold below it.
  let down = smoothstep(CASE.z, CASE.w, s.p.y);
  let below = smoothstep(SHELF - 1.0, SHELF + 1.0, s.p.y);
  var c = mix(vec3f(0.250, 0.345, 0.405), vec3f(0.150, 0.225, 0.270), clamp(down * 0.8 + 0.25 * (p.x / half.x), 0.0, 1.0));
  c = mix(c, vec3f(0.135, 0.255, 0.355), 0.75 * below);
  // Slits that the air comes in through.
  let row = select(s.p.y - 311.0, s.p.y - 619.0, below > 0.5);
  if (abs(row) < 14.0 && s.p.x > COIL.x + 12.0 && s.p.x < COIL.y - 12.0 && (below > 0.5 || view.water < 0.5)) {
    let slit = vec2f((fract((s.p.x - COIL.x) / 50.0) - 0.5) * 50.0, abs(row) - 6.5);
    let d = box(slit, vec2f(20.0, 3.5), 3.0);
    c = mix(c, vec3f(0.045, 0.090, 0.120), within(d));
    c += 0.16 * within(abs(slit.y * sign(row) - 4.6) - 0.7) * step(abs(slit.x), 18.0);
  }
  // Shadows of what stands before it, down to the right.
  let q = s.p - vec2f(9.0, 15.0);
  let across = vec2f(0.5 * (COIL.x + COIL.y), 0.5 * (COIL.y - COIL.x) + 20.0);
  let upper = box(q - vec2f(across.x, UPPER), vec2f(across.y, select(HALF + WALL + FIN, WATER.y, view.water > 0.5)), 12.0);
  let lower = box(q - vec2f(across.x, LOWER), vec2f(across.y, HALF + WALL + FIN), 6.0);
  let round = min(min(length(q - COMPRESSOR) - HOUSING * COMPRESSOR_SCALE, min(chamber_box(q) - FOUR_WALL, vessel_box(q) - VESSEL_WALL)), box(q - VALVE, vec2f(40.0, 40.0), 8.0));
  var tubes = select(1000.0, abs(liquid_line(q)) - 30.0, q.x < COIL.x);
  if (q.x > COIL.y && straight()) {
    tubes = abs(gas_line(q, q.y < COMPRESSOR.y).off) - straight_half(q.y) - 6.0;
  } else if (q.x > COIL.y) {
    if (q.y < ROOM4.z) { tubes = min(abs(gas_line(q, true).off) - 30.0, min(bent_over(q, PORTS.y, 6.0), bent_over(q, PORTS.z, 6.0))); }
    if (q.y > ROOM4.z) { tubes = min(abs(gas_line(q, false).off), select(1000.0, abs(back_line(q).off), q.y < VESSEL.z)) - 30.0; }
  }
  c *= shade(min(min(min(upper, lower), round), tubes));
  c *= 0.62 + 0.38 * smoothstep(0.0, 26.0, -inner - 10.0 * dot(normalize(p + 0.01), LIGHT));
  // The shelf.
  let shelf = abs(s.p.y - SHELF) - 6.0;
  c = mix(c, c * 0.55, smoothstep(20.0, 0.0, s.p.y - SHELF - 6.0) * step(SHELF, s.p.y));
  c = mix(c, mix(vec3f(0.80, 0.85, 0.87), vec3f(0.27, 0.33, 0.37), smoothstep(-6.0, 5.0, s.p.y - SHELF)), within(shelf));
  // Openings of the fans, through the shell.
  let up = s.p.y < SHELF;
  let edge = select(s.p.y - CASE.w, CASE.z - s.p.y, up);
  var hole = 1000.0;
  if (edge > -52.0 && (!up || view.water < 0.5)) {
    for (var k = 0; k < 3; k++) { hole = min(hole, abs(s.p.x - FANS[k]) - 146.0); }
  }
  let shell = enamel(s.p) * (1.0 - 0.25 * smoothstep(-5.0, 0.0, inner)) + 0.10 * within(abs(outer + 2.0) - 1.0);
  c = mix(shell, c, within(inner));
  c = mix(c, vec3f(0.050, 0.095, 0.125), within(max(hole, -edge - 50.0)));
  return over(c, within(outer));
}

struct Stream { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) @interpolate(flat) which: u32, }
@vertex fn heat_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Stream {
  let deep = 26.0;
  var low = vec2f(COIL.x - 20.0, UPPER + 60.0);
  var high = vec2f(HEAT_LANE.x + 70.0, COMPRESSOR.y - 60.0);
  if (i == 0u) { low = vec2f(COIL.x - 20.0, COMPRESSOR.y + 60.0); high = vec2f(HEAT_LANE.x + 70.0, LOWER - HALF + deep); }
  if (i == 2u) {
    low = vec2f(select(0.0, PIPES.y - 60.0, gives_heat(true)), PIPES.z - 90.0);
    high = vec2f(select(PIPES.x + 20.0, OUTLET + 40.0, gives_heat(true)), PIPES.z + 90.0);
  }
  if (i == 3u) { low = vec2f(COMPRESSOR.x, COMPRESSOR.y - 40.0); high = vec2f(OUTLET + 20.0, COMPRESSOR.y + 40.0); }
  let part = quad(k, low, high, i);
  return Stream(part.at, part.p, i);
}
/** The distance to a stream's middle line and how far along it: level at `y` up to the bend, then up or down at the compressor. */
fn lane(p: vec2f, y: f32, up: f32) -> vec2f {
  let r = HEAT_LANE.y;
  let turn = vec2f(HEAT_LANE.x - r, y - up * r);
  let q = p - turn;
  if (q.x < 0.0) { return vec2f(up * q.y - r, q.x); }
  if (up * q.y < 0.0) { return vec2f(q.x - r, 1.5708 * r - up * q.y); }
  return vec2f(length(q) - r, r * atan2(q.x, up * q.y));
}
const HOT = vec3f(1.0, 0.36, 0.72);
const CURRENT = vec3f(1.0, 0.84, 0.16);
/**
 * Heat, which is no stuff: light with soft edges, as wide as it is much. It gathers along a coil that takes it in, takes up
 * what the electricity adds in the compressor, and goes off along one that gives it off.
 */
@fragment fn heat_fragment(s: Stream) -> @location(0) vec4f {
  let drive = max(view.kilowatts.y, 0.0) * HEAT_LANE.z;
  var off = 0.0; // across, 0 in the middle to 1 at the edge
  var wide = 0.0;
  var along = 0.0;
  var there = 1.0;
  var yellow = 0.0;
  if (s.which < 2u) {
    let upper = s.which == 1u;
    let hot = gives_heat(upper);
    let own = select(view.kilowatts.x, view.kilowatts.z, upper);
    let other = select(-view.kilowatts.z, view.kilowatts.x, upper);
    let into = max(other, 0.0) * HEAT_LANE.z;
    let side = select(1.0, -1.0, upper);
    // The fins' or the shell's edge that faces the compressor.
    let edge = select(LOWER - HALF - WALL + 4.0, UPPER + select(HALF + WALL + FIN, WATER.y, view.water > 0.5) - 6.0, upper);
    let all = abs(own) * HEAT_LANE.z;
    let passed = passed_at(min(s.p.x, COIL.y), select(1, 0, upper)).y * select(1.0, -1.0, hot);
    wide = select(all, clamp(clamp(passed, 0.0, 40.0) * HEAT_LANE.z, 0.0, select(all, max(all, into + drive), hot)), s.p.x < COIL.y);
    let at = lane(s.p, edge - side * 0.5 * all, side);
    // Along the coil it lies on the edge.
    let d = select(-at.x, side * (edge - s.p.y) - 0.5 * wide, s.p.x < COIL.y);
    off = abs(d) / max(0.5 * wide, 0.5);
    along = (s.p.x + max(at.y, 0.0)) * select(1.0, -1.0, hot);
    there = smoothstep(COMPRESSOR.y + side * 76.0, COMPRESSOR.y + side * 100.0, s.p.y);
    if (hot) {
      // What came as electricity runs along the outer side and turns to heat like the rest.
      let share = drive / max(into + drive, 0.1);
      yellow = smoothstep(share + 0.10, share - 0.10, 0.5 + d / max(wide, 1.0)) * smoothstep(COIL.y - 520.0, COIL.y + 20.0, s.p.x);
    }
  } else if (s.which == 2u) {
    if (view.water < 0.5) { discard; }
    // Round the pipe, half of it on each side: it leaves with the water, or comes with it.
    wide = abs(view.kilowatts.z) * HEAT_LANE.z;
    off = max(abs(s.p.y - PIPES.z) - PIPES.w - 7.0, 0.0) / max(0.5 * wide, 0.5);
    along = s.p.x;
    there = select(smoothstep(0.0, 200.0, s.p.x) * smoothstep(PIPES.x, PIPES.x - 130.0, s.p.x),
      smoothstep(PIPES.y + 20.0, PIPES.y + 150.0, s.p.x) * smoothstep(OUTLET + 24.0, OUTLET - 240.0, s.p.x), gives_heat(true));
    there *= step(PIPES.w, abs(s.p.y - PIPES.z)) * 0.8;
  } else {
    wide = max(view.kilowatts.w, 0.0) * HEAT_LANE.z;
    off = abs(s.p.y - COMPRESSOR.y) / max(0.5 * wide, 0.5);
    let beat = 0.5 + 0.5 * cos((s.p.x + 2.0 * view.run.z) * 0.12);
    let line = smoothstep(1.0 + pixel() / max(wide, 1.0), 1.0 - pixel() / max(wide, 1.0), off);
    let glow = exp(-square((abs(s.p.y - COMPRESSOR.y) - 0.5 * wide) / 9.0)) * 0.35;
    // It comes in before the pipes and goes into the housing.
    let ends = smoothstep(OUTLET + 18.0, OUTLET - 20.0, s.p.x) * step(0.3, wide) * within(HOUSING * COMPRESSOR_SCALE - length(s.p - COMPRESSOR));
    return over(mix(CURRENT, vec3f(1.0), 0.35 * beat), max(line * (0.72 + 0.28 * beat), glow) * ends);
  }
  if (wide < 0.4) { discard; }
  // Slow swells of light, no streaks: what comes is always the same.
  let swell = noise(vec2f((along - view.run.z) * 0.013, s.p.y * 0.012)) * 0.6 + 0.4 * noise(vec2f((along - 1.4 * view.run.z) * 0.031, 7.0));
  let body = select(exp(-1.1 * square(square(off))), exp(-2.4 * off * off), s.which == 2u);
  let core = exp(-3.2 * off * off);
  let hue = mix(HOT, CURRENT, yellow);
  let c = mix(hue, vec3f(1.0, 0.93, 0.95), 0.42 * core * (0.55 + 0.6 * swell));
  return over(c, there * body * (0.40 + 0.38 * swell + 0.25 * yellow) * smoothstep(0.4, 5.0, wide));
}

/** Air: short pieces of its way, each as cold as it is there. */
struct Breath { @builtin(position) at: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) hue: vec3f, @location(2) @interpolate(flat) seen: f32, }
/** The way of the air outside past the lower coil: in at the slits, between the fins, through a fan, and out along the ground. */
fn air_way(from_x: f32, far: f32, y: f32) -> vec2f {
  var fan = FANS[0];
  for (var k = 1; k < 3; k++) { if (abs(FANS[k] - from_x) < abs(fan - from_x)) { fan = FANS[k]; } }
  let narrow = fan + (from_x - fan) * 0.78;
  let x = mix(from_x, narrow, smoothstep(828.0, 880.0, y));
  let spread = clamp((y - CASE.w + 4.0) / 42.0, 0.0, 1.0);
  return vec2f(x + far * spread * spread, min(y, GROUND - 6.0));
}
@vertex fn air_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Breath {
  let upper = i >= AIRS;
  let n = f32(i % AIRS);
  let a = hash(vec2f(n, 3.1)); let b = hash(vec2f(n, 7.7)); let c = hash(vec2f(n, 13.3));
  let begin = 610.0; let end = GROUND + 6.0;
  let long = 18.0 + 26.0 * c;
  let y = begin + fract(b + view.run.y / (end - begin) * (0.85 + 0.3 * c)) * (end - begin);
  let from_x = mix(COIL.x + 14.0, COIL.y - 14.0, a);
  let far = select(1.0, -1.0, from_x < 0.5 * (COIL.x + COIL.y)) * (120.0 + 480.0 * hash(vec2f(n, 21.0)));
  var head = air_way(from_x, far, y);
  var tail = air_way(from_x, far, max(begin, y - long * select(1.0, 0.45, y > CASE.w)));
  let through = clamp((y - 665.0) / 150.0, 0.0, 1.0);
  var celsius = mix(view.outdoor, passed_at(from_x, 1).x, through);
  if (upper) {
    // The same way upside down, past the upper coil.
    let flip = 620.0 + 310.0;
    head = vec2f(head.x, flip - head.y); tail = vec2f(tail.x, flip - tail.y);
    celsius = mix(view.indoor, passed_at(from_x, 0).x, through);
  }
  let d = head - tail;
  let size = max(length(d), 0.01);
  let way = d / size;
  let q = corner(k);
  let wide = 3.6;
  let at = tail + way * q.x * size + vec2f(-way.y, way.x) * (q.y - 0.5) * wide;
  let seen = smoothstep(begin, begin + 40.0, y) * smoothstep(end, end - 26.0, y) * 0.85 * select(1.0, 1.0 - view.water, upper);
  var out = Breath(placed(at), vec2f(q.x, q.y - 0.5), mix(heat_colour(celsius) * 1.25, vec3f(1.2), 0.28), seen);
  if (seen <= 0.0) { out.at = vec4f(2.0, 2.0, 0.0, 1.0); }
  return out;
}
@fragment fn air_fragment(s: Breath) -> @location(0) vec4f {
  return over(s.hue, s.seen * s.q.x * s.q.x * (1.0 - 1.4 * abs(s.q.y)));
}

@vertex fn fan_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Part {
  let upper = i > 2u;
  if (upper && view.water > 0.5) { return Part(vec4f(2.0, 2.0, 0.0, 1.0), vec2f(0.0), 0u); }
  let at = vec2f(FANS[i % 3u], select(CASE.w - 27.0, CASE.z + 27.0, upper));
  var part = quad(k, at - vec2f(152.0, 29.0), at + vec2f(152.0, 29.0), i);
  part.p -= at;
  return part;
}
/** A fan seen from its side: two blades that turn, their hub and their ring. */
@fragment fn fan_fragment(s: Part) -> @location(0) vec4f {
  let p = s.p;
  let turn = ROUND * view.fans + f32(s.which);
  var c = vec3f(0.0);
  var a = 0.0;
  for (var k = 0; k < 3; k++) {
    let angle = turn + f32(k) * ROUND / 3.0;
    let reach = 128.0 * cos(angle);
    let front = sin(angle) > 0.0;
    let t = p.x / select(min(reach, -1.0), max(reach, 1.0), reach > 0.0);
    let thick = 3.0 + 5.0 * abs(sin(angle)) * smoothstep(0.0, 0.5, t);
    let blade = max(abs(p.y + 5.0 * t * sin(angle)) - thick, max(t - 1.0, -t) * abs(reach));
    let lit = select(0.55, 1.15, front) * (0.75 + 0.35 * smoothstep(thick, -thick, p.y));
    c = mix(c, vec3f(0.86, 0.91, 0.94) * lit, within(blade));
    a = max(a, within(blade));
  }
  let hub = box(p, vec2f(19.0, 16.0), 6.0);
  c = mix(c, metal(vec3f(0.44, 0.50, 0.54), hub, vec2f(sign(p.x), 0.0), 16.0, p), within(hub));
  a = max(a, within(hub));
  let ring = box(vec2f(abs(p.x) - 146.0, p.y), vec2f(4.5, 28.0), 2.0);
  c = mix(c, vec3f(0.47, 0.54, 0.58) * select(0.65, 1.1, p.x < 0.0), within(ring));
  a = max(a, within(ring));
  return over(c, a);
}

fn water_of(celsius: f32) -> vec3f { return heat_colour(celsius) * 0.94; }
/** Streaks that run with the water, which has come so far. */
fn water_light(along: f32, across: f32, seed: f32, come: f32) -> f32 {
  let row = floor(across / 4.5);
  let r = hash(vec2f(row, seed));
  let long = 90.0 + 120.0 * r;
  let at = (along - come * (0.8 + 0.4 * hash(vec2f(row, seed + 5.0)))) / long + 7.0 * r;
  let some = step(0.45, hash(vec2f(floor(at), row + seed)));
  let t = fract(at);
  let y = (fract(across / 4.5) - 0.5) * 4.5;
  return some * smoothstep(0.35, 0.8, t) * smoothstep(1.0, 0.94, t) * exp(-square(y / 0.9));
}
/** A water pipe cut open. */
fn water_pipe(p: vec2f, line: Line, celsius: f32, come: f32) -> vec4f {
  let d = line.off;
  let outer = abs(d) - PIPES.w - 7.0;
  var c = metal(vec3f(0.42, 0.48, 0.52), outer, line.n * sign(d), 6.0, p.yx);
  let t = d / PIPES.w;
  var stuff = water_of(celsius) * (1.0 - 0.38 * t * t * t * t) + 0.12 * exp(-square((t * dot(line.n, LIGHT) - 0.5) / 0.2));
  stuff += 0.55 * water_light(line.along, d + 40.0, 3.0, come);
  c = mix(c, stuff, within(abs(d) - PIPES.w));
  c *= 1.0 - 0.45 * within(abs(abs(d) - PIPES.w) - 0.9);
  return vec4f(c, within(outer));
}
@vertex fn water_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Part {
  if (view.water < 0.5) { return Part(vec4f(2.0, 2.0, 0.0, 1.0), vec2f(0.0), 0u); }
  let high = vec2f(select(OUTLET, PIPES.x + 26.0, i == 0u), UPPER - WATER.x + 8.0);
  // The tank's pipes come as far as the pump and the outlet.
  let left = select(20.0, PUMP - 37.0, view.tank.x > 0.5);
  return quad(k, vec2f(select(PIPES.y - 26.0, left, i == 0u), PIPES.z - 44.0), high, i);
}
/** The water's two pipes, cut open, and the pump in the first. */
@fragment fn water_fragment(s: Part) -> @location(0) vec4f {
  let first = s.which == 0u;
  let bend = 26.0;
  let x = select(PIPES.y, PIPES.x, first);
  // Level to the bend, then up or down between the pipe and the shell.
  let side = select(1.0, -1.0, first);
  let q = vec2f((s.p.x - x) * side - bend, bend - (s.p.y - PIPES.z));
  var d = 0.0; var along = 0.0; var n = vec2f(0.0, -1.0);
  if (q.x > 0.0) { d = q.y - bend; along = q.x; n = vec2f(0.0, -1.0); }
  else if (q.y < 0.0) { d = -q.x - bend; along = q.y - 1.5708 * bend; n = vec2f(-side, 0.0); }
  else { d = length(q) - bend; along = -bend * atan2(-q.x, q.y); n = vec2f(q.x * side, -q.y) / max(length(q), 0.1); }
  let celsius = select(view.passed[0].x, view.passed[i32(PIECES) - 1].z, first);
  let pipe = water_pipe(s.p, Line(n, d, along * side), celsius, view.run.x);
  var c = pipe.rgb;
  var a = pipe.a;
  if (first) {
    let p = s.p - vec2f(PUMP, PIPES.z);
    let r = length(p);
    let body = r - 37.0;
    if (body < 1.0) {
      c = mix(c, metal(vec3f(0.52, 0.58, 0.62), body, p / max(r, 0.1), 9.0, p * 3.0), within(body));
      let room = r - 28.0;
      var wheel = water_of(celsius) * (0.62 + 0.25 * r / 28.0);
      let angle = atan2(p.y, p.x) - ROUND * view.run.w - 1.1 * log(max(r, 3.0) / 8.0);
      let step_of = ROUND / 6.0;
      let blade = abs((fract(angle / step_of) - 0.5) * step_of * r) - 2.4;
      wheel = mix(wheel, vec3f(0.92, 0.95, 0.96), within(max(blade, r - 25.0)));
      wheel = mix(wheel, metal(vec3f(0.60, 0.65, 0.69), r - 8.0, p / max(r, 0.1), 5.0, p * 4.0), within(r - 8.0));
      c = mix(c, wheel, within(room));
      c *= 1.0 - 0.45 * within(abs(room) - 0.9);
      a = max(a, within(body));
    }
  }
  return over(c, a);
}

/** A pipe that comes along the arm `a` of a corner and goes off along the arm `b`, both pointing away from it. */
fn elbow(p: vec2f, corner: vec2f, a: vec2f, b: vec2f, from_start: f32) -> Line {
  return bend_of(p, corner, a, b, from_start, 26.0);
}
fn bend_of(p: vec2f, corner: vec2f, a: vec2f, b: vec2f, from_start: f32, r: f32) -> Line {
  let q = vec2f(dot(p - corner, a), dot(p - corner, b));
  if (q.x > r) { return Line(b, q.y, from_start + r - q.x); }
  if (q.y > r) { return Line(a, q.x, from_start + 0.5708 * r + q.y); }
  let w = r - q;
  let away = max(length(w), 0.01);
  return Line((w.x * a + w.y * b) / away, r - away, from_start + r * atan2(w.x, w.y));
}
const LEFT = vec2f(-1.0, 0.0);
const RIGHT = vec2f(1.0, 0.0);
const RISES = vec2f(0.0, -1.0);
const FALLS = vec2f(0.0, 1.0);
/** Units that a cell of the tank's water is wide. */
const TANK_CELL = (TANK.y - TANK.x) / f32(TANK_CELLS.x);
fn tank_cell(p: vec2i) -> f32 {
  let q = clamp(p, vec2i(0), TANK_CELLS - 1);
  return tank_water[q.y * TANK_CELLS.x + q.x];
}
fn tank_at(p: vec2f) -> f32 {
  let q = (p - TANK.xz) / TANK_CELL - 0.5;
  let base = vec2i(floor(q));
  let t = q - floor(q);
  return mix(mix(tank_cell(base), tank_cell(base + vec2i(1, 0)), t.x),
    mix(tank_cell(base + vec2i(0, 1)), tank_cell(base + vec2i(1, 1)), t.x), t.y);
}
/** Of what the tank told, after its rows. */
fn tank_tells(k: i32) -> f32 { return tank_told[TANK_CELLS.y + k]; }
/** The coil in the tank, over what is behind it: its turns' far halves lie in the water, the near ones are cut away. */
fn coil_in(p: vec2f, behind: vec3f) -> vec3f {
  let half = TURNS_AT.w;
  let top = TANK_LOW - (TURNS_OF - 1.0) * TURNS_AT.z;
  let s = clamp((TURNS_AT.y - p.x) / (TURNS_AT.y - TURNS_AT.x), 0.0, 1.0);
  var c = behind;
  // Each goes from its right cut down to the next one's left, the last one out through the wall.
  let k = clamp(round((p.y - top) / TURNS_AT.z - s), 0.0, TURNS_OF - 2.0);
  var off = p.y - top - (k + s) * TURNS_AT.z;
  var celsius = mix(tank_tells(6 + 2 * i32(k)), tank_tells(7 + 2 * i32(k)), s);
  var far = max(abs(off) - half, max(p.x - TURNS_AT.y, TURNS_AT.x - p.x));
  c = mix(c, coil_tube(off / half, celsius), 0.6 * within(far));
  off = p.y - TANK_LOW;
  far = max(abs(off) - half, p.x - TURNS_AT.y);
  c = mix(c, coil_tube(off / half, tank_tells(0)), select(0.6, 1.0, p.x < TURNS_AT.x) * within(far));
  // What the machine sends comes down to the first turn.
  let line = bend_of(p, vec2f(TANK_SLOTS, top), RISES, RIGHT, 0.0, 12.0);
  let comes = max(abs(line.off) - half, max(p.x - TURNS_AT.x, p.y - top - half));
  c = mix(c, coil_tube(line.off / half, tank_tells(2)), within(comes));
  let turn = clamp(round((p.y - top) / TURNS_AT.z), 0.0, TURNS_OF - 1.0);
  let right = p.x > 0.5 * (TURNS_AT.x + TURNS_AT.y);
  let q = p - vec2f(select(TURNS_AT.x, TURNS_AT.y, right), top + turn * TURNS_AT.z);
  let r = length(q);
  c *= 1.0 - 0.35 * smoothstep(half + 5.0, half, r);
  c = mix(c, metal(vec3f(0.72, 0.78, 0.82), r - half - 1.0, q / max(r, 0.1), 3.0, p), within(r - half - 1.0));
  return mix(c, water_of(tank_tells(5 + 2 * i32(turn) + i32(right))) * 1.08, within(r - half + 1.6));
}
/** A tube of the coil from outside, as warm as its stream; `t` is -1 to 1 across it. */
fn coil_tube(t: f32, celsius: f32) -> vec3f {
  let round_it = sqrt(max(0.0, 1.0 - t * t));
  return mix(vec3f(0.66, 0.72, 0.76), water_of(celsius), 0.6) * (0.5 + 0.55 * round_it) + 0.18 * exp(-square((t + 0.4) / 0.22));
}
/** The tank cut open: its wall, its water as warm as it is, and the slotted pipe that lets the machine's water in. */
fn tank_body(p: vec2f) -> vec4f {
  let half = 0.5 * vec2f(TANK.y - TANK.x, TANK.w - TANK.z);
  let q = p - 0.5 * (TANK.xz + TANK.yw);
  let inner = box(q, half, 9.0);
  let outer = box(q, half + TANK_WALL, 24.0);
  let leg = box(vec2f(abs(q.x) - half.x + 34.0, p.y - 0.5 * (TANK.w + GROUND)), vec2f(11.0, 0.5 * (GROUND - TANK.w)), 3.0);
  if (min(outer, leg) > 1.0) { return vec4f(0.0); }
  let e = 0.5;
  let n = normalize(vec2f(box(q + vec2f(e, 0.0), half, 9.0) - inner, box(q + vec2f(0.0, e), half, 9.0) - inner) + 1e-5);
  // Its coat keeps the heat in, a thin steel wall holds the water.
  var c = mix(vec3f(0.50, 0.56, 0.60), vec3f(0.20, 0.25, 0.29), smoothstep(-11.0, 11.0, abs(q.x) - half.x + 34.0)) * 0.7;
  let coat = metal(vec3f(0.62, 0.69, 0.73), outer, n, 7.0, p);
  c = mix(c, coat, within(outer));
  c = mix(c, vec3f(0.30, 0.36, 0.40), within(inner - 4.0));
  // Openings on both sides.
  let side = select(TANK_LOW, TANK_HIGH, q.y < 0.0);
  let hole = max(abs(p.y - side) - PIPES.w, -outer - TANK_WALL - 2.0);
  let coiled = view.tank.w > 0.5;
  let left_top = q.x < 0.0 && (q.y < 0.0 || coiled);
  let open = select(inner, min(inner, max(hole, outer)), !left_top);
  let within_water = clamp(p, TANK.xz + 1.0, TANK.yw - 1.0);
  let celsius = tank_at(within_water);
  // The light of the upper left on every step in its temperature, as warm and cold water bend light.
  let step_x = tank_at(within_water + vec2f(3.0, 0.0)) - tank_at(within_water - vec2f(3.0, 0.0));
  let step_y = tank_at(within_water + vec2f(0.0, 3.0)) - tank_at(within_water - vec2f(0.0, 3.0));
  let t = q.x / half.x;
  var stuff = water_of(celsius) * (1.0 - 0.24 * t * t * t * t);
  stuff *= 1.0 + clamp(0.12 * dot(vec2f(step_x, step_y), LIGHT), -0.14, 0.14);
  stuff += 0.06 * exp(-square((t + 0.62) / 0.10)) + 0.04 * exp(-square((t - 0.80) / 0.05));
  stuff *= 0.80 + 0.20 * smoothstep(0.0, 12.0, -inner);
  if (coiled) {
    c = mix(c, stuff, within(open));
    c *= 1.0 - 0.5 * within(abs(open) - 1.0);
    if (inner < 1.0 || (q.x < 0.0 && abs(p.y - TANK_LOW) < 14.0)) { c = coil_in(p, c); }
    return vec4f(c, max(within(outer), within(leg)));
  }
  // The slotted pipe: down to the row where it lets the water out it is as warm as what the machine sends.
  let x = p.x - TANK_SLOTS;
  let row = TANK.z + (tank_tells(3) + TANK_OPENS) * TANK_CELL;
  let tube = max(abs(x) - 10.0, p.y - TANK_LOW + 40.0);
  let slot = box(vec2f(x, (fract(p.y / 15.0) - 0.5) * 15.0), vec2f(6.0, 2.6), 2.0);
  let sends = smoothstep(row + 14.0, row + 2.0, p.y);
  let lets = exp(-square((p.y - row) / 16.0));
  let sent = water_of(tank_tells(2));
  var pipe = vec3f(0.66, 0.72, 0.76) * (0.62 + 0.5 * sqrt(max(0.0, 1.0 - x * x / 100.0)) - 0.03 * x);
  pipe = mix(pipe, mix(stuff * 0.62, sent, sends), within(slot));
  pipe = mix(pipe, sent * 1.12, 0.75 * lets * within(abs(x) - 8.0));
  stuff = mix(stuff, stuff * 0.72, smoothstep(6.0, 0.0, tube) * step(0.0, tube));
  stuff = mix(stuff, pipe, within(tube));
  c = mix(c, stuff, within(open));
  c *= 1.0 - 0.5 * within(abs(open) - 1.0);
  return vec4f(c, max(within(outer), within(leg)));
}
/** The tap, its water and the basin that this falls into. */
fn tap_at(p: vec2f, celsius: f32) -> vec4f {
  let q = p - TAP.xy;
  let brass = vec3f(0.86, 0.66, 0.34);
  var all = vec4f(0.0);
  let floor_of = TAP.z + 52.0;
  let bowl = box(p - vec2f(TAP.x, TAP.z + 20.0), vec2f(39.0, 34.0), 20.0);
  let above = TAP.z - 4.0 - p.y;
  let drain = max(abs(p.x - TAP.x - 29.0) - 5.0, max(TAP.z + 40.0 - p.y, p.y - GROUND));
  all = laid(all, vec4f(metal(vec3f(0.55, 0.61, 0.65), drain, vec2f(sign(p.x - TAP.x - 29.0), 0.0), 5.0, p), within(drain)));
  let room = box(p - vec2f(TAP.x, TAP.z + 12.0), vec2f(32.0, 34.0), 16.0);
  if (view.tank.y > 0.5) {
    let fallen = p.y - TAP.y - 46.0;
    let thick = 9.5 - 0.016 * fallen + 1.2 * noise(vec2f(p.x * 0.05, (p.y - 3.0 * view.tank.z) * 0.05));
    let jet = max(abs(q.x) - thick, -fallen);
    let glint = 0.35 * noise(vec2f(p.x * 0.5, (p.y - 3.0 * view.tank.z) * 0.035));
    all = laid(all, vec4f(water_of(celsius) * (0.86 + glint) + 0.2 * exp(-square((q.x + 3.0) / 2.0)), within(max(jet, p.y - floor_of + 22.0))));
  }
  let wall = max(max(bowl, -room), above);
  if (above < 0.0 && view.tank.y > 0.5) {
    let level = TAP.z + 24.0 + 2.0 * (noise(vec2f(p.x * 0.11, view.tank.z * 0.02)) - 0.5);
    all = laid(all, vec4f(water_of(celsius) * 0.9, within(max(room, level - p.y))));
  }
  all = laid(all, vec4f(metal(vec3f(0.80, 0.85, 0.88), max(bowl, above), vec2f(sign(q.x), 0.0), 7.0, p), within(wall)));
  let spout = max(abs(q.x) - 13.0, abs(q.y - 30.0) - 16.0);
  all = laid(all, vec4f(metal(brass * 0.8, spout, vec2f(sign(q.x), 0.0), 9.0, p), within(spout)));
  let body = box(q, vec2f(25.0, 19.0), 7.0);
  all = laid(all, vec4f(metal(brass, body, normalize(q + 0.01), 9.0, p), within(body)));
  // Its lever lies along the pipe while it is open.
  let lever = box(q, select(vec2f(34.0, 6.5), vec2f(6.5, 34.0), view.tank.y > 0.5), 6.0);
  all = laid(all, vec4f(vec3f(0.0), 0.35 * within(lever - 3.0)));
  all = laid(all, vec4f(vec3f(0.80, 0.20, 0.17) * (1.1 - 0.012 * (q.x + q.y)), within(lever)));
  return all;
}
@vertex fn tank_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Part {
  if (i == 0u) { return quad(k, vec2f(TANK_DOWN - 40.0, TANK_OVER - 30.0), vec2f(OUTLET, PIPES.z + 40.0), i); }
  return quad(k, vec2f(OUTLET, TANK_OVER - 30.0), vec2f(TAP.x + 50.0, GROUND + 2.0), i);
}
/** The tank with its pipes: from its bottom up, over the machine's roof and in; from the machine down into it; to the tap, and the cold water's. */
@fragment fn tank_fragment(s: Part) -> @location(0) vec4f {
  let p = s.p;
  let r = 26.0;
  let up = TANK_LOW - TANK_OVER - 0.4292 * r;
  let over_it = up + TANK_RISER - TANK_DOWN - 0.4292 * r;
  let bottom = view.indoor;
  if (s.which == 0u) {
    let roof = 0.5 * (TANK_OVER + PIPES.z);
    let turns = p.x < TANK_DOWN + 100.0;
    if ((p.y > roof && (!turns || p.x > PUMP - 30.0))) { discard; }
    var line = elbow(p, vec2f(TANK_DOWN, TANK_OVER), RIGHT, FALLS, over_it);
    if (p.y > roof) { line = elbow(p, vec2f(TANK_DOWN, PIPES.z), RISES, RIGHT, over_it + PIPES.z - TANK_OVER - 0.4292 * r); }
    let c = water_pipe(p, line, bottom, view.run.x);
    return over(c.rgb, c.a);
  }
  var all = vec4f(0.0);
  if (p.x < TANK.x) {
    let line = select_line(p.y < 400.0, elbow(p, vec2f(TANK_RISER, TANK_OVER), FALLS, LEFT, up), elbow(p, vec2f(TANK_RISER, TANK_LOW), RIGHT, RISES, 0.0));
    all = water_pipe(p, line, bottom, view.run.x);
  }
  if (p.y < TANK.z) {
    // It goes on from the outlet's pipe, and before the other one.
    let sent = water_pipe(p, elbow(p, vec2f(TANK_SLOTS, PIPES.z), LEFT, FALLS, TANK_SLOTS - PIPES.y - 2.0 * r), view.passed[0].x, view.run.x);
    all = laid(all, vec4f(vec3f(0.0), 0.35 * smoothstep(34.0, 20.0, abs(p.y - PIPES.z - 5.0)) * all.a * (1.0 - sent.a)));
    all = laid(all, sent);
  }
  if (p.x > TANK.y) {
    let warmest = tank_tells(1);
    if (p.y < TAP.y) { all = water_pipe(p, elbow(p, vec2f(TAP.x, TANK_HIGH), LEFT, FALLS, 0.0), warmest, view.tank.z); }
    if (p.y > TAP.z + 100.0) { all = water_pipe(p, elbow(p, vec2f(TAP.x, TANK_LOW), FALLS, LEFT, 0.0), TANK_COLD, view.tank.z); }
    all = laid(all, tap_at(p, warmest));
  }
  all = laid(all, tank_body(p));
  return over(all.rgb, all.a);
}
fn select_line(first: bool, a: Line, b: Line) -> Line { if (first) { return a; } return b; }

@vertex fn pipe_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Part {
  return quad(k, vec2f(select(COIL.y - 4.0, VALVE.x - 50.0, i == 0u), UPPER - 50.0), vec2f(select(PORTS.z + 50.0, COIL.x + 4.0, i == 0u), LOWER + 50.0), i);
}
/** A pipe cut open: its wall and what is in it. */
fn tube(p: vec2f, line: Line, half: f32, celsius: f32, stuff: vec3f) -> vec4f { return tube_of(p, line, half, 8.0, celsius, stuff); }
fn tube_of(p: vec2f, line: Line, half: f32, wall: f32, celsius: f32, stuff: vec3f) -> vec4f {
  let away = abs(line.off);
  // So thin that it is as warm as what streams inside.
  var c = warmed(metal(COPPER, away - half - wall, line.n * sign(line.off), wall - 1.0, p.yx), celsius);
  let t = line.off / half;
  c = mix(c, in_pipe(stuff, t, dot(line.n, vec2f(-0.6, -0.8)) * t), within(away - half));
  c *= 1.0 - 0.55 * within(abs(away - half) - 1.1);
  return vec4f(c, within(away - half - wall));
}
fn piped_stuff(celsius: f32, squeezed: f32, fill: f32) -> vec3f { return mix(gas_of(celsius, squeezed), liquid_of(celsius, squeezed), fill); }
/** What stands at the pool's ends runs on into the pipe that feeds it, and over the lip into the one to the compressor. */
fn with_pool(stuff: vec3f, p: vec2f, celsius: f32, left: bool) -> vec3f {
  let end = pool_depth(vec2f(select(COIL.y - 3.0, COIL.x + 3.0, left), p.y)).x;
  let near = select(smoothstep(COIL.y + 90.0, COIL.y + 10.0, p.x), smoothstep(VALVE.x + 20.0, COIL.x - 8.0, p.x), left);
  let c = mix(stuff, mix(gas_of(celsius, 0.0), liquid_of(celsius, 0.0), within(-end)), near);
  return mix(c, vec3f(0.85, 0.95, 1.0), 0.6 * near * within(abs(end) - 1.2));
}
fn laid(under: vec4f, c: vec4f) -> vec4f { return vec4f(mix(under.rgb, c.rgb, c.a), max(under.a, c.a)); }
/**
 * The vessel that catches the liquid, cut open: what the model has stands at its bottom. The gas is drawn off through
 * the bent pipe's open end near its roof, and a little liquid through the hole below in its bend.
 */
fn separator_at(p: vec2f, line: Line) -> vec4f {
  let room = vessel_box(p);
  let outer = room - VESSEL_WALL;
  if (outer > 6.0) { return vec4f(0.0); }
  let e = 0.5;
  let n = normalize(vec2f(vessel_box(p + vec2f(e, 0.0)) - room, vessel_box(p + vec2f(0.0, e)) - room) + 1e-5);
  var c = warmed(metal(STEEL * 1.05, outer, n, 6.0, p), view.suction);
  var a = within(outer);
  var hole = 1000.0;
  for (var k = 0; k < 2; k++) {
    // Rings that hold both pipes in its roof.
    let x = select(PORTS.x, PORTS.y, k == 1);
    let half = select(PIPE.w, PIPE.y, k == 1);
    let ring = box(p - vec2f(x, VESSEL.z - VESSEL_WALL - 2.0), vec2f(half + 10.0, 5.0), 2.0);
    c = mix(c, metal(STEEL * 1.25, ring, vec2f(0.0, -1.0), 3.0, p), within(ring));
    a = max(a, within(ring));
    hole = min(hole, max(abs(p.x - x) - half, p.y - VESSEL.z - 32.0)); // deep enough to draw no edge where they join
  }
  let open = min(room, hole);
  let gas = gas_of(view.suction, 0.0) * (0.80 + 0.20 * smoothstep(0.0, 16.0, -open));
  var stuff = gas;
  // Its surface shakes where liquid falls in.
  let shakes = view.separator.z * (3.4 * (noise(vec2f(p.x * 0.06 - view.run.y * 0.021, view.run.y * 0.013)) - 0.5)
    + 2.0 * (noise(vec2f(p.x * 0.13 + view.run.y * 0.03, 5.0 + view.run.y * 0.019)) - 0.5));
  let level = view.separator.x * (VESSEL.w - VESSEL.z);
  let surface = VESSEL.w - level - shakes * min(1.0, level / 8.0);
  let depth = p.y - surface;
  let pooled = within(-depth) * smoothstep(0.0, 1.0, level);
  let liquid = liquid_of(view.suction, 0.0);
  stuff = mix(stuff, liquid * (0.96 - 0.30 * smoothstep(0.0, 90.0, depth)) + 0.12 * exp(-max(depth, 0.0) / 6.0), pooled);
  stuff = mix(stuff, vec3f(0.85, 0.95, 1.0), 0.75 * within(abs(depth) - 1.0) * smoothstep(0.0, 1.0, level));
  c = mix(c, stuff, within(open));
  c *= 1.0 - 0.55 * within(abs(open) - 1.0);
  // The bent pipe, open above, with its small hole below.
  let wall = bent_wall(p);
  let half = PIPE.w;
  let t = line.off / half;
  let right = p.x > 0.5 * (PORTS.x + BENT.x);
  let bore = select(abs(line.off) - half, max(abs(line.off) - half, BENT.y - 1.0 - p.y), right);
  var tube = warmed(metal(COPPER, wall, line.n * sign(line.off), 3.0, p.yx), view.suction);
  tube = mix(tube, in_pipe(mix(gas, liquid, view.separator.y), t, dot(line.n, vec2f(-0.6, -0.8)) * t), within(bore));
  let there = within(wall) * within(room - 1.0);
  c = mix(c * (1.0 - 0.35 * smoothstep(5.0, 0.0, wall) * (1.0 - there) * within(room)), tube, there);
  let bend = vec2f(0.5 * (PORTS.x + BENT.x), BENT.z + 0.5 * (BENT.x - PORTS.x) + half + 1.5);
  let small = length((p - bend) * vec2f(1.0, 0.7)) - 2.4;
  c = mix(c, mix(gas, liquid * 1.1, smoothstep(0.0, 0.03, view.separator.x)), within(small));
  // What comes in by it, a thread that the gas takes along and that boils away.
  let up = bend.y - 2.0 - p.y;
  let thread = within(abs(p.x - bend.x + 0.012 * up * up) - max(0.0, 1.8 - 0.05 * up)) * step(0.0, up) * step(up, 30.0);
  c = mix(c, liquid * 1.25, 0.8 * thread * smoothstep(0.0, 0.03, view.separator.x) * f32(view.kilowatts.y > 0.0));
  return vec4f(c, a);
}
@fragment fn pipe_fragment(s: Part) -> @location(0) vec4f {
  let p = s.p;
  if (s.which == 0u) {
    let upper = p.y < VALVE.y;
    let middle = p - vec2f(VALVE.x + 400.0, MIDDLE);
    let round = vec2f(400.0, LOWER - MIDDLE);
    let d = box(middle, round, PIPE.z);
    // Which way out of the bend is, for its light.
    let e = 0.5;
    let n = normalize(vec2f(box(middle + vec2f(e, 0.0), round, PIPE.z) - d, box(middle + vec2f(0.0, e), round, PIPE.z) - d) + 1e-5);
    let celsius = liquid_celsius(p.y);
    var stuff = piped_stuff(celsius, hot_side(upper), select(view.fill.z, view.fill.y, upper));
    stuff = mix(stuff, with_pool(stuff, p, celsius, true), pooled(upper));
    let c = tube(p, Line(n, d, 0.0), select(PIPE.y, PIPE.x, upper), celsius, stuff);
    return over(c.rgb, c.a);
  }
  var all = vec4f(0.0);
  if (p.y > ROOM4.w && !straight()) {
    // Down to the separator, and from there to the compressor and out of it.
    let line = back_line(p);
    let up = p.y < COMPRESSOR.y && at_compressor(p);
    let celsius = select(view.suction, view.discharge, up);
    if (p.y < VESSEL.z - 1.0) {
      let fill = select(select(cold_fill(), view.separator.y, at_compressor(p)), 0.0, up);
      all = laid(all, tube(p, line, back_half(p), celsius, piped_stuff(celsius, f32(up), fill)));
    }
    all = laid(all, separator_at(p, line));
  }
  let upper = p.y < select(ROOM4.z, COMPRESSOR.y, straight());
  let line = gas_line(p, upper);
  let celsius = piped_at(upper, line.along);
  var stuff = piped_stuff(celsius, hot_side(upper), select(view.fill.w, view.fill.x, upper));
  stuff = mix(stuff, with_pool(stuff, p, celsius, false), pooled(upper));
  all = laid(all, tube(p, line, select(PIPE.y, straight_half(p.y), straight()), celsius, stuff));
  if (upper && !straight()) {
    for (var k = 0; k < 2; k++) {
      let back = k == 0;
      let x = select(PORTS.z, PORTS.y, back);
      let edge = bent_over(p, x, 0.0);
      let own = select(piped_at(false, GAS_PIPES.y), view.suction, back);
      let inside = piped_stuff(own, select(hot_side(false), 0.0, back), select(view.fill.w, cold_fill(), back));
      let off = (p.x - x) / PIPE.y;
      var c = warmed(metal(COPPER, edge - 8.0, normalize(vec2f(off, -0.6)), 7.0, p.yx), own);
      // It comes towards the eye: lit where it bends over.
      c = mix(c, in_pipe(inside, off, -0.6 * off) + 0.10 * exp(-square((p.y - BENDS - 9.0) / 6.0)), within(edge));
      c *= 1.0 - 0.55 * within(abs(edge) - 1.1);
      all = laid(all, vec4f(c, within(edge - 8.0)));
    }
  }
  return over(all.rgb, all.a);
}

// ---------------------------------------------------------------- gas injection

/** From the main pipe to the branch's valve, and from there into the double pipe. */
fn feed_line(p: vec2f) -> Line {
  if (p.y < BRANCH.z) { return bend_of(p, BRANCH.yx, RIGHT, FALLS, 0.0, 9.0); }
  return bend_of(p, vec2f(BRANCH.y, JACKET.y - 9.0), RISES, RIGHT, 0.0, 9.0);
}
/** From the double pipe to the compressor. */
fn port_line(p: vec2f) -> Line { return bend_of(p, vec2f(BRANCH_DOWN, BRANCH.w), LEFT, FALLS, 0.0, 14.0); }
/** From the middle of the double pipe: below 0 in the branch's channel round the main pipe. */
fn jacket_channel(p: vec2f) -> f32 {
  let out = abs(p.x - VALVE.x);
  return max(max(out - JACKET.w, JACKET.z + THIN.z - out), max(JACKET.x - p.y, p.y - JACKET.y));
}
fn from_line(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let way = b - a;
  return length(p - a - way * clamp(dot(p - a, way) / dot(way, way), 0.0, 1.0));
}
/** In the compressor's own measure: from the pipe round in the housing and through the chamber's wall, or behind a scroll's plate. */
fn port_channel(p: vec2f) -> f32 {
  if (view.kind > 0.5) { return from_line(p, PORT_FROM, PLATE_PORTS.xy) - PORT_ROUND.z; }
  let end = vec2f(cos(PORT_ROUND.y), sin(PORT_ROUND.y));
  let angle = atan2(p.y, p.x);
  let start = vec2f(-sqrt(square(PORT_ROUND.x) - square(PORT_ENTERS)), PORT_ENTERS);
  let ring = select(1000.0, abs(length(p) - PORT_ROUND.x), angle > atan2(start.y, start.x) && angle < PORT_ROUND.y);
  let way = min(min(ring, from_line(p, vec2f(PORT_FROM.x, PORT_ENTERS), start)), min(from_line(p, PORT_FROM - vec2f(0.0, 12.0), vec2f(PORT_FROM.x, PORT_ENTERS)), from_line(p, PORT_ROUND.x * end, (CHAMBER - 2.0) * end)));
  // It ends at the wall that the piston rolls on.
  return max(way - PORT_ROUND.z, CHAMBER - length(p));
}
/** How deep a place lies in the branch. */
fn branch_depth(p: vec2f) -> f32 {
  let from_middle = (p - COMPRESSOR) / COMPRESSOR_SCALE;
  if (length(from_middle) < HOUSING) { return -port_channel(from_middle) * COMPRESSOR_SCALE; }
  if (p.x > VALVE.x + JACKET.w) { return THIN.x - abs(port_line(p).off); }
  return max(-jacket_channel(p), select(-1.0, THIN.y - abs(feed_line(p).off), p.x < VALVE.x - JACKET.z));
}
@vertex fn branch_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Part {
  if (!injected()) { return Part(vec4f(2.0, 2.0, 0.0, 1.0), vec2f(0.0), 0u); }
  if (i == 0u) { return quad(k, vec2f(VALVE.x + JACKET.w, BRANCH.w - 16.0), vec2f(BRANCH_DOWN + 16.0, COMPRESSOR.y - 40.0), i); }
  return quad(k, vec2f(BRANCH.y - 14.0, BRANCH.x - 16.0), vec2f(VALVE.x + JACKET.w + 14.0, JACKET.y + 14.0), i);
}
/** The pipe with the branch's gas to the compressor; and where that comes from: the small valve and the double pipe. */
@fragment fn branch_fragment(s: Part) -> @location(0) vec4f {
  let p = s.p;
  let boils = view.branch.z;
  if (s.which == 0u) {
    let c = tube_of(p, port_line(p), THIN.x, THIN.z, view.branch.w, middle_gas(view.branch.w));
    return over(c.rgb, c.a);
  }
  var all = vec4f(0.0);
  let liquid = liquid_of(view.at_valve.x, 1.0);
  let froth = mix(middle_gas(boils), middle_colour(boils) * vec3f(0.84, 0.78, 0.82), 0.75);
  if (p.x < VALVE.x - JACKET.z) {
    let above = p.y < BRANCH.z;
    all = tube_of(p, feed_line(p), THIN.y, THIN.z, select(boils, view.at_valve.x, above), select(froth, liquid, above));
    // Its opening in the main pipe.
    all.a *= within(p.x - VALVE.x + PIPE.x - 1.0 - 100.0 * step(BRANCH.x + 20.0, p.y));
  }
  let q = p - vec2f(VALVE.x, 0.5 * (JACKET.x + JACKET.y));
  let half = vec2f(JACKET.w + 5.0, 0.5 * (JACKET.y - JACKET.x) + 5.0);
  let outer = box(q, half, 8.0);
  if (outer < 1.0) {
    let edge = select(vec2f(0.0, sign(q.y)), vec2f(sign(q.x), 0.0), half.x - abs(q.x) < half.y - abs(q.y));
    var c = warmed(metal(STEEL * 1.1, outer, edge, 5.0, p), boils);
    let out = abs(q.x);
    let feeds = max(abs(p.y - JACKET.y + 9.0) - THIN.y, max(q.x + JACKET.w - 4.0, -q.x - JACKET.w - 6.0));
    let goes = max(abs(p.y - BRANCH.w) - THIN.x, JACKET.w - 4.0 - q.x);
    let channel = min(jacket_channel(p), min(feeds, goes));
    // The liquid boils away on its way up.
    let up = (JACKET.y - p.y) / (JACKET.y - JACKET.x);
    let wet = smoothstep(view.joins.z + 0.12, view.joins.z - 0.25, up + 0.1 * (noise(vec2f(p.x * 0.3, p.y * 0.12 + view.run.y * 0.02)) - 0.5));
    let celsius = mix(boils, view.branch.w, smoothstep(view.joins.z, 1.0, up));
    let across = (out - 0.5 * (JACKET.z + THIN.z + JACKET.w)) / (0.5 * (JACKET.w - JACKET.z - THIN.z));
    c = mix(c, in_pipe(mix(middle_gas(celsius), froth, wet), across, -0.6 * across * sign(q.x)), within(channel));
    c *= 1.0 - 0.55 * within(abs(channel) - 0.9);
    // The main pipe goes through it.
    let bore = liquid_half(p);
    let wall = out - bore - THIN.z;
    let warm = liquid_celsius(p.y);
    c = mix(c, warmed(metal(COPPER, wall, vec2f(sign(q.x), 0.0), 2.5, p.yx), warm), within(wall));
    let t = q.x / bore;
    c = mix(c, in_pipe(piped_stuff(warm, 1.0, view.fill.y), t, -0.6 * t), within(out - bore));
    c *= 1.0 - 0.55 * within(abs(out - bore) - 0.9);
    all = laid(all, vec4f(c, within(outer)));
  }
  // Its valve: a needle from the left, which lets through what boils off.
  let v = p - BRANCH.yz;
  let body = box(v, vec2f(10.0, 14.0), 3.0);
  let knob = box(v + vec2f(12.0, 0.0), vec2f(2.5, 8.0), 1.5);
  all = laid(all, vec4f(vec3f(0.80, 0.60, 0.30) * (1.0 - 0.05 * abs(v.y)), within(knob)));
  if (body < 1.0) {
    var c = metal(STEEL * 1.25, body, select(vec2f(0.0, sign(v.y)), vec2f(sign(v.x), 0.0), 10.0 - abs(v.x) < 14.0 - abs(v.y)), 4.0, p);
    let throat = mix(THIN.y, 2.4, smoothstep(6.0, 1.0, abs(v.y)));
    let hole = abs(v.x) - throat;
    c = mix(c, select(froth, liquid, v.y < 0.0), within(hole));
    let needle = max(abs(v.y) - 1.6, v.x - 2.0 + 3.4 * sqrt(view.joins.x));
    c = mix(c, vec3f(0.80, 0.84, 0.87), within(max(needle, -8.0 - v.x)));
    all = laid(all, vec4f(c, within(body)));
  }
  return over(all.rgb, all.a);
}
/** The branch's way through the housing, in the compressor's own measure. */
fn port_at(p: vec2f, under: vec3f) -> vec3f {
  let channel = port_channel(p);
  let r = length(p);
  if (view.kind > 0.5) {
    // Behind the plate to both holes of a pair of rooms, round below the middle.
    let to = PLATE_PORTS.xy;
    let round = select(1000.0, abs(r - length(to)), dot(p, vec2f(-to.y, to.x)) * sign(-to.x * to.y) > 0.0);
    let away = min(channel, round - PORT_ROUND.z);
    let hue = middle_colour(view.branch.w);
    let inside = within(r - CHAMBER - WIDER);
    var c = mix(under, hue, mix(1.0, 0.30, inside) * within(away) * 0.8);
    c = mix(c, hue, 0.6 * within(abs(away) - 0.8));
    let hole = min(length(p - PLATE_PORTS.xy), length(p - PLATE_PORTS.zw)) - PORT_ROUND.z;
    c = mix(c, hue * (0.6 + 0.6 * view.joins.w), 0.85 * within(hole));
    return mix(c, vec3f(0.95), 0.8 * within(abs(hole) - 1.1));
  }
  var c = mix(under, middle_gas(view.branch.w), within(channel));
  c *= 1.0 - 0.55 * within(abs(channel) - 1.2) * step(CHAMBER, r);
  // Its flap, held at one side: it opens towards the chamber, clear of the piston.
  let end = vec2f(cos(PORT_ROUND.y), sin(PORT_ROUND.y));
  let q = p - (CHAMBER + 11.0) * end;
  let along = dot(q, vec2f(-end.y, end.x));
  let bent = square(clamp((along + 5.0) / 10.0, 0.0, 1.0)) * 8.0 * view.joins.w;
  let flap = max(abs(dot(q, -end) - bent) - 1.6, abs(along) - 5.0);
  return lay(c, vec3f(0.93, 0.80, 0.48), within(flap));
}

@vertex fn turner_vertex(@builtin(vertex_index) k: u32) -> Part {
  if (straight()) { return Part(vec4f(2.0, 2.0, 0.0, 1.0), vec2f(0.0), 0u); }
  return quad(k, ROOM4.xz - vec2f(16.0, 24.0), ROOM4.yw + 16.0, 0u);
}
/** The four-way valve cut open, and in `bare` where its gas is. The squeezed gas fills its chamber; the cup joins the two pipes that it hangs under. */
fn turner_at(p: vec2f) -> vec4f {
  bare = 0.0;
  let room = chamber_box(p);
  let outer = room - FOUR_WALL;
  let middle = 0.5 * (ROOM4.xz + ROOM4.yw);
  let half = 0.5 * (ROOM4.yw - ROOM4.xz);
  let beyond = (p - middle) / half;
  let n = select(vec2f(0.0, sign(beyond.y)), vec2f(sign(beyond.x), 0.0), half.x * (abs(beyond.x) - 1.0) > half.y * (abs(beyond.y) - 1.0));
  var c = warmed(metal(STEEL * 1.12, outer, n, 6.0, p), view.discharge);
  var a = within(outer);
  // Rings that hold the pipes in its roof, and the one below.
  for (var k = 0; k < 3; k++) {
    let ring = box(p - vec2f(PORTS[k], ROOM4.z - FOUR_WALL - 3.0), vec2f(PIPE.y + 11.0, 6.0), 2.0);
    c = mix(c, metal(STEEL * 1.25, ring, vec2f(0.0, -1.0), 3.0, p), within(ring));
    a = max(a, within(ring));
  }
  let ring = box(p - vec2f(PORTS.x, ROOM4.w + FOUR_WALL + 3.0), vec2f(PIPE.x + 11.0, 6.0), 2.0);
  c = mix(c, metal(STEEL * 1.25, ring, vec2f(0.0, 1.0), 3.0, p), within(ring));
  a = max(a, within(ring));
  let hole = -turner_opening(p);
  let open = min(room, hole);
  var stuff = gas_of(view.discharge, 1.0) * (0.86 + 0.14 * smoothstep(0.0, 9.0, -open));
  let cup = cup_box(p, 0.0);
  let shell = max(cup_box(p, CUP.z), ROOM4.z - p.y);
  // Above the roof the ports have what is under them.
  let under = p.y < ROOM4.z && abs(p.x - view.metal.z) < CUP.x;
  bare = 1.0;
  let brass = mix(vec3f(0.62, 0.45, 0.22), vec3f(0.95, 0.76, 0.42), smoothstep(-8.0, 0.0, shell) * smoothstep(CUP.y, 0.0, p.y - ROOM4.z));
  stuff = lay(stuff, stuff * 0.5, within(shell - 2.5));
  bare = max(bare, 0.9);
  stuff = lay(stuff, brass * (1.0 - 0.4 * within(abs(shell) - 0.9)), within(shell));
  let joined = max(within(cup), f32(under));
  let cold = piped_stuff(view.suction, 0.0, cold_fill()) * (0.82 + 0.18 * smoothstep(0.0, 10.0, -min(cup, hole)));
  stuff = mix(stuff, cold, joined);
  bare = max(bare, joined);
  c = mix(c, stuff, within(open));
  c *= 1.0 - 0.55 * within(abs(open) - 1.1);
  bare *= within(open);
  // In the rings the pipes' own gas goes over into the valve's.
  a *= 1.0 - within(hole) * smoothstep(FOUR_WALL - 3.0, FOUR_WALL + 8.0, room);
  return vec4f(c, a);
}
@fragment fn turner_fragment(s: Part) -> @location(0) vec4f {
  let c = turner_at(s.p);
  return over(c.rgb, c.a);
}
/** Once more what lies in front of its gas. */
@fragment fn cup_fragment(s: Part) -> @location(0) vec4f {
  let c = turner_at(s.p);
  return over(c.rgb, c.a * (1.0 - bare));
}

@vertex fn coil_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Part {
  let y = select(LOWER, UPPER, i == 0u);
  return quad(k, vec2f(COIL.x - 30.0, y - 100.0), vec2f(COIL.y + 30.0, y + 100.0), i);
}
/** Fins, which carry the heat between the air and the pipe. */
@fragment fn fin_fragment(s: Part) -> @location(0) vec4f {
  let lower = s.which == 1u;
  if (!lower && view.water > 0.5) { discard; }
  let p = s.p - vec2f(0.5 * (COIL.x + COIL.y), select(UPPER, LOWER, lower));
  if (abs(p.y) < HALF) { discard; }
  let state = coil_state(s.p.x, i32(s.which));
  let long = 0.5 * (COIL.y - COIL.x);
  var c = vec3f(0.0);
  var a = 0.0;
  let spacing = 14.0;
  let f = (fract(p.x / spacing) - 0.5) * spacing;
  let fin = box(vec2f(f, abs(p.y) - HALF - WALL - 0.5 * FIN + 6.0), vec2f(2.6, 0.5 * FIN + 6.0), 1.0);
  if (abs(p.x) < long - 6.0) {
    a = within(fin);
    c = vec3f(0.60, 0.67, 0.71) * (0.62 + 0.55 * smoothstep(2.6, -2.6, f));
    c = warmed(c, state.w);
    c *= 0.72 + 0.28 * smoothstep(0.0, FIN, abs(p.y) - HALF - WALL);
  }
  return over(c, a);
}
@fragment fn coil_fragment(s: Part) -> @location(0) vec4f {
  let p = s.p - vec2f(0.5 * (COIL.x + COIL.y), select(UPPER, LOWER, s.which == 1u));
  let state = coil_state(s.p.x, i32(s.which));
  let long = 0.5 * (COIL.y - COIL.x);
  var c = vec3f(0.0);
  var a = 0.0;
  if (s.which == 0u && view.water > 0.5) {
    // The water's channel round it, in a shell of steel.
    let shell = box(p, vec2f(long + 20.0, WATER.y), 14.0);
    let n = vec2f(0.0, sign(p.y));
    c = metal(vec3f(0.44, 0.50, 0.54), shell, n, 10.0, s.p);
    a = within(shell);
    let channel = box(p, vec2f(long, WATER.x), 6.0);
    if (channel < 1.0 && abs(p.y) > HALF) {
      let t = (abs(p.y) - HALF - WALL) / (WATER.x - HALF - WALL);
      var wet = water_of(passed_at(s.p.x, 0).x) * (0.80 + 0.26 * smoothstep(0.0, 0.3, t) - 0.30 * smoothstep(0.6, 1.0, t));
      wet += 0.55 * water_light(s.p.x, p.y + 200.0, 1.0, view.run.x) * smoothstep(0.02, 0.15, t) * smoothstep(1.0, 0.9, t);
      c = mix(c, wet, within(channel));
      // Where the pipes come in and go out there is no wall.
      c *= 1.0 - 0.5 * within(abs(channel) - 1.0);
    }
    let mouth = min(abs(s.p.x - PIPES.x), abs(s.p.x - PIPES.y)) - PIPES.w;
    if (p.y < -WATER.x + 4.0) {
      c = mix(c, water_of(passed_at(s.p.x, 0).x), within(mouth));
      c *= 1.0 - 0.45 * within(abs(mouth) - 0.9) * step(p.y, -WATER.x);
    }
  }
  // The pipe's wall.
  let outer = box(p, vec2f(long + 10.0, HALF + WALL), 10.0);
  let wall_n = normalize(vec2f(select(0.0, sign(p.x), abs(p.x) > long - 6.0), sign(p.y)));
  let wall = warmed(metal(COPPER, outer, wall_n, 7.0, s.p), state.w);
  c = mix(c, wall, within(outer));
  a = max(a, within(outer));
  let inner = box(p, vec2f(long, HALF), 5.0);
  if (inner < 1.0) {
    let height = level_at(s.p.x, i32(s.which));
    let t = p.y / HALF;
    let squeezed = hot_side(s.which == 0u);
    let pool_seen = pooled(s.which == 0u);
    let cold = pool_seen > 0.0;
    // Gas in the pool's bubbles is as light as the gas above it.
    let round = t * select(1.0, smoothstep(12.0, 4.0, height), cold && p.y > 0.0);
    var stuff = gas_of(state.x, squeezed) * (1.12 - 0.5 * round * round);
    let depth = p.y - HALF + height;
    var liquid = liquid_of(state.x, squeezed) * (0.94 - 0.42 * smoothstep(0.0, 1.5 * HALF, depth));
    liquid += 0.10 * exp(-max(depth, 0.0) / 7.0);
    // Light from above, which its waves gather and spread.
    let spot = s.p.x + 0.35 * depth;
    let bent = level_at(spot - 24.0, i32(s.which)) - 2.0 * level_at(spot, i32(s.which)) + level_at(spot + 24.0, i32(s.which));
    liquid *= 1.0 + clamp(-0.03 * bent, -0.06, 0.14) * exp(-max(depth, 0.0) / 45.0);
    var bright = 0.0;
    let gas = stuff;
    if (cold) {
      let edge = pool_depth(s.p);
      let lit = dot(edge.yz, LIGHT);
      stuff = mix(stuff, liquid, within(-edge.x));
      bright = within(edge.x) * smoothstep(4.0, 12.0, height) * step(0.0, p.y);
      // Its surface and the bubbles' rims, and the light of the upper left in them.
      let line = within(abs(edge.x) - 1.0) * (0.55 + 0.3 * abs(lit)) + 0.4 * within(abs(edge.x + 3.0) - 0.8) * smoothstep(0.86, 0.97, lit);
      stuff = mix(stuff, mix(propane_colour(state.x, squeezed), vec3f(1.0), 0.6), line);
    }
    let there = smoothstep(0.4, 3.0, height);
    var still = mix(gas, liquid, within(-depth) * there);
    // Its surface, unless the pipe is full.
    still = mix(still, mix(propane_colour(state.x, squeezed), vec3f(1.0), 0.55), 0.8 * within(abs(depth) - 1.3) * there * step(height, 2.0 * HALF - 1.5));
    stuff = mix(still, stuff, pool_seen);
    bright *= pool_seen;
    stuff *= mix(0.72 + 0.28 * smoothstep(0.0, 14.0, -inner), 1.0, bright);
    c = mix(c, stuff, within(inner));
  }
  c *= 1.0 - 0.6 * within(abs(inner) - 1.2);
  return over(c, a);
}
/** What lies in front of the propane in a coil: the light on its glass, and the flanges with their bolts at its ends. */
@fragment fn glass_fragment(s: Part) -> @location(0) vec4f {
  let p = s.p - vec2f(0.5 * (COIL.x + COIL.y), select(UPPER, LOWER, s.which == 1u));
  let long = 0.5 * (COIL.y - COIL.x);
  // The propane's pipe goes in through it.
  let upper = s.which == 0u;
  let tall = HALF + WALL + 7.0;
  let ends = vec2f(abs(p.x) - long - 5.0, p.y);
  let flange = box(ends, vec2f(9.0, tall), 3.0);
  if (flange < 1.0) {
    let half = select(PIPE.y, PIPE.x, upper && p.x < 0.0);
    var plate = metal(COPPER * 1.12, flange, normalize(vec2f(sign(p.x) * step(abs(p.y), tall - 6.0), sign(p.y) * step(tall - 6.0, abs(p.y))) + 1e-4), 4.0, s.p.yx);
    let through = abs(p.y) - half;
    plate = warmed(plate, coil_state(s.p.x, i32(s.which)).w);
    return over(plate, within(flange) * (1.0 - within(through)));
  }
  let inner = box(p, vec2f(long - 3.0, HALF - 3.0), 5.0);
  let t = p.y / HALF;
  let shine = 0.15 * exp(-square((t + 0.72) / 0.085)) + 0.05 * smoothstep(-0.2, -0.85, t) + 0.05 * exp(-square((t - 0.86) / 0.06));
  return vec4f(vec3f(1.0), 0.0) * shine * within(inner) * (0.75 + 0.25 * sin(s.p.x * 0.006 + 1.0));
}

@vertex fn valve_vertex(@builtin(vertex_index) k: u32) -> Part {
  return quad(k, VALVE - VALVE_SCALE * vec2f(80.0, 90.0), VALVE + VALVE_SCALE * vec2f(146.0, 90.0), 0u);
}
@fragment fn valve_fragment(s: Part) -> @location(0) vec4f {
  measure = VALVE_SCALE;
  // In its own measure, the wheel to the left; it stands the other way round.
  let p = (s.p - VALVE) / VALVE_SCALE * vec2f(-1.0, 1.0);
  let bore = PIPE.xy / VALVE_SCALE;
  let open = sqrt(view.opening);
  var c = vec3f(0.0);
  var a = 0.0;
  // Stem and wheel, which turns seen from its edge.
  let stem = abs(p.y) - 7.0;
  let shift = 30.0 * open;
  if (p.x > -88.0 - shift && p.x < -40.0) {
    c = vec3f(0.52, 0.57, 0.61) * (0.55 + 0.6 * sqrt(max(0.0, 1.0 - p.y * p.y / 49.0))) * (0.86 + 0.14 * cos((p.x + shift + p.y * 0.35) * 1.5));
    a = within(stem);
  }
  let w = p + vec2f(92.0 + shift, 0.0);
  let wheel = box(w, vec2f(17.0, 48.0), 7.0);
  let round = sqrt(max(0.02, 1.0 - square(p.y / 49.0)));
  let angle = asin(clamp(p.y / 49.0, -1.0, 1.0)) + 7.0 * log2(max(view.opening, 0.01));
  let ridge = 0.5 + 0.5 * cos(angle * 14.0);
  let brass = mix(vec3f(0.40, 0.28, 0.13), vec3f(0.93, 0.72, 0.38), 0.25 + 0.6 * ridge) * (0.35 + 0.75 * round) * (1.0 - 0.25 * smoothstep(8.0, 17.0, abs(w.x)));
  c = mix(c, brass, within(wheel));
  a = max(a, within(wheel));
  // The body, with nuts where the pipes come in.
  let nuts = box(vec2f(p.x, abs(p.y) - 64.0), vec2f(40.0, 15.0), 4.0);
  let facet = 0.8 + 0.25 * step(abs(p.x), 18.0) - 0.12 * step(18.0, p.x);
  c = mix(c, metal(STEEL * facet, nuts, vec2f(0.0, sign(p.y)), 4.0, s.p), within(nuts));
  a = max(a, within(nuts));
  let gland = box(p - vec2f(-60.0, 0.0), vec2f(16.0, 21.0), 4.0);
  c = mix(c, metal(STEEL * 1.2, gland, vec2f(0.0, sign(p.y)), 8.0, s.p), within(gland));
  a = max(a, within(gland));
  let body = box(p, vec2f(56.0, 54.0), 14.0);
  let bn = normalize(vec2f(sign(p.x) * step(abs(p.y), abs(p.x)), sign(p.y) * step(abs(p.x), abs(p.y))) + 1e-4);
  c = mix(c, metal(STEEL * 1.12, body, bn, 11.0, s.p), within(body));
  a = max(a, within(body));
  // The channel, its seat from the right and the needle from the left.
  let half = mix(bore.x, bore.y, smoothstep(-8.0, 12.0, p.y));
  let throat = smoothstep(17.0, 7.0, abs(p.y));
  let to = mix(half, 12.0, throat);
  let channel = max(max(-half - p.x, p.x - to), abs(p.y) - 79.0);
  let tip = 12.0 - 1.5 - 32.0 * open;
  // The liquid comes from above or from below.
  let falls = view.spray > 0.0;
  let on = p.y * select(-1.0, 1.0, falls);
  let before = liquid_celsius(select(VALVE.y + 1.0, VALVE.y, falls));
  let behind = liquid_celsius(select(VALVE.y, VALVE.y + 1.0, falls));
  let squeezed = vec2f(hot_side(falls), hot_side(!falls));
  let below = smoothstep(-4.0, 6.0, on);
  var stuff = mix(liquid_of(before, squeezed.x), mix(gas_of(behind, squeezed.y), liquid_of(behind, squeezed.y), 0.45), below);
  stuff *= 1.0 - 0.45 * pow(abs(p.x) / half, 4.0);
  // The jet through the gap.
  let gap = 0.5 * (tip + 12.0);
  let jet = exp(-square((p.x - gap * (1.0 - 0.6 * smoothstep(0.0, 60.0, on))) / (4.0 + 6.0 * open + 0.3 * max(on, 0.0))));
  stuff += abs(view.spray) * jet * step(-6.0, on) * exp(-max(on, 0.0) / 46.0) * vec3f(0.62, 0.70, 0.76);
  c = mix(c, stuff, within(channel));
  c *= 1.0 - 0.5 * within(abs(channel) - 1.1);
  let cone = 9.0 * smoothstep(0.0, 15.0, tip - p.x);
  let needle = max(abs(p.y) - cone, max(p.x - tip, -56.0 - p.x));
  c = mix(c, vec3f(0.70, 0.75, 0.79) * (0.42 + 0.7 * sqrt(max(0.0, 1.0 - square(p.y / 9.5)))) , within(needle));
  c = bolt(vec2f(p.x - 40.0, abs(p.y) - 38.0), 6.0, c);
  return over(c, a);
}

@vertex fn compressor_vertex(@builtin(vertex_index) k: u32) -> Part {
  return quad(k, COMPRESSOR - COMPRESSOR_SCALE * (HOUSING + 6.0), COMPRESSOR + COMPRESSOR_SCALE * (HOUSING + 6.0), 0u);
}
/** Gas in a room, so far on its way from what comes in to what goes out. */
fn squeezed_gas(way: f32) -> vec3f { return gas_of(mix(view.suction, view.discharge, clamp(way, 0.0, 1.0)), way); }
/** The liquid that it draws lies at the bottom. */
fn drawn_liquid(stuff: vec3f, y: f32, floor_at: f32, high: f32) -> vec3f {
  if (view.liquid <= 0.02) { return stuff; }
  let level = floor_at - high * sqrt(view.liquid);
  let deep = within(level - y);
  let line = 0.7 * within(abs(y - level) - 1.3);
  let wet = lay(lay(stuff, liquid_of(view.suction, 0.0), deep), vec3f(0.85, 0.93, 1.0), line);
  soaked = max(deep, line);
  return wet;
}
/** A pipe behind the machine between its middle and the pipe at its edge, `up` to the outlet or down to the inlet. */
fn duct_behind(p: vec2f, under: vec3f, up: bool) -> vec3f {
  let to = vec2f(IN_PORT, select(66.0, -66.0, up));
  let away = length(p - to * clamp(dot(p, to) / dot(to, to), 0.0, 1.0)) - 13.0;
  let hue = propane_colour(select(view.suction, view.discharge, up), f32(up));
  let c = mix(under, hue, 0.30 * within(away));
  return mix(c, hue, 0.6 * within(abs(away) - 0.8));
}
/** From the outlet to the vane a rolling piston's chamber has a groove in its wall, for the last gas; a circling spiral needs more room. */
fn chamber_wall(p: vec2f) -> f32 {
  if (abs(view.kind - 2.0) < 0.5) { return CHAMBER + WIDER; }
  return CHAMBER + select(0.0, GROOVE, view.kind < 0.5 && p.y < 0.0 && p.x > 80.0);
}
fn rolling_piston(p: vec2f, housing: vec3f) -> vec3f {
  var c = housing;
  let r = length(p);
  let n = p / max(r, 0.001);
  let chamber = r - chamber_wall(p);
  let touch = ROUND * view.turn;
  let angle = atan2(p.y, p.x);
  let around = select(angle, angle + ROUND, angle < 0.0);
  // Gas comes in behind the piston and is squeezed ahead of it.
  let centre = (CHAMBER - PISTON) * vec2f(cos(touch), sin(touch));
    bare = 1.0;
    var stuff = drawn_liquid(squeezed_gas(room.ways[select(BEHIND, AHEAD, around > touch)]), p.y, CHAMBER, 70.0);
    stuff *= 0.7 + 0.3 * smoothstep(0.0, 14.0, -chamber);
    c = mix(c, stuff, within(chamber));
    // The vane that parts the two rooms: it slides on the piston.
    let edge = centre.x + sqrt(max(0.0, PISTON * PISTON - centre.y * centre.y));
    let vane = max(abs(p.y) - 6.0, edge - 2.0 - p.x);
    c = lay(c, vec3f(0.62, 0.67, 0.71) * (1.0 - 0.05 * p.y), within(vane));
    // The piston rolls along the wall.
    let q = p - centre;
    let away_from = length(q);
    let pd = away_from - PISTON;
    let pn = q / max(away_from, 0.001);
    c = lay(c, c * 0.45, within(length(q - vec2f(2.0, 5.0)) - PISTON - 1.0) * (1.0 - within(pd)));
    var steel = metal(vec3f(0.40, 0.45, 0.49), pd, pn, 9.0, vec2f(atan2(q.y, q.x) * 40.0, away_from));
    steel *= 1.0 + 0.16 * cos(2.0 * atan2(q.y, q.x) + 1.1);
    steel *= 1.0 - 0.5 * within(abs(away_from - 45.0) - 1.0);
    steel = mix(steel, DARK * 1.1, within(away_from - 44.0));
    // The shaft turns in the middle and carries it with an eccentric disc.
    let cam = away_from - 40.0;
    steel = mix(steel, metal(vec3f(0.33, 0.37, 0.41), cam, pn, 7.0, q * 3.0), within(cam));
    c = lay(c, steel, within(pd));
    let shaft = r - 17.0;
    c = lay(c, c * 0.5, within(shaft - 2.5));
    c = lay(c, metal(vec3f(0.60, 0.65, 0.69), shaft, n, 6.0, p * 4.0), within(shaft));
    let spoke = vec2f(cos(touch), sin(touch));
    let key = box(vec2f(dot(p, spoke) - 13.0, p.x * spoke.y - p.y * spoke.x), vec2f(5.0, 3.5), 1.0);
    c = lay(c, vec3f(0.13, 0.15, 0.17), within(key));
  return c;
}
/** What of it lies in front of the chamber's edge: the vane's way into its slot, and the outlet's flap. */
fn rolling_front(p: vec2f, under: vec3f) -> vec3f {
  let r = length(p);
  let slot = CHAMBER + GROOVE + 5.0;
  let edge = (CHAMBER - PISTON) * cos(ROUND * view.turn) + sqrt(max(0.0, PISTON * PISTON - square((CHAMBER - PISTON) * sin(ROUND * view.turn))));
  let vane = max(abs(p.y) - 6.0, max(max(edge, CHAMBER - 8.0) - p.x, p.x - slot));
  var c = lay(under, under * 0.4, within(max(abs(p.y) - 7.5, max(CHAMBER + 1.0 - p.x, p.x - slot - 1.5))));
  c = lay(c, vec3f(0.62, 0.67, 0.71) * (1.0 - 0.05 * p.y), within(vane));
  // Of spring steel: held at the wall beside the outlet's right edge, it lies over the whole opening until it lifts.
  let angle = -atan2(p.y, p.x);
  if (angle > 0.27 && angle < 1.2) {
    let along = clamp((angle - 0.36) / 0.82, 0.0, 1.0);
    let root = (GROOVE - 1.0) * (1.0 - smoothstep(0.29, 0.44, angle));
    c = lay(c, vec3f(0.93, 0.80, 0.48), within(abs(r - CHAMBER - 1.5 - root - 9.0 * room.outlet * along * along) - 1.9));
  }
  return c;
}
fn piston_machine(p: vec2f, housing: vec3f) -> vec3f {
  let round = length(p) - CHAMBER;
  let touch = ROUND * view.turn;
  // The crank's room, and behind the head the two rooms of the pipes.
  var stuff = DARK * (0.55 + 0.25 * smoothstep(0.0, -60.0, round));
  let upper = p.y < 0.0;
  if (p.x > HEAD) { bare = 1.0; stuff = select(drawn_liquid(squeezed_gas(room.ways[SUCTION]), p.y, CHAMBER, 50.0), squeezed_gas(room.ways[PRESSED]), upper); }
  if (p.x > view.crown && p.x < HEAD && abs(p.y) < BORE) {
    bare = 1.0;
    stuff = drawn_liquid(squeezed_gas(room.ways[BEHIND]), p.y, BORE, 60.0);
  }
  // The cylinder's walls and its head.
  let sleeve = box(vec2f(p.x - HEAD + 36.0, abs(p.y) - BORE - 5.0), vec2f(40.0, 5.0), 2.0);
  stuff = lay(stuff, metal(STEEL * 1.1, sleeve, vec2f(0.0, sign(p.y)), 5.0, p), within(sleeve));
  let shelf = max(max(HEAD - p.x, BORE + 10.0 - abs(p.y)), p.x - IN_PORT + select(PIPE.y, PIPE.x, upper) / COMPRESSOR_SCALE);
  stuff = lay(stuff, metal(STEEL, shelf, vec2f(-0.7, 0.7 * sign(p.y)), 5.0, p), within(shelf));
  let part = max(max(HEAD - p.x, p.x - HEAD - 8.0), -200.0);
  let ports = abs(abs(p.y) - 0.5 * (PORT.x + PORT.y)) - 0.5 * (PORT.y - PORT.x);
  let holes = -ports;
  let head = max(part, holes);
  stuff = lay(stuff, metal(STEEL * 1.25, head, vec2f(-1.0, 0.0), 4.0, p.yx), within(head));
  let parts = max(abs(p.y) - 4.0, HEAD + 4.0 - p.x);
  stuff = lay(stuff, metal(STEEL * 1.2, parts, vec2f(0.0, sign(p.y)), 4.0, p), within(parts));
  // Flaps of spring steel, each held at one end: the inlet's bends into the cylinder, the outlet's away from it.
  let bend_in = p.x - (HEAD - 2.0 - 12.0 * room.inlet * square(clamp((p.y - PORT.x) / (PORT.y - PORT.x), 0.0, 1.0)));
  let bend_out = p.x - (HEAD + 10.0 + 12.0 * room.outlet * square(clamp((-p.y - PORT.x) / (PORT.y - PORT.x), 0.0, 1.0)));
  stuff = lay(stuff, vec3f(0.93, 0.80, 0.48), within(max(abs(bend_in) - 1.7, max(ports, -p.y))));
  stuff = lay(stuff, vec3f(0.93, 0.80, 0.48), within(max(abs(bend_out) - 1.7, max(ports, p.y))));
  // The crank's disc turns behind the piston's skirt; then the piston and its rod.
  let shaft = vec2f(CRANK, 0.0);
  let web = length(p - shaft) - THROW - 8.0;
  stuff = lay(stuff, metal(vec3f(0.26, 0.30, 0.34), web, (p - shaft) / max(1.0, length(p - shaft)), 7.0, p), within(web));
  let q = p - vec2f(view.crown - CROWN, 0.0);
  let body = box(q, vec2f(CROWN, BORE - 1.5), 3.0);
  var steel = metal(vec3f(0.42, 0.47, 0.51), body, select(vec2f(0.0, sign(q.y)), vec2f(sign(q.x), 0.0), CROWN - abs(q.x) < BORE - 1.5 - abs(q.y)), 5.0, p.yx);
  steel *= 1.0 - 0.5 * within(abs(abs(q.x - 5.0) - 3.0) - 0.8);
  stuff = lay(stuff, steel, within(body));
  let big = shaft + THROW * vec2f(cos(touch), sin(touch));
  let small = vec2f(view.crown - CROWN, 0.0);
  let long = small - big;
  let along = clamp(dot(p - big, long) / dot(long, long), 0.0, 1.0);
  let side = p - big - along * long;
  let rod = length(side) - mix(8.0, 5.5, along);
  stuff = lay(stuff, stuff * 0.45, within(rod - 2.0));
  stuff = lay(stuff, metal(vec3f(0.56, 0.61, 0.65), rod, side / max(0.1, length(side)), 5.0, p), within(rod));
  for (var k = 0; k < 3; k++) {
    let at = select(select(shaft, big, k == 1), small, k == 2);
    let pin = length(p - at) - select(6.0, 11.0, k == 0);
    if (k == 0 && length(p - big) < 14.0) { continue; }
    stuff = lay(stuff, metal(vec3f(0.62, 0.67, 0.71), pin, (p - at) / max(0.1, length(p - at)), 5.0, p), within(pin));
  }
  return mix(housing, stuff, within(round));
}
/** Where a point lies by a spiral that is wound off a circle: the angle of the nearest place on it, and how far outside. */
fn by_spiral(p: vec2f) -> vec2f {
  let wound = sqrt(max(0.0, dot(p, p) / (BASE * BASE) - 1.0));
  let off = atan2(p.y, p.x) + atan(wound) - wound;
  let turned = off - ROUND * round(off / ROUND);
  return vec2f(wound + turned, -BASE * turned);
}
fn spiral_wall(s: vec2f) -> f32 {
  return max(abs(s.y) - 0.5 * THICK, BASE * max(s.x, 1.0) * max(FIRST - s.x, s.x - LAST));
}
fn scroll_machine(p: vec2f, housing: vec3f) -> vec3f {
  let round = length(p) - chamber_wall(p);
  let circle = (0.5 * ROUND * BASE - THICK) * vec2f(cos(view.circled), sin(view.circled));
  let still = by_spiral(p);
  let moving = by_spiral(circle - p);
  // The pocket between two places where the spirals touch, as `lies` in compressor-gas.wgsl has it.
  // Between two turns of the standing one runs the moving wall: gas on its near side is outside the inner turn.
  let near = select(vec2f(still.x - ROUND, still.y + ROUND * BASE), still, still.y > 0.0);
  let beyond = near.y > THICK + (0.5 * ROUND * BASE - THICK) * (1.0 + sin(near.x - view.circled));
  let winds = near.x + select(0.0, ROUND, beyond);
  let touch = view.circled + select(-0.25, 0.25, beyond) * ROUND;
  let number = floor((winds - touch) / ROUND);
  let middle = touch + ROUND * (number + select(0.5, 0.0, beyond));
  var place = POCKET + 2u * u32(max(0.0, number + 4.0)) + u32(beyond);
  if (near.x + 0.5 * ROUND > LAST || middle + ROUND > LAST) { place = BEHIND; }
  if (middle - 0.5 * ROUND < FIRST || length(p) < BASE * FIRST) { place = AHEAD; }
  bare = 1.0;
  var stuff = squeezed_gas(room.ways[min(place, PLACES - 1u)]);
  if (place == BEHIND) { stuff = drawn_liquid(stuff, p.y, CHAMBER + WIDER, 50.0); }
  let port = length(p) - SCROLL_PORT;
  stuff = mix(stuff, squeezed_gas(room.ways[PRESSED]), within(port));
  stuff = mix(stuff, propane_colour(view.discharge, 1.0), within(abs(port) - 1.2));
  for (var k = 0; k < 2; k++) {
    let s = select(still, moving, k == 1);
    let d = spiral_wall(s);
    let lean = select(1.0, -1.0, k == 1) * sign(s.y) * vec2f(sin(s.x), -cos(s.x));
    stuff = lay(stuff, stuff * 0.5, within(d - 1.6));
    stuff = lay(stuff, metal(select(vec3f(0.44, 0.49, 0.53), vec3f(0.72, 0.55, 0.30), k == 1), d, lean, 3.0, p * 2.0), within(d));
  }
  return mix(housing, duct_behind(p, stuff, true), within(round));
}
fn turbo_machine(p: vec2f, housing: vec3f) -> vec3f {
  let r = length(p);
  let angle = atan2(p.y, p.x);
  // The housing widens round the wheel to the outlet.
  let turned = fract((LEAVES - angle) / ROUND);
  let wall = r - mix(ROOM.x, ROOM.y, turned);
  let outlet = max(max(abs(p.x - IN_PORT) - PIPE.x / COMPRESSOR_SCALE, p.y + 50.0), r - CHAMBER);
  let inside = min(wall, outlet);
  // From one ring to the next.
  let ring = clamp((r - 8.0) / (ROOM.y - 8.0), 0.0, 1.0) * f32(PLACES - POCKET) - 0.5;
  let inner = POCKET + u32(max(0.0, ring));
  let way = mix(room.ways[inner], room.ways[min(inner + 1u, PLACES - 1u)], clamp(fract(max(0.0, ring)), 0.0, 1.0));
  bare = 1.0;
  var stuff = drawn_liquid(squeezed_gas(way), p.y, 96.0, 40.0);
  stuff *= 0.75 + 0.25 * smoothstep(0.0, 10.0, -inside);
  // The wheel: its disc, and blades that lean back against the way it turns.
  let disc = r - RIM;
  stuff = mix(stuff, stuff * 0.7 + vec3f(0.07, 0.08, 0.09), within(disc));
  let lies = angle + ROUND * view.turn - LEAN * log(max(r, 1.0) / EYE);
  let step_of = ROUND / BLADES;
  let off = (fract(lies / step_of + 0.5) - 0.5) * step_of * r / sqrt(1.0 + LEAN * LEAN);
  let blade = max(abs(off) - 2.3, max(r - RIM, EYE - r));
  stuff = lay(stuff, stuff * 0.5, within(blade - 1.5));
  stuff = lay(stuff, metal(vec3f(0.60, 0.65, 0.69), blade, sign(off) * vec2f(-p.y, p.x) / max(r, 1.0), 2.5, p * 2.0), within(blade));
  stuff = mix(stuff, vec3f(0.7, 0.75, 0.8), 0.5 * within(abs(disc) - 1.0));
  let hub = r - 8.0;
  stuff = duct_behind(p, stuff, false);
  stuff = lay(stuff, metal(vec3f(0.60, 0.65, 0.69), hub, p / max(r, 0.1), 5.0, p * 4.0), within(hub));
  let edge = metal(STEEL * 0.95, inside, p / max(r, 0.1), 5.0, p);
  bare *= within(inside);
  return mix(housing, mix(edge, stuff, within(inside)), within(r - CHAMBER));
}
/** The compressor, and in `bare` where its gas is. */
fn compressor_at(s: Part) -> vec4f {
  measure = COMPRESSOR_SCALE;
  let p = (s.p - COMPRESSOR) / COMPRESSOR_SCALE;
  let r = length(p);
  let n = p / max(r, 0.001);
  let port = IN_PORT;
  let angle = atan2(p.y, p.x);
  let around = select(angle, angle + ROUND, angle < 0.0);
  let d = r - HOUSING;
  let a = within(d);
  var c = metal(STEEL * 1.05, d, n, 12.0, vec2f(around * 60.0, r));
  c *= 1.0 - 0.35 * within(abs(r - CHAMBER - 9.0) - 1.0);
  for (var k = 0; k < 8; k++) {
    let at = (f32(k) + 0.5) * ROUND / 8.0;
    // No bolt where a pipe comes in.
    if (k != 0 && k != 7 && !(k == 5 && injected())) { c = bolt(p - 121.0 * vec2f(cos(at), sin(at)), 6.5, c); }
  }
  // The pipes through the housing.
  // The piston's end is wide, down to a shoulder round the bent pipe: its gas has to get round the head's edge.
  let low = select(PIPE.w, PIPE.y, p.y < CHAMBER + 9.0 && view.kind > 0.5 && view.kind < 1.5);
  let half = select(low, PIPE.x, p.y < 0.0) / COMPRESSOR_SCALE;
  let through = max(max(abs(p.x - port) - half, CHAMBER - 6.0 - r), 50.0 - abs(p.y));
  let up = p.y < 0.0;
  let t = (p.x - port) / half;
  let duct_gas = mix(squeezed_gas(select(0.0, 1.0, up)), liquid_of(select(view.suction, view.discharge, up), f32(up)), select(view.separator.y, 0.0, up));
  let duct = within(through) * step(0.0, p.x);
  c = mix(c, in_pipe(duct_gas, t, -0.6 * t), duct);
  c *= 1.0 - 0.5 * within(abs(through) - 1.1) * step(CHAMBER, r) * step(0.0, p.x);
  let chamber = r - chamber_wall(p);
  if (chamber < 1.0) {
    bare = 0.0;
    if (view.kind < 0.5) { c = rolling_piston(p, c); }
    else if (view.kind < 1.5) { c = piston_machine(p, c); }
    else if (view.kind < 2.5) { c = scroll_machine(p, c); }
    else { c = turbo_machine(p, c); }
  }
  c *= 1.0 - 0.55 * within(abs(chamber) - 1.3) * (1.0 - duct);
  bare = mix(duct, bare, within(chamber));
  if (view.kind < 0.5) { c = rolling_front(p, c); }
  if (injected()) {
    bare = max(bare, within(port_channel(p)) * step(-HOUSING, -r));
    c = port_at(p, c);
  }
  c = mix(warmed(c, view.metal.x), c, min(1.0, bare + soaked * within(chamber)));
  return vec4f(c, a);
}
@fragment fn compressor_fragment(s: Part) -> @location(0) vec4f {
  let c = compressor_at(s);
  return over(c.rgb, c.a);
}
/** Once more what lies in front of the gas, over its grains. */
@fragment fn metal_fragment(s: Part) -> @location(0) vec4f {
  let c = compressor_at(s);
  return over(c.rgb, c.a * (1.0 - bare));
}

struct Speck { @builtin(position) at: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) long: f32, @location(2) @interpolate(flat) i: u32, @location(3) p: vec2f, }
@vertex fn grain_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Speck {
  let grain = grains[i];
  let speed = length(grain.way);
  let soft = grain.kind < 0.5 || grain.kind > 2.5;
  let way = select(vec2f(0.0, 1.0), grain.way / max(speed, 0.001), speed > 0.01);
  // What streams is blurred along its way, a running droplet has a short tail.
  let long = select(min(speed, 2.4 * grain.size), speed, soft);
  let q = (corner(k) - 0.5) * 2.0;
  let size = grain.size * select(1.0, 1.5, soft) + 2.0;
  let local = q * vec2f(size + 0.5 * long, size);
  let at = grain.at - way * 0.5 * long + way * local.x + vec2f(-way.y, way.x) * local.y;
  return Speck(placed(at), local, 0.5 * long, i, at);
}
/** What shines in it: whitish where it is cold, yellowish where it is hot, as red with white would be the heat's pink. */
fn glint(celsius: f32, squeezed: f32) -> vec3f {
  if (view.by_pressure > 0.5) { return mix(propane_colour(celsius, squeezed), vec3f(1.0), 0.35); }
  return mix(heat_colour(celsius), mix(vec3f(1.0), vec3f(1.0, 0.80, 0.42), smoothstep(25.0, 60.0, celsius)), 0.5);
}
/** Gas in the gas and liquid in the liquid, each only where it is. */
fn soft_grain(s: Speck, grain: Grain, squeezed: f32, off: f32) -> vec4f {
  let haze = grain.kind > 4.5;
  let gas = grain.kind > 3.5 || grain.kind < 0.5;
  var round = 0.0;
  let upper = s.p.y < VALVE.y;
  let middle = select(LOWER, UPPER, upper);
  var there = 0.0;
  if (s.p.x > COIL.x && s.p.x < COIL.y) {
    let y = s.p.y - middle;
    let depth = y - HALF + level_at(s.p.x, select(1, 0, upper));
    // Of the cold coil only gas is drawn as grains.
    there = within(abs(y) - HALF + 2.0) * select(smoothstep(0.0, 5.0, depth), smoothstep(3.0, -3.0, depth), gas);
    let pool_seen = pooled(upper);
    if (pool_seen > 0.0) { there = mix(there, within(abs(y) - HALF + 2.0) * smoothstep(1.0, -3.0, pool_depth(s.p).x), pool_seen); }
  } else if (s.p.x < COIL.x) {
    let half = liquid_half(s.p);
    let edge = liquid_line(s.p);
    there = smoothstep(half, half - 6.0, abs(edge));
    round = edge / half;
  } else {
    let ways = gas_ways(s.p);
    there = smoothstep(0.0, 6.0, ways.x);
    round = ways.y;
    // In the compressor its metal bounds the gas.
    if (gas && length(s.p - COMPRESSOR) < HOUSING * COMPRESSOR_SCALE) { there = 1.0; round = 0.0; }
  }
  if (haze) {
    // The gas round a particle, as warm and dense as it is there.
    return over(in_pipe(gas_of(grain.celsius, squeezed), round, -0.6 * round), 0.55 * exp(-2.5 * square(off / grain.size)) * there * (1.0 - view.liquid));
  }
  if (gas) {
    let tail = smoothstep(-s.long - grain.size, s.long, s.q.x);
    return over(glint(grain.celsius, squeezed), grain.seen * there * within(off - grain.size) * (0.1 + 0.9 * tail) * smoothstep(s.long + grain.size, 0.5 * s.long, s.q.x));
  }
  // A few threads show how the liquid moves.
  let ends = 1.0 - square(s.q.x / (s.long + grain.size));
  return over(glint(grain.celsius, squeezed), 0.13 * max(0.0, ends) * exp(-1.6 * square(off / grain.size)) * there);
}
@fragment fn grain_fragment(s: Speck) -> @location(0) vec4f {
  let grain = grains[s.i];
  var squeezed = hot_side(s.p.y < VALVE.y);
  if (s.p.x > COIL.y) { squeezed = gas_ways(s.p).z; }
  if (grain.kind > 3.5) {
    // Of the gas on the chip each streak lies in its own particle's haze, which says how far that is squeezed.
    let slots = arrayLength(&grains) / 3u;
    squeezed = grains[select((s.i - slots) / 2u, s.i, s.i < slots)].seen;
  }
  // Bubbles beside the warm liquid's pipe are the branch's.
  let hue = select(propane_colour(grain.celsius, squeezed), middle_colour(grain.celsius), injected() && s.p.x < COIL.x && s.p.y < VALVE.y);
  let along = clamp(s.q.x, -s.long, s.long);
  let off = length(s.q - vec2f(along, 0.0));
  if (grain.kind < -0.5) {
    let tail = smoothstep(-s.long - grain.size, s.long, s.q.x);
    return over(mix(middle_colour(grain.celsius), vec3f(1.0), 0.5), grain.seen * smoothstep(0.0, 1.5, branch_depth(s.p)) * within(off - grain.size) * (0.2 + 0.8 * tail));
  }
  if (grain.kind < 0.5 || grain.kind > 2.5) { return soft_grain(s, grain, squeezed, off); }
  if (grain.kind < 1.5) {
    // Gas in liquid: bright at its rim, with the light of the upper left in it.
    let d = off - grain.size;
    let rim = smoothstep(-0.55 * grain.size, 0.0, d);
    let shine = within(length(s.q.yx * vec2f(-1.0, 1.0) - vec2f(-0.34, -0.38) * grain.size) - 0.2 * grain.size);
    let c = mix(mix(hue, vec3f(1.0), 0.30), vec3f(0.96, 0.99, 1.0), max(rim, shine));
    return over(c, grain.seen * within(d) * (0.28 + 0.62 * max(rim, shine)));
  }
  // Liquid in gas: full, darker below.
  // Spray flies in the pipe behind the valve, white as it breaks the light.
  let spray = s.p.x < COIL.x;
  let head = grain.size * mix(0.45, 1.0, smoothstep(-s.long - grain.size, s.long, s.q.x));
  let d = off - head;
  let ball = s.q - vec2f(s.long, 0.0);
  let shine = within(length(ball - vec2f(-0.35, 0.3) * grain.size) - 0.22 * grain.size);
  var c = liquid_of(grain.celsius, squeezed) * (1.15 - 0.35 * smoothstep(-grain.size, grain.size, ball.x));
  c = mix(c, vec3f(1.0), 0.85 * shine + 0.22 * smoothstep(-2.0, 0.0, d));
  if (spray) { c = mix(c, vec3f(0.92, 0.97, 1.0), 0.7); }
  return over(c, grain.seen * within(d) * 0.95);
}

fn followed() -> vec2f { return select(view.drop, room.drop, room.held > 0.5); }
@vertex fn drop_vertex(@builtin(vertex_index) k: u32) -> Part {
  return quad(k, followed() - 46.0, followed() + 46.0, 0u);
}
/** The drop to follow. */
@fragment fn drop_fragment(s: Part) -> @location(0) vec4f {
  let p = s.p - followed();
  let r = length(p);
  let glow = 0.5 * exp(-square(r / 19.0));
  let ring = within(abs(r - 15.0) - 1.7);
  let bead = within(r - 7.5);
  let a = max(max(glow, ring), bead);
  let c = mix(vec3f(1.0, 0.93, 0.72), vec3f(1.0), max(bead, ring));
  return over(c, a);
}
