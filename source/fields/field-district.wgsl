// After field-air.wgsl, field-blast.wgsl, whose fire it shares, and tilt-place.wgsl: a district from above in the evening
// light. Every thing is a house, its middle and half sizes, no width where there is none; the third plane after the pressure
// holds the highest of each cell so far. DISTRICT_STEPS and their colours are those of model/district-scene.ts.
const DISTRICT_SUN = vec2f(0.86, 0.5); // the way its light runs over the ground
@group(2) @binding(0) var<uniform> stand: Tilt;

fn district_box(world: vec2f, house: vec4f) -> f32 {
  return select(1e3, air_box(world - house.xy, house.zw), house.z > 0.0);
}
// The nearest house and how far its wall is, less than 0 inside.
fn district_near(world: vec2f) -> vec2f {
  var near = vec2f(1e3, 0.0);
  for (var k = 0u; k < 12u; k++) {
    let away = district_box(world, air.things[k]);
    if (away < near.x) {
      near = vec2f(away, f32(k));
    }
  }
  return near;
}
fn district_tall(k: u32) -> f32 {
  return 0.075 + 0.02 * air_hash(vec2f(f32(k) + 3.0, 7.0)) + select(0.0, 0.03, k == 2u);
}
// How much of the low sun reaches the ground: none in a house's shadow, whose edge is softer the farther off it falls.
fn district_sun(world: vec2f) -> f32 {
  var lit = 1.0;
  let to = -normalize(DISTRICT_SUN);
  for (var k = 0u; k < 12u; k++) {
    let house = air.things[k];
    if (house.z <= 0.0) {
      continue;
    }
    let a = (house.xy - house.zw - world) / to;
    let b = (house.xy + house.zw - world) / to;
    let enters = max(max(min(a.x, b.x), min(a.y, b.y)), 0.0);
    let leaves = min(max(a.x, b.x), max(a.y, b.y));
    let long_ = 1.75 * district_tall(k);
    let soft = 0.0015 + 0.09 * enters;
    lit = min(lit, 1.0 - smoothstep(-soft, soft, leaves - enters) * (1.0 - smoothstep(long_ - 0.012, long_ + 0.012, enters)));
  }
  return lit;
}
// The trees of the square: how high their crown is at a place and which it is.
fn district_tree(world: vec2f) -> vec2f {
  let cell = floor((world - vec2f(0.0, 0.055)) / vec2f(0.092, 0.092));
  var found = vec2f(0.0);
  for (var y = -1.0; y <= 1.0; y += 1.0) {
    for (var x = -1.0; x <= 1.0; x += 1.0) {
      let at = cell + vec2f(x, y);
      let odd = air_hash(at + 21.0);
      let middle = vec2f(0.0, 0.055) + (at + 0.5 + 0.3 * vec2f(odd - 0.5, air_hash(at + 5.0) - 0.5)) * 0.092;
      // Two rows along the square's south and a few in the east.
      let stands = (middle.x > 0.84 && middle.x < 1.17 && middle.y > 0.2 && middle.y < 0.74 && middle.x > 1.05) ||
        (middle.y > 0.69 && middle.y < 0.8 && middle.x > 0.6 && middle.x < 1.1);
      if (!stands || district_near(middle).x < 0.03) {
        continue;
      }
      let r = 0.022 + 0.008 * odd;
      let away = (world - middle) / r;
      let edge = length(away) + 0.28 * (air_octaves(world * 190.0 + at) - 0.5);
      let high = 1.0 - edge * edge;
      if (high > found.x) {
        found = vec2f(high, odd + 0.01);
      }
    }
  }
  return found;
}

// Whether the window at a place on a wall is lit: `along` counts windows, `far` tells the wall from the one behind.
fn district_lit(along: f32, side: bool, far: bool, house: vec4f, storey: f32) -> f32 {
  return step(0.42, air_hash(vec2f(floor(along) + select(0.0, 40.0, side), select(1.0, 2.0, far) + 9.0 * house.x + 5.0 * storey)));
}
// The light of the windows on the pavement, a pane every few metres along each wall.
fn district_window(world: vec2f, house: vec4f) -> f32 {
  let at = world - house.xy;
  let d = abs(at) - house.zw;
  let side = d.x > d.y;
  let along = select(at.x, at.y, side) / 0.024;
  let on_ = district_lit(along, side, select(at.y, at.x, side) > 0.0, house, 0.0);
  let out_ = max(d.x, d.y);
  let across = (fract(along) - 0.5) / (0.3 + 14.0 * out_);
  return on_ * exp(-3.2 * across * across) * exp(-out_ / 0.011) * step(0.0, out_) * step(min(d.x, d.y), 0.0) / (1.0 + 30.0 * out_);
}

