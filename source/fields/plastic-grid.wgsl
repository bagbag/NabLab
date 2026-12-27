// The hand on a clear plastic shape (runtime/plastic-grid.ts): where it holds, how hard that pulls, and the stress that
// follows. The solver answers a pull to the right and one up at the held spot; every pull is a mix of the two.
struct Params {
  spot: vec2f,    // cells
  to: vec2f,      // how far the hand has gone from there, cells
  way: vec2f,     // of the pull that waits at the start
  share: f32,     // of the most, for that pull
  mode: u32,      // 0 the spot follows the hand, 1 the pull that waits, 2 the pull stays as it is
  swing: f32,     // how much of the pull there is
  presses: u32,   // 1 where the hand only presses down
  offset: u32,
  pascals: f32,   // N/mm² of a stretch of 1
  outputs: vec2u, // nodes to publish
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> cells: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> outer: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> sums: array<vec4f>;
/** Per node, for both pulls: the stress along x less that along y, and twice that across. */
@group(0) @binding(4) var<storage, read_write> stress: array<vec4f>;
@group(1) @binding(0) var<storage, read_write> outputs: array<f32>;

const WIDE = SIZE.x + 1u;
const FINE = WIDE * (SIZE.y + 1u);
const LOAD = 3u * FINE;
/** How the spot gives: right and up for the first pull, then for the second. */
const GIVES = 4u;
/** How near the limit a pull of 1 comes, for eight directions of half a turn. */
const NEAR = 5u;
/** The pull as the hand left it, then as it is now. */
const HAND = 7u;

fn cell_at(c: vec2i) -> vec4f {
  if (any(c < vec2i(0)) || any(c >= vec2i(SIZE))) { return vec4f(0.0); }
  return cells[u32(c.y) * SIZE.x + u32(c.x)];
}

@compute @workgroup_size(8, 8) fn hold(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy > SIZE)) { return; }
  let away = (vec2f(id.xy) - params.spot) / FINGER;
  let square = dot(away, away);
  var weight = 0.0;
  if (square < 9.0) {
    let p = vec2i(id.xy);
    let there = cell_at(p).x + cell_at(p - vec2i(1, 0)).x + cell_at(p - vec2i(0, 1)).x + cell_at(p - vec2i(1)).x;
    weight = exp(-0.5 * square) * min(1.0, 0.25 * there);
  }
  outer[LOAD + id.y * WIDE + id.x] = vec4f(weight, 0.0, 0.0, weight);
}
/** Makes both pulls one unit. */
@compute @workgroup_size(8, 8) fn share_out(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy > SIZE)) { return; }
  outer[LOAD + id.y * WIDE + id.x] /= max(sums[GIVES].x, 1e-9);
}

var<workgroup> part: array<vec4f, 256>;
fn fold(l: u32) {
  for (var width = 128u; width > 0u; width /= 2u) {
    workgroupBarrier();
    if (l < width) { part[l] += part[l + width]; }
  }
  workgroupBarrier();
}
@compute @workgroup_size(256) fn sum_hold(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) l: u32, @builtin(workgroup_id) g: vec3u) {
  part[l] = vec4f(0.0);
  if (id.x < FINE) { part[l] = outer[LOAD + id.x]; }
  fold(l);
  if (l == 0u) { sums[NUMBERS + g.x] = part[0]; }
}
@compute @workgroup_size(256) fn sum_gives(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) l: u32, @builtin(workgroup_id) g: vec3u) {
  part[l] = vec4f(0.0);
  if (id.x < FINE) {
    let shift = outer[id.x];
    part[l] = outer[LOAD + id.x].x * shift;
  }
  fold(l);
  if (l == 0u) { sums[NUMBERS + g.x] = part[0]; }
}
@compute @workgroup_size(256) fn total_gives(@builtin(local_invocation_index) l: u32) {
  let groups = (FINE + 255u) / 256u;
  var s = vec4f(0.0);
  for (var k = l; k < groups; k += 256u) { s += sums[NUMBERS + k]; }
  part[l] = s;
  fold(l);
  if (l == 0u) { sums[GIVES] = part[0]; }
}

/** How a cell is stretched along x, along y, sheared and turned: a row a pull. */
fn strain(c: vec2u) -> mat2x4f {
  let i = c.y * WIDE + c.x;
  let a = outer[i];
  let b = outer[i + 1u];
  let d = outer[i + WIDE];
  let e = outer[i + WIDE + 1u];
  let x = 0.5 * (b + e - a - d);
  let y = 0.5 * (d + e - a - b);
  return mat2x4f(vec4f(x.x, y.y, y.x + x.y, 0.5 * (x.y - y.x)), vec4f(x.z, y.w, y.z + x.w, 0.5 * (x.w - y.z)));
}
fn plastic_of(cell: vec4f) -> f32 { return select(cell.x, 0.0, cell.x > 1.0); }

