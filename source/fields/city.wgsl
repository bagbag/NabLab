// A block of buildings from the side: pieces on a lattice, joined by short beams that bend, yield and break.
// Lengths in metres, y up from the ground; stresses and forces over concrete's density, per metre of depth.
struct City {
  stiffness: f32, dt: f32, gravity: f32, damping: f32,
  drag: f32, breaking: f32, friction: f32, rolling: f32,
  pad: f32, side: f32, count: u32, time: f32,
  pulse: vec4f, // x, y, strength, start
  knock: vec4f, // from x, y to x, y
  // Per building its left and right edge and the height that still stands, which shelters what is behind it.
  shelter: array<vec4f, 5>,
}
// The place is a whole metre and the rest of it, so that single precision resolves the sag of a standing wall.
struct Piece { off: vec2f, vel: vec2f, angle: f32, spin: f32, metre: i32, info: u32, }
struct Bond { stretch: f32, bend: f32, worn: f32, alive: f32, }
struct Fixture {
  links: vec4i, // right, up, left and down neighbours, or -1
  cell: vec4f, // column, row, building, chunk
  home: vec2f, // the place it was built at
  tough: vec2f, // strength of the joints to the right and up
  pane: vec4f, // for the drawing
}
struct Touch { other: u32, slide: f32, roll: f32, pad: f32, }
@group(0) @binding(0) var<uniform> city: City;
@group(0) @binding(1) var<uniform> slice: vec4u;
@group(0) @binding(2) var<storage, read_write> pieces: array<Piece>;
@group(0) @binding(3) var<storage, read> fixtures: array<Fixture>;
@group(0) @binding(4) var<storage, read_write> bonds: array<Bond>;
// Per bond the force and the turns on its first and second piece, then per piece what acts on it.
@group(0) @binding(5) var<storage, read_write> forces: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> touches: array<Touch>;
@group(0) @binding(7) var<storage, read_write> bins: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read_write> stirred: array<atomic<i32>>;
// Whether a piece ran away, then the pieces of each building still in place.
@group(0) @binding(9) var<storage, read_write> tally: array<atomic<u32>>;

const NEAR = 12u;
const NONE = 0xffffffffu;
const FIXED = 8u;
const GONE = 128u;
const KNOCK = 0.55;
// The bits of 1500 squared: nothing real here moves that fast, and infinity and NaN lie above it.
const RUNAWAY = 0x4a095440u;

fn metre(p: Piece) -> vec2i { return vec2i((p.metre << 16u) >> 16u, p.metre >> 16u); }
fn place(p: Piece) -> vec2f { return vec2f(metre(p)) + p.off; }
fn apart(a: Piece, b: Piece) -> vec2f { return vec2f(metre(b) - metre(a)) + (b.off - a.off); }
fn kind(p: Piece) -> u32 { return p.info & 7u; }
fn whole(p: Piece) -> u32 { return (p.info >> 4u) & 7u; }
fn radius(p: Piece) -> f32 { return city.side * select(LOOSE[kind(p)], 0.5, whole(p) > 0u); }
fn bond_alive(i: i32, side: u32) -> bool { return i >= 0 && bonds[2u * u32(max(i, 0)) + side].alive > 0.0; }
fn wrap(v: f32) -> f32 { return v - 6.2831853 * round(v / 6.2831853); }
fn dust_add(p: vec2f, amount: f32) {
  let c = vec2i(floor((p - vec2f(DUST_LEFT, 0.0)) / STIR_CELL));
  if (all(c >= vec2i(0)) && all(c < STIR)) { atomicAdd(&stirred[6 * (c.y * STIR.x + c.x) + 3], i32(amount * 1024.0)); }
}

