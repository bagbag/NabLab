// What is computed inside the engine, at the plane where it is sawn through: there the picture is the reading itself. Behind
// it water, steam, smoke and flames go on as deep as the metal lets them, along each line of sight; that depth is drawn.
struct Plane { @builtin(position) at: vec4f, @location(0) q: vec3f }
/** The planes: boiler with fire and smoke, the water's glass, both near cylinders. Left, right, low, high; and their z. */
const PLANES = array<vec4f, 4>(
  vec4f(1.10, LOCO_SMOKEBOX_TO + 0.20, 1.25, LOCO_CHIMNEY_TOP),
  vec4f(1.50, 1.68, LOCO_BOILER_GLASS),
  vec4f(LOCO_REAR_CYLINDER - 0.6, LOCO_REAR_CYLINDER + 0.92, LOCO_AXIS - 0.5, LOCO_WAYS_LIVE_5.y + 0.2),
  vec4f(LOCO_FRONT_CYLINDER - 0.6, LOCO_FRONT_CYLINDER + 0.6, LOCO_AXIS - 0.5, LOCO_WAYS_EXHAUST_1.y + 0.2));
const PLANE_AT = array<f32, 4>(-0.004, -0.058, LOCO_REAR_Z - 0.002, LOCO_FRONT_Z - 0.002);
@vertex fn plane_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Plane {
  let b = PLANES[k];
  let q = vec3f(select(b.x, b.y, (i & 1u) == 1u), select(b.z, b.w, i > 1u), PLANE_AT[k]);
  return Plane(shown_at(leaned(q, tilt())), q);
}
/** How far ahead the metal behind a place is, and how much of the pixel is free of metal before it. */
fn behind_at(at: vec4f) -> vec2f {
  var far = 0.0;
  var free = 0.0;
  let first = vec2i(at.xy - 0.5);
  for (var k = 0; k < 4; k++) {
    let d = textureLoad(deep, max(first + vec2i(k & 1, k >> 1u), vec2i(0)), 0);
    if (d < at.z * 1.00002) { far += NEAREST / max(d, 1e-5); free += 1.0; }
  }
  return vec2f(far / max(free, 1.0), 0.25 * free);
}
/** Into the engine's frame, for ways. */
fn upright_way(d: vec3f) -> vec3f {
  let t = tilt();
  return vec3f(vec2f(d.x + t * d.y, d.y - t * d.x) / sqrt(1.0 + t * t), d.z);
}
struct Fluid { light: vec3f, cover: f32 }
/** kg/s for what is only drawn from the draught, which was set by a grate of 1.85 m². */
const PER_GRATE = 1.85 / LOCO_FIREBOX_AREA;
fn before(front_: Fluid, back_: Fluid) -> Fluid { return Fluid(front_.light + (1.0 - front_.cover) * back_.light, front_.cover + (1.0 - front_.cover) * back_.cover); }
/** Steam is a thin bright mist: some of its light has the color of its pressure, and the metal behind stays to be seen. */
fn steam_tint(color: vec3f) -> vec3f { return mix(vec3f(0.72, 0.74, 0.76), 1.75 * light_of(color), 0.80 + 0.20 * view.heat); }
/** Flames in the box, along the line of sight through what fields/loco-fire.wgsl computes: soot glows by its heat and hides by its thickness. */
fn flames(q: vec3f, way: vec3f, long: f32) -> Fluid {
  var sum = Fluid(vec3f(0.0), 0.0);
  let steps = 24;
  // As deep in the box as in the chamber behind it, which is a little narrower: no step in the light where they meet.
  let step_ = min(long, 0.95 / max(-way.z, 0.5)) / f32(steps);
  let size = vec3f(FIRE_CELLS);
  let jitter = hash(q.xy * 971.0);
  let bright = FLAME_BRIGHT * eased();
  var warm = vec2f(0.0);
  for (var k = 0; k < steps; k++) {
    let at = (q + way * step_ * (f32(k) + jitter) - FIRE_LOW) / FIRE_CELL;
    if (at.z < 0.0 || any(at.xy < vec2f(0.0)) || any(at.xy > size.xy)) { continue; }
    // Since the last step all has gone on.
    let speed = textureSampleLevel(fire_speed, evenly, clamp(at, vec3f(0.5), size - 0.5) / size, 0.0).xyz;
    let load = textureSampleLevel(fire_load, evenly, clamp(at - speed * view.ahead / FIRE_CELL, vec3f(0.5), size - 0.5) / size, 0.0);
    warm += vec2f(load.z, 1.0);
    let a = 1.0 - exp(-FLAME_THICK * load.w * step_);
    sum.light += (1.0 - sum.cover) * a * bright * fire_glow(load.z);
    sum.cover += (1.0 - sum.cover) * a;
  }
  // The temperature view shows the mean over that way, and nothing where no gas is calculated.
  let shows = light_of(by_heat(1000.0 * warm.x / max(warm.y, 1.0) - 273.0));
  return Fluid(mix(sum.light, shows, view.heat), mix(sum.cover, min(warm.y, 1.0), view.heat));
}
/** Of soot, a metre; and against the light of the picture. */
const FLAME_THICK = 6.0;
const FLAME_BRIGHT = 5.5;
/** The flames are soft, and their sums are long: a picture half as large holds them (`fire_fragment`), made anew each time. */
@group(0) @binding(16) var fires: texture_2d<f32>;
const BOX = vec4f(LOCO_FIREBOX_BACK, LOCO_FIREBOX_END, LOCO_FIREBOX_GRATE.y - 0.1, LOCO_FIREBOX_CROWN.y); // left, right, low, high
@vertex fn fire_vertex(@builtin(vertex_index) i: u32) -> Plane {
  let q = vec3f(select(BOX.x, BOX.y, (i & 1u) == 1u), select(BOX.z, BOX.w, i > 1u), PLANE_AT[0]);
  return Plane(shown_at(leaned(q, tilt())), q);
}
@fragment fn fire_fragment(in: Plane) -> @location(0) vec4f {
  let at = 2.0 * in.at.xy;
  let world = sight(at);
  let own = NEAREST / in.at.z;
  let long = max(0.0, far_at(vec2i(at)) - own) * length(world);
  let out = flames(in.q, upright_way(normalize(world)), long);
  return vec4f(out.light, out.cover);
}
/** The flames at a place of the picture with metal this far behind them: of the four nearest, those that end as far off. */
fn fire_at(at: vec2f, far: f32) -> Fluid {
  let last = vec2i(textureDimensions(fires)) - 1;
  let q = 0.5 * at - 0.5;
  let first = vec2i(floor(q));
  let f = fract(q);
  var sum = vec4f(0.0);
  var weight = 0.0;
  for (var k = 0; k < 4; k++) {
    let step_ = vec2i(k & 1, k >> 1u);
    let there = clamp(first + step_, vec2i(0), last);
    let near = mix(1.0 - f, f, vec2f(step_));
    let w = near.x * near.y * exp(-30.0 * abs(far_at(2 * there + 1) - far)) + 1e-6;
    sum += w * textureLoad(fires, there, 0);
    weight += w;
  }
  return Fluid(sum.rgb / weight, sum.a / weight);
}
/** kg/s of steam at which the water boils hard, as under full draught. */
const HARD = 9.0;
/**
 * 0 to about 1, how hard the water boils here: on the hot plates, most over the firebox and where the fire's gas enters the
 * tubes, and all through it where the pressure falls. The heat is the computed one; 1950 kJ make a kilogram of steam of it.
 */
