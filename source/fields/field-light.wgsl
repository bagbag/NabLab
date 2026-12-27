// Appended to the field view's WGSL (field-webgpu-view.wgsl: v_world). A Light grid's published red, green and blue over
// the field: the picture is the light itself, so it covers the palette's shading of its brightness.
struct LightPicture {
  x: vec4f, // world -> cell x and the column count
  y: vec4f, // world -> cell y and the row count
  words: vec3u, // the first word of red, green and blue
  level: f32, // 1, less with rays faded in
  origin: vec2f, // the cell that light drawn past the grid comes from
  runOn: f32, // 1 draws it on, 0 ends it softly at the grid
}
@group(1) @binding(8) var<uniform> picture: LightPicture;
@group(1) @binding(9) var<storage, read> pictureWords: array<f32>;
@group(1) @binding(10) var pictureColors: texture_2d<f32>;
@group(1) @binding(11) var pictureLinear: sampler;

@vertex
fn field_light_vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corners = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(corners[index], 0.0, 1.0);
}

// The three planes as one texture of the grid's size, which the picture reads filtered.
@fragment
fn field_light_gather(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let at = u32(pixel.y) * u32(picture.x.w) + u32(pixel.x);
  return vec4f(
    pictureWords[picture.words.x + at],
    pictureWords[picture.words.y + at],
    pictureWords[picture.words.z + at],
    1.0,
  );
}

// Catmull-Rom, as the fringes are a few cells wide and bilinear taps would show facets. Each axis's middle two taps
// are one filtered read between them, so 9 reads stand for 16.
@fragment
fn field_light_fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = vec3f(v_world(pixel.xy), 1.0);
  var cell = vec2f(dot(picture.x.xyz, world), dot(picture.y.xyz, world));
  let size = vec2f(picture.x.w, picture.y.w);
  if (picture.runOn > 0.0) {
    // Past the grid the picture goes on in straight lines from the origin: the colour where that line crosses the
    // grid's rim, a little inside it, where the weak echo off the absorbing band does not show yet. The wave itself is
    // not calculated out there.
    let ray = cell - picture.origin;
    let inset = 0.05 * size.y;
    let rim = select(vec2f(inset), size - 1.0 - inset, ray > vec2f(0.0));
    let within = (rim - picture.origin) / select(ray, vec2f(1e-6), ray == vec2f(0.0));
    cell = picture.origin + ray * min(1.0, min(within.x, within.y));
  } else if (any(cell < vec2f(-0.5)) || any(cell > size - 0.5)) {
    return vec4f(0.0, 0.0, 0.0, 1.0); // the table is dark past the grid too
  }
  let base = floor(cell);
  let t = cell - base;
  let first = 0.5 * t * (t * (2.0 - t) - 1.0);
  let last = 0.5 * t * t * (t - 1.0);
  let third = 0.5 * t * (t * (4.0 - 3.0 * t) + 1.0);
  let middle = 1.0 - first - last;
  let weights = array<vec2f, 3>(first, middle, last);
  let places = array<vec2f, 3>(base - 0.5, base + 0.5 + third / middle, base + 2.5);
  var color = vec3f(0.0);
  for (var j = 0; j < 3; j++) {
    for (var i = 0; i < 3; i++) {
      let place = vec2f(places[i].x, places[j].y) / size;
      color += weights[i].x * weights[j].y * textureSampleLevel(pictureColors, pictureLinear, place, 0.0).rgb;
    }
  }
  // Without that the table ends softly: the last cells dim to the dark beyond.
  let edge = min(cell, size - 1.0 - cell);
  let soft = max(smoothstep(0.0, 0.07 * size.y, min(edge.x, edge.y)), picture.runOn);
  return vec4f(max(color, vec3f(0.0)) * picture.level * soft, 1.0);
}
