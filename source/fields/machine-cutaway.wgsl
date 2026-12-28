// The two machines of the room with their fronts taken off (layout in model/machine-cutaway.ts, what flows in
// runtime/machine-loop.ts), drawn over the kept picture. Flat, in metres of the cut plane, y up. Composed after
// field-machine-room.wgsl, whose View, `warmth` and `shown_light` it uses.

/** Pieces of pipe: both ends; half its width and the loop's places there; which machine, and what it is: 0 propane, 1 and 2 water. */
@group(0) @binding(5) var<storage, read> pieces: array<vec4f>;
/** Of each machine what the slots below name, then °C and the share of liquid in each place of its loop. */
@group(0) @binding(6) var<storage, read> tells: array<f32>;
/** Of each parcel: where it is and its speed; °C, the share of liquid round it and whether it is seen. */
@group(0) @binding(7) var<storage, read> specks: array<vec4f>;

const ON = 0u; // 0 while it stands, 1 while it runs
const TURNED = 1u; // how far fan, compressor and water pump have turned
const SQUEEZED = 2u;
const PUMPED = 3u;
const VALVE_OPEN = 4u;
const HEATS = 5u;
const RUN = 6u; // metres that the water has gone
const SUPPLY = 7u;
const BACK = 8u;
const WET = 9u; // 0 to 1: water on the wall unit's coil
const DRIPS = 10u;
const HURRY = 11u; // how fast the fan turns, 0 to 1
const LOOP = 12u;
const FILM = 0.0009;

