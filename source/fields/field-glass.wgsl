// A pane of glass on a cutting mat (runtime/field-glass.ts), clear or between crossed filters. Places are millimetres
// from the pane's middle, y up. Colours are mixed as the eye sees them and leave through `light_of`.
struct View {
  across: vec2f, up: vec2f, origin: vec2f, raster: vec2f, // pixels: a millimetre right, a millimetre up, the pane's middle
  blow: vec4f, // where, microseconds since and whether there was one
  pixel: f32, // millimetres
  filters: f32, // 1 between crossed filters
}
struct Place { at: vec2f, area: f32, first: u32, }
struct Side { corner: vec2f, joint: i32, cell: u32, }
struct Cell { off: vec2f, vel: vec2f, turn: f32, spin: f32, cracked: f32, pad: f32, }
struct Bond { force: vec2f, turn_a: f32, turn_b: f32, open: f32, pad: f32, }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> places: array<Place>;
@group(0) @binding(2) var<storage, read> sides: array<Side>;
@group(0) @binding(3) var<storage, read> cells: array<Cell>;
@group(0) @binding(4) var<storage, read> bonds: array<Bond>;
@group(0) @binding(5) var<storage, read> stress: array<vec4f>;
/** Per joint its two cells. */
@group(0) @binding(6) var<storage, read> joints: array<Joint>;
struct Joint { a: u32, b: u32, middle: vec2f, normal: vec2f, long: f32, side: f32, sound: f32, uneven: f32, }

/** Share of the stiffness that takes the colours about once round. */
const FRINGE = 0.0003;

fn light_of(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn placed(world: vec2f) -> vec4f {
  let pixel = view.origin + world.x * view.across + world.y * view.up;
  return vec4f(pixel / view.raster * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
/** A line of a grid every `step` mm, 0 to 1. */
fn ruled(at: vec2f, step: f32, wide: f32) -> f32 {
  let off = abs(fract(at / step + 0.5) - 0.5) * step;
  let line = 1.0 - smoothstep(vec2f(0.5 * wide), vec2f(0.5 * wide + view.pixel), off);
  return max(line.x, line.y);
}
/** The mat under the glass, lit from the upper left. */
fn mat_at(at: vec2f) -> vec3f {
  let lamp = exp(-dot(at - vec2f(-24.0, 22.0), at - vec2f(-24.0, 22.0)) / 3600.0);
  let c = mix(vec3f(0.045, 0.10, 0.125), vec3f(0.12, 0.235, 0.26), lamp);
  return c + vec3f(0.10, 0.14, 0.13) * (0.45 * ruled(at, 5.0, 0.06) + 0.75 * ruled(at, 10.0, 0.12)) * (0.4 + lamp);
}
/** Light where the hammer lands, while it pushes. */
fn struck(at: vec2f) -> f32 {
  let away = length(at - view.blow.xy);
  let ring = exp(-pow((away - 2.0) / (0.12 + view.pixel), 2.0));
  return view.blow.w * ring * exp(-view.blow.z / 12.0);
}

struct Sheet { @builtin(position) at: vec4f, @location(0) world: vec2f, }
@vertex fn sheet_vertex(@builtin(vertex_index) k: u32) -> Sheet {
  let uv = vec2f(f32((k << 1u) & 2u), f32(k & 2u));
  let away = uv * view.raster - view.origin;
  let area = view.across.x * view.up.y - view.across.y * view.up.x;
  return Sheet(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0),
    vec2f(away.x * view.up.y - away.y * view.up.x, away.y * view.across.x - away.x * view.across.y) / area);
}
@fragment fn sheet_fragment(in: Sheet) -> @location(0) vec4f {
  let c = select(mat_at(in.world), vec3f(0.030, 0.036, 0.055), view.filters > 0.0);
  return vec4f(light_of(c), 1.0);
}

/** The cell across a side that still holds, or the cell itself. */
fn neighbour(s: u32) -> u32 {
  let k = sides[s].joint;
  let i = sides[s].cell;
  if (k < 0 || bonds[2 * k].open < 0.0) { return i; }
  return select(joints[k].a, joints[k].b, joints[k].a == i);
}
/** One triangle for each side of a cell, from its middle. */
struct Chunk {
  @builtin(position) at: vec4f,
  @location(0) world: vec2f,
  @location(1) home: vec2f,
  @location(2) stress: vec3f,
  @location(3) deep: f32, // millimetres from the side
  @location(4) @interpolate(flat) face: vec3f, // the way out through the side, and 1 where it is a crack
  @location(5) @interpolate(flat) lean: vec3f, // how the shard moved and turned
}
fn chunk(vertex: u32, s: u32, wider: f32) -> Chunk {
  let i = sides[s].cell;
  let place = places[i];
  let first = place.first;
  let count = places[i + 1u].first - first;
  let next = first + (s - first + 1u) % count;
  let core = cells[2u * i];
  let skin = cells[2u * i + 1u];
  let off = (2.0 * core.off + skin.off) / 3.0;
  let turn = (2.0 * core.turn + skin.turn) / 3.0;
  let from_middle = sides[s].corner;
  let along = sides[next].corner - from_middle;
  let out = normalize(vec2f(along.y, -along.x));
  var local = vec2f(0.0);
  var told = stress[i].xyz;
  if (vertex > 0u) {
    let corner = select(s, next, vertex == 2u);
    let before = first + (corner - first + count - 1u) % count;
    // The mean of the cells that meet there, so that no seam shows.
    local = sides[corner].corner;
    told = (told + stress[neighbour(corner)].xyz + stress[neighbour(before)].xyz) / 3.0;
  }
  let c = cos(turn);
  let d = sin(turn);
  let moved = wider * vec2f(c * local.x - d * local.y, d * local.x + c * local.y);
  let world = place.at + off + moved;
  let k = sides[s].joint;
  var crack = 0.0;
  if (k >= 0) { crack = select(0.0, 1.0, bonds[2 * k].open < 0.0); }
  return Chunk(placed(world), world, place.at + local, told, select(0.0, dot(from_middle, out), vertex == 0u),
    vec3f(c * out.x - d * out.y, d * out.x + c * out.y, crack), vec3f(off, turn));
}
/** A hair wider than its cell, so that no gap shows between two that hold. */
@vertex fn chunk_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) s: u32) -> Chunk { return chunk(k, s, 1.01); }
/** The shadow on the mat, off to the lower right. */
@vertex fn shadow_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) s: u32) -> @builtin(position) vec4f {
  return placed(chunk(k, s, 1.0).world + vec2f(0.9, -1.2));
}
@fragment fn shadow_fragment() -> @location(0) vec4f { return vec4f(0.0, 0.0, 0.0, 0.42); }

