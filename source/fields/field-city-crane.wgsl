// The wrecking ball with its chain and crane, and the stones with their sling, drawn as bars into the street of
// field-city.wgsl, whose view, light and noise they share. The crane stands past the end of every street and reaches
// over it, the sling where nothing hides it. Nothing touches them or the chain: what falls passes in front.
const BAYS = 24;
const CRANE_PARTS = 46;
const LINKS = 47;
// The first bar of the sling: its mast and two arms, then its two bands, then the stones.
const SLING_PARTS = CRANE_PARTS + LINKS + 2;
const WOOD = vec3f(0.23, 0.15, 0.10);
const FOOT = vec2f(78.8, 2.8);
// The shares of its length between which the boom is at its full width.
const BEND = vec2f(0.12, 0.8);

struct Bar { a: vec2f, b: vec2f, half: f32, look: u32, colour: vec3f, }
const SOLID = 0u;
const RING = 1u;
const BALL = 2u;
const BLOCK = 3u;
const STONE = 4u;
const PAINT = vec3f(0.50, 0.33, 0.12);
const DARK = vec3f(0.12, 0.115, 0.13);

/** Half the boom's width: it narrows to both ends. */
fn wide(t: f32) -> f32 { return 0.1 + 0.7 * min(1.0, min(t / BEND.x, (1.0 - t) / (1.0 - BEND.y))); }
/** A place on the boom: `t` from its foot to its tip, on one of its two edges. */
fn on_boom(t: f32, edge: f32) -> vec2f {
  let way = CRANE - FOOT;
  return FOOT + t * way + edge * wide(t) * normalize(vec2f(-way.y, way.x));
}
fn crane_bar(k: i32) -> Bar {
  if (k < BAYS) {
    // A brace from edge to edge.
    let edge = select(-1.0, 1.0, (k & 1) == 1);
    return Bar(on_boom(f32(k) / f32(BAYS), edge), on_boom(f32(k + 1) / f32(BAYS), -edge), 0.06, SOLID, PAINT * 0.75);
  }
  if (k < BAYS + 6) {
    // The two edges, bent twice.
    var bends = array(0.0, BEND.x, BEND.y, 1.0);
    let part = (k - BAYS) / 2;
    let edge = select(-1.0, 1.0, (k & 1) == 1);
    return Bar(on_boom(bends[part], edge), on_boom(bends[part + 1], edge), 0.11, SOLID, PAINT);
  }
  if (k >= 38 && k < 45) { let x = 79.1 + f32(k - 38) * 1.1; return Bar(vec2f(x, 0.72), vec2f(x + 0.01, 0.72), 0.42, SOLID, vec3f(0.22, 0.21, 0.22)); }
  let mast = vec2f(84.4, 9.5);
  switch (k) {
    case 30: { return Bar(CRANE, mast, 0.05, SOLID, DARK); }
    case 31: { return Bar(vec2f(80.4, 4.4), mast, 0.13, SOLID, PAINT); }
    case 32: { return Bar(vec2f(85.4, 4.4), mast, 0.13, SOLID, PAINT); }
    case 33: { return Bar(CRANE, vec2f(82.2, 4.6), 0.05, SOLID, DARK); }
    case 34: { return Bar(vec2f(80.2, 3.1), vec2f(85.6, 3.1), 1.3, BLOCK, PAINT); }
    case 35: { return Bar(vec2f(79.8, 3.7), vec2f(80.9, 3.7), 0.55, BLOCK, vec3f(0.95, 0.70, 0.38)); }
    case 36: { return Bar(vec2f(85.7, 3.1), vec2f(86.8, 3.1), 1.1, BLOCK, DARK * 1.4); }
    case 37: { return Bar(vec2f(78.8, 0.8), vec2f(86.0, 0.8), 0.8, SOLID, DARK); }
    default: { return Bar(CRANE, CRANE + vec2f(0.01, 0.0), 0.42, SOLID, DARK * 1.5); }
  }
}
fn body(k: u32) -> Piece { return pieces[arrayLength(&pieces) - BODIES + k]; }
/** Below 0 in the sling, 0 where there is none. */
fn body_radius(p: Piece) -> f32 { return bitcast<f32>(p.info); }
fn body_middle(p: Piece) -> vec2f { return vec2f(vec2i((p.metre << 16u) >> 16u, p.metre >> 16u)) + p.off; }
fn sling_bar(k: i32) -> Bar {
  let sling = vec2f(view.look.w, SLING_HIGH);
  let fork = sling - vec2f(0.0, 5.0);
  let side = select(-1.0, 1.0, (k & 1) == 1);
  let tip = sling + vec2f(2.4 * side, 0.6);
  if (k == 0) { return Bar(vec2f(sling.x, 0.0), fork, 0.5, SOLID, WOOD); }
  if (k < 3) { return Bar(fork, tip, 0.34, SOLID, WOOD); }
  if (k < 5) {
    // To the back of the stone it holds, or slack from arm to arm.
    var back = sling - vec2f(0.0, 0.8);
    for (var j = 0u; j < BODIES; j++) {
      let p = body(j);
      if (body_radius(p) < 0.0) { back = body_middle(p); }
    }
    return Bar(tip, back, 0.13, SOLID, vec3f(0.30, 0.12, 0.10));
  }
  let p = body(u32(k - 5));
  let r = abs(body_radius(p));
  return Bar(body_middle(p), body_middle(p) + 0.001 * vec2f(cos(p.angle), sin(p.angle)), r, STONE, DARK);
}
fn chain_bar(k: i32) -> Bar {
  let p = body(0u);
  let r = body_radius(p);
  let middle = body_middle(p);
  let top = CRANE + view.crane;
  let up = normalize(top - middle);
  if (k > LINKS) { return Bar(middle - 0.01 * up, middle, r, BALL, DARK); }
  let hook = middle + up * (r + 0.35);
  if (k == LINKS) { return Bar(middle + up * r, hook, 0.3, RING, DARK * 1.6); }
  // With slack in it the chain hangs in an arc of about its own length.
  let long = CHAIN - r - 0.35;
  let far = distance(top, hook);
  let slack = max(0.0, long - far - 0.02);
  let sag = min(sqrt(0.375 * far * slack), 0.5 * sqrt(max(0.0, long * long - far * far)));
  let u = vec2f(f32(k), f32(k + 1)) / f32(LINKS);
  let drop = 4.0 * sag * u * (1.0 - u);
  return Bar(mix(top, hook, u.x) - vec2f(0.0, drop.x), mix(top, hook, u.y) - vec2f(0.0, drop.y),
    select(0.07, 0.17, (k & 1) == 1), select(SOLID, RING, (k & 1) == 1), vec3f(0.27, 0.26, 0.28));
}