fn tell(m: u32, slot: u32) -> f32 { return tells[m * STRIDE + slot]; }
/** °C and the share of liquid at a place of the loop, between the middles of its cells; the two coils do not mix. */
fn held(m: u32, at: f32) -> vec2f {
  let base = m * STRIDE + LOOP;
  var low = 0.0;
  var high = f32(PLACES) - 1.0;
  if (at >= 2.0 * high + 2.0) {
    let k = base + 2u * min(u32(at), 2u * PLACES + 1u);
    return vec2f(tells[k], tells[k + 1u]);
  }
  if (at >= f32(PLACES)) { low = f32(PLACES); high += low; }
  let c = clamp(at - 0.5, low, high - 0.001);
  let k = base + 2u * u32(c);
  return mix(vec2f(tells[k], tells[k + 1u]), vec2f(tells[k + 2u], tells[k + 3u]), fract(c));
}
/** As the room's colours, over the wider span of a machine; grey where nothing runs. */
fn propane(celsius: f32, on: f32) -> vec3f {
  let by = clamp((celsius - view.wanted) / 38.0, -1.0, 1.0);
  return mix(vec3f(0.12, 0.125, 0.13), warmth(view.wanted + 7.0 * by), on);
}
/** Liquid fills a pipe with colour; gas leaves it dark, with a glow. */
fn filled(celsius: f32, liquid: f32, on: f32) -> vec3f {
  let c = propane(celsius, on);
  return mix(0.17 * c + vec3f(0.01, 0.012, 0.016), c, liquid);
}
fn edge(d: f32) -> f32 { return clamp(0.5 - d * view.scale, 0.0, 1.0); }
fn slab(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
/** Upright metal, round from side to side, with the day's light from the right. */
fn round_metal(base: vec3f, t: f32) -> vec3f {
  let n = clamp(t, -1.0, 1.0);
  let lit = clamp(0.55 * n + 0.83 * sqrt(max(0.0, 1.0 - n * n)), 0.0, 1.0);
  let streak = pow(max(0.0, cos(1.9 * (n - 0.42))), 26.0) + 0.35 * pow(max(0.0, cos(2.2 * (n + 0.62))), 40.0);
  return base * (0.22 + 0.9 * lit) + 0.42 * streak * vec3f(1.0, 0.95, 0.88);
}
fn lay(under: vec4f, c: vec3f, a: f32) -> vec4f { return vec4f(mix(under.rgb, c, a), max(under.a, a)); }
/** Linear light to what is shown, premultiplied. */
fn given(c: vec3f, a: f32) -> vec4f { return vec4f(shown_light(c) * a, a); }

fn clip(at: vec2f) -> vec4f {
  return vec4f((view.origin.x + view.scale * at.x) / view.raster.x * 2.0 - 1.0, 1.0 - (view.origin.y - view.scale * at.y) / view.raster.y * 2.0, 0.0, 1.0);
}

struct Tube {
  @builtin(position) pos: vec4f,
  @location(0) at: vec2f,
  @location(1) @interpolate(flat) n: u32,
}
fn tube_corner(k: u32, n: u32, off: vec2f) -> Tube {
  let ends = pieces[3u * n];
  let half = pieces[3u * n + 1u].x;
  let far = max(length(ends.zw - ends.xy), 1e-6);
  let u = select(vec2f(1.0, 0.0), (ends.zw - ends.xy) / far, far > 1e-5);
  let wide = half + 2.0 / view.scale;
  let at = select(ends.xy - wide * u, ends.zw + wide * u, (k & 1u) == 1u) + (f32(k >> 1u) * 2.0 - 1.0) * wide * vec2f(-u.y, u.x);
  return Tube(clip(at + off), at, n);
}
@vertex fn tube_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) n: u32) -> Tube { return tube_corner(k, n, vec2f(0.0)); }
/** What a pipe keeps the light from, a little to the left and below. */
@vertex fn dim_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) n: u32) -> Tube { return tube_corner(k, n, vec2f(-0.007, -0.011)); }
@fragment fn dim_fragment(s: Tube) -> @location(0) vec4f {
  let ends = pieces[3u * s.n];
  return vec4f(vec3f(0.0), 0.42 * smoothstep(1.15, 0.5, stroke(s.at, ends.xy, ends.zw) / pieces[3u * s.n + 1u].x));
}
@fragment fn tube_fragment(s: Tube) -> @location(0) vec4f {
  let ends = pieces[3u * s.n];
  let size = pieces[3u * s.n + 1u];
  let kind = pieces[3u * s.n + 2u];
  let m = u32(kind.x);
  let half = size.x;
  let core = 0.66 * half;
  let far = max(length(ends.zw - ends.xy), 1e-5);
  let u = (ends.zw - ends.xy) / far;
  let along = clamp(dot(s.at - ends.xy, u), 0.0, far);
  let off = s.at - ends.xy - along * u;
  let d = length(off);
  // How far towards the light from above and the right, -1 to 1.
  let lit = dot(off, vec2f(0.5, 0.866)) / half;
  let on = tell(m, ON);
  var stuff: vec3f;
  var coat = vec3f(0.52, 0.235, 0.115);
  if (kind.y < 0.5) {
    let here = held(m, mix(size.y, size.z, along / far));
    // Drawn as high as the root of its share, or a film would not be seen.
    let high = sqrt(here.y);
    let level = select(high, smoothstep(-0.12, 0.12, high - 0.5 - 0.5 * off.y / core), abs(u.x) > 0.7 && here.y < 0.97);
    stuff = filled(here.x, level, on);
  } else {
    let celsius = tell(m, select(BACK, SUPPLY, kind.y < 1.5));
    let wave = 0.5 + 0.5 * sin(34.0 * (size.y + along - tell(m, RUN)) + 2.0 * sin(9.0 * (size.y + along)));
    stuff = mix(vec3f(0.12, 0.13, 0.14), warmth(view.wanted + 0.75 * (celsius - view.wanted)), 0.15 + 0.85 * on) * (0.72 + 0.4 * wave * wave * on);
    coat = vec3f(0.3, 0.31, 0.32);
  }
  stuff = stuff * (1.0 - 0.4 * pow(d / core, 3.0)) + 0.16 * exp(-pow((lit - 0.3) / 0.14, 2.0));
  var c = coat * (0.34 + 0.75 * clamp(0.5 + 0.6 * lit, 0.0, 1.0)) + 0.3 * vec3f(1.0, 0.8, 0.66) * exp(-pow((lit - 0.75) / 0.13, 2.0));
  c = mix(c, stuff, edge(d - core));
  c *= 1.0 - 0.45 * edge(abs(d - core) - 0.4 * FILM);
  let a = edge(d - half);
  return given(c, a);
}

