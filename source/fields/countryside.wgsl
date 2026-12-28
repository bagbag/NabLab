// Open country in true proportions, for pictures whose scale is known: farmland that runs back to the
// horizon, houses and trees. Lengths are metres, heights are above the ground. What stands says which colour it has and
// which way it faces; the picture lights it.

// Noise from whole numbers: a hash of fractions may round otherwise on the two sides of a cell, which shows as a hard edge.
fn country_hash(p: vec2f) -> f32 {
  let at = vec2u(vec2i(floor(2.0 * p)));
  var h = (at.x * 0x9e3779b1u) ^ (at.y * 0x85ebca77u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 12u)) * 0x297a2d39u;
  return f32((h ^ (h >> 15u)) >> 8u) / 16777216.0;
}
fn country_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(country_hash(i), country_hash(i + vec2f(1.0, 0.0)), u.x),
    mix(country_hash(i + vec2f(0.0, 1.0)), country_hash(i + vec2f(1.0, 1.0)), u.x), u.y,
  );
}
fn country_octaves(p: vec2f) -> f32 {
  return 0.53 * country_noise(p) + 0.27 * country_noise(2.03 * p + 7.1) + 0.13 * country_noise(4.1 * p + 3.7) +
    0.07 * country_noise(8.3 * p + 1.9);
}

fn country_box(at: vec2f, half_: vec2f) -> f32 {
  let d = abs(at) - half_;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}
fn country_cover(distance_: f32, dot_: f32) -> f32 {
  return 1.0 - smoothstep(-dot_, dot_, distance_);
}

struct Stand {
  colour: vec3f,
  lean: vec2f, // to the right and up; what is left of 1 faces the eye
  glass: f32, // how much of the pixel is a window
  cover: f32,
}
fn stand_over(under: Stand, colour: vec3f, lean: vec2f, glass: f32, cover: f32) -> Stand {
  return Stand(mix(under.colour, colour, cover), mix(under.lean, lean, cover), mix(under.glass, glass, cover), max(under.cover, cover));
}
fn stand_none() -> Stand { return Stand(vec3f(0.0), vec2f(0.0), 0.0, 0.0); }
// How much light comes from `sun` (to the right, up, towards the eye) onto something that leans so.
fn stand_lit(lean: vec2f, sun: vec3f) -> f32 {
  return max(0.0, dot(vec3f(lean, sqrt(max(0.0, 1.0 - dot(lean, lean)))), sun));
}

// Fields between hedges: `at` is a place on the plain, `soft` how many metres a pixel takes across it and into it.
fn country_fields(at: vec2f, soft: vec2f) -> vec3f {
  let bent = at + 26.0 * vec2f(country_noise(at / 210.0), country_noise(at / 190.0 + 7.0));
  let turned = vec2f(0.82 * bent.x + 0.572 * bent.y, 0.82 * bent.y - 0.572 * bent.x);
  let row = floor(turned.y / 150.0);
  let size = vec2f(230.0 + 90.0 * country_hash(vec2f(row, 5.0)), 150.0);
  let lot = vec2f(floor(turned.x / size.x), row);
  let inside_ = turned - lot * size;
  let kind = country_hash(lot + 3.0);
  var colour = vec3f(0.115, 0.165, 0.042);
  if (kind < 0.30) { colour = vec3f(0.43, 0.315, 0.115); }
  else if (kind < 0.46) { colour = vec3f(0.33, 0.265, 0.12); }
  else if (kind < 0.60) { colour = vec3f(0.155, 0.105, 0.066); }
  else if (kind < 0.80) { colour = vec3f(0.155, 0.205, 0.062); }
  colour *= 0.78 + 0.44 * country_noise(at / vec2f(23.0, 31.0)) * (0.7 + 0.6 * country_noise(at / 5.3 + 3.0));
  // The tramlines of a tractor, as far as a pixel can still show them.
  let along = select(inside_.x, inside_.y, country_hash(lot + 11.0) > 0.5);
  let wide = select(soft.x, soft.y, country_hash(lot + 11.0) > 0.5) + 0.3 * soft.x;
  let line = abs(fract(along / 18.0) - 0.5) * 18.0;
  colour *= 1.0 - 0.3 * (1.0 - smoothstep(0.35, 0.8 + wide, line)) * (1.0 - smoothstep(1.5, 7.0, wide)) * step(kind, 0.8);
  let edge = min(min(inside_.x, size.x - inside_.x) - 0.3 * soft.x, min(inside_.y, size.y - inside_.y) - 0.3 * soft.y);
  return mix(colour, vec3f(0.045, 0.066, 0.024), 0.85 * (1.0 - smoothstep(0.5, 3.5 + 0.4 * soft.y, edge)));
}

