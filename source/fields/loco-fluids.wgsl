// What is computed inside the engine, at the plane where it is sawn through: there the picture is the reading itself. Behind
// it water, steam, smoke and flames go on as deep as the metal lets them, along each line of sight; that depth is drawn.
const RIM = 0.010; // m that fluids reach under the sawn metal

struct Plane { @builtin(position) at: vec4f, @location(0) q: vec3f }
/** The planes: left, right, low, high; and their z. */
const PLANES = array<vec4f, 4>(vec4f(0.38, 1.34, 1.24, 2.00), vec4f(2.55, 10.25, 1.00, 4.02), vec4f(6.90, 8.14, 0.36, 1.18), vec4f(2.50, 2.58, 2.70, 3.00));
const PLANE_AT = array<f32, 4>(-0.004, -0.004, CYLINDER_AT - 0.002, -0.058);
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
fn before(front_: Fluid, back_: Fluid) -> Fluid { return Fluid(front_.light + (1.0 - front_.cover) * back_.light, front_.cover + (1.0 - front_.cover) * back_.cover); }
/** Steam is a thin bright mist: some of its light has the color of its pressure, and the metal behind stays to be seen. */
fn steam_tint(bar: f32) -> vec3f { return mix(vec3f(0.42, 0.44, 0.45), 1.40 * light_of(steam_at(bar)), 0.68 + 0.32 * view.heat); }
fn steam_mist(bar: f32, p: vec2f, thick: f32) -> Fluid {
  let wisps = soft3(vec3f(p * 13.0 + vec2f(0.5 * view.time, 0.0), 0.9 * view.time)) * 0.65 + soft3(vec3f(p * 31.0 - vec2f(0.8 * view.time, 0.0), 1.4 * view.time)) * 0.35;
  let cover = mix(thick * (0.62 + 0.76 * wisps), 0.85, 0.8 * view.heat);
  return Fluid(steam_tint(bar) * cover, cover);
}
/** Flames in the box: hot gas from the bed, round the end of the arch and on to the tubes, followed along the line of sight. */
fn flames(q: vec3f, way: vec3f, long: f32) -> Fluid {
  var sum = Fluid(vec3f(0.0), 0.0);
  let t = view.time;
  let steps = 18;
  let step_ = min(long, 1.2) / f32(steps);
  let jitter = hash(q.xy * 971.0);
  let heat = smoothstep(500.0, 1250.0, machine.fire) * (1.0 - machine.plug);
  for (var k = 0; k < steps; k++) {
    let p = q + way * step_ * (f32(k) + jitter);
    if (p.z < -0.56 || p.x < 2.74 || p.x > 4.60 || p.y > 2.70) { break; }
    let top = grate(p.x) + 0.10 + 0.0022 * (machine.bed + machine.fresh);
    if (p.y < top - 0.06) { continue; }
    let up = clamp((p.y - top) / 1.05, 0.0, 1.0);
    // The arch keeps them back in front; they lean to its end and over it.
    let arch = 1.855 + 0.33 * (4.575 - p.x);
    let above = smoothstep(-0.03, 0.12, p.y - arch) * step(3.70, p.x);
    let lean = vec3f(p.x + 0.40 * up * (1.0 - above) - 0.5 * above * (p.y - 2.1), p.y, p.z);
    let rise = vec3f(0.35 * above * t, -(1.5 + 0.5 * machine.draught) * t, 0.0);
    let wave = soft3(lean * vec3f(4.2, 1.9, 4.2) + rise * vec3f(1.6, 1.2, 1.0));
    // Where even the finest waves could not make a flame, none are looked up.
    let needs = 0.52 - 0.20 * (1.0 - up) + 0.13 * up;
    if (0.55 * wave + 0.45 < needs) { continue; }
    let lick = soft3(lean * vec3f(10.0, 4.4, 10.0) + rise * 2.1 + 3.0 * wave);
    if (0.55 * wave + 0.33 * lick + 0.12 < needs) { continue; }
    let hair = soft3(lean * vec3f(24.0, 10.0, 24.0) + rise * 4.0 + 2.0 * lick);
    let body_ = 0.55 * wave + 0.33 * lick + 0.12 * hair;
    let thick = smoothstep(0.52, 0.80, body_ + 0.20 * (1.0 - up) - 0.13 * up);
    let core = thick * (1.0 - 0.7 * up);
    let color = mix(vec3f(1.0, 0.135, 0.012), vec3f(1.0, 0.48, 0.105), smoothstep(0.1, 0.6, core)) + vec3f(0.0, 0.32, 0.18) * smoothstep(0.6, 1.0, core);
    let a = 1.0 - exp(-thick * step_ * 5.5);
    sum.light += (1.0 - sum.cover) * color * (0.55 + 1.9 * core * core) * a * heat;
    // They hide little of what is behind them.
    sum.cover += (1.0 - sum.cover) * a * 0.55;
    if (sum.cover > 0.97) { break; }
  }
  return sum;
}
/** The flames are soft, and their sums are long: a picture half as large holds them (`fire_fragment`), made anew each time. */
@group(0) @binding(16) var fires: texture_2d<f32>;
const BOX = vec4f(2.70, 4.64, 1.25, 2.74); // the firebox: left, right, low, high
@vertex fn fire_vertex(@builtin(vertex_index) i: u32) -> Plane {
  let q = vec3f(select(BOX.x, BOX.y, (i & 1u) == 1u), select(BOX.z, BOX.w, i > 1u), PLANE_AT[1]);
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
/** Water and steam in the boiler: the level is the computed one, and level it stays. */
fn kettle(q: vec3f, way: vec3f, long: f32) -> Fluid {
  let surface_ = CEILING + water_up() - tilt() * (q.x - 3.70) + 0.004 * sin(q.x * 23.0 + 3.0 * view.time) * sin(q.x * 7.0 + 1.7 * view.time);
  let steam_ = steam_tint(machine.bar);
  let drift = soft3(vec3f(q.xy * 3.5 + vec2f(0.12 * view.time, -0.08 * view.time), 0.2 * view.time)) * 0.6 + soft3(vec3f(q.xy * 9.0 - vec2f(0.2 * view.time, 0.0), 0.3 * view.time)) * 0.4;
  let mist = 1.0 - exp(-min(long, 0.7) * 0.9);
  // Thin enough to see the plates and stays behind it, thick enough for its colour to be read.
  let steam_cover = 0.12 + 0.34 * mist * (0.35 + 1.3 * drift);
  let steam = Fluid(steam_ * steam_cover, steam_cover);
  let under_ = surface_ - q.y;
  let falls = way.y;
  if (under_ < 0.0) {
    // Seen from above, the line of sight meets the surface farther in.
    let meets = under_ / min(falls, -1e-4);
    if (falls < 0.0 && meets < long) {
      let p = q + way * meets;
      let boils = soft3(vec3f(p.x * 16.0, 2.6 * view.time, p.z * 16.0)) * smoothstep(5.6, 4.4, p.x) + 0.4 * soft3(vec3f(p.x * 30.0, 3.4 * view.time, p.z * 30.0));
      let skin = mix(vec3f(0.060, 0.150, 0.190), vec3f(0.55, 0.66, 0.68), clamp(0.18 + 0.75 * smoothstep(0.45, 0.85, boils), 0.0, 1.0));
      let short_cover = 0.12 + 0.26 * (1.0 - exp(-meets * 0.9));
      let short = Fluid(steam_ * short_cover, short_cover);
      return before(short, Fluid(skin * 0.86, 0.86));
    }
    return steam;
  }
  // Light is lost on its way through the water, red first; what comes back is blue-green.
  let through = 1.0 - exp(-min(long, 0.75) * 2.6);
  var w = Fluid(mix(vec3f(0.050, 0.165, 0.235), vec3f(0.018, 0.070, 0.120), clamp(under_ / 1.1, 0.0, 1.0)) * 1.05, 0.40 + 0.50 * through);
  w.light *= w.cover;
  // Bubbles rise from the hot walls, at several depths; most over the firebox, the more the fire is drawn.
  let much = (0.30 + 0.70 * smoothstep(5.8, 4.6, q.x)) * clamp(0.35 + 0.35 * machine.draught, 0.0, 1.0);
  for (var k = 0; k < 4; k++) {
    let in_ = 0.012 + 0.11 * f32(k) * f32(k + 1) * 0.5;
    let s = in_ / max(0.05, -way.z);
    if (s > long) { break; }
    let p = q.xy + way.xy * s;
    let scale = 22.0 + 9.0 * f32(k);
    let g = vec2f(p.x + 0.012 * sin(p.y * 17.0 + f32(k)), p.y - (0.16 + 0.05 * f32(k)) * view.time) * scale;
    let i = floor(g);
    let r = 0.07 + 0.27 * hash(i + 9.0) * hash(i + 4.0);
    let d = g - i - 0.5 - 0.36 * (vec2f(hash(i), hash(i + 3.0)) * 2.0 - 1.0);
    let far = length(d) / r;
    if (hash(i + 21.0 + f32(k) * 7.0) > 0.62 * much || far > 1.0) { continue; }
    // A bright rim, a small glint on the side of the sun.
    let glint = smoothstep(0.35, 0.05, length(d / r - vec2f(0.35, 0.38)));
    let shine = (0.14 + 0.55 * far * far * far + 1.3 * glint) * exp(-in_ * 3.0);
    w.light += vec3f(0.50, 0.66, 0.68) * shine * 0.62;
    w.cover = max(w.cover, 0.35 * shine);
  }
  // The surface from the side: a bright line with foam under it.
  let foam = exp(-under_ * 34.0) * (0.3 + 0.7 * soft3(vec3f(q.x * 40.0, q.y * 40.0, 3.0 * view.time)));
  w.light += vec3f(0.55, 0.66, 0.68) * (0.55 * foam + 0.6 * smoothstep(0.006, 0.0, under_));
  w.cover = clamp(w.cover + 0.4 * foam, 0.0, 1.0);
  return w;
}
/** `at` is the place in the picture, `far` how far ahead the metal behind it is. */
fn inside3(q: vec3f, way: vec3f, long: f32, at: vec2f, far: f32) -> Fluid {
  let p = q.xy;
  var out = Fluid(vec3f(0.0), 0.0);
  let pipe_ = min(max(blast_of(p) - 0.070, p.y - 2.10), nozzle_of(p)) - RIM;
  let live = min(live_of(p) - 0.046, mouth_of(p)) - RIM * 0.6;
  let smoke = min(smoke_of(p), stack_of(p)) - RIM;
  let room = room_of(p) - RIM;
  if (nest_of(p) < 0.0 && row_of(p) < 0.0222 && p.x > TUBE_A - 0.02) {
    // The fire's gas in the row of tubes that the saw has opened.
    let t = gas_at(p.x);
    let glows = light_of(mix(vec3f(0.110, 0.080, 0.075), vec3f(0.96, 0.44, 0.13), smoothstep(420.0, 1150.0, t)));
    let runs = 0.70 + 0.6 * noise(vec2f(p.x * 4.0 - 6.0 * machine.draught * view.time, floor((p.y - 1.960) / 0.067 + 0.5) * 9.0));
    let mid_ = 1.0 - pow(row_of(p) / 0.0222, 2.0);
    out = Fluid(mix(glows * runs * (0.35 + 1.5 * mid_) * 1.35, light_of(by_heat(t)), view.heat), mix(0.62, 1.0, view.heat));
  } else if (room < 0.0) {
    out = fire_at(at, far);
    out = Fluid(mix(out.light, light_of(by_heat(mix(machine.fire, gas_at(p.x), 0.5))), 0.85 * view.heat), mix(out.cover, 1.0, 0.85 * view.heat));
  } else if (live < 0.0) {
    out = steam_mist(machine.chest_bar, p, 0.46);
  } else if (pipe_ < 0.0) {
    out = steam_mist(machine.pipe, p, 0.55);
  } else if (smoke < 0.0) {
    let t = gas_at(9.0);
    let swirl = soft3(vec3f(p.x * 3.0 - 1.2 * view.time, p.y * 3.0 - 0.5 * view.time, 0.4 * view.time)) * 0.65 + soft3(vec3f(p * 8.0 - vec2f(1.6 * view.time, 0.0), view.time)) * 0.35;
    let haze_ = 1.0 - exp(-min(long, 0.7) * (0.35 + 1.6 * swirl));
    out = Fluid(vec3f(0.060, 0.056, 0.054) * haze_, 0.75 * haze_);
    let along_ = (p.y - 2.18) / 1.82;
    if (along_ > 0.0) {
      // The blast up the chimney, that draws the smoke along.
      let a = (p.x - STACK) / (0.050 + 0.155 * along_);
      let blows = clamp(max(6.0 * machine.pipe - 6.05, 0.0) + 0.7 * machine.puff + 0.25 * machine.blower, 0.0, 1.0);
      let rolls = soft3(vec3f(p.x * 12.0, p.y * 4.5 - 11.0 * view.time, 0.7 * view.time)) * 0.6 + soft3(vec3f(p.x * 26.0, p.y * 11.0 - 21.0 * view.time, view.time)) * 0.4;
      let j = clamp(exp(-1.5 * a * a) * (0.25 + 1.3 * rolls) * blows, 0.0, 0.9);
      out = before(Fluid(vec3f(0.66, 0.68, 0.70) * j, j), out);
    }
    out = Fluid(mix(out.light, light_of(by_heat(t + 60.0 * (swirl - 0.5))), 0.85 * view.heat), mix(out.cover, 1.0, 0.85 * view.heat));
  } else if (min(shell_of(p), max(domes_of(p) + PLATE, 2.9 - p.y)) - RIM < 0.0) {
    out = kettle(q, way, long);
    out = Fluid(mix(out.light, light_of(by_heat(machine.boiler_celsius)), 0.75 * view.heat), mix(out.cover, 1.0, 0.75 * view.heat));
  }
  return out;
}
/** Steam in the near cylinder, its ports and its chest, cell by cell. */
fn cylinder3(q: vec3f, long: f32) -> Fluid {
  let p = q.xy;
  let k = column(p.x);
  var bar = -1.0;
  let bore = block(p, vec4f(7.1575, 7.8825, AXIS - 0.207, AXIS + 0.207), 0.0);
  let v = p - vec2f(valve_mid(), CHEST_FOOT);
  if (bore < 0.0) {
    let face = piston_mid();
    let edge = column(face);
    bar = select(bar_in(k, 8, edge + 3.6, 73.0), bar_in(k, 8, 16.0, edge - 4.4), p.x > face);
  } else if (p.y > CHEST_FOOT - 0.002) {
    if (block(p, vec4f(NEAR_AT - 0.5500, NEAR_AT + 0.5500, CHEST_FOOT - 0.01, CHEST_TOP), 0.0) < 0.0) {
      bar = select(machine.chest_bar, machine.pipe, abs(v.x) < 0.3705 && v.y < 0.072);
    }
  } else {
    for (var side = -1.0; side < 2.0; side += 2.0) {
      if (abs(p.x - NEAR_AT - side * 0.3875) < 0.026 && p.y > AXIS + 0.19) { bar = cell_bar(i32(45.0 - side * 31.0), 17); }
    }
    if (abs(p.x - NEAR_AT) < 0.055 && p.y > 0.845) { bar = machine.pipe; }
  }
  if (bar < 0.0) { return Fluid(vec3f(0.0), 0.0); }
  return steam_mist(bar, p, 0.40 + 0.16 * (1.0 - exp(-long * 6.0)));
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
    out = cylinder3(q, long);
  } else if (q.x < 2.0) {
    if (tank_of(q.xy) - RIM < 0.0) {
      let under_ = 1.66 - tilt() * (q.x - 0.8) - q.y;
      if (under_ > 0.0) {
        let c = 0.45 + 0.45 * (1.0 - exp(-min(long, 1.0) * 2.2));
        out = Fluid(mix(vec3f(0.022, 0.085, 0.115), vec3f(0.42, 0.55, 0.58), 0.6 * smoothstep(0.007, 0.001, under_)) * c, c);
      }
    }
  } else if (q.x < 2.60 && q.z < -0.05) {
    if (q.y < CEILING + water_up() + tilt() * 1.16) { out = Fluid(vec3f(0.05, 0.22, 0.34), 0.75); }
  } else {
    out = inside3(q, way, long, at.xy, seen_.x);
  }
  return vec4f(shone(out.light), out.cover) * seen_.y;
}
/** The film's curve for light that comes on top of the finished picture. */
fn shone(light: vec3f) -> vec3f { return pow(exposed(light), vec3f(2.2)); }