struct Speck {
  @builtin(position) pos: vec4f,
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) hue: vec4f,
}
@vertex fn speck_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) n: u32) -> Speck {
  let a = specks[2u * n];
  let b = specks[2u * n + 1u];
  let m = n / PARCELS;
  let speed = length(a.zw);
  let u = select(vec2f(1.0, 0.0), a.zw / max(speed, 1e-6), speed > 1e-5);
  let r = max(0.0036, 0.85 / view.scale);
  // Gas leaves a streak as long as its way in a twentieth of a second.
  let long = r + 0.025 * speed;
  let q = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  let at = a.xy + q.x * long * u + q.y * r * vec2f(-u.y, u.x);
  let on = tell(m, ON);
  let c = mix(propane(b.x, 1.0) * 1.5, vec3f(1.0), 0.45);
  return Speck(clip(at), q, vec4f(c, b.z * on * mix(0.95, 0.5, b.y)));
}
@fragment fn speck_fragment(s: Speck) -> @location(0) vec4f {
  return given(s.hue.rgb, s.hue.a * smoothstep(1.0, 0.35, abs(s.q.y)) * smoothstep(1.0, 0.2, abs(s.q.x)));
}

/** Everything else is a sheet over its own part of the picture. */
struct Sheet {
  @builtin(position) pos: vec4f,
  @location(0) at: vec2f,
  @location(1) @interpolate(flat) n: u32,
}
@vertex fn part_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) n: u32) -> Sheet {
  let b = PARTS[n];
  // The expansion valve's motor stands on it.
  let more = select(0.02, 0.1, n == 9u || n == 10u);
  let at = b.xy + (b.zw + more) * (vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0);
  return Sheet(clip(at), at, n);
}
@fragment fn part_fragment(s: Sheet) -> @location(0) vec4f {
  let b = PARTS[s.n];
  let p = s.at - b.xy;
  var c = vec4f(0.0);
  switch (s.n) {
    case 0u, 1u: { c = hollow(s.at, p, b.zw, s.n); }
    case 2u: { c = section(s.at); }
    case 3u, 4u: { c = separator(p, b.zw); }
    case 5u, 6u: { c = compressor(p, b.zw, s.n - 5u); }
    case 7u, 8u: { c = turner(p, b.zw, s.n - 7u); }
    case 9u, 10u: { c = valve(p, b.zw, s.n - 9u); }
    case 11u: { c = plates(p, b.zw); }
    case 12u: { c = water_pump(p, b.z); }
    default: { c = blades(p, b.z, s.n - 13u); }
  }
  return given(c.rgb, c.a);
}