fn boils_at(x: f32) -> f32 {
  let left = gas_keeps(x);
  let walls = select(0.08 + 0.92 * left * left, 1.0, x < LOCO_FIREBOX_END);
  return min(1.3, (machine.warms / 1950.0 * walls + 0.7 * machine.flashes) / HARD);
}
/** Water and steam in the boiler: the level is the computed one, and level it stays. */
fn kettle(q: vec3f, way: vec3f, long: f32) -> Fluid {
  let boils_ = boils_at(q.x);
  let surface_ = water_at(q.x) + (0.0015 + 0.006 * boils_) * sin(q.x * 23.0 + 3.0 * view.time) * sin(q.x * 7.0 + 1.7 * view.time);
  let steam_ = steam_tint(steam_at(machine.bar));
  let under_ = surface_ - q.y;
  let falls = way.y;
  if (under_ < 0.0) {
    // Its mist drifts to the dome with what is drawn off there, from both sides.
    let to_dome = abs(q.x - LOCO_DOME_AT) + machine.drifts;
    let side = select(0.0, 11.0, q.x > LOCO_DOME_AT);
    let clouds = smoothstep(0.28, 0.72, soft3(vec3f(3.0 * to_dome, 8.0 * q.y, side)) * 0.62 + soft3(vec3f(8.0 * to_dome, 19.0 * q.y, side + 5.0)) * 0.38);
    // Even under the dome, where the two sides meet.
    let drift = mix(0.5, clouds, smoothstep(0.0, 0.35, abs(q.x - LOCO_DOME_AT)));
    let mist = 1.0 - exp(-min(long, 0.7) * 0.9);
    // Thin enough to see the plates and stays behind it, thick enough for its colour to be read.
    let steam_cover = 0.30 + 0.34 * mist * (0.35 + 1.3 * drift);
    let steam = Fluid(steam_ * steam_cover, steam_cover);
    // Seen from above, the line of sight meets the surface farther in.
    let meets = under_ / min(falls, -1e-4);
    if (falls < 0.0 && meets < long) {
      let p = q + way * meets;
      let churns = soft3(vec3f(p.x * 16.0, 2.6 * view.time, p.z * 16.0)) + 0.4 * soft3(vec3f(p.x * 30.0, 3.4 * view.time, p.z * 30.0)) - 0.2;
      let skin = mix(vec3f(0.060, 0.150, 0.190), vec3f(0.55, 0.66, 0.68), clamp(0.12 + 0.85 * smoothstep(0.45, 0.85, churns) * boils_at(p.x), 0.0, 1.0));
      let short_cover = 0.30 + 0.26 * (1.0 - exp(-meets * 0.9));
      let short = Fluid(steam_ * short_cover, short_cover);
      return before(short, Fluid(skin * 0.86, 0.86));
    }
    return steam;
  }
  // Light is lost on its way through the water, red first; what comes back is blue-green.
  let through = 1.0 - exp(-min(long, 0.75) * 2.6);
  var w = Fluid(mix(vec3f(0.050, 0.165, 0.235), vec3f(0.018, 0.070, 0.120), clamp(under_ / 1.1, 0.0, 1.0)) * 1.05, 0.40 + 0.50 * through);
  w.light *= w.cover;
  // Bubbles rise from the hot plates in columns that come and go; their number is that of the steam made. Seen at several
  // depths, by turns a swarm of fine ones and a few large ones, which are the faster.
  let column = soft3(vec3f(q.x * 4.0, q.y * 1.3 - 0.45 * view.time, 0.3 * view.time));
  let many = boils_ * (0.15 + 2.2 * smoothstep(0.35, 0.72, column));
  for (var k = 0; k < 4; k++) {
    let in_ = 0.012 + 0.11 * f32(k) * f32(k + 1) * 0.5;
    let s = in_ / max(0.05, -way.z);
    if (s > long) { break; }
    let p = q.xy + way.xy * s;
    let large = (k & 1) == 1;
    var scale = array<f32, 4>(52.0, 21.0, 36.0, 12.0)[k];
    let rises = array<f32, 4>(0.14, 0.24, 0.18, 0.31)[k];
    let g = vec2f(p.x + 0.014 * sin(p.y * 17.0 + 2.0 * view.time + f32(k)), p.y - rises * view.time) * scale;
    let i = floor(g);
    // It grows in as the boiling does, and does not pop up.
    let here = smoothstep(0.0, 0.1, select(0.75, 0.3, large) * many - hash(i + 21.0 + f32(k) * 7.0));
    if (here <= 0.0) { continue; }
    let chance = hash(i + 9.0) * hash(i + 4.0);
    let r = select(0.09 + 0.18 * chance, 0.08 + 0.34 * chance, large) * (0.4 + 0.6 * here);
    let d = g - i - 0.5 - (0.5 - r) * (vec2f(hash(i), hash(i + 3.0)) * 2.0 - 1.0);
    let far = length(d) / r;
    if (far > 1.0) { continue; }
    // A thin bright rim, and a small glint on the large ones, on the side of the sun.
    let glint = select(0.0, smoothstep(0.30, 0.05, length(d / r - vec2f(0.35, 0.38))), large);
    let shine = (0.16 + 0.42 * far * far * far + 0.6 * glint) * exp(-in_ * 3.0) * here;
    w.light += vec3f(0.50, 0.66, 0.68) * shine * 0.6;
    w.cover = max(w.cover, 0.35 * shine);
  }
  // The surface from the side: a bright line, and under it foam that thickens as the water boils.
  let foam = exp(-under_ * (48.0 - 24.0 * boils_)) * (0.3 + 0.7 * soft3(vec3f(q.x * 40.0, q.y * 40.0, 3.0 * view.time))) * (0.35 + 0.65 * boils_);
  w.light += vec3f(0.55, 0.66, 0.68) * (0.6 * foam + 0.6 * smoothstep(0.006, 0.0, under_));
  w.cover = clamp(w.cover + 0.4 * foam, 0.0, 1.0);
  return w;
}
/** `at` is the place in the picture, `far` how far ahead the metal behind it is. */
fn inside3(q: vec3f, way: vec3f, long: f32, at: vec2f, far: f32) -> Fluid {
  let p = q.xy;
  var out = Fluid(vec3f(0.0), 0.0);
  let tube = tube_at(p);
  if (tube < 1.0) {
    // The fire's gas in the row of tubes that the saw has opened.
    // As hot as what has just been calculated before its end.
    let end = vec3f((LOCO_FIREBOX_END - FIRE_LOW.x) / FIRE_CELL - 0.6, (max(p.y, LOCO_FIREBOX_FLOOR + FIRE_CELL) - FIRE_LOW.y) / FIRE_CELL, f32(FIRE_CELLS.z) - 2.0);
    let enters = 1000.0 * textureSampleLevel(fire_load, evenly, end / vec3f(FIRE_CELLS), 0.0).z - 273.0;
    let t = gas_at(p.x) + (enters - machine.fire) * gas_keeps(p.x);
    let glows = vec3f(0.008, 0.004, 0.003) + 5.0 * eased() * fire_glow(0.001 * t + 0.273);
    let runs = 0.70 + 0.6 * noise(vec2f(p.x * 4.0 - 6.0 * PER_GRATE * machine.draught * view.time, floor(p.y / 0.07) * 9.0));
    let mid_ = 1.0 - tube * tube;
    out = Fluid(mix(glows * runs * (0.35 + 1.5 * mid_) * 1.35, light_of(by_heat(t)), view.heat), mix(0.62, 1.0, view.heat));
  } else if (in_box(p)) {
    out = fire_at(at, far);
  } else if (in_pipe(p)) {
  } else if (in_smokebox(p)) {
    // The gas itself is one with the cloud over the chimney (fields/loco-cloud.wgsl).
    out = Fluid(light_of(by_heat(gas_at(LOCO_TUBES_END))) * view.heat, 0.85 * view.heat);
  } else if (in_boiler(p) && (p.x > LOCO_FIREBOX_FRONT || abs(p.y - LOCO_FIREBOX_DOOR) > 0.17)) {
    out = kettle(q, way, long);
    out = Fluid(mix(out.light, light_of(by_heat(machine.boiler_celsius)), 0.75 * view.heat), mix(out.cover, 1.0, 0.75 * view.heat));
  }
  return out;
}
const VALVE_BRASS = vec3f(0.48, 0.33, 0.15);
/** With Heat, as all metal whose °C is not worked out. */
const VALVE_GREY = vec3f(0.18, 0.19, 0.20);
/** Where a unit's piston and valve are, from its cylinder's middle. */
fn metal_of(u: u32) -> vec2f { return vec2f(piston_mid(u), valve_mid(u)) - BODIES[u].middle; }
/** The rear's intercepting valve, as `saddle_metal` takes it: fields/loco-flow.wgsl puts it after the strips. */
fn saddle_now() -> vec4f { return seen[arrayLength(&seen) - 1u]; }
/** The steam past the rear chest's end: spent before the intercepting valve, the receiver's behind it, live down to the reducing one. */
fn saddle_steam(p: vec2f) -> vec3f {
  let q = vec3f(p.x + LOCO_REAR_CYLINDER, p.y, LOCO_REAR_Z);
  let next = strip_at(STRIP_RECEIVER, along_receiver(q));
  if (p.y > LOCO_REAR_VALVE_Y + LOCO_BORES_RECEIVER) {
    return mix(next, strip_at(STRIP_LIVE, 1.0), smoothstep(REDUCER.x - REDUCER.y, REDUCER.x + REDUCER.y, p.y));
  }
  // Through the open valve one goes over into the other.
  let opens = saturate(saddle_now().x / LOCO_SADDLE_LIFTS);
  return mix(strip_at(STRIP_REAR_UNDER, 0.0), next, smoothstep(-0.002 - 0.1 * opens, 0.002 + 0.13 * opens, p.x - SADDLE_SEAT));
}
/**
 * The steam at a place of a unit's one volume (fields/loco-rooms.wgsl), for what fills it and for its dots: the engine's own
 * readings, each going over into the next where steam can pass. `hollow`: in the hole through the valve.
 */
