// After field-air.wgsl and countryside.wgsl: a jet low over farmland on a summer evening. The picture flies along with the
// jet, so the land runs past below. A world unit is 100 m, and the jet of 17 m, the houses and the trees keep to it.
// things[0]: the jet's place in the world and its turn. things[1]: where its first shock stands on the ground, nothing,
// how far the land has run and how fast. things[2]: how humid the air is. The jet's shape for the air is that of model/gas-boom-scene.ts.
const BOOM_LOT = 23.0; // metres from one plot to the next
const BOOM_EYE = 15.0; // metres that the eye is over the ground
const BOOM_FAR = 260.0; // to where the jet flies
const BOOM_NEAR = 0.2; // up to this height over the ground the land is drawn in every pixel
const BOOM_SUN = vec3f(-0.62, 0.52, 0.588); // the way to it: right, up, towards the eye
const BOOM_SUNLIGHT = vec3f(1.42, 1.06, 0.68);
const BOOM_SKY = vec3f(0.30, 0.40, 0.54);

var<private> boom_dot: f32; // metres that a pixel takes

fn boom_kind(lot: f32) -> vec3f {
  return vec3f(country_hash(vec2f(lot, 3.0)), country_hash(vec2f(lot, 17.0)), country_hash(vec2f(lot, 41.0)));
}
fn boom_haze(x: f32) -> vec3f {
  return mix(vec3f(0.80, 0.74, 0.62), vec3f(0.56, 0.68, 0.78), smoothstep(-90.0, 60.0, x));
}
fn boom_lit(what: Stand) -> vec3f {
  return what.colour * (BOOM_SKY * (0.72 + 0.4 * what.lean.y) + BOOM_SUNLIGHT * stand_lit(what.lean, BOOM_SUN));
}

// The sky. `p` is in metres from the picture's middle and over the ground.
fn boom_sky(p: vec2f) -> vec3f {
  let up = max(p.y - BOOM_EYE, 0.0);
  var colour = mix(vec3f(0.40, 0.58, 0.74), vec3f(0.075, 0.205, 0.44), pow(clamp(up / 95.0, 0.0, 1.0), 0.75));
  colour = mix(colour, boom_haze(p.x), exp(-up / 11.0));
  colour += vec3f(0.42, 0.29, 0.13) * exp(-length(p - vec2f(-108.0, 74.0)) / 34.0);
  // Fair-weather cumulus in rows that run back to the horizon, lit from the upper left.
  if (up > 6.0) {
    let deep = 1.0 / (up + 9.0);
    let at = vec2f(p.x * deep * 1.25 + 7.0, 95.0 * deep);
    let body = country_octaves(at * vec2f(1.0, 1.35)) + 0.16 * (country_octaves(5.0 * at) - 0.5);
    let sunward = country_octaves((at + vec2f(-0.10, -0.09)) * vec2f(1.0, 1.35)) + 0.16 * (country_octaves(5.0 * at + vec2f(-0.2, -0.2)) - 0.5);
    let much = smoothstep(0.55, 0.72, body) * smoothstep(6.0, 22.0, up);
    let light = clamp(0.62 + 3.2 * (body - sunward), 0.0, 1.0);
    colour = mix(colour, mix(vec3f(0.42, 0.47, 0.56), vec3f(1.0, 0.93, 0.80), light), 0.88 * much);
    // Thin ice clouds far above.
    let veil = country_octaves(vec2f((p.x + 1.7 * up) / 46.0, (up - 0.25 * p.x) / 9.0));
    colour = mix(colour, vec3f(0.80, 0.84, 0.88), 0.30 * smoothstep(0.48, 0.80, veil) * smoothstep(20.0, 60.0, up));
  }
  return colour;
}

// What stands and lies on the land is drawn once onto strips that repeat, and every picture only moves them on: a row of 12 or
// 17 plots, trees and hills come round again after some 276 m on the screen, the fields after 2048 m. Two neighbours never show
// the same. A strip holds the light of what stands there, times how much of the pixel it takes; alpha is that share, and how
// much of it is a window on top.
const BOOM_WIDE = 276.0; // metres of the screen on the strips, side by side; runtime/field-air.ts sizes them so
const BOOM_HIGH = 60.0;
const BOOM_FIELDS = 2048.0;
// Of each: how far from the left it starts, in shares, how many metres down, how high it is on the strips, and the metres of the
// screen in a metre there.
const BOOM_ROW = 0u;
const BOOM_BACK_ROW = 1u;
const BOOM_WOODS = 2u;
const BOOM_HILLS = 5u;
const BOOM_GROUND = 6u;
const BOOM_STRIPS = array<vec4f, 7>(
  vec4f(0.0, 0.0, 22.0, 1.0), vec4f(0.0, 22.2, 15.4, 1.0),
  vec4f(0.0, 37.8, 1.7, 2.0), vec4f(0.0, 39.7, 3.3, 2.0), vec4f(0.0, 43.2, 5.7, 2.0), vec4f(0.0, 49.1, 10.5, 2.0),
  vec4f(0.5, 37.8, 22.0, 2.0),
);
const BOOM_LOW = -2.4; // from where a row of plots is on its strip, in its own metres
const BOOM_TREES = vec3f(0.17, 0.33, 0.58); // how large the rows of trees along the fields are