/** The open case: its back, the wall between the two rooms, and the coil's fins. */
fn hollow(at: vec2f, p: vec2f, half: vec2f, m: u32) -> vec4f {
  let d = slab(p, half, 0.012);
  let a = edge(d);
  if (a <= 0.0) { return vec4f(0.0); }
  let split = SPLIT[m];
  var c = vec3f(0.1, 0.108, 0.118) * (0.8 + 0.3 * (p.y / half.y));
  // The sheet between both rooms, seen from its edge.
  let sheet = abs(at.x - split) - 0.0035;
  c *= 1.0 - 0.5 * exp(-max(at.x - split, 0.0) / 0.03) * step(split, at.x);
  c = mix(c, vec3f(0.42, 0.43, 0.44), edge(sheet));
  let coil = COILS[m];
  let q = at - coil.xy;
  let fins = slab(q, coil.zw, 0.004);
  if (fins < 0.02) {
    c *= 1.0 - 0.45 * smoothstep(0.02, 0.0, fins);
    // Thin sheets side by side; where they are finer than the picture, their mean.
    let pitch = 0.0072;
    let clear = smoothstep(2.2, 5.0, pitch * view.scale);
    let f = abs(fract(q.x / pitch) - 0.5) * 2.0;
    let gleam = 0.75 + 0.35 * sin(5.0 * q.x + 2.5 * q.y + 1.0) + 0.12 * grain(vec2f(70.0 * q.x, 2.0 * q.y), 5u);
    var metal = vec3f(0.36, 0.385, 0.41) * gleam * mix(0.8, 0.45 + 0.75 * smoothstep(0.15, 0.85, f), clear);
    // They are as warm as the propane in the row before them.
    let row = clamp((coil.y + coil.w - at.y) / (2.0 * coil.w), 0.0, 1.0);
    let warm = held(m, 1.0 + 13.99 * row).x;
    let on = tell(m, ON);
    metal = mix(metal, metal * propane(warm, 1.0) * 2.1, 0.42 * on);
    c = mix(c, metal, edge(fins));
  }
  // The case keeps the light from its upper and right-hand edge, most at the back.
  c *= 0.42 + 0.58 * smoothstep(0.0, 0.09, min(half.y - p.y, half.x - p.x)) ;
  c *= 0.75 + 0.25 * smoothstep(0.0, 0.03, min(half.y + p.y, half.x + p.x));
  return vec4f(c, a);
}

fn separator(p: vec2f, half: vec2f) -> vec4f {
  let d = slab(p, half, 0.75 * half.x);
  var c = round_metal(vec3f(0.12, 0.125, 0.135), p.x / half.x);
  c *= 1.0 - 0.5 * edge(abs(abs(p.y) - 0.7 * half.y) - 0.0012);
  return vec4f(c, edge(d));
}

/** A rolling piston's, upright as it stands: motor above, the pump below in its oil, all in the squeezed gas. */
fn compressor(p: vec2f, half: vec2f, m: u32) -> vec4f {
  let on = tell(m, ON);
  let q = p / half;
  let turn = tell(m, SQUEEZED);
  let suction = held(m, 2.0 * f32(PLACES) + 0.5);
  let hot = held(m, 2.0 * f32(PLACES) + 1.5);
  let d = slab(p, half, 0.72 * half.x);
  var c = round_metal(vec3f(0.06, 0.064, 0.07), q.x);
  let a = edge(d);
  let inner = d + 0.085 * half.x;
  var stuff = filled(hot.x, 0.35, on) * (0.7 + 0.5 * (1.0 - q.x * q.x));
  // Oil at the bottom.
  stuff = mix(stuff, vec3f(0.26, 0.15, 0.035) * (1.1 + 0.4 * q.x), edge(p.y + 0.8 * half.y));
  // Laminated iron on either side with copper windings above and below it, and the rotor between them.
  let side = vec2f(abs(p.x) - 0.7 * half.x, p.y - 0.27 * half.y);
  let coil = slab(side - vec2f(-0.03 * half.x, 0.0), vec2f(0.17 * half.x, 0.47 * half.y), 0.12 * half.x);
  let wires = 0.6 + 0.4 * abs(sin(620.0 * p.y + 90.0 * p.x));
  stuff = mix(stuff, vec3f(0.62, 0.25, 0.085) * wires * (0.7 + 0.45 * q.x), edge(coil));
  let iron = slab(side, vec2f(0.22 * half.x, 0.3 * half.y), 0.002);
  stuff = mix(stuff, vec3f(0.2, 0.21, 0.225) * (0.85 + 0.3 * step(0.5, fract(150.0 * p.y))) * (0.85 + 0.3 * q.x), edge(iron));
  let rotor = slab(p - vec2f(0.0, 0.27 * half.y), vec2f(0.42 * half.x, 0.33 * half.y), 0.003);
  let round = asin(clamp(q.x / 0.42, -1.0, 1.0));
  let bars = smoothstep(0.55, 0.9, sin(5.0 * (round - turn)));
  stuff = mix(stuff, round_metal(mix(vec3f(0.3, 0.31, 0.33), vec3f(0.1, 0.105, 0.115), bars), q.x / 0.42), edge(rotor));
  // The pump: a block with a chamber in which the shaft's eccentric rolls the ring round.
  let low = p + vec2f(0.0, 0.55 * half.y);
  let block = slab(low, vec2f(0.9 * half.x, 0.17 * half.y), 0.003);
  stuff = mix(stuff, vec3f(0.27, 0.285, 0.3) * (0.75 + 0.35 * q.x + 0.2 * smoothstep(0.0, 0.17, low.y / half.y)), edge(block));
  let chamber = slab(low, vec2f(0.68 * half.x, 0.1 * half.y), 0.001);
  let shift = 0.17 * cos(turn);
  let gas = mix(filled(suction.x, 0.55, on), filled(hot.x, 0.7, on), smoothstep(-0.12, 0.12, q.x - shift));
  stuff = mix(stuff, gas, edge(chamber));
  let ring = slab(low - vec2f(shift * half.x, 0.0), vec2f(0.5 * half.x, 0.1 * half.y), 0.001);
  stuff = mix(stuff, round_metal(vec3f(0.42, 0.435, 0.46), (q.x - shift) / 0.5), edge(ring));
  let shaft = slab(p - vec2f(0.0, -0.05 * half.y), vec2f(0.09 * half.x, 0.76 * half.y), 0.002);
  stuff = mix(stuff, round_metal(vec3f(0.5, 0.52, 0.55), q.x / 0.09), edge(shaft));
  c = mix(c, stuff * (0.65 + 0.35 * smoothstep(0.0, -0.016, inner)), edge(inner));
  // Feet of rubber.
  let foot = slab(vec2f(abs(p.x) - 0.8 * half.x, p.y + half.y + 0.004), vec2f(0.018, 0.009), 0.003);
  var o = vec4f(vec3f(0.02), edge(foot));
  return lay(o, c, a);
}