fn room_steam(u: u32, p: vec2f, metal: vec2f, hollow: bool) -> vec3f {
  let b = BODIES[u];
  let f = i32(u);
  let share = 0.5 - p.x / (2.0 * LOCO_VALVE_CHEST);
  if (u == 0u && p.x > LOCO_VALVE_CHEST) { return saddle_steam(p); }
  if (p.y > b.seat) {
    // Between both of the front's pipes, and over the receiver where they pass each other.
    let ahead = u == 1u && (p.x > 0.19 || p.y > LOCO_WAYS_RECEIVER_5.y + LOCO_BORES_RECEIVER + 0.03);
    let live = abs(p.x - metal.y) < head_mid(b) && !hollow && !(ahead && p.y > b.top);
    let chest = strip_at(select(STRIP_REAR_UNDER, STRIP_REAR_CHEST, live || (u == 0u && p.y > b.top)) + f, share);
    let pipe = smoothstep(b.top - 0.14, b.top + 0.2, p.y);
    if (pipe == 0.0 || (live && ahead) || (u == 0u && !live && p.y < b.top)) { return chest; }
    let q = vec3f(p.x + b.middle, p.y, b.z);
    if (u == 0u) { return mix(chest, strip_at(STRIP_LIVE, along_live(q)), pipe); }
    if (ahead) { return mix(chest, strip_at(STRIP_EXHAUST, along_exhaust(q)), pipe); }
    return mix(chest, strip_at(STRIP_RECEIVER, along_receiver(q)), pipe);
  }
  let head = p.x > metal.x;
  let side = select(-1.0, 1.0, head);
  let end = strip_at(select(STRIP_REAR_CRANK, STRIP_REAR_HEAD, head) + 2 * f, (COVER - side * p.x) / max(0.01, COVER - 0.5 * LOCO_PISTON - side * metal.x));
  // Through a way that is open the pressure goes over into the chest's.
  let fresh = side * metal.y - (b.way - b.head);
  let spent = -side * metal.y - 0.004;
  let other = strip_at(select(STRIP_REAR_UNDER, STRIP_REAR_CHEST, fresh > 0.0) + f, share);
  return mix(end, other, smoothstep(0.0, 0.015, max(fresh, spent)) * smoothstep(b.roof - 0.05, b.seat, p.y));
}
/** What fills it: even everywhere, and darker only by its walls, so that no opening shows as a line. */
fn room_fill(u: u32, p: vec2f) -> Fluid {
  let b = BODIES[u];
  let metal = metal_of(u);
  let hollow = abs(p.y - b.valve) < HOLE + 0.008 && abs(p.x - metal.y) < HEAD_END;
  let walls = walls_at(u, p);
  // Below the way that boost opens its pipe goes on behind the metal.
  if (walls > 0.0 || (p.x > LOCO_VALVE_CHEST && p.y < LOCO_REAR_VALVE_Y - LOCO_BORES_RECEIVER - 0.05)) { return Fluid(vec3f(0.0), 0.0); }
  // Into the pipes it goes over into the look of their bores.
  var ends = 1.0 - smoothstep(b.top + 0.05, b.top + 0.5, p.y + max(0.0, select(p.x, -p.x, u == 1u) - 0.14));
  var free = min(piston_at(b, p, metal), select(heads_at(b, p, metal), 1.0, hollow));
  if (u == 0u && p.y < LOCO_SADDLE_PASSAGE + 0.05 && p.x > b.pipe) {
    ends = 1.0 - smoothstep(0.76, 0.90, p.x);
    if (p.x > LOCO_VALVE_CHEST) {
      let valve = saddle_metal(p, saddle_now());
      if (valve < 0.0) { return Fluid(mix(VALVE_BRASS, VALVE_GREY, view.heat) * mix(0.6, 1.0, smoothstep(0.0, 0.006, -valve)), 1.0); }
      free = min(free, valve);
    }
  }
  if (ends <= 0.0) { return Fluid(vec3f(0.0), 0.0); }
  let steam = room_steam(u, p, metal, hollow);
  let white = white_of(steam.z) * 0.18;
  let tint = light_of(steam_seen(steam)) * mix(0.62, 0.92, view.heat) * mix(mix(0.62, 1.0, view.heat), 1.0, smoothstep(0.0, 0.07, -max(walls, -free)));
  let cover = 0.94 * ends;
  return Fluid(mix(tint, vec3f(0.50, 0.53, 0.58), white) * cover, cover);
}
// ---- The steam's dots (fields/loco-flow.wgsl moves them): soft, each with a trail along the way it came.
const TRAIL_ENDS = TRAIL * TRAIL_PARTS;
struct Dot { at: vec3f, place: u32, along: f32, across: f32, out_: f32, flags: u32, share: f32, deep: f32, trail: array<vec2f, TRAIL> }
@group(0) @binding(28) var<storage, read> dots: array<Dot>;
/** m across a dot's half, and the pixels of the window that it has at least. */
const DOT_HALF = 0.0085;
const DOT_LEAST = 1.0;
/** A dot in the picture: pixels ahead of it and beside its trail, how much of it is left there, the trail's length and half its width, and its colour. */
struct Mote { @builtin(position) at: vec4f, @location(0) on: vec2f, @location(1) left: f32, @location(2) @interpolate(flat) size: vec2f, @location(3) @interpolate(flat) color: vec4f }
fn pixels(clip: vec4f) -> vec2f { return (vec2f(clip.x, -clip.y) / clip.w * 0.5 + 0.5) * eye.middle.zw; }
/** m that a dot of new steam lies deeper at a place: it goes round behind the valve's body, and bends there a little before. */
fn behind_body(k: u32, p: vec2f) -> f32 {
  let u = (dots[k].place - 1u) & 1u;
  let off = abs(p - vec2f(valve_mid(u), BODIES[u].valve));
  return select(0.0, 0.1 * smoothstep(TUBE + 0.05, TUBE + 0.003, off.y), dots[k].place < 3u && dots[k].flags > 1u && off.x < head_mid(BODIES[u]));
}
fn trail_place(k: u32, n: i32) -> vec2f { return select(dots[k].trail[clamp(n - 1, 0, i32(TRAIL) - 1)], dots[k].at.xy, n <= 0); }
/** The way on at one of its places, no longer than to the nearer of those beside it, so the curve never swings past one. */
fn trail_way(k: u32, n: i32) -> vec2f {
  let p = trail_place(k, n);
  let a = p - trail_place(k, n - 1);
  let b = trail_place(k, n + 1) - p;
  let way = 0.5 * (a + b);
  return way * min(1.0, min(length(a), length(b)) / max(length(way), 1e-6));
}
/** So many places back along dot `k`'s trail, on a curve through them all. */
fn trail_curve(k: u32, passed: f32) -> vec2f {
  let n = min(i32(passed), i32(TRAIL) - 1);
  let t = passed - f32(n);
  let a = trail_place(k, n);
  let b = trail_place(k, n + 1);
  return mix(a, b, t * t * (3.0 - 2.0 * t)) + t * (1.0 - t) * ((1.0 - t) * trail_way(k, n) - t * trail_way(k, n + 1));
}
/** The place `n` of `TRAIL_ENDS` back along dot `k`'s trail and the m to there, `most` at most. */
fn trail_at(k: u32, n: u32, most: f32) -> vec4f {
  let ends = f32(n) / f32(TRAIL_PARTS);
  var gone = 0.0;
  var passed = ends;
  for (var m = 0u; f32(m) < ends; m++) {
    let long = distance(trail_place(k, i32(m)), trail_place(k, i32(m) + 1));
    let part = min(min(1.0, ends - f32(m)), (most - gone) / max(long, 1e-6));
    gone += part * long;
    if (gone >= most) {
      passed = f32(m) + part;
      break;
    }
  }
  let p = trail_curve(k, passed);
  return vec4f(p, dots[k].at.z + dots[k].deep * passed / f32(TRAIL) - behind_body(k, p), gone);
}
fn trail_pixel(k: u32, n: u32, most: f32) -> vec2f { return pixels(shown_at(leaned(trail_at(k, n, most).xyz, tilt()))); }
@vertex fn dot_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Mote {
  var out = Mote(vec4f(0.0, 0.0, -1.0, 1.0), vec2f(0.0), 0.0, vec2f(0.0), vec4f(0.0));
  let place = dots[k].place;
  if (place == 0u) { return out; }
  // One in a few shows its way far back.
  let leads = k % LEADS == 0u;
  let most = select(0.012, 0.22, leads);
  let n = i / 2u;
  let here = trail_at(k, n, most);
  let clip = shown_at(leaned(here.xyz, tilt()));
  if (clip.w <= 0.0) { return out; }
  let whole = trail_at(k, TRAIL_ENDS, most).w;
  // A short one is straight: its places past its end all lie in one point.
  let ahead = trail_pixel(k, select(0u, max(n, 1u) - 1u, leads), most);
  let back = trail_pixel(k, select(TRAIL_ENDS, min(n + 1u, TRAIL_ENDS), leads), most);
  let way = select(vec2f(1.0, 0.0), (ahead - back) / max(distance(ahead, back), 1e-4), distance(ahead, back) > 1e-2);
  let scale = eye.right.w / clip.w;
  let half_ = max(DOT_LEAST * eye.ahead.w, select(0.34, 0.5, leads) * DOT_HALF * scale);
  // It thins to nothing toward where it came from; at rest it is a round dot.
  let left = 1.0 - here.w / max(whole, 5.0 * DOT_HALF);
  let aside = select(-half_, half_, (i & 1u) == 1u);
  let over = select(0.0, half_, n == 0u) - select(0.0, half_, n == TRAIL_ENDS);
  let px = pixels(clip) + way * over + vec2f(-way.y, way.x) * aside;
  let at = px / eye.middle.zw * 2.0 - 1.0;
  var steam: vec3f;
  if (place < 5u) {
    // In a unit's rooms, or in its valve's hollow.
    let u = (place - 1u) & 1u;
    steam = room_steam(u, dots[k].at.xy - vec2f(BODIES[u].middle, 0.0), metal_of(u), place > 2u);
  } else {
    steam = strip_at(array<i32, 4>(STRIP_DRY, STRIP_LIVE, STRIP_RECEIVER, STRIP_EXHAUST)[place - 5u], dots[k].share);
  }
  // Lighter than the fill under it, so that it stands out in its own colour; wet steam's is pale.
  let color = mix(steam_tint(steam_seen(steam)) * 1.35, vec3f(0.93, 0.95, 0.98), 0.08 + 0.45 * white_of(steam.z));
  let long = whole * scale;
  // Slow steam is faint.
  let strong = select(0.2, mix(0.3, 0.7, saturate(whole / 0.08)), leads) * dots[k].out_;
  out = Mote(vec4f(at.x * clip.w, -at.y * clip.w, clip.z, clip.w), vec2f(over - here.w * scale, aside), left, vec2f(long, half_), vec4f(color, strong));
  return out;
}
@fragment fn dot_fragment(in: Mote) -> @location(0) vec4f {
  let seen_ = behind_at(in_picture(in.at));
  if (seen_.y == 0.0) { discard; }
  let off = length(vec2f(max(0.0, max(in.on.x, -in.on.x - in.size.x)), in.on.y));
  let cover = in.color.a * in.left * smoothstep(in.size.y, 0.25 * in.size.y, off) * seen_.y;
  return vec4f(shone(in.color.rgb) * cover, cover);
}
/** In the last of the nozzle the steam turns white, as much as the jet over its mouth is: that one's own light, so no line parts them. */
fn whitens(p: vec2f) -> vec4f {
  let up = smoothstep(LOCO_NOZZLE_Y - 0.09, LOCO_NOZZLE_Y, p.y);
  if (up <= 0.0 || p.y > LOCO_NOZZLE_Y || !in_pipe(p)) { return vec4f(0.0); }
  let jet = vec3f(p.x, LOCO_NOZZLE_Y + STACK_FINE, 0.0);
  let its = seen_at(jet, false);
  let stops = 1.0 - exp(-2.0 * LOCO_NOZZLE_RADIUS * (its.thick.x + its.thick.y) * (1.0 - 0.85 * view.heat));
  return vec4f(shone(light_in(jet, its.thick, its.far)), 1.0) * up * stops;
}
@fragment fn plane_fragment(in: Plane) -> @location(0) vec4f {
  let at = in_picture(in.at);
  let seen_ = behind_at(at);
  if (seen_.y == 0.0) { discard; }
  let world = sight(at.xy);
  let way = upright_way(normalize(world));
  // Along the line of sight, m from this plane to the metal behind it.
  let long = max(0.0, (seen_.x - NEAREST / in.at.z) * length(world));
  var out = Fluid(vec3f(0.0), 0.0);
  let q = in.q;
  if (q.z > 0.5) {
    let u = u32(q.z > 0.5 * (LOCO_REAR_Z + LOCO_FRONT_Z));
    out = room_fill(u, q.xy - vec2f(BODIES[u].middle, 0.0));
  } else if (q.z < -0.05) {
    if (abs(q.x - shell_back(LOCO_BOILER_GLASS.x) + 0.12) < 0.013 && q.y < water_at(q.x)) { out = Fluid(vec3f(0.05, 0.22, 0.34), 0.75); }
  } else {
    let white = whitens(q.xy);
    if (white.a > 0.0) { return white * seen_.y; }
    out = inside3(q, way, long, at.xy, seen_.x);
  }
  return vec4f(shone(out.light), out.cover) * seen_.y;
}
/** The film's curve for light that comes on top of the finished picture. */
fn shone(light: vec3f) -> vec3f { return pow(exposed(light), vec3f(2.2)); }

