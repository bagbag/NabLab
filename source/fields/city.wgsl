// A block of buildings from the side: pieces on a lattice, joined by short beams that bend, yield and break.
// Lengths in metres, y up from the ground; stresses and forces over concrete's density, per metre of depth.
struct City {
  stiffness: f32, dt: f32, gravity: f32, damping: f32,
  drag: f32, breaking: f32, friction: f32, rolling: f32,
  bodies: f32, side: f32, count: u32, time: f32, // bodies: how many heavy ones there are
  pulse: vec4f, // where the last charge went off, its strength and when, for the crumbs
  knock: vec4f, // from x, y to x, y
  hand: vec4f, // where it holds a heavy body, else the sling's middle; whether it holds one, and which
  ball: vec4f, // that body's radius, the density of all, whether it hangs on the chain; and whether the air of a charge still pushes
  bins: vec4f, // their side, how many across and up, and the first piece of gas
  gas: vec4f, // of a charge in the ground: mass and stiffness of a piece, start (below 0 without one), the street's height
  street: vec4f, // how wide it is, 1 where its houses sleep, how wide a quarter of it is for what is heard, and how far right the crane stands
  earlier: array<vec4f, CHARGES>, // as `pulse`, of those before it that are still on their way, packed to the front
}
// The place is a whole metre and the rest of it, so that single precision resolves the sag of a standing wall.
struct Piece { off: vec2f, vel: vec2f, angle: f32, spin: f32, metre: i32, info: u32, }
struct Bond { stretch: f32, bend: f32, worn: f32, alive: f32, }
struct Fixture {
  links: vec4i, // right, up, left and down neighbours, or -1
  cell: vec4f, // column, row, building, chunk
  home: vec2f, // the place it was built at
  tough: vec2f, // strength of the joints to the right and up; of soil how well it sticks and how stiff it is
  pane: vec4f, // for the drawing
}
// `glue`: 1 where soil still sticks to what it touches.
struct Touch { other: u32, slide: f32, roll: f32, glue: f32, }
@group(0) @binding(0) var<uniform> city: City;
// Which slice of the submit it is, and how fast the ground moves in it.
@group(0) @binding(1) var<uniform> slice: vec4u;
// After the last piece come the heavy bodies: the wrecking ball or the stones, with their radius in place of `info`.
@group(0) @binding(2) var<storage, read_write> pieces: array<Piece>;
@group(0) @binding(3) var<storage, read> fixtures: array<Fixture>;
@group(0) @binding(4) var<storage, read_write> bonds: array<Bond>;
// Per bond the force and the turns on its first and second piece, then per piece what acts on it.
@group(0) @binding(5) var<storage, read_write> forces: array<vec4f>;
// Per piece NEAR touches with others; then the ground's with each piece and body, then each piece's with a body.
@group(0) @binding(6) var<storage, read_write> touches: array<Touch>;
// The first piece of each bin and the one after each piece, then what the gas in the ground pushes each piece with along x and y.
@group(0) @binding(7) var<storage, read_write> bins: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read_write> stirred: array<atomic<i32>>;
// Whether a piece ran away, then the pieces of each building still in place, then what pushes and turns each body, then
// how long the last slice of the air was and what ran fastest in it, then what is heard: by quarters of the street and by
// kinds the joints that broke and the energy that landed. Those two run on until Restart. Then how the houses sleep, and
// last how the top of the rock moves (city-rock.wgsl).
@group(0) @binding(9) var<storage, read_write> tally: array<atomic<u32>>;
@group(0) @binding(10) var air: texture_2d<f32>; // city-air.wgsl

const NEAR = 12u;
const NONE = 0xffffffffu;
const FIXED = 8u;
const GONE = 128u;
const KNOCK = 0.55;
// What a charge must press on a pane or a thin wall to break it across, over what its joints hold when pulled.
const ACROSS = 0.7;
const GAS_RADIUS = 0.2;
const GAS_SPEED = 60.0;
/** The hole a charge in the ground makes for itself, and how long its gas stays hot. */
const CHAMBER = 0.9;
const GAS_LIFE = 3.0;
const PUSH_UNITS = 256.0;
// The bits of 1500 squared: nothing real here moves that fast, and infinity and NaN lie above it.
const RUNAWAY = 0x4a095440u;
// Twice how hard it is stopped at least, in m/s².
const LANDS = 600.0;

