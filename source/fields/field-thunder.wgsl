// After field-air.wgsl: an alpine valley at late dusk under a thundercloud. The fronts of the sound run over it, light up the
// slopes they hit and shake the village, and the part of the bolt that the microphone hears at this moment glows again.
// Sky, cloud and far ranges (thunder_backdrop) and all that stands near (thunder_land) are drawn once and kept (air.still);
// each frame only lights them.
// air.words.x is the first word of what the solver publishes for the picture (`sound_output` in fields/grid-sound.wgsl).
// things[0]: world units a second of sound, metres in a world unit, the width of the sound's pulse in cells, the seconds a
// bolt grows. things[1]: where the microphone hears, and how it glows since the thunder came. things[2] to [5]: a strike each; its light's
// place in the world's x and above the ground, the seconds since its flash and how bright it is now. things[6] to [9]: where
// each one's lowest light is, in metres right of the picture's middle and above the ground, and the point of its channel that a
// second line starts with, 0 for none. things[10] and [11]: a mountain
// each, its place in those metres and its size. From things[12] on 16 points along each strike's main channel, two in each, and from
// things[44] on each strike's 16 points down the mountains' faces (model/thunder-echo.ts).

const THUNDER_STRIKES = 4u;
const THUNDER_FRONT = vec3f(0.55, 0.82, 1.0);
const THUNDER_HEARD = vec3f(1.0, 0.56, 0.16);
const THUNDER_LIGHT = vec3f(0.74, 0.82, 1.0);

// The nodes that the picture counts in are those of the bolts' marks, two each way to a cell of the sound.
fn thunder_index(at: vec2i) -> u32 {
  let size = vec2i(i32(air.x.w), i32(air.y.w)) / 2;
  let p = clamp(at, vec2i(0), size - 1);
  return u32(p.y * size.x + p.x);
}
fn thunder_plane(plane: u32) -> u32 {
  return air.words.x + plane * (u32(air.x.w) * u32(air.y.w) / 4u);
}
fn thunder_word(plane: u32, at: vec2i) -> f32 {
  return airWords[thunder_plane(plane) + thunder_index(at >> vec2u(1u))];
}
fn thunder_between(plane: u32, at: vec2i) -> f32 {
  let low = (at - 1) >> vec2u(1u);
  let part = 0.25 + 0.5 * vec2f((at + 1) & vec2i(1));
  let base = thunder_plane(plane);
  let left = mix(airWords[base + thunder_index(low)], airWords[base + thunder_index(low + vec2i(0, 1))], part.y);
  let right = mix(airWords[base + thunder_index(low + vec2i(1, 0))], airWords[base + thunder_index(low + 1)], part.y);
  return mix(left, right, part.x);
}
// How far the four bolts are from a node, and with 1 what their nearest pieces are.
fn thunder_mark(what: u32, at: vec2i) -> u32 {
  let size = vec2i(i32(air.x.w), i32(air.y.w));
  let p = clamp(at, vec2i(0), size - 1);
  return u32(airWords[thunder_plane(4u + 4u * what) + u32(p.y * size.x + p.x)]);
}
fn thunder_node(cell: vec2f) -> vec2f {
  return thunder_metres(vec2f((cell.x - air.x.z) / air.x.x, (cell.y - air.y.z) / air.y.y));
}
// Of a node, from its second number on: the latest front, which rock takes from the air beside it; the land's depth; and
// below 0 the depth of the land the thunder found.
@fragment
fn thunder_gather(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let at = vec2i(pixel.xy);
  let now = thunder_between(2u, at) - thunder_carve(thunder_node(vec2f(at))).x;
  let found = now + thunder_between(3u, at);
  var latest = thunder_word(1u, at);
  if (found > 0.0 && found < 40.0) {
    for (var k = 0; k < 24; k++) {
      let far = 2 + 3 * (k / 8);
      let turn = 0.7854 * f32(k % 8);
      latest = max(latest, thunder_word(1u, at + vec2i(round(f32(far) * vec2f(cos(turn), sin(turn))))));
    }
  }
  return vec4f(0.0, latest, clamp(now, -60.0, 60.0), -clamp(found, 0.0, 60.0) / 60.0);
}