// A strip `along` of its length, from 0 to 1 and round again, and `up` metres of the screen over its lower edge.
fn boom_strip(which: u32, along: f32, up: f32) -> vec4f {
  let strip = BOOM_STRIPS[which];
  let size = vec2f(textureDimensions(airAhead));
  let dot_ = BOOM_WIDE / size.x;
  let wide = size.x / strip.w;
  return textureSampleLevel(airAhead, airLinear, vec2f(
    strip.x * size.x + 1.0 + fract(along) * (wide - 2.0),
    clamp((strip.y + strip.z - up / strip.w) / dot_, strip.y / dot_ + 0.5, (strip.y + strip.z) / dot_ - 0.5),
  ) / size, 0.0);
}
@fragment
fn boom_strips(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let wide = BOOM_WIDE / air.strip.x;
  let down = pixel.y * wide;
  for (var k = 0u; k < 7u; k++) {
    let strip = BOOM_STRIPS[k];
    let share = pixel.x / air.strip.x - strip.x;
    if (down < strip.y || down > strip.y + strip.z || share < 0.0 || share * strip.w > 1.0) {
      continue;
    }
    let along = (share * air.strip.x - 1.0) / (air.strip.x / strip.w - 2.0);
    let up = (strip.y + strip.z - down) * strip.w;
    let dot_ = wide * strip.w;
    if (k == BOOM_ROW) { return boom_plots(vec2f(along * 12.0 * BOOM_LOT, up + BOOM_LOW), 0.0, 12.0, dot_); }
    if (k == BOOM_BACK_ROW) { return boom_plots(vec2f(along * 17.0 * BOOM_LOT, up / 0.7 + BOOM_LOW), 90.0, 17.0, dot_ / 0.7); }
    // Where a strip comes round again its end runs into its beginning.
    let last = max(along - 1.0, -1.0);
    if (k == BOOM_GROUND) {
      let near = boom_ground(vec2f(along * BOOM_FIELDS, up - 2.0 * strip.z), dot_);
      if (along < 0.995) { return near; }
      return mix(near, boom_ground(vec2f(last * BOOM_FIELDS, up - 2.0 * strip.z), dot_), smoothstep(0.995, 1.0, along));
    }
    if (k == BOOM_HILLS) {
      return mix(boom_hills(vec2f(along * BOOM_WIDE, up), dot_), boom_hills(vec2f(last * BOOM_WIDE, up), dot_), smoothstep(0.88, 1.0, along));
    }
    let row = k - BOOM_WOODS;
    let s = BOOM_TREES[row];
    return mix(boom_trees(vec2f(along * BOOM_WIDE, up) / s - vec2f(0.0, 1.5), row, dot_ / s),
      boom_trees(vec2f(last * BOOM_WIDE, up) / s - vec2f(0.0, 1.5), row, dot_ / s), smoothstep(0.88, 1.0, along));
  }
  return vec4f(0.0);
}
fn boom_put(under: vec4f, colour: vec3f, cover: f32) -> vec4f {
  return vec4f(mix(under.rgb, colour, cover), under.a + (1.0 - under.a) * cover);
}
fn boom_over(behind: vec3f, strip: vec4f, haze: vec3f, much: f32) -> vec3f {
  let cover = min(strip.a, 1.0);
  return behind * (1.0 - cover) + mix(strip.rgb, haze * cover, much);
}