fn metre(p: Piece) -> vec2i { return vec2i((p.metre << 16u) >> 16u, p.metre >> 16u); }
fn place(p: Piece) -> vec2f { return vec2f(metre(p)) + p.off; }
fn apart(a: Piece, b: Piece) -> vec2f { return vec2f(metre(b) - metre(a)) + (b.off - a.off); }
fn kind(p: Piece) -> u32 { return p.info & 7u; }
fn whole(p: Piece) -> u32 { return (p.info >> 4u) & 7u; }
fn gas(i: u32) -> bool { return i >= u32(city.bins.w); }
fn soil(p: Piece) -> bool { return kind(p) == SOIL; }
fn side_of(p: Piece) -> f32 { return select(city.side, SOIL_GRAIN, soil(p)); }
fn mass(p: Piece) -> f32 { let d = side_of(p); return DENSITY[kind(p)] * d * d; }
fn radius(p: Piece) -> f32 { return side_of(p) * select(LOOSE[kind(p)] * (1.0 - f32(p.info >> 8u) / 512.0), 0.5, whole(p) > 0u); }
fn body_radius(b: Piece) -> f32 { return abs(bitcast<f32>(b.info)); }
fn body_mass(r: f32) -> f32 { return city.ball.y * 3.1415927 * r * r; }
fn ground_speed() -> f32 { return bitcast<f32>(slice.y); }
/** How fast the top of the rock under the soil moves at x, aside and up, then how far off it is. */
fn rock_at(x: f32) -> vec4f {
  if (city.gas.w == 0.0) { return vec4f(0.0); }
  let at = clamp((x - ROCK_LEFT) / ROCK_SAMPLE - 0.5, 0.0, f32(ROCK_SAMPLES) - 1.001);
  let k = ROCK_TOP + 2u * u32(at);
  let far = k + 2u * ROCK_SAMPLES;
  return mix(rock_words(k, far), rock_words(k + 2u, far + 2u), fract(at));
}
fn rock_words(speed: u32, way: u32) -> vec4f {
  return bitcast<vec4f>(vec4u(atomicLoad(&tally[speed]), atomicLoad(&tally[speed + 1u]), atomicLoad(&tally[way]), atomicLoad(&tally[way + 1u])));
}
fn stir_cells() -> vec2i { return vec2i(textureDimensions(air)) / 2; }
fn stiff(i: u32, p: Piece) -> f32 { return STIFF[kind(p)] * select(1.0, fixtures[i].tough.y, soil(p)); }
fn bond_alive(i: i32, side: u32) -> bool { return i >= 0 && bonds[2u * u32(max(i, 0)) + side].alive > 0.0; }

// In a wide street a house sleeps that has been still for a while: nothing works on its pieces, and they keep their places and
// forces. Each has a word in the tally, until when on the city's clock it is awake.
/** Still is when none of its pieces has gone farther than this in metres within AWAKE. Rubble at rest trembles at some cm/s in its place. */
const STILL = 0.003;
/** What air must press to wake a house: 200 Pa over concrete's density. */
const PRESSES = 0.08;
fn now() -> f32 { return city.time + f32(slice.x) * city.dt; }
fn words_of(i: u32) -> u32 { return SLEEP + u32(fixtures[i].cell.z); }
fn sleeps(i: u32) -> bool {
  return city.street.y > 0.0 && city.breaking > 0.0 && ground_speed() == 0.0 && bitcast<f32>(atomicLoad(&tally[words_of(i)])) <= now();
}
// Times are never below 0, so their bits keep their order.
fn wake(i: u32) { atomicMax(&tally[words_of(i)], bitcast<u32>(now() + AWAKE)); }
/** What touches stays awake as long as each other: a sleeper would hold up like a rock what leans on it. */
fn stay_with(i: u32, other: u32) {
  let own = words_of(i);
  let theirs = words_of(other);
  if (city.street.y > 0.0 && own != theirs) { atomicMax(&tally[own], atomicLoad(&tally[theirs])); }
}
/** Whether something reaches a sleeping piece: a heavy body, or the air of a charge. */
fn roused(p: Piece) -> bool {
  if (whole(p) >= 4u && COVER[kind(p)] == 1.0) { return false; }
  for (var b = 0u; b < u32(city.bodies); b++) {
    let body = pieces[city.count + b];
    let v = apart(p, body);
    let reach = radius(p) + body_radius(body) + 0.3;
    // Not one in the sling, or none.
    if (bitcast<f32>(body.info) > 0.0 && dot(v, v) < reach * reach) { return true; }
  }
  if (city.ball.w == 0.0) { return false; }
  let at = place(p);
  // Along the fronts it only breaks panes and thin walls, so it wakes where it may: the weakest panes hold 0.35 of that.
  return pressed(at) > PRESSES || along_the_front(at) * (1.0 - COVER[kind(p)]) > 0.3 * ACROSS * PULL[kind(p)];
}
// Of the groups of 64 pieces those that are worked on in a slice, listed behind the words of the houses. `worked` counts them
// for the dispatches: two groups of joints, then one of pieces, for each.
@group(1) @binding(0) var<storage, read_write> worked: array<atomic<u32>, 6>;
fn listed(k: u32) -> u32 {
  if (city.street.y == 0.0) { return k; }
  return atomicLoad(&tally[SLEEP + HOUSES + k]);
}
@compute @workgroup_size(1)
fn city_clear() {
  for (var k = 0u; k < 6u; k++) { atomicStore(&worked[k], select(1u, 0u, k % 3u == 0u)); }
}
@compute @workgroup_size(64)
fn city_roll(@builtin(global_invocation_id) id: vec3u) {
  let first = 64u * id.x;
  if (first >= city.count + BODIES) { return; }
  // The heavy bodies come last and never sleep. No house has so few pieces that a third one lies between.
  if (first + 63u < city.count && sleeps(first) && sleeps(first + 63u)) { return; }
  atomicStore(&tally[SLEEP + HOUSES + atomicAdd(&worked[3], 1u)], id.x);
  atomicAdd(&worked[0], 2u);
}
fn wrap(v: f32) -> f32 { return v - 6.2831853 * round(v / 6.2831853); }
fn dust_add(p: vec2f, amount: f32) {
  let c = vec2i(floor((p - vec2f(DUST_LEFT, 0.0)) / STIR_CELL));
  if (all(c >= vec2i(0)) && all(c < stir_cells())) { atomicAdd(&stirred[STIRRED * (c.y * stir_cells().x + c.x) + 3], i32(amount * 1024.0)); }
}

