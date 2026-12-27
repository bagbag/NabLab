// A house of boxes in three dimensions: joints that bend, crack and tear, pieces that lie on each other, and the push of a
// charge. Metres, seconds, and forces over concrete's density; z is up. Made by model/building.ts, run by
// runtime/building-grid.ts, which sets the constants.
struct Step {
  count: u32,
  joints: u32,
  dt: f32,
  time: f32,
  drag: f32,
  // Above 0 joints can break; below 0 what fills the frame takes its place in it without stress.
  breaking: f32,
  // How long ε of a new charge is, in metres (see `push_of`).
  reach: f32,
  // The pieces of the house; behind them come BALLS, PARKED boxes of cars, and what never moves.
  house: u32,
  // A place on the ground under the pointer, which ball is thrown there if it is no charge, counted from 1, and the way to the eye.
  aim: vec4f,
  eye: vec4f,
}
// `at` counts from `Built.home`, so that rounding stays small; at.w is the kind in its lowest three bits and above them the
// sides whose joints are gone. vel.w counts those joints, or is when a pane burst. spin.w is the share of a charge's push that gets there.
struct Piece { at: vec4f, turn: vec4f, vel: vec4f, spin: vec4f, }
// half.w is the mass; look: storey, painted side, chance, and above 0 what never moves.
struct Built { half: vec4f, look: vec4f, home: vec4f, }
// a and b: where it holds on each piece; once gone, where it was and its kind, and how fast. axis.w: stiffness along it;
// bend: about the three axes, and in w across it. section: the stress of a unit of bending about each, and its area. bent:
// what has yielded, in w along it. state: alive, worn, how well it was made, when it broke.
struct Bond { a: vec4f, b: vec4f, axis: vec4f, bend: vec4f, section: vec4f, bent: vec4f, state: vec4f, ends: vec4u, }
// The force on the first piece with its energy, and the turning of each.
struct Push { force: vec4f, one: vec4f, two: vec4f, }
// `blown`: how fast a pane that bursts is thrown, and in w whether it does. `fell`: the last hard landing, where and when, with its energy.
struct Sum { force: vec4f, turning: vec4f, blown: vec4f, fell: vec4f, hard: vec4f, }
// How far a piece has slid on another. Only the first of the two keeps it: the second has the number of that touch in slide.x,
// below 0 if there is none.
struct Touch { slide: vec3f, other: u32, }
// What a touch does: the force on the first piece, the turning of each, how deep they are in each other, and half its energy.
struct Press { force: vec3f, deep: f32, one: vec3f, stored: f32, two: vec3f, }
struct Spot { at: vec3f, next: u32, }
struct Charge { at: vec4f, when: f32, }
@group(0) @binding(0) var<uniform> now: Step;
@group(0) @binding(1) var<storage, read_write> pieces: array<Piece>;
@group(0) @binding(2) var<storage, read> built: array<Built>;
@group(0) @binding(3) var<storage, read_write> bonds: array<Bond>;
@group(0) @binding(4) var<storage, read_write> pushes: array<Push>;
// LINKS for each piece: a joint's number + 1, below 0 where the piece is its second.
@group(0) @binding(5) var<storage, read> links: array<i32>;
@group(0) @binding(6) var<storage, read_write> touches: array<Touch>;
@group(0) @binding(7) var<storage, read_write> bins: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read_write> sums: array<Sum>;
// By quarters of the ground and by kinds the joints that broke and the energy that landed, then what stands, and the fastest speed.
@group(0) @binding(9) var<storage, read_write> tally: array<atomic<u32>>;
@group(0) @binding(10) var<storage, read_write> charge: Charge;
// Where each piece in a bin is, and the next one there: most are ruled out by this alone.
@group(0) @binding(11) var<storage, read_write> spots: array<Spot>;
// How many pairs there are, then the touch of each.
@group(0) @binding(12) var<storage, read_write> pairs: array<atomic<u32>>;
@group(0) @binding(13) var<storage, read_write> presses: array<Press>;

const NEAR = 32u;
const NONE = 0xffffffffu;
const CELL = 1.65;
const BINS = vec3i(64, 64, 28);
const GRAVITY = 9.81;
// By kind: concrete, brick, glass; what is gone or not there yet; cars and what else stands in the street; a ball of steel.
const GLASS = 2u;
const SHARDS = 3u;
const STREET = 4u;
const BALL = 5u;
const PULL = array<f32, 4>(1700.0, 700.0, 160.0, 160.0);
const PUSH = array<f32, 4>(9000.0, 5000.0, 1500.0, 1500.0);
const SHEAR = array<f32, 4>(2000.0, 800.0, 200.0, 200.0);
// How far steel in concrete stretches before it tears, m.
const DUCTILE = array<f32, 4>(0.05, 0.0, 0.0, 0.0);
// Of a joint, s: only its fastest shaking.
const JOINT_EASE = 1e-4;
const FRICTION = 0.6;
// Of one touching corner over the lighter mass: stiffness 1/s², damping 1/s. A face rests on up to 16 of them.
const HARD = 20000.0;
const EASE = 12.0;
/** A ball touches at one place only, where a box has several: its push loses so many times more, and it keeps a fifth of its speed. */
const THUD = 5.0;