// Wooded hills, further off and paler. `at` is over the horizon.
fn boom_hills(at: vec2f, dot_: f32) -> vec4f {
  var kept = vec4f(0.0);
  for (var k = 0; k < 3; k++) {
    let near = f32(k);
    let tall = vec3f(8.5, 4.0, 1.2)[k] + vec3f(9.0, 7.0, 3.4)[k] * country_octaves(vec2f(at.x / vec3f(62.0, 44.0, 23.0)[k] + 11.0 * near, 3.0)) +
      vec3f(0.12, 0.22, 0.45)[k] * country_octaves(vec2f(at.x / vec3f(0.8, 1.0, 1.1)[k], 8.0));
    let hill = smoothstep(-dot_, dot_, tall - at.y);
    if (hill > 0.0) {
      let deep = tall - at.y;
      let patch_ = country_octaves(vec2f(at.x / 9.0, 0.9 * deep + 5.0 * near));
      let own = mix(vec3f(0.085, 0.115, 0.05), vec3f(0.25, 0.235, 0.095), smoothstep(0.50, 0.62, patch_)) * (0.8 + 0.5 * country_octaves(vec2f(at.x / 1.3, deep)));
      kept = boom_put(kept, mix(own * (BOOM_SKY + 0.75 * BOOM_SUNLIGHT), boom_haze(0.0), vec3f(0.78, 0.60, 0.42)[k]), hill);
    }
  }
  return kept;
}
// The fields, the gardens round the houses and the lane: along them, and how far under the horizon.
fn boom_ground(place: vec2f, dot_: f32) -> vec4f {
  let s = max(-place.y / BOOM_EYE, 0.004);
  let at = vec2f(place.x, BOOM_FAR / s);
  let soft = vec2f(max(dot_ / s, 0.5), dot_ * BOOM_FAR / (BOOM_EYE * s * s));
  let green = vec3f(0.105, 0.155, 0.042) * (0.75 + 0.5 * country_noise(at / vec2f(2.7, 6.0)));
  let garden = smoothstep(224.0, 236.0, at.y) * smoothstep(330.0, 306.0, at.y + 20.0 * country_noise(vec2f(at.x / 30.0, 1.0)));
  // Clouds let the sun through in places.
  let sunny = 0.62 + 0.38 * smoothstep(0.40, 0.58, country_noise(at / vec2f(210.0, 330.0)));
  let colour = mix(country_fields(at, soft), green, garden) * (BOOM_SKY + 0.62 * BOOM_SUNLIGHT * sunny);
  return vec4f(boom_lane(colour, at, soft), 1.0);
}
// A country lane before the houses, with a pale kerb.
fn boom_lane(behind: vec3f, at: vec2f, soft: vec2f) -> vec3f {
  let off = abs(at.y - 0.80 * BOOM_FAR);
  let colour = mix(behind, vec3f(0.30, 0.29, 0.27) * (BOOM_SKY + 0.6 * BOOM_SUNLIGHT), 1.0 - smoothstep(9.0, 9.0 + soft.y, off));
  return mix(colour, vec3f(0.62, 0.58, 0.50), 0.75 * smoothstep(0.5 + 0.7 * soft.y, 0.5, abs(off - 8.0)));
}
// Rows of trees along the fields behind.
fn boom_trees(at: vec2f, row: u32, dot_: f32) -> vec4f {
  let k = f32(row);
  let patch_ = smoothstep(0.42, 0.66, country_noise(vec2f(at.x / 88.0 + 5.0 * k, 1.5 + k)));
  let depth = country_wood(at, 2.6 + 12.0 * patch_, 3.0 * k);
  let cover = smoothstep(-dot_, dot_, depth) * smoothstep(-0.7, 0.2, at.y + 0.5 * country_noise(vec2f(at.x / 1.7, 2.0)));
  if (cover <= 0.0) {
    return vec4f(0.0);
  }
  let leaf = country_octaves(at / 1.5);
  let above = country_octaves((at + vec2f(-0.55, 0.55)) / 1.5);
  let own = Stand(vec3f(0.075, 0.105, 0.032) * (0.35 + 1.1 * leaf) * (0.5 + 0.5 * smoothstep(-0.5, 4.0, at.y)), vec2f(-0.9, 0.9) * (leaf - above) * 1.3 + vec2f(0.0, 0.5 * exp(-depth / 1.6)), 0.0, cover);
  return vec4f(boom_lit(own) * cover, cover);
}
// A row of `lots` plots: a house or trees on each, with a hedge between them.
fn boom_plots(at: vec2f, seed: f32, lots: f32, fine: f32) -> vec4f {
  var kept = vec4f(0.0);
  let along = at.x / BOOM_LOT;
  let lot = floor(along);
  let round_ = lot - lots * floor(lot / lots);
  let kind = boom_kind(round_ + seed);
  let own = vec2f((along - lot - 0.5) * BOOM_LOT, at.y);
  let built = kind.z < 0.72;
  let size = country_house_size(fract(kind * 1.31));
  // Long shadows on the grass, away from the sun.
  if (built && at.y < 0.6) {
    let cast_ = max(abs(own.x - 1.6 + 1.5 * at.y) - size.half_ - 1.0, -at.y - 2.2);
    kept = boom_put(kept, vec3f(0.0), 0.52 * smoothstep(0.5, -0.5, cast_) * smoothstep(0.3, 0.0, at.y) * smoothstep(11.5, 8.5, own.x));
  }
  // The gardens' hedge, behind the houses.
  let hedge = 1.55 + 0.5 * country_octaves(vec2f(at.x / 1.3, 2.0 + seed)) - at.y;
  if (hedge > -0.3 && country_hash(vec2f(round_, 71.0 + seed)) > 0.25) {
    let leaf = country_octaves(at / 0.42);
    let bush = Stand(vec3f(0.07, 0.10, 0.03) * (0.4 + leaf), vec2f(-0.8, 0.8) * (leaf - country_octaves((at + vec2f(-0.15, 0.15)) / 0.42)) + vec2f(0.0, 0.5 * exp(-hedge / 0.4)), 0.0,
      smoothstep(-0.1 - fine, 0.1 + fine, hedge) * smoothstep(-0.3, 0.1, at.y));
    kept = boom_put(kept, boom_lit(bush), bush.cover);
  }
  var glass = 0.0;
  if (built) {
    let house = country_house(own, fract(kind * 1.31), fine);
    let sky = mix(vec3f(0.10, 0.13, 0.16), vec3f(0.42, 0.48, 0.52), smoothstep(0.35, 0.75, country_noise(own * vec2f(0.5, 0.9) + round_ + seed)));
    kept = boom_put(kept, mix(boom_lit(house), sky, house.glass), house.cover);
    glass = house.glass * house.cover;
  }
  // Trees stand on the bounds between two plots, or in the middle of an empty one. One hides where the row comes round again.
  let bound_ = floor(along + 0.5);
  let edge = bound_ - lots * floor(bound_ / lots);
  let grown = select(country_hash(vec2f(edge, 23.0 + seed)), 0.9, edge == 0.0);
  if (grown > 0.42) {
    let tree = country_tree(vec2f(at.x - (bound_ + 0.16 * (grown - 0.7)) * BOOM_LOT, at.y), 6.0 + 11.0 * (grown - 0.42), 7.0 * edge + seed, fine);
    kept = boom_put(kept, boom_lit(tree), tree.cover);
    glass *= 1.0 - tree.cover;
  }
  if (!built) {
    let tree = country_tree(vec2f(own.x - 4.0 * (kind.y - 0.5), at.y), 11.0 + 6.0 * kind.x, 5.0 * round_ + seed, fine);
    kept = boom_put(kept, boom_lit(tree), tree.cover);
  }
  // Shrubs and flowers before the walls, 8 to a plot.
  let shrub = 8.0 * along;
  let which = country_hash(vec2f(floor(shrub) - 8.0 * lots * floor(along / lots), 50.0 + seed));
  if (which > 0.5 && at.y < 2.6) {
    let q = vec2f((fract(shrub) - 0.5) * 2.9, at.y - 0.45 * which) / (vec2f(1.25, 1.35) * which);
    let leaf = country_octaves(at / 0.36);
    let depth = 1.0 - dot(q, q) + 0.8 * (leaf - 0.5);
    let bloom_ = step(0.86, country_noise(at / 0.16)) * step(0.72, which);
    let bush = Stand(mix(vec3f(0.085, 0.12, 0.035) * (0.35 + 1.1 * leaf), vec3f(0.62, 0.42, 0.44), bloom_), clamp(0.6 * q + vec2f(-0.9, 0.9) * (leaf - country_octaves((at + vec2f(-0.13, 0.13)) / 0.36)), vec2f(-0.65), vec2f(0.65)), 0.0,
      smoothstep(-0.06 - 1.5 * fine, 0.06 + 1.5 * fine, depth) * smoothstep(-0.35, 0.0, at.y));
    kept = boom_put(kept, boom_lit(bush), bush.cover);
    glass *= 1.0 - bush.cover;
  }
  return vec4f(kept.rgb, kept.a + glass);
}

