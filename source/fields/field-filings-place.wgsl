@group(0) @binding(2) var<storage, read> added: array<f32>;
// Place, angle and size of a filing; size 0 is not drawn.
@group(0) @binding(3) var<storage, read_write> needles: array<vec4f>;
// Per piece the angle and speed of a compass needle, and 1 once it was set.
@group(0) @binding(4) var<storage, read_write> compasses: array<vec4f>;

// pcg3d, Jarzynski and Olano, JCGT 9(3), 2020.
fn filings_draw(seed: vec3u) -> vec3f {
  var v = seed * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return vec3f(v >> vec3u(8u)) / 16777216.0;
}

fn filings_added(plane: u32, at: vec2i) -> f32 {
  let n = vec2i(filings.nodes);
  let p = clamp(at, vec2i(0), n - 1);
  return added[filings.word + plane * u32(n.x * n.y) + u32(p.y * n.x + p.x)];
}
fn filings_iron(p: vec2f) -> vec3f {
  let cell = 0.5 * filings.nodes.y * p + 0.5 * (filings.nodes - 1.0);
  let base = floor(cell);
  let f = cell - base;
  let i = vec2i(base);
  var sum = vec3f(0.0);
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1u);
    let w = select(1.0 - f.x, f.x, o.x == 1) * select(1.0 - f.y, f.y, o.y == 1);
    sum += w * vec3f(filings_added(0u, i + o), filings_added(1u, i + o), filings_added(2u, i + o));
  }
  return sum;
}
fn filings_field(p: vec2f) -> vec2f {
  return magnets_field(p) + filings_iron(p).yz;
}

fn filings_put(i: u32, to: vec4f) {
  let old = needles[i];
  if (old.w <= 0.0 || to.w <= 0.0 || filings.ease >= 1.0) {
    needles[i] = to;
    return;
  }
  // Both ends of a filing are alike, so it never turns further than a quarter.
  let turn = to.z - old.z;
  let nearest = turn - 3.14159265 * round(turn / 3.14159265);
  needles[i] = vec4f(mix(old.xy, to.xy, filings.ease), old.z + filings.ease * nearest, to.w);
}

fn filings_home(i: u32) {
  let r = filings_draw(vec3u(i, 7u, 91u));
  let own = filings_draw(vec3u(i, 23u, 5u));
  let homes = f32(filings.homes);
  let columns = ceil(sqrt(homes * filings.sheet.x / filings.sheet.y));
  let rows = ceil(homes / columns);
  let cell = vec2f(f32(i % u32(columns)), f32(i / u32(columns)));
  let home = (2.0 * (cell + r.xy) / vec2f(columns, rows) - 1.0) * (filings.sheet - 0.015);
  let iron = filings_iron(home);
  let there = magnets_field(home) + iron.yz;
  let strength = max(length(there), 1e-6);
  let potential = magnets_potential(home) + iron.x;
  // Towards the nearest of a set of field lines about `gap` apart; the set doubles where the field does.
  let gap = 0.021;
  let lines = exp2(floor(log2(strength * gap) + r.z * 0.6));
  let away = (round(potential / lines) * lines - potential) / strength;
  let uphill = vec2f(-there.y, there.x) / strength;
  var p = home + uphill * clamp(away, -gap, gap) * strength / (strength + 0.02) * (0.62 + 0.35 * own.x);
  // Towards the stronger field.
  let e = 0.012;
  let climb = vec2f(
    length(filings_field(p + vec2f(e, 0.0))) - length(filings_field(p - vec2f(e, 0.0))),
    length(filings_field(p + vec2f(0.0, e))) - length(filings_field(p - vec2f(0.0, e))),
  ) / (2.0 * e);
  let drawn = 0.1 * strength * climb;
  p += drawn / (1.0 + length(drawn) / 0.03);
  p = clamp(p, 0.01 - filings.sheet, filings.sheet - 0.01);
  let b = filings_field(p);
  let m = length(b);
  // Friction leaves a filing askew where the field is weak.
  let askew = (own.y - 0.5) * 3.1416 * 0.012 / (0.012 + m) + (own.z - 0.5) * 0.16;
  filings_put(i, vec4f(p, atan2(b.y, b.x) + askew, (0.65 + 0.6 * own.x) * (1.0 + 0.35 * m / (m + 0.25))));
}

