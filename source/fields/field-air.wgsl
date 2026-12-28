// Appended to the field view's WGSL (field-webgpu-view.wgsl: v_world). What the pictures of a gas share: its state as a
// smooth texture, the grey picture of a knife-edge camera and a little noise. Each picture is a file of its own after this
// one: field-blast, field-tube and field-bullet. Built by runtime/field-air.ts.
struct Air {
  x: vec4f, // world -> cell x and the column count
  y: vec4f, // world -> cell y and the row count
  words: vec2u, // the first word of the density and of the pressure
  density: f32, // of the gas at rest
  pressure: f32,
  ground: f32, // its surface, in the world's y
  knife: f32, // 1 for the knife-edge camera's picture, 2 where the view's own colours show the gas, 3 for its pressure
  shrink: vec2f, // the view's pixels in one of what lies behind
  things: array<vec4f, 108>, // what the picture says they are
  still: vec4f, // for what is drawn once and then kept: from a pixel of the view to one of it, its scale and shift, and how many of the view's pixels one of it takes
  time: f32, // the scene's seconds
  coarse: f32, // the same of the land, where it is kept apart from what lies behind it
  strip: vec2f, // the pixels of what is kept on strips
}
@group(1) @binding(8) var<uniform> air: Air;
@group(1) @binding(9) var<storage, read> airWords: array<f32>;
@group(1) @binding(10) var airState: texture_2d<f32>;
@group(1) @binding(11) var airLinear: sampler;
// What lies behind: for a picture with an air pass that pass, for the air pass what stands still.
@group(1) @binding(12) var airBackdrop: texture_2d<f32>;
@group(1) @binding(13) var airLight: texture_2d<f32>; // in a picture whose gas gives off no light, what stands still
@group(1) @binding(14) var airFog: texture_2d<f32>; // grams in a cubic metre
@group(1) @binding(15) var airAhead: texture_2d<f32>; // as wide as the light: how far fronts still have to come; or strips of land that runs past

@vertex
fn air_vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corners = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(corners[index], 0.0, 1.0);
}

// The air at a cell against the air at rest: how its density changes 1/480 of a world unit to the right and down, its pressure and
// its temperature. A solid's cells hold the air at rest for ever, so exactly that beside changed air reads as the cell's own.
fn air_density(at: vec2i, own: f32) -> f32 {
  let p = clamp(at, vec2i(0), vec2i(i32(air.x.w), i32(air.y.w)) - 1);
  let found = airWords[air.words.x + u32(p.y) * u32(air.x.w) + u32(p.x)] / air.density;
  return select(found, own, found == 1.0);
}
@fragment
fn air_gather(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let at = vec2i(pixel.xy);
  let index = u32(at.y) * u32(air.x.w) + u32(at.x);
  let own = airWords[air.words.x + index] / air.density;
  let pressure = airWords[air.words.y + index] / air.pressure;
  // Along the same length however fine the grid, so finer fronts are thinner and as sharp.
  let slope = 0.5 * length(air.x.xy) / 480.0 * vec2f(
    air_density(at + vec2i(1, 0), own) - air_density(at - vec2i(1, 0), own),
    air_density(at + vec2i(0, 1), own) - air_density(at - vec2i(0, 1), own),
  );
  return vec4f(slope, pressure, pressure / own);
}

