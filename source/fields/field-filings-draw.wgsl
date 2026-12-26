@group(0) @binding(2) var<storage, read> needles: array<vec4f>;
@group(0) @binding(3) var<storage, read> compasses: array<vec4f>;
// The grid's planes for the picture, from word `word` on.
@group(0) @binding(4) var<storage, read> planes: array<f32>;
@group(1) @binding(0) var paper: texture_2d<f32>;

// Colours below are sRGB as picked; the scene is linear.
fn filings_linear(c: vec3f) -> vec3f {
  return pow(max(c, vec3f(0.0)), vec3f(2.2));
}
fn filings_scale() -> f32 {
  return length(filings.along);
}
fn filings_clip(p: vec2f) -> vec4f {
  let at = (filings.middle + p.x * filings.along + p.y * filings.down) / filings.raster * 2.0 - 1.0;
  return vec4f(at.x, -at.y, 0.0, 1.0);
}
fn filings_table(pixel: vec2f) -> vec2f {
  let d = pixel - filings.middle;
  return vec2f(dot(d, filings.along), dot(d, filings.down)) / dot(filings.along, filings.along);
}
fn filings_hash(p: vec2f) -> f32 {
  var q = fract(p * vec2f(0.1031, 0.1030));
  q += dot(q, q.yx + 33.33);
  return fract((q.x + q.y) * q.x);
}
fn filings_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(filings_hash(i), filings_hash(i + vec2f(1.0, 0.0)), u.x),
    mix(filings_hash(i + vec2f(0.0, 1.0)), filings_hash(i + vec2f(1.0, 1.0)), u.x),
    u.y,
  );
}
fn filings_box(q: vec2f, half: vec2f, r: f32) -> f32 {
  let d = abs(q) - half + r;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0) - r;
}
fn filings_grain(q: vec2f) -> f32 {
  return filings_noise(vec2f(q.x * 7.0, q.y * 60.0)) + 0.5 * filings_noise(vec2f(q.x * 30.0, q.y * 300.0));
}