fn district_ground(world: vec2f, near: vec2f) -> vec3f {
  let square_ = smoothstep(0.004, 0.0, air_box(world - vec2f(0.82, 0.565), vec2f(0.36, 0.2)));
  // Cobbles in the streets, slabs with a darker band on the square.
  let row = floor(world.y / 0.0055);
  let stone = vec2f(world.x / 0.0075 + 0.5 * (row - 2.0 * floor(0.5 * row)), world.y / 0.0055);
  let gap = abs(fract(stone) - 0.5);
  var cobble = vec3f(0.235, 0.205, 0.215) * (0.86 + 0.28 * air_hash(floor(stone)));
  cobble *= 1.0 - 0.3 * max(smoothstep(0.4, 0.48, gap.x), smoothstep(0.38, 0.47, gap.y));
  let slab = world / 0.023;
  let joint = abs(fract(slab) - 0.5);
  let grid_ = abs(fract(world / 0.115 + vec2f(0.37, 0.09)) - 0.5);
  var paved = vec3f(0.36, 0.305, 0.285) * (0.93 + 0.14 * air_hash(floor(slab)));
  paved *= 1.0 - 0.2 * max(smoothstep(0.46, 0.49, joint.x), smoothstep(0.46, 0.49, joint.y));
  paved = mix(paved, vec3f(0.23, 0.17, 0.17), 0.7 * max(smoothstep(0.46, 0.468, grid_.x), smoothstep(0.46, 0.468, grid_.y)));
  var colour = mix(cobble, paved, square_);
  // Kerb and pavement along the houses.
  let kerb = 1.0 - smoothstep(0.0008, 0.0016, abs(near.x - 0.0095));
  colour = mix(colour, vec3f(0.3, 0.27, 0.27), 0.75 * (1.0 - smoothstep(0.009, 0.0098, near.x)));
  colour = mix(colour, vec3f(0.42, 0.36, 0.34), 0.5 * kerb);
  return colour * (0.9 + 0.2 * air_octaves(world * 26.0));
}