// ---- Steam in the open air
struct Air { @builtin(position) at: vec4f, @location(0) q: vec3f }
// It is soft: a picture about 1280 wide holds it, made anew each time (`cloud`, `low`), and `air3` lays it between the metal.
// The cloud is in fields/loco-cloud.wgsl.
@group(0) @binding(30) var steamed: texture_2d<f32>;
@group(0) @binding(34) var tufted: texture_2d<f32>;
/** How many of the window's pixels, across, one of that picture stands for (as in runtime/field-steam.ts). */
fn coarse() -> f32 { return max(2.0, floor(eye.middle.z / 1280.0 + 0.5)); }
/** The middle of the one of them through which it looks and whose metal it takes. */
fn stands_for(soft: vec2i) -> vec2f { return floor(coarse() * (vec2f(soft) + 0.5)) + 0.5; }
/** The soft picture over the finished one, from the grass before the bank up. */
@vertex fn air3_vertex(@builtin(vertex_index) i: u32) -> Air {
  let q = vec3f(select(-34.0, 23.0, (i & 1u) == 1u), select(-6.0, 35.5, i > 1u), LOCO_FRONT_Z + 0.02);
  return Air(shown_at(leaned(q, tilt())), q);
}
/** Of the four soft pixels round it, those that end at metal as far off as here. Where they differ, by metal or by an edge in the
 * steam, it looks for itself. */