fn kind_of(p: Piece) -> u32 { return u32(p.at.w) & 7u; }
fn fixed(i: u32) -> bool { return built[i].look.w > 0.0; }
/** What never moves in the street. */
fn scenery(i: u32) -> bool { return i >= now.house + BALLS + PARKED; }
fn place(i: u32) -> vec3f { return built[i].home.xyz + pieces[i].at.xyz; }
fn between(i: u32, j: u32) -> vec3f { return (built[j].home.xyz - built[i].home.xyz) + (pieces[j].at.xyz - pieces[i].at.xyz); }
fn rot(q: vec4f, v: vec3f) -> vec3f { let t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
fn back(q: vec4f, v: vec3f) -> vec3f { return rot(vec4f(-q.xyz, q.w), v); }
fn mul(a: vec4f, b: vec4f) -> vec4f { return vec4f(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }

/** How a charge pushes. Brode, Numerical solutions of spherical blast waves (J. Appl. Phys. 26, 1955), in units of the air's
 * pressure and of a length ε that says how strong the charge is: his equations 16 and 17 for the front, the time his figure 8
 * gives for the push behind it (within 10 %), and a push that falls evenly to nothing and sums up to his equations 22 to 25. */
const AIR = 101325.0 / 2400.0;
const SOUND = 340.0;
fn front_of(l: f32) -> f32 {
  if (l < 0.26) { return 0.1567 / (l * l * l) + 1.0; }
  return max(0.0, 0.137 / (l * l * l) + 0.119 / (l * l) + 0.269 / l - 0.019);
}
/** At a wall that faces it: the jump conditions of a shock in air that is thrown back. */
fn thrown_back(p: f32) -> f32 { return 2.0 * p * (7.0 + 4.0 * p) / (7.0 + p); }
struct Blow { peak: f32, starts: f32, lasts: f32, }
fn blow_at(far: f32, reach: f32) -> Blow {
  let l = max(far / reach, 0.08);
  let p = front_of(l);
  return Blow(p, far / (SOUND * sqrt(1.0 + 6.0 / 7.0 * p)),
    2.0 * 0.43 / (1.0 + 0.35 * pow(p, 0.85)) * max(0.125, 0.46 * l / (l + 0.9)) * reach / SOUND);
}
/** Its mean over a step that begins `since` its front. */
fn mean_blow(since: f32, lasts: f32) -> f32 {
  let from_ = clamp(since, 0.0, lasts);
  let to = clamp(since + now.dt, 0.0, lasts);
  return ((to - from_) - (to * to - from_ * from_) / (2.0 * lasts)) / now.dt;
}

@compute @workgroup_size(64)
fn joints(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x;
  if (k >= now.joints) { return; }
  var b = bonds[k];
  if (b.state.x == 0.0) { return; }
  let A = pieces[b.ends.x];
  let B = pieces[b.ends.y];
  // The joint of a car is as good as unbreakable, whatever it is made of.
  let ka = min(kind_of(A), SHARDS);
  let kb = min(kind_of(B), SHARDS);
  if (max(kind_of(A), kind_of(B)) == SHARDS) { torn(k, b, A, B, GLASS); return; }
  // What fills the frame is built when the frame already bears its load: it starts without stress.
  if (now.breaking < 0.0 && max(ka, kb) > 0u && max(ka, kb) < SHARDS) {
    b.b = vec4f(back(B.turn, rot(A.turn, b.a.xyz) - between(b.ends.x, b.ends.y)), 0.0);
    var r = mul(B.turn, vec4f(-A.turn.xyz, A.turn.w));
    if (r.w < 0.0) { r = -r; }
    b.bent = vec4f(back(A.turn, 2.0 * r.xyz), 0.0);
    bonds[k].b = b.b;
    bonds[k].bent = b.bent;
  }
  let n = normalize(rot(A.turn, b.axis.xyz) + rot(B.turn, b.axis.xyz));
  let ra = rot(A.turn, b.a.xyz);
  let rb = rot(B.turn, b.b.xyz);
  let gap = between(b.ends.x, b.ends.y) + (rb - ra);
  var q = mul(B.turn, vec4f(-A.turn.xyz, A.turn.w));
  if (q.w < 0.0) { q = -q; }
  let bend = back(A.turn, 2.0 * q.xyz) - b.bent.xyz;
  let along = dot(gap, n) - b.bent.w;
  let aside = gap - dot(gap, n) * n;
  var N = b.axis.w * along;
  let Q = b.bend.w * aside;
  var M = b.bend.xyz * bend;
  let luck = b.state.z;
  let pull = luck * min(PULL[ka], PULL[kb]);
  let push = luck * min(PUSH[ka], PUSH[kb]);
  let slip = luck * min(SHEAR[ka], SHEAR[kb]);
  let ductile = min(DUCTILE[ka], DUCTILE[kb]);
  let area = b.section.w;
  let axis = abs(b.axis.xyz);
  let edge = dot(abs(M) * b.section.xyz, 1.0 - axis);
  if (now.breaking > 0.0 && ductile > 0.0) {
    let stress = N / area + edge;
    if (stress > pull) {
      let gone = 1.0 - pull / stress;
      if (N > 0.0) { b.bent.w += along * gone; b.state.y += along * gone; N *= 1.0 - gone; }
      b.bent = vec4f(b.bent.xyz + bend * gone * (1.0 - axis), b.bent.w);
      b.state.y += 0.5 * length(bend * (1.0 - axis)) * gone;
      M = mix(M, M * (1.0 - gone), 1.0 - axis);
    }
  }
  let axial = N / area;
  let bows = dot(abs(M) * b.section.xyz, 1.0 - axis);
  let across = length(Q) / area + dot(abs(M) * b.section.xyz, axis);
  let used = max((axial + bows) / pull, max((bows - axial) / push, across / (slip + 0.5 * max(0.0, -axial))));
  if (now.breaking > 0.0 && select(used > 1.0, b.state.y > ductile || across > 1.5 * slip || (bows - axial) > push, ductile > 0.0)) {
    torn(k, b, A, B, max(ka, kb));
    return;
  }
  if (any(b.bent != bonds[k].bent)) { bonds[k].bent = b.bent; bonds[k].state.y = b.state.y; }
  let rv = B.vel.xyz + cross(B.spin.xyz, rb) - A.vel.xyz - cross(A.spin.xyz, ra);
  let F = N * n + Q + JOINT_EASE * (b.axis.w * dot(rv, n) * n + b.bend.w * (rv - dot(rv, n) * n));
  let T = rot(A.turn, M + JOINT_EASE * b.bend.xyz * back(A.turn, B.spin.xyz - A.spin.xyz));
  let mid = 0.5 * gap;
  pushes[k] = Push(vec4f(F, 0.5 * (N * along + dot(Q, aside) + dot(M, bend))), vec4f(cross(ra + mid, F) + T, 0.0), vec4f(-cross(rb - mid, F) - T, 0.0));
}
/** What is heard of a kind at a place: by quarters of the ground, x over 0 first and then y (buildingQuarters in model/building.ts). */
fn heard_at(at: vec3f, kind: u32) -> u32 { return 2u * (KINDS * (select(0u, 1u, at.x > 0.0) + select(0u, 2u, at.y > 0.0)) + kind); }
/** A joint is gone, and is heard as the weaker of its two pieces. */
fn torn(k: u32, b: Bond, A: Piece, B: Piece, kind: u32) {
  bonds[k].state.x = 0.0;
  bonds[k].state.w = now.time;
  bonds[k].a = vec4f(place(b.ends.x) + rot(A.turn, b.a.xyz), f32(kind));
  bonds[k].b = vec4f(0.5 * (A.vel.xyz + B.vel.xyz), 0.0);
  pushes[k] = Push(vec4f(0.0), vec4f(0.0), vec4f(0.0));
  atomicAdd(&tally[heard_at(place(b.ends.x), kind)], 1u);
}

fn box(p: vec3f, h: vec3f) -> vec4f { // way out and distance
  let q = abs(p) - h; let s = select(vec3f(-1.0), vec3f(1.0), p >= vec3f(0.0));
  if (all(q <= vec3f(0.0))) {
    if (q.x >= q.y && q.x >= q.z) { return vec4f(s.x, 0.0, 0.0, q.x); }
    if (q.y >= q.z) { return vec4f(0.0, s.y, 0.0, q.y); }
    return vec4f(0.0, 0.0, s.z, q.z);
  }
  let o = max(q, vec3f(0.0)); let l = length(o); return vec4f(s*o/max(l, 1e-9), l);
}
const LOOSE = 0.98;
fn round_of(h: vec3f) -> f32 { return 0.5*min(h.x, min(h.y, h.z)); }
// 8 corners and the middles of the 12 edges
fn knob(k: u32, h: vec3f) -> vec3f {
  if (k < 8u) { return h*(vec3f(f32(k & 1u), f32((k >> 1u) & 1u), f32((k >> 2u) & 1u))*2.0 - 1.0); }
  let e = k - 8u; let u = f32(e & 1u)*2.0 - 1.0; let v = f32((e >> 1u) & 1u)*2.0 - 1.0;
  switch (e >> 2u) { case 0u: { return h*vec3f(0.0, u, v); } case 1u: { return h*vec3f(u, 0.0, v); } default: { return h*vec3f(u, v, 0.0); } }
}
fn axes(q: vec4f) -> mat3x3f { return mat3x3f(rot(q, vec3f(1.0, 0.0, 0.0)), rot(q, vec3f(0.0, 1.0, 0.0)), rot(q, vec3f(0.0, 0.0, 1.0))); }
// How far apart two boxes with the axes A and B are along the faces of both; below 0 none of the six ways parts them.
fn apart(v: vec3f, A: mat3x3f, ha: vec3f, B: mat3x3f, hb: vec3f) -> f32 {
  let R = transpose(A)*B; let r = mat3x3f(abs(R[0]), abs(R[1]), abs(R[2]));
  let a = abs(v*A) - ha - r*hb; let b = abs(v*B) - hb - ha*r;
  return max(max(a.x, max(a.y, a.z)), max(b.x, max(b.y, b.z)));
}
// Turning about the push is held by friction on the lever of a corner, rolling by crushed edges on a shorter one, m.
fn held(spin: vec3f, n: vec3f, push: f32, grip: f32) -> vec3f {
  let twist = dot(spin, n); let roll = spin - twist*n; let l = length(roll);
  return -clamp(grip*0.25*twist, -0.18*push, 0.18*push)*n - roll*min(grip*0.1, 0.05*push/max(l, 1e-6));
}
struct Cross { n: vec3f, over: f32, at: vec3f, part: f32, }
// Two edges that cross: neither has a corner in the other. n away from the other, `at` from the middle of a, `faces` how
// deep the boxes lie in each other by their faces.
fn crossing(v: vec3f, A: mat3x3f, ha: vec3f, B: mat3x3f, hb: vec3f, faces: f32) -> Cross {
  var best = Cross(vec3f(0.0), faces, vec3f(0.0), 0.0);
  var ea = 0u; var eb = 0u; var found = false;
  for (var i = 0u; i < 3u; i++) { for (var j = 0u; j < 3u; j++) {
    var n = cross(A[i], B[j]); let l = length(n); if (l < 0.1) { continue; } n /= l; if (dot(n, v) > 0.0) { n = -n; }
    let over = dot(abs(n*A), ha) + dot(abs(n*B), hb) + dot(n, v);
    if (over <= 0.0) { return Cross(vec3f(0.0), 0.0, vec3f(0.0), 0.0); }
    if (over < best.over) { best.over = over; best.n = n; ea = i; eb = j; found = true; }
  } }
  if (!found) { return Cross(vec3f(0.0), 0.0, vec3f(0.0), 0.0); }
  var pa = -sign(best.n*A)*ha; pa[ea] = 0.0; var pb = sign(best.n*B)*hb; pb[eb] = 0.0;
  let a = A*pa; let b = v + B*pb; let u = A[ea]; let w = B[eb]; let c = dot(u, w); let d = b - a;
  let s = clamp((dot(d, u) - c*dot(d, w))/(1.0 - c*c), -ha[ea], ha[ea]); let t = clamp((c*dot(d, u) - dot(d, w))/(1.0 - c*c), -hb[eb], hb[eb]);
  // It grows from nothing as the edges, not a face, become the shortest way out.
  best.part = smoothstep(0.0, 0.5, 1.0 - best.over/faces);
  best.at = 0.5*(a + u*s + b + w*t); return best;
}

/** Each two pieces that touch, once: what one gets, the other gets the other way round. */
@compute @workgroup_size(64)
fn press(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= atomicLoad(&pairs[0])) { return; }
  let slot = atomicLoad(&pairs[id.x + 1u]); let i = slot/NEAR; let t = touches[slot];
  let p = pieces[i]; let own = built[i]; let m = own.half.w; let ball = kind_of(p) == BALL;
  let h = own.half.xyz*LOOSE; let r = round_of(h); let ih = h - r; let A = axes(p.turn);
  let o = pieces[t.other]; let O = built[t.other]; let oh = O.half.xyz*LOOSE; let v = between(i, t.other);
  let far = length(own.half.xyz) + length(O.half.xyz);
  let other_ball = kind_of(o) == BALL; let balls = ball || other_ball;
  var push = vec3f(0.0); var turn = vec3f(0.0); var spot = vec3f(0.0); var weight = 0.0; var deep = 0.0; var stored = 0.0;
  // Most listed pieces are near and do not touch: the boxes' faces tell, before the forty corners are asked.
  let B = axes(o.turn);
  var faces = 1.0; if (!balls && dot(v, v) <= far*far) { faces = -apart(v, A, h, B, oh); }
  let lm = min(m, O.half.w); let hard = HARD*lm; let ease = EASE*lm;
  if (dot(v, v) <= far*far && faces > 0.0) {
    let or = round_of(oh); let oih = oh - or;
    if (balls) {
      var n = -normalize(v); var over = h.x + oh.x - length(v); var at = -n*(h.x - 0.5*over);
      if (!other_ball) { let s = box(back(o.turn, -v), oh); n = rot(o.turn, s.xyz); over = h.x - s.w; at = -n*(h.x - 0.5*over); }
      if (!ball) { let s = box(back(p.turn, v), h); n = -rot(p.turn, s.xyz); over = oh.x - s.w; at = v + n*(oh.x - 0.5*over); }
      if (over > 0.0) {
        let rv = p.vel.xyz + cross(p.spin.xyz, at) - o.vel.xyz - cross(o.spin.xyz, at - v);
        let f = max(0.0, 4.0*(hard*over - THUD*ease*dot(rv, n)));
        push = f*n; turn = cross(at, push); weight = f + 1e-6; spot = weight*at; deep = over; stored = hard*over*over;
      }
    }
    // Each one's corners as the other sees them.
    let mine = transpose(B)*A; let there = v*B; let its = transpose(mine); let here = v*A;
    for (var c = 0u; c < 40u && !balls; c++) {
      var at: vec3f; var n: vec3f; var over: f32; // n away from the other
      if (c < 20u) {
        let w = knob(c, ih); let s = box(mine*w - there, oh); over = r - s.w; if (over <= 0.0) { continue; }
        n = B*s.xyz; at = A*w - n*(r - 0.5*over);
      } else {
        let w = knob(c - 20u, oih); let s = box(its*w + here, h); over = or - s.w; if (over <= 0.0) { continue; }
        n = -(A*s.xyz); at = v + B*w + n*(or - 0.5*over);
      }
      let rv = p.vel.xyz + cross(p.spin.xyz, at) - o.vel.xyz - cross(o.spin.xyz, at - v);
      let f = max(0.0, hard*over - ease*dot(rv, n));
      push += f*n; turn += cross(at, f*n); spot += (f + 1e-6)*at; weight += f + 1e-6; deep = max(deep, over); stored += 0.25*hard*over*over;
    }
    var x = Cross(vec3f(0.0), 0.0, vec3f(0.0), 0.0); if (!balls) { x = crossing(v, A, h, B, oh, faces); }
    if (x.over > 0.0) {
      let rv = p.vel.xyz + cross(p.spin.xyz, x.at) - o.vel.xyz - cross(o.spin.xyz, x.at - v);
      let f = x.part*max(0.0, 4.0*(hard*x.over - ease*dot(rv, x.n)));
      push += f*x.n; turn += cross(x.at, f*x.n); spot += (f + 1e-6)*x.at; weight += f + 1e-6; deep = max(deep, x.over); stored += x.part*hard*x.over*x.over;
    }
  }
  if (weight == 0.0) {
    if (any(t.slide != vec3f(0.0))) { touches[slot].slide = vec3f(0.0); }
    presses[slot] = Press(vec3f(0.0), 0.0, vec3f(0.0), 0.0, vec3f(0.0));
    return;
  }
  let N = length(push); let n = push/max(N, 1e-9); let at = spot/weight;
  let rv = p.vel.xyz + cross(p.spin.xyz, at) - o.vel.xyz - cross(o.spin.xyz, at - v);
  let vt = rv - dot(rv, n)*n;
  var slide = t.slide + vt*now.dt; slide -= dot(slide, n)*n;
  let kt = 2.0*hard; let grip = 5.0*ease; let most = FRICTION*N;
  let s = length(slide)*kt; if (s > most) { slide *= most/s; }
  var ft = -kt*slide - grip*vt; let fl = length(ft); if (fl > most) { ft *= most/fl; }
  let force = push + ft; let one = turn + cross(at, ft) + held(p.spin.xyz - o.spin.xyz, n, N, grip);
  touches[slot].slide = slide;
  presses[slot] = Press(force, deep, one, stored, cross(v, force) - one);
}

@compute @workgroup_size(64)
fn gather(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= now.count) { return; }
  let p = pieces[i];
  if (kind_of(p) == SHARDS || scenery(i)) { return; }
  let own = built[i]; let m = own.half.w; let ball = kind_of(p) == BALL;
  var F = vec3f(0.0); var T = vec3f(0.0); var deep = 0.0; var stored = 0.0;
  // What a joint that is gone does is nothing.
  for (var k = 0u; k < LINKS; k++) {
    let l = links[i*LINKS + k]; if (l == 0) { break; }
    let b = u32(abs(l) - 1);
    if (l > 0) { F += pushes[b].force.xyz; T += pushes[b].one.xyz; } else { F -= pushes[b].force.xyz; T += pushes[b].two.xyz; }
  }
  for (var k = 0u; k < NEAR; k++) {
    let t = touches[i*NEAR + k]; if (t.other == NONE) { break; }
    if (i < t.other) { let a = presses[i*NEAR + k]; F += a.force; T += a.one; deep = max(deep, a.deep); stored += a.stored; }
    else if (t.slide.x >= 0.0) { let a = presses[u32(t.slide.x)]; F -= a.force; T += a.two; deep = max(deep, a.deep); stored += a.stored; }
  }
  let h = own.half.xyz*LOOSE; let r = round_of(h); let ih = h - r;
  // The ground.
  let high = own.home.z + p.at.z;
  let slot = now.count*NEAR + i;
  if (high < length(h) && !fixed(i)) {
    let hard = 3.0*HARD*m; let ease = 3.0*EASE*m; let low = select(r, h.x, ball);
    var push = 0.0; var turn = vec3f(0.0); var spot = vec3f(0.0); var weight = 0.0; var n_ = 0.0;
    for (var c = 0u; c < select(8u, 1u, ball); c++) {
      let at = select(rot(p.turn, knob(c, ih)), vec3f(0.0), ball) - vec3f(0.0, 0.0, low); let over = -(high + at.z); if (over <= 0.0) { continue; }
      let rv = p.vel.z + cross(p.spin.xyz, at).z; let f = max(0.0, hard*over - select(1.0, THUD, ball)*ease*rv);
      push += f; turn += cross(at, vec3f(0.0, 0.0, f)); spot += (f + 1e-6)*at; weight += f + 1e-6; n_ += 1.0; deep = max(deep, over); stored += 0.5*hard*over*over;
    }
    if (n_ > 0.0) {
      let at = spot/weight; let rv = p.vel.xyz + cross(p.spin.xyz, at); let vt = vec3f(rv.xy, 0.0);
      var slide = touches[slot].slide + vt*now.dt; slide.z = 0.0; let most = 0.8*push; let s = length(slide)*hard; if (s > most) { slide *= most/s; }
      var ft = -hard*slide - ease*vt; let fl = length(ft); if (fl > most) { ft *= most/fl; }
      F += vec3f(0.0, 0.0, push) + ft; T += turn + cross(at, ft) + held(p.spin.xyz, vec3f(0.0, 0.0, 1.0), push, 2.0*ease);
      touches[slot].slide = slide;
    } else if (any(touches[slot].slide != vec3f(0.0))) { touches[slot].slide = vec3f(0.0); }
  }
  // The charge presses on what faces it, as far as it is not sheltered.
  var blown = vec4f(0.0);
  if (charge.at.w > 0.0) {
    let way = place(i) - charge.at.xyz;
    let far = max(length(way), 0.5);
    let blow = blow_at(far, charge.at.w);
    let since = now.time - charge.when - blow.starts;
    if (since > -now.dt && since < blow.lasts) {
      let peak = thrown_back(blow.peak) * p.spin.w;
      let d = way / far;
      let e = abs(back(p.turn, d));
      let H = own.half.xyz;
      F += peak * AIR * mean_blow(since, blow.lasts) * 4.0 * dot(e, vec3f(H.y * H.z, H.x * H.z, H.x * H.y)) * d;
      // A pane weighs little and goes with the air.
      if (kind_of(p) == GLASS && peak > PANE_BEARS * (0.6 + 0.8 * own.look.z)) {
        blown = vec4f(min(PANE_FASTEST, 0.5 * peak * 101325.0 * blow.lasts / PANE_WEIGHS) * d, 1.0);
      }
    }
  }
  sums[i].force = vec4f(F, deep);
  sums[i].turning = vec4f(T, stored);
  sums[i].blown = blown;
}