// Over tiles of THUNDER_TILE nodes: how strong the sound is, the mean square of its change, how bright the bolts burn and
// whether one is near.
const THUNDER_TILE = 4.0;
@fragment
fn thunder_tiles(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let first = vec2i(THUNDER_TILE * floor(pixel.xy));
  var sum = 0.0;
  for (var k = 0; k < 4; k++) {
    let change = thunder_word(0u, first + 2 * vec2i(k & 1, k >> 1u));
    sum += change * change;
  }
  let middle = first + 2;
  let far = thunder_mark(0u, middle);
  let lit = thunder_mark(1u, middle);
  var near_ = 0.0;
  var glow = 0.0;
  for (var k = 0u; k < THUNDER_STRIKES; k++) {
    let code = (far >> (6u * k)) & 63u;
    if (code < 63u && thunder_runs(air.things[2u + k].z)) {
      near_ = 1.0;
      let near = f32(code) / 62.0;
      let off = 60.0 * near * near;
      glow += thunder_burning(k, (lit >> (6u * k)) & 63u) * exp(-off * off / 50.0);
    }
  }
  return vec4f(0.25 * sum, min(glow, 6.0), near_, 1.0);
}
// The same a little wider.
@fragment
fn thunder_around(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  var sum = vec4f(0.0);
  for (var k = 0; k < 25; k++) {
    let off = vec2f(vec2i(k % 5, k / 5) - 2);
    sum += exp(-0.3 * dot(off, off)) *
      textureSampleLevel(airState, airLinear, (pixel.xy + 1.8 * off) / vec2f(textureDimensions(airState)), 0.0);
  }
  return sum / 9.6;
}
// How far behind a front its light has gone, in metres.
const THUNDER_FADE = 130.0;
// The ways sound takes to a place, each a picture under the next in airAhead: straight from the channel; off the left
// mountain's face and off the right one's; off one and then the other, ending at each; and for a flash in the clouds off the
// ground. Each holds how far each strike's front still has to come that way to a tile, in metres. It changes so evenly that
// the picture may read it between the tiles.
const THUNDER_WAYS = 6.0;
const THUNDER_FACE = 8u;
fn thunder_point(k: u32, i: u32) -> vec4f {
  return air.things[44u + 2u * THUNDER_FACE * k + i];
}
// What the main channel sends runs the same way everywhere.
fn thunder_straight(k: u32, p: vec2f) -> f32 {
  var least = 1e9;
  var from_ = air.things[12u + 8u * k].xy;
  for (var i = 1u; i < 16u; i++) {
    let both = air.things[12u + 8u * k + i / 2u];
    let to = select(both.xy, both.zw, (i & 1u) == 1u);
    let way = to - from_;
    let off = p - from_ - saturate(dot(p - from_, way) / max(dot(way, way), 1.0)) * way;
    if (i != u32(air.things[6u + k].z)) {
      least = min(least, dot(off, off));
    }
    from_ = to;
  }
  return sqrt(least);
}
// `echoPath` in model/thunder-echo.ts: by way of one mountain's face, once or after the other one.
fn thunder_back(k: u32, mountain: u32, second: bool, p: vec2f) -> f32 {
  var least = 1e9;
  var a = thunder_point(k, THUNDER_FACE * mountain);
  for (var i = 1u; i < THUNDER_FACE; i++) {
    let b = thunder_point(k, THUNDER_FACE * mountain + i);
    let here = select(a.z, a.w, second);
    let there = select(b.z, b.w, second);
    if (here >= 0.0 && there >= 0.0) {
      let long_ = length(b.xy - a.xy);
      let dir = (b.xy - a.xy) / long_;
      let along = dot(p - a.xy, dir);
      let off = abs((p.x - a.x) * dir.y - (p.y - a.y) * dir.x);
      let slope = clamp((there - here) / long_, -0.98, 0.98);
      let from_ = clamp(along - slope * off / sqrt(1.0 - slope * slope), 0.0, long_);
      least = min(least, here + slope * from_ + length(vec2f(along - from_, off)));
    }
    a = b;
  }
  return least;
}
@fragment
fn thunder_ahead(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let high = ceil(air.y.w / THUNDER_TILE);
  let which = u32(pixel.y / high);
  let p = thunder_node(THUNDER_TILE * vec2f(pixel.x, pixel.y - f32(which) * high) - 0.5);
  var ahead = vec4f(200.0);
  for (var k = 0u; k < THUNDER_STRIKES; k++) {
    let age = air.things[2u + k].z;
    if (age <= 0.0 || !thunder_runs(age)) {
      continue;
    }
    var path = 1e9;
    if (which == 0u) {
      path = thunder_straight(k, p);
    } else if (which < 5u) {
      path = thunder_back(k, (which - 1u) & 1u, which > 2u, p);
    } else if (air.things[6u + k].y > 200.0) {
      path = thunder_straight(k, vec2f(p.x, -p.y));
    }
    ahead[k] = clamp(path - air.things[0].x * air.things[0].y * age, -200.0, 200.0);
  }
  return ahead;
}
// One scale for every front, so an echo is as faint as it is weak.
fn thunder_front(strength: f32) -> f32 {
  let square = strength * strength;
  return square * square / ((square + 0.02) * (square + 0.09));
}
fn thunder_wide(cell: vec2f) -> vec4f {
  return air_smooth(airLight, (cell - 0.5 * THUNDER_TILE + 0.5) / THUNDER_TILE);
}
// How bright the echoes are against the straight front: off one mountain, off both, off the ground.
const THUNDER_ECHO = 0.85;
const THUNDER_SECOND = 0.55;
const THUNDER_GROUND = 0.5;
fn thunder_way(cell: vec2f, which: f32) -> vec4f {
  let size = vec2f(textureDimensions(airAhead));
  let high = size.y / THUNDER_WAYS;
  let at = vec2f((cell.x + 0.5) / air.x.w * size.x, clamp((cell.y + 0.5) / air.y.w * high, 0.5, high - 0.5));
  return textureSampleLevel(airAhead, airLinear, vec2f(at.x, at.y + which * high) / size, 0.0);
}
// The front of each strike: a sharp edge with a short fade behind it, where there is sound at all and as bright as that is
// loud, so it weakens on its way. What comes back off a mountain or the ground is a thinner and fainter front of its own.
// What follows them is left to the microphone: drawn, those many weak waves are noise.
fn thunder_fronts(cell: vec2f, p: vec2f, strength: f32, pixels: f32) -> f32 {
  let loud = sqrt(max(strength, 0.0));
  if (loud <= 0.003) {
    return 0.0;
  }
  let ahead = thunder_way(cell, 0.0);
  let edge = max(1.5, 0.8 / pixels);
  let heard = smoothstep(0.003, 0.02, loud);
  let behind = max(-ahead, vec4f(0.0));
  var line = 0.0;
  if (!all((ahead > vec4f(edge)) | (ahead < vec4f(-THUNDER_FADE)))) {
    let fade = 0.74 * exp(-behind / (3.0 * edge)) + 0.26 * exp(-behind / 38.0) * (1.0 - smoothstep(vec4f(60.0), vec4f(THUNDER_FADE), behind));
    line = dot(fade, 1.0 - smoothstep(vec4f(-edge), vec4f(edge), ahead)) * min(0.12 + 2.3 * loud, 0.8);
  }
  // Several strikes at once: their echoes step back.
  var running = 0.0;
  for (var k = 0u; k < THUNDER_STRIKES; k++) {
    running += f32(thunder_runs(air.things[2u + k].z) && air.things[2u + k].z > 0.0);
  }
  let thin = max(1.0, 0.6 / pixels);
  var echo = vec4f(0.0);
  for (var which = 1u; which < 6u; which++) {
    let back = thunder_way(cell, f32(which));
    if (all((back > vec4f(thin)) | (back < vec4f(-70.0)))) {
      continue;
    }
    let late = max(-back, vec4f(0.0));
    var one = (0.8 * exp(-late / (3.0 * thin)) + 0.2 * exp(-late / 24.0)) * (1.0 - smoothstep(vec4f(-thin), vec4f(thin), back)) *
      // Close behind the straight front it is one with it.
      smoothstep(vec4f(30.0), vec4f(110.0), back - ahead);
    var gain = THUNDER_GROUND;
    if (which < 5u) {
      let mountain = (which - 1u) & 1u;
      gain = select(THUNDER_ECHO, THUNDER_SECOND, which > 2u);
      for (var k = 0u; k < THUNDER_STRIKES; k++) {
        let summit = thunder_point(k, THUNDER_FACE * mountain);
        let side = sign(thunder_point(k, THUNDER_FACE * mountain + THUNDER_FACE - 1u).x - summit.x);
        // It runs back from the face, and a low mountain sends less.
        one[k] *= smoothstep(-150.0, 0.0, side * (p.x - summit.x)) * smoothstep(100.0, 800.0, summit.y);
      }
    }
    echo = max(echo, gain * one);
  }
  for (var k = 0u; k < THUNDER_STRIKES; k++) {
    echo[k] *= 1.0 - smoothstep(13.0, 16.0, air.things[2u + k].z);
  }
  line += dot(echo, vec4f(1.0)) * min(0.1 + 2.3 * loud, 0.7) / (0.5 + 0.5 * max(running, 1.0));
  return line * heard;
}
fn thunder_all() -> f32 {
  return air.things[2].w + air.things[3].w + air.things[4].w + air.things[5].w;
}
// What a strike's light comes to in the scene: several at once do not wash it out.
fn thunder_light(own: f32) -> f32 {
  return own * 1.4 / (1.0 + 0.4 * thunder_all());
}
fn thunder_metres(world: vec2f) -> vec2f {
  return vec2f(world.x - 0.5, air.ground - world.y) * air.things[0].y;
}

