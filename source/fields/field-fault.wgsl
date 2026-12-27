// Two plates from above (runtime/field-fault.ts): the land they carry, the load in the ground and its waves. Places are
// kilometres from the middle of the fault, y down. Colours are mixed as the eye sees them and leave through `light_of`.
struct View {
  across: vec2f, down: vec2f, origin: vec2f, raster: vec2f, // pixels: a kilometre right, a kilometre down, the middle
  pixel: f32, // kilometres
  shown: f32, // 0 the land with the load, 1 the load alone, 2 the waves
  mended: f32, // how far the new roads have taken the place of the old ones
}
struct Spot { rough: f32, sticks: f32, loose: f32, rest: f32, speed: f32, slipped: f32, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> speeds: array<vec4f>;
@group(0) @binding(2) var<storage, read> stress: array<vec4f>;
@group(0) @binding(3) var<storage, read> moved: array<vec4f>;
@group(0) @binding(4) var<storage, read> spots: array<Spot>;
@group(0) @binding(5) var<storage, read> clock: array<f32>; // as the head of Clock in fault.wgsl
@group(0) @binding(6) var<storage, read> profile: array<vec2f>;
@group(0) @binding(7) var<storage, read> marks: array<vec2f>;
@group(0) @binding(8) var land: texture_2d<f32>;
@group(0) @binding(9) var smooth_land: sampler;

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }

@vertex fn fault_vertex(@builtin(vertex_index) k: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((k << 1u) & 2u), f32(k & 2u)) * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}

/** The four nodes around a place given in nodes, and their shares. */
struct Near { k: vec4u, w: vec4f, }
fn near(at: vec2f, low: f32, high: f32) -> Near {
  let p = vec2f(clamp(at.x, 0.0, f32(COLUMNS) - 1.001), clamp(at.y, low, high));
  let i = vec2u(floor(p));
  let f = p - floor(p);
  let j = min(i.y + 1u, u32(high));
  let g = 1.0 - f;
  return Near(vec4u(i.y * COLUMNS + i.x, i.y * COLUMNS + i.x + 1u, j * COLUMNS + i.x, j * COLUMNS + i.x + 1u),
    vec4f(g.x * g.y, f.x * g.y, g.x * f.y, f.x * f.y));
}
/** How far a node has gone along the fault since the older and the newer roads were laid, and across it, in metres. */
fn gone(k: u32) -> vec3f {
  let j = k / COLUMNS;
  let side = select(-1.0, 1.0, j > ROW);
  let along = clock[4] * profile[j].y + moved[k].x + side * (clock[4] * PROFILE + clock[6]);
  return vec3f(along - marks[k], moved[k].y);
}

