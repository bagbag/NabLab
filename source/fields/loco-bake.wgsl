// Pictures made once when the locomotive is first shown: each kind of tree and grass piece by piece, then the slopes beyond
// the fields with those trees on them, and the sky. fields/loco-land.wgsl stands them up.
struct Piece { a: vec4f, b: vec4f, n: vec4f }
@group(0) @binding(12) var<storage, read> pieces: array<Piece>;
@group(0) @binding(14) var before_color: texture_2d<f32>;
@group(0) @binding(15) var before_shape: texture_2d<f32>;

const HUES = array<vec3f, 8>(vec3f(0.085, 0.066, 0.050), vec3f(0.42, 0.40, 0.37), vec3f(0.048, 0.080, 0.020), vec3f(0.090, 0.118, 0.028),
  vec3f(0.022, 0.044, 0.022), vec3f(0.080, 0.128, 0.030), vec3f(0.29, 0.225, 0.110), vec3f(0.72, 0.70, 0.62));
struct Bit { @builtin(position) at: vec4f, @location(0) uv: vec2f, @location(1) n: vec3f, @location(2) @interpolate(flat) what: vec3f, @location(3) @interpolate(flat) across_: vec2f }
@vertex fn bit_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Bit {
  let piece = pieces[k];
  let what = floor(piece.n.w);
  let end = i > 1u;
  let side = f32(i & 1u) * 2.0 - 1.0;
  var way = piece.b.xy - piece.a.xy;
  if (dot(way, way) < 1e-9) { way = vec2f(1e-4, 0.0); }
  let across_ = normalize(vec2f(-way.y, way.x));
  let leaf = what > 1.5 && what < 3.5;
  let wide = select(piece.a.w, piece.b.w, end) * select(1.0, 0.45 + 0.55 * abs(piece.n.z), leaf);
  let p = select(piece.a.xyz, piece.b.xyz, end) + vec3f(across_ * side * wide, 0.0);
  return Bit(vec4f(2.0 * p.x, 2.0 * p.y - 1.0, 0.5 + 0.9 * p.z, 1.0), vec2f(side, f32(end)), piece.n.xyz,
    vec3f(what, fract(piece.n.w), hash(vec2f(f32(k), 3.0))), across_);
}
struct Grown { @location(0) color: vec4f, @location(1) shape: vec4f }
@fragment fn bit_fragment(in: Bit) -> Grown {
  let what = i32(in.what.x);
  var hues = HUES;
  var c = hues[what] * (0.70 + 0.60 * in.what.z);
  var n = normalize(in.n);
  if (what < 2) {
    n = normalize(vec3f(in.across_ * in.uv.x, sqrt(max(0.05, 1.0 - in.uv.x * in.uv.x))));
    if (what == 1) { c *= mix(1.0, 0.22, step(0.72, noise(vec2f(in.at.x * 0.10, in.at.y * 0.45)))); }
  } else if (what < 4) {
    // A leaf's outline, and its rib.
    let y = 2.0 * in.uv.y - 1.0;
    if (abs(in.uv.x) > sqrt(max(0.0, 1.0 - y * y)) * (1.0 - 0.25 * y)) { discard; }
    c *= 1.0 + 0.3 * f32(abs(in.uv.x) < 0.14);
    c = mix(c, c * vec3f(1.9, 1.25, 0.7), step(0.93, in.what.z));
  }
  if (n.z < 0.0) { n.z = -0.5 * n.z; }
  return Grown(vec4f(c, 1.0), vec4f(0.5 + 0.5 * n, in.what.y / 0.98));
}
/** Each size out of the one before. */
@fragment fn smaller_fragment(in: Sheet) -> Grown {
  let q = 2 * vec2i(in.at.xy);
  var color = vec4f(0.0);
  var shape = vec4f(0.0);
  for (var k = 0; k < 4; k++) {
    let c = textureLoad(before_color, q + vec2i(k & 1, k >> 1u), 0);
    color += 0.25 * c;
    shape += c.a * textureLoad(before_shape, q + vec2i(k & 1, k >> 1u), 0);
  }
  return Grown(color, shape / max(0.004, 4.0 * color.a));
}
@fragment fn halved_fragment(in: Sheet) -> @location(0) vec4f {
  let q = 2 * vec2i(in.at.xy);
  return 0.25 * (textureLoad(before_color, q, 0) + textureLoad(before_color, q + vec2i(1, 0), 0) + textureLoad(before_color, q + vec2i(0, 1), 0) + textureLoad(before_color, q + vec2i(1, 1), 0));
}