/** The four-way valve: a slide in its chamber joins the middle pipe to one of its neighbours; the squeezed gas has the other. */
fn turner(p: vec2f, half: vec2f, m: u32) -> vec4f {
  let on = tell(m, ON);
  let d = slab(p, half, 0.5 * half.y);
  var c = mix(vec3f(0.5, 0.33, 0.12), vec3f(0.5, 0.33, 0.12) * 0.45, smoothstep(0.6, -1.0, p.y / half.y)) + 0.35 * exp(-pow((p.y / half.y - 0.8) / 0.12, 2.0));
  let room = slab(p, half - 0.18 * half.y, 0.35 * half.y);
  let hot = held(m, 2.0 * f32(PLACES) + 1.5).x;
  let cold = held(m, 2.0 * f32(PLACES) + 0.5).x;
  var stuff = filled(hot, 0.5, on) * (0.75 + 0.35 * p.y / half.y);
  // The cup sits over the right-hand pair of ports while the machine heats, else over the left-hand one.
  let pair = select(-1.0, 1.0, tell(m, HEATS) > 0.5) * 0.3 * half.x;
  let q = p - vec2f(pair, -0.82 * half.y);
  let cup = max(slab(q, vec2f(0.52 * half.x, 1.15 * half.y), 0.6 * half.y), -q.y);
  stuff = mix(stuff, vec3f(0.6, 0.58, 0.53), edge(cup));
  stuff = mix(stuff, filled(cold, 0.6, on), edge(cup + 0.2 * half.y));
  c = mix(c, stuff, edge(room));
  // The rod with its two pistons, which the pressure pushes.
  let ends = slab(vec2f(abs(p.x) - 0.88 * half.x, p.y), vec2f(0.05 * half.x, 0.72 * half.y), 0.001);
  c = mix(c, vec3f(0.4, 0.41, 0.43), edge(ends));
  return vec4f(c, edge(d));
}