fn heavy(h: vec3f, m: f32) -> vec3f { let s = h * h; return m / 3.0 * vec3f(s.y + s.z, s.x + s.z, s.x + s.y); }
@compute @workgroup_size(64)
fn move_(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= now.count || fixed(i)) { return; }
  var p = pieces[i];
  let own = built[i];
  let sum = sums[i];
  if (kind_of(p) == SHARDS) { return; }
  if (sum.blown.w > 0.0) {
    p.vel = vec4f(p.vel.xyz + sum.blown.xyz, now.time);
    p.at.w = f32(SHARDS);
    pieces[i] = p;
    return;
  }
  let m = own.half.w;
  let was = p.vel.xyz;
  // Crushed edges and dust: what creeps against another piece slower than 0.2 m/s comes to rest. It only takes energy.
  let creep = select(0.0, 6.0 * max(0.0, 1.0 - 5.0 * (length(was) + 0.4 * length(p.spin.xyz))), sum.force.w > 0.0 && now.breaking > 0.0);
  let keep = 1.0 - (now.drag + creep) * now.dt;
  let I = heavy(own.half.xyz, m);
  p.vel = vec4f((was + (sum.force.xyz / m - vec3f(0.0, 0.0, GRAVITY)) * now.dt) * keep, p.vel.w);
  // What still stands whole loses its sway as a real house does; what falls keeps its speed.
  if (p.vel.w == 0.0) { p.vel = vec4f(p.vel.xy * (1.0 - SWAY_EASE * now.dt), p.vel.zw); }
  let L = rot(p.turn, I * back(p.turn, p.spin.xyz)) * keep + sum.turning.xyz * now.dt;
  let w = rot(p.turn, back(p.turn, L) / I);
  p.at = vec4f(p.at.xyz + p.vel.xyz * now.dt, p.at.w);
  p.turn = normalize(p.turn + 0.5 * now.dt * mul(vec4f(w, 0.0), p.turn));
  var s = rot(p.turn, back(p.turn, L) / I);
  let fast = length(s);
  if (fast > 80.0) { s *= 80.0 / fast; }
  p.spin = vec4f(s, p.spin.w);
  pieces[i] = p;
  if (now.breaking > 0.0 && sum.force.w > 0.0) {
    // What stops it within a moment is a landing, and what it loses is heard.
    let lost = dot(was, was) - dot(p.vel.xyz, p.vel.xyz);
    if (lost > LANDS * length(was) * now.dt && dot(was, was) > 4.0) {
      let energy = 0.5 * m * lost;
      if (i < now.house) { atomicAdd(&tally[heard_at(own.home.xyz + p.at.xyz, kind_of(p)) + 1u], u32(energy * LANDED_UNITS)); }
      if (now.time - sum.fell.w > 0.8 || energy > sum.hard.x) {
        sums[i].fell = vec4f(own.home.xyz + p.at.xyz, now.time);
        sums[i].hard = vec4f(energy, 0.0, 0.0, 0.0);
      }
    }
  }
}