struct DistrictRoof {
  colour: vec3f,
  room: f32, // of the piece of the house, for what is broken in it
}
// A house from above: gables side by side along its longer side, each with its own tiles, ridge and chimney.
fn district_roof(world: vec2f, k: u32) -> DistrictRoof {
  let house = air.things[k];
  let long_ = house.z >= house.w;
  let at = select((world - house.xy).yx, world - house.xy, long_);
  let half_ = select(house.wz, house.zw, long_);
  let hall = k == 2u;
  let pieces = select(max(1.0, round(2.0 * half_.x / 0.092)), 1.0, hall);
  let wide = 2.0 * half_.x / pieces;
  let cell = floor((at.x + half_.x) / wide);
  let own = air_hash(vec2f(cell + 1.0, f32(k) + 4.0));
  let other = air_hash(vec2f(cell + 8.0, f32(k) + 2.0));
  let x = at.x + half_.x - (cell + 0.5) * wide;
  let ridge = 0.12 * (other - 0.5) * half_.y;
  // Hipped ends on the hall.
  let deep = half_.y - abs(at.y);
  let end = select(1e3, half_.x - abs(at.x), hall);
  var fall = select(vec2f(0.0, sign(at.y - ridge)), vec2f(sign(at.x), 0.0), end < deep);
  let down = select(abs(at.y - ridge), half_.y - end, end < deep);
  fall = select(fall.yx, fall, long_);
  var tiles = mix(vec3f(0.235, 0.098, 0.066), vec3f(0.19, 0.105, 0.085), own);
  tiles = select(tiles, vec3f(0.125, 0.12, 0.145), own > 0.68);
  tiles = select(tiles, vec3f(0.13, 0.25, 0.21), hall);
  let rows_ = fract(down / 0.0052);
  let column = air_hash(floor(vec2f(at.x / 0.0044, down / 0.0052)));
  tiles *= (0.78 + 0.36 * rows_) * (0.84 + 0.32 * column) * (0.72 + 0.56 * air_octaves(world * 34.0));
  // The slope to the sun is warm, the other holds the evening sky.
  let faces = dot(fall, -normalize(DISTRICT_SUN));
  var light = mix(vec3f(0.3, 0.33, 0.58), vec3f(2.3, 1.42, 0.82), smoothstep(-0.75, 0.95, faces)) * (0.8 + 0.4 * smoothstep(0.0, half_.y, down));
  var colour = tiles * light;
  colour += vec3f(0.5, 0.3, 0.17) * exp(-abs(down) / 0.0013) * 0.5;
  // Fire walls between the pieces and the eaves.
  let wall = abs(abs(x) - 0.5 * wide);
  colour = mix(colour, vec3f(0.27, 0.2, 0.18), select(0.0, 0.8 * (1.0 - smoothstep(0.0012, 0.002, wall)), pieces > 1.0));
  colour *= 0.55 + 0.45 * smoothstep(0.0, 0.004, min(deep, half_.x - abs(at.x)));
  // The ridges where the hall's four slopes meet catch the light.
  colour += select(0.0, 1.0, hall) * vec3f(0.3, 0.32, 0.22) * exp(-abs(end - deep) / 0.0012);
  // A chimney, its shadow, and a skylight that is lit.
  let stack = vec2f(x - (own - 0.5) * 0.5 * wide, at.y - ridge - 0.34 * half_.y * sign(other - 0.5));
  if (!hall) {
    let shaded = air_box(stack - select(vec2f(0.006, 0.008), vec2f(0.008, 0.006), long_), vec2f(0.0065, 0.005));
    colour *= 1.0 - 0.6 * (1.0 - smoothstep(-0.002, 0.003, shaded));
    let brick = air_box(stack, vec2f(0.0055, 0.0038));
    colour = mix(colour, vec3f(0.62, 0.36, 0.25), 1.0 - smoothstep(-0.0006, 0.0006, brick));
    colour = mix(colour, vec3f(0.05, 0.035, 0.035), 1.0 - smoothstep(-0.0006, 0.0006, air_box(stack, vec2f(0.0032, 0.0016))));
    let light_ = air_box(vec2f(x + (other - 0.5) * 0.4 * wide, at.y - ridge + 0.45 * half_.y * sign(own - 0.4)), vec2f(0.0045, 0.0065));
    colour = mix(colour, select(vec3f(0.12, 0.15, 0.24), vec3f(1.5, 0.86, 0.33), other > 0.45), 1.0 - smoothstep(-0.0006, 0.0006, light_));
  } else {
    // Its turret with a clock's light.
    let tower = abs(at.x) + abs(at.y);
    let block_ = max(abs(at.x), abs(at.y)) - 0.021;
    let cap = select(vec3f(0.2, 0.42, 0.34), vec3f(0.075, 0.14, 0.15), at.x + at.y > 0.0);
    colour *= 1.0 - 0.6 * (1.0 - smoothstep(-0.004, 0.006, max(abs(at.x - 0.02), abs(at.y - 0.012)) - 0.021));
    colour = mix(colour, cap * (1.0 + 0.5 * step(at.y, at.x)), 1.0 - smoothstep(-0.0007, 0.0007, block_));
    colour = mix(colour, vec3f(1.5, 0.95, 0.4), 1.0 - smoothstep(0.002, 0.0036, tower));
  }
  return DistrictRoof(colour, own);
}

// The town as it stands, drawn once for a view and its houses; w is how much of the ground's light comes from windows.
@fragment
fn district_backdrop(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy * air.shrink);
  let dot_ = 0.5 * length(v_world((pixel.xy + vec2f(1.0, 0.0)) * air.shrink) - world);
  let near = district_near(world);
  let sun = district_sun(world);
  let shade = 0.5 + 0.5 * smoothstep(-0.01, 0.045, near.x);
  let light = shade * mix(vec3f(0.24, 0.27, 0.47), vec3f(1.5, 0.93, 0.58), sun);
  var colour = district_ground(world, near) * light;
  let under = district_tree(world - 0.02 * DISTRICT_SUN);
  colour *= 1.0 - 0.55 * smoothstep(0.0, 0.25, under.x);
  let tree = district_tree(world);
  if (tree.x > 0.0) {
    let bump = air_octaves(world * 210.0) - air_octaves(world * 210.0 + 0.55 * DISTRICT_SUN);
    let leaf = mix(vec3f(0.07, 0.13, 0.05), vec3f(0.2, 0.17, 0.045), tree.y) * (0.55 + 0.9 * tree.x + 2.2 * bump);
    colour = mix(colour, leaf * mix(vec3f(0.4, 0.46, 0.7), vec3f(1.7, 1.15, 0.68), sun), smoothstep(0.0, 0.12, tree.x));
  }
  if (near.x < dot_) {
    colour = mix(district_roof(world, u32(near.y)).colour, colour, smoothstep(-dot_, dot_, near.x));
  }
  return vec4f(max(colour, vec3f(0.0)), 1.0);
}

