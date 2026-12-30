// The finished picture: what was kept, the core's light on it, the water before it, what moves, and the evening outside.
@group(3) @binding(5) var answering: texture_2d<f32>;
@group(3) @binding(6) var moved: texture_2d<f32>;

@fragment fn show_fragment(@builtin(position) at_: vec4f) -> @location(0) vec4f {
  set_light();
  let place = in_picture(at_).xy;
  let at = vec2i(place);
  let way = sight(place);
  let far = far_at(at);
  let open_air = textureLoad(deep, at, 0) == 0.0;
  let p = eye.at.xyz + way * far;
  var c: vec3f;
  // The bloom reads the picture's alpha as what glows by itself: only the core does.
  var glow = 0.0;
  let still = unkept(smoothed(painted, place).rgb);
  if (open_air) {
    c = still;
  } else {
    let answer = smoothed(answering, place);
    let bright = max(still.r, max(still.g, still.b));
    c = still * mix(mix(0.10, 1.0, opened(at)), 1.0, smoothstep(0.35, 1.8, bright));
    c += answer.rgb * answer.rgb * corelight(p) * mix(0.75, 3.2, smoothstep(2.1, 2.3, length(p.xz)));
    if (length(p.xz) < 1.9 && p.y > FUEL_FROM - 0.15 && p.y < FUEL_TO + 0.2) {
      // A little into the assembly, so that its own light shows on its face.
      let own = of_assembly(p + normalize(vec3f(way.x, 0.0, way.z)) * 0.05);
      let wet = smoothstep(0.03, -0.03, p.y - plant.level);
      // Rods stand dark before the light between them.
      c += answer.a * wet * own.x * (vec3f(0.02, 0.30, 0.95) + vec3f(0.10, 0.42, 0.55) * own.x) * 1.15;
      glow = 0.30 * min(1.2, wet * own.x * own.x) + 0.16 * smoothstep(0.8, 1.6, own.y);
      let q = in_core(p);
      var broken_ = 0.0;
      if (own.w > 0.02) {
        // Burst and bent rods, black with oxide; where the fuel is molten it has run together.
        let torn = 0.5 * noise3(p * vec3f(75.0, 4.0, 75.0)) + 0.5 * noise3(p * vec3f(9.0, 6.0, 9.0));
        let broken = 0.85 * smoothstep(0.52, 0.40, torn) * min(1.0, own.w);
        let lump = smoothstep(1.2, 1.8, own.w);
        let shade_ = 0.35 + 1.1 * noise3(p * 38.0 + 5.0);
        c = mix(c, c * 0.12, broken);
        c = mix(c, vec3f(0.040, 0.034, 0.030) * shade_ + glowing(own.y) * mix(0.12, 0.95, smoothstep(0.68, 0.30, 0.65 * noise3(p * 6.0) + 0.35 * noise3(p * 19.0))), lump);
        broken_ = max(broken * 0.8, lump);
      }
      let mottled = 0.055 * (noise3(p * vec3f(34.0, 7.0, 34.0)) - 0.5);
      c += glowing(own.y + mottled) * (1.0 - 0.8 * answer.a) * (1.0 - 0.85 * broken_) * mix(1.0, 0.62, smoothstep(0.42, 0.50, max(abs(fract(q.x + 0.5) - 0.5), abs(fract(q.z + 0.5) - 0.5))));
    }
  }
  c = through_water(c, eye.at.xyz, way, far, 14);
  let wet = wet_way(eye.at.xyz, way, far);
  if (wet.y > wet.x) {
    // The water stands where the wall was taken away: it has a skin, brighter where one looks along it.
    let q = eye.at.xyz + way * wet.x;
    let v = normalize(way);
    var n = normalize(vec3f(q.x, 0.0, q.z));
    if (abs(q.y - plant.level) < 0.004) {
      let r = 6.0 * vec3f(q.x, plant.time * 0.5, q.z);
      n = normalize(vec3f(0.10 * (noise3(r) - 0.5), 1.0, 0.10 * (noise3(r + 9.0) - 0.5)));
    }
    let glance = 0.02 + 0.98 * pow(1.0 - clamp(-dot(n, v), 0.0, 1.0), 5.0);
    c = mix(c, around(reflect(v, n), 0.2) * 1.6 + corelight(q) * 0.25, min(0.75, glance) * in_vessel(q * vec3f(0.99, 1.0, 0.99)));
  }
  let over = smoothed(moved, place);
  if (over.a > 0.0) {
    c = mix(c, unkept(over.rgb / over.a), over.a);
    glow *= 1.0 - over.a;
  }
  return vec4f(pow(exposed(c), vec3f(2.2)), glow);
}