fn bin(p: vec3f) -> vec3i { return clamp(vec3i(floor(p / CELL)) + vec3i(32, 32, 1), vec3i(0), BINS - 1); }
fn slot_of(c: vec3i) -> u32 { return u32((c.z * BINS.y + c.y) * BINS.x + c.x); }
const ALL = 64u * 64u * 28u;
@compute @workgroup_size(256)
fn empty_(@builtin(global_invocation_id) id: vec3u) {
  if (id.x == 0u) { atomicStore(&pairs[0], 0u); }
  if (id.x < ALL) { atomicStore(&bins[id.x], NONE); }
}
@compute @workgroup_size(64)
fn sort_(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= now.count) { return; }
  let kind = kind_of(pieces[i]);
  if (kind == SHARDS) { return; }
  var lost = 0.0;
  var open = 0u;
  for (var k = 0u; k < LINKS; k++) {
    let l = links[i * LINKS + k];
    if (l == 0) { break; }
    let b = bonds[u32(abs(l) - 1)];
    if (b.state.x == 0.0) {
      lost += 1.0;
      let a = b.axis.xyz * sign(f32(l));
      open |= 1u << (select(select(4u, 2u, abs(a.y) > 0.5), 0u, abs(a.x) > 0.5) + select(0u, 1u, a.x + a.y + a.z > 0.0));
    }
  }
  if (kind == GLASS && lost > 0.0) {
    pieces[i].at.w = f32(SHARDS);
    pieces[i].vel.w = now.time;
    return;
  }
  if (links[i * LINKS] == 0 || i >= now.house) { lost = 1.0; }
  pieces[i].vel.w = lost;
  pieces[i].at.w = f32(kind | (open << 3u));
  // What is too long for a bin is looked at by all.
  if (!fixed(i) && i < now.house) {
    let at = place(i);
    spots[i] = Spot(at, atomicExchange(&bins[slot_of(bin(at))], i));
  }
}
/** Whether two pieces can touch before the next search: no joint holds them together, and one of them lost a joint or both came
 * closer: the middle of a broken column still has all its joints. */