// The highest pressure so far at a place, over the air's own.
fn district_kept(at: vec2i) -> f32 {
  let size = vec2i(i32(air.x.w), i32(air.y.w));
  let p = clamp(at, vec2i(0), size - 1);
  return max(airWords[air.words.y + u32(3 * size.x * size.y + p.y * size.x + p.x)] / air.pressure - 1.0, 0.0);
}
fn district_held(cell: vec2f) -> f32 {
  let i = vec2i(floor(cell));
  let f = fract(cell);
  return mix(
    mix(district_kept(i), district_kept(i + vec2i(1, 0)), f.x),
    mix(district_kept(i + vec2i(0, 1)), district_kept(i + vec2i(1, 1)), f.x), f.y,
  );
}
// The highest pressure just before a wall, given by the way it faces, beside a place inside or outside the house.
fn district_facing(world: vec2f, house: vec4f, normal: vec2f) -> f32 {
  let along = clamp(world - house.xy, -house.zw, house.zw);
  let foot = select(along, normal * house.zw, abs(normal) > vec2f(0.5));
  return district_held(air_cell(house.xy + foot + 2.5 / length(air.x.xy) * normal));
}
// The way the wall nearest to a place faces.
fn district_normal(world: vec2f, house: vec4f) -> vec2f {
  let at = world - house.xy;
  let d = abs(at) - house.zw;
  return select(vec2f(0.0, select(-1.0, 1.0, at.y > 0.0)), vec2f(select(-1.0, 1.0, at.x > 0.0), 0.0), d.x > d.y);
}
fn district_wall(world: vec2f, house: vec4f) -> f32 {
  return district_facing(world, house, district_normal(world, house));
}

struct DistrictBreak {
  hit: f32, // the highest pressure before the nearest wall
  fallen: f32, // how far inside the part that has fallen in a place lies, 0 where the house stands
  bare: f32, // 1 where its tiles are gone
  slide: f32, // how thickly its stones lie before it
  room: vec2f, // which room the broken edge runs through, and how far along it
}
// What is broken at a place `away` from the walls, less than 0 inside. Each wall takes down what lies behind it: the harder
// it was hit the deeper, room by room.
fn district_break(world: vec2f, house: vec4f, away: f32) -> DistrictBreak {
  let row = 31.0 * house.x + 17.0 * house.y;
  let at = world - house.xy;
  let nearest = district_normal(world, house);
  if (away > 0.0) {
    let hit = district_facing(world, house, nearest);
    let along = select(world.x, world.y, abs(nearest.x) > 0.5);
    let hard = clamp((hit - DISTRICT_STEPS.z) / 0.6, 0.0, 1.0);
    let spread = (0.004 + 0.03 * hard) * (0.4 + 1.2 * air_noise(vec2f(along / 0.017, row + 9.0)));
    let thick = 0.3 * step(DISTRICT_STEPS.y, hit) + 0.7 * step(DISTRICT_STEPS.z, hit);
    return DistrictBreak(hit, 0.0, 0.0, thick * (1.0 - smoothstep(0.2 * spread, spread + 0.003, away)), vec2f(0.0));
  }
  let tiles = floor(world / 0.0046);
  let hole = air_noise(tiles * 0.24 + row) + 0.18 * air_hash(tiles);
  var broken = DistrictBreak(0.0, 0.0, 0.0, 0.0, vec2f(0.0));
  for (var side = 0u; side < 4u; side++) {
    let way = select(-1.0, 1.0, side % 2u == 1u);
    let normal = select(vec2f(way, 0.0), vec2f(0.0, way), side < 2u);
    let hit = district_facing(world, house, normal);
    if (all(normal == nearest)) {
      broken.hit = hit;
    }
    if (hit < DISTRICT_STEPS.y) {
      continue;
    }
    let inward = dot(house.zw, abs(normal)) - dot(at, normal);
    let along = select(world.x, world.y, side >= 2u);
    let hard = clamp((hit - DISTRICT_STEPS.z) / 0.6, 0.0, 1.0);
    let room = along / 0.046;
    let far = 0.35 + 1.2 * air_hash(vec2f(floor(room), row + f32(side)));
    let deep = select(0.0, (0.017 + 0.055 * hard) * far, hit >= DISTRICT_STEPS.z);
    if (deep - inward > broken.fallen) {
      broken.fallen = deep - inward;
      broken.room = vec2f(floor(room) + 13.0 * f32(side), fract(room));
    }
    let tore = clamp((hit - DISTRICT_STEPS.y) / (DISTRICT_STEPS.z - DISTRICT_STEPS.y), 0.0, 1.0);
    broken.bare = max(broken.bare, step(0.86 - 0.3 * tore, hole) * step(inward, 0.012 + 0.05 * tore + 1.3 * deep));
  }
  return broken;
}
// Broken bricks, plaster and beams.
fn district_stones(world: vec2f) -> vec3f {
  let turned = vec2f(0.86 * world.x - 0.5 * world.y, 0.5 * world.x + 0.86 * world.y) + 0.004 * air_noise(world * 90.0);
  let piece = floor(turned / vec2f(0.0052, 0.0036));
  let kind = air_hash(piece);
  let stone = select(select(vec3f(0.4, 0.17, 0.11), vec3f(0.44, 0.35, 0.29), kind > 0.45), vec3f(0.2, 0.12, 0.08), kind > 0.86);
  let lump = air_octaves(world * 110.0) - air_octaves(world * 110.0 + 0.5 * DISTRICT_SUN);
  return stone * max(0.55 + 0.5 * air_hash(piece + 7.0) + 2.2 * lump, 0.12);
}
fn district_colour(hit: f32) -> vec3f {
  return select(select(DISTRICT_COLOUR_0, DISTRICT_COLOUR_1, hit >= DISTRICT_STEPS.y), DISTRICT_COLOUR_2, hit >= DISTRICT_STEPS.z);
}
fn district_air(cell: vec2f) -> vec4f {
  let edge = min(min(cell.x, air.x.w - 1.0 - cell.x), min(cell.y, air.y.w - 1.0 - cell.y));
  return mix(vec4f(0.0, 0.0, 1.0, 1.0), air_smooth(airState, cell), smoothstep(0.0, 24.0, edge));
}

