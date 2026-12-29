// The exhaust from the nozzle to the sky, shared by the shaders that move it (fields/loco-chimney.wgsl up to the rim and
// fields/loco-exhaust.wgsl over it) and the one that draws it (fields/loco-cloud.wgsl). runtime/loco-exhaust.ts puts in
// front where nozzle, chimney and smokebox are, the box of air, `AIR_*`, and the finer one in it round smokebox and
// chimney, `STACK_*`. Places are the engine's, m: x ahead, y up from the rail, z toward the eye.
// A frosty evening: steam stays white for long, but its last traces dry at once, which keeps its edges crisp.
const COOL = 0.0; // °C of the air
const DAMP = 0.6; // its relative humidity

// ---- The box of air: cells are finest at the rim and grow evenly away from it.
/** By which share of the finest cell each next one is wider. */
fn air_growth(d: vec3f) -> vec3f { return select(AIR_AFTER, AIR_BEFORE, d < vec3f(0.0)); }
/** The ballast's height beside the track, and the bank's. */
fn ground_at(z: f32) -> f32 { return -0.25 - 0.48 * max(0.0, abs(z) - 1.7); }
fn air_place(cell: vec3f) -> vec3f {
  let q = cell - AIR_RIM;
  return MOUTH + AIR_FINE * q * (1.0 + 0.5 * air_growth(q) * abs(q));
}
fn air_cell(p: vec3f) -> vec3f {
  let d = (p - MOUTH) / AIR_FINE;
  return AIR_RIM + 2.0 * d / (1.0 + sqrt(1.0 + 2.0 * air_growth(d) * abs(d)));
}
/** m that the cells there are wide, their three sides taken together. */
fn air_wide(cell: vec3f) -> f32 {
  let w = 1.0 + air_growth(cell - AIR_RIM) * abs(cell - AIR_RIM);
  return AIR_FINE * pow(w.x * w.y * w.z, 1.0 / 3.0);
}

// ---- What the engine sends up, and the chimney it goes through.
/** `speed`: of the whole stream at the rim, m/s; `steam`: how much of its kg is steam; `soot`: how black its gas is. `mean`: of
 * the steam, kg/s, over some beats. `hot`: °C of the steam, over some beats. `lift`: m/s² of exhaust that is not mixed yet.
 * `heavy`: how much of it by weight the flow's exhaust stands for. `fill`: how much faster the wide cells at the rim must
 * blow, which cover the round bore only nearly, to let the same through. `outlets`: the other places where steam comes out,
 * as they blow now. */
struct Stream { speed: f32, steam: f32, soot: f32, mean: f32, hot: f32, lift: f32, heavy: f32, fill: f32, outlets: array<Outlet, OUTLETS> }
/** The table of eddies is read askew: in line with the box, its cells would show as level and upright edges. */
const ASKEW = mat3x3f(0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6);
/** Three smooth chances at once, about -1 to 1, a new one in each unit: the same table stirs the air as small eddies. */
fn uneven(p: vec3f) -> vec3f { return textureSampleLevel(eddies, evenly, ASKEW * p / 16.0, 0.0).xyz * ASKEW; }
/** How wide chimney and bell are at a height. */
fn bore_at(y: f32) -> f32 {
  if (y > WAIST_AT) { return mix(WAIST, OPENING, min(1.0, (y - WAIST_AT) / (MOUTH.y - WAIST_AT))); }
  let half_ = 0.5 * (BELL_AT + WAIST_AT);
  return select(mix(BELL, BELL_HALF, saturate((y - BELL_AT) / (half_ - BELL_AT))), mix(BELL_HALF, WAIST, (y - half_) / (WAIST_AT - half_)), y > half_);
}
/** How wide the stream is: a cone out of the nozzle, then the bore. */
fn stream_radius(y: f32) -> f32 {
  return select(bore_at(y), mix(JET, WAIST, (y - NOZZLE_AT) / (WAIST_AT - NOZZLE_AT)), y < WAIST_AT);
}
fn stack_place(cell: vec3f) -> vec3f { return STACK_LOW + STACK_FINE * cell; }
fn stack_cell(p: vec3f) -> vec3f { return (p - STACK_LOW) / STACK_FINE; }
/** The near half of smokebox and chimney is sawn away, and what fills it: only the stream itself stays round. */
fn uncut(p: vec3f) -> f32 {
  if (p.z < 0.0 || p.y > MOUTH.y) { return 1.0; }
  return smoothstep(1.03, 0.90, length(p.xz - MOUTH.xz) / stream_radius(p.y)) * step(NOZZLE_AT, p.y);
}
/** Whether a place is up the chimney. */
fn in_bore(p: vec3f) -> bool { return p.y < MOUTH.y && p.y > WAIST_AT && length(p.xz - MOUTH.xz) < bore_at(p.y); }
/** Which part of what is at a place the fine cells hold: all of it in smokebox and chimney and at the rim, then ever less, so
 * that the stream passes to the wide cells in free air. */