@compute @workgroup_size(64)
fn city_bonds(@builtin(global_invocation_id) id: vec3u) {
  let b = id.x;
  if (b >= 2u * city.count) { return; }
  forces[b] = vec4f(0.0);
  var bond = bonds[b];
  if (bond.alive == 0.0) { return; }
  let i = b >> 1u;
  let up = (b & 1u) == 1u;
  let A = pieces[i];
  let own = fixtures[i];
  let B = pieces[u32(select(own.links.x, own.links.y, up))];
  if (((A.info | B.info) & GONE) != 0u) { bonds[b].alive = 0.0; return; }
  if ((A.info & B.info & FIXED) != 0u) { return; }
  let ka = kind(A);
  let kb = kind(B);
  let d = city.side;
  let kn = city.stiffness * min(STIFF[ka], STIFF[kb]);
  let ks = 0.35 * kn;
  let kt = kn * d * d / 12.0;
  let r = apart(A, B);
  let L = length(r);
  let n = r / L;
  let phi = select(atan2(r.y, r.x), atan2(-r.x, r.y), up);
  let shear = wrap(0.5 * (A.angle + B.angle) - phi);
  let rv = B.vel - A.vel;
  let turn = (rv.y * n.x - rv.x * n.y) / L;
  var e = L - d - bond.stretch;
  var bend = A.angle - B.angle - bond.bend;
  let luck = select(own.tough.x, own.tough.y, up);
  let pull = luck * min(PULL[ka], PULL[kb]);
  let push = luck * min(PUSH[ka], PUSH[kb]);
  let slip = luck * min(SHEAR[ka], SHEAR[kb]);
  let ductile = min(DUCTILE[ka], DUCTILE[kb]);
  let breaking = city.breaking > 0.0;
  if (ductile > 0.0 && breaking) {
    let stress = (abs(kn * e) + 6.0 * kt * abs(bend) / d) / d;
    if (stress > pull) {
      let gone = 1.0 - pull / stress;
      bond.stretch += e * gone;
      bond.bend += bend * gone;
      bond.worn += abs(e * gone) / d + 0.5 * abs(bend * gone);
      e *= 1.0 - gone;
      bend *= 1.0 - gone;
      bonds[b] = bond;
    }
  }
  let N = kn * e;
  let Q = ks * d * shear;
  let M = kt * bend;
  let axial = N / d;
  let edge = 6.0 * (abs(M) + abs(Q) * d * 0.5) / (d * d);
  let across = abs(Q) / d;
  let used = max(max((axial + edge) / pull, (edge - axial) / push), across / (slip + 0.5 * max(0.0, -axial)));
  if (breaking && select(used > 1.0, bond.worn > ductile || across > 1.5 * slip, ductile > 0.0)) {
    bonds[b].alive = 0.0;
    dust_add(place(A) + 0.5 * r, 0.6 * d * clamp(0.4 * length(rv), 0.08, 1.0) * (DUSTY[ka] + DUSTY[kb]));
    return;
  }
  let Nd = N + city.damping * kn * dot(rv, n);
  let Qd = Q + city.damping * ks * d * (0.5 * (A.spin + B.spin) - turn);
  let Md = M + city.damping * kt * (A.spin - B.spin);
  // On the first piece; the second feels the opposite.
  forces[b] = vec4f(Nd * n - (Qd * d / L) * vec2f(-n.y, n.x), -(Md + 0.5 * Qd * d), Md - 0.5 * Qd * d);
}

struct Felt { force: vec2f, turn: f32, slide: f32, roll: f32, }

/** What a piece feels of a touch: n points at the other, rv is its motion relative to the piece. */
fn feel(p: Piece, r: f32, m: f32, n: vec2f, over: f32, rv: vec2f, spin: f32, other: f32, stiff: f32, slide: f32, roll: f32, friction: f32) -> Felt {
  let d = city.side;
  let k = city.stiffness * min(0.35, stiff);
  let push = max(0.0, k * over - 0.5 * sqrt(k * m) * dot(rv, n));
  let vt = rv.y * n.x - rv.x * n.y - (p.spin * r + spin * other);
  let kt = 0.5 * k;
  let grip = friction * push;
  let slid = clamp(slide + vt * city.dt, -grip / kt, grip / kt);
  let ft = clamp(kt * slid + 0.5 * sqrt(kt * m) * vt, -grip, grip);
  let kr = 0.1 * k * d * d;
  let hold = city.rolling * push * d;
  let rolled = clamp(roll + (p.spin - spin) * city.dt, -hold / kr, hold / kr);
  let tr = clamp(kr * rolled + 0.05 * sqrt(k * m) * d * d * (p.spin - spin), -hold, hold);
  return Felt(-push * n + ft * vec2f(-n.y, n.x), ft * r - tr, slid, rolled);
}

/** How many metres of the other buildings lie in the straight line from the charge to a place in `building`. */
fn sheltered(p: vec2f, building: f32) -> f32 {
  let way = p - city.pulse.xy;
  let slope = 1.0 / select(way, vec2f(1e-4), abs(way) < vec2f(1e-4));
  var through = 0.0;
  for (var b = 0; b < 5; b++) {
    let box = city.shelter[b];
    let near = (vec2f(box.x, 0.0) - city.pulse.xy) * slope;
    let far = (box.yz - city.pulse.xy) * slope;
    let enter = max(0.0, max(min(near.x, far.x), min(near.y, far.y)));
    let leave = min(1.0, min(max(near.x, far.x), max(near.y, far.y)));
    if (f32(b) != building) { through += max(0.0, leave - enter); }
  }
  return through * length(way);
}