@fragment
fn district_picture(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let world = v_world(pixel.xy);
  let dot_ = length(v_world(pixel.xy + vec2f(1.0, 0.0)) - world);
  let uv = pixel.xy / view.transform1.yz;
  let near = district_near(world);
  let house = air.things[u32(near.y)];
  let cell = air_cell(world);
  let gas = district_air(cell);
  let open_ = smoothstep(-0.5 * dot_, 0.5 * dot_, near.x);
  if (air.knife > 0.5) {
    return vec4f(mix(air_solid(), air_bare(gas, pixel.xy), open_), 1.0);
  }
  // What shows nowhere in a still town is worked out only where it does: it took most of the time of a picture.
  var harm = DistrictBreak(0.0, 0.0, 0.0, 0.0, vec2f(0.0));
  if (near.x <= 0.06) {
    harm = district_break(world, house, near.x);
  }
  let broken = smoothstep(DISTRICT_STEPS.x, DISTRICT_STEPS.x + 0.004, harm.hit);
  let fire = blast_lit(world);
  // The ground through the air: a front bends the light, its pressure shows as a pale glow and what follows it as a shade.
  let bend = gas.xy / (0.03 + length(gas.xy));
  let seen = clamp(uv + 0.0045 / dot_ * bend * smoothstep(0.0, 0.01, near.x) / view.transform1.yz, vec2f(0.0), vec2f(1.0));
  var ground = textureSampleLevel(airBackdrop, airLinear, seen, 0.0).rgb;
  var windows = 0.0;
  for (var k = 0u; k < 12u && near.x < 0.05; k++) {
    let one = air.things[k];
    if (one.z > 0.0 && district_box(world, one) < 0.05) {
      windows += district_window(world, one) * (1.0 - smoothstep(DISTRICT_STEPS.x, DISTRICT_STEPS.x + 0.006, district_wall(world, one)));
    }
  }
  ground += vec3f(1.5, 0.74, 0.24) * windows;
  // Glass, then tiles and stones before the walls.
  if (broken > 0.0) {
    let speck = floor(world / 0.0021);
    let shard = air_hash(speck);
    let glass = broken * step(0.86, shard) * exp(-max(near.x, 0.0) / 0.008) * (1.0 - harm.slide);
    ground = mix(ground, vec3f(0.75, 0.9, 1.05) * (0.5 + 1.2 * air_hash(speck + 4.0)), 0.75 * glass);
  }
  var heap = 0.0;
  var stones = vec3f(0.0);
  if (harm.slide >= 0.01 || harm.fallen >= 1e-5) {
    heap = air_octaves(world * 150.0);
    stones = district_stones(world);
  }
  ground = mix(ground, stones, smoothstep(0.62, 0.7, heap + 0.42 * harm.slide) * step(0.01, harm.slide));
  let over = gas.z - 1.0;
  ground += vec3f(1.0, 0.86, 0.66) * (0.42 * smoothstep(0.004, 0.3, over) + 0.5 * dot(bend, bend) * smoothstep(0.0, 0.03, abs(over)));
  ground *= 1.0 - 0.3 * smoothstep(0.004, 0.08, -over);
  // Smoke with folds, and the fire that shows between them.
  if (gas.w > 1.12) {
    let fold = air_octaves(world * 75.0 + 0.6 * bend);
    let hot = gas.w * (0.62 + 0.76 * fold);
    ground = mix(ground, vec3f(0.07, 0.058, 0.06) * (0.7 + 1.1 * fold), 0.8 * smoothstep(1.12, 2.0, gas.w) * smoothstep(0.2, 0.5, fold + 0.1 * gas.w));
    ground += blast_glow(1.15 * hot) + vec3f(1.1, 0.36, 0.07) * smoothstep(1.4, 4.0, gas.w) * smoothstep(1.4, 4.0, gas.w);
  }
  // The roof, open where the wall before it is gone.
  var roof = textureSampleLevel(airBackdrop, airLinear, uv, 0.0).rgb;
  let slates = 1.0 - smoothstep(0.2, 0.3, abs(fract(select(world.x, world.y, house.w > house.z) / 0.0066) - 0.5));
  roof = mix(roof, mix(vec3f(0.03, 0.022, 0.028), vec3f(0.3, 0.19, 0.12), slates), harm.bare);
  if (harm.fallen >= 1e-5) {
    // Where it fell in, one looks down on floors and the walls between the rooms, under what came down.
    let plan = (world - house.xy) / vec2f(0.034, 0.03);
    let rooms = abs(fract(vec2f(plan.x + 0.37 * floor(plan.y), plan.y)) - 0.5);
    let wall = smoothstep(0.44, 0.455, max(rooms.x, rooms.y)) * step(0.4, air_noise(world * 55.0 + 3.0));
    let shade = 0.45 + 0.55 * smoothstep(0.0, 0.1, 0.5 - max(rooms.x, rooms.y));
    let board = 0.8 + 0.2 * step(0.2, fract(world.y / 0.0024));
    let floor_ = mix(vec3f(0.13, 0.085, 0.062) * shade * board, vec3f(0.38, 0.3, 0.27), wall);
    roof = mix(floor_, stones, smoothstep(0.5, 0.58, heap - 0.04 + 0.3 * exp(near.x / 0.014) + 0.12 * exp(-harm.fallen / 0.006)));
    // The broken edge, which the tilted view draws out to a height: the papered walls of the rooms on two storeys, with the
    // floors and the walls between them.
    let cut = harm.fallen / 0.012;
    let storey = step(0.5, cut);
    let kind = air_hash(vec2f(harm.room.x + 5.0 * storey, 23.0 * house.x));
    var paper = mix(vec3f(0.3, 0.2, 0.12), vec3f(0.13, 0.19, 0.17), step(0.35, kind));
    paper = mix(paper, vec3f(0.27, 0.13, 0.12), step(0.7, kind)) * (0.4 + 0.75 * fract(2.0 * cut));
    let beam = 1.0 - smoothstep(0.035, 0.065, min(abs(cut - 0.5), cut));
    let between = 1.0 - smoothstep(0.03, 0.05, min(harm.room.y, 1.0 - harm.room.y));
    paper = mix(paper, vec3f(0.34, 0.27, 0.23), max(beam, between));
    roof = mix(roof, paper, 1.0 - smoothstep(0.92, 1.02, cut));
  }
  // The step of damage along the wall.
  let rim = broken * (1.0 - smoothstep(0.0022 - 0.7 * dot_, 0.0022 + 0.7 * dot_, -near.x));
  roof = mix(roof, 1.1 * district_colour(harm.hit), rim);
  let shine = vec3f(1.0, 0.75, 0.6) * min(fire, vec3f(0.12));
  roof += (roof + 0.05) * 9.0 * shine;
  ground += (ground + 0.08) * 12.0 * shine;
  return vec4f(max(mix(roof, ground, open_), vec3f(0.0)), 1.0);
}