@fragment fn air3_fragment(in: Air) -> @location(0) vec4f {
  let at = in_picture(in.at).xy;
  let size = textureDimensions(steamed);
  let last = vec2i(size) - 1;
  let q = (at - stands_for(vec2i(0))) / coarse();
  let first = vec2i(floor(q));
  // Most of the picture is clear air: where all four are empty, so is what comes of them.
  let corner = (vec2f(first) + 1.0) / vec2f(size);
  if (all(textureGather(3, steamed, evenly, corner) + textureGather(3, tufted, evenly, corner) == vec4f(0.0))) { return vec4f(0.0); }
  let near_ = 1.0 / far_at(vec2i(at));
  let f = fract(q);
  var steam = vec4f(0.0);
  var puffs_ = vec4f(0.0);
  var weight = 0.0;
  var least = vec4f(1e9);
  var most = vec4f(-1e9);
  var apart = 0.0;
  for (var k = 0; k < 4; k++) {
    let step_ = vec2i(k & 1, k >> 1u);
    let there = clamp(first + step_, vec2i(0), last);
    let share = mix(1.0 - f, f, vec2f(step_));
    let off = 600.0 * abs(1.0 / far_at(vec2i(stands_for(there))) - near_);
    let w = share.x * share.y * exp(-off) + 1e-6;
    let its = textureLoad(steamed, there, 0);
    steam += w * its;
    puffs_ += w * textureLoad(tufted, there, 0);
    weight += w;
    least = min(least, its);
    most = max(most, its);
    apart = max(apart, off);
  }
  steam /= weight;
  puffs_ /= weight;
  if (any(most - least > vec4f(AGREES)) || (most.a > 0.0 && apart > 0.003)) { steam = cloud_at(at); }
  return puffs_ + (1.0 - puffs_.a) * steam;
}
/** Of full light: by so much the four may differ. What is between them is off by a small part of that. */
const AGREES = 0.03;
