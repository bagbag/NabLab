// Grains seen from the side (runtime/sand-grid.ts): discs of mixed sizes that press, rub and roll on each other and on
// walls. Lengths in metres, y up from the ground; forces over the grains' density, per metre of depth.
struct Sand {
  dt: f32, gravity: f32, drag: f32, stiffness: f32,
  friction: f32, rolling: f32, mean: f32, count: u32, // mean: about a grain's diameter
  bins: vec4f, // their side, how many across and up; and how high the floor lies whose load counts
  hand: vec4f, // where it pulls to, and which wall it holds, below 0 for none
  pour: vec4f, // where to, the first grain of the row, and whether it pours
}
// The place is a whole metre and the rest of it, so that single precision resolves how far resting grains overlap.
// A radius below 0 is a grain that waits to be poured.
struct Grain { off: vec2f, vel: vec2f, angle: f32, spin: f32, metre: i32, radius: f32, }
struct Touch { other: u32, slide: f32, roll: f32, push: f32, }
// A line with round ends.
struct Wall { a: vec2f, b: vec2f, vel: vec2f, radius: f32, on: f32, }
@group(0) @binding(0) var<uniform> sand: Sand;
@group(0) @binding(1) var<storage, read_write> grains: array<Grain>;
// Per grain NEAR touches with others, then its touch with each wall.
@group(0) @binding(2) var<storage, read_write> touches: array<Touch>;
// Per grain the push, the turn and how hard it is pressed; then what each wall felt, added up since the last read.
@group(0) @binding(3) var<storage, read_write> forces: array<vec4f>;
// The first grain of each bin, then the one after each grain.
@group(0) @binding(4) var<storage, read_write> bins: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> walls: array<Wall>;
// The push on each wall in this slice, then a runaway, the weight on the floor that counts, how many grains wait, and
// how much energy a second the left and the right half rub and knock away.
@group(0) @binding(6) var<storage, read_write> tally: array<atomic<i32>>;

const NONE = 0xffffffffu;
const UNITS = 256.0;
/** Faster than anything here falls, squared, as bits: infinity and NaN lie above it. */
const RUNAWAY = 0x461c4000u;
const HAND_SPEED = 30.0;
const WALL_SPEED = 10.0;

fn metre(g: Grain) -> vec2i { return vec2i((g.metre << 16u) >> 16u, g.metre >> 16u); }
fn place(g: Grain) -> vec2f { return vec2f(metre(g)) + g.off; }
fn apart(a: Grain, b: Grain) -> vec2f { return vec2f(metre(b) - metre(a)) + (b.off - a.off); }
fn mass(r: f32) -> f32 { return 3.1415927 * r * r; }
/** From a grain's middle to the nearest place on a wall's line. */
fn to_wall(g: Grain, w: Wall) -> vec2f {
  let start = (vec2f(metre(g)) - w.a) + g.off;
  let way = w.b - w.a;
  return way * clamp(dot(start, way) / max(dot(way, way), 1e-9), 0.0, 1.0) - start;
}
fn grid() -> vec2i { return vec2i(sand.bins.yz); }
fn bin(p: vec2f) -> vec2i { return clamp(vec2i(floor((p + vec2f(4.0, 1.0)) / sand.bins.x)), vec2i(0), grid() - 1); }
fn head(c: vec2i) -> u32 { return u32(c.y * grid().x + c.x); }
fn next(i: u32) -> u32 { return u32(grid().x * grid().y) + i; }

struct Felt { force: vec2f, turn: f32, slide: f32, roll: f32, push: f32, }
/**
 * What a grain feels of a touch, as loose pieces do in city.wgsl: n points at the other, rv is its motion relative to the
 * grain, d the smaller diameter. Friction is a spring that slips at its limit, and so is what holds a roll.
 */
fn feel(g: Grain, m: f32, n: vec2f, over: f32, rv: vec2f, spin: f32, other: f32, was: Touch, d: f32) -> Felt {
  let k = sand.stiffness;
  let kt = 0.5 * k;
  let vt = rv.y * n.x - rv.x * n.y - (g.spin * g.radius + spin * other);
  let push = max(0.0, k * over - 0.5 * sqrt(k * m) * dot(rv, n));
  let grip = max(sand.friction * push, 1e-9);
  let slide = clamp(was.slide + vt * sand.dt, -grip / kt, grip / kt);
  let ft = clamp(kt * slide + 0.5 * sqrt(kt * m) * vt, -grip, grip);
  let kr = 0.1 * k * d * d;
  let hold = sand.rolling * push * d;
  let roll = clamp(was.roll + (g.spin - spin) * sand.dt, -hold / kr, hold / kr);
  let tr = clamp(kr * roll + 0.05 * sqrt(k * m) * d * d * (g.spin - spin), -hold, hold);
  return Felt(-push * n + ft * vec2f(-n.y, n.x), ft * g.radius - tr, slide, roll, push);
}