// Noise from whole numbers: a hash of fractions may round otherwise on the two sides of a cell, which shows as a hard edge.
fn thunder_hash(p: vec2f) -> f32 {
  let at = vec2u(vec2i(floor(2.0 * p)));
  var h = (at.x * 0x9e3779b1u) ^ (at.y * 0x85ebca77u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 12u)) * 0x297a2d39u;
  return f32((h ^ (h >> 15u)) >> 8u) / 16777216.0;
}
fn thunder_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(thunder_hash(i), thunder_hash(i + vec2f(1.0, 0.0)), u.x),
    mix(thunder_hash(i + vec2f(0.0, 1.0)), thunder_hash(i + vec2f(1.0, 1.0)), u.x), u.y,
  );
}
fn thunder_octaves(p: vec2f) -> f32 {
  return 0.53 * thunder_noise(p) + 0.27 * thunder_noise(2.03 * p + 7.1) + 0.13 * thunder_noise(4.1 * p + 3.7) +
    0.07 * thunder_noise(8.3 * p + 1.9);
}
// Where a pixel of the view is in what was drawn once, from 0 to 1 across it, turned back at its edges.
fn thunder_still(pixel: vec2f) -> vec2f {
  let uv = (pixel * air.still.x + air.still.yz) / view.transform1.yz;
  return clamp(1.0 - abs(1.0 - abs(uv)), vec2f(0.0), vec2f(1.0) - 1.0 / view.transform1.yz) / air.still.w;
}
fn thunder_kept(pixel: vec2f) -> vec4f {
  return textureLoad(airFog, vec2i(thunder_still(pixel) * view.transform1.yz), 0);
}

// Sharp crests, as ridges and gullies have.
fn thunder_crests(p: vec2f) -> f32 {
  var sum = 0.0;
  var part = 0.55;
  var at = p;
  for (var k = 0; k < 4; k++) {
    let n = 1.0 - abs(2.0 * thunder_noise(at) - 1.0);
    sum += part * n * n;
    part *= 0.48;
    at = mat2x2f(1.7, 1.1, -1.1, 1.7) * at + 5.3;
  }
  return sum;
}
// Round heads as a towering cloud has: the nearest of scattered points, 1 on it.
fn thunder_heads(p: vec2f) -> f32 {
  let i = floor(p);
  var near = 1.0;
  for (var k = 0; k < 9; k++) {
    let c = i + vec2f(f32(k % 3), f32(k / 3)) - 1.0;
    let off = c + vec2f(thunder_hash(c), thunder_hash(c + 57.0)) - p;
    near = min(near, dot(off, off));
  }
  return 1.0 - sqrt(near);
}
// How thick the thundercloud is at a place in metres, below 0 where there is none.
fn thunder_cloud(p: vec2f) -> f32 {
  let wide = thunder_octaves(p / vec2f(760.0, 330.0) + 3.7);
  let bent = p + 90.0 * vec2f(thunder_noise(p / 260.0) - 0.5, thunder_noise(p / 260.0 + 9.0) - 0.5);
  let heads = 0.56 * thunder_heads(bent / vec2f(400.0, 210.0)) + 0.29 * thunder_heads(bent / vec2f(170.0, 104.0) + 4.0) +
    0.15 * thunder_heads(bent / vec2f(70.0, 48.0) + 8.0);
  return min((p.y - 1500.0) / 330.0, 0.75) + 0.8 * (wide - 0.5) + 1.0 * (heads - 0.42) + 0.10 * (thunder_octaves(p / 42.0) - 0.5);
}
// Cloud towers far behind, in the last light: their thickness.
fn thunder_tower(p: vec2f) -> f32 {
  let bent = p + 60.0 * vec2f(thunder_noise(p / 170.0) - 0.5, thunder_noise(p / 170.0 + 9.0) - 0.5);
  let heads = 0.52 * thunder_heads(bent / vec2f(230.0, 190.0) + 2.6) + 0.30 * thunder_heads(bent / vec2f(120.0, 98.0)) +
    0.18 * thunder_heads(bent / vec2f(54.0, 46.0));
  let top = 430.0 + 480.0 * exp(-pow((p.x + 380.0) / 330.0, 2.0)) + 330.0 * exp(-pow((p.x - 330.0) / 260.0, 2.0)) +
    260.0 * exp(-pow((p.x - 980.0) / 240.0, 2.0)) + 200.0 * exp(-pow((p.x + 1150.0) / 300.0, 2.0));
  return (top - p.y) / 210.0 + 1.1 * (heads - 0.55);
}

// Sky, cloud and the ranges behind the valley. Alpha says how a flash lights it: above 0 how thick the cloud is, below 0 how
// pale the far rock.
@fragment
fn thunder_backdrop(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let wide = air.shrink * air.still.w;
  let world = v_world(pixel.xy * wide);
  let soft = length(v_world((pixel.xy + vec2f(1.0, 0.0)) * wide) - world) * air.things[0].y;
  let p = thunder_metres(world);
  // The last light stands in a gap below the cloud.
  let glow = exp(-abs(p.y - 380.0) / 260.0) * (0.35 + 0.65 * exp(-pow((p.x + 250.0) / 1150.0, 2.0)));
  var colour = mix(vec3f(0.040, 0.070, 0.140), vec3f(0.020, 0.032, 0.072), smoothstep(500.0, 1500.0, p.y));
  colour += vec3f(0.95, 0.42, 0.19) * glow * glow + vec3f(0.07, 0.085, 0.10) * glow;
  let streak = thunder_octaves(vec2f(p.x / 1100.0 + 2.0, p.y / 95.0 + 0.0002 * p.x));
  colour = mix(colour, vec3f(0.060, 0.052, 0.085), 0.6 * smoothstep(0.50, 0.70, streak) * smoothstep(420.0, 640.0, p.y));
  let tower = thunder_tower(p);
  if (tower > -0.1 && p.y < 1700.0) {
    let side = thunder_tower(p + vec2f(-22.0, -9.0)) - tower;
    let lit = clamp(0.30 - 2.6 * side, 0.0, 1.0);
    let tone = mix(vec3f(0.040, 0.050, 0.092), vec3f(0.40, 0.205, 0.150), lit * smoothstep(1500.0, 350.0, p.y));
    colour = mix(colour, tone, 0.80 * smoothstep(0.0, 0.2, tower));
  }
  var alpha = 0.0;
  let cloud = thunder_cloud(p);
  if (cloud > 0.0) {
    let above = thunder_cloud(p + vec2f(14.0, 26.0));
    let below = thunder_cloud(p + vec2f(-24.0, -34.0));
    let relief = clamp(0.36 + 1.7 * (cloud - below), 0.0, 1.0);
    let hollow = clamp(0.5 + 1.2 * (cloud - above), 0.0, 1.0);
    let under = smoothstep(2050.0, 1330.0, p.y);
    // Its heads hang down, so the last light reaches them from below.
    let tone = mix(vec3f(0.011, 0.016, 0.034), vec3f(0.050, 0.062, 0.105), hollow) + vec3f(0.20, 0.085, 0.060) * under * relief * relief;
    let much = smoothstep(0.0, 0.22, cloud);
    colour = mix(colour, tone, much);
    alpha = much * clamp(cloud, 0.05, 2.0);
  }
  // Rain, in curtains that hang from the cloud.
  let lean = p.x + 0.16 * p.y;
  let curtain = exp(-pow((lean - 640.0) / 300.0, 2.0)) + 0.7 * exp(-pow((lean + 1050.0) / 210.0, 2.0));
  let thread = 0.55 + 0.45 * thunder_octaves(vec2f(lean / 34.0, p.y / 900.0));
  colour = mix(colour, vec3f(0.034, 0.046, 0.080), clamp(1.15 * curtain * thread, 0.0, 0.92) * smoothstep(1700.0, 1300.0, p.y));
  // Three ranges, each nearer one darker.
  for (var k = 0; k < 3; k++) {
    let near = f32(k);
    let wave = vec3f(610.0, 430.0, 280.0)[k];
    let from_ = p.x / wave + 11.7 * near + 1.3;
    let tall = vec3f(300.0, 190.0, 95.0)[k] + vec3f(520.0, 300.0, 165.0)[k] * thunder_crests(vec2f(from_, 2.0 + near));
    let deep = tall - p.y;
    if (deep < -2.0 * soft) {
      continue;
    }
    let cut = thunder_crests(vec2f((p.x + 0.35 * deep) / (0.36 * wave), deep / 330.0 + 3.0 * near));
    let slope = thunder_crests(vec2f((p.x + 12.0 + 0.35 * deep) / (0.36 * wave), deep / 330.0 + 3.0 * near)) - cut;
    let snow = smoothstep(0.0, 90.0, p.y - 330.0 + 120.0 * near + 260.0 * (cut - 0.5)) * select(1.0, 0.0, k == 2);
    let face = clamp(0.5 + 4.5 * slope, 0.0, 1.0);
    let pale = mix(0.10 + 0.10 * cut, 0.72, snow) * (0.35 + 0.65 * face);
    let haze = clamp(vec3f(0.62, 0.40, 0.14)[k] + 0.25 * exp(-p.y / 120.0), 0.0, 0.9);
    let air_ = mix(vec3f(0.060, 0.085, 0.145), vec3f(0.120, 0.105, 0.140), exp(-max(p.y, 0.0) / 150.0));
    let own = pale * (vec3f(0.085, 0.115, 0.190) + vec3f(0.42, 0.20, 0.13) * face * face * vec3f(0.9, 0.6, 0.12)[k]);
    let cover = smoothstep(-soft, soft, deep);
    colour = mix(colour, mix(own, air_, haze), cover);
    alpha = mix(alpha, -pale * (1.0 - 0.75 * haze), cover);
  }
  return vec4f(colour, alpha);
}