@vertex
fn filings_cover(@builtin(vertex_index) k: u32) -> @builtin(position) vec4f {
  return vec4f(f32((k << 1u) & 2u) * 2.0 - 1.0, f32(k & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

// The sheet on its table, drawn once for a view and kept.
@fragment
fn filings_paper(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = filings_table(at.xy);
  let px = 1.0 / filings_scale();
  let fibre = 0.5 * filings_noise(p * vec2f(90.0, 260.0)) + 0.5 * filings_noise(p.yx * vec2f(120.0, 420.0) + 7.0);
  let blot = 0.6 * filings_noise(p * 5.0) + 0.4 * filings_noise(p * 13.0);
  let lamp = p - vec2f(-0.5, -0.4);
  let light = 1.03 - 0.035 * dot(lamp, lamp);
  let sheet = vec3f(0.945, 0.905, 0.85) * light * (0.965 + 0.045 * fibre + 0.03 * blot);
  let off = filings_box(p, filings.sheet, 0.012);
  let plank = floor(p.y * 2.2);
  let table = mix(vec3f(0.24, 0.165, 0.11), vec3f(0.15, 0.10, 0.07), 0.8 * filings_grain(p + 17.0 * plank)) *
    (1.0 - 0.45 * smoothstep(0.02, 0.0, abs(fract(p.y * 2.2) - 0.5) * -2.0 + 1.0));
  let shadow = 1.0 - 0.55 * smoothstep(0.06, -0.02, filings_box(p - vec2f(0.012, 0.018), filings.sheet, 0.02));
  return vec4f(filings_linear(mix(table * shadow, sheet, clamp(0.5 - off / px, 0.0, 1.0))), 0.0);
}
// The wall behind a brake: its lanes with marks to see the speed by, and the finish at the floor.
@fragment
fn filings_lanes(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = filings_table(at.xy);
  let px = 1.0 / filings_scale();
  var c = mix(vec3f(0.155, 0.185, 0.235), vec3f(0.095, 0.115, 0.15), smoothstep(0.0, 2.2, length(p)));
  c *= 0.985 + 0.03 * filings_noise(p * 240.0);
  let off = filings_box(p, filings.sheet, 0.03);
  let room = vec3f(0.045, 0.055, 0.075);
  let shadow = 1.0 - 0.6 * smoothstep(0.08, -0.02, filings_box(p - vec2f(0.012, 0.02), filings.sheet, 0.03));
  c += 0.10 * smoothstep(2.5 * px, 0.0, abs(off + px));
  let below = p.y - filings.track.x;
  for (var i = 0u; i < magnets.count; i++) {
    let piece = magnets.pieces[i];
    if (piece.kind != PIECE_MAGNET) {
      continue;
    }
    let x = abs(p.x - piece.at.x);
    let inside = clamp(0.5 - (x - 0.12) / px, 0.0, 1.0);
    let lane = inside * step(below, 0.0) * smoothstep(-1.0, -0.8, p.y);
    c *= 1.0 - 0.32 * lane;
    let mark = abs(fract((p.y - filings.track.y) / 0.1 + 0.5) - 0.5) * 0.1;
    c += 0.05 * lane * clamp(0.5 - (mark - 0.0012) / px, 0.0, 1.0);
    // The finish: two rows of squares.
    let cell = floor(vec2f(p.x - piece.at.x, below) / 0.024);
    let square = select(0.12, 0.86, (i32(cell.x) + i32(cell.y)) % 2 == 0);
    let band = clamp(0.5 - (max(x - 0.24, abs(below - 0.024) - 0.024)) / px, 0.0, 1.0);
    c = mix(c, vec3f(square), band);
  }
  return vec4f(filings_linear(mix(room * shadow, c, clamp(0.5 - off / px, 0.0, 1.0))), 0.0);
}
@fragment
fn filings_kept(@builtin(position) at: vec4f) -> @location(0) vec4f {
  return textureLoad(paper, vec2i(at.xy), 0);
}

struct Needle {
  @builtin(position) at: vec4f,
  // Device pixels along and across the filing.
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) half: vec2f,
  @location(2) @interpolate(flat) shade: vec3f,
  // Where its shadow lies.
  @location(3) @interpolate(flat) drop: vec2f,
}
@vertex
fn filings_needle(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Needle {
  let n = needles[i];
  var out: Needle;
  if (n.w <= 0.0) {
    out.at = vec4f(2.0, 2.0, 0.0, 1.0);
    return out;
  }
  let scale = filings_scale();
  let dir = vec2f(cos(n.z), sin(n.z));
  let side = vec2f(-dir.y, dir.x);
  let half = vec2f(0.0068 * n.w, 0.00105) * scale;
  let lift = vec2f(0.0016, 0.0021) * scale;
  let drop = vec2f(dot(lift, dir), dot(lift, side));
  let low = min(vec2f(0.0), drop) - half - 1.5;
  let high = max(vec2f(0.0), drop) + half + 1.5;
  let q = mix(low, high, vec2f(f32(k & 1u), f32(k >> 1u)));
  out.at = filings_clip(n.xy + (q.x * dir + q.y * side) / scale);
  out.q = q;
  out.half = half;
  out.drop = drop;
  // Light glances off a filing that lies across it.
  let along = dot(dir, vec2f(-0.6, -0.8));
  let own = filings_hash(vec2f(f32(i % 1021u), f32(i / 1021u)));
  out.shade = filings_linear(
    mix(vec3f(0.12, 0.115, 0.12), vec3f(0.5, 0.49, 0.5), pow(1.0 - along * along, 6.0) * (0.35 + 0.65 * own)) *
      (0.8 + 0.4 * own),
  );
  return out;
}
fn filings_sliver(q: vec2f, half: vec2f) -> f32 {
  return length(vec2f(max(abs(q.x) - half.x + half.y, 0.0), q.y)) - half.y * (1.0 - 0.45 * abs(q.x) / half.x);
}
@fragment
fn filings_iron_paint(n: Needle) -> @location(0) vec4f {
  // A filing thinner than a pixel covers less of it.
  let thin = min(1.0, 2.0 * n.half.y);
  let cover = thin * clamp(0.5 - filings_sliver(n.q, max(n.half, vec2f(0.5))), 0.0, 1.0);
  let shadow = 0.42 * thin * clamp(0.5 - filings_sliver(n.q - n.drop, max(n.half, vec2f(0.5))) / 1.6, 0.0, 1.0);
  return vec4f(n.shade * (1.0 - 0.45 * n.q.y / max(n.half.y, 0.5) * sign(n.drop.y)) * cover, cover + (1.0 - cover) * shadow);
}

struct Piece {
  @builtin(position) at: vec4f,
  @location(0) p: vec2f,
  @location(1) @interpolate(flat) i: u32,
  @location(2) @interpolate(flat) needle: f32,
}
@vertex
fn filings_piece(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Piece {
  let piece = magnets.pieces[i];
  let corner = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  let p = piece.at + corner * (length(piece.half) + 0.08);
  return Piece(filings_clip(p), p, i, compasses[i].x);
}
fn filings_outline(piece: MagnetPiece, q: vec2f) -> f32 {
  let round_ = piece.kind == PIECE_DISC || piece.kind == PIECE_COMPASS;
  return select(filings_box(q, piece.half, min(0.012, 0.3 * piece.half.y)), length(q) - piece.half.x, round_);
}
fn filings_stroke(q: vec2f, a: vec2f, b: vec2f) -> f32 {
  let d = b - a;
  return length(q - a - d * clamp(dot(q - a, d) / dot(d, d), 0.0, 1.0));
}
fn filings_letter(q: vec2f, h: f32, north: bool) -> f32 {
  if (north) {
    let w = 0.62 * h;
    return min(
      min(filings_stroke(q, vec2f(-w, h), vec2f(-w, -h)), filings_stroke(q, vec2f(w, h), vec2f(w, -h))),
      filings_stroke(q, vec2f(-w, -h), vec2f(w, h)),
    ) - 0.17 * h;
  }
  let r = 0.5 * h;
  let up = q + vec2f(0.0, r);
  let low = q - vec2f(0.0, r);
  let end = r * vec2f(0.8, -0.6);
  let top = select(abs(length(up) - r), length(up - end), up.x > 0.0 && up.y > -0.75 * up.x);
  let bottom = select(abs(length(low) - r), length(low + end), low.x < 0.0 && low.y < -0.75 * low.x);
  return min(top, bottom) - 0.17 * h;
}
fn filings_dial(q: vec2f, d: vec2f, r: f32, angle: f32, px: f32) -> vec3f {
  let brass = vec3f(0.74, 0.56, 0.27) * (0.9 + 0.25 * pow(abs(cos(atan2(d.y, d.x) + 0.9)), 3.0));
  let far = length(q) / r;
  var c = mix(vec3f(0.95, 0.94, 0.9), vec3f(0.86, 0.84, 0.78), far);
  let turn = atan2(d.y, d.x) / 6.2831853 * 24.0;
  let tick = abs(fract(turn + 0.5) - 0.5) / 24.0 * 6.2831853 * length(q);
  c = mix(c, vec3f(0.2), 0.75 * clamp(0.5 - (tick - 0.0015) / px, 0.0, 1.0) * step(0.68, far));
  let dir = vec2f(cos(angle), sin(angle));
  let at = vec2f(dot(d, dir), dot(d, magnet_side(dir)));
  let low = vec2f(dot(d - vec2f(0.004, 0.006), dir), dot(d - vec2f(0.004, 0.006), magnet_side(dir)));
  let blade = abs(at.y) - 0.13 * r * (1.0 - abs(at.x) / (0.7 * r));
  let shade = abs(low.y) - 0.13 * r * (1.0 - abs(low.x) / (0.7 * r));
  c *= 1.0 - 0.35 * clamp(0.5 - shade / (3.0 * px), 0.0, 1.0);
  let paint = select(vec3f(0.12, 0.2, 0.42), vec3f(0.82, 0.12, 0.1), at.x > 0.0) * select(0.82, 1.12, at.y < 0.0);
  c = mix(c, paint, clamp(0.5 - blade / px, 0.0, 1.0));
  c = mix(c, brass, clamp(0.5 - (length(d) - 0.07 * r) / px, 0.0, 1.0));
  return mix(c, brass, clamp(0.5 + (far - 0.86) * r / px, 0.0, 1.0));
}
@fragment
fn filings_piece_paint(s: Piece) -> @location(0) vec4f {
  let piece = magnets.pieces[s.i];
  let q = magnet_local(piece, s.p);
  let px = 1.0 / filings_scale();
  let d = filings_outline(piece, q);
  let shadow = 0.5 * smoothstep(0.03, -0.02, filings_outline(piece, magnet_local(piece, s.p - vec2f(0.012, 0.018))));
  let e = 0.5 * px;
  let slope = vec2f(
    filings_outline(piece, q + vec2f(e, 0.0)) - filings_outline(piece, q - vec2f(e, 0.0)),
    filings_outline(piece, q + vec2f(0.0, e)) - filings_outline(piece, q - vec2f(0.0, e)),
  ) / (2.0 * e);
  let rim = smoothstep(-0.013, 0.0, d);
  let normal = normalize(vec3f(1.1 * rim * (slope.x * piece.dir + slope.y * magnet_side(piece.dir)), 1.0));
  let lamp = normalize(vec3f(-0.45, -0.65, 0.9));
  let shine = pow(max(dot(normal, normalize(lamp + vec3f(0.0, 0.0, 1.0))), 0.0), 60.0);
  var c: vec3f;
  if (piece.kind == PIECE_MAGNET) {
    let north = (q.x > 0.0) == (piece.strength > 0.0);
    c = select(vec3f(0.10, 0.25, 0.62), vec3f(0.80, 0.115, 0.10), north) * (0.94 + 0.09 * filings_noise(s.p * 420.0));
    c *= 1.0 - 0.5 * smoothstep(1.4 * px, 0.4 * px, abs(q.x));
    let h = 0.42 * piece.half.y;
    // On the wall of a brake the letters stand upright.
    let end = sign(q.x) * 0.62 * piece.half.x;
    let letter = select(vec2f(q.x - end, q.y), s.p - piece.at - end * piece.dir, filings.track.x > 0.0);
    let ink = filings_letter(letter, h, north);
    c = mix(c, vec3f(0.96), clamp(0.5 - ink / px, 0.0, 1.0));
  } else if (piece.kind == PIECE_COMPASS) {
    c = filings_dial(q, s.p - piece.at, piece.half.x, s.needle, px);
  } else if (piece.kind >= PIECE_PLASTIC) {
    let brushed = filings_noise(vec2f(q.x * 14.0, q.y * 700.0));
    if (piece.kind == PIECE_PLASTIC) {
      c = vec3f(0.22, 0.42, 0.36);
    } else if (piece.kind == PIECE_ALUMINIUM) {
      c = vec3f(0.36, 0.38, 0.41) * (0.86 + 0.2 * brushed);
    } else {
      c = vec3f(0.42, 0.22, 0.13) * (0.86 + 0.2 * brushed);
    }
  } else if (magnets.permeability <= 1.0) {
    c = mix(vec3f(0.70, 0.49, 0.28), vec3f(0.50, 0.31, 0.16), 0.7 * filings_grain(q));
  } else {
    let disc = piece.kind == PIECE_DISC;
    let brushed = filings_noise(select(vec2f(q.x * 12.0, q.y * 900.0), vec2f(length(q) * 900.0, 3.0), disc));
    let sheen = select(0.0, 0.24 * pow(abs(cos(atan2(q.y, q.x) + 0.9)), 6.0), disc);
    c = vec3f(0.40, 0.42, 0.45) * (0.86 + 0.22 * brushed + sheen);
  }
  c = filings_linear(c * (0.35 + 0.85 * max(dot(normal, lamp), 0.0)) + 0.35 * shine * rim);
  let cover = clamp(0.5 - d / px, 0.0, 1.0);
  return vec4f(c * cover, cover + (1.0 - cover) * shadow);
}

fn filings_current(p: vec2f) -> f32 {
  let n = vec2i(filings.nodes);
  let at = clamp(p * 0.5 * filings.nodes.y + 0.5 * (filings.nodes - 1.0), vec2f(0.0), filings.nodes - 1.001);
  let i = vec2i(at);
  let f = at - vec2f(i);
  let o = i32(filings.word) + 3 * n.x * n.y + i.y * n.x + i.x;
  return mix(mix(planes[o], planes[o + 1], f.x), mix(planes[o + n.x], planes[o + n.x + 1], f.x), f.y);
}
// The current in a strip as light: orange out of the picture, blue into it. Alpha is what glows beyond the metal.
@fragment
fn filings_glow(s: Piece) -> @location(0) vec4f {
  let piece = magnets.pieces[s.i];
  if (piece.kind <= PIECE_PLASTIC) {
    discard;
  }
  let cover = clamp(0.5 - filings_outline(piece, magnet_local(piece, s.p)) * filings_scale(), 0.0, 1.0);
  let current = filings_current(s.p);
  let light = 1.0 - exp(-abs(current));
  let tint = select(vec3f(0.08, 0.42, 1.0), vec3f(1.0, 0.36, 0.05), current > 0.0);
  return cover * light * vec4f(1.3 * tint + 0.2 * pow(light, 6.0), 0.5);
}
