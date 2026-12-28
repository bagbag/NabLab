// The town and the radar's tower, drawn over the land and far too large. Houses come from model/rain-storm.ts, the front ones
// first; what the hail has done to each is counted by storm-hail.wgsl. After rain.wgsl,
// storm-view.wgsl and storm-house.wgsl.
// What each has been through: seconds of hail, seconds of it on an open house, and 1 while it falls.
@group(0) @binding(8) var<storage, read> houses: array<House>;
@group(0) @binding(9) var<storage, read> struck: array<vec4f>;

struct Seen { c: vec3f, a: f32 }
fn wall_colour(k: f32) -> vec3f {
  if (k < 0.5) { return vec3f(0.47, 0.45, 0.41); }
  if (k < 1.5) { return vec3f(0.52, 0.51, 0.49); }
  if (k < 2.5) { return vec3f(0.36, 0.34, 0.32); }
  if (k < 3.5) { return vec3f(0.43, 0.39, 0.33); }
  return vec3f(0.35, 0.37, 0.40);
}
fn roof_colour(k: f32) -> vec3f {
  if (k < 0.5) { return vec3f(0.17, 0.098, 0.074); }
  if (k < 1.5) { return vec3f(0.13, 0.105, 0.092); }
  if (k < 2.5) { return vec3f(0.095, 0.108, 0.128); }
  return vec3f(0.115, 0.122, 0.126);
}
fn sun_and_sky(c: vec3f, sun: f32, up: f32) -> vec3f { return c * (SKYLIGHT * (1.0 + 0.5 * up) + SUNLIGHT * sun); }

