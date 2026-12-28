// The light of the storm's evening and what it falls on: read before field-tornado.wgsl, whose names it shares.
//
// One low sun comes through the gap in the cloud. All other light is the sky's, by direction: blue-grey from the cloud above,
// warm and bright from the gap, a little from the ground.

const SUNLIGHT = vec3f(2.15, 1.46, 0.84);
/** The sky's light on a thing that faces nowhere: `sky_light` gives it by direction. */
const SKYLIGHT = vec3f(0.215, 0.255, 0.300);
const OVERHEAD = vec3f(0.150, 0.190, 0.242);
const FROM_GAP = vec3f(0.66, 0.60, 0.50);
const FROM_GROUND = vec3f(0.062, 0.056, 0.036);
/** Where the middle of the gap stands over the horizon. */
const GAP_WAY = vec3f(-0.415, 0.897, 0.150);

/** What the sky and the ground give to a face, by where it looks. */
fn sky_light(n: vec3f) -> vec3f {
  let up = 0.5 + 0.5 * n.z;
  let toward = max(0.0, 0.42 + 0.58 * dot(n, GAP_WAY));
  return OVERHEAD * (0.25 + 0.75 * up) + FROM_GAP * toward * toward + FROM_GROUND * (1.0 - up);
}

/** The share of light that goes on by this much, for drops or dust that send it on forward (`g` of Henyey and Greenstein); 1 is even. */
fn onward(turn: f32, g: f32) -> f32 {
  let a = 1.0 + g * g - 2.0 * g * turn;
  return (1.0 - g * g) / (a * sqrt(a));
}
/**
 * Light that was sent on once, twice and more often inside a cloud: each further order is weaker, but gets deeper in and comes
 * from all sides (Wrenninge, Kulla and Lundqvist, "Oz: The Great and Volumetric", SIGGRAPH 2013, with halves throughout).
 * `phases` are those of the four orders for a line of sight, `through` is what of the sun comes straight to a place.
 */
fn orders(turn: f32) -> vec4f { return vec4f(onward(turn, 0.76), 0.5 * onward(turn, 0.38), 0.25 * onward(turn, 0.19), 0.125 * onward(turn, 0.095)); }
fn scattered(phases: vec4f, through: f32) -> f32 {
  let two = sqrt(max(through, 1e-6));
  let three = sqrt(two);
  return 0.62 * dot(phases, vec4f(through, two, three, sqrt(three)));
}

/** The haze that way over the plain. Near by, under the storm, it has little light to send on; far off it stands in the open. */
fn haze_that(way: vec3f) -> vec3f {
  let turn = dot(normalize(way.xy), normalize(SUN.xy));
  let gap = 0.5 + 0.5 * dot(normalize(way.xy), GAP);
  return vec3f(0.170, 0.215, 0.262) + gap * gap * vec3f(0.17, 0.155, 0.125) + 0.070 * onward(turn, 0.62) * vec3f(1.0, 0.74, 0.46);
}
fn haze(color: vec3f, way: vec3f, far: f32) -> vec3f {
  let near = exp(-0.060 * min(far, 1.4));
  let beyond = exp(-0.105 * max(0.0, far - 1.4));
  let that = haze_that(way);
  return (color * near + that * vec3f(0.42, 0.45, 0.50) * (1.0 - near)) * beyond + that * (1.0 - beyond);
}

/** A picture's tone: shade keeps its steps, the bright gap runs out softly under white, and what is very bright pales. */
fn developed(light: vec3f) -> vec3f {
  let x = 1.30 * light;
  let y = x * (x + 0.012) / (x + 0.040);
  let bright = dot(y, vec3f(0.30, 0.59, 0.11));
  let pale = mix(y, vec3f(bright), 0.30 * smoothstep(0.8, 3.2, bright));
  return pale * (1.0 + pale / 14.0) / (1.0 + 0.62 * pale);
}