@compute @workgroup_size(64)
fn sand_gather(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= sand.count) { return; }
  let g = grains[i];
  if (g.radius <= 0.0) { return; }
  let m = mass(g.radius);
  var sum = vec3f(0.0);
  var pressed = 0.0;
  for (var k = i * NEAR; k < (i + 1u) * NEAR; k++) {
    let touch = touches[k];
    if (touch.other == NONE) { break; }
    let q = grains[touch.other];
    let v = apart(g, q);
    let reach = g.radius + q.radius;
    let l2 = dot(v, v);
    if (q.radius <= 0.0 || l2 >= reach * reach) {
      if (touch.push != 0.0) { touches[k] = Touch(touch.other, 0.0, 0.0, 0.0); }
      continue;
    }
    let L = max(sqrt(l2), 1e-6);
    let small = min(g.radius, q.radius);
    let felt = feel(g, mass(small), v / L, reach - L, q.vel - g.vel, q.spin, q.radius, touch, 2.0 * small);
    sum += vec3f(felt.force, felt.turn);
    pressed += felt.push;
    // The push that is shown follows within some slices.
    touches[k] = Touch(touch.other, felt.slide, felt.roll, mix(touch.push, felt.push, 0.15) + 1e-9);
  }
  for (var w = 0u; w < WALLS; w++) {
    let wall = walls[w];
    if (wall.on == 0.0) { continue; }
    let k = sand.count * NEAR + i * WALLS + w;
    let touch = touches[k];
    let v = to_wall(g, wall);
    let reach = g.radius + wall.radius;
    let l2 = dot(v, v);
    if (l2 >= reach * reach) {
      if (touch.push != 0.0) { touches[k] = Touch(0u, 0.0, 0.0, 0.0); }
      continue;
    }
    let L = max(sqrt(l2), 1e-6);
    var over = reach - L;
    if (w == HAND) {
      // It comes up among the grains, so it moves them out of its way gently while it grows.
      let grown = wall.radius / HAND_RADIUS;
      over = min(over, 0.08 * g.radius * grown * grown);
    }
    let felt = feel(g, m, v / L, over, wall.vel - g.vel, 0.0, 0.0, touch, 2.0 * g.radius);
    sum += vec3f(felt.force, felt.turn);
    pressed += felt.push;
    touches[k] = Touch(0u, felt.slide, felt.roll, mix(touch.push, felt.push, 0.15) + 1e-9);
    let back = vec2i(round(-felt.force * UNITS));
    atomicAdd(&tally[2u * w], back.x);
    atomicAdd(&tally[2u * w + 1u], back.y);
  }
  forces[i] = vec4f(sum, pressed / g.radius);
}

/** A wall in the hand goes after it with a limited force; any other stands still. */
fn move_wall(w: u32) {
  let felt = vec2f(vec2i(atomicExchange(&tally[2u * w], 0), atomicExchange(&tally[2u * w + 1u], 0))) / UNITS;
  var wall = walls[w];
  forces[sand.count + w] += vec4f(felt, 0.0, 0.0);
  let held = i32(w) == i32(sand.hand.z);
  if (w == HAND) {
    wall.radius = clamp(wall.radius + select(-5.0, 4.0, held) * HAND_RADIUS * sand.dt, 0.0, HAND_RADIUS);
    wall.on = select(0.0, 1.0, wall.radius > 0.0);
  }
  if (held) {
    let free = select(select(vec2f(1.0), vec2f(1.0, 0.0), w == SLIDE), vec2f(0.0, 1.0), w == PLATE);
    // Light, so that a wall leans on the sand with its force and does not ram it.
    let heavy = select(15.0, 20.0, w == HAND);
    let most = select(2600.0, 1200.0, w == HAND);
    // Only sand holds it back: in the open it keeps to the pointer.
    let strong = most * mix(20.0, 1.0, min(1.0, 5.0 * length(felt * free) / most));
    let way = (sand.hand.xy - wall.a) * free;
    let want = way * min(40.0, select(WALL_SPEED, HAND_SPEED, w == HAND) / max(length(way), 1e-6));
    let grip = (want - wall.vel) * 150.0 * heavy;
    wall.vel += (grip * min(1.0, strong / max(length(grip), 1e-6)) + felt * free) / heavy * sand.dt;
    var next = wall.a + wall.vel * sand.dt;
    if (w == PLATE) { next.y = clamp(next.y, PLATE_REACH.x, PLATE_REACH.y); }
    if (w == SLIDE) { next.x = clamp(next.x, SLIDE_REACH.x, SLIDE_REACH.y); }
    wall.b += next - wall.a;
    wall.a = next;
  } else {
    wall.vel = vec2f(0.0);
  }
  if (w == PLATE) { wall.b.x = walls[SLIDE].a.x - walls[SLIDE].radius - wall.radius; }
  walls[w] = wall;
}

