// Clear plastic under load between two dark filters, or as it looks without them (runtime/field-plastic.ts), in its
// workshop (field-plastic-room.wgsl) or alone. Places are
// cells from the lower left corner. Colours are light, not what a screen is sent.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a cell right, a cell up, the lower left corner
  delay: f32,   // nm for a stretch of 1
  single: f32,  // 1 for light of one colour
  filters: f32, // 1 between the filters
  pixel: f32,   // cells
  // A piece that fell: its middle at rest and now, the cosine and sine of its turn, whether it did, and 1 in the workshop.
  rest: vec2f, place: vec2f, turn: vec2f, fell: f32, room: f32,
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> filled: array<u32>;
@group(0) @binding(2) var<storage, read> shift: array<vec4f>;
@group(0) @binding(3) var<storage, read> sums: array<vec4f>;
@group(0) @binding(4) var<storage, read> stress: array<vec4f>;
/** Per corner the depth in the plastic and in the steel. */
@group(0) @binding(5) var<storage, read> depths: array<vec2f>;
@group(0) @binding(6) var<storage, read> white: array<vec4f>;

const WIDE = SIZE.x + 1u;
const HAND = 7u;
const LAP = 1.6;
/** nm of the lamp with one colour: sodium's yellow. */
const YELLOW = 589.0;