// What lies behind the air at `p`, before the sky there.
fn boom_view(p: vec2f, sky: vec3f) -> vec3f {
  let ran = 100.0 * air.things[1].z;
  var colour = sky;
  let up = p.y - BOOM_EYE;
  if (up > 21.0) {
    return colour;
  }
  let haze = boom_haze(p.x);
  if (up < 0.0) {
    let s = max(-up / BOOM_EYE, 0.004);
    let at = vec2f(p.x / s - ran, BOOM_FAR / s);
    colour = boom_strip(BOOM_GROUND, at.x / BOOM_FIELDS, up + 44.0).rgb;
    if (s > 0.2) {
      colour *= mix(1.0, 0.55 + 0.9 * country_octaves(vec2f(at.x / 0.5, at.y / 3.6)), smoothstep(0.2, 0.8, s) * select(1.0, 0.35, abs(at.y - 0.80 * BOOM_FAR) < 9.0));
    }
    colour = mix(colour, haze, 0.62 * exp(-s / 0.16));
  } else {
    let hills = boom_strip(BOOM_HILLS, (p.x - 0.05 * ran) / BOOM_WIDE, up);
    colour = colour * (1.0 - hills.a) + hills.rgb * mix(vec3f(1.0), haze / boom_haze(0.0), 0.6);
  }
  for (var k = 0u; k < 3u; k++) {
    let s = BOOM_TREES[k];
    let over = p.y - BOOM_EYE * (1.0 - s) + 1.5 * s;
    if (over > 0.0 && over < 19.5 * s) {
      colour = boom_over(colour, boom_strip(BOOM_WOODS + k, (p.x / s - ran) * s / BOOM_WIDE, over), haze, vec3f(0.42, 0.25, 0.08)[k]);
    }
  }
  // Farms and houses behind the lane, then those that stand under the jet.
  colour = boom_row(colour, p, BOOM_BACK_ROW, haze);
  return boom_row(colour, p, BOOM_ROW, haze);
}

