// A whole city in the low sun of an evening, part of field-city.wgsl. The pieces are computed in one upright plane. The eye
// looks straight at that plane from over the roofs across the street, so what lies in it is where the view has it, and
// everything built runs back from it. Lengths are metres: the street's own to the right and up, and behind the plane.
//
// `backdrop` is what stands still, drawn once for a view: its light, and how far behind the plane it is. `plan` is what
// stands in the plane now, 8 texels a metre: its building, its place there in metres, and 64 times its kind and one plus
// how far back it runs. `flanks` is what the picture shows of the sides that run back. Colors are light, and leave through
// `eve_tone`.

@group(1) @binding(0) var backdrop: texture_2d<f32>;
@group(1) @binding(1) var plan: texture_2d<f32>;
@group(1) @binding(2) var flanks: texture_2d<f32>;

const EVE_EYE = vec3f(125.0, 22.0, -230.0);
const EVE_SUN = normalize(vec3f(-0.79, 0.29, -0.52)); // low on the left behind the eye
const EVE_SUNLIGHT = vec3f(3.25, 1.62, 0.64);
/** What the buildings of the street (`cityStreets` in model/city-block.ts) run back; 0 for what is round. */
const EVE_DEEP = array(0.0, 0.0, 0.0, 15.0, 13.0, 16.0, 16.0, 17.0, 11.0, 8.5, 13.0, 10.0, 16.0, 13.0, 10.0, 8.0);
/** The heights of their storeys where their sides are glazed, and their widths. */
const EVE_STOREY = array(0.0, 0.0, 0.0, 3.5, 0.0, 3.0, 0.0, 3.5, 0.0, 0.0, 0.0, 0.0, 3.5, 3.0, 0.0, 0.0);
const EVE_WIDE = array(4.0, 12.5, 15.0, 24.0, 5.0, 11.5, 12.5, 18.5, 7.5, 8.5, 12.5, 7.5, 16.5, 9.0, 10.5, 17.0);

fn evening() -> bool { return view.wide > 0.0 && shows() == OWN; }
/** A picture's tone: shade keeps its steps, and what is bright runs out softly under white. */
fn eve_tone(light: vec3f) -> vec3f {
  let x = 1.12 * max(light, vec3f(0.0));
  let y = x * (x + 0.012) / (x + 0.032);
  let bright = dot(y, vec3f(0.30, 0.59, 0.11));
  let pale = mix(y, vec3f(bright), 0.30 * smoothstep(1.2, 5.0, bright));
  return pale * (1.0 + pale / 14.0) / (1.0 + 0.62 * pale);
}
fn eve_sky_light(n: vec3f) -> vec3f {
  let up = 0.5 + 0.5 * n.y;
  let back = max(0.0, 0.5 + 0.5 * dot(n, normalize(vec3f(-0.6, 0.15, -0.75))));
  return vec3f(0.19, 0.245, 0.37) * (0.25 + 0.75 * up) + vec3f(0.36, 0.26, 0.22) * back * back + vec3f(0.07, 0.055, 0.04) * (1.0 - up);
}
fn eve_haze(way: vec3f) -> vec3f { return mix(vec3f(0.98, 0.55, 0.30), vec3f(0.56, 0.41, 0.44), smoothstep(-0.5, 0.45, way.x)); }
fn eve_far(color: vec3f, way: vec3f, far: f32) -> vec3f { return mix(eve_haze(way), color, exp(-max(far, 0.0) / 1000.0)); }

/** What of the sun comes over the row on the near side of the street, 75 m before the plane: light falls through its gaps. */
fn eve_over(p: vec3f) -> f32 {
  let t = (p.z + 75.0) / -EVE_SUN.z;
  if (t <= 0.0) { return 0.0; }
  let q = p.xy + t * EVE_SUN.xy;
  let soft = 0.25 + 0.007 * t;
  let k = floor(q.x / 21.0);
  var sun = 1.0;
  for (var d = -1.0; d < 2.0; d += 1.0) {
    let id = vec2f(k + d, 31.0);
    if (country_hash(id) < 0.30) { continue; }
    let left = (k + d) * 21.0 + 3.0 * country_hash(id + 5.0);
    let right = (k + d + 1.0) * 21.0 + 2.0 * country_hash(id + 9.0) - 1.0;
    var top = 49.0 + 21.0 * country_hash(id + 2.0);
    // A lift house or a chimney on some roofs.
    top += 3.0 * smoothstep(soft, -soft, abs(q.x - mix(left, right, 0.3 + 0.4 * country_hash(id + 7.0))) - 1.8);
    sun *= 1.0 - smoothstep(-soft, soft, top - q.y) * smoothstep(-soft, soft, q.x - left) * smoothstep(-soft, soft, right - q.x);
  }
  return sun;
}

/** An evening after rain: heaps of cloud, lit from behind the eye, with clear sky between and under them. */
fn eve_sky(way: vec3f) -> vec3f {
  let up = max(way.y, 0.0);
  var sky = mix(vec3f(0.33, 0.35, 0.50), vec3f(0.036, 0.078, 0.190), smoothstep(0.03, 0.46, up));
  sky = mix(sky, vec3f(0.80, 0.43, 0.37), 0.85 * exp(-up / 0.15));
  sky = mix(sky, eve_haze(way) * 1.12, exp(-up / 0.055));
  let flat_ = vec2f(-way.x, way.z) / (up + 0.11);
  var through = 1.0;
  var light = vec3f(0.0);
  let low = smoothstep(0.46, 0.05, up);
  for (var k = 0; k < 8; k++) {
    let deep = f32(k) / 7.0;
    let at = flat_ * (1.0 + 0.24 * deep) * vec2f(0.95, 0.80) + vec2f(12.3, 6.1);
    let wide = country_octaves(0.60 * at + 3.0);
    let lumps = country_octaves(2.6 * at + 1.7 * deep);
    let fine = country_octaves(11.0 * at + 3.0 * deep);
    let full = 1.5 * (wide - 0.545) + 0.80 * (lumps - 0.5) + 0.34 * (fine - 0.5) - 0.20 * deep;
    let much = 0.55 * smoothstep(0.0, 0.12, full);
    if (much > 0.003) {
      let toward = country_octaves(2.6 * (at + vec2f(0.10, -0.10)) + 1.7 * deep);
      let edge = clamp(0.16 + 0.75 * deep + 2.6 * (lumps - toward) + 0.9 * (fine - 0.5) - 0.8 * full, 0.0, 1.0);
      light += through * much * mix(vec3f(0.085, 0.080, 0.150), mix(vec3f(1.05, 0.56, 0.42), vec3f(1.50, 0.70, 0.33), low), edge);
      through *= 1.0 - much;
    }
  }
  return mix(sky, sky * through + light, smoothstep(0.02, 0.09, up));
}