fn placed(at: vec2f) -> vec4f {
  let pixel = view.origin + at.x * view.across + at.y * view.up;
  return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
/** The ground where the shape is shown alone: a filter that lets nothing through, or a lit table. */
fn bench(at: vec2f) -> vec3f {
  let away = (at - 0.5 * vec2f(SIZE)) / f32(SIZE.x);
  let lamp = exp(-3.0 * dot(away, away));
  return mix(vec3f(0.30, 0.34, 0.37) * (0.45 + 0.55 * lamp), vec3f(0.0035, 0.0045, 0.0075) * (0.35 + lamp), view.filters);
}

struct Sheet { @builtin(position) at: vec4f, @location(0) home: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let corner = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let pixel = corner * view.raster - view.origin;
  let det = view.across.x * view.up.y - view.across.y * view.up.x;
  let home = vec2f(pixel.x * view.up.y - pixel.y * view.up.x, view.across.x * pixel.y - view.across.y * pixel.x) / det;
  return Sheet(vec4f(corner * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), home);
}
@fragment fn sheet_fragment(in: Sheet) -> @location(0) vec4f { return vec4f(bench(in.home), 1.0); }

/** How far a corner has moved. */
fn moved_at(p: vec2u) -> vec2f {
  let moved = shift[p.y * WIDE + p.x];
  let pull = sums[HAND].zw;
  // What is left of the bend from before it tore in two (`part_in_two` in plastic-grid.wgsl).
  let bent = sums[HAND + 1u].y * shift[WIDE * (SIZE.y + 1u) + p.y * WIDE + p.x].xy;
  return pull.x * moved.xy + pull.y * moved.zw + bent;
}
/** Every cell where its corners have gone to. */
@vertex fn cell_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Sheet {
  let e = filled[i];
  let corner = array<vec2u, 6>(vec2u(0u), vec2u(1u, 0u), vec2u(0u, 1u), vec2u(0u, 1u), vec2u(1u, 0u), vec2u(1u))[k];
  let p = vec2u(e % SIZE.x, e / SIZE.x) + corner;
  var at = vec2f(p) + moved_at(p);
  // `part_in_two` marks the piece that came off with a 1.
  if (view.fell > 0.0 && shift[p.y * WIDE + p.x].x > 0.5) {
    let d = at - view.rest;
    at = view.place + vec2f(view.turn.x * d.x - view.turn.y * d.y, view.turn.y * d.x + view.turn.x * d.y);
  }
  return Sheet(placed(at), vec2f(p));
}
fn depth_at(p: vec2i) -> vec2f {
  let c = vec2u(clamp(p, vec2i(0), vec2i(SIZE)));
  return depths[c.y * WIDE + c.x];
}
fn bend(t: f32) -> vec4f {
  return 0.5 * vec4f(t * (t * (2.0 - t) - 1.0), t * t * (3.0 * t - 5.0) + 2.0, t * (t * (4.0 - 3.0 * t) + 1.0), t * t * (t - 1.0));
}
/** The distance to the edge. A smooth curve through 16 corners, so that it stays round however near one looks. */
fn depth_of(at: vec2f) -> vec2f {
  let low = vec2i(floor(at));
  let t = at - vec2f(low);
  let flat = mix(mix(depth_at(low), depth_at(low + vec2i(1, 0)), t.x), mix(depth_at(low + vec2i(0, 1)), depth_at(low + vec2i(1)), t.x), t.y);
  if (all(abs(flat) > vec2f(2.0))) { return flat; }
  let x = bend(t.x);
  let y = bend(t.y);
  var sum = vec2f(0.0);
  for (var j = 0; j < 4; j++) {
    for (var i = 0; i < 4; i++) { sum += x[i] * y[j] * depth_at(low + vec2i(i - 1, j - 1)); }
  }
  return sum;
}
fn stress_of(at: vec2f) -> vec2f {
  let low = min(vec2u(at), SIZE - 1u);
  let t = at - vec2f(low);
  let i = low.y * WIDE + low.x;
  let s = mix(mix(stress[i], stress[i + 1u], t.x), mix(stress[i + WIDE], stress[i + WIDE + 1u], t.x), t.y);
  let pull = sums[HAND + 1u].zw;
  return pull.x * s.xy + pull.y * s.zw;
}
/** The light that comes through, by how far its halves are apart. */
fn stripes(delay: f32) -> vec3f {
  // Stripes finer than the pixels blend.
  let blur = smoothstep(0.35, 0.8, fwidth(delay) / 550.0);
  if (view.single > 0.0) {
    return vec3f(1.0, 0.62, 0.10) * mix(0.5 - 0.5 * cos(2.0 * PI * delay / YELLOW), 0.5, blur);
  }
  let k = delay / LIGHT_STEP;
  let i = min(u32(k), LIGHT_COUNT - 2u);
  return mix(mix(white[i].rgb, white[i + 1u].rgb, min(k - f32(i), 1.0)), vec3f(0.5), blur);
}

/** The shape alone on its ground. */
@fragment fn cell_fragment(in: Sheet) -> @location(0) vec4f {
  let depth = depth_of(in.home);
  let s = stress_of(in.home);
  let light = stripes(view.delay * length(s));
  let cover = smoothstep(0.0, 1.0, max(depth.x, depth.y) / view.pixel);
  // How the edge faces the lamp, up and to the left.
  let slope = depth_of(in.home + vec2f(0.6, -0.8)) - depth;
  var c: vec3f;
  if (view.filters > 0.0) {
    let rim = 1.0 - smoothstep(0.0, 3.5, depth.x);
    // Some light finds its way round the filters, so an unloaded shape is there to be seen.
    c = vec3f(0.013, 0.017, 0.024) + 0.92 * light + vec3f(0.050, 0.060, 0.075) * rim * (0.75 + 0.5 * slope.x);
  } else {
    let rim = 1.0 - smoothstep(0.0, 7.0, depth.x);
    c = bench(in.home) * vec3f(0.80, 0.90, 0.92) + vec3f(0.02, 0.03, 0.03);
    c *= 1.0 - 0.45 * rim;
    c += vec3f(0.55, 0.62, 0.65) * rim * max(0.0, slope.x);
  }
  let rim = 1.0 - smoothstep(0.0, 5.0, depth.y + LAP);
  let grain = 0.5 + 0.5 * sin(1.7 * in.home.y + 0.6 * sin(0.9 * in.home.y));
  let steel = vec3f(0.050, 0.058, 0.070) * (0.92 + 0.08 * grain) * mix(2.6, 1.0, view.filters) * (1.0 + rim * (0.2 + 0.9 * slope.y));
  // Steel reaches a little over the plastic beside it: there the stripes follow the single cells.
  c = mix(c, steel, smoothstep(0.0, 1.0, (depth.y + LAP) / view.pixel));
  return vec4f(c * cover, cover);
}