// The town's heights in world units for the tilted view, a node every 1 / DISTRICT_COLUMNS of the longer side.
fn district_node() -> f32 {
  return max(view.transform1.y, view.transform1.z) / DISTRICT_COLUMNS;
}
// How high a whole roof is: along a ridge from gable to gable, or the hall's four slopes and its tower.
fn district_roof_height(world: vec2f, k: u32) -> f32 {
  let house = air.things[k];
  let long_ = house.z >= house.w;
  let at = abs(select((world - house.xy).yx, world - house.xy, long_));
  let deep = max(select(house.wz, house.zw, long_) - at, vec2f(0.0));
  if (k == 2u) {
    let tower = max(at.x, at.y);
    return district_tall(k) + select(0.7 * min(deep.x, deep.y), 0.085 - 1.1 * tower, tower < 0.021);
  }
  return district_tall(k) + 0.5 * deep.y;
}
@fragment
fn district_heights(@builtin(position) pixel: vec4f) -> @location(0) f32 {
  let world = v_world(min(floor(pixel.xy) * district_node(), view.transform1.yz));
  let near = district_near(world);
  if (near.x > 0.0) {
    let tree = district_tree(world);
    let heap = air_octaves(world * 90.0) * district_break(world, air.things[u32(near.y)], near.x).slide;
    return select(0.014 * heap * step(near.x, 0.05), 0.008 + 0.026 * smoothstep(0.0, 0.7, tree.x), tree.x > 0.02);
  }
  let k = u32(near.y);
  let harm = district_break(world, air.things[k], min(near.x, 0.0));
  let roof = district_roof_height(world, k) - 0.004 * harm.bare;
  // What fell in lies in heaps, and against what still stands.
  let heap = 0.004 + 0.022 * air_octaves(world * 45.0);
  return select(roof, mix(roof, heap, min(harm.fallen / 0.012, 1.0)), harm.fallen > 0.0);
}