/** Overpressure of the charge at a place, now. */
fn pressure(p: vec2f) -> f32 {
  let r = distance(p, city.pulse.xy);
  let late = city.time + f32(slice.x) * city.dt - city.pulse.w - r / 340.0;
  let last = 0.03 + r / 1500.0;
  if (late < 0.0 || late > 4.0 * last) { return 0.0; }
  return city.pulse.z / (1.0 + pow(r / 8.0, 1.5)) * (1.0 - late / last) * exp(-late / last);
}

@compute @workgroup_size(64)
fn city_gather(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= city.count) { return; }
  let p = pieces[i];
  if ((p.info & (FIXED | GONE)) != 0u) { return; }
  let link = fixtures[i].links;
  let d = city.side;
  let m = DENSITY[kind(p)] * d * d;
  var sum = forces[2u * i].xyz + forces[2u * i + 1u].xyz;
  if (link.z >= 0) { let f = forces[2 * link.z]; sum += vec3f(-f.xy, f.w); }
  if (link.w >= 0) { let f = forces[2 * link.w + 1]; sum += vec3f(-f.xy, f.w); }
  let r = radius(p);
  let at = place(p);
  if (whole(p) < 4u) {
    let alive = vec4<bool>(bond_alive(i32(i), 0u), bond_alive(i32(i), 1u), bond_alive(link.z, 0u), bond_alive(link.w, 1u));
    for (var k = 0u; k < NEAR; k++) {
      let slot = i * NEAR + k;
      let touch = touches[slot];
      if (touch.other == NONE) { break; }
      let q = pieces[touch.other];
      let v = apart(p, q);
      let reach = r + radius(q);
      let j = i32(touch.other);
      let l2 = dot(v, v);
      if (l2 >= reach * reach || any(alive & (link == vec4i(j)))) {
        if (touch.slide != 0.0 || touch.roll != 0.0) { touches[slot].slide = 0.0; touches[slot].roll = 0.0; }
        continue;
      }
      let L = max(sqrt(l2), 1e-6);
      // Hard knocks grind some of it to dust.
      let knock = -dot(q.vel - p.vel, v) / L;
      if (knock > 2.0) { dust_add(at, 0.05 * d * d * knock * DUSTY[kind(p)]); }
      let felt = feel(p, r, min(m, DENSITY[kind(q)] * d * d), v / L, reach - L, q.vel - p.vel, q.spin, radius(q),
        min(STIFF[kind(p)], STIFF[kind(q)]), touch.slide, touch.roll, city.friction);
      sum += vec3f(felt.force, felt.turn);
      touches[slot].slide = felt.slide;
      touches[slot].roll = felt.roll;
    }
    if (city.pulse.z > 0.0 && pressure(at) != 0.0) {
      let behind = exp(-sheltered(at, fixtures[i].cell.z) / 6.0);
      let c = cos(p.angle);
      let s = sin(p.angle);
      var sides = array(vec2f(c, s), vec2f(-s, c), vec2f(-c, -s), vec2f(s, -c));
      for (var k = 0u; k < 4u; k++) {
        if (!alive[k] && (k < 3u || at.y > 0.6 * d)) { sum -= vec3f(behind * pressure(at + 0.5 * d * sides[k]) * d * sides[k], 0.0); }
      }
    }
  }
  let floor_slot = NEAR * city.count + i;
  let footed = link.w >= 0 && bond_alive(link.w, 1u) && (pieces[max(link.w, 0)].info & FIXED) != 0u;
  if (at.y < r && !footed) {
    let was = touches[floor_slot];
    let felt = feel(p, r, m, vec2f(0.0, -1.0), r - at.y, -p.vel, 0.0, 0.0, STIFF[kind(p)], was.slide, was.roll, 1.5 * city.friction);
    sum += vec3f(felt.force, felt.turn);
    touches[floor_slot].slide = felt.slide;
    touches[floor_slot].roll = felt.roll;
  } else if (touches[floor_slot].slide != 0.0) {
    touches[floor_slot].slide = 0.0;
    touches[floor_slot].roll = 0.0;
  }
  forces[2u * city.count + i] = vec4f(sum, 0.0);
}

@compute @workgroup_size(64)
fn city_move(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= city.count) { return; }
  var p = pieces[i];
  if ((p.info & (FIXED | GONE)) != 0u) { return; }
  let d = city.side;
  let m = DENSITY[kind(p)] * d * d;
  let f = forces[2u * city.count + i];
  let keep = 1.0 - city.drag * city.dt;
  p.vel = (p.vel + (f.xy / m - vec2f(0.0, city.gravity)) * city.dt) * keep;
  p.spin = (p.spin + f.z / (m * d * d / 12.0) * city.dt) * keep;
  p.angle += p.spin * city.dt;
  p.off += p.vel * city.dt;
  if ((bitcast<u32>(dot(p.vel, p.vel)) & 0x7fffffffu) > RUNAWAY) { atomicStore(&tally[0], 1u); }
  let step = round(p.off);
  if (any(step != vec2f(0.0))) {
    p.off -= step;
    let at = metre(p) + vec2i(step);
    p.metre = (at.x & 0xffff) | (at.y << 16u);
    // Out of the bins to the side: it does not come back.
    if (at.x < -30 || at.x > 108 || at.y > 300) { p.info |= GONE; p.vel = vec2f(0.0); }
  }
  pieces[i] = p;
}