@fragment fn chunk_fragment(in: Chunk) -> @location(0) vec4f {
  let rounds = rounds_at(length(vec2f(in.stress.x - in.stress.y, 2.0 * in.stress.z)) / FRINGE);
  let step = fwidth(rounds);
  // How lit the broken face is: a mirror that turns away from the lamp.
  let facing = clamp(dot(in.face.xy, vec2f(-0.6, 0.8)), -1.0, 1.0);
  let crack = in.face.z * (1.0 - smoothstep(max(0.04, 0.8 * view.pixel), max(0.08, 1.8 * view.pixel), in.deep));
  let rim = min(HALF.x - abs(in.home.x), HALF.y - abs(in.home.y));
  if (view.filters > 0.0) {
    var c = vec3f(0.055, 0.065, 0.085) + 0.9 * fringes(rounds, step);
    c = mix(c, vec3f(0.80, 0.86, 0.92) * (0.55 + 0.45 * abs(facing)), 0.8 * crack);
    c += vec3f(0.16, 0.19, 0.22) * (1.0 - smoothstep(0.0, 0.35, rim));
    return vec4f(light_of(c + struck(in.world)), 1.0);
  }
  // A loose shard lies a little askew, and its broken edge bends what is behind it.
  let tilt = vec2f(sin(9.0 * in.lean.z + 1.7 * in.lean.x), sin(7.0 * in.lean.z - 1.9 * in.lean.y));
  let bent = in.face.xy * in.face.z * 0.7 * exp(-in.deep / 0.12) + 0.5 * tilt * min(1.0, 4.0 * length(in.lean));
  var c = mat_at(in.world + bent) * vec3f(0.86, 0.97, 0.94) + vec3f(0.012, 0.030, 0.028);
  // A window mirrored in the pane, broken up where shards lean.
  let glint = in.world.x * 0.80 + in.world.y * 0.60 + 30.0 * tilt.x * min(1.0, 4.0 * length(in.lean));
  c += vec3f(0.075, 0.09, 0.10) * (smoothstep(-20.0, -19.0, glint) - smoothstep(-6.0, -5.0, glint) + 0.6 * (smoothstep(-3.0, -2.2, glint) - smoothstep(1.0, 1.8, glint)));
  let edge = 1.0 - smoothstep(0.0, 0.9, rim);
  c = mix(c, vec3f(0.16, 0.42, 0.36) * (0.8 + 0.5 * edge), 0.75 * smoothstep(0.0, 0.25, edge));
  c += vec3f(0.5, 0.75, 0.68) * (1.0 - smoothstep(0.0, 0.12 + view.pixel, abs(rim - 0.8))) * 0.5;
  c = mix(c, mix(vec3f(0.26, 0.46, 0.45), vec3f(0.95, 1.0, 1.0), 0.5 + 0.5 * facing), 0.9 * crack);
  return vec4f(light_of(c + 0.7 * struck(in.world)), 1.0);
}
