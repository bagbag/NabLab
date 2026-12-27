// What else the street can show in place of its own colours (`skinViews` in looks.ts): the forces in the pieces as light
// through a loaded plastic model between crossed filters, how they move from where they were built, warmth, and what a charge does to
// the air. Part of field-city.wgsl, whose pieces and light it shares.
const OWN = 0u;
const FORCES = 1u;
const MOVEMENT = 2u;
const HEAT = 3u;
const SCHLIEREN = 4u;
const DUST = 6u;
/** All that stands before the light of a schlieren picture. */
const SILHOUETTE = vec4f(0.004, 0.004, 0.004, 1.0);
fn shows() -> u32 { return u32(view.look.x); }

/** Per joint what the pieces feel of it, as the solver left it (`city_bonds` in fields/city.wgsl). */
@group(0) @binding(10) var<storage, read> forces: array<vec4f>;
/** Per piece how far it is above the evening's air: 1 is a fire. */
@group(0) @binding(11) var<storage, read> warmth: array<f32>;

/** Stress in m²/s² that sets how fast the colours go round: the first round takes about 930, the second 2800. */
const FRINGE = 700.0;

fn at_piece(p: Piece) -> vec2f { return vec2f(vec2i((p.metre << 16u) >> 16u, p.metre >> 16u)) + p.off; }
fn turned(v: vec2f, angle: f32) -> vec2f { return vec2f(cos(angle) * v.x - sin(angle) * v.y, sin(angle) * v.x + cos(angle) * v.y); }

/** The neighbour on a side, or -1 once the joint is gone. `up` picks the axis, `ahead` the right and upper side. */
fn joined(i: i32, up: bool, ahead: bool) -> i32 {
  if (i < 0) { return -1; }
  let links = fixtures[i].links;
  let next = select(select(links.z, links.x, ahead), select(links.w, links.y, ahead), up);
  if (next < 0) { return -1; }
  let bond = 2 * select(next, i, ahead) + select(0, 1, up);
  return select(-1, next, bonds[bond].alive > 0.0);
}

/** Stress across, along and in shear at a corner of a piece, from the pull, push and bending of its joints there. */
fn stress_at(i: i32, q: vec2f) -> vec3f {
  let d = view.side;
  let angle = pieces[i].angle;
  var sum = vec3f(0.0);
  var shears = 0.0;
  let x = joined(i, false, q.x > 0.0);
  if (x >= 0) {
    let f = forces[2 * select(x, i, q.x > 0.0)];
    let own = turned(f.xy, -angle) / d;
    sum += vec3f(own.x + 3.0 * (f.w - f.z) / (d * d) * q.y, 0.0, own.y);
    shears += 1.0;
  }
  let y = joined(i, true, q.y > 0.0);
  if (y >= 0) {
    let f = forces[2 * select(y, i, q.y > 0.0) + 1];
    let own = turned(f.xy, -angle) / d;
    sum += vec3f(0.0, own.y - 3.0 * (f.w - f.z) / (d * d) * q.x, own.x);
    shears += 1.0;
  }
  sum.z /= max(shears, 1.0);
  return sum;
}

/** How much a small way from home is drawn larger: 20 times at first, and nearly truly once it is far. With a power above
 * 1.6 the drawn way would shrink for a while as the true one grows. */
fn larger(way: f32, small: f32) -> f32 { return 1.0 + 19.0 / (1.0 + pow(way / small, 1.5)); }
fn from_home(i: i32) -> vec2f { return at_piece(pieces[i]) - fixtures[i].home - vec2f(view.ground, 0.0); }
/** How far a place in a piece is drawn from where it is, once its way from home is enlarged. */
fn enlarged(i: i32, local: vec2f) -> vec2f {
  let way = from_home(i);
  let angle = pieces[i].angle;
  return way * (larger(length(way), 0.07) - 1.0) + turned(local, angle * larger(abs(angle), 0.02)) - turned(local, angle);
}