// A cubic B-spline from four filtered reads: a front a few cells wide shows no steps.
fn air_smooth(from_: texture_2d<f32>, cell: vec2f) -> vec4f {
  let size = vec2f(textureDimensions(from_));
  let p = clamp(cell, vec2f(0.0), size - 1.0);
  let at = floor(p) + 0.5;
  let f = fract(p);
  let w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  let w1 = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f);
  let w3 = f * f * f / 6.0;
  let low = w0 + w1;
  let high = 1.0 - low;
  let a = (at - 1.0 + w1 / low) / size;
  let b = (at + 1.0 + w3 / high) / size;
  return low.y * (low.x * textureSampleLevel(from_, airLinear, a, 0.0) + high.x * textureSampleLevel(from_, airLinear, vec2f(b.x, a.y), 0.0)) +
    high.y * (low.x * textureSampleLevel(from_, airLinear, vec2f(a.x, b.y), 0.0) + high.x * textureSampleLevel(from_, airLinear, b, 0.0));
}
fn air_cell(world: vec2f) -> vec2f {
  return vec2f(dot(air.x.xyz, vec3f(world, 1.0)), dot(air.y.xyz, vec3f(world, 1.0)));
}
// The gas at a place, at rest past the grid, whose lower edge is closed: slope of its density, pressure, temperature.
fn air_at(cell: vec2f) -> vec4f {
  let edge = min(min(cell.x, air.x.w - 1.0 - cell.x), cell.y);
  return mix(vec4f(0.0, 0.0, 1.0, 1.0), air_smooth(airState, cell), smoothstep(0.0, 24.0, edge));
}

// The fog that a cell's air would hold in balance; blended over what it held, so fog takes its time to form and to vanish.
@fragment
fn air_condense(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let gas = air_at(pixel.xy - 0.5);
  return vec4f(fog_grams(gas.z, gas.w, air.things[2].x));
}
// The fog at a cell, and what of it stands before the light, which comes along `sun` in cells.
fn air_fog(cell: vec2f, sun: vec2f) -> vec2f {
  var before = 0.0;
  for (var k = 1.0; k < 4.0; k += 1.0) {
    before += k * textureSampleLevel(airFog, airLinear, (cell + k * k * sun + 0.5) / vec2f(air.x.w, air.y.w), 0.0).x;
  }
  return vec2f(air_smooth(airFog, cell).x, before / 6.0);
}

fn air_hash(p: vec2f) -> f32 {
  let q = fract(p * vec2f(0.1031, 0.1137));
  let r = q + dot(q, q.yx + 33.33);
  return fract((r.x + r.y) * r.x * 7.13);
}
fn air_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(air_hash(i), air_hash(i + vec2f(1.0, 0.0)), u.x),
    mix(air_hash(i + vec2f(0.0, 1.0)), air_hash(i + vec2f(1.0, 1.0)), u.x), u.y,
  );
}
fn air_octaves(p: vec2f) -> f32 {
  return 0.53 * air_noise(p) + 0.27 * air_noise(2.03 * p + 7.1) + 0.13 * air_noise(4.1 * p + 3.7) + 0.07 * air_noise(8.3 * p + 1.9);
}


fn air_box(at: vec2f, half_: vec2f) -> f32 {
  let d = abs(at) - half_;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}
fn air_cover(distance_: f32, dot_: f32) -> f32 {
  return 1.0 - smoothstep(-dot_, dot_, distance_);
}

// The pressure over that of the air at rest.
fn air_push(pressure: f32) -> vec3f { return push_colours(pressure - 1.0, 0.4); }
// The bare air and what stands in it, where a picture shows neither sky nor fire.
fn air_bare(gas: vec4f, pixel: vec2f) -> vec3f {
  if (air.knife > 2.5) { return air_push(gas.z); }
  return air_knife(gas.xy, pixel);
}
fn air_solid() -> vec3f { return select(vec3f(0.004), vec3f(0.085, 0.09, 0.105), air.knife > 2.5); }

// What a camera behind a knife edge sees: light that the gas bends one way passes the edge, light bent the other way is
// stopped, so one side of a front is white and the other black.
fn air_knife(slope: vec2f, pixel: vec2f) -> vec3f {
  let across = dot(slope, vec2f(-0.86, 0.5));
  let tone = 0.55 + 0.45 * across / (0.018 + abs(across));
  let grain = 0.03 * (air_hash(floor(pixel)) - 0.5);
  let corner = pixel / view.transform1.yz - 0.5;
  return vec3f(pow(max(tone + grain, 0.0), 2.2) * (0.62 - 0.55 * dot(corner, corner)));
}