fn bin(p: vec2f) -> vec2i { return clamp(vec2i(floor((p + vec2f(32.0, 1.0)) / BIN)), vec2i(0), BINS - 1); }

@compute @workgroup_size(256)
fn city_empty(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < u32(BINS.x * BINS.y)) { atomicStore(&bins[id.x], NONE); }
}

// Counts what holds each piece, then chains those that can touch something into their bins.
@compute @workgroup_size(64)
fn city_bin(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= city.count) { return; }
  var p = pieces[i];
  let link = fixtures[i].links;
  let held = u32(bond_alive(i32(i), 0u)) + u32(bond_alive(i32(i), 1u)) + u32(bond_alive(link.z, 0u)) + u32(bond_alive(link.w, 1u));
  p.info = (p.info & ~0x70u) | (held << 4u);
  pieces[i].info = p.info;
  if (held < 4u && (p.info & (FIXED | GONE)) == 0u) {
    let c = bin(place(p));
    atomicStore(&bins[u32(BINS.x * BINS.y) + i], atomicExchange(&bins[c.y * BINS.x + c.x], i));
  }
}

@compute @workgroup_size(64)
fn city_list(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= city.count) { return; }
  let p = pieces[i];
  if (whole(p) >= 4u || (p.info & (FIXED | GONE)) != 0u) { return; }
  var old: array<Touch, NEAR>;
  for (var k = 0u; k < NEAR; k++) { old[k] = touches[i * NEAR + k]; if (old[k].other == NONE) { break; } }
  let r = radius(p);
  let c = bin(place(p));
  var filled = 0u;
  for (var y = max(c.y - 1, 0); y <= min(c.y + 1, BINS.y - 1); y++) {
    for (var x = max(c.x - 1, 0); x <= min(c.x + 1, BINS.x - 1); x++) {
      var j = atomicLoad(&bins[y * BINS.x + x]);
      for (var guard = 0u; j != NONE && guard < 64u && filled < NEAR; guard++) {
        if (j != i) {
          let q = pieces[j];
          let v = apart(p, q);
          let reach = r + radius(q) + 0.3 * city.side;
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
        j = atomicLoad(&bins[u32(BINS.x * BINS.y) + j]);
      }
    }
  }
  if (filled < NEAR) { touches[i * NEAR + filled] = Touch(NONE, 0.0, 0.0, 0.0); }
}

// Knocks out what lies on the way: it goes to dust.
@compute @workgroup_size(64)
fn city_knock(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= city.count) { return; }
  let p = pieces[id.x];
  let at = place(p);
  let way = city.knock.zw - city.knock.xy;
  let near = city.knock.xy + way * clamp(dot(at - city.knock.xy, way) / max(dot(way, way), 1e-6), 0.0, 1.0);
  if ((p.info & (FIXED | GONE)) == 0u && distance(at, near) < KNOCK) {
    pieces[id.x].info |= GONE;
    dust_add(at, 8.0 * city.side * city.side * DUSTY[kind(p)]);
  }
}

// Once a frame: what the air sees of the pieces, how much of a cell they fill and how they move, and what still stands.
@compute @workgroup_size(64)
fn city_stir(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= city.count) { return; }
  let p = pieces[id.x];
  if ((p.info & (GONE | FIXED)) != 0u) { return; }
  let at = place(p);
  let own = fixtures[id.x];
  let stands = all(abs(at - own.home) < vec2f(2.0, 1.0));
  if (stands) { atomicAdd(&tally[1u + u32(own.cell.z)], 1u); }
  let r = radius(p);
  let share = min(1.0, 4.0 * r * r / (STIR_CELL * STIR_CELL)) * 1024.0;
  let c = vec2i(floor((at - vec2f(DUST_LEFT, 0.0)) / STIR_CELL));
  if (all(c >= vec2i(0)) && all(c < STIR)) {
    let slot = 6 * (c.y * STIR.x + c.x);
    atomicAdd(&stirred[slot], i32(share));
    atomicAdd(&stirred[slot + 1], i32(share * p.vel.x));
    atomicAdd(&stirred[slot + 2], i32(share * p.vel.y));
    if (!stands) {
      atomicAdd(&stirred[slot + 4], i32(share));
      if (kind(p) == 3u) { atomicAdd(&stirred[slot + 5], i32(share)); }
    }
  }
}