struct Told { shift: vec2f, stress: vec3f, tone: f32, }
/** What a view needs of a piece's corner `q`: the mean of the pieces that still hold together there, so that no seam shows. */
fn told(i: i32, q: vec2f) -> Told {
  var out: Told;
  let mode = shows();
  if (mode == OWN) { return out; }
  let x = joined(i, false, q.x > 0.0);
  let y = joined(i, true, q.y > 0.0);
  let far = select(joined(y, false, q.x > 0.0), joined(x, true, q.y > 0.0), x >= 0);
  var near = array(i, x, y, far);
  var side = array(q, vec2f(-q.x, q.y), vec2f(q.x, -q.y), -q);
  let kind = pieces[i].info & 7u;
  var all = 0.0;
  var alike = 0.0;
  for (var k = 0; k < 4; k++) {
    let j = near[k];
    if (j < 0) { continue; }
    all += 1.0;
    if (mode == MOVEMENT) {
      let way = from_home(j);
      out.shift += enlarged(j, 0.5 * view.side * side[k]);
      // Out from where it was built, or back.
      out.tone += dot(way, pieces[j].vel - vec2f(view.look.y, 0.0)) / (length(way) + 0.004);
    } else if (mode == HEAT) {
      out.tone += warmth[j];
    } else if ((pieces[j].info & 7u) == kind) {
      out.stress += stress_at(j, side[k]);
      alike += 1.0;
    }
  }
  out.shift /= all;
  out.tone /= all;
  out.stress /= max(alike, 1.0);
  return out;
}