struct DistrictWall {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f, // along the wall from the house's middle, and up, in world units
  @location(1) foot: vec2f, // the place on the wall's line
  @location(2) @interpolate(flat) house: u32,
  @location(3) @interpolate(flat) side: u32, // 0 and 1 across x, 2 and 3 across y
}
// The walls of each house that face the eye, up to its roof and cut off where the picture ends. A wall stands on the last
// line of nodes inside the house, where the surface starts to fall, and is drawn before that slope.
@vertex
fn district_wall_vertex(@builtin(vertex_index) vertex: u32) -> DistrictWall {
  let k = vertex / 24u;
  let side = (vertex / 6u) % 4u;
  let house = air.things[k];
  let corner = array<vec2f, 6>(vec2f(-1.0, 0.0), vec2f(1.0, 0.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0))[vertex % 6u];
  let way = select(-1.0, 1.0, side % 2u == 1u);
  let across = side < 2u;
  let sides = select(vec2f(way, corner.x), vec2f(corner.x, way), across);
  let node = stand.size.z;
  let edge = v_css(house.xy + sides * house.zw);
  let inner = select(ceil(edge / node), floor(edge / node), sides > vec2f(0.0)) * node;
  let css = clamp(inner, vec2f(0.0), stand.size.xy);
  let foot = v_world(css * view.transform1.yz / vec2f(view.transform1.w, view.transform2.x));
  let up = corner.y * (district_tall(k) + 0.5 * min(house.z, house.w));
  var place = tilt_place(stand, css, tilt_over(stand, up));
  place.z -= 1.5 * node / stand.place.w;
  let faces = select(vec2f(way, 0.0), vec2f(0.0, way), across);
  let low = v_css(house.xy - house.zw);
  let high = v_css(house.xy + house.zw);
  if (house.z <= 0.0 || faces.x * stand.turn.y + faces.y * stand.turn.x <= 0.0 || any(high < vec2f(node)) || any(low > stand.size.xy - node)) {
    place = vec4f(2.0, 2.0, 2.0, 1.0);
  }
  let from_ = foot - house.xy;
  return DistrictWall(place, vec2f(select(from_.y, from_.x, across), up), foot, k, side);
}
@fragment
fn district_wall_fragment(in: DistrictWall) -> @location(0) vec4f {
  let house = air.things[in.house];
  let across = in.side < 2u;
  let far = in.side % 2u == 1u;
  let way = select(-1.0, 1.0, far);
  let half_ = select(house.w, house.z, across);
  let along = clamp(in.at.x, -half_, half_);
  let normal = select(vec2f(way, 0.0), vec2f(0.0, way), across);
  let foot = in.foot;
  if (in.at.y > district_roof_height(foot, in.house)) {
    discard;
  }
  let hit = district_facing(foot, house, normal);
  let tall = district_tall(in.house);
  let grain = air_octaves(vec2f(along, in.at.y) * 150.0);
  // What still stands of a fallen wall ends in broken bricks.
  let hard = clamp((hit - DISTRICT_STEPS.z) / 0.6, 0.0, 1.0);
  let bricks = air_hash(floor(vec2f(along / 0.0042, house.y * 90.0)));
  let left = select(1e3, tall * ((0.62 - 0.45 * hard) * (0.35 + 1.1 * air_noise(vec2f(along / 0.017, 40.0 * house.y))) + 0.1 * bricks), hit >= DISTRICT_STEPS.z);
  if (in.at.y > left) {
    discard;
  }
  if (air.knife > 0.5) {
    return vec4f(select(vec3f(0.018), 1.4 * air_solid(), air.knife > 2.5), 0.0);
  }
  let piece = floor((along + half_) / 0.092);
  let own = air_hash(vec2f(piece + 3.0, f32(in.house) + 11.0 + f32(in.side)));
  var colour = mix(mix(vec3f(0.42, 0.33, 0.24), vec3f(0.4, 0.24, 0.17), step(0.4, own)), vec3f(0.34, 0.33, 0.33), step(0.72, own));
  colour *= 0.86 + 0.28 * grain;
  let brick = vec2f(along / 0.0062, in.at.y / 0.0028);
  let joint = abs(fract(vec2f(brick.x + 0.5 * (floor(brick.y) % 2.0), brick.y)) - 0.5);
  let bare = vec3f(0.27, 0.115, 0.075) * (1.0 - 0.45 * max(smoothstep(0.4, 0.48, joint.x), smoothstep(0.32, 0.46, joint.y)));
  let tore = clamp((hit - DISTRICT_STEPS.y) / 0.2, 0.0, 1.0) * step(DISTRICT_STEPS.y, hit);
  colour = mix(colour, bare, smoothstep(0.0, 0.05, tore * 0.75 - air_noise(vec2f(along, in.at.y) * 70.0) + 0.1) * step(0.01, tore));
  // Two rows of windows, the lower one that whose light falls on the pavement.
  let storey = tall / 2.0;
  let row = floor(in.at.y / storey);
  let count = along / 0.024;
  let pane = vec2f(abs(fract(count) - 0.5) * 0.024, abs(in.at.y - (row + 0.54) * storey)) - vec2f(0.0052, 0.0095);
  let edge = max(pane.x, pane.y);
  let whole = 1.0 - step(DISTRICT_STEPS.x, hit);
  let lit = district_lit(count, across, far, house, row) * whole;
  let faces = dot(normal, -normalize(DISTRICT_SUN));
  colour *= mix(vec3f(0.34, 0.36, 0.56), vec3f(1.75, 1.12, 0.72), smoothstep(-0.1, 0.75, faces));
  colour *= (0.6 + 0.4 * smoothstep(0.0, 0.02, in.at.y)) * (0.65 + 0.35 * smoothstep(0.0, 0.007, abs(tall - in.at.y)));
  colour = mix(colour, colour * 1.5 + 0.02, 1.0 - smoothstep(0.0007, 0.0015, edge));
  let bars = min(abs(fract(count) - 0.5) * 0.024, abs(in.at.y - (row + 0.66) * storey));
  let shards = step(0.6, air_noise(vec2f(along, in.at.y) * 420.0)) * smoothstep(-0.0035, 0.0, edge);
  var glass = mix(vec3f(0.05, 0.065, 0.12), vec3f(1.5, 0.84, 0.31) * (0.75 + 0.35 * grain), lit);
  glass = mix(glass, vec3f(0.012, 0.01, 0.014) + 0.22 * vec3f(0.7, 0.85, 1.0) * shards, 1.0 - whole);
  glass = mix(glass, colour, whole * (1.0 - smoothstep(0.0004, 0.001, bars)));
  colour = mix(colour, glass, 1.0 - smoothstep(-0.0004, 0.0003, edge));
  // The step of damage under the eaves.
  colour = mix(colour, 1.1 * district_colour(hit), (1.0 - whole) * (1.0 - smoothstep(0.0024, 0.0032, abs(in.at.y - tall + 0.003))));
  colour += (colour + 0.05) * 9.0 * vec3f(1.0, 0.75, 0.6) * min(blast_lit(foot), vec3f(0.12));
  return vec4f(max(colour, vec3f(0.0)), 0.0);
}
