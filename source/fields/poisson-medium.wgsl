// What the Poisson and Growth grids tell fields/poisson-solve.wgsl alike: conductances and charge read from the medium.
// The held nodes are each grid's own.
//
// Medium planes, in the row's order: conductivity - 1, charge, conductor margin, ground margin.
struct Poisson {
  shape: GridShape,
  a: vec4f, // h², the conductor's potential
  b: vec4f,
  fill: u32,
}
@group(0) @binding(0) var<uniform> ps: Poisson;

fn ps_source(p: vec2i) -> f32 {
  return ps.a.x * medium[ps_n() + u32(p.y) * ps.shape.nodes.x + u32(p.x)];
}

// The face conductance between two nodes: the harmonic mean of their conductivities.
fn ps_face(a: f32, b: f32) -> f32 {
  return select(0.0, 2.0 * a * b / (a + b), a + b > 0.0);
}

fn ps_faces(p: vec2i) -> vec2f {
  let n = vec2i(ps.shape.nodes);
  let wrap = ps.shape.edges == 1u;
  let k = 1.0 + medium[p.y * n.x + p.x];
  var faces = vec2f(0.0);
  if (p.x + 1 < n.x || wrap) {
    faces.x = ps_face(k, 1.0 + medium[p.y * n.x + (p.x + 1) % n.x]);
  }
  if (p.y + 1 < n.y || wrap) {
    faces.y = ps_face(k, 1.0 + medium[((p.y + 1) % n.y) * n.x + p.x]);
  }
  return faces;
}