// The land that stands near, by material and slope, so that any light can fall on it. x: how pale, or 1 more than how bright
// a lit window is; y: the material from 0 forest over 0.5 rock to 1 snow, 1.5 for water, and 2 for each eighth of the pixel
// that a tree or house covers; z and w: how it leans to the right and up.
struct ThunderLand {
  stands: f32, // how much of it is no rock or ground, whose edge the solver sets
  cover: f32,
  pale: f32,
  stuff: f32,
  lean: vec2f,
}
fn thunder_over(under: ThunderLand, cover: f32, pale: f32, stuff: f32, lean: vec2f) -> ThunderLand {
  if (cover <= 0.0) {
    return under;
  }
  let much = clamp(cover, 0.0, 1.0);
  if (much < 0.5 && under.cover > 0.5) {
    return under;
  }
  return ThunderLand(max(much, under.stands), max(much, under.cover), pale, stuff, lean);
}

// Each peak as `peaks` in model/thunder-scene.ts: its place, height and half its foot.
const THUNDER_PEAKS = array<vec3f, 4>(
  vec3f(0.0, 900.0, 430.0), vec3f(250.0, 640.0, 370.0), vec3f(-230.0, 560.0, 300.0), vec3f(470.0, 330.0, 260.0),
);
// How far into the smooth mountains a place is, in metres, for the peak it belongs to and the next one: that, x and height.
struct ThunderPeaks {
  first: vec3f,
  second: vec3f,
}
fn thunder_mountain(p: vec2f) -> ThunderPeaks {
  var best = ThunderPeaks(vec3f(-1e4, 0.0, 0.0), vec3f(-1e4, 0.0, 0.0));
  for (var k = 0; k < 8; k++) {
    let own = air.things[10 + k / 4];
    if (own.y <= 0.0) {
      continue;
    }
    let peak = THUNDER_PEAKS[k % 4] * own.y;
    let deep = ((peak.y - p.y) * peak.z - abs(p.x - own.x - peak.x) * peak.y) / length(peak.yz);
    let found = vec3f(deep, own.x + peak.x, peak.y);
    if (deep > best.first.x) {
      best.second = best.first;
      best.first = found;
    } else if (deep > best.second.x) {
      best.second = found;
    }
  }
  return best;
}
// `carve` in model/thunder-scene.ts: metres off the smooth slope, and how far up its step the rock is, a ledge from 0.72.
fn thunder_carve(p: vec2f) -> vec2f {
  let low = p.y + 40.0 * sin(p.x / 163.0 + 0.6) + 9.0 * sin(p.x / 41.0 + 1.7);
  let part = fract((low + 30.0 * sin(low / 83.0)) / 118.0);
  let step_ = select((part - 0.72) / 0.28, 1.0 - part / 0.72, part < 0.72);
  let rough = 4.0 * sin(p.x / 31.0 + p.y / 43.0) + 2.0 * sin(p.x / 11.0 - p.y / 15.0) + sin(p.x / 5.3 + p.y / 6.1);
  return vec2f(saturate(p.y / 20.0) * (30.0 * step_ + 8.0 + rough), part);
}
// How far the face stands out towards the viewer, in metres: ribs that fan out from the summit, broken by the steps.
fn thunder_face(p: vec2f, peak: vec2f) -> f32 {
  let below = max(peak.y - p.y, 0.0);
  let bent = p.x - peak.x + 95.0 * (thunder_octaves(p / vec2f(170.0, 130.0)) - 0.5);
  let rib = abs(2.0 * thunder_noise(vec2f(3.1 * bent / (0.55 * below + 60.0) + 0.01 * peak.x, below / 260.0)) - 1.0);
  let ribs = (1.0 - rib) * (1.0 - rib);
  let broken = thunder_crests(vec2f(p.x + 0.25 * p.y, p.y) / vec2f(120.0, 165.0) + 0.013 * peak.x);
  let wobble = 26.0 * (thunder_octaves(p / 60.0) - 0.5);
  let step_ = thunder_carve(p + vec2f(0.0, wobble)).x;
  return 85.0 * ribs + 74.0 * broken - 1.1 * step_ + 7.0 * thunder_octaves(p / 11.0);
}

// A fir with its foot at `foot`: how much of the pixel it covers.
fn thunder_fir(p: vec2f, foot: vec2f, tall: f32, dot_: f32) -> f32 {
  let q = (p - foot) / tall;
  if (q.y < -0.02 || q.y > 1.0 || abs(q.x) > 0.24) {
    return 0.0;
  }
  let bough = fract(q.y * 7.0);
  let wide = (1.0 - q.y) * 0.19 * (0.72 + 0.5 * (1.0 - bough)) + 0.006;
  let trunk = select(wide, 0.022, q.y < 0.07);
  return clamp(0.5 + (trunk - abs(q.x)) * tall / dot_, 0.0, 1.0);
}

// How the rock leans to the right and up, and how rough it is, for one peak: each has a side of its own to the left and to the
// right of its crest.
fn thunder_lean(p: vec2f, peak: vec2f, dot_: f32) -> vec4f {
  let step_ = max(3.0, 1.2 * dot_);
  let here = thunder_face(p, peak);
  let lean = vec2f(here - thunder_face(p + vec2f(step_, 0.0), peak), here - thunder_face(p + vec2f(0.0, step_), peak)) / step_;
  let below = max(peak.y - p.y, 0.0);
  let crest = p.x - peak.x - 0.7 * below * (thunder_octaves(vec2f(below / 190.0 + 1.0, 0.02 * peak.x)) - 0.5);
  let side = clamp(crest / (0.16 * below + 14.0), -1.0, 1.0);
  return vec4f(0.62 * lean.x + 0.62 * side, 0.45 * lean.y + 0.28, lean);
}