fn meets(i: u32, p: Piece, j: u32) -> bool {
  let o = pieces[j]; let moved = p.at.xyz - o.at.xyz; if (kind_of(o) == SHARDS || (p.vel.w + o.vel.w <= 0.0 && dot(moved, moved) < 0.01)) { return false; }
  let v = between(i, j); let far = length(built[i].half.xyz) + length(built[j].half.xyz) + 0.2; if (dot(v, v) >= far*far) { return false; }
  let soon = min(0.2, 0.01 + 10.0*now.dt*length(o.vel.xyz - p.vel.xyz) + 6.0*now.dt*(length(p.spin.xyz) + length(o.spin.xyz)));
  if (apart(v, axes(p.turn), built[i].half.xyz, axes(o.turn), built[j].half.xyz) >= soon) { return false; }
  for (var k = 0u; k < LINKS; k++) { let l = links[i*LINKS + k]; if (l == 0) { break; } let e = bonds[u32(abs(l) - 1)]; if (e.state.x > 0.0 && (e.ends.x == j || e.ends.y == j)) { return false; } }
  return true;
}
/** How far it has slid on a piece that it touched before. */
fn slid(old: ptr<function, array<Touch, NEAR>>, j: u32) -> vec3f {
  for (var k = 0u; k < NEAR; k++) { if ((*old)[k].other == NONE) { break; } if ((*old)[k].other == j) { return (*old)[k].slide; } }
  return vec3f(0.0);
}
@compute @workgroup_size(64)
fn list_(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= now.count) { return; } let p = pieces[i];
  if (kind_of(p) == SHARDS || scenery(i)) { touches[i*NEAR] = Touch(vec3f(0.0), NONE); return; }
  var old: array<Touch, NEAR>; for (var k = 0u; k < NEAR; k++) { old[k] = touches[i*NEAR + k]; if (old[k].other == NONE) { break; } }
  var filled = 0u;
  let at = place(i); let reach = length(built[i].half.xyz) + LARGEST + 0.2;
  let low = bin(at - reach); let high = bin(at + reach);
  for (var z = low.z; z <= high.z; z++) { for (var y = low.y; y <= high.y; y++) { for (var x = low.x; x <= high.x; x++) {
    var j = atomicLoad(&bins[slot_of(vec3i(x, y, z))]);
    for (var guard = 0u; j != NONE && guard < 64u && filled < NEAR; guard++) {
      let spot = spots[j]; let v = spot.at - at;
      if (dot(v, v) < reach*reach && j != i && meets(i, p, j)) { touches[i*NEAR + filled] = Touch(slid(&old, j), j); filled++; }
      j = spot.next;
    }
  } } }
  // Balls and cars are looked at by all; the rest of the street begins where the plot ends.
  let last = select(now.count, now.house + BALLS + PARKED, all(abs(at.xy) < vec2f(12.0)));
  for (var j = now.house; j < last && filled < NEAR; j++) {
    if (j != i && meets(i, p, j)) { touches[i*NEAR + filled] = Touch(slid(&old, j), j); filled++; }
  }
  if (filled < NEAR) { touches[i*NEAR + filled] = Touch(vec3f(0.0), NONE); }
}