/** A line of a wanted width in km, `off` from its middle. */
fn line(off: f32, wide: f32) -> f32 { return 1.0 - smoothstep(0.5 * wide - 0.5 * view.pixel, 0.5 * wide + 0.5 * view.pixel, abs(off)); }
/** x of the road that crosses the fault near place k, and its slope. */
fn road(k: i32, y: f32) -> vec2f {
  let a = chance(vec2i(k, 0), 101u);
  let b = chance(vec2i(k, 0), 102u);
  let turn = y / (6.0 + 5.0 * b) + 6.28 * a;
  return vec2f(14.0 * (f32(k) + 0.5 * (a - 0.5)) + 1.3 * sin(turn) + 0.12 * (b - 0.5) * y, 1.3 * cos(turn) / (6.0 + 5.0 * b) + 0.12 * (b - 0.5));
}
/** Houses of the village around `centre`: a street plan of cells, some with a house and its shadow. */
fn houses(p: vec2f, centre: vec2f, c: vec3f, village: i32) -> vec3f {
  let turn = 1.4 * (chance(vec2i(village, 1), 111u) - 0.5);
  let q = vec2f(cos(turn) * p.x + sin(turn) * p.y, cos(turn) * p.y - sin(turn) * p.x);
  var out = c;
  let cell = vec2i(floor(q / vec2f(0.86, 0.74)));
  // The shadow of a neighbour may reach over, so the cell to the upper left counts too.
  for (var n = 0; n < 4; n++) {
    let at = cell - vec2i(n & 1, n >> 1u);
    let there = chance(at + 31 * village, 112u);
    let middle = (vec2f(at) + 0.5) * vec2f(0.86, 0.74);
    if (there < 0.35 || length(middle) > 1.7 + 0.8 * there) { continue; }
    // None in the river, which is the only blue in the land.
    let ground = centre + vec2f(cos(turn) * middle.x - sin(turn) * middle.y, sin(turn) * middle.x + cos(turn) * middle.y);
    let left = textureSampleLevel(land, smooth_land, (ground - vec2f(0.4, 0.0)) / LAND + 0.5, 0.0).rgb;
    let right = textureSampleLevel(land, smooth_land, (ground + vec2f(0.4, 0.0)) / LAND + 0.5, 0.0).rgb;
    if (left.b > left.r || right.b > right.r) { continue; }
    let half = vec2f(0.17 + 0.10 * chance(at, 113u + u32(village)), 0.13 + 0.04 * there);
    let d = q - middle;
    let soft = 0.5 * view.pixel + 0.01;
    let fall = max(abs(d.x - 0.10) - half.x, abs(d.y - 0.09) - half.y);
    out = mix(out, out * 0.45, 1.0 - smoothstep(-soft, soft, fall));
    let wall = max(abs(d.x) - half.x, abs(d.y) - half.y);
    let red = chance(at, 114u);
    var roof = mix(vec3f(0.66, 0.31, 0.22), vec3f(0.52, 0.43, 0.40), step(0.62, red));
    roof *= select(0.82, 1.18, d.y < 0.0);
    out = mix(out, roof, 1.0 - smoothstep(-soft, soft, wall));
  }
  return out;
}
/** The land as its people laid it out, at the place where a point of it was then. */
fn land_at(p: vec2f) -> vec3f {
  var c = textureSampleLevel(land, smooth_land, p / LAND + 0.5, 0.0).rgb;
  // Fences run straight across the fault.
  let post = 3.5;
  let fence = (fract(p.x / post + 0.5) - 0.5) * post;
  let long = 4.5 + 3.0 * chance(vec2i(i32(floor(p.x / post + 0.5)), 0), 121u);
  let reach = 1.0 - smoothstep(long - 0.1, long, abs(p.y));
  c = mix(c, vec3f(0.93, 0.90, 0.80), 0.8 * reach * line(fence, max(0.075, 1.3 * view.pixel)));
  let high = p.y - 16.0 - 1.6 * sin(p.x / 13.0);
  c = mix(c, vec3f(0.20, 0.21, 0.20), 0.8 * line(high, 0.52));
  c = mix(c, vec3f(0.80, 0.76, 0.66), line(high, 0.34));
  let first = i32(round(p.x / 14.0));
  for (var k = first - 1; k <= first + 1; k++) {
    let way = road(k, p.y);
    let off = (p.x - way.x) / sqrt(1.0 + way.y * way.y);
    c = mix(c, vec3f(0.20, 0.21, 0.20), 0.85 * line(off, 0.74));
    c = mix(c, vec3f(0.90, 0.86, 0.76), line(off, 0.50));
  }
  // A village beside most roads, on one side of the fault or the other.
  for (var k = first - 1; k <= first + 1; k++) {
    let up = chance(vec2i(k, 2), 131u);
    let y = select(-1.0, 1.0, up > 0.5) * (4.2 + 14.0 * fract(7.0 * up));
    let at = vec2f(road(k, y).x + 2.7, y);
    if (length(p - at) < 3.2) { c = houses(p - at, at, c, k); }
  }
  return c;
}

/** From nothing over ember and amber to nearly white. */
fn load_colour(t: f32) -> vec3f {
  let low = mix(vec3f(0.60, 0.13, 0.08), vec3f(0.93, 0.36, 0.08), saturate(t / 0.35));
  let middle = mix(low, vec3f(1.0, 0.70, 0.18), saturate((t - 0.35) / 0.3));
  return mix(middle, vec3f(1.0, 0.96, 0.80), saturate((t - 0.65) / 0.35));
}

