// Where water, steam, fire and smoke are in the locomotive, in the plane it is cut along: q.x from its tender to the
// right, q.y up from the rail, in metres and tilted with the track. runtime/field-steam.ts puts the sizes
// (model/loco-sizes.ts), `Machine`, steam-shapes.wgsl, the colours and `along_…` in front.
struct View { time: f32, heat: f32, ahead: f32, pace: f32 } // s; 1 shows temperatures; s since the last step of the fire; engine's s in one shown
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> machine: Machine;
// Steam along its way, SAMPLES places a strip: bar, °C, part that is no mist; then one number for the whole strip (`carried`).
@group(0) @binding(2) var<storage, read> seen: array<vec4f>;
@group(0) @binding(3) var<storage, read> film: array<vec2f>; // °C of both near bores, SAMPLES each, then of both pistons' faces
@group(0) @binding(4) var<storage, read> puffs: array<vec4f>; // kg/s, °C, kg of fresh coal, m of the line

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  q += vec3f(dot(q, q.yzx + 33.33));
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), w.x), w.y);
}
fn fbm(p: vec2f) -> f32 { return 0.52 * noise(p) + 0.27 * noise(p * 2.07 + 7.3) + 0.14 * noise(p * 4.3 + 1.9) + 0.07 * noise(p * 8.9 + 4.4); }
fn line(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let way = b - a;
  return length(p - a - way * clamp(dot(p - a, way) / dot(way, way), 0.0, 1.0));
}
fn steam_at(bar: f32) -> vec3f { return steam_seen(vec3f(bar, boiling_at(max(bar, 0.5)), 1.0)); }
/** The colour of steam as `strip_at` has it. */
fn steam_seen(steam: vec3f) -> vec3f { return mix(by_pressure(steam.x), by_heat(steam.y), view.heat); }
/** Steam in a pipe, a chest or a cylinder's end (`STRIP_…`), at a share of its length: bar, °C, part that is no mist. */
fn strip_at(strip: i32, share: f32) -> vec3f {
  let x = clamp(share * f32(SAMPLES) - 0.5, 0.0, f32(SAMPLES - 1));
  let i = i32(x);
  return mix(seen[strip * SAMPLES + i].xyz, seen[strip * SAMPLES + min(i + 1, SAMPLES - 1)].xyz, fract(x));
}
/** 0 to 1, how white steam is with `dry` of it no mist: a few hundredths of water are enough to hide what is behind. */
fn white_of(dry: f32) -> f32 { return smoothstep(0.004, 0.09, 1.0 - dry) * (1.0 - view.heat); }
/** The fire's gas on its way through the tubes, °C: the boiler's own exchange with walls as hot as the water. */
fn gas_at(x: f32) -> f32 { return mix(machine.boiler_celsius, machine.fire, gas_keeps(x)); }
/** The share of its heat above the water's that the gas still has there. */
fn gas_keeps(x: f32) -> f32 {
  let t = clamp((x - LOCO_FIREBOX_END) / (LOCO_TUBES_END - LOCO_FIREBOX_END), 0.0, 1.0);
  return exp(-TUBES * pow(max(0.02, machine.draught + machine.burns), -0.2) / 1150.0 * t);
}
// ---- Where water and moving parts stand
/** The slope under the engine's middle. */
fn tilt() -> f32 { return slope_at(machine.place - (LOCO_LONG - LOCO_PIVOT)); }
/** The water's surface at x, as it sloshes. */
fn water_at(x: f32) -> f32 {
  let at = clamp((x - LOCO_FIREBOX_BACK) / (LOCO_TUBES_END - LOCO_FIREBOX_BACK) * f32(WATER_CELLS) - 0.5, 0.0, f32(WATER_CELLS - 1));
  let i = i32(at);
  return machine.water + mix(machine.waves[i], machine.waves[min(i + 1, WATER_CELLS - 1)], fract(at));
}
/** Middle of a unit's near piston, and of its valve. */
fn piston_mid(unit: u32) -> f32 { return places[BY_CROSSES + unit * MOVES].at.x + select(LOCO_REAR_BEHIND, LOCO_FRONT_BEHIND, unit == 1u); }
fn valve_mid(unit: u32) -> f32 { return places[BY_VALVES + unit * MOVES].at.x + LOCO_GEAR_LEVER; }