fn heard_at(x: f32, k: u32) -> u32 { return HEARD + 2u * (KINDS * u32(clamp(x / city.street.z, 0.0, QUARTERS - 1.0)) + k); }
/** A joint broke: heard as the weaker of its two pieces. */
fn snap(a: Piece, b: Piece) {
  let k = select(kind(b), kind(a), PULL[kind(a)] < PULL[kind(b)]);
  atomicAdd(&tally[heard_at(place(a).x, k)], 1u);
}

@compute @workgroup_size(64)
fn city_bonds(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let b = 64u * (2u * listed(group.x >> 1u) + (group.x & 1u)) + local;
  if (b >= 2u * city.count || sleeps(b >> 1u)) { return; }
  forces[b] = vec4f(0.0);
  var bond = bonds[b];
  if (bond.alive == 0.0) { return; }
  let i = b >> 1u;
  let up = (b & 1u) == 1u;
  let A = pieces[i];
  let own = fixtures[i];
  let B = pieces[u32(select(own.links.x, own.links.y, up))];
  if (((A.info | B.info) & GONE) != 0u) { bonds[b].alive = 0.0; snap(A, B); return; }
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
  let blown = city.ball.w > 0.0 && (blows(ka, place(A), luck) || blows(kb, place(B), luck));
  if (breaking && (blown || select(used > 1.0, bond.worn > ductile || across > 1.5 * slip, ductile > 0.0))) {
    bonds[b].alive = 0.0;
    snap(A, B);
    dust_add(place(A) + 0.5 * r, 0.08 * d * clamp(0.4 * length(rv), 0.08, 1.0) * (DUSTY[ka] + DUSTY[kb]));
    return;
  }
  let Nd = N + city.damping * kn * dot(rv, n);
  let Qd = Q + city.damping * ks * d * (0.5 * (A.spin + B.spin) - turn);
  let Md = M + city.damping * kt * (A.spin - B.spin);
  // On the first piece; the second feels the opposite.
  forces[b] = vec4f(Nd * n - (Qd * d / L) * vec2f(-n.y, n.x), -(Md + 0.5 * Qd * d), Md - 0.5 * Qd * d);
}

struct Felt { force: vec2f, turn: f32, slide: f32, roll: f32, glue: f32, }

/**
 * What a piece feels of a touch: n points at the other, rv is its motion relative to the piece, d the smaller side. What
 * sticks holds a pull up to `stick`, and slides only past friction and that; then it is loose for good.
 */
fn feel(p: Piece, r: f32, m: f32, n: vec2f, over: f32, rv: vec2f, spin: f32, other: f32, stiff: f32, was: Touch, friction: f32, d: f32, stick: f32) -> Felt {
  let k = city.stiffness * min(0.35, stiff);
  let vt = rv.y * n.x - rv.x * n.y - (p.spin * r + spin * other);
  let kt = 0.5 * k;
  let slide = was.slide + vt * city.dt;
  var sticks = select(0.0, stick, was.glue > 0.0 && k * over > -stick);
  var push = max(-sticks, k * over - 0.5 * sqrt(k * m) * dot(rv, n));
  if (sticks > 0.0 && kt * abs(slide) > friction * max(push, 0.0) + sticks) {
    sticks = 0.0;
    push = max(push, 0.0);
  }
  let grip = friction * max(push, 0.0) + sticks;
  let slid = clamp(slide, -grip / kt, grip / kt);
  let ft = clamp(kt * slid + 0.5 * sqrt(kt * m) * vt, -grip, grip);
  let kr = 0.1 * k * d * d;
  let hold = (city.rolling * max(push, 0.0) + 0.3 * sticks) * d;
  let rolled = clamp(was.roll + (p.spin - spin) * city.dt, -hold / kr, hold / kr);
  let tr = clamp(kr * rolled + 0.05 * sqrt(k * m) * d * d * (p.spin - spin), -hold, hold);
  return Felt(-push * n + ft * vec2f(-n.y, n.x), ft * r - tr, slid, rolled, select(0.0, 1.0, sticks > 0.0));
}

/** The air at a place: how far its pressure is over that at rest, the wind, and by what share its density is, -1 in a wall. */
fn air_at(p: vec2f) -> vec4f {
  let c = vec2i(floor((p - vec2f(AIR_LEFT, 0.0)) / AIR_CELL + vec2f(0.0, AIR_GROUND)));
  if (any(c < vec2i(0)) || any(c >= vec2i(textureDimensions(air)))) { return vec4f(0.0); }
  return textureLoad(air, c, 0);
}

/** How long the last slice of the air was, over one of its own. */
fn air_pace() -> f32 { return bitcast<f32>(atomicLoad(&tally[AIR_PACE])); }

/** What the air presses on a face. Its suction acts on all sides of a loose piece alike, so that one does not feel it. */
fn load(p: vec2f, out: vec2f, vel: vec2f, loose: bool) -> f32 {
  let now = air_at(p + 1.2 * AIR_CELL * out).x;
  // No face is blown away faster than the wave runs.
  return select(now, max(now, 0.0), loose) * clamp(1.0 + dot(vel, out) / 340.0, 0.0, 1.0);
}