@fragment fn fault_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let away = at.xy - view.origin;
  let area = view.across.x * view.down.y - view.across.y * view.down.x;
  let p = vec2f(away.x * view.down.y - away.y * view.down.x, away.y * view.across.x - away.x * view.across.y) / area;
  let place = p / CELL + 0.5 * vec2f(f32(COLUMNS), f32(ROWS)) - 0.5;
  // The two sides of the fault never mix.
  let lower = p.y >= 0.0;
  let low = select(0.0, f32(ROW + 1u), lower);
  let high = select(f32(ROW), f32(ROWS - 1u), lower);
  let face = near(place - vec2f(0.5, 0.0), low, high);
  var shift = vec3f(0.0);
  var speed = vec2f(0.0);
  var pushed = vec2f(0.0);
  for (var n = 0; n < 4; n++) {
    let k = face.k[n];
    shift += face.w[n] * gone(k);
    speed += face.w[n] * speeds[k].xy;
  }
  let node = near(place, low, high);
  for (var n = 0; n < 4; n++) { pushed += node.w[n] * stress[node.k[n]].xy; }
  // The shear lies on the corners, one row of them on the fault itself.
  let corner = near(place - 0.5, select(0.0, f32(ROW), lower), select(f32(ROW), f32(ROWS - 1u), lower));
  let load = clock[4] - MOVING * (1.0 - clock[5]);
  var shear = 0.0;
  for (var n = 0; n < 4; n++) {
    let k = corner.k[n];
    shear += corner.w[n] * (stress[k].z + load * profile[k / COLUMNS].x);
  }
  let loaded = length(vec2f(0.5 * (pushed.x - pushed.y), shear)) / FULL;
  let drawn = ENLARGED / 1000.0;
  // Ripples as light and shade: the ground leans with its speed.
  let lean = dot(speed, vec2f(-0.75, -0.65)) / 0.5;
  let ripple = sign(lean) * min(1.0, sqrt(abs(lean)));
  let shaken = 1.0 - exp(-length(speed) / 0.10);
  var c: vec3f;
  if (view.shown < 0.5 || view.shown > 1.5) {
    c = land_at(p - drawn * shift.yz);
    if (view.mended < 1.0) { c = mix(land_at(p - drawn * shift.xz), c, view.mended); }
  }
  if (view.shown < 0.5) {
    c *= 1.0 + 0.42 * ripple;
    c = mix(c, load_colour(loaded), 0.86 * smoothstep(0.02, 0.45, loaded));
    c += vec3f(0.11, 0.14, 0.16) * shaken * max(0.0, ripple);
  } else if (view.shown < 1.5) {
    c = mix(vec3f(0.045, 0.055, 0.080), load_colour(loaded), smoothstep(0.0, 0.40, loaded));
    let rounds = loaded * FULL / 2.0;
    let edge = fwidth(rounds);
    c = mix(c, vec3f(0.03), 0.35 * (1.0 - smoothstep(0.6 * edge, 1.6 * edge, abs(fract(rounds + 0.5) - 0.5))) * step(0.5, rounds));
  } else {
    let way = clamp(speed.x / 0.22, -1.0, 1.0);
    let bright = pow(abs(way), 0.6);
    c = 0.34 * dot(c, vec3f(0.3, 0.6, 0.1)) * vec3f(0.80, 0.95, 1.10);
    c = mix(c, select(vec3f(0.20, 0.62, 1.0), vec3f(1.0, 0.56, 0.16), way > 0.0), 0.88 * bright);
    c += vec3f(0.35) * bright * bright * bright;
  }
  // The fault: a dark trace, and white-hot where it slips now.
  let column = i32(clamp(place.x - 0.5, 0.0, f32(COLUMNS) - 1.0));
  var slips = 0.0;
  var shares = 0.0;
  for (var n = -5; n <= 6; n++) {
    let spot = spots[clamp(column + n, 0, i32(COLUMNS) - 1)];
    let off = (place.x - 0.5 - f32(column + n)) / 2.0;
    let share = exp(-off * off);
    slips += share * spot.speed * spot.sticks;
    shares += share;
  }
  slips /= shares;
  let hot = 1.0 - exp(-slips / 0.35);
  c = mix(c, vec3f(0.10, 0.08, 0.08), 0.75 * line(p.y, max(0.13, 1.6 * view.pixel)));
  c += hot * vec3f(1.0, 0.86, 0.62) * (0.75 * exp(-abs(p.y) / 0.55) + 0.25 * exp(-abs(p.y) / 1.8));
  c = mix(c, vec3f(1.0, 0.99, 0.94), hot * line(p.y, max(0.26, 2.4 * view.pixel)));
  return vec4f(light_of(c), 1.0);
}