fn town_seen(at: vec2f) -> Seen {
  let flat = flat_at(at);
  let right = view.town.y - flat.y;
  let near = flat.x - view.town.x;
  if (abs(right) > 13.0 || near > 9.0 || near < -19.0) { return Seen(vec3f(0.0), 0.0); }
  let steep = view.size.z / view.place.w;
  for (var i = 0u; i < arrayLength(&houses); i++) {
    let house = houses[i];
    let wide = house.place.z;
    let tall = house.place.w;
    let u = (right - house.place.x) / HOUSE_UNIT / wide + 0.5;
    let up = (house.place.y - near) * steep / HOUSE_UNIT;
    if (u < -0.15 || u > 1.15 || up < -0.1 || up > tall + 6.0) { continue; }
    let kind = house.look.x;
    let own = house.look.y;
    let hurt = smoothstep(0.2, 1.0, struck[i].y);
    let ice = smoothstep(0.5, 6.0, struck[i].x);
    let shut = house_shut(house, view.town.z);
    if (kind == TREE) {
      let q = vec2f((u - 0.5) * wide, up - 0.62 * tall) / vec2f(0.5 * wide, 0.42 * tall);
      let bumps = 0.16 * sin(9.0 * atan2(q.x, q.y) + 20.0 * own);
      let r = length(q) + bumps * 0.5;
      if (r < 1.0) {
        let sun = clamp(0.55 * q.x + 0.75 * q.y, 0.0, 1.0);
        return Seen(sun_and_sky(mix(vec3f(0.045, 0.092, 0.040), vec3f(0.095, 0.120, 0.040), own), 0.35 * sun, q.y), 1.0);
      }
      if (abs(u - 0.5) * wide < 0.09 && up > 0.0 && up < 0.5 * tall) { return Seen(vec3f(0.035, 0.028, 0.026), 1.0); }
      continue;
    }
    let wall = wall_colour(house.look.z);
    let roof = roof_colour(house.look.w);
    let deep = select(1.7, 2.4, kind == BARN || kind == GLASSHOUSE) * steep;
    if (kind == GLASSHOUSE) {
      // Glass on a frame, lit from within. Its panes go first.
      let top = tall + 0.55 * deep;
      if (u > 0.0 && u < 1.0 && up > 0.0 && up < top) {
        let cell = vec2f(u * floor(wide / 0.42), up / 0.42);
        let f = fract(cell);
        let bar = max(step(0.86, f.x), step(0.86, f.y));
        let one = rain_part(rain_hash(i, u32(cell.x), u32(cell.y), 6u));
        let gone = step(one, 0.85 * hurt);
        let inside = mix(vec3f(0.20, 0.27, 0.20), vec3f(0.33, 0.36, 0.27), 0.5 + 0.5 * sin(7.0 * cell.x + 3.0 * own)) * (0.55 + 0.45 * (1.0 - up / top));
        let mats = vec3f(0.16, 0.18, 0.17);
        return Seen(mix(mix(mix(inside, mats, shut), vec3f(0.018, 0.026, 0.034), gone), vec3f(0.40, 0.40, 0.40), bar * 0.75), 1.0);
      }
      continue;
    }
    var peak = tall;
    if (kind == GABLE) { peak = tall + (1.0 - abs(2.0 * u - 1.0)) * 0.55 * wide; }
    if (u > 0.0 && u < 1.0 && up > 0.0 && up < peak) {
      var c = sun_and_sky(wall, 0.0, 0.0) * 1.25 * (0.72 + 0.28 * u);
      let columns = max(1.0, floor(wide / select(0.72, 0.56, kind == FLATS)));
      let each = select(0.86, 0.68, kind == FLATS);
      let w = vec2f(u * columns, (up - 0.22) / each);
      let cell = floor(w);
      let f = fract(w);
      let h = rain_hash(i, u32(cell.x) + 5u, u32(i32(cell.y) + 5), 4u);
      if (kind == CHURCH) {
        let door = length(vec2f((u - 0.5) * wide * 1.6, max(up - 0.75, 0.0)));
        c = mix(c, vec3f(0.07, 0.055, 0.05), 1.0 - smoothstep(0.36, 0.42, door));
      } else if (kind == BARN) {
        let door = max(abs(u - 0.5) * wide / 0.62, up / 1.05);
        c *= 0.86 + 0.14 * step(0.5, fract(u * wide * 2.6));
        c = mix(c, mix(vec3f(0.20, 0.21, 0.22), vec3f(0.08, 0.08, 0.085), shut), 1.0 - smoothstep(0.94, 1.0, door));
      } else if (cell.y >= 0.0 && (cell.y + 0.92) * each < tall - 0.1) {
        let pane = smoothstep(0.22, 0.27, f.x) * (1.0 - smoothstep(0.73, 0.78, f.x)) * smoothstep(0.14, 0.2, f.y) * (1.0 - smoothstep(0.72, 0.78, f.y));
        let lamp = mix(vec3f(1.15, 0.68, 0.30), vec3f(1.10, 0.86, 0.56), rain_part(rain_next(h))) * (0.65 + 0.45 * rain_part(h));
        let home = rain_part(rain_next(h + 3u)) > 0.62;
        var glass = select(vec3f(0.030, 0.045, 0.080), lamp, home);
        // Shutters let a line of light out; a broken pane is dark with a rest of glass in it.
        glass = mix(glass, mix(vec3f(0.085, 0.120, 0.165), lamp * 0.7, step(0.70, fract(f.y * 4.0)) * select(0.0, 1.0, home)), shut * (1.0 - hurt));
        glass = mix(glass, mix(vec3f(0.010, 0.013, 0.020), vec3f(0.30, 0.36, 0.44), step(0.74, fract(f.x * 3.1 + f.y * 2.3 + own))), hurt);
        c = mix(c, glass, pane);
      }
      // Lamps in the street light its foot.
      c += vec3f(0.13, 0.080, 0.040) * exp(-up / 0.5) * (1.0 - 0.6 * shut) * (1.0 - hurt);
      // Without its lights a house stands dark.
      c *= 1.0 - 0.5 * hurt;
      return Seen(c, 1.0);
    }
    let above = up - tall;
    let white = vec3f(0.62, 0.70, 0.80);
    if (kind == CHURCH) {
      let spire = 1.0 - abs(u - 0.5) * 2.0;
      if (above > 0.0 && above < 4.2 * spire) {
        return Seen(sun_and_sky(roof, 1.1 * smoothstep(0.52, 0.66, u), 0.0), 1.0);
      }
      continue;
    }
    if (kind == FLATS) {
      if (above > 0.0 && above < deep && u > 0.0 && u < 1.0) {
        let rim = smoothstep(0.0, 0.13, above) * smoothstep(0.0, 0.09, min(u, 1.0 - u) * wide) * (1.0 - smoothstep(deep - 0.13, deep, above));
        return Seen(sun_and_sky(mix(mix(vec3f(0.30), vec3f(0.16, 0.165, 0.18), rim), white, 0.8 * ice), 0.12, 1.0), 1.0);
      }
      continue;
    }
    if (kind == GABLE) {
      // One looks at its end wall; the two slopes run back from it.
      let back = up - peak;
      if (back > 0.0 && back < deep && u > -0.04 && u < 1.04) {
        return Seen(sun_and_sky(mix(roof, white, 0.8 * ice), select(0.02, 0.62, u > 0.5), 0.6), 1.0);
      }
      continue;
    }
    // Eaves in front, the roof rises to its ridge.
    let ridge = 0.42 + 0.62 * deep;
    let side = (min(u, 1.0 - u) + 0.07) * wide;
    let hip = select(2.4, 40.0, kind == BARN);
    if (above > 0.0 && above < ridge && above < side * hip) {
      let rim = max(smoothstep(ridge - 0.13, ridge - 0.05, above), select(0.0, 0.7, u > 0.5 && above > side * hip - 0.32));
      return Seen(sun_and_sky(mix(roof, white, 0.8 * ice) * (0.94 + 0.06 * sin(above * 30.0)), 0.05 + 0.75 * rim, 0.5), 1.0);
    }
  }
  return Seen(vec3f(0.0), 0.0);
}