// A row of plots in this moment: the bang rattles the houses, and people look out.
fn boom_row(behind: vec3f, p: vec2f, which: u32, haze: vec3f) -> vec3f {
  let front = which == BOOM_ROW;
  let s = select(0.70, 1.0, front);
  let seed = select(90.0, 0.0, front);
  let lots = select(17.0, 12.0, front);
  let ran = 100.0 * air.things[1].z;
  let at = vec2f(p.x / s - ran, (p.y - BOOM_EYE * (1.0 - s)) / s);
  if (at.y > 19.5 || at.y < BOOM_LOW) {
    return behind;
  }
  let lot = floor(at.x / BOOM_LOT);
  let own = vec2f(at.x - (lot + 0.5) * BOOM_LOT, at.y);
  // Seconds since the first shock came over a plot. It comes over the ground behind a little later.
  let speed = air.things[1].w;
  let shock = 100.0 * (air.things[1].x - 0.5);
  let since = ((lot + 0.5) * BOOM_LOT + ran - shock) * 0.01 / speed - select(0.5, 0.0, front);
  let shake = step(0.0, since) * exp(-2.6 * max(since, 0.0)) * smoothstep(11.5, 9.0, abs(own.x));
  let there = vec2f(at.x - 0.22 * sin(46.0 * since) * max(at.y, 0.0) / 7.0 * shake, at.y - 0.12 * abs(sin(31.0 * since)) * shake * smoothstep(0.0, 1.0, at.y));
  var strip = boom_strip(which, there.x / (lots * BOOM_LOT), (there.y - BOOM_LOW) * s);
  if (since > 0.0 && strip.a > 1.0) {
    let pane = vec2f(floor((own.x + 0.5 * country_house_size(fract(boom_kind(lot - lots * floor(lot / lots) + seed) * 1.31)).side) / 2.45 + 0.5), step(2.6, at.y));
    let chance = pane + 3.0 * (lot + seed);
    let lit = smoothstep(0.25, 0.5, since - 0.7 * country_hash(chance)) * step(0.25, country_hash(chance + 31.0));
    strip = vec4f(mix(strip.rgb, vec3f(1.7, 1.08, 0.42), lit * min(strip.a - 1.0, 1.0)), strip.a);
  }
  var colour = boom_over(behind, strip, haze, select(0.16, 0.0, front));
  // Birds of the houses beside may be over this one.
  if (front) {
    for (var k = -1.0; k < 2.0; k += 1.0) {
      let home = boom_kind(lot + k - lots * floor((lot + k) / lots));
      if (home.z < 0.40) {
        colour = boom_birds(colour, own - vec2f(k * BOOM_LOT, 0.0), country_house_size(fract(home * 1.31)), lot + k, since + k * BOOM_LOT * 0.01 / speed, boom_dot);
      }
    }
  }
  return colour;
}

// They sit on the ridge until the bang.
fn boom_birds(behind: vec3f, at: vec2f, home: House, lot: f32, since: f32, dot_: f32) -> vec3f {
  let gone = max(since - 0.05, 0.0);
  if (abs(at.x) > 6.0 + 7.0 * gone || at.y < home.ridge - 1.0 || gone > 3.4) {
    return behind;
  }
  var cover = 0.0;
  for (var k = 0.0; k < 6.0; k += 1.0) {
    let own = country_hash(vec2f(lot * 7.0 + k, 5.0));
    let sat = vec2f((k - 2.5) * mix(0.9, 0.35, home.gable) + 0.3 * own, home.ridge + 0.22 - home.gable * abs(k - 2.5) * 0.33);
    let climb = 11.0 * gone / (1.0 + 0.25 * gone);
    let p = at - sat - vec2f((own - 0.5) * 9.0 * gone, climb * (0.7 + 0.6 * own));
    if (gone > 0.0) {
      let flap = sin(26.0 * gone + 9.0 * own);
      cover = max(cover, air_cover(max(abs(p.y - 0.7 * flap * abs(p.x)) - 0.07 * (1.0 - abs(p.x) / 0.5), abs(p.x) - 0.42), dot_));
    } else {
      cover = max(cover, air_cover(length(p * vec2f(1.0, 0.75)) - 0.12, dot_));
    }
  }
  return mix(behind, vec3f(0.035, 0.036, 0.042), cover * (1.0 - smoothstep(2.6, 3.4, gone)));
}