fn thunder_rock(p: vec2f, dot_: f32) -> ThunderLand {
  var out = ThunderLand(0.0, 0.0, 0.28, 0.5, vec2f(0.0, 0.3));
  let mountain = thunder_mountain(p);
  let carved = thunder_carve(p);
  let deep = mountain.first.x - carved.x;
  // Past the edge as well: what is seen there is up to the solver's own land.
  if (deep > -14.0) {
    var leans = thunder_lean(p, mountain.first.yz, dot_);
    // Where two peaks meet, one face goes over into the other.
    let apart = mountain.first.x - mountain.second.x;
    if (apart < 45.0) {
      leans = mix(0.5 * (leans + thunder_lean(p, mountain.second.yz, dot_)), leans, smoothstep(0.0, 45.0, apart));
    }
    let whole = leans.xy;
    let lean = leans.zw;
    // The rim that the solver sets is smooth: snow that hangs over it and dark clefts that run into it break it up.
    let rag = thunder_octaves(p / 24.0 + 3.0);
    let rim = smoothstep(26.0, 2.0, deep + 26.0 * (rag - 0.5));
    let cap = rim * smoothstep(0.40, 0.62, thunder_octaves(p / vec2f(38.0, 60.0) + 8.0)) * smoothstep(280.0, 480.0, p.y);
    let cleft = rim * (1.0 - smoothstep(0.36, 0.50, thunder_octaves(p / vec2f(20.0, 75.0) + 5.0)));
    let shade = smoothstep(0.42, 0.56, carved.y) * (1.0 - smoothstep(0.56, 0.62, carved.y));
    let layers = 0.5 + 0.5 * sin((p.y + 14.0 * thunder_octaves(p / 120.0) + 0.05 * p.x) / 2.9);
    let grain = thunder_octaves(p / 6.5);
    var pale = 0.27 + 0.10 * grain + 0.05 * layers + 0.05 * thunder_noise(p / 70.0);
    var stuff = 0.5;
    // Snow lies where the rock steps back, and higher up on all that is not too steep.
    let ledge = smoothstep(0.56, 0.74, carved.y + 0.16 * (rag - 0.5)) + 1.0 - smoothstep(0.02, 0.16, carved.y + 0.16 * (rag - 0.5));
    let high = smoothstep(330.0, 820.0, p.y + 130.0 * (thunder_octaves(p / 150.0) - 0.5));
    let lies = 0.62 * high + 0.55 * ledge * smoothstep(230.0, 420.0, p.y) + 0.55 * whole.y - 0.5 * abs(lean.x) - 0.30 + 0.55 * cap - 0.5 * cleft +
      0.35 * (grain - 0.5);
    let snow = smoothstep(0.02, 0.16, lies) * smoothstep(200.0, 330.0, p.y);
    // Scree and meadow at the foot.
    let green = smoothstep(360.0, 230.0, p.y + 130.0 * (thunder_octaves(p / 90.0) - 0.5));
    pale = mix(mix(pale, 0.045 + 0.04 * grain, green), 0.80 + 0.08 * grain, snow) * (1.0 - 0.78 * cleft) * (1.0 - 0.45 * shade);
    stuff = mix(mix(stuff, 0.1, green), 1.0, snow);
    out = ThunderLand(0.0, 1.0, pale, stuff, whole);
  }
  // Firs stand on it up to the tree line, the lower ones in front.
  let rows = 15.0;
  let first = floor(p.y / rows);
  for (var j = 0; j < 4; j++) {
    let row = first - f32(3 - j);
    for (var i = 0; i < 3; i++) {
      let column = floor(p.x / 11.0) + f32(i) - 1.0;
      let own = thunder_hash(vec2f(column, row) + 0.5);
      let foot = vec2f(11.0 * (column + 0.15 + 0.7 * own), rows * (row + 0.8 * thunder_hash(vec2f(row, column) + 7.5)));
      let dense = thunder_octaves(foot / vec2f(190.0, 120.0) + 2.0);
      let line = 250.0 + 330.0 * (dense - 0.5);
      if (foot.y < 4.0 || foot.y > line || own > 1.35 - 0.95 * smoothstep(line - 160.0, line, foot.y)) {
        continue;
      }
      if (thunder_mountain(foot).first.x - thunder_carve(foot).x < 1.0) {
        continue;
      }
      let tall = (17.0 + 15.0 * own) * (1.0 - 0.35 * smoothstep(line - 200.0, line, foot.y));
      let cover = thunder_fir(p, foot, tall, dot_);
      if (cover > 0.0) {
        let q = (p - foot) / tall;
        out = thunder_over(out, cover, (0.055 + 0.05 * own) * (0.55 + 0.7 * q.y), 0.0, vec2f(4.5 * q.x, 0.35));
      }
    }
  }
  return out;
}