/** How the wind speeds up something this wide and heavy that it blows round. */
fn blown_along(p: vec2f, vel: vec2f, wide: f32, m: f32) -> vec2f {
  let wind = air_at(p);
  let past = wind.yz - vel;
  let k = 0.5 * AIR_DENSITY * (1.0 + wind.w) * length(past) * wide / m;
  return k * past / (1.0 + k * city.dt);
}

/**
 * What a pane feels of the blast that runs along the fronts of the buildings, towards the one who looks: no wall stands in
 * its way there, so it is that of the air of the street without walls, once it has come this far.
 */
fn front_at(p: vec2f, pulse: vec4f) -> f32 {
  let r = distance(p, pulse.xy);
  if (pulse.z == 0.0 || city.time + f32(slice.x) * city.dt < pulse.w + r / 420.0) { return 0.0; }
  let away = max(r, 2.0) / pow(pulse.z / 1000.0, 1.0 / 3.0);
  return 86700.0 / (away * away * away) + 350.0 / away;
}
fn passing(p: vec2f, pulse: vec4f) -> bool {
  let since = city.time - pulse.w - distance(p, pulse.xy) / 420.0;
  return since >= 0.0 && since <= 0.02;
}
/** The strongest of the charges' fronts that have come this far. */
fn along_the_front(p: vec2f) -> f32 {
  var most = front_at(p, city.pulse);
  for (var k = 0u; k < CHARGES && city.earlier[k].z > 0.0; k++) { most = max(most, front_at(p, city.earlier[k])); }
  return most;
}

/**
 * How that blast speeds up the shards of a pane, away from the charge. No faster and no farther out than this, or their
 * weight brings down the frame they fly into.
 */
fn blown_off(p: vec2f, vel: vec2f) -> vec2f {
  // By the newest charge, unless the front of an earlier one is just passing.
  var pulse = city.pulse;
  for (var k = 0u; k < CHARGES && city.earlier[k].z > 0.0 && !passing(p, pulse); k++) {
    if (passing(p, city.earlier[k])) { pulse = city.earlier[k]; }
  }
  if (city.time > pulse.w + distance(p, pulse.xy) / 420.0 + 0.02) { return vec2f(0.0); }
  let way = p - pulse.xy;
  let r = max(length(way), 0.01);
  return max(0.0, min(12.0, front_at(p, pulse) / 40.0) - dot(vel, way) / r) / 0.005 * way / r;
}

/** How far the air on any side of a piece is off its pressure at rest. */
fn pressed(p: vec2f) -> f32 {
  let far = 0.5 * city.side + 0.6 * AIR_CELL;
  return max(
    max(abs(air_at(p + vec2f(far, 0.0)).x), abs(air_at(p - vec2f(far, 0.0)).x)),
    max(abs(air_at(p + vec2f(0.0, far)).x), abs(air_at(p - vec2f(0.0, far)).x)),
  );
}
/** Whether the blast breaks a pane or a thin wall, which takes it on its whole side. */
fn blows(k: u32, p: vec2f, luck: f32) -> bool {
  if (COVER[k] == 1.0) { return false; }
  return max(pressed(p), along_the_front(p)) * (1.0 - COVER[k]) > ACROSS * luck * PULL[k];
}

fn pushed_at(i: u32) -> u32 { return u32(bins_of().x * bins_of().y) + city.count + 2u * i; }
/** A piece of the charge's gas: it flies about in the hole and bounces off what is round it, which feels that. */
fn blow(i: u32, p: Piece) {
  var sum = vec2f(0.0);
  for (var k = 0u; k < NEAR; k++) {
    let j = touches[i * NEAR + k].other;
    if (j == NONE) { break; }
    let q = pieces[j];
    let v = apart(p, q);
    let L = max(length(v), 1e-6);
    let push = city.gas.y * max(0.0, GAS_RADIUS + radius(q) - L) / L * v;
    let units = vec2i(round(push * PUSH_UNITS));
    atomicAdd(&bins[pushed_at(j)], bitcast<u32>(units.x));
    atomicAdd(&bins[pushed_at(j) + 1u], bitcast<u32>(units.y));
    sum -= push;
  }
  sum.y += city.gas.y * max(0.0, GAS_RADIUS - place(p).y);
  forces[2u * city.count + i] = vec4f(sum, 0.0, 0.0);
}