/** Noise that repeats after so many cells along x. */
fn ring_noise(p: vec2f, cells: f32) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  let a = i.x - cells * floor(i.x / cells);
  let b = (a + 1.0) - cells * floor((a + 1.0) / cells);
  return mix(mix(hash(vec2f(a, i.y)), hash(vec2f(b, i.y)), w.x), mix(hash(vec2f(a, i.y + 1.0)), hash(vec2f(b, i.y + 1.0)), w.x), w.y);
}
fn ring_hills(x: f32, period: f32, cells: f32, seed: f32) -> f32 {
  let u = x / period * cells;
  return 0.58 * ring_noise(vec2f(u, seed), cells) + 0.27 * ring_noise(vec2f(2.0 * u, seed + 5.0), 2.0 * cells) + 0.10 * ring_noise(vec2f(5.0 * u, seed + 9.0), 5.0 * cells) + 0.05 * ring_noise(vec2f(11.0 * u, seed + 14.0), 11.0 * cells);
}
/** A slope's edge against what lies behind it. */
fn ridge(k: u32, x: f32) -> f32 {
  if (k == 0u) { return -7.6 + 2.6 * ring_hills(x, 150.0, 3.0, 2.0); }
  if (k == 1u) { return -4.0 + 44.0 * ring_hills(x, 540.0, 3.0, 21.0); }
  return -20.0 + 330.0 * pow(ring_hills(x, 2800.0, 4.0, 41.0), 1.25);
}
const SLOPE_DEEP = array<f32, 3>(110.0, 620.0, 2600.0);
/** Where wood stands on a slope: metres along it and into the distance. */
fn slope_wood(k: u32, x: f32, d: f32) -> f32 {
  var lines = SLOPES;
  let period = lines[k].w;
  let cells = select(select(18.0, 9.0, k == 1u), 5.0, k == 0u);
  let v = d / period * cells * select(1.7, 1.2, k == 0u);
  return 0.7 * ring_noise(vec2f(x / period * cells, v + 3.0), cells) + 0.3 * ring_noise(vec2f(x / period * cells * 3.0, 3.0 * v + 1.0), cells * 3.0);
}
struct Slope { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) @interpolate(flat) k: u32 }
@vertex fn slope_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Slope {
  var lines = SLOPES;
  let s = lines[k];
  let c = vec2f(f32(i & 1u), f32(i >> 1u));
  return Slope(vec4f(2.0 * c - 1.0, 0.0, 1.0), vec2f(c.x * s.w, mix(s.y, s.z, c.y)), k);
}
@fragment fn slope_fragment(in: Slope) -> @location(0) vec4f {
  var lines = SLOPES;
  let s = lines[in.k];
  var deeps = SLOPE_DEEP;
  let top = ridge(in.k, in.p.x);
  let texel = fwidth(in.p.y);
  let wood_edge = select(0.0, 9.0 * ring_noise(vec2f(in.p.x / s.w * 420.0, 5.0), 420.0), in.k == 2u);
  let cover = clamp((top + wood_edge - in.p.y) / texel + 0.5, 0.0, 1.0);
  let v = clamp((in.p.y - s.y) / (top - s.y), 0.0, 1.0);
  let d = v * deeps[in.k];
  let cells = select(select(26.0, 9.0, in.k == 1u), 3.0, in.k == 0u);
  // Fields, each of one color, meadows most.
  let row = floor(d / deeps[in.k] * select(9.0, 3.0, in.k == 0u) + 0.6 * ring_noise(vec2f(in.p.x / s.w * cells * 0.5 * 2.0, 8.0), cells));
  let across_ = in.p.x / s.w * cells + 0.37 * row;
  let cell = vec2f(floor(across_) - cells * floor(floor(across_) / cells), row);
  let kind = hash(cell + 7.0 + 31.0 * f32(in.k));
  var c = select(select(vec3f(0.098, 0.130, 0.042), vec3f(0.215, 0.168, 0.078), kind > 0.62), vec3f(0.128, 0.094, 0.064), kind > 0.86);
  c *= 0.85 + 0.3 * hash(cell + 2.0);
  c *= 0.80 + 0.4 * ring_noise(vec2f(in.p.x / s.w * 260.0, d * 260.0 / s.w * 3.0), 260.0);
  let e = 0.004 * s.w;
  // Which way the ground looks: toward the eye, and aside as the ridge falls.
  let n = normalize(vec3f(-(ridge(in.k, in.p.x + e) - ridge(in.k, in.p.x - e)) / (2.0 * e) * 1.6 + 0.5 * (ring_noise(vec2f(in.p.x / s.w * cells * 2.0, d / s.w * cells * 5.0), cells * 2.0) - 0.5), 1.0, 0.42));
  var light = c * (SUNLIGHT * 0.80 * max(0.05, dot(n, SUN_WAY)) + 1.1 * vec3f(0.30, 0.34, 0.40));
  let wood = smoothstep(0.545, 0.565, slope_wood(in.k, in.p.x, d));
  if (in.k == 2u) {
    // So far off a wood is only its crowns.
    let crowns = ring_noise(vec2f(in.p.x / s.w * 420.0, in.p.y / 6.0), 420.0);
    light = mix(light, vec3f(0.036, 0.058, 0.026) * (SUNLIGHT * (0.12 + 0.62 * crowns * crowns) + vec3f(0.3, 0.36, 0.44)), wood);
  } else {
    light = mix(light, light * vec3f(0.24, 0.30, 0.26), wood);
  }
  return vec4f(light / LIT_MOST, 1.0) * cover;
}
struct Stood { @builtin(position) at: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) own: vec2f }
/** Trees on the two nearer slopes, the farthest first. */
@vertex fn stood_vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Stood {
  let k = select(0u, 1u, n >= 4096u);
  var lines = SLOPES;
  let s = lines[k];
  var deeps = SLOPE_DEEP;
  let across_ = select(48u, 110u, k == 1u);
  let rows = select(14.0, 34.0, k == 1u);
  let m = (n - 4096u * k) / 2u;
  let row = f32(m / across_);
  var out: Stood;
  out.at = vec4f(0.0, 0.0, -1.0, 1.0);
  if (row >= rows) { return out; }
  let seed = vec2f(f32(m % across_), row + 70.0 * f32(k));
  let r = vec4f(hash(seed + 0.3), hash(seed + 11.3), hash(seed + 23.7), hash(seed + 41.1));
  let x = (f32(m % across_) + 0.5 + 0.8 * (r.x - 0.5) + 0.5 * f32(u32(row) & 1u)) / f32(across_) * s.w;
  let v = 1.0 - (row + 0.7 * r.y) / rows;
  let wood = slope_wood(k, x, v * deeps[k]);
  if (wood < 0.555 && r.z > select(0.055, 0.03, k == 1u)) { return out; }
  let tall = mix(6.5, 11.5, r.w) * select(1.0, 1.15, k == 1u);
  let c = card_corner(i);
  let p = vec2f(x + (c.x - 0.5) * tall + select(0.0, select(s.w, -s.w, x > 0.5 * s.w), (n & 1u) == 1u), mix(s.y, ridge(k, x), v) - 0.3 + c.y * tall);
  out.at = vec4f(2.0 * p.x / s.w - 1.0, 2.0 * (p.y - s.y) / (s.z - s.y) - 1.0, 0.0, 1.0);
  let kind = select(floor(fract(r.w * 13.0) * 3.0), 3.0, hash(floor(vec2f(x / s.w * 14.0, v * 4.0)) + 6.0 * f32(k)) > 0.66 && wood > 0.555);
  out.uv = vec2f(c.x, 1.0 - c.y);
  out.own = vec2f(kind, r.y);
  return out;
}
@fragment fn stood_fragment(in: Stood) -> @location(0) vec4f {
  let one = dpdx(in.uv);
  let other = dpdy(in.uv);
  let c = textureSampleGrad(grown, framed, in.uv, i32(in.own.x + 0.5), one, other);
  let shape = textureSampleGrad(grown_shape, framed, in.uv, i32(in.own.x + 0.5), one, other);
  let n = normalize(2.0 * shape.xyz - 1.0 + vec3f(0.0, 0.0, 0.001));
  let tint = mix(vec3f(0.85, 0.98, 0.92), vec3f(1.35, 1.08, 0.82), in.own.y * in.own.y);
  let direct = max(0.0, 0.18 + 0.82 * dot(n, SUN_WAY)) * shape.a;
  let light = c.rgb * tint * (SUNLIGHT * 0.52 * direct + 1.1 * vec3f(0.30, 0.35, 0.42) * (0.25 + 0.75 * shape.a));
  let cover = clamp(1.25 * c.a, 0.0, 1.0);
  return vec4f(light * cover / max(c.a, 0.02) / LIT_MOST, cover);
}