/** The expansion valve: a needle that a stepping motor lifts from its seat. */
fn valve(p: vec2f, half: vec2f, m: u32) -> vec4f {
  let on = tell(m, ON);
  let r = half.x;
  let body = slab(p, half, 0.2 * r);
  var o = vec4f(0.0);
  let head = slab(p - vec2f(0.0, 2.25 * r), vec2f(0.72 * r, 1.0 * r), 0.3 * r);
  o = lay(o, round_metal(vec3f(0.035, 0.07, 0.13), p.x / (0.72 * r)), edge(head));
  let neck = slab(p - vec2f(0.0, 1.1 * r), vec2f(0.3 * r, 0.4 * r), 0.0);
  o = lay(o, round_metal(vec3f(0.45, 0.31, 0.12), p.x / (0.3 * r)), edge(neck));
  o = lay(o, vec3f(0.5, 0.34, 0.13) * (0.7 + 0.4 * p.y / r) + 0.25 * exp(-pow((p.y / r - 0.85) / 0.1, 2.0)), edge(body));
  // Liquid on one side, and behind the gap the half of it that has turned to cold gas.
  let left = held(m, 2.0 * f32(PLACES) - 0.3);
  let right = held(m, f32(PLACES) - 0.3);
  let bore = abs(p.y) - mix(0.34 * r, 0.16 * r, smoothstep(0.45 * r, 0.2 * r, abs(p.x)));
  let share = smoothstep(-0.15 * r, 0.15 * r, p.x);
  var stuff = mix(filled(left.x, sqrt(left.y), on), filled(right.x, sqrt(right.y), on), share);
  let warm = tell(m, HEATS) > 0.5;
  let after = select(-p.x, p.x, warm) / r;
  stuff += on * vec3f(0.55, 0.62, 0.68) * step(0.0, after) * exp(-2.5 * after) * exp(-pow(p.y / (r * (0.06 + 0.2 * max(after, 0.0))), 2.0));
  o = lay(o, stuff, edge(max(bore, body)));
  let lift = (0.05 + 0.26 * sqrt(tell(m, VALVE_OPEN))) * r;
  let tip = -0.16 * r + lift;
  let needle = max(abs(p.x) - min(0.13 * r, 0.5 * (p.y - tip)), p.y - 1.2 * r);
  return lay(o, vec3f(0.68, 0.7, 0.73) * (0.7 + 0.5 * p.x / r), edge(needle) * edge(body));
}

/** The plates between propane and water: three gaps of the one and four of the other, side by side, and against each other. */
fn plates(p: vec2f, half: vec2f) -> vec4f {
  let on = tell(0u, ON);
  let d = slab(p, half, 0.01);
  var c = round_metal(vec3f(0.33, 0.34, 0.355), 0.8 * p.x / half.x);
  let inner = slab(p, half - vec2f(0.0085, 0.012), 0.004);
  let gap = 2.0 * (half.x) / 7.0;
  let n = floor((p.x + half.x) / gap);
  let t = fract((p.x + half.x) / gap) - 0.5;
  let down = clamp(0.5 - 0.5 * p.y / half.y, 0.0, 1.0);
  let own = held(0u, f32(PLACES) + 1.0 + 13.99 * down);
  // The water goes up.
  let water = mix(tell(0u, SUPPLY), tell(0u, BACK), down);
  let wave = 0.5 + 0.5 * sin(60.0 * (p.y - tell(0u, RUN)) + 4.0 * t);
  let wet = mix(vec3f(0.12, 0.13, 0.14), warmth(view.wanted + 0.75 * (water - view.wanted)), 0.15 + 0.85 * on) * (0.75 + 0.35 * wave * on);
  var stuff = select(filled(own.x, sqrt(own.y), on), wet, (u32(n) & 1u) == 0u);
  // Their herringbone.
  let ripple = sin(380.0 * p.y + 9.0 * abs(t) * 2.0);
  stuff *= 0.88 + 0.2 * ripple * smoothstep(1.4, 4.0, 0.0165 * view.scale * 0.5);
  stuff = mix(stuff, vec3f(0.5, 0.52, 0.54), edge((0.5 - abs(t)) * gap - 0.0017));
  c = mix(c, stuff, edge(inner));
  return vec4f(c, edge(d));
}
fn water_pump(p: vec2f, r: f32) -> vec4f {
  let on = tell(0u, ON);
  let d = length(p) - r;
  var c = vec3f(0.07, 0.11, 0.09) * (0.9 + 0.8 * dot(p, vec2f(0.5, 0.866)) / r) + 0.12 * exp(-pow((length(p) - 0.9 * r) / (0.05 * r), 2.0));
  let turn = atan2(p.y, p.x) + 1.1 * length(p) / r - tell(0u, PUMPED);
  let vane = smoothstep(0.62, 0.8, abs(sin(3.0 * turn)));
  let wet = mix(vec3f(0.12, 0.13, 0.14), warmth(view.wanted + 0.75 * (tell(0u, BACK) - view.wanted)), 0.15 + 0.85 * on);
  let inner = length(p) - 0.76 * r;
  c = mix(c, mix(0.8 * wet, vec3f(0.6, 0.62, 0.64), vane * step(0.2 * r, length(p))), edge(inner));
  c = mix(c, vec3f(0.5, 0.52, 0.55), edge(length(p) - 0.2 * r));
  return vec4f(c, edge(d));
}