/** How often the colours (fields/fringes.wgsl) have gone round at a stress. */
fn rounds_of(stress: vec3f) -> f32 { return rounds_at(length(vec2f(stress.x - stress.y, 2.0 * stress.z)) / FRINGE); }
fn grey(c: vec3f) -> f32 { return dot(c, vec3f(0.3, 0.55, 0.15)); }
/** From blue, coming back, over grey at rest to orange, going out. */
fn moving(speed: f32) -> vec3f {
  let share = speed / (abs(speed) + 0.6);
  return mix(vec3f(0.50, 0.52, 0.55), select(vec3f(0.10, 0.62, 1.0), vec3f(1.0, 0.50, 0.10), share > 0.0), pow(abs(share), 0.7));
}
fn palette(warm: f32) -> vec3f {
  let at = clamp(warm, 0.0, 1.0) * (THERMAL_STEPS - 1.0);
  let k = u32(min(at, THERMAL_STEPS - 2.0));
  return mix(THERMAL[k], THERMAL[k + 1u], at - f32(k));
}
/** A piece's colour in the view that is on: `c` is its own, `rounds` and `step` as in `fringes`, `tone` from `told`. */
fn piece_seen(c: vec3f, kind: u32, lit: f32, rounds: f32, step: f32, tone: f32) -> vec3f {
  switch (shows()) {
    case FORCES: {
      // Glass bears almost nothing: it stays a dark pane.
      return vec3f(0.10, 0.12, 0.15) + 0.22 * grey(c) + fringes(rounds, step) * select(0.85, 0.3, kind == 2u);
    }
    case MOVEMENT: { return moving(tone) * select(0.70 + 0.95 * grey(c), 0.30 + 0.6 * grey(c), kind == 2u); }
    // Dim, so that the dust stands out, and yet there while there is none.
    case DUST: { return vec3f(0.07, 0.08, 0.10) + vec3f(0.20, 0.22, 0.25) * grey(c); }
    case HEAT: {
      // Concrete, steel, glass that mirrors the cold sky, brick, thin panels, stone and grain.
      var rest = array(0.20, 0.17, 0.10, 0.23, 0.19, 0.21, 0.24);
      return palette(rest[kind] + 0.10 * (grey(c) - 0.4) + 0.10 * lit + 0.75 * sqrt(max(tone, 0.0)));
    }
    default: { return c; }
  }
}
/** Soil and rock keep their own colours in every view but the dust, where they are dimmer than the houses. */
fn buried_seen(c: vec3f) -> vec3f { return select(c, vec3f(0.035, 0.04, 0.05) + vec3f(0.17, 0.18, 0.20) * grey(c), shows() == DUST); }
struct Built { @builtin(position) at: vec4f, @location(0) local: vec2f, @location(1) @interpolate(flat) trim: vec3f, }
/** A shadow of a piece where it was built, behind the enlarged movement, trimmed as the piece is. */
@vertex fn built_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Built {
  let info = pieces[i].info;
  // Soil on shaking rock is drawn where it is, so it has no shadow.
  let shaken = (info & 7u) == SOIL && view.faults[0].z > 0.0;
  if ((info & 8u) != 0u || shaken) { return Built(vec4f(2.0, 2.0, 0.0, 1.0), vec2f(0.0), vec3f(0.0)); }
  let q = vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
  return Built(placed(fixtures[i].home + vec2f(view.ground, 0.0) + 0.516 * view.side * q), 0.5 * q,
    select(fixtures[i].pane.xyz, vec3f(0.0), (info & 7u) == 2u));
}
@fragment fn built_fragment(in: Built) -> @location(0) vec4f {
  if (dot(in.local, in.trim.xy) > in.trim.z) { discard; }
  return vec4f(light_of(vec3f(0.12, 0.14, 0.18)), 1.0);
}
/** Anything else of the street in the view that is on, which leaves it dim or shows its warmth. */
fn else_seen(c: vec3f, warm: f32) -> vec3f {
  switch (shows()) {
    case OWN: { return c; }
    case HEAT: { return palette(warm); }
    default: { return vec3f(0.16, 0.18, 0.22) * min(1.6 * grey(c), 1.2); }
  }
}
/** The air as a camera with a knife edge sees it, as in Blast wave (`air_knife` in field-air.wgsl). */
fn knife_edge(world: vec2f, pixel: vec2f) -> vec4f {
  if (world.y < 0.0 || (world.y < view.street && (world.x < view.gas.z || world.x > view.gas.w))) { return SILHOUETTE; }
  let uv = (world - vec2f(DUST_LEFT, -AIR_GROUND * DUST_CELL)) / (DUST_CELL * vec2f(dust_cells()));
  let across = dot(textureSampleLevel(blast, smooth_clamp, uv, 0.0).xy, vec2f(-0.86, 0.5));
  let tone = 0.55 + 0.45 * across / (0.018 + abs(across));
  let grain = 0.03 * (hash(vec3f(floor(pixel), 1.0)) - 0.5);
  let corner = pixel / view.raster - 0.5;
  return vec4f(vec3f(pow(max(tone + grain, 0.0), 2.2) * (0.62 - 0.55 * dot(corner, corner))), 1.0);
}
/** Warmth of the air at a place, from a charge's fire down to its last smoke. */
fn air_warmth(world: vec2f) -> f32 {
  let heat = textureSampleLevel(air, smooth_clamp, (world - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(dust_cells())), 0.0).z;
  return select(0.0, pow(max(heat, 0.0), 0.45), world.y > 0.0);
}
/** The sky and the street below in the view that is on. */
fn ground_seen(c: vec3f, world: vec2f) -> vec3f {
  switch (shows()) {
    case HEAT: {
      let open = select(0.13 - 0.10 * smoothstep(0.0, 45.0, world.y), 0.19 - 0.05 * smoothstep(0.0, 4.0, -world.y), world.y < 0.0);
      let warm = air_warmth(world);
      return palette(max(open + 0.12 * (grey(c) - 0.3), 0.9 * warm) + 0.1 * warm);
    }
    case OWN: { return c; }
    default: { return vec3f(0.030, 0.036, 0.055) + vec3f(0.07, 0.08, 0.10) * grey(c); }
  }
}
