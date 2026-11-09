// One Stockham autosort radix-2 pass over every line of one axis (Van Loan, Computational Frameworks for the Fast
// Fourier Transform, SIAM 1992). Complex values interleave as vec2f (re, im). Source and destination differ; the
// host ping-pongs them. Passes of one transform run in one compute pass, in order.
struct Pass {
  n: u32,          // transform length along the axis (power of two)
  stride: u32,     // elements between neighbours along the axis
  lineStride: u32, // elements between lines
  lines: u32,
  p: u32,          // butterfly span of this pass: 1, 2, 4 ... n/2
  twStride: u32,   // table step: n / (2p)
  twOffset: u32,   // start of this axis's table
  lineMajor: u32,  // 1: consecutive threads walk one line (contiguous axis); 0: they walk the lines
  sign: f32,       // +1 forward, -1 inverse (conjugates the twiddle)
  scale: f32,      // 1 except the last pass of an inverse, 1/n
}

@group(0) @binding(0) var<uniform> pass_: Pass;
@group(0) @binding(1) var<storage, read> twiddle: array<vec2f>; // (cos, -sin) of 2 pi m / n, m < n/2
@group(0) @binding(2) var<storage, read> src: array<vec2f>;
@group(0) @binding(3) var<storage, read_write> dst: array<vec2f>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let half = pass_.n / 2u;
  let id = gid.x + gid.y * groups.x * 64u;
  if (id >= pass_.lines * half) {
    return;
  }
  var line: u32;
  var j: u32;
  if (pass_.lineMajor == 1u) {
    line = id / half;
    j = id % half;
  } else {
    j = id / pass_.lines;
    line = id % pass_.lines;
  }
  let base = line * pass_.lineStride;
  let a = src[base + j * pass_.stride];
  let b = src[base + (j + half) * pass_.stride];
  let k = j & (pass_.p - 1u);
  let tw = twiddle[pass_.twOffset + k * pass_.twStride];
  let w = vec2f(tw.x, tw.y * pass_.sign);
  let t = vec2f(b.x * w.x - b.y * w.y, b.x * w.y + b.y * w.x);
  let o = ((j - k) << 1u) + k;
  dst[base + o * pass_.stride] = (a + t) * pass_.scale;
  dst[base + (o + pass_.p) * pass_.stride] = (a - t) * pass_.scale;
}
