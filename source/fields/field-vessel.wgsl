// The stirred bowl from above (runtime/field-vessel.ts): the dye's points are splatted into a half-size layer, a second
// one turns that into the height of a liquid surface, and the last pass draws the table, the glass, the syrup, the dye and the rod.
// Bowl coordinates have the bowl's middle at 0 and its inner wall at radius 1, x right and y down as the grid lies.
struct Vessel {
  // Device pixels of the bowl's middle, then of one bowl radius along x and along y.
  middle: vec2f, along: vec2f, down: vec2f,
  raster: vec2f,
  // The rod's radius, how far from the middle it stands, and its angle.
  rod: f32, arm: f32, angle: f32,
  // 1 is syrup, 0 water.
  thick: f32,
  // Nodes from the first to the middle one, and in a bowl radius.
  centre: vec2f, bowl: f32,
  // A point's radius in the layer's pixels, and what it adds there: where the dye is undiluted, 1 in all.
  dot: f32, share: f32,
  pad: f32,
}
@group(0) @binding(0) var<uniform> vessel: Vessel;
@group(0) @binding(1) var<storage, read> points: array<vec4f>;
@group(0) @binding(2) var layer: texture_2d<f32>;
@group(0) @binding(3) var surface: texture_2d<f32>;
@group(0) @binding(4) var smooth_: sampler;

const TAU = 6.2831853;
// Linear light: raspberry, cobalt, white, violet, green, turquoise.
var<private> DYES = array<vec3f, 6>(
  vec3f(0.72, 0.012, 0.045), vec3f(0.012, 0.075, 0.72), vec3f(0.93, 0.88, 0.78),
  vec3f(0.27, 0.02, 0.62), vec3f(0.005, 0.32, 0.1), vec3f(0.0, 0.42, 0.55),
);

struct Splat {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,
  @location(1) @interpolate(flat) dye: vec3f,
  @location(2) @interpolate(flat) share: f32,
}
@vertex
fn vessel_splat_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) id: u32) -> Splat {
  let at = vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0;
  let node_at = (points[2u * id].xy - vessel.centre) / vessel.bowl;
  let c = cos(vessel.angle);
  let s = sin(vessel.angle);
  let room = vec2f(c * node_at.x - s * node_at.y, s * node_at.x + c * node_at.y);
  // Drawn as far as the flow has stretched the dye around the point, so a thread stays one where its points lie far apart.
  let stretch = points[2u * id + 1u];
  let xx = dot(stretch.xz, stretch.xz);
  let yy = dot(stretch.yw, stretch.yw);
  let xy = dot(stretch.xz, stretch.yw);
  let longest = sqrt(0.5 * (xx + yy) + length(vec2f(0.5 * (xx - yy), xy)));
  // Dye at rest is stretched no way, and atan2(0, 0) is not a number.
  let lean = select(0.5 * atan2(2.0 * xy, xx - yy), 0.0, xy == 0.0 && xx == yy) + vessel.angle;
  let axis = cos(lean) * vessel.along + sin(lean) * vessel.down;
  let forward = axis / length(axis);
  let half_length = vessel.dot * min(longest, 6.0);
  let half_width = max(vessel.dot / longest, 1.3);
  let pixel = vessel.middle + room.x * vessel.along + room.y * vessel.down +
    2.0 * (half_length * at.x * forward + half_width * at.y * vec2f(-forward.y, forward.x));
  let clip = pixel / vessel.raster * 2.0 - 1.0;
  return Splat(vec4f(clip.x, -clip.y, 0.0, 1.0), at, DYES[id % 6u], vessel.share * vessel.dot * vessel.dot / (half_length * half_width));
}
@fragment
fn vessel_splat(in: Splat) -> @location(0) vec4f {
  let fall = max(0.0, 1.0 - dot(in.at, in.at));
  return vec4f(in.dye, 1.0) * (in.share * fall * fall);
}