struct Lit { color: vec3f, far: f32 }
/** A face of the city behind: `at` along it and up in metres, `foot` what a pixel covers of it. */
fn eve_front(at: vec2f, top: f32, id: vec2f, n: vec3f, sun: f32, foot: f32, way: vec3f) -> vec3f {
  let kind = country_hash(id + 1.0);
  var own = vec3f(0.33, 0.30, 0.26);
  if (kind < 0.30) { own = vec3f(0.25, 0.125, 0.085); }
  else if (kind < 0.50) { own = vec3f(0.42, 0.35, 0.25); }
  else if (kind < 0.62) { own = vec3f(0.36, 0.25, 0.19); }
  let glazed = kind > 0.84;
  own *= (0.82 + 0.36 * country_hash(id + 3.0)) * (0.86 + 0.28 * country_octaves(at * vec2f(0.35, 0.12) + 20.0 * id));
  let grid = vec2f(select(2.6 + 1.2 * country_hash(id + 6.0), 1.6, glazed), 3.3);
  let cell = floor(at / grid);
  let q = (fract(at / grid) - vec2f(0.5, 0.52)) * grid;
  let half_ = select(vec2f(0.24 * grid.x, 0.82), vec2f(0.43 * grid.x, 1.15), glazed);
  let edge = max(foot, 0.04);
  let there = step(at.y, top - 1.6) * step(0.6, at.y);
  let pane = there * smoothstep(-edge, edge, half_.x - abs(q.x)) * smoothstep(-edge, edge, half_.y - abs(q.y));
  // The hole's own shadow at its top and on the side of the sun.
  let inner = smoothstep(-edge, edge, min(half_.x - abs(q.x + 0.10), half_.y - abs(q.y + 0.10)));
  let light = EVE_SUNLIGHT * sun * max(0.0, dot(n, EVE_SUN)) + eve_sky_light(n);
  let luck = country_hash(cell + 17.0 * id);
  let mirrored = mix(vec3f(0.115, 0.105, 0.13), mix(vec3f(0.80, 0.50, 0.33), vec3f(0.22, 0.28, 0.42), smoothstep(20.0, 80.0, at.y)), smoothstep(6.0, 24.0, at.y + 6.0 * luck));
  var glass = (0.12 + 0.26 * f32(glazed) + 0.10 * luck) * mirrored + 0.02 * light + 0.10 * step(0.7, luck) * light * inner;
  glass += step(0.74, country_hash(cell + 5.0 * id + 40.0)) * vec3f(1.20, 0.47, 0.10) * (0.45 + 0.5 * luck);
  // Cornices.
  let ledge = smoothstep(0.35 + edge, 0.35, abs(at.y - top + 0.5)) + 0.5 * smoothstep(0.16 + edge, 0.16, abs(at.y - 3.9));
  own = mix(own, vec3f(0.44, 0.40, 0.34), 0.5 * min(ledge, 1.0));
  return mix(own * light * (0.55 + 0.45 * smoothstep(0.0, 6.0, at.y)), glass, pane);
}
/** The streets behind, row after row: the nearest face a ray meets. */
fn eve_rows(way: vec3f, angle: f32) -> Lit {
  let from_ = EVE_EYE;
  let run = way.xy / way.z;
  for (var k = 0; k < 7; k++) {
    let z = array(46.0, 92.0, 150.0, 240.0, 380.0, 640.0, 1100.0)[k];
    let w = array(24.0, 22.0, 27.0, 30.0, 34.0, 44.0, 60.0)[k];
    let deep = array(13.0, 14.0, 16.0, 18.0, 20.0, 24.0, 30.0)[k];
    let p = from_.xy + run * (z - from_.z);
    let turn = select(-1.0, 1.0, run.x > 0.0);
    let first = floor(p.x / w);
    for (var j = 0; j < 2; j++) {
      let id = vec2f(first + f32(j) * turn, 50.0 + 3.0 * f32(k));
      let gone = country_hash(id + 8.0) < 0.16;
      if (gone) { continue; }
      let tall = country_hash(id);
      let high = array(9.0, 12.0, 14.0, 15.0, 17.0, 20.0, 26.0)[k] + array(11.0, 15.0, 22.0, 34.0, 44.0, 62.0, 90.0)[k] * tall * tall * (0.4 + 0.6 * country_noise(id * 0.37 + 4.0));
      let half_ = w * (0.36 + 0.13 * country_hash(id + 4.0));
      let middle = (id.x + 0.5) * w;
      let foot = angle * (z - from_.z);
      let gabled = k < 3 && high < 19.0 && country_hash(id + 12.0) > 0.35;
      let at = p.x - middle;
      // Its front.
      if (abs(at) < half_ && p.y < high) {
        let shade = smoothstep(-2.0, 2.0, p.y - array(9.0, 10.0, 12.0, 12.0, 12.0, 14.0, 16.0)[k] - 9.0 * (country_noise(vec2f(p.x / 13.0, f32(k))) - 0.5) - 0.35 * at * sign(country_hash(id + 2.0) - 0.4));
        return Lit(eve_front(vec2f(at + half_, p.y), high, id, vec3f(0.0, 0.0, -1.0), shade, foot, way), z);
      }
      // The side that looks to the middle of the picture.
      let face = middle - turn * half_;
      let more = (face - p.x) / run.x;
      if (more > 0.0 && more < deep) {
        let y = p.y + run.y * more;
        if (y < high) {
          let lit = select(0.0, smoothstep(-2.0, 2.0, y - 11.0 - 5.0 * (country_noise(vec2f((z + more) / 9.0, id.x)) - 0.5)), turn > 0.0);
          return Lit(eve_front(vec2f(more, y), high, id + 0.5, vec3f(-turn, 0.0, 0.0), lit, foot * 1.5, way), z + more);
        }
      }
      if (abs(at) < half_ + 0.4 && gabled) {
        // A tiled roof that slopes away from the street, seen a little from above or below.
        let up = p.y - high;
        let slope = up / max(1.0 - run.y, 0.2);
        if (slope > 0.0 && slope < 0.5 * deep) {
          let own = vec3f(0.150, 0.082, 0.060) * (0.7 + 0.6 * country_octaves(vec2f(p.x * 1.2, slope * 3.0))) * (0.85 + 0.3 * step(0.5, fract(slope / 0.35)));
          let n = vec3f(0.0, 0.7071, -0.7071);
          return Lit(own * (EVE_SUNLIGHT * 0.85 * dot(n, EVE_SUN) * smoothstep(-2.0, 1.0, p.y - 11.0) + eve_sky_light(n)), z + slope);
        }
      } else if (run.y < 0.0 && abs(at) < half_ && p.y >= high && p.y + run.y * deep < high) {
        let n = vec3f(0.0, 1.0, 0.0);
        return Lit(vec3f(0.17, 0.155, 0.145) * (EVE_SUNLIGHT * EVE_SUN.y + eve_sky_light(n)), z + 0.5 * deep);
      }
    }
  }
  return Lit(vec3f(0.0), -1e4);
}
/** A row of street trees `z` metres behind the plane: round crowns, each lit by itself. */
fn eve_trees(behind: Lit, way: vec3f, z: f32, tall: f32, seed: f32, angle: f32) -> Lit {
  let run = z - EVE_EYE.z;
  let p = EVE_EYE.xy + way.xy / way.z * run;
  if (p.y > 1.15 * tall || p.y < 0.0) { return behind; }
  let foot = angle * run;
  let rough = 0.36 * (country_octaves(p / (0.15 * tall) + seed) - 0.5) + 0.26 * (country_noise(p / (0.05 * tall) + seed) - 0.5);
  let apart = 0.85 * tall;
  let k = floor(p.x / apart);
  var best = -1.0;
  var lean = vec2f(0.0);
  var trunk = 0.0;
  for (var d = -1.0; d < 2.0; d += 1.0) {
    let id = vec2f(k + d, seed);
    if (country_noise(vec2f((k + d) / 3.0, seed + 6.0)) < 0.42) { continue; }
    let high = tall * (0.72 + 0.28 * country_hash(id));
    let middle = vec2f((k + d + 0.3 + 0.4 * country_hash(id + 5.0)) * apart, 0.62 * high);
    let off = (p - middle) / vec2f(0.42 * high, 0.40 * high);
    trunk = max(trunk, smoothstep(foot, -foot, abs(p.x - middle.x) - 0.018 * high) * step(p.y, 0.6 * high));
    let inside_ = 1.0 - length(off) + rough;
    if (inside_ > best) { best = inside_; lean = off; }
  }
  let cover = smoothstep(-0.10, 0.10, best);
  if (max(cover, trunk) <= 0.0) { return behind; }
  let leaf = country_octaves(p / (0.05 * tall) + seed);
  let sun = clamp(0.40 - 0.42 * lean.x + 0.42 * lean.y + 1.6 * rough + 0.9 * (leaf - 0.5), 0.03, 1.1) * eve_over(vec3f(p, z));
  let own = mix(vec3f(0.036, 0.050, 0.015), vec3f(0.095, 0.095, 0.026), leaf);
  let color = mix(vec3f(0.028, 0.022, 0.018), own * (EVE_SUNLIGHT * sun + (0.45 + 0.55 * p.y / tall) * vec3f(0.24, 0.30, 0.40)), cover);
  return Lit(mix(behind.color, color, max(cover, trunk)), select(behind.far, z, max(cover, trunk) > 0.5));
}
/** Cars parked along a kerb, `z` metres behind the plane. */
fn eve_cars(behind: vec3f, way: vec3f, z: f32, seed: f32, angle: f32) -> vec3f {
  let run = z - 0.85 - EVE_EYE.z;
  let p = EVE_EYE.xy + way.xy / way.z * run;
  if (p.y > 1.7 || p.y < -0.6) { return behind; }
  let foot = 0.8 * angle * run;
  let k = floor(p.x / 7.0);
  let id = vec2f(k, seed);
  if (country_noise(vec2f(k * 0.4, seed)) < 0.47 || country_hash(id) < 0.15) { return behind; }
  let q = vec2f(p.x - (k + 0.45 + 0.1 * country_hash(id + 2.0)) * 7.0, p.y);
  let van = country_hash(id + 3.0) > 0.84;
  let half_ = select(2.15, 2.6, van);
  let body = country_box(q - vec2f(0.0, 0.66), vec2f(half_ - 0.16, 0.18)) - 0.16;
  let top = select(1.44, 2.0, van);
  let cabin = max(max(abs(q.x + 0.15) - half_ * select(0.60, 0.94, van) + 0.75 * max(q.y - 0.8, 0.0), q.y - top), 0.7 - q.y);
  let wheels = min(length(q - vec2f(-0.62 * half_, 0.33)), length(q - vec2f(0.62 * half_, 0.33))) - 0.33;
  let luck = country_hash(id + 4.0);
  var paint = vec3f(0.50, 0.50, 0.49);
  if (luck < 0.25) { paint = vec3f(0.045, 0.05, 0.06); } else if (luck < 0.42) { paint = vec3f(0.30, 0.035, 0.03); }
  else if (luck < 0.58) { paint = vec3f(0.06, 0.11, 0.20); } else if (luck < 0.72) { paint = vec3f(0.22, 0.23, 0.24); }
  let sun = eve_over(vec3f(p.x, 0.9, z));
  let light = EVE_SUNLIGHT * sun * 0.6 + vec3f(0.24, 0.28, 0.37);
  var color = mix(behind, behind * 0.35, smoothstep(0.35, -0.10, max(abs(q.x) - half_, abs(q.y + 0.05) - 0.16)));
  color = mix(color, paint * light * (0.75 + 0.5 * smoothstep(0.4, 1.4, q.y)), smoothstep(foot, -foot, min(body, cabin)));
  let window_ = max(cabin + 0.10, select(0.86, 1.2, van) - q.y);
  color = mix(color, vec3f(0.05, 0.06, 0.08) + 0.10 * light * smoothstep(0.8, 1.4, q.y), smoothstep(foot, -foot, max(window_, 0.05 - abs(q.x + 0.1))));
  color = mix(color, vec3f(0.018) * light + vec3f(0.006), smoothstep(foot, -foot, wheels));
  return color;
}
/** Lamps on posts along the near pavement, lit already. They end below what stands in the plane. */
fn eve_lamps(behind: vec3f, way: vec3f, z: f32, angle: f32) -> vec3f {
  let run = z - EVE_EYE.z;
  let p = EVE_EYE.xy + way.xy / way.z * run;
  if (p.y > 5.5 || p.y < 0.0) { return behind; }
  let foot = angle * run;
  let q = vec2f((fract(p.x / 19.0) - 0.5) * 19.0, p.y);
  let post = min(country_box(q - vec2f(0.0, 1.8), vec2f(0.05, 1.8)), country_box(q - vec2f(0.0, 0.3), vec2f(0.11, 0.3)));
  let head = country_box(q - vec2f(0.0, 3.82), vec2f(0.13, 0.20)) - 0.05;
  var c = mix(behind, vec3f(0.022, 0.024, 0.026), smoothstep(foot, -foot, post));
  c = mix(c, vec3f(2.6, 1.35, 0.48), smoothstep(foot, -foot, head));
  return c + vec3f(0.30, 0.14, 0.04) / (1.0 + 9.0 * dot(q - vec2f(0.0, 3.8), q - vec2f(0.0, 3.8)));
}
/** The boulevard before the plane and the ground behind it, `p` on it, a pixel covering `foot` of it across and into it. */
fn eve_ground(p: vec3f, foot: vec2f) -> vec3f {
  let z = p.z;
  let one = vec2f(foot.x, 0.0);
  let other = vec2f(0.0, foot.y);
  let grit = material(GRAVEL, p.xz * 0.8, one, other);
  let stain = country_octaves(vec2f(p.x * 0.16, z * 0.42) + 3.0);
  // Asphalt, a little damp still, so that it mirrors the sky.
  var own = vec3f(0.128, 0.120, 0.116) * (0.76 + 0.48 * stain) * (1.0 + 0.35 * (grit.color - 1.0));
  var wet = 0.55 * smoothstep(0.50, 0.68, stain);
  let line = smoothstep(0.09 + foot.y, 0.05, min(abs(z + 14.2), abs(z + 34.0))) * step(fract(p.x / 6.0), 0.5) + smoothstep(0.09 + foot.y, 0.05, min(min(abs(z + 7.9), abs(z + 20.6)), min(abs(z + 27.6), abs(z + 40.4))));
  own = mix(own, vec3f(0.42, 0.40, 0.36), 0.75 * min(line, 1.0));
  // Crossings.
  let crossing = abs(fract((p.x + 20.0) / 71.0) - 0.5) * 71.0;
  own = mix(own, vec3f(0.44, 0.42, 0.38), 0.8 * step(crossing, 2.2) * smoothstep(0.24, 0.26, abs(fract(z / 1.0) - 0.5)) * (1.0 - smoothstep(0.3, 1.0, foot.y)));
  let paved = select(0.0, 1.0, z > -7.5 || (z < -40.8 && z > -47.0));
  let slab = max(smoothstep(0.02 + 0.6 * foot.x, 0.015, abs(fract(p.x / 0.8) - 0.5) * 0.8 - 0.0), smoothstep(0.02 + 0.6 * foot.y, 0.015, abs(fract(z / 0.8) - 0.5) * 0.8)) * (1.0 - smoothstep(0.1, 0.5, foot.y));
  own = mix(own, vec3f(0.27, 0.245, 0.215) * (0.75 + 0.5 * stain) * (1.0 - 0.4 * slab) * (1.0 + 0.3 * (grit.color - 1.0)), paved);
  own = mix(own, vec3f(0.36, 0.34, 0.31), smoothstep(0.16 + 0.5 * foot.y, 0.10, min(abs(z + 7.5), abs(z + 40.8))));
  // Grass with two rails between the lanes, and a park at the near side.
  let green = max(step(-27.3, z) * step(z, -20.9), step(z, -47.0));
  let blades = material(GRASS, p.xz, one, other);
  own = mix(own, mix(vec3f(0.105, 0.150, 0.042), vec3f(0.165, 0.175, 0.060), stain) * mix(vec3f(1.0), blades.color, 0.7), green);
  // A gravel path winds through the park.
  let path = abs(z + 58.0 + 2.6 * sin(p.x * 0.045 + 1.0)) - 1.7;
  own = mix(own, vec3f(0.36, 0.30, 0.225) * grit.color * (0.85 + 0.3 * stain), smoothstep(0.12 + foot.y, -0.12, path) * step(z, -47.0));
  let rail = smoothstep(0.07 + foot.y, 0.03, abs(abs(abs(z + 24.1) - 1.6) - 0.72));
  own = mix(own, vec3f(0.36, 0.34, 0.33), 0.8 * rail);
  wet *= (1.0 - green) * (1.0 - 0.6 * paved);
  let sun = eve_over(p);
  // At the foot of the buildings it sees half the sky.
  let open = 1.0 - 0.45 * exp(-abs(z) / 5.0);
  let way = normalize(p - EVE_EYE);
  let mirrored = mix(vec3f(0.62, 0.42, 0.34), vec3f(0.26, 0.30, 0.42), smoothstep(-0.3, 0.3, way.x)) * (0.35 + 0.65 * smoothstep(-4.0, -30.0, z));
  return own * (EVE_SUNLIGHT * sun * EVE_SUN.y * 1.15 + open * vec3f(0.40, 0.42, 0.52)) + 0.16 * wet * mirrored;
}
@fragment fn eve_backdrop_fragment(in: Sheet) -> @location(0) vec4f {
  let q = in.world;
  let way = normalize(vec3f(q - EVE_EYE.xy, -EVE_EYE.z));
  let angle = length(dpdx(q)) / -EVE_EYE.z;
  var seen = eve_rows(way, angle);
  let below = way.y < -0.0005;
  let t = -EVE_EYE.y / min(way.y, -0.0005);
  let p = EVE_EYE + t * way;
  if (below && (seen.far < -1e3 || seen.far > p.z)) {
    let across = angle * t;
    seen = Lit(eve_ground(p, vec2f(across, across * t / EVE_EYE.y)), p.z);
  }
  if (seen.far < -1e3) { seen = Lit(eve_sky(way), 1e4); }
  if (seen.far < 9e3) { seen.color = eve_far(seen.color, way, seen.far); }
  if (seen.far > 74.0) { seen = eve_trees(seen, way, 74.0, 10.0, 8.0, angle); }
  if (seen.far > 31.0) { seen = eve_trees(seen, way, 31.0, 8.5, 3.0, angle); }
  if (q.y < 0.0) {
    seen.color = eve_cars(seen.color, way, -10.0, 1.0, angle);
    seen.color = eve_cars(seen.color, way, -39.2, 5.0, angle);
    seen.color = eve_lamps(seen.color, way, -43.9, angle);
    seen = Lit(eve_trees(Lit(seen.color, 1e4), way, -51.0, 1.5, 12.0, angle).color, seen.far);
    seen = Lit(eve_trees(Lit(seen.color, 1e4), way, -65.0, 5.0, 19.0, angle).color, seen.far);
  }
  return vec4f(seen.color, seen.far);
}