// A filing in a tuft: it starts on a piece's rim and follows the field away from it, further where that is stronger.
fn filings_tuft(i: u32) {
  let r = filings_draw(vec3u(i, 7u, 91u));
  let own = filings_draw(vec3u(i, 23u, 5u));
  let piece = magnets.pieces[i % max(magnets.count, 1u)];
  let half = piece.half;
  var q: vec2f;
  var normal: vec2f;
  if (piece.kind == PIECE_DISC) {
    normal = vec2f(cos(6.2831853 * r.x), sin(6.2831853 * r.x));
    q = half.x * normal;
  } else if (r.y < 0.62) {
    normal = vec2f(select(-1.0, 1.0, r.y < 0.31), 0.0);
    q = vec2f(normal.x * half.x, (2.0 * r.x - 1.0) * half.y);
  } else {
    normal = vec2f(0.0, select(-1.0, 1.0, r.y < 0.81));
    q = vec2f((2.0 * r.x - 1.0) * half.x, normal.y * half.y);
  }
  q += 0.004 * normal;
  let side = magnet_side(piece.dir);
  var p = piece.at + q.x * piece.dir + q.y * side;
  let outward = normal.x * piece.dir + normal.y * side;
  var b = filings_field(p);
  let through = dot(b, outward);
  let iron = piece.kind == PIECE_DISC || piece.kind == PIECE_BAR;
  // The poles the field makes in iron; wood has none.
  let pole = abs(through) * select(1.0, 1.0 - 1.0 / magnets.permeability, iron);
  if (magnets.count == 0u || piece.kind == PIECE_COMPASS || pole < 0.02 + 0.06 * own.z) {
    needles[i] = vec4f(0.0);
    return;
  }
  let reach = 0.13 * pole / (pole + 0.25) * pow(r.z, 1.6);
  for (var k = 0; k < 6; k++) {
    p += sign(through) * reach / 6.0 * b / max(length(b), 1e-6);
    b = filings_field(p);
  }
  let on = all(abs(p) < filings.sheet - 0.01);
  filings_put(i, vec4f(p, atan2(b.y, b.x) + (own.y - 0.5) * 0.5, select(0.0, 0.8 + 0.6 * own.x, on)));
}

@compute @workgroup_size(64)
fn filings_place(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = id.x + id.y * groups.x * 64u;
  if (i < filings.homes) {
    filings_home(i);
  } else if (i < filings.homes + filings.tufts) {
    filings_tuft(i);
  }
}

// A compass needle swings about the field like a pendulum and settles.
@compute @workgroup_size(32)
fn filings_compass(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= magnets.count || magnets.pieces[i].kind != PIECE_COMPASS) {
    compasses[i] = vec4f(0.0);
    return;
  }
  let b = filings_field(magnets.pieces[i].at);
  let north = atan2(b.y, b.x);
  let old = compasses[i];
  if (old.z == 0.0 || filings.ease >= 1.0) {
    compasses[i] = vec4f(north, 0.0, 1.0, 0.0);
    return;
  }
  var angle = old.x;
  var speed = old.y;
  let stiff = min(2400.0 * length(b), 700.0);
  let dt = filings.dt / 8.0;
  for (var k = 0; k < 8; k++) {
    speed += dt * (stiff * sin(north - angle) - 2.2 * speed);
    angle += dt * speed;
  }
  compasses[i] = vec4f(angle, speed, 1.0, 0.0);
}