// The sky stands still, as it is far away, and is kept.
@fragment
fn boom_backdrop(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy * air.shrink);
  return vec4f(boom_sky(100.0 * vec2f(world.x - 0.5, air.ground - world.y)), 1.0);
}

// The land and the sky as they are seen through the air at a pixel of the view.
fn boom_seen(pixel: vec2f, world: vec2f) -> vec3f {
  let up = air.ground - world.y;
  let p = vec2f(100.0 * (world.x - 0.5), 100.0 * up);
  if (up <= 0.0) {
    return boom_view(p, vec3f(0.0));
  }
  let cell = air_cell(world);
  let gas = air_at(cell);
  // Far more than the eye would see.
  let bend = gas.xy / (0.012 + length(gas.xy));
  let moved = mix(0.05, 1.4, smoothstep(8.0, 30.0, p.y)) * bend;
  let sky = textureSampleLevel(airLight, airLinear, (pixel + moved / boom_dot) / view.transform1.yz, 0.0).rgb;
  var colour = boom_view(vec2f(p.x + moved.x, max(p.y - moved.y, 0.0)), sky);
  colour *= clamp(1.0 + 0.9 * dot(bend, vec2f(-0.86, 0.5)), 0.2, 2.0);
  // The air cools where it thins: a cloud that stands still beside the jet while the air runs through it.
  let fog = air_fog(cell, vec2f(-3.5, -5.0));
  return mix(colour, vec3f(0.50, 0.58, 0.68) + vec3f(0.52, 0.42, 0.26) * exp(-0.6 * fog.y), fog_cover(fog.x, 0.2));
}

// What is soft: the sky and the tops of the hills.
@fragment
fn boom_air(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = at.xy * air.shrink;
  let world = v_world(pixel);
  boom_dot = 100.0 * length(v_world(pixel + vec2f(1.0, 0.0)) - world);
  let up = air.ground - world.y;
  if (air.knife > 0.5) {
    return vec4f(select(air_bare(air_at(air_cell(world)), pixel), air_solid(), up <= 0.0), 1.0);
  }
  if (up < BOOM_NEAR - 0.04 * air.shrink.x * boom_dot) {
    return vec4f(0.0);
  }
  return vec4f(max(boom_seen(pixel, world), vec3f(0.0)), 1.0);
}

@fragment
fn boom_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  boom_dot = 100.0 * dot_;
  let shadow = air.knife > 0.5;
  var colour: vec3f;
  if (!shadow && air.ground - world.y < BOOM_NEAR) {
    colour = boom_seen(pixel.xy, world);
  } else {
    colour = textureSampleLevel(airBackdrop, airLinear, pixel.xy / view.transform1.yz, 0.0).rgb;
  }
  let jet = air.things[0];
  let away = 100.0 * (world - jet.xy);
  if (jet.w > 0.0 && dot(away, away) < 400.0) {
    let c = cos(jet.z);
    let s = sin(jet.z);
    // In metres, the nose at -8.5 and up above 0.
    let p = vec2f(c * away.x + s * away.y, s * away.x - c * away.y);
    let plane = boom_jet(p, 100.0 * dot_);
    colour = mix(colour, select(boom_metal(plane, p), air_solid(), shadow), plane.cover);
    if (!shadow) {
      // The flame behind the nozzle, with its shock diamonds.
      let x = p.x - 8.35;
      if (x > 0.0 && x < 5.0) {
        let y = abs(p.y + 0.02);
        let wide = 0.40 * (1.0 - 0.13 * x);
        let beat = fract(x / 0.85);
        let diamond = exp(-pow((beat - 0.35) / 0.2, 2.0) - pow(y / (0.24 * (1.0 - 0.7 * abs(beat - 0.35)) * (1.0 - 0.12 * x)), 2.0));
        let body = exp(-pow(y / wide, 2.0));
        colour += (vec3f(1.0, 0.42, 0.13) * 0.62 * body + vec3f(1.5, 1.25, 1.1) * 0.9 * diamond) * exp(-x / 1.5) * smoothstep(5.0, 3.0, x);
      }
    }
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}