/** What of the sun and of the sky reaches the ground beside the barn and its bins. */
fn farm_shade(p: vec2f) -> vec2f {
  if (length(p - BARN_AT.xy) > 0.20) { return vec2f(1.0); }
  let q = turned_by(p - BARN_AT.xy, -BARN_AT.z);
  let to = turned_by(normalize(SUN.xy), -BARN_AT.z);
  let climb = SUN.z / length(SUN.xy);
  // Through the barn's two pairs of walls.
  let a = (-BARN.xy - q) / to;
  let b = (BARN.xy - q) / to;
  let enters = max(min(a.x, b.x), min(a.y, b.y));
  let leaves = min(max(a.x, b.x), max(a.y, b.y));
  let high = BARN.z + 0.6 * BARN.w;
  let first = max(0.0, enters);
  let sun = 1.0 - smoothstep(0.0, 0.003, leaves - first) * (1.0 - smoothstep(0.75 * high, 1.1 * high, climb * first));
  let off = length(max(abs(q) - BARN.xy, vec2f(0.0)));
  let barn_sky = 1.0 - 0.60 * exp(-off / 0.0022);
  var sky = barn_sky;
  var bins_sun = 1.0;
  var bins = BINS;
  for (var n = 0; n < 3; n += 1) {
    let bin = bins[n];
    let away = bin.xy - q;
    let along = dot(away, to);
    let beside = abs(dot(away, vec2f(-to.y, to.x)));
    let soft = 0.0003 + 0.02 * max(0.0, along);
    bins_sun *= 1.0 - step(0.0, along) * (1.0 - smoothstep(bin.z - soft, bin.z + soft, beside)) * (1.0 - smoothstep(0.75 * bin.w, 1.1 * bin.w, climb * along));
    sky *= 1.0 - 0.5 * exp(-max(0.0, length(away) - bin.z) / 0.0018);
  }
  // The wind takes its boards one after the other: the share that is gone, by the strongest it felt there.
  var holds = HOLDS;
  let gone = smoothstep(0.8, 1.3, felt_at(BARN_AT.xy).x / holds[4]);
  return vec2f(mix(sun * bins_sun, bins_sun, 0.85 * gone), sky * mix(1.0, 1.0 / max(barn_sky, 0.4), gone));
}