// The village on the flat ground. Each house: its middle, the foot of its wall, half its width, and the height of its wall.
const THUNDER_HOUSES = array<vec4f, 15>(
  vec4f(-585.0, 6.0, 15.0, 13.0), vec4f(-432.0, 7.0, 14.0, 14.0), vec4f(-262.0, 7.0, 15.0, 13.0), vec4f(-196.0, 5.0, 13.0, 12.0),
  vec4f(-520.0, 2.0, 17.0, 15.0), vec4f(-395.0, 1.0, 16.0, 16.0), vec4f(-300.0, 2.0, 17.0, 14.0), vec4f(-160.0, 0.0, 14.0, 12.0),
  vec4f(-560.0, -7.0, 18.0, 15.0), vec4f(-478.0, -9.0, 20.0, 16.0), vec4f(-428.0, -8.0, 15.0, 14.0), vec4f(-346.0, -10.0, 21.0, 17.0),
  vec4f(-278.0, -9.0, 17.0, 15.0), vec4f(-222.0, -7.0, 19.0, 15.0), vec4f(-84.0, -4.0, 13.0, 11.0),
);
fn thunder_window(p: vec2f, half_: vec2f, dot_: f32) -> f32 {
  let d = abs(p) - half_;
  return clamp(0.5 - max(d.x, d.y) / dot_, 0.0, 1.0);
}
fn thunder_village(under: ThunderLand, p: vec2f, dot_: f32) -> ThunderLand {
  var out = under;
  if (p.x < -660.0 || p.x > -40.0 || p.y > 110.0 || p.y < -14.0) {
    return out;
  }
  for (var k = 0; k < 16; k++) {
    if (k == 8) {
      // The church: a nave, a tower and its spire.
      let q = p - vec2f(-356.0, -2.0);
      let nave = q - vec2f(27.0, 0.0);
      let roof = 21.0 + 17.0 * clamp(1.0 - max(abs(nave.x) - 14.0, 0.0) / 9.0, 0.0, 1.0);
      let body = clamp(0.5 + min(23.0 - abs(nave.x), roof - q.y) / dot_, 0.0, 1.0);
      if (q.y >= 0.0) {
        out = thunder_over(out, body, select(0.50, 0.12, q.y > 21.0), 0.55, select(vec2f(0.15, 0.1), vec2f(0.1, 0.7), q.y > 21.0));
        let wide = select(7.0, 8.6 * pow(max(1.0 - (q.y - 50.0) / 44.0, 0.0), 1.35), q.y > 50.0);
        let spire = clamp(0.5 + min(wide - abs(q.x), 94.0 - q.y) / dot_, 0.0, 1.0);
        out = thunder_over(out, spire, select(0.60, 0.13, q.y > 50.0), 0.55, vec2f(select(-0.45, 0.6, q.x > 1.0), 0.15));
        let bell = thunder_window(q - vec2f(0.0, 42.0), vec2f(2.2, 3.6), dot_);
        out = thunder_over(out, bell, 1.55, 0.5, vec2f(0.0));
        for (var w = 0; w < 4; w++) {
          let pane = thunder_window(nave - vec2f(9.0 * f32(w) - 11.0, 10.0), vec2f(1.7, 5.0), dot_);
          out = thunder_over(out, pane, 1.8, 0.5, vec2f(0.0));
        }
      }
      continue;
    }
    let house = THUNDER_HOUSES[k - select(0, 1, k > 8)];
    let q = p - house.xy;
    let half_ = house.z;
    let wall = house.w;
    if (abs(q.x) > half_ + 5.0 || q.y < -1.0 || q.y > wall + half_) {
      continue;
    }
    let own = thunder_hash(house.xy);
    // Some show their gable, some the long side of their roof.
    let gable = own > 0.45;
    let top = wall + select(0.42 * half_, 0.62 * (half_ + 3.0 - abs(q.x)), gable);
    let eave = half_ + 2.6 - select(0.30 * (q.y - wall), 0.0, gable);
    let roof = clamp(0.5 + min(eave - abs(q.x), min(top - q.y, q.y - wall + select(0.0, 0.62 * (half_ + 3.0 - abs(q.x)) - 2.6, gable) * 0.0 + 1.6)) / dot_, 0.0, 1.0);
    let front = clamp(0.5 + min(half_ - abs(q.x), min(top - 1.6 - q.y, q.y + 1.0)) / dot_, 0.0, 1.0);
    out = thunder_over(out, roof, 0.10 + 0.05 * own, 0.55, vec2f(select(0.1, sign(q.x) * 0.55, gable), 0.65));
    // Stone below, wood above.
    let wood = q.y > 0.5 * wall;
    out = thunder_over(out, front, select(0.42, 0.15, wood), select(0.62, 0.42, wood), vec2f(0.12 * sign(q.x), 0.05));
    for (var w = 0; w < 6; w++) {
      let place = vec2f((f32(w % 3) - 1.0) * 0.58 * half_, wall * select(0.28, 0.74, w > 2));
      if (thunder_hash(house.xy + 3.1 * f32(w)) > 0.58) {
        let pane = thunder_window(q - place, vec2f(1.9, 2.2), dot_);
        out = thunder_over(out, pane, 1.45 + 0.5 * thunder_hash(house.yx + f32(w)), 0.5, vec2f(0.0));
      }
    }
  }
  return out;
}

// The shore: where the lake's near and far edge lie below the ground's line, in metres of the picture.
fn thunder_shore(x: f32) -> vec2f {
  let far = 13.0 + 5.0 * sin(x / 210.0) + 5.0 * (thunder_octaves(vec2f(x / 60.0, 3.0)) - 0.5) + 120.0 * smoothstep(-640.0, -1150.0, x) +
    26.0 * smoothstep(950.0, 1700.0, x);
  let near = 236.0 + 26.0 * sin(x / 340.0 + 1.0) + 26.0 * (thunder_octaves(vec2f(x / 90.0, 8.0)) - 0.5) - 130.0 * smoothstep(-700.0, -1250.0, x) -
    90.0 * smoothstep(1150.0, 1800.0, x);
  return -vec2f(far, near);
}
fn thunder_floor(p: vec2f, dot_: f32) -> ThunderLand {
  let shore = thunder_shore(p.x);
  if (p.y < shore.x && p.y > shore.y) {
    return ThunderLand(0.0, 1.0, 0.0, 1.5, vec2f(0.0));
  }
  let near = clamp(-p.y / 330.0, 0.0, 1.0);
  let grass = thunder_octaves(p / vec2f(34.0, 5.0 + 9.0 * near));
  let field = thunder_octaves(p / vec2f(260.0, 30.0) + 5.0);
  let rim = exp(-min(abs(p.y - shore.x), abs(p.y - shore.y)) / 2.5);
  return ThunderLand(0.0, 1.0, 0.065 + 0.05 * grass + 0.05 * smoothstep(0.45, 0.65, field) + 0.05 * rim, 0.14 + 0.25 * rim, vec2f(0.25 * (grass - 0.5), 0.6));
}

@fragment
fn thunder_land(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy * air.still.w);
  let dot_ = length(v_world((pixel.xy + vec2f(1.0, 0.0)) * air.still.w) - world) * air.things[0].y;
  let p = thunder_metres(world);
  var out = ThunderLand(0.0, 0.0, 0.28, 0.5, vec2f(0.0, 0.3));
  if (p.y > 0.0) {
    out = thunder_rock(p, dot_);
  } else {
    out = thunder_floor(p, dot_);
  }
  // Trees along the far shore, then the houses, then what stands close to the viewer.
  if (p.y < 60.0 && p.y > -20.0) {
    for (var i = 0; i < 5; i++) {
      let column = floor(p.x / 13.0) + f32(i) - 2.0;
      let own = thunder_hash(vec2f(column, 91.5));
      let foot = vec2f(13.0 * (column + own), -1.0 - 6.0 * thunder_hash(vec2f(column, 17.5)));
      let grove = thunder_octaves(vec2f(foot.x / 150.0, 4.5));
      if (own > 2.6 * (grove - 0.40)) {
        continue;
      }
      let tall = 20.0 + 22.0 * thunder_hash(vec2f(column, 33.5));
      out = thunder_over(out, thunder_fir(p, foot, tall, dot_), 0.05 + 0.04 * own, 0.0, vec2f(4.5 * (p.x - foot.x) / tall, 0.35));
    }
  }
  out = thunder_village(out, p, dot_);
  // A wooded bank close by, open in the middle.
  let bank = -620.0 + 400.0 * smoothstep(350.0, 1500.0, abs(p.x - 60.0));
  if (p.y < bank + 5.0) {
    out = ThunderLand(0.0, 1.0, 0.012, 0.0, vec2f(0.0));
  }
  for (var i = 0; i < 11; i++) {
    let column = floor(p.x / 21.0) + f32(i) - 5.0;
    let own = thunder_hash(vec2f(column, 5.5));
    let foot = vec2f(21.0 * (column + own), -640.0 + 400.0 * smoothstep(350.0, 1500.0, abs(21.0 * column - 60.0)));
    let tall = 75.0 + 125.0 * own * thunder_hash(vec2f(column, 12.5));
    out = thunder_over(out, thunder_fir(p, foot, tall, dot_), 0.018, 0.0, vec2f(3.0 * (p.x - foot.x) / tall, 0.25));
  }
  return vec4f(out.pale, out.stuff + 2.0 * round(8.0 * out.stands), out.lean);
}