fn boom_metal(what: Stand, p: vec2f) -> vec3f {
  let n = vec3f(what.lean, sqrt(max(0.0, 1.0 - dot(what.lean, what.lean))));
  let shine = pow(max(dot(n, normalize(BOOM_SUN + vec3f(0.0, 0.0, 1.0))), 0.0), 28.0);
  let land = vec3f(0.17, 0.15, 0.075) * max(0.0, -n.y);
  let paint = what.colour * (BOOM_SKY * (0.75 + 0.5 * n.y) + land + 0.8 * BOOM_SUNLIGHT * stand_lit(what.lean, BOOM_SUN)) + 0.16 * BOOM_SUNLIGHT * shine;
  // Glass shows the sky and the sun in it.
  let glass = mix(vec3f(0.02, 0.028, 0.036), vec3f(0.42, 0.56, 0.68), smoothstep(-0.2, 0.9, n.y)) + 1.3 * BOOM_SUNLIGHT * shine;
  return mix(paint, glass, what.glass);
}

// Between the points a corner at a time: what a line through (x0, y0) and (x1, y1) has at x.
fn boom_line(x: f32, x0: f32, y0: f32, x1: f32, y1: f32) -> f32 {
  return y0 + (y1 - y0) * clamp((x - x0) / (x1 - x0), 0.0, 1.0);
}
fn boom_part(under: Stand, colour: vec3f, lean: vec2f, distance_: f32, dot_: f32) -> Stand {
  return stand_over(under, colour, lean, 0.0, air_cover(distance_, dot_));
}
// A strip between two edges that runs from the root to the tip of a wing or fin: `v` goes from 0 to 1 along it.
fn boom_blade(p: vec2f, root: vec3f, tip: vec3f) -> f32 {
  let v = (p.y - root.z) / (tip.z - root.z);
  let from_ = mix(root.x, tip.x, v);
  let to = mix(root.y, tip.y, v);
  return max(max(from_ - p.x, p.x - to) * 0.8, (abs(v - 0.5) - 0.5) * abs(tip.z - root.z));
}