@compute @workgroup_size(64)
fn sand_move(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= sand.count) {
    if (i < sand.count + WALLS) { move_wall(i - sand.count); }
    return;
  }
  var g = grains[i];
  if (g.radius <= 0.0) { return; }
  let f = forces[i];
  let m = mass(g.radius);
  let keep = 1.0 - sand.drag * sand.dt;
  g.vel = (g.vel + (f.xy / m - vec2f(0.0, sand.gravity)) * sand.dt) * keep;
  g.spin = (g.spin + f.z / (0.5 * m * g.radius * g.radius) * sand.dt) * keep;
  g.angle += g.spin * sand.dt;
  g.off += g.vel * sand.dt;
  if ((bitcast<u32>(dot(g.vel, g.vel)) & 0x7fffffffu) > RUNAWAY) { atomicStore(&tally[2u * WALLS], 1); }
  let step = round(g.off);
  if (any(step != vec2f(0.0))) {
    g.off -= step;
    let at = metre(g) + vec2i(step);
    g.metre = (at.x & 0xffff) | (at.y << 16u);
    // Out of the picture to the side: back to those that wait.
    if (at.x < -3 || at.x > 35 || at.y > 40 || at.y < -2) { g.radius = -g.radius; }
  }
  grains[i] = g;
}

@compute @workgroup_size(256)
fn sand_empty(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < u32(grid().x * grid().y)) { atomicStore(&bins[id.x], NONE); }
}
@compute @workgroup_size(64)
fn sand_bin(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= sand.count || grains[id.x].radius <= 0.0) { return; }
  atomicStore(&bins[next(id.x)], atomicExchange(&bins[head(bin(place(grains[id.x])))], id.x));
}

/** Lets a row of grains go at the hand, each only where there is room. */
@compute @workgroup_size(ROW)
fn sand_pour(@builtin(local_invocation_index) k: u32) {
  let i = u32(sand.pour.z) + k;
  var g = grains[i];
  if (g.radius > 0.0) { return; }
  g.radius = -g.radius;
  let at = sand.pour.xy + vec2f((f32(k) - 0.5 * f32(ROW - 1u)) * 1.4 * sand.mean + 0.4 * sand.mean * sin(sand.pour.z), 1.2 * sand.mean * fract(sin(12.9898 * f32(i)) * 43758.5453));
  let whole = vec2i(round(at));
  g.metre = (whole.x & 0xffff) | (whole.y << 16u);
  g.off = at - vec2f(whole);
  g.vel = vec2f(0.0, -4.0);
  g.spin = 0.0;
  if (at.y < g.radius) { return; }
  for (var w = 0u; w < WALLS; w++) {
    if (walls[w].on != 0.0 && length(to_wall(g, walls[w])) < g.radius + walls[w].radius) { return; }
  }
  let c = bin(at);
  for (var n = 0; n < 9; n++) {
    let near = c + vec2i(n % 3, n / 3) - 1;
    if (any(near < vec2i(0)) || any(near >= grid())) { continue; }
    var j = atomicLoad(&bins[head(near)]);
    for (var guard = 0u; j != NONE && guard < 64u; guard++) {
      if (length(apart(g, grains[j])) < g.radius + abs(grains[j].radius)) { return; }
      j = atomicLoad(&bins[next(j)]);
    }
  }
  grains[i] = g;
}