struct Rig {
  @builtin(position) at: vec4f, @location(0) local: vec2f, @location(1) world: vec2f,
  @location(2) @interpolate(flat) shape: vec3f, @location(3) @interpolate(flat) look: u32,
  @location(4) @interpolate(flat) colour: vec3f, @location(5) @interpolate(flat) along: vec2f,
}
@vertex fn crane_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Rig {
  var bar: Bar;
  if (i32(i) < CRANE_PARTS) { bar = crane_bar(i32(i)); bar.a += view.crane; bar.b += view.crane; }
  else if (i32(i) < SLING_PARTS) { bar = chain_bar(i32(i) - CRANE_PARTS); }
  else { bar = sling_bar(i32(i) - SLING_PARTS); }
  let pixel = 1.0 / length(view.across);
  let way = bar.b - bar.a;
  let along = way / max(length(way), 1e-6);
  let reach = vec2f(0.5 * length(way) + bar.half, bar.half) + 1.5 * pixel;
  let local = (vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0) * reach;
  let world = 0.5 * (bar.a + bar.b) + local.x * along + local.y * vec2f(-along.y, along.x);
  return Rig(placed(world), local, world, vec3f(0.5 * length(way), bar.half, pixel), bar.look, bar.colour, along);
}
@fragment fn crane_fragment(in: Rig) -> @location(0) vec4f {
  let past = vec2f(max(abs(in.local.x) - in.shape.x, 0.0), in.local.y);
  var off = length(past) - in.shape.y;
  if (in.look == RING) { off = abs(off + 0.05) - 0.05; }
  if (in.look == BLOCK) { let box = abs(in.local) - vec2f(in.shape.x, in.shape.y); off = max(box.x, box.y); }
  if (in.look == STONE) {
    // Chipped all round.
    off = length(in.local) - in.shape.y * (0.93 + 0.1 * noise(normalize(in.local + 1e-5) * 2.4 + 20.0));
    if (in.shape.y == 0.0) { discard; }
  }
  let cover = clamp(0.5 - off / in.shape.z, 0.0, 1.0);
  if (cover == 0.0) { discard; }
  if (shows() == SCHLIEREN) { return SILHOUETTE * cover; }
  // Low sun from the left, as on the pieces.
  let side = in.local.x * in.along + in.local.y * vec2f(-in.along.y, in.along.x);
  let across = in.local.y / in.shape.y * vec2f(-in.along.y, in.along.x);
  var c = in.colour * (0.9 + 0.3 * dot(across, vec2f(-0.8, 0.6)));
  if (in.look == BALL) {
    let flat_part = side / in.shape.y;
    // Cast iron, scarred, turning with the chain.
    let scar = noise(in.local * 2.3 + 9.0) + 0.5 * noise(in.local * 7.0 + 31.0);
    let normal = normalize(vec3f(flat_part + 0.12 * (scar - 0.75), sqrt(max(0.02, 1.0 - dot(flat_part, flat_part)))));
    let sun = max(0.0, dot(normal, normalize(vec3f(-0.8, 0.25, 0.45))));
    let sky_light = 0.5 + 0.5 * normal.y;
    let shine = pow(max(0.0, dot(normal, normalize(vec3f(-0.5, 0.45, 0.75)))), 24.0);
    c = vec3f(0.07, 0.07, 0.085) + vec3f(0.08, 0.085, 0.12) * sky_light + vec3f(0.25, 0.19, 0.155) * sun + vec3f(0.30, 0.25, 0.21) * shine;
    c *= 0.82 + 0.24 * scar;
  }
  if (in.look == STONE) {
    // Broken granite: flat faces that turn with it under a sun that does not.
    let at = in.local / in.shape.y;
    // Askew, so that the squares the noise is made of do not show.
    let grain = vec2f(0.8 * in.local.x - 0.6 * in.local.y, 0.6 * in.local.x + 0.8 * in.local.y);
    let facet = vec2f(noise(grain * 1.4 + 5.0), noise(grain * 1.4 + 17.0)) - 0.5;
    let bulge = at + 1.3 * facet;
    let turned = bulge.x * in.along + bulge.y * vec2f(-in.along.y, in.along.x);
    let normal = normalize(vec3f(turned, sqrt(max(0.1, 1.0 - dot(at, at)))));
    let sun = max(0.0, dot(normal, normalize(vec3f(-0.8, 0.35, 0.45))));
    c = vec3f(0.11, 0.10, 0.12) + vec3f(0.07, 0.075, 0.10) * (0.5 + 0.5 * normal.y) + vec3f(0.42, 0.31, 0.25) * sun;
    c *= 0.8 + 0.25 * noise(grain * 3.1 + 3.0) + 0.1 * noise(in.local * 11.0);
  }
  c = else_seen(select(3.0 * c + 0.15, c, shows() == OWN), 0.17 + 0.05 * grey(c));
  return vec4f(light_of(c + 0.35 * c * min(glow(in.world), vec3f(6.0))) * cover, cover);
}