// The air: sky, cloud and far ranges in the light of the flash.
@fragment
fn thunder_air(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = at.xy * air.shrink;
  let world = v_world(pixel);
  let up = air.ground - world.y;
  // The cloud drifts to and fro, at 3 metres a second at most, and what hangs below it a little.
  let drift = 200.0 * sin(air.time / 66.0) * smoothstep(0.42, 0.72, up) / air.things[0].y;
  let across = pixel + vec2f(drift * view.transform0.x * view.transform1.y / view.transform1.w, 0.0);
  let behind = textureSampleLevel(airBackdrop, airLinear, thunder_still(across), 0.0);
  var colour = behind.rgb;
  let all = thunder_all();
  if (all > 0.002) {
    let thick = max(behind.a, 0.0);
    // Which way the cloud's heads turn, to be lit from the strike's own place.
    let reach = 0.011 * view.transform0.x * view.transform1.y / view.transform1.w;
    let left = textureSampleLevel(airBackdrop, airLinear, thunder_still(across - vec2f(reach, 0.0)), 0.0).a;
    let over = textureSampleLevel(airBackdrop, airLinear, thunder_still(across - vec2f(0.0, reach)), 0.0).a;
    let turn = vec2f(
      thick - max(textureSampleLevel(airBackdrop, airLinear, thunder_still(across + vec2f(reach, 0.0)), 0.0).a, 0.0),
      thick - max(textureSampleLevel(airBackdrop, airLinear, thunder_still(across + vec2f(0.0, reach)), 0.0).a, 0.0),
    );
    for (var k = 0u; k < THUNDER_STRIKES; k++) {
      let strike = air.things[2u + k];
      let own = thunder_light(strike.w);
      if (own < 0.002) {
        continue;
      }
      let way = vec2f(strike.x - world.x, up - strike.y);
      let far = length(way);
      let facing = dot(turn, way) / (far + 0.05) * smoothstep(0.03, 0.22, far);
      let inner = exp(-far * far / 0.030);
      let wide = 1.0 / (1.0 + 14.0 * far * far);
      // Thin cloud lets the light within it out, thick heads keep it.
      // Close to the light its small gaps are full of haze: a dark spot there would draw the eye.
      let full = mix(thick, max(thick - min(min(turn.x, turn.y), 0.0), max(left, over)), exp(-far * far / 0.012));
      let through = exp(-1.7 * full);
      let cloud = (0.30 * inner + 0.72 * wide) * clamp(0.16 + 0.60 * through + 2.8 * facing, 0.03, 1.1);
      let open_ = 0.10 * wide + 0.025 + max(-behind.a, 0.0) * (0.22 + 0.75 * wide);
      colour += own * THUNDER_LIGHT * (mix(open_, cloud, smoothstep(0.0, 0.25, full)) + 0.24 * exp(-far * far / 0.004));
    }
  }
  return vec4f(colour, 1.0);
}

// How bright a piece of the k-th strike burns now: its code holds how strong it is and when it lights up.
fn thunder_burning(k: u32, bits: u32) -> f32 {
  let strike = air.things[2u + k];
  let grown = 1.0 + strike.z / air.things[0].w;
  let level = bits >> 3u;
  let when = f32(bits & 7u) / 8.0;
  let inside = level < 3u;
  let own = thunder_own(level);
  let age = strike.z - select(0.0, 0.8 * when, inside);
  if (grown <= 0.0) {
    return 0.0;
  }
  if (strike.z < 0.0) {
    // The tips are the brightest.
    return select(0.0, 0.25 + 0.9 * exp(-6.0 * (grown - when)), when <= grown && !inside);
  }
  if (level == 7u) {
    return 6.0 * strike.w + 0.12 * exp(-0.9 * strike.z);
  }
  return select(0.0, own * (4.0 * exp(-select(9.0, 6.0, inside) * age) + 0.05 * exp(-0.6 * age)), age >= 0.0);
}
fn thunder_own(level: u32) -> f32 {
  return select(select(0.10 + 0.11 * f32(level) - 0.33, 1.0, level == 7u), 0.25 + 0.2 * f32(level), level < 3u);
}
// Whether a strike of this age still shows: it has begun, and its farthest thunder is not yet past the microphone.
fn thunder_runs(age: f32) -> bool {
  return age > -air.things[0].w && age < 16.0;
}
fn thunder_any() -> bool {
  return thunder_runs(air.things[2].z) || thunder_runs(air.things[3].z) || thunder_runs(air.things[4].z) || thunder_runs(air.things[5].z);
}
// The bolts. One grows down for a moment; then the main channel burns with its strokes while the branches go out, and what
// runs inside the cloud lights it piece by piece. Each glows again where the sound that arrives now left it.
fn thunder_bolts(world: vec2f, cell: vec2f, pixels: f32) -> vec3f {
  let low = vec2i(floor(cell));
  let part = fract(cell);
  var far: array<u32, 4>;
  var lit: array<u32, 4>;
  for (var c = 0; c < 4; c++) {
    far[c] = thunder_mark(0u, low + vec2i(c & 1, c >> 1));
    lit[c] = thunder_mark(1u, low + vec2i(c & 1, c >> 1));
  }
  let metres = air.things[0].y;
  var light = vec3f(0.0);
  for (var k = 0u; k < THUNDER_STRIKES; k++) {
    let strike = air.things[2u + k];
    if (!thunder_runs(strike.z)) {
      continue;
    }
    var off = 0.0;
    var least = 63u;
    var bits = 0u;
    for (var c = 0; c < 4; c++) {
      let code = (far[c] >> (6u * k)) & 63u;
      let near = f32(min(code, 62u)) / 62.0;
      let weight = select(1.0 - part, part, vec2<bool>((c & 1) == 1, c > 1));
      off += weight.x * weight.y * 60.0 * near * near;
      if (code < least) {
        least = code;
        bits = (lit[c] >> (6u * k)) & 63u;
      }
    }
    if (least == 63u) {
      continue;
    }
    let level = bits >> 3u;
    let when = f32(bits & 7u) / 8.0;
    let inside = level < 3u;
    let main = level == 7u;
    let own = thunder_own(level);
    let age = strike.z - select(0.0, 0.8 * when, inside);
    let width = max(select(1.9 * sqrt(own), 2.3, main), 0.62 / pixels);
    var core = exp(-off * off / (width * width)) * min(1.0, 0.55 + own);
    if (inside && core > 0.01) {
      // Billows hide it here and there.
      core *= 0.6 - 0.55 * smoothstep(0.35, 0.65, thunder_noise(vec2f(9.0 * world.x + 3.0, 15.0 * world.y)));
    }
    let near = 1.0 - off / 60.0;
    let halo = near * near * near * near;
    light += vec3f(0.96, 0.97, 1.0) * core * thunder_burning(k, bits);
    if (age > 0.0) {
      let heard = (length(world - air.things[1].xy) - air.things[0].x * age) * metres;
      // The channel stays as a faint trace until its thunder is there.
      light += vec3f(0.62, 0.74, 1.0) * core * f32(main) * 0.22 * smoothstep(0.0, 40.0, heard);
      light += THUNDER_HEARD * exp(-heard * heard / 900.0) * sqrt(own) * (3.2 * core + 0.4 * halo);
    }
  }
  return light;
}