@compute @workgroup_size(64)
fn city_gather(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let i = 64u * listed(group.x) + local;
  if (i >= city.count) {
    if (i < city.count + BODIES) { gather_body(i); }
    return;
  }
  let p = pieces[i];
  if ((p.info & (FIXED | GONE)) != 0u) { return; }
  if (gas(i)) { blow(i, p); return; }
  if (sleeps(i)) { return; }
  let link = fixtures[i].links;
  let d = side_of(p);
  let m = mass(p);
  var sum = forces[2u * i].xyz + forces[2u * i + 1u].xyz;
  if (link.z >= 0) { let f = forces[2 * link.z]; sum += vec3f(-f.xy, f.w); }
  if (link.w >= 0) { let f = forces[2 * link.w + 1]; sum += vec3f(-f.xy, f.w); }
  let r = radius(p);
  let at = place(p);
  if (whole(p) < 4u) {
    let alive = vec4<bool>(bond_alive(i32(i), 0u), bond_alive(i32(i), 1u), bond_alive(link.z, 0u), bond_alive(link.w, 1u));
    for (var k = 0u; k < NEAR; k++) {
      let slot = i * NEAR + k;
      var touch = touches[slot];
      if (touch.other == NONE) { break; }
      let q = pieces[touch.other];
      let v = apart(p, q);
      let reach = r + radius(q);
      let j = i32(touch.other);
      let l2 = dot(v, v);
      var stick = 0.0;
      if (soil(p) || soil(q)) {
        let own = fixtures[i].tough.x;
        let others = fixtures[touch.other].tough.x;
        stick = select(select(others, own, soil(p)), 0.5 * (own + others), soil(p) && soil(q)) * min(d, side_of(q));
        // While the ground settles, all that touches takes hold.
        if (city.breaking == 0.0) { touch.glue = select(0.0, 1.0, l2 < reach * reach); stick = 0.0; }
      }
      if ((l2 >= reach * reach && touch.glue == 0.0) || any(alive & (link == vec4i(j)))) {
        if (touch.slide != 0.0 || touch.roll != 0.0 || touches[slot].glue != touch.glue) { touches[slot] = Touch(touch.other, 0.0, 0.0, touch.glue); }
        continue;
      }
      let L = max(sqrt(l2), 1e-6);
      // Hard knocks grind some of it to dust.
      let knock = -dot(q.vel - p.vel, v) / L;
      if (knock > 3.0 && (!soil(p) || at.y > city.gas.w - 1.0)) { dust_add(at, 0.05 * d * d * (knock - 3.0) * DUSTY[kind(p)]); }
      let felt = feel(p, r, min(m, mass(q)), v / L, reach - L, q.vel - p.vel, q.spin, radius(q),
        min(stiff(i, p), stiff(touch.other, q)), touch, city.friction, min(d, side_of(q)), stick);
      sum += vec3f(felt.force, felt.turn);
      touches[slot].slide = felt.slide;
      touches[slot].roll = felt.roll;
      if (soil(p) || soil(q)) { touches[slot].glue = select(touch.glue, felt.glue, city.breaking > 0.0); }
    }
    if (city.ball.w > 0.0) {
      let c = cos(p.angle);
      let s = sin(p.angle);
      var sides = array(vec2f(c, s), vec2f(-s, c), vec2f(-c, -s), vec2f(s, -c));
      var push = vec2f(0.0);
      for (var k = 0u; k < 4u; k++) {
        if (!alive[k] && (k < 3u || at.y > 0.6 * d)) { push -= load(at + r * sides[k], sides[k], p.vel, whole(p) == 0u) * 2.0 * r * sides[k]; }
      }
      if (whole(p) == 0u) { push += m * blown_along(at, p.vel, 2.0 * r, m); }
      sum += vec3f(push * air_pace(), 0.0);
      if (whole(p) == 0u && COVER[kind(p)] == 0.0) { sum += vec3f(m * blown_off(at, p.vel), 0.0); }
    }
  }
  let body_slot = (NEAR + 1u) * city.count + BODIES + i;
  var alone = true;
  for (var b = 0u; b < u32(city.bodies); b++) {
    let body = pieces[city.count + b];
    let wide = body_radius(body);
    let v = apart(p, body);
    if (wide == 0.0 || dot(v, v) >= (r + wide) * (r + wide)) { continue; }
    alone = false;
    let was = touches[body_slot];
    let L = max(length(v), 1e-6);
    let n = v / L;
    let knock = -dot(body.vel - p.vel, n);
    if (knock > 2.0) { dust_add(at, 0.05 * d * d * knock * DUSTY[kind(p)]); }
    let felt = feel(p, r, m, n, r + wide - L, body.vel - p.vel, body.spin, wide, STIFF[kind(p)], was, city.friction, d, 0.0);
    sum += vec3f(felt.force, felt.turn);
    touches[body_slot].slide = felt.slide;
    touches[body_slot].roll = felt.roll;
    // The body feels the opposite, on its own lever.
    let back = vec3i(round(vec3f(-felt.force, dot(felt.force, vec2f(-n.y, n.x)) * (r + wide) - felt.turn) * PUSH_UNITS));
    atomicAdd(&tally[PUSHED + 3u * b], bitcast<u32>(back.x));
    atomicAdd(&tally[PUSHED + 3u * b + 1u], bitcast<u32>(back.y));
    atomicAdd(&tally[PUSHED + 3u * b + 2u], bitcast<u32>(back.z));
  }
  if (alone && city.bodies > 0.0 && touches[body_slot].slide != 0.0) {
    touches[body_slot].slide = 0.0;
    touches[body_slot].roll = 0.0;
  }
  let floor_slot = NEAR * city.count + i;
  // Nothing moves farther than this in a slice, so what lies higher has no grip on the ground to let go of.
  let low = at.y < r + 2.0;
  var rock = vec4f(0.0);
  if (low) { rock = rock_at(at.x); }
  let sunk = at.y - rock.w < r;
  let footed = sunk && link.w >= 0 && bond_alive(link.w, 1u) && (pieces[max(link.w, 0)].info & FIXED) != 0u;
  if (sunk && !footed) {
    let was = touches[floor_slot];
    let felt = feel(p, r, m, vec2f(0.0, -1.0), r - at.y + rock.w, rock.xy + vec2f(ground_speed(), 0.0) - p.vel, 0.0, 0.0, stiff(i, p), was, 1.5 * city.friction, d, 0.0);
    sum += vec3f(felt.force, felt.turn);
    touches[floor_slot].slide = felt.slide;
    touches[floor_slot].roll = felt.roll;
  } else if (low && touches[floor_slot].slide != 0.0) {
    touches[floor_slot].slide = 0.0;
    touches[floor_slot].roll = 0.0;
  }
  forces[2u * city.count + i] = vec4f(sum, 0.0);
}

