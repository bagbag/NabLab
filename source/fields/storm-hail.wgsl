// Counts the hail that comes down on each house of the town, from the same sheet of rain that the drops' sum reads
// (rain-sum.wgsl). After rain.wgsl and storm-house.wgsl.
struct Fall {
  // The town's middle in km from the radar, seconds that go by, how far the town has taken cover, 0 to 1.
  town: vec4f,
}
@group(0) @binding(0) var<uniform> now: Fall;
@group(0) @binding(1) var<storage, read> houses: array<House>;
@group(0) @binding(2) var<storage, read_write> struck: array<vec4f>;
@group(0) @binding(3) var rain: texture_2d<f32>;
@group(0) @binding(4) var smooth_: sampler;

@compute @workgroup_size(32)
fn storm_hail(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&houses)) { return; }
  let house = houses[id.x];
  let fall = textureSampleLevel(rain, smooth_, (now.town.xy + vec2f(house.place.y, -house.place.x)) / SKY + 0.5, 0.0);
  // Trees take no harm that one counts.
  let falls = f32(fall.y > HAIL_HURTS && house.look.x != TREE);
  let open = f32(house_shut(house, now.town.w) <= 0.99);
  struck[id.x] = vec4f(struck[id.x].xy + now.town.z * falls * vec2f(1.0, open), falls, 0.0);
}