@compute @workgroup_size(8, 8) fn stresses(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy > SIZE)) { return; }
  var sum = vec4f(0.0);
  var weight = 0.0;
  // The four cells round the node. In steel one cell further, or the stripes would run out over the last cell before it.
  for (var reach = 1; reach < 3 && weight == 0.0; reach++) {
    for (var j = -reach; j < reach; j++) {
      for (var i = -reach; i < reach; i++) {
        let c = vec2i(id.xy) + vec2i(i, j);
        let there = plastic_of(cell_at(c));
        if (there == 0.0) { continue; }
        let s = strain(vec2u(c));
        // Slivers say little about the stress.
        let w = there * there;
        sum += w * vec4f(s[0].x - s[0].y, s[0].z, s[1].x - s[1].y, s[1].z);
        weight += w;
      }
    }
  }
  stress[id.y * WIDE + id.x] = sum / (max(weight, 1e-9) * (1.0 + POISSON));
}

var<workgroup> near_a: array<vec4f, 64>;
var<workgroup> near_b: array<vec4f, 64>;
/** The mean over 4 x 4 cells, about a millimetre: at a crack the stretch of one cell depends on its size. */
@compute @workgroup_size(8, 8) fn nearness(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) l: u32, @builtin(workgroup_id) g: vec3u) {
  var near = array<vec4f, 2>();
  if (all(4u * id.xy < SIZE)) {
    var mean = mat2x4f();
    var weight = 0.0;
    for (var k = 0u; k < 16u; k++) {
      let c = 4u * id.xy + vec2u(k & 3u, k >> 2u);
      let there = plastic_of(cell_at(vec2i(c)));
      if (there > 0.0) {
        let s = strain(c);
        mean[0] += there * s[0];
        mean[1] += there * s[1];
        weight += there;
      }
    }
    if (weight > 6.0) {
      for (var k = 0u; k < 8u; k++) {
        let turn = f32(k) * PI / 8.0;
        let s = (cos(turn) * mean[0] + sin(turn) * mean[1]) / weight;
        let most = 0.5 * abs(s.x + s.y) + 0.5 * length(vec2f(s.x - s.y, s.z));
        near[k >> 2u][k & 3u] = max(most / STRETCH, abs(s.w) / TURN);
      }
    }
  }
  near_a[l] = near[0];
  near_b[l] = near[1];
  for (var width = 32u; width > 0u; width /= 2u) {
    workgroupBarrier();
    if (l < width) {
      near_a[l] = max(near_a[l], near_a[l + width]);
      near_b[l] = max(near_b[l], near_b[l + width]);
    }
  }
  workgroupBarrier();
  if (l == 0u) {
    let to = NUMBERS + 2u * (g.y * ((SIZE.x + 31u) / 32u) + g.x);
    sums[to] = near_a[0];
    sums[to + 1u] = near_b[0];
  }
}
@compute @workgroup_size(1) fn nearest() {
  let groups = ((SIZE.x + 31u) / 32u) * ((SIZE.y + 31u) / 32u);
  var a = vec4f(0.0);
  var b = vec4f(0.0);
  for (var k = 0u; k < groups; k++) {
    a = max(a, sums[NUMBERS + 2u * k]);
    b = max(b, sums[NUMBERS + 2u * k + 1u]);
  }
  sums[NEAR] = a;
  sums[NEAR + 1u] = b;
}
/** How near the limit this pull comes: 1 at it. */
fn near_of(pull: vec2f) -> f32 {
  let turn = 8.0 * fract(atan2(pull.y, pull.x) / PI + 1.0);
  let k = u32(turn) & 7u;
  let next = (k + 1u) & 7u;
  return length(pull) * mix(sums[NEAR + (k >> 2u)][k & 3u], sums[NEAR + (next >> 2u)][next & 3u], fract(turn));
}
@compute @workgroup_size(1) fn lead() {
  var pull = sums[HAND].xy;
  if (params.mode == 0u) {
    let g = sums[GIVES];
    if (params.presses == 1u) {
      pull = vec2f(0.0, min(0.0, params.to.y) / max(g.w, 1e-9));
    } else {
      let det = max(g.x * g.w - g.y * g.z, 1e-9);
      pull = vec2f(g.w * params.to.x - g.z * params.to.y, g.x * params.to.y - g.y * params.to.x) / det;
    }
  } else if (params.mode == 1u) {
    pull = params.way * params.share / max(near_of(params.way), 1e-9);
  }
  let near = near_of(pull);
  pull /= max(1.0, near);
  sums[HAND] = vec4f(pull, params.swing * pull);
  sums[HAND + 1u] = vec4f(near, 0.0, 0.0, 0.0);
}

@compute @workgroup_size(8, 8) fn publish(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= params.outputs)) { return; }
  let p = vec2u((vec2f(id.xy) + 0.5) / vec2f(params.outputs) * vec2f(SIZE));
  // The published rows run down.
  let s = stress[(SIZE.y - p.y) * WIDE + p.x];
  let pull = sums[HAND].zw;
  outputs[params.offset + id.y * params.outputs.x + id.x] = params.pascals * length(pull.x * s.xy + pull.y * s.zw);
}