fn crane_tip() -> vec2f { return CRANE + vec2f(city.street.w, 0.0); }
/** What the ground and other bodies do to a heavy body. */
fn gather_body(i: u32) {
  let b = pieces[i];
  let r = body_radius(b);
  if (r == 0.0) { return; }
  var sum = vec3f(0.0);
  for (var j = city.count; j < city.count + BODIES; j++) {
    let q = pieces[j];
    let v = apart(b, q);
    let reach = r + body_radius(q);
    // What lies under the sling does not touch the stone in it.
    let slung = bitcast<f32>(b.info) < 0.0 || bitcast<f32>(q.info) < 0.0;
    if (j == i || reach == r || slung || dot(v, v) >= reach * reach) { continue; }
    let L = max(length(v), 1e-6);
    let felt = feel(b, r, body_mass(min(r, body_radius(q))), v / L, reach - L, q.vel - b.vel, q.spin, body_radius(q), 1.0, Touch(0u, 0.0, 0.0, 0.0), city.friction, r, 0.0);
    sum += vec3f(felt.force, felt.turn);
  }
  let slot = NEAR * city.count + i;
  let y = place(b).y;
  if (y < r) {
    let felt = feel(b, r, body_mass(r), vec2f(0.0, -1.0), r - y, vec2f(ground_speed(), 0.0) - b.vel, 0.0, 0.0, 1.0, touches[slot], 1.5 * city.friction, r, 0.0);
    sum += vec3f(felt.force, felt.turn);
    touches[slot].slide = felt.slide;
    touches[slot].roll = felt.roll;
  } else {
    touches[slot].slide = 0.0;
    touches[slot].roll = 0.0;
  }
  forces[2u * city.count + i] = vec4f(sum, 0.0);
}

/** A heavy body: the iron ball on its chain, which only pulls, or a stone in its sling or free. */
fn move_body(i: u32) {
  let slot = PUSHED + 3u * (i - city.count);
  let given = vec3f(vec3i(bitcast<i32>(atomicExchange(&tally[slot], 0u)), bitcast<i32>(atomicExchange(&tally[slot + 1u], 0u)), bitcast<i32>(atomicExchange(&tally[slot + 2u], 0u)))) / PUSH_UNITS;
  if (city.breaking == 0.0 || i >= city.count + u32(city.bodies)) { return; }
  var b = pieces[i];
  let chained = city.ball.z > 0.0;
  let held = city.hand.z > 0.0 && i == city.count + u32(city.hand.w);
  if (i == city.count + u32(city.hand.w)) {
    // Below 0 while the sling has it.
    let slung = !chained && (held || bitcast<f32>(b.info) < 0.0);
    b.info = bitcast<u32>(select(city.ball.x, -city.ball.x, slung));
  }
  let r = body_radius(b);
  if (r == 0.0) { return; }
  let m = body_mass(r);
  let push = given + forces[2u * city.count + i].xyz;
  var pull = push.xy / m - vec2f(0.0, city.gravity);
  if (city.ball.w > 0.0) {
    for (var k = 0; k < 8; k++) {
      let side = vec2f(cos(f32(k) * 0.7853982), sin(f32(k) * 0.7853982));
      pull -= load(place(b) + r * side, side, b.vel, true) * 0.7853982 * r / m * side * air_pace();
    }
    pull += blown_along(place(b), b.vel, 2.0 * r, m) * air_pace();
  }
  if (held) {
    // Quick through the air, gentle where it arrives, and too weak to push a wall in.
    let way = city.hand.xy - place(b);
    let want = way * min(select(20.0, 6.0, chained), 30.0 / max(length(way), 1e-6));
    let grip = (want - b.vel) * 40.0 + vec2f(0.0, city.gravity);
    pull += grip * min(1.0, select(300.0, 25.0, any(push.xy != vec2f(0.0))) / max(length(grip), 1e-6));
  } else if (bitcast<f32>(b.info) < 0.0) {
    // The sling draws it to its middle and lets go of it there (`throwPath` in model/city-block.ts).
    let way = city.hand.xy - place(b);
    pull += SLING_PULL * way;
    if ((dot(b.vel, way) < 0.0 && length(way) < SLING_FREE) || i != city.count + u32(city.hand.w)) { b.info = bitcast<u32>(r); }
  }
  b.vel += pull * city.dt;
  if (chained) {
    let out = (vec2f(metre(b)) - crane_tip()) + b.off;
    let far = length(out);
    if (far >= CHAIN) { b.vel -= max(0.0, dot(b.vel, out)) / (far * far) * out; }
  } else {
    b.spin += push.z / (0.5 * m * r * r) * city.dt;
    b.angle += b.spin * city.dt;
  }
  b.off += b.vel * city.dt;
  if (chained) {
    let next = (vec2f(metre(b)) - crane_tip()) + b.off;
    let over = length(next);
    if (over > CHAIN) { b.off -= next * (1.0 - CHAIN / over); }
  }
  let step = round(b.off);
  b.off -= step;
  let at = metre(b) + vec2i(step);
  b.metre = (at.x & 0xffff) | (at.y << 16u);
  pieces[i] = b;
}

