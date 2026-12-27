// Single drops in the radar's beam: the piece of air of model/rain-close.ts on a wave grid (runtime/rain-close.ts). After
// its constants. The grid holds only what the drops send. Every bit of water in one is driven by the passing wave and
// drives the grid in turn, so a drop twice as wide does so 8 times as strongly. What becomes of that at the antenna, and
// how the waves of many drops add up or cancel, comes out of the grid.

struct Near {
  // Periods a step, waves a node, drops, how far the picture is from the last step to the next.
  wave: vec4f,
  // Cubic metres of air, of which the antenna's beam hears 3/8 (the mean square of its shape).
  air: vec4f,
}
// Steps done, the echo's two halves, 1 spare, then what was heard, in mm⁶/m³, in a ring.
const HEAD = 4u;
const TAU_NEAR = 6.283185307;
const ALL = NODES + 2 * RIM;
// (c dt / h)².
const PACE2 = 0.25;

@group(0) @binding(0) var<uniform> near: Near;
@group(0) @binding(1) var<storage, read_write> now_: array<f32>;
@group(0) @binding(2) var<storage, read_write> last: array<f32>;
@group(0) @binding(3) var<storage, read_write> sown: array<vec2f>;
// Place in nodes, width in mm, share.
@group(0) @binding(4) var<storage, read> drops: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> heard: array<f32>;

// What the drops at a node send at the start of a period and a quarter later. A drop is far smaller than a wave and swings
// as a whole, so all of it has the phase of its middle, though the grid holds it smeared over a node.
@compute @workgroup_size(8, 8)
fn near_sow(@builtin(global_invocation_id) id: vec3u) {
  let at = vec2i(id.xy);
  if (any(at >= ALL)) { return; }
  let p = vec2f(at - RIM);
  let turn = TAU_NEAR * near.wave.y;
  var water = vec2f(0.0);
  for (var k = 0u; k < u32(near.wave.z); k++) {
    let one = drops[k];
    let d = p - one.xy;
    let far = dot(d, d);
    if (far < 16.0) {
      water += one.w * one.z * one.z * one.z * exp(-0.5 * far) * vec2f(cos(turn * one.x), sin(turn * one.x));
    }
  }
  // The smear takes away a little, which is given back.
  sown[at.y * ALL.x + at.x] = PACE2 * turn * turn * exp(0.5 * turn * turn) / TAU_NEAR * water;
}

fn value(at: vec2i) -> f32 {
  return now_[at.y * ALL.x + at.x];
}
@compute @workgroup_size(8, 8)
fn near_step(@builtin(global_invocation_id) id: vec3u) {
  let at = vec2i(id.xy);
  if (any(at < vec2i(1)) || any(at >= ALL - 1)) { return; }
  let k = at.y * ALL.x + at.x;
  let own = now_[k];
  // The nine-point sum, for which all directions are nearly alike.
  let sides = value(at + vec2i(1, 0)) + value(at - vec2i(1, 0)) + value(at + vec2i(0, 1)) + value(at - vec2i(0, 1));
  let corners = value(at + vec2i(1, 1)) + value(at - vec2i(1, 1)) + value(at + vec2i(1, -1)) + value(at + vec2i(-1, 1));
  let bend = (4.0 * sides + corners - 20.0 * own) / 6.0;
  let out = vec2f(max(max(RIM - at, at - (ALL - 1 - RIM)), vec2i(0))) / f32(RIM);
  let loss = 0.2 * dot(out, out);
  let turn = TAU_NEAR * fract(heard[0] * near.wave.x);
  last[k] = (2.0 * own - (1.0 - loss) * last[k] + PACE2 * bend) / (1.0 + loss) + dot(sown[k], vec2f(cos(turn), sin(turn)));
}

// The antenna is so far away that it hears what runs back straight: the sum over the picture's left
// edge. Its beam is strongest in the middle, as that of any dish.
@compute @workgroup_size(1)
fn near_listen() {
  var sum = 0.0;
  for (var y = 0; y < NODES.y; y++) {
    let aim = sin(0.5 * TAU_NEAR * (f32(y) + 0.5) / f32(NODES.y));
    sum += aim * aim * last[(RIM + y) * ALL.x + RIM];
  }
  // One drop of 1 mm brings a wave this high there.
  let unit = 0.5 * TAU_NEAR * near.wave.y;
  let turn = TAU_NEAR * fract(heard[0] * near.wave.x);
  let slow = 0.5 * near.wave.x;
  let both = vec2f(heard[1], heard[2]);
  let next = both + slow * (2.0 * sum / unit * vec2f(cos(turn), sin(turn)) - both);
  heard[1] = next.x;
  heard[2] = next.y;
  let step = u32(heard[0]) + 1u;
  heard[0] = f32(step);
  if (step % EVERY == 0u) {
    heard[HEAD + (step / EVERY) % KEPT] = dot(next, next) / (0.375 * near.air.x);
  }
}