/** Numbers the pairs, and shows the second of each where the first keeps it. */
@compute @workgroup_size(64)
fn pair_(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= now.count) { return; }
  for (var slot = i*NEAR; slot < i*NEAR + NEAR; slot++) {
    let j = touches[slot].other; if (j == NONE) { break; }
    if (i < j) { atomicStore(&pairs[atomicAdd(&pairs[0], 1u) + 1u], slot); continue; }
    var first = -1.0;
    for (var k = j*NEAR; k < j*NEAR + NEAR; k++) { let o = touches[k].other; if (o == i) { first = f32(k); } if (o == i || o == NONE) { break; } }
    touches[slot].slide.x = first;
  }
}

/** Where a ray enters a piece, as a share of the ray; 2 where it misses or begins inside. */
fn enters(i: u32, from_: vec3f, way: vec3f) -> f32 {
  let p = pieces[i];
  let o = back(p.turn, from_ - place(i));
  let d = back(p.turn, way);
  let h = built[i].half.xyz * 0.97;
  let safe = select(d, vec3f(1e-9), abs(d) < vec3f(1e-9));
  let u = (-h - o) / safe;
  let v = (h - o) / safe;
  let low = min(u, v);
  let high = max(u, v);
  let in_ = max(low.x, max(low.y, low.z));
  let out = min(high.x, min(high.y, high.z));
  return select(2.0, in_, in_ < out && in_ > 0.0);
}
/** Puts a charge under the pointer: a metre behind what the ray from the eye meets first, or on the ground. A ball is thrown at that
 * place from the eye's side, so that it gets there as a free throw does. */