@vertex
fn vessel_cover(@builtin(vertex_index) corner: u32) -> @builtin(position) vec4f {
  return vec4f(f32(corner & 1u) * 4.0 - 1.0, f32(corner >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
// A mip of the layer enlarged without its pixels showing: a cubic B-spline from four samples.
fn vessel_soft(uv: vec2f, level: f32) -> vec4f {
  let size = vec2f(textureDimensions(layer, u32(level)));
  let p = uv * size - 0.5;
  let f = fract(p);
  let at = floor(p) + 0.5;
  let w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  let w1 = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f);
  let w3 = f * f * f / 6.0;
  let low = w0 + w1;
  let high = 1.0 - low;
  let a = (at - 1.0 + w1 / low) / size;
  let b = (at + 1.0 + w3 / high) / size;
  return low.y * (low.x * textureSampleLevel(layer, smooth_, a, level) + high.x * textureSampleLevel(layer, smooth_, vec2f(b.x, a.y), level)) +
    high.y * (low.x * textureSampleLevel(layer, smooth_, vec2f(a.x, b.y), level) + high.x * textureSampleLevel(layer, smooth_, b, level));
}
// The next mip of the layer.
@fragment
fn vessel_shrink(@builtin(position) at: vec4f) -> @location(0) vec4f {
  return textureSampleLevel(layer, smooth_, at.xy / vec2f(textureDimensions(layer) / 2u), 0.0);
}
// The height of the dye in the layer's pixels: a thick drop rises like a dome, a thread like a fine bead.
@fragment
fn vessel_surface(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let uv = at.xy / vec2f(textureDimensions(layer));
  var height = 0.0;
  for (var level = 0.0; level < 4.5; level += 1.0) {
    height += exp2(level) * smoothstep(0.0, 1.0, vessel_soft(uv, level).a);
  }
  return vec4f(height, 0.0, 0.0, 1.0);
}

fn vessel_noise(at: vec2f) -> f32 {
  return fract(sin(dot(at, vec2f(127.1, 311.7))) * 43758.5453);
}
fn vessel_over(under: vec3f, colour: vec3f, alpha: f32) -> vec3f {
  return mix(under, colour, clamp(alpha, 0.0, 1.0));
}

@fragment
fn vessel_picture(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let away = position.xy - vessel.middle;
  let across = vessel.along.x * vessel.down.y - vessel.along.y * vessel.down.x;
  let at = vec2f(away.x * vessel.down.y - away.y * vessel.down.x, away.y * vessel.along.x - away.x * vessel.along.y) / across;
  let pixel = 1.0 / length(vessel.along);
  let r = length(at);
  let light = normalize(vec2f(-0.55, -0.83));
  let toLight = dot(at / max(r, 1e-5), light);
  let honey = mix(vec3f(0.5, 0.66, 0.7), vec3f(0.84, 0.43, 0.05), vessel.thick);

  // The table, dark, with the bowl's shadow and the light it gathers on the far side.
  var colour = vec3f(0.017, 0.021, 0.03) * (1.25 - 0.3 * length(at - vec2f(-0.5, -0.6)));
  let shifted = at + 0.07 * light;
  colour *= 1.0 - 0.75 * (1.0 - smoothstep(0.98, 1.22, length(shifted)));
  let gathered = exp(-24.0 * abs(length(at + 0.1 * light) - 1.03)) * smoothstep(0.1, 1.0, -toLight);
  colour += honey * gathered * 0.35;

  if (r < 1.06) {
    // The liquid, lit through the bottom: thicker and darker towards the wall.
    let depth = 1.0 - 0.32 * r * r;
    var liquid = honey * (0.42 + 0.62 * depth * depth) * (1.0 + 0.22 * dot(at, light));
    liquid = mix(liquid, liquid * liquid * mix(vec3f(1.4), vec3f(1.15, 1.35, 0.9), vessel.thick), smoothstep(0.72, 1.0, r) * 0.8);

    let uv = position.xy / vessel.raster;
    let size = 1.0 / vec2f(textureDimensions(surface));
    // Mixed in finely, the dye stains the liquid.
    let stain = vessel_soft(uv, 3.0);
    liquid = vessel_over(liquid, stain.rgb / max(stain.a, 1e-4) * (0.35 + 0.75 * depth), 0.28 * (1.0 - exp(-2.5 * stain.a)));

    // Drops and threads: opaque where thick, with a dark edge, light through the thin parts and a wet shine.
    let dye = textureSampleLevel(layer, smooth_, uv, 0.0);
    let slope = vec2f(
      textureSampleLevel(surface, smooth_, uv + vec2f(size.x, 0.0), 0.0).r - textureSampleLevel(surface, smooth_, uv - vec2f(size.x, 0.0), 0.0).r,
      textureSampleLevel(surface, smooth_, uv + vec2f(0.0, size.y), 0.0).r - textureSampleLevel(surface, smooth_, uv - vec2f(0.0, size.y), 0.0).r,
    );
    let cover = 1.0 - exp(-3.6 * max(0.0, dye.a - 0.03));
    let normal = normalize(vec3f(-0.42 * slope, 1.0));
    let lamp = normalize(vec3f(light, 0.95));
    let half_ = normalize(lamp + vec3f(0.0, 0.0, 1.0));
    let tint = dye.rgb / max(dye.a, 1e-4);
    let shine = pow(max(dot(normal, half_), 0.0), 90.0);
    let sheen = pow(max(dot(normal, half_), 0.0), 9.0);
    let body = tint * (0.32 + 0.85 * max(dot(normal, lamp), 0.0)) + tint * tint * 0.25;
    // A drop also darkens the liquid beside it, on the side away from the light.
    let shade = vessel_soft(uv + light * 5.0 * size, 2.0).a;
    liquid *= 1.0 - 0.3 * clamp(shade, 0.0, 1.0);
    liquid = vessel_over(liquid, body + vec3f(0.06) * sheen, cover);
    liquid += vec3f(1.0, 0.98, 0.94) * shine * 0.9 * smoothstep(0.35, 0.95, dye.a);

    // The rod and its arm from the middle, with a soft shadow in the liquid.
    let c = cos(vessel.angle);
    let s = sin(vessel.angle);
    let turned = vec2f(c * at.x + s * at.y, c * at.y - s * at.x);
    let shadowAt = at + 0.055 * light;
    let shadow = vec2f(c * shadowAt.x + s * shadowAt.y, c * shadowAt.y - s * shadowAt.x);
    let rodShadow = length(shadow - vec2f(vessel.arm, 0.0)) - vessel.rod;
    let armShadow = length(shadow - vec2f(clamp(shadow.x, 0.0, vessel.arm), 0.0)) - 0.022;
    liquid *= 1.0 - 0.5 * (1.0 - smoothstep(-0.03, 0.05, min(rodShadow, armShadow)));
    let bar = length(turned - vec2f(clamp(turned.x, 0.0, vessel.arm), 0.0));
    let steel = mix(vec3f(0.16, 0.18, 0.21), vec3f(0.78, 0.82, 0.88), pow(clamp(1.0 - abs(turned.y / 0.022 + 0.35), 0.0, 1.0), 1.5));
    liquid = vessel_over(liquid, steel, 1.0 - smoothstep(-pixel, pixel, bar - 0.022));
    let hub = length(at);
    liquid = vessel_over(liquid, vec3f(0.3, 0.33, 0.38) * (0.9 + 0.7 * dot(at / 0.045, light)), 1.0 - smoothstep(-pixel, pixel, hub - 0.045));
    let knob = at - vessel.arm * vec2f(c, s);
    let q = length(knob) / vessel.rod;
    let dome = sqrt(max(0.0, 1.0 - q * q * 0.92));
    let round_ = normalize(vec3f(knob / vessel.rod, dome));
    let lit = max(dot(round_, lamp), 0.0);
    var handle = vec3f(0.33, 0.36, 0.42) * (0.2 + 0.95 * lit) + vec3f(0.9) * pow(max(dot(round_, half_), 0.0), 60.0);
    handle += honey * 0.25 * smoothstep(0.6, 1.0, q) * max(0.0, -dot(knob / vessel.rod, light));
    // A groove around it says it can be held.
    handle *= 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.05, abs(q - 0.62)));
    liquid = vessel_over(liquid, handle, 1.0 - smoothstep(-pixel, pixel, length(knob) - vessel.rod));

    // The wall: a bright inner edge, clear glass, and the lamp in it twice.
    let glassy = smoothstep(0.985 - pixel, 0.995, r);
    let wall = (r - 0.99) / 0.05;
    var glass = mix(honey * 0.5, vec3f(0.35, 0.42, 0.48), smoothstep(0.0, 0.7, wall)) * (0.35 + 0.4 * abs(toLight));
    glass += vec3f(0.85, 0.93, 1.0) * exp(-90.0 * (wall - 0.55) * (wall - 0.55)) * (0.25 + 1.1 * pow(max(toLight, 0.0), 6.0));
    glass += honey * 0.8 * exp(-60.0 * (wall - 0.2) * (wall - 0.2)) * pow(max(-toLight, 0.0), 3.0);
    liquid = vessel_over(liquid, glass, glassy);
    // The lamp on the still surface.
    let window = at - vec2f(-0.46, -0.66);
    let across_ = vec2f(dot(window, vec2f(0.83, -0.55)) / 0.26, dot(window, vec2f(0.55, 0.83)) / 0.05);
    liquid += vec3f(1.0, 0.97, 0.92) * 0.1 * exp(-dot(across_, across_) * 1.6) * (1.0 - glassy);
    colour = vessel_over(colour, liquid, 1.0 - smoothstep(1.045 - pixel, 1.045 + pixel, r));
  }
  // Too fine to see, it keeps the wide dark gradients from banding.
  colour += (vessel_noise(position.xy) - 0.5) * 0.0015;
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