/** The outdoor fan's blades before the coil, blurred as they turn, with the ring round them and the motor in the middle. */
fn blades(p: vec2f, r: f32, m: u32) -> vec4f {
  let d = length(p);
  let speed = tell(m, HURRY);
  let turn = atan2(p.y, p.x) + 1.0 * d / r - tell(m, TURNED);
  let blade = fract(turn / 6.28318 * 3.0);
  let blur = 0.02 + 0.33 * speed;
  let on = smoothstep(0.0, blur, blade) * smoothstep(0.6 + blur, 0.6 - 0.3 * blur, blade);
  let tip = 0.93 * r - 0.1 * r * smoothstep(0.35, 0.0, blade);
  var a = on * edge(d - tip) * mix(0.88, 0.62, speed);
  var c = vec3f(0.035, 0.039, 0.045) * (0.7 + 1.8 * blade) + 0.05 * exp(-pow((blade - 0.52) / 0.05, 2.0));
  let hub = d - 0.2 * r;
  let gleam = max(0.0, dot(p, vec2f(0.5, 0.866)) / (0.2 * r));
  c = mix(c, vec3f(0.05, 0.054, 0.06) * (1.0 + 1.6 * gleam) + 0.2 * pow(gleam, 8.0), edge(hub));
  a = max(a, edge(hub));
  let ring = abs(d - 0.98 * r) - 0.0045;
  c = mix(c, vec3f(0.36, 0.37, 0.38) * (0.75 + 0.5 * p.y / r), edge(ring));
  return vec4f(c, max(a, edge(ring)));
}