@compute @workgroup_size(64)
fn city_move(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32) {
  let i = 64u * listed(group.x) + local;
  if (i >= city.count) {
    if (i < city.count + BODIES) { move_body(i); }
    return;
  }
  var p = pieces[i];
  if ((p.info & FIXED) != 0u && !soil(p) && city.breaking > 0.0 && (p.vel.x != 0.0 || ground_speed() != 0.0)) {
    // The footing goes with the ground.
    p.vel.x = ground_speed();
    p.off.x += p.vel.x * city.dt;
    pieces[i] = p;
  }
  if ((p.info & FIXED) != 0u && soil(p) && city.breaking > 0.0) {
    // The held edges of the soil go with the rock.
    let home = fixtures[i].home;
    let rock = rock_at(home.x);
    if (any(rock != vec4f(0.0)) || any(p.vel != vec2f(0.0))) {
      p.vel = rock.xy;
      p.off = home - vec2f(metre(p)) + rock.zw;
      pieces[i] = p;
    }
  }
  if ((p.info & (FIXED | GONE)) != 0u || sleeps(i)) { return; }
  let d = side_of(p);
  let m = select(mass(p), city.gas.x, gas(i));
  var f = forces[2u * city.count + i];
  if (city.gas.z >= 0.0) {
    let at = pushed_at(i);
    f += vec4f(vec2f(vec2i(bitcast<i32>(atomicExchange(&bins[at], 0u)), bitcast<i32>(atomicExchange(&bins[at + 1u], 0u)))) / PUSH_UNITS, 0.0, 0.0);
    if (gas(i)) {
      // It cools as it leaks out, and thins to dust in the open.
      f.y += m * city.gravity;
      p.vel *= 1.0 - 0.5 * city.dt;
      if (city.time - city.gas.z > GAS_LIFE || place(p).y > city.gas.w + 2.5) { pieces[i].info |= GONE; return; }
    }
  }
  let keep = 1.0 - city.drag * city.dt;
  let was = p.vel;
  p.vel = (p.vel + (f.xy / m - vec2f(0.0, city.gravity)) * city.dt) * keep;
  // What stops it within a moment is a landing, and what it loses is heard, once however many pieces it lands on.
  let lost = dot(was, was) - dot(p.vel, p.vel);
  if (lost > LANDS * length(was) * city.dt && dot(was, was) > 4.0 && city.breaking > 0.0 && !gas(i)) {
    atomicAdd(&tally[heard_at(place(p).x, kind(p)) + 1u], u32(0.5 * m * lost * LANDED_UNITS));
  }
  // A square that turns in its own plane.
  p.spin = (p.spin + f.z / (m * d * d / 6.0) * city.dt) * keep;
  p.angle += p.spin * city.dt;
  p.off += p.vel * city.dt;
  if ((bitcast<u32>(dot(p.vel, p.vel)) & 0x7fffffffu) > RUNAWAY) { atomicStore(&tally[0], 1u); }
  let step = round(p.off);
  if (any(step != vec2f(0.0))) {
    p.off -= step;
    let at = metre(p) + vec2i(step);
    p.metre = (at.x & 0xffff) | (at.y << 16u);
    // Out of the bins to the side: it does not come back.
    if (at.x < -30 || at.x > i32(city.street.x) + 30 || at.y > 300) { p.info |= GONE; p.vel = vec2f(0.0); }
  }
  pieces[i] = p;
}

fn bins_of() -> vec2i { return vec2i(city.bins.yz); }
fn bin(p: vec2f) -> vec2i { return clamp(vec2i(floor((p + vec2f(32.0, 1.0)) / city.bins.x)), vec2i(0), bins_of() - 1); }

@compute @workgroup_size(256)
fn city_empty(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < u32(bins_of().x * bins_of().y)) { atomicStore(&bins[id.x], NONE); }
}

// Counts what holds each piece, then chains those that can touch something into their bins.
@compute @workgroup_size(64)
fn city_bin(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= city.count) { return; }
  var p = pieces[i];
  if (sleeps(i)) {
    if ((p.info & (FIXED | GONE)) == 0u) {
      if (roused(p)) { wake(i); }
      else if (any(vec3f(p.vel, p.spin) != vec3f(0.0))) { pieces[i].vel = vec2f(0.0); pieces[i].spin = 0.0; }
    }
  } else {
    let link = fixtures[i].links;
    let held = u32(bond_alive(i32(i), 0u)) + u32(bond_alive(i32(i), 1u)) + u32(bond_alive(link.z, 0u)) + u32(bond_alive(link.w, 1u));
    p.info = (p.info & ~0x70u) | (held << 4u);
    pieces[i].info = p.info;
  }
  // Loose soil leans on the soil that is held at the far edges.
  if (whole(p) < 4u && (p.info & GONE) == 0u && !gas(i) && ((p.info & FIXED) == 0u || soil(p))) {
    let c = bin(place(p));
    atomicStore(&bins[u32(bins_of().x * bins_of().y) + i], atomicExchange(&bins[c.y * bins_of().x + c.x], i));
  }
}