/** What the last call of `land` found: how much of the ground is soil, gravel, green and straw. */
var<private> made_of: vec4f;
/** The sky and the storm mirrored in wet ground, at the place in the picture where they stand. */
fn mirrored(way: vec3f) -> vec3f {
  let seen = project(view.eye + vec3f(way.xy, abs(way.z)));
  return sky_and_storm(seen.xy / seen.w);
}
/** The ground under its light. `color` is its mean, `foot` what a pixel covers across and along the line of sight, in heights. */
fn ground_lit(color: vec3f, p: vec2f, foot: vec2f, way: vec3f) -> vec3f {
  let metres = 1000.0 * p;
  let to = normalize(way.xy);
  let along = 1000.0 * foot.y * to;
  let across = 1000.0 * foot.x * vec2f(-to.y, to.x);
  let light = light_at(p);
  let farm = farm_shade(p);
  var weights = made_of;
  // One surface or two at a place: the rest is too little to see.
  var detail = vec3f(0.0);
  var normal = vec3f(0.0);
  var height = 0.0;
  var sum = 0.0;
  for (var n = 0; n < 4; n += 1) {
    if (weights[n] > 0.12) {
      let own = material(n, metres, across, along);
      detail += weights[n] * own.color;
      normal += weights[n] * own.normal;
      height += weights[n] * own.height;
      sum += weights[n];
    }
  }
  detail /= sum;
  normal = normalize(normal);
  height /= sum;
  let country = material(COUNTRY, metres, across, along);
  detail *= 0.35 + 0.65 * country.color;
  normal = normalize(normal + vec3f(0.6 * country.normal.xy, 0.0));
  let bare = weights.x + weights.y;
  // Low as the sun stands, a slope toward it is bright and one away from it dark; stalks stand upright and take it all.
  let sloped = clamp(dot(normal, SUN) / 0.30, 0.0, 1.6);
  let upright = 0.80 + 1.1 * dot(normal.xy, normalize(SUN.xy));
  let sun = light.x * farm.x * mix(upright, sloped, bare);
  let hollow = mix(1.0, 0.55 + 0.90 * height, exp(-0.6 * length(across) * 40.0));
  let sky = light.y * farm.y * hollow * sky_light(normal);
  // Leaves let the sun through: toward it a field glows.
  let glow = 1.0 + 0.45 * (1.0 - bare) * pow(max(0.0, dot(to, normalize(SUN.xy))), 3.0);
  var lit = color * detail * (0.88 * glow * sun * SUNLIGHT + sky + flash_at(vec3f(p, 0.0)) * FLASH);
  // Rain has gone over it: the road and open soil are damp.
  if (bare > 0.3) {
    let glance = 0.02 + 0.98 * pow(1.0 - max(0.0, -way.z), 5.0);
    lit = mix(lit, mirrored(way), 0.10 * glance * bare);
  }
  // Under the rain it stands on the fields, and mist over them.
  let away = length(p - view.eye.xy);
  let begins = 0.5 * (noise_at(vec3f(p * vec2f(1.3, 0.7), 0.15)).x - 0.5);
  let wet = rain_at(atan2(to.x, to.y)) * smoothstep(0.75, 1.10, away + begins);
  if (wet > 0.01) {
    let pools = smoothstep(0.50, 0.66, noise_at(vec3f(p * vec2f(1.9, 0.9), 0.65)).x + 0.4 * (noise_at(vec3f(p * 7.0, 0.35)).x - 0.5));
    lit = mix(lit * (1.0 - 0.55 * wet), mirrored(way), wet * (0.05 + 0.42 * pools));
    lit = mix(lit, RAIN_MIST, 0.55 * wet * (1.0 - exp(-0.32 * max(0.0, away - 0.9))));
  }
  return lit;
}
/** What of the sun, and of the sky, reaches a place on the ground. */
fn light_at(p: vec2f) -> vec2f {
  let own = within(p);
  var sun = sunny_at(vec3f(p, 0.0));
  var sides = 1.0;
  if (own > 0.0) {
    let light = textureSampleLevel(fine, smoothly, box_at(vec3f(p, 0.012)), 0.0);
    sun *= mix(1.0, light.z, own);
    sides = mix(1.0, light.w, own);
  }
  // The storm's thick cloud keeps the sky's light from the land under it.
  let off = p - view.place;
  sides *= 1.0 - 0.45 * exp(-9.0 * dot(off, off));
  return vec2f(strip_at(p) * sun, (0.35 + 0.65 * sides) * (0.85 + 0.75 * smoothstep(0.0, 2.6, dot(p, GAP))));
}
/** The light on standing plants. */
fn daylight(p: vec2f) -> vec3f {
  let light = light_at(p) * farm_shade(p);
  return flash_at(vec3f(p, 0.0)) * FLASH + 0.88 * light.x * SUNLIGHT + light.y * sky_light(vec3f(0.0, 0.0, 1.0));
}

/** What sunlit ground throws up at a face near it. */
fn thrown_up(p: vec3f, n: vec3f) -> vec3f { return strip_at(p.xy) * (0.5 - 0.5 * n.z) * exp(-40.0 * p.z) * vec3f(0.215, 0.140, 0.052); }
/** A solid face under its light: `rough` 1 is dull, near 0 a mirror. */
fn face_lit(color: vec3f, n: vec3f, way: vec3f, p: vec3f, rough: f32, open: f32) -> vec3f {
  let sun = wind_sun(p);
  let half_way = normalize(SUN - way);
  let sharp = 2.0 / (rough * rough * rough * rough + 0.002);
  let glint = min(6.0, 0.012 * sharp * pow(max(0.0, dot(n, half_way)), sharp)) * step(0.0, dot(n, SUN));
  let glance = (0.04 + 0.70 * pow(1.0 - max(0.0, -dot(n, way)), 5.0)) * (1.0 - rough);
  return color * (0.95 * sun * max(0.0, dot(n, SUN)) * SUNLIGHT + open * (sky_light(n) + thrown_up(p, n)) + flash_at(p) * FLASH)
    + sun * glint * SUNLIGHT + glance * open * sky_light(reflect(way, n));
}