// A fighter with one engine and a delta wing, seen from its left and a little from below, 17 m from the probe to the nozzle.
fn boom_jet(p: vec2f, dot_: f32) -> Stand {
  var jet = stand_none();
  let grey = vec3f(0.36, 0.385, 0.41);
  // The fin, with its rudder.
  let fin = boom_blade(p, vec3f(3.3, 7.7, 0.55), vec3f(6.55, 8.35, 3.35));
  jet = boom_part(jet, grey * 0.94, vec2f(-0.12, 0.08), fin, dot_);
  jet = boom_part(jet, grey * 0.55, vec2f(0.0), max(fin, abs(p.x - (7.0 + 0.24 * (p.y - 0.55))) - 0.025), dot_);
  jet = boom_part(jet, vec3f(0.16), vec2f(0.0), max(fin, abs(p.y - 3.18) - 0.17), dot_);
  // The body: its upper and lower outline, round between them.
  let x = p.x;
  let nose = clamp((x + 8.45) / 4.4, 0.0, 1.0);
  let round_ = pow(max(nose * (2.0 - nose), 0.0), 0.8);
  let top = 0.82 * round_ - boom_line(x, 4.0, 0.0, 8.0, 0.26) + 0.10 * smoothstep(-3.4, -1.6, x);
  let low = -0.74 * round_ - 0.10 * smoothstep(-3.6, -2.2, x) + boom_line(x, 3.0, 0.0, 8.0, 0.30);
  let mid = 0.5 * (top + low);
  let half_ = max(0.5 * (top - low), 0.001);
  let hull = max(max(p.y - top, low - p.y), max(-8.45 - x, x - 7.7));
  let around = clamp((p.y - mid) / half_, -0.99, 0.99);
  let slope = -0.32 * (1.0 - nose);
  var skin = grey * (0.94 + 0.12 * country_octaves(p * vec2f(0.9, 3.0)));
  // Panels and their seams, a dark radome, stains behind the engine.
  let seam = min(min(abs(x + 5.9), abs(x + 1.4)), min(min(abs(x - 1.9), abs(x - 4.6)), abs(p.y - mid + 0.42 * half_)));
  skin *= 1.0 - 0.35 * (1.0 - smoothstep(0.012, 0.012 + dot_, seam)) * step(-5.95, x);
  skin = mix(skin, grey * 0.66, step(x, -5.95));
  skin = mix(skin, vec3f(0.23, 0.215, 0.20), smoothstep(5.6, 7.6, x) * 0.7);
  jet = boom_part(jet, skin, vec2f(slope, around * 0.92), hull, dot_);
  // The probe on its nose.
  jet = boom_part(jet, vec3f(0.3), vec2f(0.0, 0.3), air_box(p - vec2f(-8.55, 0.0), vec2f(0.32, 0.022)), dot_);
  // The canopy, one frame across it.
  let c = (x + 3.95) / 1.75;
  let hood = 0.60 * pow(max(0.0, 1.0 - c * c), 0.62) * (1.0 - 0.22 * c);
  let sill = top - 0.16;
  let glass = max(p.y - sill - hood, max(sill - p.y, abs(x + 3.95) - 1.75));
  let bulge = clamp((p.y - sill) / max(hood, 0.05), 0.0, 1.0);
  jet = stand_over(jet, vec3f(0.05), vec2f(-0.5 * c * -1.0, 0.25 + 0.68 * bulge), 1.0, air_cover(glass, dot_));
  jet = boom_part(jet, grey * 0.7, vec2f(0.0, 0.5), max(glass, min(abs(x + 4.75) - 0.035, abs(p.y - sill - 0.02) - 0.03)), dot_);
  // The pilot's helmet in it.
  jet = boom_part(jet, vec3f(0.42, 0.41, 0.38), vec2f(-0.3, 0.5), max(length(p - vec2f(-3.75, sill + 0.22)) - 0.15, glass + 0.05), dot_);
  // The intake stands off the body, dark in front, and throws a shadow on it.
  let duct = max(boom_line(x, -2.3, 0.0, 1.8, 1.0), 0.0);
  let cheek = max(max(-2.35 - 0.22 * (p.y + 0.2) - x, x - 2.6), max(p.y - 0.26 + 0.12 * duct, -0.62 - p.y + 0.05 * duct));
  jet = boom_part(jet, vec3f(0.035), vec2f(0.0), max(cheek - 0.03, x + 2.1 + 0.22 * (p.y + 0.2)), dot_);
  jet = boom_part(jet, grey * (0.98 - 0.12 * duct), vec2f(0.0, clamp(1.6 * (p.y + 0.18), -0.8, 0.8)), max(cheek, -2.17 - 0.22 * (p.y + 0.2) - x), dot_);
  // A small wing ahead of the big one.
  let canard = boom_blade(p, vec3f(-2.05, -0.35, 0.24), vec3f(-1.0, -0.55, 0.44));
  jet = boom_part(jet, grey * 1.05, vec2f(0.0, 0.75), canard, dot_);
  // The near wing: from below it is a dark blade that rises a little to its tip, with a rocket on the rail.
  let wing = boom_blade(p, vec3f(-1.5, 7.0, -0.34), vec3f(4.35, 6.25, 0.10));
  let shade = max(max(abs(p.y + 0.46 - 0.05 * x) - 0.10, -1.2 - x), x - 6.9);
  jet = boom_part(jet, grey * 0.50, vec2f(0.0, -0.4), max(shade, hull), dot_);
  jet = boom_part(jet, grey * 0.62, vec2f(0.0, -0.55), wing, dot_);
  jet = boom_part(jet, grey * 1.25, vec2f(-0.35, 0.75), max(wing, -(p.y + 0.34 - 0.0752 * (x + 1.5)) - 0.035), dot_);
  jet = boom_part(jet, grey * 0.4, vec2f(0.0), max(wing, abs(x - 6.0 + 0.6 * p.y) - 0.025), dot_);
  let store = vec2f(x - 5.0, p.y - 0.10);
  jet = boom_part(jet, vec3f(0.60, 0.61, 0.60), vec2f(0.0, clamp(store.y / 0.085, -0.9, 0.9)), max(abs(store.y) - 0.085 * sqrt(clamp((store.x + 1.55) / 0.5, 0.0, 1.0)), abs(store.x) - 1.55), dot_);
  jet = boom_part(jet, vec3f(0.42), vec2f(0.0), max(abs(store.y) - 0.21 + 0.25 * max(0.0, 1.35 - store.x), abs(store.x - 1.36) - 0.19), dot_);
  // Petals of the nozzle, and the glow in it.
  let end = max(abs(p.y + 0.02) - boom_line(x, 7.6, 0.56, 8.4, 0.43), abs(x - 8.02) - 0.42);
  jet = boom_part(jet, vec3f(0.15, 0.135, 0.125) * (0.7 + 0.5 * step(0.5, fract(6.0 * asin(clamp((p.y + 0.02) / 0.58, -1.0, 1.0))))), vec2f(0.0, clamp((p.y + 0.02) / 0.56, -0.95, 0.95)), end, dot_);
  return jet;
}
