// What the pictures of the storm over the land share: how one looks at it. The land lies slanted, seen from the east and
// above: x east (towards us), y south (left), z up, in km, heights stretched. After rain.wgsl; filled by
// runtime/field-storm.ts, which also gives `SIN`, how much shorter the land looks towards us.
struct View {
  // The radar's foot in pixels, pixels a km across, pixels a km of (stretched) height.
  place: vec4f,
  // Width and height of the picture in pixels, pixels a km towards us, pixels of a CSS pixel.
  size: vec4f,
  // The town's middle; how far it has taken cover, 0 to 1; how bright the bolt is.
  town: vec4f,
  // Where the bolt meets the ground; 1 while there is a map; how many parts the clouds have.
  bolt: vec4f,
  // The box around all clouds: its low corner, and how many pixels of the picture one of the clouds' sheet is; its high
  // corner, and how many pixels a side their shadow's sheet has.
  low: vec4f,
  high: vec4f,
  // 1 for pulses along the beam; 1 for rings; seconds of scene time; how many pixels of the picture one of the land's sheet is.
  more: vec4f,
  // Two each: middle, width, top; base, how much of an anvil, which bolt it is (the first cloud's only), 0.
  clouds: array<vec4f, 24>,
}
const COS = 0.835;
const TALL = 9.0;
// Low in the west, a little north of it.
const SUN = vec3f(-0.633, -0.545, 0.545);
const SUNLIGHT = vec3f(1.50, 0.74, 0.36);
const SKYLIGHT = vec3f(0.135, 0.205, 0.300);

@vertex
fn storm_vertex(@builtin(vertex_index) k: u32) -> @builtin(position) vec4f {
  return vec4f(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
// What of the ground lies at a pixel, were it flat; higher things there are `lift` km further to the east a km of height.
fn flat_at(at: vec2f) -> vec2f {
  return vec2f((at.y - view.place.y) / view.size.z, -(at.x - view.place.x) / view.place.z);
}
fn pixel_of(p: vec3f) -> vec2f {
  return vec2f(view.place.x - p.y * view.place.z, view.place.y + p.x * view.size.z - p.z * view.place.w);
}