/** A clear morning: the sun is behind the eye, so the sky is blue above, rose and gold low down; thin high cloud, a low bank far off. */
@fragment fn sky_fragment(in: Sheet) -> @location(0) vec4f {
  let size = vec2f(4096.0, 1024.0);
  let uv = in.at.xy / size;
  let side = (2.0 * uv.x - 1.0) * SKY_WIDE;
  let up = (1.0 - uv.y) * SKY_HIGH;
  let way = vec3f(sin(side) * sqrt(1.0 - up * up), up, -cos(side) * sqrt(1.0 - up * up));
  let warm = 0.5 + 0.5 * dot(normalize(way.xz), normalize(SUN_WAY.xz));
  // The window shows its lowest part alone, so the colors change low down.
  var c = mix(vec3f(1.35, 0.84, 0.46), vec3f(1.00, 0.80, 0.66), smoothstep(0.012, 0.042, up));
  c = mix(c, vec3f(0.44, 0.58, 0.72), smoothstep(0.030, 0.078, up));
  c = mix(c, vec3f(0.150, 0.295, 0.530), smoothstep(0.055, 0.26, up));
  c *= mix(vec3f(0.92, 0.94, 1.0), vec3f(1.22, 1.06, 0.90), warm);
  // Combed out high up.
  let sheet = way.xz / (up + 0.10);
  let p = mat2x2f(0.94, 0.34, -0.34, 0.94) * sheet * vec2f(0.55, 1.0);
  let bend = vec2f(fbm(p * 0.7 + 3.0), fbm(p * 0.7 + 9.0)) - 0.5;
  let comb = fbm(vec2f(p.x * 0.9, p.y * 5.0) + 3.4 * bend) * 0.55 + fbm(vec2f(p.x * 2.6, p.y * 17.0) + 5.0 * bend + 4.0) * 0.30 + fbm(p * 1.1 + 2.0 * bend + 14.0) * 0.35;
  let thin = smoothstep(0.56, 0.86, comb) * smoothstep(0.025, 0.06, up);
  c = mix(c, vec3f(1.42, 1.16, 0.96), 0.70 * thin);
  // A bank of small heaps low over the hills, lit from the right.
  let q = vec2f(side * 13.0, up * 52.0);
  let heap = fbm(q + 7.0) * 0.62 + fbm(q * 2.7 + 1.0) * 0.28 + fbm(q * 7.0) * 0.10;
  let toward = fbm(q + vec2f(0.16, 0.13) + 7.0) * 0.62 + fbm((q + vec2f(0.16, 0.13)) * 2.7 + 1.0) * 0.28;
  let place = smoothstep(0.026, 0.042, up) * smoothstep(0.105, 0.062, up) * smoothstep(0.35, 0.65, noise(vec2f(side * 2.2, 5.0)));
  let body_ = smoothstep(0.50, 0.66, heap + 0.16 * place - 0.10) * place;
  let lit_ = clamp(0.5 + 3.2 * (heap - 0.1 * heap - toward), 0.0, 1.0);
  c = mix(c, mix(vec3f(0.60, 0.57, 0.63), vec3f(1.55, 1.22, 0.95), lit_), 0.85 * body_);
  return vec4f(c / LIT_MOST, 1.0);
}