@compute @workgroup_size(64)
fn city_list(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= city.count) { return; }
  let p = pieces[i];
  if (whole(p) >= 4u || (p.info & (FIXED | GONE)) != 0u || sleeps(i)) { return; }
  var old: array<Touch, NEAR>;
  for (var k = 0u; k < NEAR; k++) { old[k] = touches[i * NEAR + k]; if (old[k].other == NONE) { break; } }
  let r = radius(p);
  let c = bin(place(p));
  var filled = 0u;
  for (var y = max(c.y - 1, 0); y <= min(c.y + 1, bins_of().y - 1); y++) {
    for (var x = max(c.x - 1, 0); x <= min(c.x + 1, bins_of().x - 1); x++) {
      var j = atomicLoad(&bins[y * bins_of().x + x]);
      for (var guard = 0u; j != NONE && guard < 64u && filled < NEAR; guard++) {
        if (j != i) {
          let q = pieces[j];
          let v = apart(p, q);
          let reach = r + radius(q) + 0.3 * city.side;
          if (dot(v, v) < reach * reach) {
            // Before they touch, so that a sleeper has looked for its own neighbours by then.
            stay_with(j, i);
            var made = Touch(j, 0.0, 0.0, 0.0);
            for (var k = 0u; k < NEAR; k++) {
              if (old[k].other == NONE) { break; }
              if (old[k].other == j) { made = old[k]; }
            }
            touches[i * NEAR + filled] = made;
            filled++;
          }
        }
        j = atomicLoad(&bins[u32(bins_of().x * bins_of().y) + j]);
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
    wake(id.x);
    dust_add(at, 8.0 * city.side * city.side * DUSTY[kind(p)]);
  }
}

/** Whether it is part of a post of a frame: no wider than half a metre, as built. */
fn post(i: u32) -> bool {
  let own = kind(pieces[i]);
  if (own > 1u) { return false; }
  var wide = city.side;
  for (var side = 0u; side < 3u; side += 2u) {
    var next = fixtures[i].links[side];
    while (wide < 0.6 && next >= 0 && kind(pieces[next]) == own) {
      wide += city.side;
      next = fixtures[next].links[side];
    }
  }
  return wide < 0.6;
}
/** Sets a charge off in the ground: what it touches goes, and hot gas is there instead. */
@compute @workgroup_size(64)
fn city_fire(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= city.count) { return; }
  if (gas(i)) {
    let k = f32(i - u32(city.bins.w));
    let turn = 2.4 * k;
    let at = city.knock.xy + 0.9 * CHAMBER * sqrt((k + 0.5) / (f32(city.count) - city.bins.w)) * vec2f(cos(turn), sin(turn));
    let metres = vec2i(round(at));
    let way = 7.77 * k;
    pieces[i] = Piece(at - vec2f(metres), GAS_SPEED * vec2f(cos(way), sin(way)), 0.0, 0.0, (metres.x & 0xffff) | (metres.y << 16u), SOIL);
    for (var n = 0u; n < NEAR; n++) { touches[i * NEAR + n].other = NONE; }
  } else if ((pieces[i].info & FIXED) == 0u && distance(place(pieces[i]), city.knock.xy) < CHAMBER) {
    pieces[i].info |= GONE;
  }
}

// Once a frame: what the air sees of the pieces, how much of a cell they fill and how they move, and what still stands.
@compute @workgroup_size(64)
fn city_stir(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= city.count) { return; }
  let p = pieces[id.x];
  if ((p.info & (GONE | FIXED)) != 0u) { return; }
  let at = place(p);
  if (gas(id.x)) {
    if (at.y > city.gas.w - 1.0) { dust_add(at, 0.02); }
    return;
  }
  let own = fixtures[id.x];
  if (city.street.y > 0.0) {
    // Behind the forces, where it was when it last went that far.
    let mark = 3u * city.count + BODIES + id.x;
    let was = forces[mark];
    if (was.w == 0.0 || distance(at, was.xy) > STILL) {
      forces[mark] = vec4f(at, 0.0, 1.0);
      // The first mark is only where it stood.
      if (was.w > 0.0) { wake(id.x); }
    }
  }
  let stands = all(abs(at - own.home) < vec2f(2.0, 1.0));
  if (stands && !soil(p)) { atomicAdd(&tally[1u + u32(own.cell.z)], 1u); }
  let r = radius(p);
  let share = min(1.0, 4.0 * r * r / (STIR_CELL * STIR_CELL)) * 1024.0;
  let c = vec2i(floor((at - vec2f(DUST_LEFT, 0.0)) / STIR_CELL));
  if (all(c >= vec2i(0)) && all(c < stir_cells())) {
    let slot = STIRRED * (c.y * stir_cells().x + c.x);
    atomicAdd(&stirred[slot], i32(share));
    atomicAdd(&stirred[slot + 1], i32(share * p.vel.x));
    atomicAdd(&stirred[slot + 2], i32(share * p.vel.y));
    // Fire goes past glass, which gives way at once, and round a post.
    if (kind(p) != 2u && !post(id.x)) { atomicAdd(&stirred[slot + 6], i32(share)); }
    if (!stands && !soil(p)) {
      atomicAdd(&stirred[slot + 4], i32(share));
      if (kind(p) == 3u) { atomicAdd(&stirred[slot + 5], i32(share)); }
    }
  }
}