// What the land's code says it is made of.
fn thunder_material(stuff: f32) -> vec3f {
  let low = mix(vec3f(0.62, 0.98, 0.76), vec3f(1.02, 0.99, 0.97), smoothstep(0.0, 0.5, stuff));
  return mix(low, vec3f(0.93, 0.98, 1.08), smoothstep(0.6, 1.0, stuff));
}
// The land in the last light, that of the cloud and that of every strike from its own place.
fn thunder_lit(p: vec2f, land: vec4f, stuff: f32, hit: f32) -> vec3f {
  let toward = 1.0 / sqrt(1.0 + dot(land.zw, land.zw));
  let lean = vec3f(land.zw, 1.0) * toward;
  // Late light from the left, low down; the sky's from above.
  var light = vec3f(0.075, 0.105, 0.185) * (0.55 + 0.75 * max(lean.y, 0.0)) +
    vec3f(0.44, 0.235, 0.175) * max(dot(lean, vec3f(-0.86, 0.18, 0.10)), 0.0) * smoothstep(-40.0, 420.0, p.y);
  for (var k = 0u; k < THUNDER_STRIKES; k++) {
    let own = thunder_light(air.things[2u + k].w);
    if (own > 0.002) {
      let foot = air.things[6u + k];
      let high = air.things[2u + k].y * air.things[0].y;
      let way = vec3f(foot.x - p.x, clamp(p.y + 160.0, min(foot.y + 60.0, high), high) - p.y, 130.0);
      let far = length(way);
      light += own * THUNDER_LIGHT * (0.16 + 3.6 * max(dot(lean, way) / far, 0.0) / (1.0 + far * far / 640000.0));
    }
  }
  // The front lights the slope that it hits.
  light += THUNDER_FRONT * hit;
  return land.x * thunder_material(stuff) * light;
}

@fragment
fn thunder_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let metres = air.things[0].y;
  let own = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - own);
  let pixels = 1.0 / (dot_ * metres); // in a metre
  let seconds = air.time;
  var at = pixel.xy;
  var world = own;
  var land = thunder_kept(at);
  let water = fract(0.5 * land.y) * 2.0 > 1.3;
  var shake = 0.0;
  var glint = 0.0;
  if (water) {
    // The lake shows what stands above its far shore, in its ripples; a front that runs over it roughens it.
    let p = thunder_metres(own);
    let near = clamp(-p.y / 240.0, 0.0, 1.0);
    let shore = air_cell(vec2f(own.x, air.ground - 0.004));
    shake = thunder_front(sqrt(max(thunder_wide(shore).x, 0.0))) * smoothstep(30.0, -5.0, air_smooth(airState, shore).z);
    let wave = thunder_noise(vec2f(p.x / (16.0 + 46.0 * near), p.y / (1.6 + 5.0 * near) + 0.8 * seconds)) - 0.5;
    let fine = thunder_noise(vec2f(p.x / (5.0 + 12.0 * near) - 0.3 * seconds, p.y / (0.8 + 1.8 * near) - 1.3 * seconds)) - 0.5;
    glint = wave + 0.6 * fine;
    let rough = 1.0 + 4.0 * shake;
    let seen = vec2f(p.x + 7.0 * rough * fine, 1.9 * -p.y + rough * (30.0 * near + 5.0) * (wave + 0.5 * fine));
    world = vec2f(0.5 + seen.x / metres, air.ground - max(seen.y, 2.0) / metres);
    at = pixel.xy + (world - own) / dot_;
    land = thunder_kept(at);
  }
  let cell = air_cell(world);
  let inside = all(cell > vec2f(1.0)) && cell.x < air.x.w - 2.0;
  let p = thunder_metres(world);
  let state = select(vec4f(0.0, 0.0, -p.y, 0.0), air_smooth(airState, cell), vec4<bool>(inside && cell.y < air.y.w - 2.0));
  let stuff = fract(0.5 * land.y) * 2.0;
  var cover = min(floor(0.5 * land.y) / 8.0, 1.0);
  // What is rock or ground is the solver's to say; trees and houses stand on it.
  let solid = smoothstep(-0.6, 0.6, state.z * pixels);
  let stands = cover > 0.0;
  cover = max(cover, solid);

  var colour = vec3f(0.0);
  if (cover < 1.0) {
    colour = textureSampleLevel(airBackdrop, airLinear, at / view.transform1.yz, 0.0).rgb;
    if (inside && thunder_any()) {
      let wide = thunder_wide(cell);
      if (wide.z > 0.0) {
        colour += vec3f(0.30, 0.42, 0.95) * 0.16 * wide.y + thunder_bolts(world, cell, pixels);
      }
      if (!water) {
        // Beside the glare of the flash it hardly shows.
        colour += THUNDER_FRONT * thunder_fronts(cell, p, wide.x, pixels) / (1.0 + 4.0 * thunder_all());
      }
    }
    // As a shade where the thunder still runs over what was moved away.
    colour = mix(colour, vec3f(0.05, 0.08, 0.13), 0.55 * smoothstep(0.02, 0.12, -state.w));
  }
  if (cover > 0.0) {
    let hit = thunder_front(0.5 * max(state.y, 0.0));
    var near = vec3f(0.0);
    if (land.x > 1.0) {
      // A lit window; it rattles while the front goes by, and behind a few of them a fire burns.
      let rattle = 1.0 + 1.6 * hit * sin(61.0 * seconds + 0.7 * p.x) ;
      let own = thunder_hash(floor(p / vec2f(9.0, 7.0)));
      let fire = select(1.0, 0.45 + 0.9 * thunder_noise(vec2f(2.6 * seconds, 90.0 * own)), own > 0.78);
      near = vec3f(1.0, 0.60, 0.22) * (land.x - 1.0) * 2.2 * fire * max(rattle, 0.1);
    } else {
      near = thunder_lit(p, land, stuff, 1.6 * hit * exp(-max(state.z, 0.0) / 14.0) + 0.25 * hit * f32(stands));
    }
    colour = mix(colour, near, cover);
  }
  if (water) {
    let deep = clamp(-thunder_metres(own).y / 240.0, 0.0, 1.0);
    colour = colour * mix(0.80, 0.50, deep) * vec3f(0.86, 0.96, 1.0) + vec3f(0.004, 0.008, 0.014);
    colour += THUNDER_FRONT * 0.8 * shake * max(0.12 + 0.9 * glint, 0.0) * (1.0 - 0.6 * deep);
  }

  // The village's own light in the damp air.
  let home = (thunder_metres(own) - vec2f(-350.0, 8.0)) / vec2f(300.0, 46.0);
  colour += vec3f(0.075, 0.040, 0.014) * exp(-dot(home, home));

  // The air round the microphone answers what it hears.
  let far = distance(own, air.things[1].xy);
  if (far < 0.16) {
    let loud = thunder_front(0.5 * max(air_smooth(airState, air_cell(air.things[1].xy)).y, 0.0));
    // It lights up when the thunder of the strike one counts for is there.
    colour += THUNDER_HEARD * (loud + 1.2 * air.things[1].z) * (0.5 * exp(-far * far / 0.0011) + 0.1 * exp(-far / 0.03));
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}
