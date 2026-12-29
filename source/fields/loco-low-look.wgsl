// The puffs of fields/loco-low.wgsl as they are seen: each a soft tuft that stops as much light as its drops do, laid into the
// soft picture of the open steam and lit as the chimney's cloud is.
@group(0) @binding(31) var<storage, read> tufts: array<Tuft>;
struct LowShown { @builtin(position) at: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) own: vec4f, // m that it reaches; m ahead; what its middle stops; seed
  @location(2) @interpolate(flat) sunny: vec3f, @location(3) @interpolate(flat) shady: vec3f, @location(4) @interpolate(flat) way: vec2f }
/** The far outlets first: their steam lies behind that of the near ones. */
const LOW_ORDER = array<u32, 13>(2, 4, 7, 8, 11, 12, 0, 1, 3, 5, 6, 9, 10);
const LOW_REACH = 2.0; // of its radius
@vertex fn low_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) n: u32) -> LowShown {
  let it = tufts[LOW_ORDER[n / LOW_EACH] * LOW_EACH + n % LOW_EACH];
  var out: LowShown;
  let left = smoothstep(LOW_LIFE, 0.7 * LOW_LIFE, it.age);
  let r = 0.36 * it.wide * (0.7 + 0.7 * it.size);
  let area = 2100.0 * it.kg * it.drops * left;
  if (area < 1e-5) { return out; }
  // Drawn along its way for as long as an eye adds up, or single puffs of a fast jet would stand in the air.
  let goes = vec2f(dot(it.v - vec3f(machine.speed, 0.0, 0.0), eye.right.xyz), it.v.y);
  let fast = length(goes) + 1e-4;
  let way = goes / fast;
  let long = r + 0.5 * fast * min(it.age, 0.02);
  let stops = area / (3.1416 * r * long);
  if (stops < 0.002) { return out; }
  let c = LOW_REACH * vec2f(select(-1.0, 1.0, (k & 1u) == 1u), select(-1.0, 1.0, k > 1u));
  let off = way * c.x * long + vec2f(-way.y, way.x) * c.y * r;
  let p = leaned(it.p, tilt());
  out.at = shown_at(p + eye.right.xyz * off.x + vec3f(0.0, off.y, 0.0));
  out.q = c;
  out.own = vec4f(r, dot(p - eye.at.xyz, eye.ahead.xyz), stops, it.seed);
  out.way = way;
  // How much of its own plume lies between it and the sun, from where in the plume it is.
  // Steam that has spread along the ground is lit from all over.
  let plume = min(2.0, DIMS.x * min(45.0, 2700.0 * it.share * it.drops) * it.wide);
  // Along the ground that place is hardly known any more: a whole half of the steam would lie in the shade.
  let sun = plume * (1.0 - tanh(0.9 * dot(it.aside * vec3f(0.3, 1.0, 1.0), SUN_WAY)));
  let sky = min(1.0, plume * 0.5);
  out.sunny = light_in(it.p, vec2f(8.0, 0.0), vec2f(0.6 * sun, sky));
  out.shady = light_in(it.p, vec2f(8.0, 0.0), vec2f(sun + min(2.5, DIMS.x * stops), sky));
  return out;
}
@fragment fn low_fragment(in: LowShown) -> @location(0) vec4f {
  let d = dot(in.q, in.q);
  if (d > LOW_REACH * LOW_REACH) { discard; }
  let flat_ = in.way * in.q.x + vec2f(-in.way.y, in.way.x) * in.q.y;
  let a = uneven(vec3f(1.3 * flat_, 40.0 * in.own.w));
  let b = uneven(vec3f(3.1 * flat_ + 0.4 * a.xy, 90.0 * in.own.w));
  // A jet is even where it leaves the hole: single dark specks would show there.
  let rough = (a.z + 0.6 * b.z) * smoothstep(0.0, 0.1, in.own.x);
  let round_ = exp(-d * (1.0 - 0.7 * rough)) - 0.0183;
  let far = far_at(vec2i(coarse() * in.at.xy));
  let free = smoothstep(-0.5, 1.0, (far - in.own.y) / min(in.own.x, 0.08));
  let stops = in.own.z * max(0.0, round_) * max(0.0, 1.0 + 1.2 * rough) * free;
  let lit_ = saturate(0.5 + 0.35 * dot(flat_, SUN_WAY.xy) + 0.5 * dot(vec2f(a.x, a.y), SUN_WAY.xy) + 0.2 * b.x);
  return vec4f(shone(mix(in.shady, in.sunny, lit_)), 1.0) * (1.0 - exp(-stops));
}