fn glow(t: f32) -> vec3f { // coal and flame, as the eye sees them
  let s = clamp((t - 650.0) / 700.0, 0.0, 1.0);
  return mix(mix(vec3f(0.42, 0.09, 0.05), vec3f(0.98, 0.42, 0.10), smoothstep(0.0, 0.55, s)), vec3f(1.0, 0.86, 0.52), smoothstep(0.5, 1.0, s));
}
// ---- The spaces inside, as far as the middle of the sawn metal round them
fn grate(x: f32) -> f32 { return mix(LOCO_FIREBOX_GRATE.x, LOCO_FIREBOX_GRATE.y, (x - LOCO_FIREBOX_BACK) / (LOCO_FIREBOX_FRONT - LOCO_FIREBOX_BACK)); }
fn shell_back(y: f32) -> f32 { return mix(LOCO_SHELL_BACK.x, LOCO_SHELL_BACK.y, (y - LOCO_SHELL_FOOT.x) / (LOCO_SHELL_TOP - LOCO_SHELL_FOOT.x)); }
fn box_back(y: f32) -> f32 { return mix(LOCO_FIREBOX_BACK, LOCO_FIREBOX_BACK_TOP, (y - LOCO_FIREBOX_FOOT.x) / (LOCO_FIREBOX_CROWN.x - LOCO_FIREBOX_FOOT.x)); }
fn crown_at(x: f32) -> f32 { return mix(LOCO_FIREBOX_CROWN.x, LOCO_FIREBOX_CROWN.y, min(1.0, (x - LOCO_FIREBOX_BACK_TOP) / (LOCO_BOILER_RINGS_0.x - LOCO_FIREBOX_BACK_TOP))); }
fn roof_at(x: f32) -> f32 {
  if (x < LOCO_BOILER_RINGS_0.x) { return mix(LOCO_SHELL_TOP, LOCO_BOILER_RINGS_0.z, (x - LOCO_SHELL_BACK.y) / (LOCO_BOILER_RINGS_0.x - LOCO_SHELL_BACK.y)); }
  return select(select(LOCO_BOILER_RINGS_2.z, LOCO_BOILER_RINGS_1.z, x < LOCO_BOILER_RINGS_1.y), LOCO_BOILER_RINGS_0.z, x < LOCO_BOILER_RINGS_0.y);
}
fn within(p: vec2f, e: vec4f) -> bool { return p.x > e.x && p.x < e.y && p.y > e.z && p.y < e.w; }
/** Fire and gas: over the grate, round the arch and through the chamber to the tubes. */
fn in_box(p: vec2f) -> bool {
  return p.x > box_back(p.y) && p.x < LOCO_FIREBOX_END && p.y < crown_at(p.x) && p.y > select(grate(p.x) - 0.09, LOCO_FIREBOX_FLOOR, p.x > LOCO_FIREBOX_FRONT);
}
/** The shell round it, the barrel and the dome. */
fn in_boiler(p: vec2f) -> bool {
  let foot = select(LOCO_BOILER_BOTTOM, mix(LOCO_SHELL_FOOT.x, LOCO_SHELL_FOOT.y, (p.x - LOCO_SHELL_BACK.x) / (LOCO_SHELL_FRONT - LOCO_SHELL_BACK.x)), p.x < LOCO_SHELL_FRONT);
  // The ash pan under the grate is dry.
  if (p.y < LOCO_FIREBOX_GRATE.x && p.x > box_back(p.y) && p.x < LOCO_FIREBOX_FRONT) { return false; }
  return (p.x > shell_back(p.y) && p.x < LOCO_TUBES_END && p.y > foot && p.y < roof_at(p.x)) || (abs(p.x - LOCO_DOME_AT) < LOCO_DOME_HALF - 0.015 && p.y > 4.0 && p.y < LOCO_DOME_TOP - 0.015);
}
fn in_smokebox(p: vec2f) -> bool {
  let c = LOCO_CHIMNEY_AT;
  let flares = mix(LOCO_CHIMNEY_CHOKE_RADIUS, LOCO_CHIMNEY_TOP_RADIUS, clamp((p.y - LOCO_CHIMNEY_CHOKE) / (LOCO_CHIMNEY_TOP - LOCO_CHIMNEY_CHOKE), 0.0, 1.0));
  return within(p, vec4f(LOCO_SMOKEBOX_FROM, LOCO_SMOKEBOX_TO + 0.17, LOCO_SMOKEBOX_FLOOR - 0.02, LOCO_BOILER_AXIS + LOCO_SMOKEBOX_RADIUS - 0.015)) || (abs(p.x - c) < flares && p.y > LOCO_CHIMNEY_CHOKE && p.y < LOCO_CHIMNEY_TOP);
}
/** From the middle of the next opened tube, as parts of half its bore; 2 between them. */
fn tube_at(p: vec2f) -> f32 {
  if (p.x < LOCO_FIREBOX_END || p.x > LOCO_TUBES_END + 0.03) { return 2.0; }
  let k = round((p.y - LOCO_TUBES_SMALL_LOWEST) / LOCO_TUBES_SMALL_APART);
  if (k >= 0.0 && k < LOCO_TUBES_SMALL_ROWS) { return min(2.0, abs(p.y - LOCO_TUBES_SMALL_LOWEST - k * LOCO_TUBES_SMALL_APART) / LOCO_TUBES_SMALL_BORE); }
  let n = round((p.y - LOCO_TUBES_LARGE_LOWEST) / LOCO_TUBES_LARGE_APART);
  if (n < 0.0 || n >= LOCO_TUBES_LARGE_ROWS) { return 2.0; }
  let up = abs(p.y - LOCO_TUBES_LARGE_LOWEST - n * LOCO_TUBES_LARGE_APART);
  // The superheater's loop lies in it.
  if (p.x > LOCO_TUBES_LOOPS_BACK && abs(up - 0.032) < LOCO_TUBES_LOOPS_THICK) { return 2.0; }
  return min(2.0, up / LOCO_TUBES_LARGE_BORE);
}
/** The pipes that lie in the plane of the saw show their steam themselves (`look_of`). */
fn in_pipe(p: vec2f) -> bool {
  let dry = min(min(line(p, LOCO_WAYS_DRY_0.xy, LOCO_WAYS_DRY_1.xy), line(p, LOCO_WAYS_DRY_1.xy, LOCO_WAYS_DRY_2.xy)), line(p, LOCO_WAYS_DRY_2.xy, LOCO_WAYS_DRY_3.xy)) - LOCO_BORES_DRY;
  let live = line(p, LOCO_WAYS_LIVE_0.xy, LOCO_WAYS_LIVE_1.xy) - LOCO_BORES_LIVE;
  // Up to the nozzle's mouth and no farther: there the jet begins. Its two last corners are cut, as the pipe is bent there.
  let mouth_ = vec2f(LOCO_CHIMNEY_AT, LOCO_NOZZLE_Y);
  let a = LOCO_WAYS_EXHAUST_2.xy;
  let b = LOCO_WAYS_EXHAUST_3.xy;
  let c = LOCO_WAYS_EXHAUST_4.xy;
  // A line across a bend lies 4 cm inside it.
  let bends = 0.04 + min(line(p, mix(b, a, 0.2), mix(b, c, 0.48)), line(p, mix(c, b, 0.48), mix(c, mouth_, 0.48)));
  let narrows = mix(LOCO_BORES_EXHAUST, LOCO_NOZZLE_RADIUS, saturate((p.y - LOCO_NOZZLE_FOOT) / (LOCO_NOZZLE_Y - LOCO_NOZZLE_FOOT)));
  let nozzle = max(line(p, c, mouth_) - narrows, p.y - LOCO_NOZZLE_Y + 0.01);
  let blast = min(min(min(line(p, a, b), line(p, b, c)), bends) - LOCO_BORES_EXHAUST, nozzle);
  let header = within(p, vec4f(LOCO_WAYS_DRY_3.x - 0.2, LOCO_WAYS_DRY_3.x + 0.24, LOCO_WAYS_DRY_3.y - 0.3, LOCO_WAYS_DRY_3.y + 0.12));
  return min(min(dry, live), blast) < 0.01 || header;
}
