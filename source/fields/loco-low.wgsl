// The steam that comes out low on the engine, from cocks, relief valves, glands and the injector's overflow, as many small
// puffs (runtime/loco-low.ts). Each is a parcel of the plume it came out with: it slows down, widens and mixes with the
// evening's air as that does, is carried by the wind of fields/loco-exhaust.wgsl and lies somewhere in the plume's width.
// Composed after the machine's struct, `LOW_*` and fields/loco-stream.wgsl.
struct Asked { dt: f32, turn: f32, turns: f32, fresh: f32, time: f32 } // s; how far round the slots are, and how often they were
@group(0) @binding(0) var<uniform> asked: Asked;
@group(0) @binding(1) var<storage, read> machine: Machine;
@group(0) @binding(2) var<storage, read> stream: Stream;
@group(0) @binding(3) var<storage, read_write> tufts: array<Tuft>;
@group(0) @binding(4) var wind: texture_3d<f32>;
@group(0) @binding(5) var eddies: texture_3d<f32>;
@group(0) @binding(6) var evenly: sampler;
@group(0) @binding(7) var ending: sampler;

fn chance(i: vec2u) -> vec4f {
  var v = vec4u(i, i.x ^ 0x9e3779b9u, i.y + 77u) * 1664525u + 1013904223u;
  v += v.yzwx * v.wxyz;
  v ^= v >> vec4u(16u);
  v += v.yzwx * v.wxyz;
  return vec4f(v >> vec4u(8u)) / 16777216.0;
}
fn wind_at(p: vec3f) -> vec3f {
  var q = vec3f(p.x, max(p.y, ground_at(p.z) + 0.2), p.z);
  // The train is a block there, and its air rides along: what blows past it is found beside.
  if (q.y < train_top(q.x) + 0.1) { q.z = select(min(q.z, -1.35), max(q.z, 1.35), q.z > 0.0); }
  let c = air_cell(q);
  return vec3f(textureSampleLevel(wind, ending, (c + vec3f(0.5, 0.0, 0.0)) / AIR_CELLS, 0.0).x,
    textureSampleLevel(wind, ending, (c + vec3f(0.0, 0.5, 0.0)) / AIR_CELLS, 0.0).y,
    textureSampleLevel(wind, ending, (c + vec3f(0.0, 0.0, 0.5)) / AIR_CELLS, 0.0).z);
}
fn born(its: Outlet, i: u32) -> Tuft {
  let seed = vec2u(i, u32(asked.turns) + select(0u, 1u, f32(i % LOW_EACH) / f32(LOW_EACH) <= asked.turn));
  let a = chance(seed);
  let b = chance(seed + 4096u);
  let round_ = sqrt(-2.0 * log(max(a.xy, vec2f(1e-4))));
  let aside = vec3f(round_.x * cos(6.2832 * a.z), round_.x * sin(6.2832 * a.z), round_.y * cos(6.2832 * a.w));
  // As wide as a round jet of this push is where it is as fast as the hole lets it, but no narrower than the hole.
  let push = 0.5 * sqrt(its.much * its.fast);
  let wide = max(0.012, push / its.fast);
  let fast = push / wide;
  let v = fast * (0.7 + 0.6 * b.x) * normalize(its.way) + vec3f(machine.speed, 0.0, 0.0);
  return Tuft(its.place + 0.5 * wide * aside, wide, v, fast / its.fast, aside, its.much * LOW_LIFE / f32(LOW_EACH), 0.0, 0.0, b.y, b.z);
}
/** On by `dt`. A jet takes in still air as it goes and is wider by about a tenth of its way; push and steam are thinned alike. In
 * a stream the neighbours before and behind go along, so that it widens to two sides only; a cloud widens to all. */
fn moved(was: Tuft, dt: f32) -> Tuft {
  var it = was;
  let u = wind_at(it.p);
  let rel = it.v - u;
  let fast = length(rel) + 1e-4;
  let high = it.p.y - ground_at(it.p.z);
  let widens = mix(0.30, 0.11, smoothstep(0.05, 0.4, high));
  let sides = 1.0 + 2.0 * smoothstep(0.12, 0.45, it.wide);
  // Solved in one go, however fast the jet: the way is what widening takes.
  let jet = pow(pow(it.wide, sides + 1.0) + (sides + 1.0) * widens * fast * pow(it.wide, sides) * dt, 1.0 / (sides + 1.0));
  let wide = jet + dt * (0.18 + 0.03 * abs(machine.speed));
  let thins = pow(it.wide / wide, sides);
  it.p += (u - vec3f(machine.speed, 0.0, 0.0)) * dt + rel / fast * (jet - it.wide) / widens + 0.6 * (wide - it.wide) * it.aside;
  // Eddies that neighbours share draw the plume out into tufts.
  let q = it.p + vec3f(machine.gone % 512.0, 0.0, 0.0);
  let t = vec3f(0.0, 0.0, asked.time);
  it.p += dt * ((0.35 + 0.10 * fast) * (uneven(q * 2.2 + t) + 0.8 * uneven(q * 5.5 + 2.0 * t + 3.0)) + 0.35 * uneven(q * 13.0 + 3.0 * t + 7.0));
  it.v = u + rel * thins;
  it.share *= thins;
  it.wide = wide;
  let drops = drops_in(it.share, it.share, LOW_HOT, LOW_HOT);
  it.drops = drops / it.share;
  it.v.y += dt * 9.81 * (1.17 * it.share + 8.2 * drops);
  // What strikes the ballast runs along it to all sides, mostly on in its own direction.
  let low = ground_at(it.p.z);
  if (it.p.y < low + 0.02) {
    it.p.y = low + 0.02 + 0.5 * (low + 0.02 - it.p.y);
    let down = max(0.0, -it.v.y);
    it.v += vec3f(0.6 * down * it.aside.x, 0.0, 0.6 * down * it.aside.z);
    it.v.y = 0.08 * down;
  }
  // It does not come through between the wheels.
  if (it.p.y < 2.0) { it.p.z = select(min(it.p.z, -0.95), max(it.p.z, 0.95), was.p.z > 0.0); }
  it.age += dt;
  return it;
}
@compute @workgroup_size(64) fn low_move(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (asked.fresh > 0.0) { tufts[i] = Tuft(); }
  // Each slot sends out one puff a turn, evenly one after the other, with the steam of the time since the one before.
  let ago = fract(asked.turn - f32(i % LOW_EACH) / f32(LOW_EACH)) * LOW_LIFE;
  var it = tufts[i];
  var dt = asked.dt;
  if (ago < asked.dt) {
    it = Tuft();
    dt = ago;
    let its = stream.outlets[2u + i / LOW_EACH];
    if (its.much > 1e-6) { it = born(its, i); }
  }
  if (it.kg > 0.0) {
    let steps = clamp(i32(ceil(dt * 200.0)), 1, 20);
    for (var n = 0; n < steps; n++) { it = moved(it, dt / f32(steps)); }
  }
  tufts[i] = it;
}