@compute @workgroup_size(64)
fn sand_list(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= sand.count) { return; }
  let g = grains[i];
  if (g.radius <= 0.0) { touches[i * NEAR].other = NONE; return; }
  var old: array<Touch, NEAR>;
  for (var k = 0u; k < NEAR; k++) { old[k] = touches[i * NEAR + k]; if (old[k].other == NONE) { break; } }
  let c = bin(place(g));
  var filled = 0u;
  for (var y = max(c.y - 1, 0); y <= min(c.y + 1, grid().y - 1); y++) {
    for (var x = max(c.x - 1, 0); x <= min(c.x + 1, grid().x - 1); x++) {
      var j = atomicLoad(&bins[head(vec2i(x, y))]);
      for (var guard = 0u; j != NONE && guard < 64u && filled < NEAR; guard++) {
        if (j != i) {
          let v = apart(g, grains[j]);
          let reach = g.radius + abs(grains[j].radius) + 0.3 * sand.mean;
          if (dot(v, v) < reach * reach) {
            var made = Touch(j, 0.0, 0.0, 0.0);
            for (var k = 0u; k < NEAR; k++) {
              if (old[k].other == NONE) { break; }
              if (old[k].other == j) { made = old[k]; }
            }
            touches[i * NEAR + filled] = made;
            filled++;
          }
        }
        j = atomicLoad(&bins[next(j)]);
      }
    }
  }
  if (filled < NEAR) { touches[i * NEAR + filled].other = NONE; }
}

/** The energy a second that a touch takes: where it slips, and where two meet or part. */
fn lost(touch: Touch, m: f32, n: vec2f, rv: vec2f, turns: f32) -> f32 {
  let grip = sand.friction * touch.push;
  let slips = select(0.0, 1.0, abs(touch.slide) >= 0.9 * grip / (0.5 * sand.stiffness));
  return slips * grip * abs(rv.y * n.x - rv.x * n.y - turns) + 0.5 * sqrt(sand.stiffness * m) * dot(rv, n) * dot(rv, n);
}
fn heard(i: u32, g: Grain) -> f32 {
  var sum = 0.0;
  for (var k = i * NEAR; k < (i + 1u) * NEAR; k++) {
    let touch = touches[k];
    if (touch.other == NONE) { break; }
    if (touch.push < 1e-6) { continue; }
    let q = grains[touch.other];
    // Each grain counts its half.
    sum += 0.5 * lost(touch, mass(min(g.radius, q.radius)), normalize(apart(g, q)), q.vel - g.vel, g.spin * g.radius + q.spin * q.radius);
  }
  for (var w = 0u; w < WALLS; w++) {
    let touch = touches[sand.count * NEAR + i * WALLS + w];
    if (walls[w].on == 0.0 || touch.push < 1e-6) { continue; }
    sum += lost(touch, mass(g.radius), normalize(to_wall(g, walls[w])), walls[w].vel - g.vel, g.spin * g.radius);
  }
  return sum;
}

/** Once a frame: the weight over the floor that counts, how many grains wait, and what is to be heard. */
@compute @workgroup_size(64)
fn sand_weigh(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= sand.count) { return; }
  let g = grains[id.x];
  if (g.radius <= 0.0) { atomicAdd(&tally[2u * WALLS + 2u], 1); return; }
  atomicAdd(&tally[2u * WALLS + 3u + u32(place(g).x > 0.5 * WIDTH)], i32(round(min(heard(id.x, g), 1e4) * UNITS)));
  if (place(g).y > sand.bins.w) { atomicAdd(&tally[2u * WALLS + 1u], i32(round(mass(g.radius) * sand.gravity * UNITS))); }
}

struct Nodes { offset: u32, across: u32, up: u32, pad: u32, metres: vec4f, } // metres: between two nodes, and the ground's height
@group(1) @binding(0) var<storage, read_write> outputs: array<f32>;
@group(1) @binding(1) var<uniform> nodes: Nodes;
/** How hard the grain on each node is pressed. */
@compute @workgroup_size(8, 8)
fn sand_publish(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= nodes.across || id.y >= nodes.up) { return; }
  let at = vec2f(f32(id.x) + 0.5, f32(nodes.up - id.y) - 0.5) * nodes.metres.x - vec2f(0.0, nodes.metres.y);
  let c = bin(at);
  var found = 0.0;
  for (var n = 0; n < 9; n++) {
    let near = c + vec2i(n % 3, n / 3) - 1;
    if (any(near < vec2i(0)) || any(near >= grid())) { continue; }
    var j = atomicLoad(&bins[head(near)]);
    for (var guard = 0u; j != NONE && guard < 64u; guard++) {
      if (distance(place(grains[j]), at) < grains[j].radius) { found = forces[j].w; }
      j = atomicLoad(&bins[next(j)]);
    }
  }
  outputs[nodes.offset + id.y * nodes.across + id.x] = found;
}