@compute @workgroup_size(1)
fn aim() {
  let long = 200.0;
  var first = 1.0;
  var nearest = 1.0;
  for (var i = 0u; i < now.count; i++) {
    if (kind_of(pieces[i]) != SHARDS && !scenery(i)) { first = min(first, enters(i, now.aim.xyz + long * now.eye.xyz, -long * now.eye.xyz)); }
  }
  if (now.aim.w > 0.0) {
    // Beside the house a ball goes for whatever stands there.
    for (var i = now.house + BALLS + PARKED; i < now.count && first == 1.0; i++) { nearest = min(nearest, enters(i, now.aim.xyz + long * now.eye.xyz, -long * now.eye.xyz)); }
    first = min(first, nearest);
    let i = now.house + u32(now.aim.w) - 1u;
    let radius = built[i].half.x;
    let way = normalize(vec3f(now.eye.xy, max(0.25 * now.eye.z, 1e-3)));
    var goal = now.aim.xyz + long * (1.0 - first) * now.eye.xyz;
    goal.z = max(goal.z, radius);
    // It starts before the houses on the other side, and above the parked cars.
    let room = (vec2f(26.0) - goal.xy * sign(way.xy)) / max(abs(way.xy), vec2f(1e-3));
    let far = clamp(min(room.x, room.y), 5.0, THROWN_FROM);
    var from_ = goal + far * way;
    from_.z = max(from_.z, 2.0 + radius);
    let flies = THROWN_FOR * far / THROWN_FROM;
    let speed = (goal - from_) / flies + vec3f(0.0, 0.0, 0.5 * GRAVITY * flies);
    pieces[i] = Piece(vec4f(from_, f32(BALL)), vec4f(0.0, 0.0, 0.0, 1.0), vec4f(speed, 1.0), vec4f(0.0, 0.0, 0.0, 1.0));
    return;
  }
  let spot = now.aim.xyz + long * (1.0 - first) * now.eye.xyz - select(0.0, 1.0, first < 1.0) * now.eye.xyz;
  charge = Charge(vec4f(spot.xy, max(spot.z, 0.4), now.reach), now.time);
}
/** What stands between it and a piece keeps most of the push off. */
@compute @workgroup_size(64)
fn shelter(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= now.count) { return; }
  let way = place(i) - charge.at.xyz;
  var free = 1.0;
  for (var j = 0u; j < now.count && free > 0.02; j++) {
    if (j != i && kind_of(pieces[j]) != SHARDS && enters(j, charge.at.xyz, way) < 0.98) { free *= SHELTERED; }
  }
  pieces[i].spin.w = free;
}
/** How much of the house is still within a metre of where it was built, panes left out, and how fast the fastest piece is. */
@compute @workgroup_size(64)
fn count_(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= now.count || fixed(i) || kind_of(pieces[i]) == GLASS || kind_of(pieces[i]) == SHARDS) { return; }
  if (i < now.house && length(pieces[i].at.xyz) < 1.0) { atomicAdd(&tally[STANDS], u32(1000.0 * built[i].half.w)); }
  atomicMax(&tally[STANDS + 1u], u32(1000.0 * min(1000.0, length(pieces[i].vel.xyz))));
}

/** The grid's value: how high things stand at a node, in metres. Heights above the ground compare as their bits do. */
@group(1) @binding(0) var<storage, read_write> heights: array<atomic<u32>>;
struct Nodes { first: u32, across: u32, down: u32, size: f32, }
@group(1) @binding(1) var<uniform> nodes: Nodes;
@compute @workgroup_size(64)
fn publish(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= now.house || fixed(i) || kind_of(pieces[i]) == SHARDS) { return; }
  let at = place(i);
  let half = 0.5 * vec2f(f32(nodes.across), f32(nodes.down));
  let reach = min(built[i].half.xy, vec2f(0.45 * nodes.size));
  for (var k = 0u; k < 4u; k++) {
    let node = vec2i(floor((at.xy + reach * (vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0)) / nodes.size + half));
    if (all(node >= vec2i(0)) && node.x < i32(nodes.across) && node.y < i32(nodes.down)) {
      atomicMax(&heights[nodes.first + u32(node.y) * nodes.across + u32(node.x)], bitcast<u32>(max(at.z, 0.0)));
    }
  }
}