// Trees in a row, `high` metres at most: how far a place is below their tops.
fn country_wood(at: vec2f, high: f32, seed: f32) -> f32 {
  let tall = high * (0.42 + 0.75 * country_noise(vec2f(at.x / (1.9 * high), seed)));
  let crown = abs(fract(at.x / (0.62 * high) + 0.35 * country_noise(vec2f(at.x / high, seed + 4.0))) - 0.5);
  return tall * (1.0 - 1.1 * crown * crown) + 0.09 * high * (country_octaves(at / (0.11 * high) + seed) - 0.5) - at.y;
}

// A broad-leaved tree by itself. `at` is from its foot.
fn country_tree(at: vec2f, high: f32, seed: f32, dot_: f32) -> Stand {
  let half_ = 0.37 * high;
  var tree = stand_none();
  if (abs(at.x) > 1.25 * half_ || at.y > 1.1 * high || at.y < -1.0) {
    return tree;
  }
  let foot = 0.022 * high * (1.0 + 1.4 * exp(-at.y / (0.035 * high)));
  let bough = min(abs(at.x) - foot, abs(at.x - 0.24 * (at.y - 0.2 * high)) - 0.011 * high);
  tree = stand_over(tree, vec3f(0.085, 0.066, 0.05), vec2f(clamp(at.x / foot, -0.9, 0.9), 0.0), 0.0,
    country_cover(max(bough, at.y - 0.6 * high), dot_) * smoothstep(-dot_, dot_, at.y));
  let mid = (at - vec2f(0.0, 0.6 * high)) / vec2f(half_, 0.4 * high);
  let clump = country_octaves(at / (0.15 * high) + seed);
  let leaf = country_octaves(at / (0.032 * high) + seed);
  let depth = 1.0 - dot(mid, mid) * (1.0 - 0.18 * mid.y) + 1.15 * (clump - 0.5) + 0.42 * (leaf - 0.5);
  if (depth > -0.4) {
    let above = country_octaves((at + vec2f(-0.045, 0.05) * high) / (0.15 * high) + seed);
    let fine = country_octaves((at + vec2f(-0.012, 0.014) * high) / (0.032 * high) + seed);
    let lean = 0.55 * mid + vec2f(-1.5, 1.6) * (clump - above) + vec2f(-0.75, 0.8) * (leaf - fine);
    let own = mix(vec3f(0.05, 0.078, 0.022), vec3f(0.125, 0.155, 0.04), clamp(0.2 + 1.2 * (leaf - 0.3) + 0.35 * mid.y, 0.0, 1.0));
    tree = stand_over(tree, own * (0.45 + 0.55 * smoothstep(0.0, 0.5, depth + 0.35 * mid.y)), clamp(lean, vec2f(-0.85), vec2f(0.85)), 0.0,
      smoothstep(-0.03 - 1.4 * dot_ / half_, 0.03 + 1.4 * dot_ / half_, depth));
  }
  return tree;
}