/** The wall unit where the room's cut goes through it: coil round a fan as long as the unit, the way out below, and the trays for what drips. */
fn section(at: vec2f) -> vec4f {
  let mid = CASE_AT.xy;
  let d = slab(at - mid, CASE_AT.zw, 0.045);
  let a = edge(d);
  if (a <= 0.0) { return vec4f(0.0); }
  let on = tell(1u, ON);
  var c = vec3f(0.74, 0.74, 0.72);
  let inner = slab(at - mid, CASE_AT.zw - 0.0075, 0.038);
  var stuff = vec3f(0.045, 0.05, 0.056);
  // The scroll behind the fan, and the way out down to the flap.
  let hub = WHEEL.xy;
  let q = at - hub;
  let r = length(q);
  let round = atan2(q.y, -q.x);
  let scroll = max(abs(r - 0.081) - 0.003, abs(round - 0.36) - 1.15);
  let duct = min(scroll, min(stroke(at, hub + vec2f(-0.0573, -0.0573), vec2f(0.17, 2.353)), stroke(at, vec2f(0.217, 2.458), vec2f(0.254, 2.353))) - 0.003);
  // Between them the air leaves: it is lighter there.
  let leaves = max(max(at.y - 2.44, 2.35 - at.y), max(0.17 - 0.98 * (at.y - 2.353) - at.x, at.x - 0.254 + 0.35 * (at.y - 2.353)));
  stuff = mix(stuff, vec3f(0.15, 0.158, 0.165), edge(leaves));
  stuff = mix(stuff, vec3f(0.62, 0.62, 0.6), edge(duct));
  // Fins along the bent coil.
  var near = 1e3;
  var place = 0.0;
  for (var k = 0; k < 6; k++) {
    let e = BENT[k + 1] - BENT[k];
    let t = clamp(dot(at - BENT[k], e) / dot(e, e), 0.0, 1.0);
    let away = length(at - BENT[k] - t * e);
    if (away < near) { near = away; place = f32(k) + t; }
  }
  let fins = near - 0.027;
  let ends = held(1u, f32(PLACES) + 1.5 + place).x;
  let back = held(1u, 2.0 * f32(PLACES) - 1.5 - place).x;
  var metal = vec3f(0.4, 0.425, 0.45) * (0.8 + 0.25 * sin(260.0 * (at.x + at.y)) * smoothstep(3.0, 8.0, 0.024 * view.scale));
  metal = mix(metal, metal * propane(0.5 * (ends + back), 1.0) * 2.0, 0.4 * on);
  stuff = mix(stuff, metal, edge(fins));
  // Vapour settles on the cold fins, runs down and drips.
  let wet = tell(1u, WET);
  if (wet > 0.01 && fins < 0.0) {
    let cell = floor(at / 0.0085);
    let own = chance(vec2i(cell), 7u);
    let slide = fract(own + tell(1u, DRIPS) * (0.4 + own));
    let bead = length(at - (cell + vec2f(0.5, 1.0 - slide)) * 0.0085) - 0.0021;
    stuff = mix(stuff, vec3f(0.65, 0.82, 0.95), 0.85 * edge(bead) * step(own, wet));
  }
  // The trays under both ends of the coil.
  stuff = tray(at, vec2f(0.238, 2.478), 0.036, wet, stuff);
  stuff = tray(at, vec2f(0.058, 2.553), 0.03, wet, stuff);
  // The wheel, a ring of many bent blades.
  let turn = atan2(q.y, q.x) - tell(1u, TURNED) + 9.0 * (r - WHEEL.z);
  let speed = tell(1u, HURRY);
  let vane = mix(smoothstep(0.0, 0.5, sin(22.0 * turn)), 0.5, 0.55 * speed);
  let band = abs(r - 0.82 * WHEEL.z) - 0.18 * WHEEL.z;
  stuff = mix(stuff, mix(vec3f(0.05, 0.055, 0.06), vec3f(0.5, 0.52, 0.54), vane), edge(band));
  stuff = mix(stuff, vec3f(0.45, 0.46, 0.48), edge(r - 0.12 * WHEEL.z));
  // Slots on top let the air in, and below it leaves.
  c = mix(c, stuff, edge(inner));
  let slot = max(abs(at.x - 0.135) - 0.085, 2.755 - at.y);
  c = mix(c, vec3f(0.03), edge(slot) * step(0.5, fract(at.x / 0.017)));
  let mouth = max(abs(at.x - 0.212) - 0.043, at.y - 2.356);
  c = mix(c, vec3f(0.05, 0.055, 0.06), edge(mouth));
  return vec4f(c, a);
}
fn tray(at: vec2f, place: vec2f, half: f32, wet: f32, under: vec3f) -> vec3f {
  let p = at - place;
  let cup = max(abs(slab(p - vec2f(0.0, 0.012), vec2f(half, 0.014), 0.005)) - 0.002, p.y - 0.012);
  let water = max(slab(p - vec2f(0.0, 0.012), vec2f(half - 0.002, 0.012), 0.004), p.y - 0.001 - 0.007 * wet);
  var c = mix(under, vec3f(0.2, 0.42, 0.6) + 0.35 * exp(-abs(p.y - 0.001 - 0.007 * wet) / 0.0012), edge(water) * smoothstep(0.02, 0.2, wet));
  return mix(c, vec3f(0.66, 0.66, 0.64), edge(cup));
}