// ---- Bubbles where the water boils
struct Bubble { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) world: vec3f, @location(2) far: f32 }
@vertex fn bubble_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) k: u32) -> Bubble {
  let f = f32(k);
  let chance = vec4f(hash(vec2f(f, 1.0)), hash(vec2f(f, 5.0)), hash(vec2f(f, 7.0)), hash(vec2f(f, 13.0)));
  let bottom = 3.6;
  let run = fract(chance.x + plant.time * (0.16 + 0.10 * chance.y));
  let a = 6.2831853 * chance.z;
  let r = 2.0 * sqrt(chance.w);
  let y = mix(bottom, plant.level - 0.02, run);
  let world = vec3f(r * cos(a) + 0.03 * sin(9.0 * run + f), y, r * sin(a) + 0.03 * cos(8.0 * run + f));
  let size = (0.008 + 0.026 * pow(chance.y, 3.0)) * (0.5 + 0.8 * run);
  let q = vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0;
  let there = world + size * (q.x * eye.right.xyz + vec3f(0.0, q.y, 0.0));
  var at = shown_at(there);
  if (round_at(world).w < 0.02) { at = vec4f(0.0, 0.0, 2.0, 1.0); }
  return Bubble(at, q, world, dot(world - eye.at.xyz, eye.ahead.xyz));
}
@fragment fn bubble_fragment(in: Bubble) -> @location(0) vec4f {
  let r2 = dot(in.p, in.p);
  if (r2 > 1.0 || in.far > far_at(vec2i(in_picture(in.at).xy))) { discard; }
  let rim = 0.10 + 0.75 * pow(r2, 2.5);
  let shine = smoothstep(0.30, 0.05, length(in.p - vec2f(-0.35, 0.42)));
  let light = round_at(in.world);
  let c = vec3f(0.10, 0.15, 0.18) + BLUE * 2.2 * light.y + HOT * 1.6 * light.z;
  let a = clamp(rim * 0.7 + shine, 0.0, 1.0);
  return vec4f(pow(exposed(c * (rim + 2.0 * shine)), vec3f(2.2)), 0.55 * a);
}

// ---- The town's lamps
struct Lamp { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) far: f32, @location(2) @interpolate(flat) color: vec4f }
@vertex fn lamp_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) k: u32) -> Lamp {
  let spot = spots[SPOTS_FROM[BY_LAMPS] + k];
  let what = u32(spot.w);
  let kind = what & 3u;
  let order = fract(spot.w);
  let far = dot(spot.xyz - eye.at.xyz, eye.ahead.xyz);
  // No smaller than a pixel, but then paler.
  let pixel = far / eye.right.w * eye.ahead.w;
  let true_ = select(vec2f(0.29 * BAY, 0.26 * FLOOR), vec2f(1.5), kind == 2u);
  let size = max(true_, vec2f(0.55 * pixel));
  let q = vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0;
  let across = select(select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), kind == 1u), eye.right.xyz, kind == 2u);
  var at = shown_at(spot.xyz + across * size.x * q.x + vec3f(0.0, size.y * q.y, 0.0));
  let fed = (f32(what >> 2u) + 0.5) / DISTRICTS < plant.fed;
  if (!fed || order > plant.wanted) { at = vec4f(0.0, 0.0, 2.0, 1.0); }
  let warm = fract(order * 57.0);
  var color = mix(vec3f(1.0, 0.56, 0.22), vec3f(1.0, 0.84, 0.58), warm) * (0.55 + 0.6 * fract(order * 131.0));
  if (kind == 2u) { color = vec3f(1.0, 0.50, 0.16) * 0.9; }
  let pale = true_.x * true_.y / (size.x * size.y);
  return Lamp(at, select(vec2f(0.0), q, kind == 2u), far, vec4f(color, pale * exp(-max(0.0, far - 500.0) / 1800.0)));
}
@fragment fn lamp_fragment(in: Lamp) -> @location(0) vec4f {
  if (in.far > far_at(vec2i(in_picture(in.at).xy)) * 1.004 + 0.3) { discard; }
  let a = in.color.a * exp(-5.0 * dot(in.p, in.p));
  return vec4f(pow(exposed(in.color.rgb * 1.5), vec3f(2.2)) * a, 0.6 * a);
}