// A country house from its garden: walls of 3 or 5.4 m, by `kind` how wide, which walls and roof, and whether its gable faces
// the eye. One looks at it from a little to the right, which shows `side` metres of the wall there. `at` is from the middle of
// its foot.
struct House { half_: f32, wall: f32, ridge: f32, gable: f32, side: f32 }
fn country_house_size(kind: vec3f) -> House {
  let gable = step(0.68, kind.z);
  let half_ = mix(mix(4.6, 7.2, kind.x), mix(3.7, 4.7, kind.x), gable);
  let wall = select(3.0, 5.4, kind.y > 0.35);
  return House(half_, wall, wall + mix(3.9, 0.95 * half_, gable), gable, mix(1.5, 2.6, kind.y));
}
fn country_house(place: vec2f, kind: vec3f, dot_: f32) -> Stand {
  let size = country_house_size(kind);
  let at = vec2f(place.x + 0.5 * size.side, place.y);
  var house = stand_none();
  if (abs(place.x) > size.half_ + size.side + 1.0 || at.y > size.ridge + 1.8) {
    return house;
  }
  let fine = 1.0 - smoothstep(0.04, 0.2, dot_);
  let grain = country_octaves(at * vec2f(0.7, 1.1) + 40.0 * kind.x);
  // Chimneys of brick, behind the ridge.
  let flue = vec2f(at.x - (0.55 - 1.1 * step(0.5, kind.x)) * size.half_ * (1.0 - 0.6 * size.gable), at.y - size.ridge - 0.1);
  house = stand_over(house, vec3f(0.24, 0.11, 0.07) * (0.7 + 0.5 * grain), vec2f(0.0), 0.0, country_cover(country_box(flue, vec2f(0.42, 1.0)), dot_));
  house = stand_over(house, vec3f(0.3, 0.27, 0.23), vec2f(0.0, 0.5), 0.0, country_cover(country_box(flue - vec2f(0.0, 1.0), vec2f(0.52, 0.09)), dot_));
  var plaster = mix(vec3f(0.62, 0.55, 0.43), vec3f(0.66, 0.62, 0.55), fract(7.3 * kind.x));
  if (fract(5.1 * kind.y) > 0.62) {
    let course = at.y / 0.24;
    let joint = max(smoothstep(0.3, 0.45, abs(fract(course) - 0.5)), smoothstep(0.4, 0.48, abs(fract(at.x / 0.5 + 0.5 * floor(course)) - 0.5)));
    plaster = mix(vec3f(0.245, 0.135, 0.095) * (0.72 + 0.56 * country_noise(at * vec2f(2.0, 4.2))), vec3f(0.33, 0.285, 0.24), 0.42 * mix(0.35, joint, fine));
  }
  let rise = (size.ridge - size.wall) / size.half_;
  let slope = (at.y - size.wall - rise * (size.half_ - abs(at.x))) / sqrt(1.0 + rise * rise);
  let front = max(abs(at.x) - size.half_, select(at.y - size.wall, slope, size.gable > 0.5));
  // The wall on the right lies in the shade. It carries a gable where the front has the eaves.
  let beyond = at.x - size.half_ - 0.5 * size.side;
  let flank = max(abs(beyond) - 0.5 * size.side, at.y - size.wall - (1.0 - size.gable) * (size.ridge - size.wall) * (1.0 - 2.0 * abs(beyond) / size.side));
  house = stand_over(house, plaster * vec3f(1.05, 0.95, 0.82) * (0.62 + 0.3 * grain), vec2f(0.94, 0.0), 0.0, country_cover(flank, dot_));
  // The eaves shade the wall below them, and rain has washed its foot.
  let shade = 1.0 - 0.42 * exp(-max(0.0, select(size.wall - at.y, -slope, size.gable > 0.5)) / 0.55);
  house = stand_over(house, plaster * (0.8 + 0.4 * grain) * shade * (0.82 + 0.18 * smoothstep(0.1, 1.2, at.y)), vec2f(0.0), 0.0,
    country_cover(front, dot_));
  // Windows 1.1 by 1.35 m in every storey, with white frames and sills, and a door.
  let bay = floor(at.x / 2.45 + 0.5);
  let storey = clamp(floor(at.y / 2.6), 0.0, 1.0);
  let pane = vec2f(at.x - 2.45 * bay, at.y - 1.55 - 2.6 * storey);
  let door = bay == 0.0 && storey == 0.0;
  let there = abs(2.45 * bay) < size.half_ - 0.9 && 2.6 * storey + 2.4 < size.wall + size.gable * rise * (size.half_ - abs(2.45 * bay) - 0.7);
  if (there && front < 0.0) {
    if (door) {
      let leaf = country_box(vec2f(at.x, at.y - 1.05), vec2f(0.5, 1.05));
      house = stand_over(house, vec3f(0.5), vec2f(0.0), 0.0, country_cover(leaf - 0.11, dot_));
      house = stand_over(house, mix(vec3f(0.06, 0.10, 0.085), vec3f(0.17, 0.07, 0.035), step(0.5, kind.x)) * (0.75 + 0.4 * step(0.1, abs(at.x))), vec2f(0.0), 0.0, country_cover(leaf, dot_));
      house = stand_over(house, vec3f(0.3), vec2f(0.0), 1.0, country_cover(country_box(vec2f(at.x, at.y - 1.72), vec2f(0.3, 0.2)), dot_));
    } else {
      let hole = country_box(pane, vec2f(0.55, 0.68));
      if (kind.y > 0.55) {
        // Shutters stand open beside it.
        house = stand_over(house, vec3f(0.075, 0.12, 0.1) * (0.8 + 0.4 * step(0.5, fract(pane.y / 0.12))), vec2f(0.0), 0.0,
          country_cover(country_box(vec2f(abs(pane.x) - 0.86, pane.y), vec2f(0.27, 0.7)), dot_));
      }
      house = stand_over(house, vec3f(0.62), vec2f(0.0), 0.0, country_cover(hole - 0.09, dot_));
      let bars = min(abs(pane.x), abs(pane.y - 0.2)) - 0.03;
      house = stand_over(house, vec3f(0.3), vec2f(0.0), 1.0, country_cover(max(hole, -bars), dot_));
      house = stand_over(house, vec3f(0.6, 0.57, 0.52), vec2f(0.0, 0.7), 0.0, country_cover(country_box(pane - vec2f(0.0, -0.8), vec2f(0.68, 0.05)), dot_));
    }
  }
  // Clay tiles or slates, 0.33 m a course.
  let tile = mix(vec3f(0.215, 0.098, 0.062), mix(vec3f(0.095, 0.1, 0.115), vec3f(0.17, 0.10, 0.07), step(0.8, kind.y)), step(0.45, fract(3.7 * kind.y + kind.x)));
  let up = at.y - size.wall;
  let courses = 1.0 - 0.32 * fine * smoothstep(0.55, 0.95, fract(up / 0.26));
  let tiles = tile * (0.66 + 0.68 * country_noise(vec2f(at.x / 0.33 + 0.5 * floor(up / 0.26), floor(up / 0.26)))) * (0.62 + 0.76 * grain) * courses;
  if (size.gable > 0.5) {
    // The far slope of the roof runs back from the edge of this one.
    let back = at.x - size.side;
    let behind = (at.y - size.wall - rise * (size.half_ + 0.4 - abs(back))) / sqrt(1.0 + rise * rise);
    let far_ = max(max(behind - 0.12, size.wall - 0.5 - at.y), max(-slope, -at.x));
    house = stand_over(house, tiles * 0.8, vec2f(0.72, 0.6), 0.0, country_cover(far_, dot_));
    let verge = max(abs(slope - 0.06) - 0.17, max(abs(at.x) - size.half_ - 0.45, size.wall - 0.55 - at.y));
    house = stand_over(house, tiles, vec2f(sign(at.x) * 0.55, 0.7), 0.0, country_cover(verge, dot_));
  } else {
    // It leans back, so its ridge lies further to the right.
    let shift = at.x - 0.5 * size.side * clamp(up / (size.ridge - size.wall), -0.1, 1.0);
    let roof = max(max(-up - 0.18, at.y - size.ridge), abs(shift) - size.half_ - 0.35);
    house = stand_over(house, tiles, vec2f(0.0, 0.62), 0.0, country_cover(roof, dot_));
    house = stand_over(house, tile * 1.25, vec2f(0.0, 0.85), 0.0, country_cover(country_box(vec2f(shift, at.y - size.ridge), vec2f(size.half_ + 0.35, 0.12)), dot_));
    house = stand_over(house, vec3f(0.16), vec2f(0.0, 0.3), 0.0, country_cover(country_box(vec2f(at.x, up + 0.2), vec2f(size.half_ + 0.35, 0.08)), dot_));
    let verge = length(vec2f(shift - size.half_ - 0.3, max(max(-up, at.y - size.ridge), 0.0))) - 0.16;
    house = stand_over(house, vec3f(0.42, 0.39, 0.34), vec2f(0.6, 0.2), 0.0, country_cover(verge, dot_));
  }
  house.cover *= smoothstep(-dot_, dot_, at.y);
  return house;
}