// ---- Steam in the open air
struct Air { @builtin(position) at: vec4f, @location(0) q: vec3f, @location(1) @interpolate(flat) which: u32 }
struct Puff { at: vec2f, wide: f32, much: f32, soot: f32 }
/** The k-th newest puff of the chimney as it hangs there now; `much` is 0 for one that is not to be seen. */
fn puff_of(k: i32) -> Puff {
  let newest = i32(machine.head);
  let slot = ((newest >> 1u) - k + PUFFS / 2) % (PUFFS / 2) * 2;
  let left_ = 0.5 * (puffs[slot] + puffs[slot + 1]);
  if (left_.x < 0.05) { return Puff(vec2f(0.0), 1.0, 0.0, 0.0); }
  let runs = clamp(abs(machine.speed) / 3.5, 0.0, 1.0);
  let age = f32((newest - slot + PUFFS) % PUFFS) * PUFF_TIME + machine.mark;
  let chance = hash(vec2f(f32(slot), 3.0)) - 0.5;
  var back = machine.place - puffs[slot].w;
  back -= HILL_LONG * round(back / HILL_LONG);
  return Puff(
    vec2f(STACK - 0.85 * back - 0.2 * age * age + 0.35 * chance * age,
      4.0 + (1.15 * (1.0 - exp(-age / 0.35)) + 0.1 * age) * mix(0.75, 0.32, runs) * (1.0 + 0.3 * chance)),
    (0.20 + 0.50 * (1.0 - exp(-age / 0.9)) + 0.10 * age) * mix(1.0, 0.75, runs),
    min(2.4, 1.8 * left_.x) * exp(-age / mix(1.3, 0.9, runs)) * min(1.0, 0.4 + age * 6.0),
    min(1.0, left_.z / 8.0));
}
const PUFFS_SEEN = 48;
@vertex fn air3_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Air {
  var boxes = array<vec4f, 3>(vec4f(-6.0, 12.5, 3.55, 9.5), vec4f(6.2, 8.9, -0.32, 0.36), vec4f(2.9, 6.4, 3.4, 5.6));
  var b = boxes[k];
  if (k == 0u) {
    // Only as far as there are puffs: the rest of the sky needs no look.
    var low = vec2f(100.0);
    var high = vec2f(-100.0);
    for (var n = 0; n < PUFFS_SEEN; n++) {
      let one = puff_of(n);
      if (one.much < 0.004) { continue; }
      low = min(low, one.at - 2.45 * one.wide);
      high = max(high, one.at + 2.45 * one.wide);
    }
    low = clamp(low, b.xz, b.yw);
    high = clamp(high, low, b.yw);
    b = vec4f(low.x, high.x, low.y, high.y);
  } else if (k == 2u && machine.safety + machine.whistle <= 0.0) { b = vec4f(0.0); }
  let q = vec3f(select(b.x, b.y, (i & 1u) == 1u), select(b.z, b.w, i > 1u), select(-0.02, CYLINDER_AT + 0.02, k == 1u));
  return Air(shown_at(leaned(q, tilt())), q, k);
}
/** How thick the chimney's puffs lie over a place, and how sooty they are. */
fn puffs_at(q: vec2f) -> vec2f {
  var thick = 0.0;
  var dark = 0.0;
  for (var k = 0; k < PUFFS_SEEN; k++) {
    let one = puff_of(k);
    let d = (q - one.at) / one.wide;
    let far = dot(d, d);
    if (one.much == 0.0 || far > 6.0) { continue; }
    let w = one.much * exp(-1.6 * far);
    thick += w;
    dark += w * one.soot;
  }
  return vec2f(thick, dark / max(thick, 0.001));
}
@fragment fn air3_fragment(in: Air) -> @location(0) vec4f {
  let at = in_picture(in.at);
  let free = behind_at(at).y;
  if (free == 0.0) { discard; }
  let q = in.q.xy;
  let way = normalize(sight(at.xy));
  // Steam sends light on forward: it shines where the sun stands behind it.
  let onward_ = 0.55 + 1.6 * pow(max(0.0, dot(way, eye.sun.xyz)), 3.0);
  if (in.which == 1u) {
    let much = clamp(12.0 * machine.cocks, 0.0, 0.9);
    let blows = max(vent(q, vec2f(7.077, 0.27), vec2f(-0.55, -0.83), 0.62, much), vent(q, vec2f(7.963, 0.27), vec2f(0.55, -0.83), 0.62, much));
    return vec4f(shone(SUNLIGHT * 0.20 * onward_ + vec3f(0.26, 0.29, 0.33)), 1.0) * blows * 0.85 * free;
  }
  if (in.which == 2u) {
    let blows = max(vent(q, vec2f(DOME, 3.95), vec2f(0.0, 1.0), 1.6, machine.safety), vent(q, vec2f(3.40, 3.44), vec2f(-0.12, 0.99), 1.3, 0.9 * machine.whistle * smoothstep(1.0, 6.0, machine.bar)));
    // As thick as two such jets, one behind the other.
    return vec4f(shone(SUNLIGHT * 0.24 * onward_ + vec3f(0.28, 0.31, 0.35)), 1.0) * blows * (2.0 - blows) * free;
  }
  // It leaves by the chimney's mouth and thins out toward the engine.
  let aside_ = smoothstep(0.2, 1.3, abs(q.x - STACK));
  let clear_ = smoothstep(0.0, mix(0.03, 0.75, aside_), q.y - 3.97 - 0.15 * aside_);
  if (clear_ <= 0.0) { return vec4f(0.0); }
  let here = puffs_at(q);
  if (here.x < 0.006) { return vec4f(0.0); }
  let u = vec2f(q.x + machine.gone * 0.4, q.y);
  let lumps = fbm(u * 3.1 + 0.8 * fbm(u * 1.7)) * 0.62 + fbm(u * 8.3) * 0.38;
  let lit_side = fbm((u + vec2f(0.055, 0.04)) * 3.1 + 0.8 * fbm((u + vec2f(0.055, 0.04)) * 1.7));
  let cover = clamp(1.0 - exp(-here.x * (0.06 + 1.7 * smoothstep(0.28, 0.72, lumps))), 0.0, 1.0);
  // What lies between this place and the sun shades it.
  let shade = exp(-0.55 * puffs_at(q + vec2f(0.26, 0.20)).x) * (0.75 + 0.9 * clamp(lumps - lit_side + 0.25, 0.0, 1.0));
  var light = SUNLIGHT * 0.30 * shade * onward_ + vec3f(0.24, 0.275, 0.325);
  light = mix(light, vec3f(0.045, 0.042, 0.040), 0.8 * here.y);
  return vec4f(shone(light), 1.0) * cover * 0.92 * clear_ * free;
}