// ---- How water and steam go; drawn slower than they are, and only how fast and how much is computed
struct Trace { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) far: f32, @location(2) @interpolate(flat) color: vec4f, @location(3) @interpolate(flat) soft: f32 }
const BOILER = vec3f(10.6, 9.1, -2.2);
@vertex fn trace_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) k: u32) -> Trace {
  let f = f32(k);
  let chance = vec4f(hash(vec2f(f, 2.0)), hash(vec2f(f, 6.0)), hash(vec2f(f, 8.0)), hash(vec2f(f, 14.0)));
  let q = vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0;
  var p = vec3f(0.0, -99.0, 0.0);
  var size = vec2f(0.0);
  var color = vec4f(0.0);
  var soft = 0.0;
  if (k < WATER_TRACES) {
    // Down along the wall, below the core inward, up through it.
    let run = fract(chance.x + plant.water_run * 0.075) * 14.4;
    let a = 6.2831853 * chance.y;
    let own_ = 1.66 * sqrt(chance.z);
    let turns = smoothstep(6.4, 7.6, run);
    let r = mix(2.06, own_, turns);
    let y = select(8.4 - run, 1.5 + max(0.0, run - 7.4), run > 6.9);
    p = vec3f(r * sin(a), y, r * cos(a));
    let fades = smoothstep(0.0, 0.5, run) * smoothstep(14.4, 13.6, run) * step(y, plant.level);
    size = mix(vec2f(0.0065, 0.035), vec2f(0.016, 0.09), plant.hall);
    color = vec4f(vec3f(0.30, 0.42, 0.48) + corelight(p) * 1.2, mix(0.34, 0.16, plant.hall) * fades);
    soft = 0.4;
  } else if (k < BOIL_TRACES) {
    // Boiling between the generator's tubes, up to where its water ends.
    let top = 2.4 + 9.8 * plant.boilers;
    let run = fract(chance.x + plant.steam_run * (0.10 + 0.05 * chance.y));
    let y = mix(2.4, top, run);
    p = BOILER + vec3f((2.0 * chance.z - 1.0) * 1.38 + 0.05 * sin(20.0 * run + f), y, 0.06 + 0.1 * chance.w);
    size = vec2f(0.022 + 0.045 * chance.w * run);
    color = vec4f(0.75, 0.86, 0.92, 0.34 * step(chance.y, plant.boiling * 1.2) * step(0.02, plant.boilers));
    soft = 0.2;
  } else if (k < STEAM_TRACES) {
    let run = fract(chance.x + plant.steam_run * (0.16 + 0.05 * chance.y));
    let fades = smoothstep(0.0, 0.12, run) * smoothstep(1.0, 0.80, run);
    var much = 0.020 * step(chance.y, plant.boiling * 1.1);
    if (k % 5u == 0u) {
      // Off the water, through the driers, out at the top.
      let y = mix(11.6, 21.4, run);
      let wide = mix(1.5, 0.22, smoothstep(17.5, 21.0, y));
      p = BOILER + vec3f((2.0 * chance.z - 1.0) * wide, y, 0.1);
      size = vec2f(mix(0.60, 0.26, run), mix(0.8, 0.45, run));
    } else {
      // Into the middle of a turbine, through its blades to both ends, and down to the condenser.
      let first = k % 5u < 3u;
      let side_ = select(-1.0, 1.0, chance.z > 0.5);
      let along = smoothstep(0.0, 0.62, run);
      let a = (chance.w - 0.5) * 2.6;
      let r = mix(1.15, 2.35, along * along);
      let falls = max(0.0, run - 0.62) / 0.38;
      let x = select(49.2, 38.9, first) + side_ * mix(0.1, 3.5, along);
      p = vec3f(x, 15.7 + r * sin(a) - falls * select(1.5, 6.5, first), -4.5 + 0.25 + 0.5 * r * cos(a) * (1.0 - falls));
      size = vec2f(mix(0.45, 1.1, run), mix(0.25, 0.7, run));
      much = 0.013 * step(chance.y, plant.steam_much * 1.1);
    }
    color = vec4f(0.95, 0.86, 0.78, much * fades);
    soft = 1.0;
  } else {
    // What has turned to water drips off the condenser's tubes.
    let run = fract(chance.x + plant.steam_run * 0.5);
    p = vec3f(mix(35.0, 42.8, chance.y), mix(mix(5.0, 9.4, chance.z), 3.4, run * run), -4.42);
    size = vec2f(0.022, 0.09);
    color = vec4f(0.55, 0.78, 0.95, 0.75 * step(chance.w, plant.steam_much));
    soft = 0.3;
  }
  let there = p + eye.right.xyz * size.x * q.x + vec3f(0.0, size.y * q.y, 0.0);
  var at = shown_at(there);
  if (color.a < 0.004) { at = vec4f(0.0, 0.0, 2.0, 1.0); }
  return Trace(at, q, dot(p - eye.at.xyz, eye.ahead.xyz), color, soft);
}
@fragment fn trace_fragment(in: Trace) -> @location(0) vec4f {
  let r2 = dot(in.p, in.p);
  if (r2 > 1.0 || in.far > far_at(vec2i(in_picture(in.at).xy))) { discard; }
  let a = in.color.a * mix(1.0, (1.0 - r2) * (1.0 - r2), in.soft);
  return vec4f(pow(exposed(in.color.rgb), vec3f(2.2)) * a, 0.0);
}