fn in_stack(p: vec3f) -> f32 {
  if (p.y < MOUTH.y) {
    let drum = p.y < SMOKEBOX.w && p.x > SMOKEBOX.x && p.x < SMOKEBOX.y && length(vec2f(p.y - SMOKEBOX_MIDDLE, p.z)) < SMOKEBOX.w - SMOKEBOX_MIDDLE;
    return f32(drum || in_bore(p));
  }
  let high = STACK_LOW + STACK_FINE * STACK_CELLS;
  let aside = min(min(p.x - STACK_LOW.x, high.x - p.x), high.z - abs(p.z));
  return smoothstep(high.y - 0.1, MOUTH.y + 0.25, p.y) * smoothstep(0.03, 0.35, aside);
}

// ---- The other places where steam comes out
/** Where from; for how many m it is only drawn; which way; kg/s; and how fast it left, m/s. A jet widens and slows down on its
 * way: the air takes it over where it is no faster than what the chimney blows. */
struct Outlet { place: vec3f, long: f32, way: vec3f, much: f32, fast: f32 }

// ---- Engine and tender, roughly: the exhaust goes over them and round them, and lies in their shade.
/** How high they stand at a place along the train, m over the rail. */
fn train_top(x: f32) -> f32 {
  if (x < TRAIN_TANK.x || x > 15.4) { return -9.0; }
  if (x < TRAIN_CAB.x) { return TRAIN_TANK.y; }
  if (x < TRAIN_CAB.y) { return TRAIN_CAB.z; }
  return select(4.3, 2.6, x > SMOKEBOX.y + 0.1);
}

// ---- What is to be seen of it
/** kg of steam that a kg of moist air can hold. */
fn saturated(celsius: f32) -> f32 {
  let share = min(1.0, 0.00603 * exp(17.62 * celsius / (243.1 + celsius)));
  return 0.622 * share / (1.0 - 0.378 * share);
}
/** kg of exhaust in a kg of air for each part of it in the flow, which moves less of it than there is (`stream_on`). */
fn by_weight(share: f32) -> f32 { return stream.heavy / (1.0 + (stream.heavy - 1.0) * share); }
/** kg of drops in a kg of air, once the steam in it has settled, from steam and flue gas of so many °C: the hot gas keeps it
 * clear until much cool air has come in, and what condenses warms it again. */
fn settled_drops(load: vec4f, hot: f32, flue: f32) -> f32 {
  let k = by_weight(load.x);
  return drops_in(k * load.x, k * load.y, hot, flue);
}
/** The same from the kg of exhaust and of its steam in a kg of air. */
fn drops_in(share: f32, steam: f32, hot: f32, flue: f32) -> f32 {
  let gas = share - steam;
  // J/(kg K) of steam, flue gas and air, and J/kg to boil water at such heat.
  let keeps = 1950.0 * steam + 1100.0 * gas + 1006.0 * (1.0 - share);
  let dry = COOL + (1950.0 * steam * (hot - COOL) + 1100.0 * gas * (flue - COOL)) / keeps;
  let water = steam + (1.0 - share) * DAMP * saturated(COOL);
  if (water <= saturated(dry)) { return 0.0; }
  let warms = 2.48e6 / keeps;
  var drops = 0.0;
  for (var n = 0; n < 4; n++) {
    let celsius = dry + warms * drops;
    let holds = saturated(celsius);
    let more = holds * 4283.0 / ((243.1 + celsius) * (243.1 + celsius));
    drops = max(0.0, drops + (water - holds - drops) / (1.0 + warms * more));
  }
  return drops;
}
/** The drops grow and dry toward what the air there holds, but not at once: those that left the nozzle last until the
 * chimney's hot gas has mixed with air, whose dry share takes the last ones quickly. In a slow draught both take as long as
 * the way up the chimney and half a metre do, or the stream would end in it and begin anew at the rim. */
fn settling(load: vec4f, flue: f32, dt: f32) -> f32 {
  let holds = settled_drops(load, stream.hot, flue);
  let metre = 1.0 / max(stream.speed, 0.05); // s
  let dries = mix(0.05, max(1.0, (MOUTH.y - NOZZLE_AT) * metre), smoothstep(0.6, 0.95, load.x));
  return mix(holds, load.w, exp(-dt / select(dries, max(0.1, 0.5 * metre), holds > load.w)));
}
/** How much light a metre stops: drops (x) and soot (y). The many grains of the smoke
 * make fine drops, under 2 µm: they stop about 2100 m2 a kg, in air of 1.28 kg/m3. Soot stops at most 30 a
 * metre: more looks the same and hides nothing else. */
fn thickness(load: vec4f) -> vec2f {
  return vec2f(min(45.0, 2700.0 * load.w), 70.0 * load.z / (1.0 + 2.3 * load.z));
}
/** Of that, how much is lost to the light: drops turn it and mostly pass it on; soot takes it in. */
const DIMS = vec2f(0.42, 1.0);
