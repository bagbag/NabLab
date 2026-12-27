// What makes a room's air visible (runtime/room-air.ts): each cell's warmth and speed for the picture, and bits of dust that
// drift with the air and leave a trail. Composed after the constants of room-air.wgsl.

struct Drift {
  seconds: f32,
  time: f32,
  machine: u32, // 0 none, 1 the floor, 2 the wall unit
  shifts: u32, // whether the trails take in another place
  /** Of the two fans outdoors: how fast they turn, and °C of the air that leaves them. */
  fans: vec2f,
  leaves: f32,
  cold: f32, // 1 while the glass is colder than the room
}
@group(0) @binding(0) var<uniform> drift: Drift;
@group(0) @binding(1) var<storage, read> air: array<f32>;
/** °C, and speed to the right and up. */
@group(0) @binding(2) var<storage, read_write> shown: array<vec4f>;
/** Of each ribbon its latest places first: x, y, z and °C; then its age, how long it lasts, its way into the picture and its kind. */
@group(0) @binding(3) var<storage, read_write> trails: array<vec4f>;

const N = u32(NX * NY);

@compute @workgroup_size(8, 8)
fn room_show(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (p.x >= NX || p.y >= NY) { return; }
  let i = u32(p.y * NX + p.x);
  var u = 0.0;
  var v = 0.0;
  if (p.x > 0) { u += 0.5 * air[2u * N + i]; }
  if (p.x < NX - 1) { u += 0.5 * air[2u * N + i + 1u]; }
  if (p.y > 0) { v += 0.5 * air[3u * N + i]; }
  if (p.y < NY - 1) { v += 0.5 * air[3u * N + i + u32(NX)]; }
  shown[i] = vec4f(air[i], u, v, 0.0);
}

fn draw_lot(n: u32, k: u32) -> f32 {
  var h = (n * 0x8da6b343u) ^ (k * 0xd8163841u) ^ (bitcast<u32>(drift.time) * 0xcb1ab31fu);
  h = (h ^ (h >> 13u)) * 0x5bd1e995u;
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  return f32((h ^ (h >> 16u)) >> 8u) / 16777216.0;
}
fn breath(p: vec2f) -> vec3f {
  let q = clamp(p / CELL - 0.5, vec2f(0.0), vec2f(f32(NX) - 1.001, f32(NY) - 1.001));
  let i = vec2i(floor(q));
  let f = q - floor(q);
  let k = i.y * NX + i.x;
  return mix(mix(shown[k], shown[k + 1], f.x), mix(shown[k + NX], shown[k + NX + 1], f.x), f.y).xyz;
}
/** The last ribbons are outdoors. Their way is drawn, not worked out; how warm the air is comes from the machine. */
@compute @workgroup_size(64)
fn room_drift(@builtin(global_invocation_id) id: vec3u) {
  let n = id.x;
  if (n >= RIBBONS) { return; }
  let first = n * (LONG + 1u);
  var state = trails[first + LONG];
  var p = trails[first].xyz;
  let outdoors = n >= RIBBONS - OUTDOORS;
  let garden = n % 2u == 0u;
  state.x += drift.seconds;
  if (state.x >= state.y) {
    let lot = vec4f(draw_lot(n, 1u), draw_lot(n, 2u), draw_lot(n, 3u), draw_lot(n, 4u));
    state = vec4f(0.0, 6.0 + 10.0 * lot.w, 0.0, 0.0);
    p = vec3f(WIDE * lot.x, HIGH * lot.y, 0.2 + 3.5 * lot.z);
    let kind = draw_lot(n, 5u);
    if (outdoors) {
      // From somewhere on the disc of a fan.
      let turn = 6.28318 * lot.x;
      let r = sqrt(lot.y);
      let at = select(FANS[1], FANS[0], garden);
      p = at.xyz + at.w * r * vec3f(cos(turn), sin(turn), 0.0);
      state = vec4f(0.0, 1.2 + 1.6 * lot.w, turn, 0.0);
    } else if (drift.machine == 2u && kind < 0.24) {
      p = vec3f((f32(BLOWS.x) + 0.5) * CELL, (f32(BLOWS.y) + 0.5) * CELL, UNIT_AT + 0.84 * (lot.z - 0.5));
      state = vec4f(0.0, 2.0 + 5.0 * lot.w, 0.24 * (lot.y - 0.5), 0.0);
    } else if (drift.machine == 1u && kind < 0.5) {
      p = vec3f(0.1 + (WIDE - 0.2) * lot.x, 0.03 + 0.1 * lot.y, 0.25 + 3.4 * lot.z);
      state.y = 12.0 + 16.0 * lot.w;
    } else if (kind > 1.0 - 0.13 * drift.cold) {
      p = vec3f(WIDE - 0.06, 1.0 + 1.1 * lot.y, 0.8 + 2.6 * lot.z);
      state.y = 6.0 + 6.0 * lot.w;
    }
    for (var j = 0u; j < LONG; j++) { trails[first + j] = vec4f(p, breath(p.xy).x); }
  } else if (drift.shifts == 1u) {
    for (var j = LONG - 1u; j > 0u; j--) { trails[first + j] = trails[first + j - 1u]; }
  }
  if (outdoors) {
    let speed = select(drift.fans.y, drift.fans.x, garden);
    // Out of the fan towards the eye and to the side; cold air sinks, warm air rises.
    let sinks = clamp((drift.leaves - 15.0) / 25.0, -0.4, 0.4);
    let waves = 0.12 * sin(5.0 * state.x + 2.0 * state.z);
    let way = vec3f(0.42 + 0.12 * cos(state.z), 0.1 * sin(state.z) + waves + 0.5 * sinks * state.x, -0.25);
    p += drift.seconds * way * exp(-0.35 * state.x);
    trails[first] = vec4f(p, drift.leaves);
    trails[first + LONG] = vec4f(state.xyz, 1.0 + step(speed, 0.05));
    return;
  }
  // Half a step to see where the air goes, then the whole one.
  let here = breath(p.xy);
  let there = breath(p.xy + 0.5 * drift.seconds * here.yz);
  p += drift.seconds * vec3f(there.yz, state.z * min(1.0, length(there.yz)));
  p = clamp(p, vec3f(0.01, 0.01, 0.1), vec3f(WIDE - 0.01, HIGH - 0.01, 3.9));
  trails[first] = vec4f(p, there.x);
  trails[first + LONG] = state;
}