/** How far a piece runs back: its building's depth, but steel masts and what has come loose are thin. */
fn eve_deep(kind: u32, cell: vec4f, loose: bool) -> f32 {
  let thin = loose || (kind == 1u && ((cell.z == 12.0 && cell.y > 179.0) || cell.z == 9.0));
  return select(EVE_DEEP[u32(cell.z)], 1.2, thin);
}
/** Its line of the plan for a piece that is where `in` says. */
@fragment fn eve_plan_fragment(in: Chunk) -> @location(0) vec4f {
  let u = in.local;
  let kind = in.info.x;
  if (any(abs(u) > vec2f(0.56)) || (kind != 2u && dot(u, in.pane.xy) > in.pane.z)) { discard; }
  let loose = in.info.y == 0u;
  if (loose && kind == 2u) { discard; }
  let place = 0.5 * (in.cell.xy + 0.5) + u * view.side;
  return vec4f(in.cell.z, place, 64.0 * f32(kind + 1u) + eve_deep(kind, in.cell, loose));
}
fn eve_plan(p: vec2f) -> vec4f {
  let size = vec2i(textureDimensions(plan));
  let c = vec2i(floor(vec2f(p.x - DUST_LEFT, -p.y) * 8.0)) + vec2i(0, size.y);
  if (any(c < vec2i(0)) || any(c >= size)) { return vec4f(0.0); }
  return textureLoad(plan, c, 0);
}
fn eve_runs(plan_: vec4f) -> f32 { return plan_.w - 64.0 * floor(plan_.w / 64.0); }
/** What of the sun reaches a place behind the plane past the buildings in it, and through their dust. */
fn eve_past(p: vec3f) -> f32 {
  let whole_ = p.z / -EVE_SUN.z;
  var t = 0.5;
  for (var k = 0; k < 14; k++) {
    let q = p + t * EVE_SUN;
    if (q.z < 0.0) { break; }
    let there = eve_plan(q.xy);
    if (there.w > 0.0 && q.z < eve_runs(there)) { return 0.0; }
    t += max(0.5, whole_ / 14.0);
  }
  let cross_ = p.xy + whole_ * EVE_SUN.xy;
  if (eve_plan(cross_).w > 0.0) { return 0.0; }
  return exp(-0.8 * hazy(cross_).x);
}
/** The fire's light at a place in the plane, for a color that reflects all. */
fn eve_flash(world: vec2f) -> vec3f {
  let light = textureSampleLevel(air, smooth_clamp, (world - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * vec2f(dust_cells())), 0.0).w;
  return light * vec3f(3.4, 1.45, 0.38);
}
/** A pane: a dim or lit room, blinds, bars, and what the glass mirrors. `at` in metres in its building. */
fn eve_pane(at: vec2f, world: vec2f, id: vec2f, sun: f32, inner: f32, lit: f32, bar: vec2f) -> vec3f {
  let luck = country_hash(id);
  let more = country_hash(id + 31.0);
  let way = normalize(vec3f(world - EVE_EYE.xy, -EVE_EYE.z));
  // The row across the street in the lower floors, over it the sky the sun has left, each pane a little out of true.
  let high = world.y + 75.0 * way.y + 5.0 * (luck - 0.5) + 0.8 * noise(world * 0.8);
  let roofs_ = 24.0 + 20.0 * country_hash(vec2f(floor((world.x + 30.0 * way.x) / 13.0), 77.0));
  let bright = mix(vec3f(1.00, 0.50, 0.28), vec3f(0.24, 0.29, 0.46), smoothstep(26.0, 100.0, high + 0.25 * (world.x - 60.0)));
  let mirrored = mix(vec3f(0.070, 0.066, 0.092), bright, smoothstep(-1.0, 1.0, high - roofs_));
  let light = EVE_SUNLIGHT * sun * -EVE_SUN.z * inner + vec3f(0.24, 0.26, 0.34);
  let blind = step(0.55, more) * smoothstep(0.03, 0.0, fract(1.9 * more) * 0.9 + 0.1 - bar.y);
  var c = vec3f(0.012, 0.014, 0.018) + blind * vec3f(0.20, 0.18, 0.15) * light * 0.75 + 0.36 * mirrored * (0.75 + 0.5 * luck);
  if (lit > 0.0) {
    // Lamps under the ceiling, and furniture before the far wall.
    let warm = mix(vec3f(1.35, 0.52, 0.10), vec3f(1.20, 0.62, 0.22), step(0.7, more));
    c += lit * warm * (0.30 + 0.75 * smoothstep(0.1, 1.0, bar.y)) * (0.75 + 0.35 * noise(vec2f(at.x * 1.6, 3.0 * luck))) * (1.0 - 0.55 * smoothstep(0.42, 0.30, bar.y) * step(0.45, noise(vec2f(at.x * 1.1, 9.0 * luck))));
  }
  // Now and then one catches the sun itself.
  return c + step(0.965, luck) * sun * vec3f(3.2, 1.75, 0.62);
}
/** How a face of this kind of piece looks, as a color. `at` in metres on it. */
fn eve_own(kind: u32, b: u32, at: vec2f, foot: f32, tiles: bool) -> Surface {
  let blotch = country_octaves(at * vec2f(0.55, 0.42) + 11.0 + 7.0 * f32(b));
  var out = Surface(vec3f(0.3), vec3f(0.0, 0.0, 1.0), 0.5, 0.9);
  let grit = surface(GRAVEL, 0.45 * at, 0.45 * foot);
  let wash = smoothstep(0.45, 0.75, country_octaves(vec2f(at.x * 2.3, 0.16 * at.y) + f32(b)));
  switch (kind) {
    case 0u: {
      // Concrete, cast in lifts, with what rain has washed down it.
      out.color = vec3f(0.375, 0.350, 0.315) * (1.0 + 0.2 * (grit.color - 1.0)) * (0.78 + 0.44 * blotch) * (1.0 - 0.30 * wash);
      out.color *= 1.0 - 0.30 * smoothstep(0.03 + foot, 0.0, abs(fract(at.y / 3.0) - 0.5) * 3.0) * (1.0 - smoothstep(0.1, 0.4, foot));
      out.normal = grit.normal;
    }
    case 1u: { out.color = vec3f(0.105, 0.120, 0.135) * (0.85 + 0.3 * blotch); }
    case 3u: {
      if (tiles) {
        let tiled = surface(TILED, vec2f(at.x, -at.y), foot);
        out = tiled;
        out.color = vec3f(0.235, 0.098, 0.058) * tiled.color * (0.72 + 0.55 * blotch) * (0.6 + 0.8 * tiled.height);
      } else {
        let brick = surface(BRICK, vec2f(at.x, -at.y) / 0.55, foot / 0.55);
        out = brick;
        out.color = vec3f(0.285, 0.130, 0.082) * mix(vec3f(1.0), brick.color, 0.9) * (0.74 + 0.5 * blotch) * (1.0 - 0.25 * wash);
      }
    }
    case 4u: {
      // Render on houses, pale sheets on towers.
      out.color = vec3f(0.475, 0.415, 0.325) * (0.80 + 0.36 * blotch) * (1.0 - 0.28 * wash);
    }
    case 5u: {
      out.color = vec3f(0.330, 0.290, 0.235) * (1.0 + 0.35 * (grit.color - 1.0)) * (0.70 + 0.6 * blotch) * (1.0 - 0.25 * wash);
      out.normal = grit.normal;
    }
    default: { out.color = vec3f(0.50, 0.32, 0.10) * (0.72 + 0.4 * noise(at * 18.0)); }
  }
  return out;
}
/** How far to the side what is round has turned, -1 to 1; 9 for what is flat. */
fn eve_turned(b: u32, at: vec2f) -> f32 {
  if (b == 0u) { return clamp((at.x - 2.0) / (2.0 - 0.02 * at.y), -1.0, 1.0); }
  if (b == 1u && at.y > 5.0) { return clamp((at.x - 4.5 * floor(at.x / 4.5) - 1.75) / 1.8, -1.0, 1.0); }
  if (b == 2u && at.y > 4.5) { return clamp((at.x - 7.5) / (4.7 * sqrt(1.0 + (at.y - 21.0) * (at.y - 21.0) / 216.0)), -1.0, 1.0); }
  return 9.0;
}
/** Whether brick at a place is a tiled roof. */
fn eve_tiled(b: u32, at: vec2f) -> bool {
  if (b == 8u) { return at.y > 12.0 && at.y - 12.0 - 1.7 * (3.75 - abs(at.x - 3.75)) > -1.7; }
  return b == 11u || (b == 9u && at.y > 32.0) || (b == 10u && at.y > 14.0);
}
/** The front of a piece, in light: `place` where it was built, `from_break` how far it is from a broken edge. */
fn eve_piece(in: Chunk, kind: u32, loose: bool, own: f32, place: vec2f, from_break: f32) -> vec3f {
  let b = u32(in.cell.z);
  let at = 0.5 * place;
  let u = in.local;
  let foot = 1.0 / length(view.across);
  let world = in.world;
  let dust = hazy(world);
  let over = eve_over(vec3f(world, 0.0)) * dust.z;
  let fire = eve_flash(world);
  let id = vec2f(in.cell.w, f32(b));
  // The way to the sun from the back of a hole that is so deep.
  let toward = EVE_SUN.xy / -EVE_SUN.z;
  if (kind == 2u) {
    if (loose) {
      // Splinters flash as they tumble.
      let flash = pow(abs(cos(in.angle + 6.0 * own)), 12.0);
      return mix(vec3f(0.10, 0.12, 0.15), vec3f(0.30, 0.34, 0.42), own * own) + (0.1 + smoothstep(0.5, 4.0, in.speed)) * flash * EVE_SUNLIGHT * (0.15 + over) + 0.3 * fire;
    }
    let next = eve_plan(world + 0.42 * toward);
    let beside = floor(next.w / 64.0);
    let inner = select(1.0, 0.0, beside > 0.0 && beside != 3.0);
    var storeys = EVE_STOREY;
    let tall = select(3.5, storeys[b], storeys[b] > 0.0);
    let bay = select(1.0, 0.75, b >= 8u && b < 12u);
    let bar = vec2f(fract(at.x / bay), fract((at.y + 0.02) / tall));
    let lit = step(0.80, hash(vec3f(in.cell.w, f32(b), 4.0)));
    var c = eve_pane(at, world, id, over, inner, lit, bar);
    // Bars between the panes.
    let across = abs(bar.x - 0.5) * bay;
    let bars = max(smoothstep(0.5 * bay - 0.045 - 0.7 * foot, 0.5 * bay - 0.03, across), smoothstep(0.05 + 0.7 * foot, 0.03, abs(bar.y - 0.68) * tall));
    c = mix(c, vec3f(0.12, 0.125, 0.13) * (EVE_SUNLIGHT * over * 0.57 * inner + vec3f(0.24, 0.27, 0.36)), 0.8 * bars);
    c *= select(0.62, 1.0, inner > 0.0);
    c = mix(c, vec3f(0.42, 0.47, 0.55), 0.6 * (1.0 - smoothstep(0.008, 0.022, from_break)));
    return c + 0.16 * fire;
  }
  let tiles = eve_tiled(b, at);
  let face = eve_own(kind, b, at, foot, tiles);
  var c = face.color;
  var n = normalize(vec3f(0.5 * face.normal.x, 0.5 * face.normal.y, -1.0));
  var open = 1.0;
  if (tiles) { n = normalize(vec3f(-0.25 * sign(at.x - 0.5 * 7.5), 0.75, -0.7)); }
  if (kind == 5u) {
    // Stones, each with its own tone, and their joints.
    let mortar = vec4<bool>(vec4u(in.info.z >> 4u) & vec4u(1u, 2u, 4u, 8u));
    let edge = view.side * min(min(select(1.0, 0.5 - u.x, mortar.x), select(1.0, 0.5 - u.y, mortar.y)), min(select(1.0, 0.5 + u.x, mortar.z), select(1.0, 0.5 + u.y, mortar.w)));
    c *= 0.74 + 0.5 * hash(vec3f(id, 2.0));
    let joint = 1.0 - smoothstep(0.02, 0.05 + 0.6 * foot, edge);
    c *= 1.0 - 0.55 * joint;
  } else if (kind == 0u || kind == 4u) {
    // The joints between slabs and panels.
    c *= 0.90 + 0.2 * hash(vec3f(id, 6.0));
  }
  let round = eve_turned(b, at);
  if (!loose && round < 2.0) {
    n = normalize(vec3f(round, 0.0, -sqrt(max(0.02, 1.0 - round * round))) + 0.3 * vec3f(face.normal.xy, 0.0));
    if (b == 0u) { c = mix(c, vec3f(0.50, 0.46, 0.40), 0.75 * step(35.5, at.y) * step(at.y, 38.0)); }
  }
  var sun = over;
  if (loose) {
    // A lump shows sides of all kinds as it turns.
    let turned_ = vec2f(cos(in.angle) * u.x - sin(in.angle) * u.y, sin(in.angle) * u.x + cos(in.angle) * u.y);
    n = normalize(vec3f(1.5 * turned_ + 0.9 * (vec2f(own, fract(own * 7.0)) - 0.5), -0.8));
    open = 0.75;
  } else if (kind == 4u) {
    // Panels lie behind the frame.
    let next = floor(eve_plan(world + 0.18 * toward).w / 64.0);
    if (next == 1.0 || next == 2.0) { sun *= 0.12; }
  }
  if (from_break < 1.0) {
    // Freshly broken: rough and pale, with a dark rim behind it.
    let fresh = 1.0 - smoothstep(0.05, 0.11, from_break);
    let grain = noise(in.local * view.side * 40.0 + own * 50.0);
    let pale = select(vec3f(0.46, 0.43, 0.39), vec3f(0.42, 0.17, 0.10), kind == 3u);
    c = mix(c * mix(0.6, 1.0, smoothstep(0.1, 0.2, from_break)), select(pale * (0.6 + 0.6 * grain), c * 0.7, kind == 1u), fresh);
  }
  // Near the ground a face sees half the sky.
  open *= (0.60 + 0.40 * smoothstep(0.0, 9.0, world.y)) * (0.45 + 0.55 * dust.y);
  return c * (EVE_SUNLIGHT * sun * max(0.0, dot(n, EVE_SUN)) + open * eve_sky_light(n) + fire);
}
struct Flank {
  @builtin(position) at: vec4f, @location(0) spot: vec3f, @location(1) place: vec2f, // metres behind the plane, and in its building
  @location(2) @interpolate(flat) n: vec2f, @location(3) @interpolate(flat) kind: u32, @location(4) @interpolate(flat) b: u32,
}
/** What is left of a stretch, first to last, of the line `from_ + s * along` where `dot(n, it) <= most`. */
fn eve_kept(stretch: vec2f, from_: vec2f, along: vec2f, n: vec2f, most: f32) -> vec2f {
  let rises = dot(n, along);
  let room = most - dot(n, from_);
  if (abs(rises) < 1e-5) { return select(vec2f(1.0, -1.0), stretch, room >= 0.0); }
  let ends = room / rises;
  return select(vec2f(max(stretch.x, ends), stretch.y), vec2f(stretch.x, min(stretch.y, ends)), rises > 0.0);
}
/** The sides of a piece that look to the eye, two of its square and the one where a slope or a curve trims it, run back. */
@vertex fn eve_flank_vertex(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Flank {
  var out: Flank;
  out.at = vec4f(2.0, 2.0, 0.0, 1.0);
  let p = pieces[i];
  let kind = p.info & 7u;
  let loose = ((p.info >> 4u) & 7u) == 0u;
  if ((p.info & 136u) != 0u || kind > 6u || (loose && kind == 2u)) { return out; }
  let own = fixtures[i];
  let deep = eve_deep(kind, own.cell, loose);
  if (deep == 0.0) { return out; }
  let middle = vec2f(vec2i((p.metre << 16u) >> 16u, p.metre >> 16u)) + p.off;
  let right = vec2f(cos(p.angle), sin(p.angle));
  let up = vec2f(-right.y, right.x);
  let wide = view.side * select(1.032, 1.8 * LOOSE[kind], loose);
  // The way to the eye as the piece has it, and all else in its sides from its middle.
  let eye = vec2f(dot(EVE_EYE.xy - middle, right), dot(EVE_EYE.xy - middle, up)) / wide;
  let trim = select(own.pane.xyz, vec3f(0.0), kind == 2u);
  let trimmed = any(trim.xy != vec2f(0.0));
  let side = k / 6u;
  var n = trim.xy;
  var from_ = trim.xy * trim.z;
  var stretch = vec2f(-1.0, 1.0);
  if (side < 2u) {
    let positive = eye[side] > 0.0;
    n = vec2f(0.0);
    n[side] = select(-1.0, 1.0, positive);
    from_ = 0.5 * n;
    // Nothing shows where the next piece holds on and runs back as far.
    let next = own.links[side + select(2u, 0u, positive)];
    let other = u32(max(next, 0));
    if (next >= 0 && bonds[2u * select(other, i, positive) + side].alive > 0.0
      && eve_deep(pieces[other].info & 7u, fixtures[other].cell, false) >= deep) { return out; }
    stretch = vec2f(-0.5, 0.5);
  } else if (!trimmed) { return out; }
  if (dot(n, eye - from_) <= 0.0) { return out; }
  let along = vec2f(-n.y, n.x);
  if (side == 2u) {
    for (var c = 0u; c < 2u; c++) {
      var edge = vec2f(0.0);
      edge[c] = 1.0;
      stretch = eve_kept(eve_kept(stretch, from_, along, edge, 0.5), from_, along, -edge, 0.5);
    }
  } else if (trimmed) { stretch = eve_kept(stretch, from_, along, trim.xy, trim.z); }
  if (stretch.x >= stretch.y) { return out; }
  let corner = array(vec2u(0u, 0u), vec2u(1u, 0u), vec2u(0u, 1u), vec2u(0u, 1u), vec2u(1u, 0u), vec2u(1u, 1u))[k % 6u];
  let u = from_ + stretch[corner.x] * along;
  let world = middle + wide * (u.x * right + u.y * up);
  let back = deep * f32(corner.y);
  // Farther back it draws together about the eye. What is nearer has the greater depth, from 1 in the plane to 0 at 18 m.
  let far = 1.0 - back / EVE_EYE.z;
  let least = 1.0 / (1.0 - 18.0 / EVE_EYE.z);
  let seen = placed(EVE_EYE.xy + (world - EVE_EYE.xy) / far);
  out.at = vec4f(seen.xy * far, (1.0 - least * far) / (1.0 - least), far);
  out.spot = vec3f(world, back);
  out.place = 0.5 * (own.cell.xy + 0.5) + u * view.side;
  out.n = n.x * right + n.y * up;
  out.kind = kind;
  out.b = u32(own.cell.z);
  return out;
}
@fragment fn eve_flank_fragment(in: Flank) -> @location(0) vec4f {
  let kind = in.kind;
  let b = in.b;
  let p = in.spot.xy;
  let z = in.spot.z;
  let n = vec3f(in.n, 0.0);
  let upright = abs(n.x) > abs(n.y);
  let foot = 2.0 / length(view.across);
  let at = select(vec2f(in.place.x, z), vec2f(z, in.place.y), upright);
  var sun = 0.0;
  if (dot(n, EVE_SUN) > 0.0) { sun = eve_over(in.spot) * eve_past(in.spot) * hazy(p).z; }
  let light = EVE_SUNLIGHT * sun * max(0.0, dot(n, EVE_SUN)) + (0.5 + 0.5 * smoothstep(0.0, 12.0, p.y)) * mix(0.5, 1.0, hazy(p).y) * eve_sky_light(n) + 0.8 * eve_flash(p);
  let id = vec2f(floor(at.x / 3.0), 90.0 + f32(b));
  let storey = EVE_STOREY[b];
  if (upright && min(in.place.x, EVE_WIDE[b] - in.place.x) < 5.1 && kind != 3u && storey > 0.0 && in.place.y > 6.0) {
    // A glazed side with its floors.
    let bar = vec2f(fract(at.x / 1.5), fract(in.place.y / storey));
    let mine = vec2f(id.x + 40.0 * floor(in.place.y / storey), id.y);
    let lit = step(0.82, country_hash(mine + 3.0));
    let mirrored = select(mix(vec3f(0.16, 0.17, 0.24), vec3f(0.30, 0.32, 0.44), smoothstep(10.0, 90.0, p.y)), mix(vec3f(0.55, 0.36, 0.26), vec3f(0.95, 0.60, 0.40), smoothstep(10.0, 60.0, p.y)), n.x < 0.0);
    let c = 0.40 * mirrored * (0.8 + 0.4 * country_hash(mine)) + lit * vec3f(1.15, 0.46, 0.10) + 0.05 * light;
    let frame = max(smoothstep(0.80 - foot / storey, 0.80, bar.y), smoothstep(0.40 - 0.4 * foot, 0.42, abs(bar.x - 0.5)) * 0.6);
    return vec4f(mix(c, vec3f(0.23, 0.225, 0.215) * light, frame), 1.0);
  }
  if (kind == 2u) { return vec4f(0.10 * light + vec3f(0.02), 1.0); }
  let tiles = kind == 3u && eve_tiled(b, in.place);
  var c = eve_own(kind, b, at, foot, tiles).color;
  if (kind == 5u) {
    let course = floor(at.y / 1.5);
    let stone = vec2f(at.x / 2.0 + 0.5 * f32(i32(course) & 1), course);
    let joint = min(abs(fract(at.y / 1.5 + 0.5) - 0.5) * 1.5, abs(fract(stone.x + 0.5) - 0.5) * 2.0);
    c *= (0.74 + 0.5 * country_hash(floor(stone))) * (1.0 - 0.5 * smoothstep(0.05 + 0.4 * foot, 0.02, joint));
  }
  if (upright && ((b == 4u && in.place.y > 3.0) || (kind == 3u && (b == 8u || b == 10u) && !tiles) || (b == 11u && kind == 4u))) {
    // Windows in a wall.
    let hole = vec2f(abs(fract(at.x / 3.0) - 0.5) * 3.0 - 0.5, abs(fract(at.y / 3.0) - 0.5) * 3.0 - 0.7);
    let lit = step(0.80, country_hash(vec2f(floor(at.x / 3.0) + 40.0 * floor(at.y / 3.0), id.y)));
    let glass = vec3f(0.05, 0.055, 0.075) + 0.06 * light + lit * vec3f(1.15, 0.46, 0.10);
    return vec4f(mix(c * light, glass, smoothstep(0.5 * foot, -0.5 * foot, max(hole.x, hole.y))), 1.0);
  }
  return vec4f(c * light, 1.0);
}
/** The charge as it stands ready: a plain steel drum on a pallet, with a lamp on it. */
fn eve_charge(behind: vec3f, world: vec2f) -> vec3f {
  let q = world - vec2f(CHARGE_AT.x, 0.0);
  if (view.waits == 0.0 || abs(q.x) > 6.0 || q.y > 8.0) { return behind; }
  let foot = 0.7 / length(view.across);
  let round = clamp(q.x / 0.95, -1.0, 1.0);
  let n = vec3f(round, 0.0, -sqrt(1.0 - round * round));
  let own = mix(vec3f(0.46, 0.47, 0.47), vec3f(0.74, 0.22, 0.03), step(abs(q.y - 1.35), 0.42));
  let ribs = 1.0 - 0.4 * smoothstep(0.10, 0.04, abs(abs(q.y - 1.35) - 0.52));
  let light = 0.8 * EVE_SUNLIGHT * max(0.0, dot(n, EVE_SUN)) + eve_sky_light(n);
  var c = mix(behind, vec3f(0.16, 0.11, 0.07) * light, smoothstep(foot, -foot, country_box(q - vec2f(0.0, 0.12), vec2f(1.25, 0.12))));
  c = mix(c, own * ribs * light, smoothstep(foot, -foot, country_box(q - vec2f(0.0, 1.35), vec2f(0.90, 1.05)) - 0.06));
  let lamp = length(q - vec2f(0.0, 2.75));
  return c + vec3f(2.6, 0.42, 0.08) * (smoothstep(0.28 + foot, 0.15, lamp) + 0.10 / (0.25 + lamp * lamp));
}
fn eve_sheet(in: Sheet) -> vec4f {
  // Turned back at its edges, where a moved view shows more than was drawn.
  let at = abs(in.at.xy * view.laid.x + view.laid.yz);
  let there = clamp(view.raster - abs(view.raster - at), vec2f(0.5 * view.laid.w), view.raster - view.laid.w) / view.laid.w;
  // How far it is must not be mixed across an edge.
  let back = vec4f(textureSampleLevel(backdrop, smooth_clamp, there / view.raster, 0.0).rgb, textureLoad(backdrop, vec2i(there), 0).a);
  let side = textureLoad(flanks, vec2i(in.at.xy), 0);
  var c = side.rgb;
  if (side.a == 0.0) {
    c = back.rgb;
    let way = vec3f(in.world - EVE_EYE.xy, -EVE_EYE.z) / -EVE_EYE.z;
    let p = vec3f(in.world, 0.0) + back.a * way;
    if (back.a > 0.0 && back.a < 200.0) {
      // The buildings of the plane throw their shadows on those behind, for as long as they stand.
      let cross_ = p.xy + p.z / -EVE_SUN.z * EVE_SUN.xy;
      let sunny = select(exp(-0.8 * hazy(cross_).x), 0.0, eve_plan(cross_).w > 0.0);
      c *= mix(vec3f(0.50, 0.58, 0.72), vec3f(1.0), sunny);
      c += 0.10 * eve_flash(vec2f(p.x, max(p.y, 0.5))) * exp(-back.a / 60.0);
    } else if (back.a <= 0.0) {
      c += 0.13 * eve_flash(vec2f(p.x, 0.6)) * exp(back.a / 22.0);
    }
  }
  return vec4f(eve_tone(eve_charge(c, in.world)), 1.0);
}

/** Fire by the heat the air carries, 0 to 1: its light, and how much it hides. */
fn eve_fire(world: vec2f, here: vec4f) -> vec4f {
  if (here.z < 0.015 || world.y < 0.0) { return vec4f(0.0); }
  // Folds too fine for the grid, which go with the air: two layers take turns, each starting afresh while unseen.
  let turn = view.time / 0.5;
  let drift = here.xy * min(0.5, 2.5 / max(length(here.xy), 1e-3));
  var fine = 0.0;
  for (var k = 0; k < 2; k++) {
    let now = turn + 0.5 * f32(k);
    let p = world - drift * (fract(now) - 0.5) + 31.0 * floor(now) + 13.0 * f32(k);
    let curl = vec2f(country_octaves(p * 0.30 + 3.0), country_octaves(p * 0.30 + 17.0)) - 0.5;
    let own = country_octaves(p * 0.50 + 3.4 * curl) + 0.45 * (country_octaves(p * 1.7 + 5.0 * curl) - 0.5);
    let share = 1.0 - abs(2.0 * fract(now) - 1.0);
    fine += share * own;
  }
  let own = 1.0 + 5.6 * pow(here.z, 0.75) * (0.42 + 1.10 * fine);
  let glows = vec3f(0.62, 0.060, 0.008) * smoothstep(1.5, 2.9, own) + vec3f(2.6, 0.72, 0.075) * smoothstep(2.4, 4.4, own) + vec3f(4.0, 4.4, 2.6) * smoothstep(4.0, 7.2, own);
  // It frays into its own smoke.
  let cover = smoothstep(1.25, 2.9, own + 0.9 * (fine - 0.5)) * smoothstep(0.015, 0.12, here.z);
  let smoke = vec3f(0.030, 0.026, 0.026) * (0.6 + 0.9 * fine);
  return vec4f((smoke + glows * (0.45 + 1.1 * fine)) * cover, cover);
}
fn eve_dust(world: vec2f) -> vec4f {
  let cells = vec2f(dust_cells());
  let uv = (world - vec2f(DUST_LEFT, 0.0)) / (DUST_CELL * cells);
  let here = textureSampleLevel(haze, smooth_clamp, uv, 0.0);
  let flow = textureSampleLevel(air, smooth_clamp, uv, 0.0);
  // The air ends 120 m up and beside the street; nothing in it does so at an edge.
  let within = smoothstep(0.0, 0.05, uv.x) * smoothstep(1.0, 0.95, uv.x) * smoothstep(1.0, 0.80, uv.y);
  let over = eve_over(vec3f(world, 0.0));
  let fire = eve_flash(world);
  // The blast bends the light: its front is a bright and a dark line.
  let bent = clamp(0.8 * dot(textureSampleLevel(blast, smooth_clamp, uv + vec2f(0.0, AIR_GROUND / cells.y), 0.0).xy, vec2f(-0.6, 0.8)), -0.35, 0.35);
  var out = vec4f(max(bent, 0.0) * vec3f(0.62, 0.58, 0.55), max(-bent, 0.0));
  // A cloud where the blast has thinned and cooled the air.
  let grams = fog_at(world);
  if (grams > 0.01) {
    var before = 0.0;
    for (var k = 1.0; k < 4.0; k += 1.0) { before += k / 6.0 * fog_at(world + k * k * vec2f(-0.7, 0.35)); }
    let cover = fog_cover(grams, 0.3) * within;
    let c = vec3f(0.20, 0.23, 0.32) + vec3f(1.00, 0.62, 0.36) * exp(-0.35 * before) * (0.25 + 0.75 * over) + 0.5 * fire;
    out = out * (1.0 - cover) + vec4f(eve_tone(c) * cover, cover);
  }
  if (here.x > 0.004) {
    let drift = 1.4 * flow.xy;
    let turn = view.time / 1.4;
    let a = fract(turn);
    let b = fract(turn + 0.5);
    let puff = mix(
      puffs(world - drift * (a - 0.5) + 31.0 * floor(turn)),
      puffs(world - drift * (b - 0.5) + 31.0 * floor(turn + 0.5) + 13.0),
      abs(2.0 * a - 1.0));
    let d = here.x * smoothstep(0.38, 0.95, puff + 0.3 * min(here.x, 2.0)) * 1.6 * within;
    let thick = 1.0 - exp(-0.85 * d);
    let soft = clamp(here.w + 0.55 * (puff - 0.5), 0.0, 1.2);
    let own = vec3f(0.42, 0.355, 0.295);
    let c = own * (EVE_SUNLIGHT * 0.78 * here.z * (0.10 + 0.90 * over) * (0.10 + 1.35 * soft * soft) + vec3f(0.27, 0.30, 0.40) * here.y * (0.55 + 0.95 * soft) + 0.55 * fire * (0.4 + 0.9 * soft));
    out = out * (1.0 - thick) + vec4f(eve_tone(c) * thick, thick);
  }
  let burns = eve_fire(world, flow);
  if (burns.a > 0.0) {
    // The dust before it hides some of it.
    let much = burns.a * (1.0 - 0.45 * (1.0 - exp(-0.8 * here.x)));
    out = out * (1.0 - much) + vec4f(eve_tone(burns.rgb / burns.a) * much, much);
  }
  return out;
}
/** Fine rubble between the fallen pieces: how much of it is brick, and its grain. */
fn eve_rubble(world: vec2f, red: f32, grain: f32) -> vec3f {
  let dust = hazy(world);
  let own = mix(vec3f(0.27, 0.245, 0.215), vec3f(0.25, 0.115, 0.075), red) * (0.35 + 1.1 * grain);
  return own * (EVE_SUNLIGHT * 0.5 * eve_over(vec3f(world, 0.0)) * dust.z * (0.3 + 1.2 * grain) + 0.6 * dust.y * vec3f(0.24, 0.27, 0.36) + eve_flash(world));
}
/** A crumb of this color as the old light has it, in the light of the evening. */
fn eve_crumb(c: vec3f, world: vec2f) -> vec3f {
  let dust = hazy(world);
  return light_of(c) * (EVE_SUNLIGHT * 0.55 * eve_over(vec3f(world, 0.0)) * dust.z + dust.y * vec3f(0.24, 0.27, 0.36) + eve_flash(world));
}