// Hail that comes down on the houses it now hits: once it is there it is no secret any more.
fn hail_seen(at: vec2f) -> f32 {
  let k = view.place.z;
  let q = at / k;
  let town = (at - pixel_of(vec3f(view.town.xy, 0.0))) / k;
  if (abs(town.x) > 16.0 || town.y > 8.0 || town.y < -16.0) { return 0.0; }
  var here = 0.0;
  for (var i = 0u; i < arrayLength(&houses); i++) {
    if (struck[i].z == 0.0) { continue; }
    let place = houses[i].place;
    let d = (town - vec2f(place.x, place.y * SIN - 2.6)) / vec2f(2.4, 4.0);
    here = max(here, 1.0 - dot(d, d));
  }
  if (here <= 0.0) { return 0.0; }
  let falls = rain_noise(vec2f(5.5 * q.x + 1.4 * q.y, 1.5 * q.y - 22.0 * view.more.z), 57u);
  return here * smoothstep(0.70, 0.86, falls);
}

const RADOME = 5.6;
// A lattice tower with a white dome; the antenna turns inside.
fn radar_seen(at: vec2f) -> Seen {
  let k = view.place.z;
  let q = vec2f(at.x - view.place.x, view.place.y - at.y) / k;
  let y = q.y;
  if (abs(q.x) > 1.8 || y < -0.4 || y > 7.0) { return Seen(vec3f(0.0), 0.0); }
  let ball = vec2f(q.x, y - RADOME * COS) / 1.45;
  let r = dot(ball, ball);
  if (r < 1.0) {
    let n = vec3f(ball.x, ball.y, sqrt(1.0 - r));
    let seams = min(abs(fract(atan2(n.x, n.z) * 1.6) - 0.5), abs(fract(n.y * 2.3 + 0.25) - 0.5));
    var c = vec3f(0.80, 0.82, 0.86) * (SKYLIGHT * (1.0 + 0.6 * n.y) + SUNLIGHT * 0.75 * max(dot(n, vec3f(0.836, 0.543, 0.063)), 0.0));
    c *= 0.86 + 0.14 * smoothstep(0.0, 0.05, seams);
    c += vec3f(0.05, 0.20, 0.32) * (0.3 + 0.7 * n.z) * view.bolt.z;
    return Seen(c, smoothstep(1.0, 1.0 - 3.0 / (1.45 * k), r));
  }
  let top = RADOME * COS - 1.2;
  if (y < top && y > 0.0) {
    let h = y / top;
    let half = mix(1.15, 0.72, h);
    let part = fract(h * 4.0);
    let brace = min(abs(q.x / half - (2.0 * part - 1.0)), abs(q.x / half + (2.0 * part - 1.0))) * half * 0.7;
    let bar = min(part, 1.0 - part) * top / 4.0;
    if (abs(q.x) < half + 0.12 && min(min(abs(abs(q.x) - half) - 0.09, brace - 0.05), bar - 0.06) < 0.0) {
      return Seen(select(vec3f(0.24, 0.23, 0.25), vec3f(1.1, 0.66, 0.40), q.x > half - 0.05), 1.0);
    }
    if (abs(q.x) < 0.28) { return Seen(vec3f(0.12, 0.125, 0.15), 1.0); }
  }
  if (y >= top && y < top + 0.28 && abs(q.x) < 1.15) { return Seen(vec3f(0.26, 0.25, 0.27), 1.0); }
  return Seen(vec3f(0.0), 0.0);
}
