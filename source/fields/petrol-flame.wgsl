// The gas in the chamber, looked through along the way of sight. The flame's ball and what is burnt come from the model;
// its wrinkles and its colors are drawn: a thin blue front, behind it the paler warm glow of hot gas, and a white-blue flash
// where the rest ignites by itself.
struct Glass { @builtin(position) at: vec4f }
const ROOM = 0.30;
@vertex fn flame_vertex(@builtin(vertex_index) i: u32) -> Glass {
  var low = vec2f(1e9);
  var high = vec2f(-1e9);
  for (var k = 0u; k < 8u; k++) {
    let p = shown_at(vec3f(select(-1.0, 1.0, (k & 1u) == 1u) * (HALF + ROOM), select(engine.crown - ROOM, engine.rim + ROOF + ROOM, (k & 2u) == 2u), select(-HALF, 0.02, (k & 4u) == 4u)));
    low = min(low, p.xy / p.w);
    high = max(high, p.xy / p.w);
  }
  return Glass(vec4f(select(low.x, high.x, (i & 1u) == 1u), select(low.y, high.y, i > 1u), 0.5, 1.0));
}
fn wrinkles(p: vec3f) -> f32 {
  let q = p / engine.fine;
  let t = engine.time * 0.7;
  return 0.55 * soft3(q + vec3f(0.0, 0.0, t)) + 0.30 * soft3(q * 2.1 + 5.0) + 0.15 * soft3(q * 4.4 + 11.0) - 0.5;
}
fn field_at(p: vec3f) -> vec2f {
  let at = vec2f((p.x / HALF * 0.5 + 0.5) * 64.0, -p.z / HALF * 32.0) - 0.5;
  let i = clamp(vec2i(floor(at)), vec2i(0), vec2i(62, 30));
  let f = clamp(at - vec2f(i), vec2f(0.0), vec2f(1.0));
  let k = i.y * 64 + i.x;
  return mix(mix(field[k], field[k + 1], f.x), mix(field[k + 64], field[k + 65], f.x), f.y);
}
/** Light a dm sends out, and what of the light behind it a dm keeps back. */
fn gas_at(p: vec3f, way: vec3f) -> vec4f {
  let plug = vec3f(0.0, engine.rim + ROOF - 0.03, 0.0);
  let far = distance(p, plug);
  let grown = min(1.0, engine.radius / 0.12);
  let d = far - engine.radius + 0.55 * engine.fine * wrinkles(p) * grown;
  let behind = smoothstep(0.006, -0.012, d);
  // A sheet so thin shines where it is seen along itself.
  let edge = 1.0 - abs(dot(way, (p - plug) / max(far, 1e-4)));
  let front_ = exp(-pow(d / 0.011, 2.0)) * step(engine.burnt, 0.985) * (0.10 + 0.90 * edge * edge);
  let clouds = 0.6 + 0.8 * soft3(p * 9.0 + vec3f(0.0, engine.time, 0.0));
  var light = FRONT_BLUE * 17.0 * front_ + BURNT_WARM * 0.95 * behind * clouds + vec3f(0.30, 0.50, 1.0) * 0.9 * behind * exp(d / 0.04) * (0.2 + 0.8 * edge);
  if (engine.knocks > 0.0) {
    let f = field_at(p);
    let own = max(0.0, f.y - behind);
    light = mix(light, vec3f(0.50, 0.60, 1.0) * max(0.6, 4.0 + 0.10 * f.x), smoothstep(0.1, 0.7, own));
    light *= clamp(1.0 + 0.025 * f.x, 0.25, 3.0);
  }
  // What has not burnt is a haze, the denser the more it is pressed together.
  let haze = vec3f(0.016, 0.050, 0.056) * engine.dense * engine.fresh * (1.0 - behind);
  return vec4f(light * engine.burning * 2.6 + haze, (0.35 + 1.1 * behind) * engine.burning + 0.05 * engine.dense * engine.fresh);
}
@fragment fn flame_fragment(in: Glass) -> @location(0) vec4f {
  let at = in_picture(in.at).xy;
  let way = sight(at);
  let start = eye.at.xyz;
  // From the cut on, as far as the next metal.
  let far = min(far_at(vec2i(at)), (-HALF - start.z) / way.z);
  let near = max((0.0 - start.z) / way.z, 0.0);
  var light = vec3f(0.0);
  var clear = 1.0;
  let top = engine.rim + ROOF - BALL;
  if (far > near) {
    let each = (far - near) / 40.0;
    let shake = fract(52.9829189 * fract(dot(floor(in.at.xy), vec2f(0.06711056, 0.00583715))));
    for (var k = 0; k < 40; k++) {
      let p = start + way * (near + each * (f32(k) + shake));
      if (length(p.xz) < HALF && p.y > engine.crown && length(p - vec3f(0.0, top, 0.0)) < BALL) {
        let g = gas_at(p, normalize(way));
        let long = each * length(way);
        light += clear * g.xyz * long;
        clear *= exp(-g.w * long);
      }
    }
  }
  // A little of it spreads in the eye.
  let p = start + way * near;
  let off = length(max(abs(vec2f(p.x, p.y - 0.5 * (engine.crown + engine.rim + ROOF))) - vec2f(min(engine.radius, HALF) * 0.8, 0.02), vec2f(0.0)));
  light += engine.burning * mix(BURNT_WARM, FRONT_BLUE, 0.35) * 0.10 * exp(-off * 11.0) * smoothstep(ROOM, 0.05, off);
  let gap = length(p.xy - vec2f(0.0, engine.rim + ROOF - 0.03));
  light += engine.spark * vec3f(0.55, 0.62, 1.0) * (6.0 * exp(-gap * 90.0) + 0.5 * exp(-gap * 16.0));
  let shown = pow(exposed(light), vec3f(2.2));
  return vec4f(shown, 1.0 - clear);
}

// ---- The gas as grains. How much comes, stays and goes is the model's; which way each grain takes is drawn.
struct Grain { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) @interpolate(flat) long: f32, @location(2) far: f32, @location(3) @interpolate(flat) color: vec4f }
/** A place on a way (0 in, 1 out), this share along it. */
fn on_way(way: u32, along_: f32, chance: vec4f) -> vec3f {
  let t = clamp(along_, 0.0, 1.0) * f32(STEPS - 1);
  let i = min(u32(t), STEPS - 2u);
  let a = ways[way * STEPS + i];
  let b = ways[way * STEPS + i + 1u];
  let q = mix(a, b, t - f32(i));
  let ahead = normalize(b.xy - a.xy);
  let r = 0.9 * q.z * sqrt(chance.y);
  let turn = PI_ * chance.z;
  return vec3f(q.xy + vec2f(-ahead.y, ahead.x) * r * cos(turn) + vec2f(0.0, engine.rim), -r * sin(turn) - 0.004);
}
const PI_ = 3.14159265;
/** A place in the cylinder. Grains tumble, are pressed together with it, and come and go by their rank through a valve. */
fn in_cylinder(m: Flow, chance: vec4f, rank: f32) -> vec3f {
  let out = sqrt(chance.x);
  let turn = 2.0 * PI_ * chance.y + m.stir * (1.35 - out);
  let u = out * cos(turn);
  let v = out * sin(turn);
  // A round tumble in a square.
  let k = 2.0 * sqrt(2.0);
  let x = 0.485 * (sqrt(max(0.0, 2.0 + u * u - v * v + k * u)) - sqrt(max(0.0, 2.0 + u * u - v * v - k * u)));
  let y = 0.485 * (sqrt(max(0.0, 2.0 - u * u + v * v + k * v)) - sqrt(max(0.0, 2.0 - u * u + v * v - k * v)));
  let z = -sqrt(max(0.0, 1.0 - x * x)) * chance.z;
  let flat_ = vec2f(x, z) * HALF * 0.98;
  let roof = engine.rim + ROOF - BALL + sqrt(BALL * BALL - dot(flat_, flat_));
  let home = vec3f(flat_.x, mix(m.crown, roof, 0.5 + 0.5 * y), flat_.y);
  let way = select(INTAKE_WAY, EXHAUST_WAY, engine.leaves > 0.5);
  let wide = select(INTAKE_WIDE, EXHAUST_WIDE, engine.leaves > 0.5);
  let around_ = PI_ * chance.w;
  let door = vec3f(vec2f(0.0, engine.rim + ROOF - BALL) + way * (BALL - 0.03) + vec2f(way.y, -way.x) * wide * cos(around_), -wide * sin(around_));
  return mix(door, home, smoothstep(0.0, clamp(0.7 * m.share, 0.01, 0.24), m.share - rank));
}
/** Hot gas from dull red to pale orange; cool gas is as pale as air. */
fn glow_at(heat: f32) -> vec3f { return mix(vec3f(0.46, 0.54, 0.60), mix(vec3f(0.42, 0.20, 0.13), vec3f(1.7, 0.86, 0.36), smoothstep(700.0, 2300.0, heat)), smoothstep(400.0, 750.0, heat)); }
@vertex fn grain_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) k: u32) -> Grain {
  let f = f32(k);
  let chance = vec4f(hash(vec2f(f, 2.0)), hash(vec2f(f, 6.0)), hash(vec2f(f, 8.0)), hash(vec2f(f, 14.0)));
  var at = vec3f(0.0);
  var was = vec3f(0.0);
  var color = vec4f(0.0);
  let fresh = vec3f(0.42, 0.86, 0.92);
  if (k < GRAINS_IN + GRAINS_OUT) {
    let way = select(0u, 1u, k >= GRAINS_IN);
    let run = select(engine.now.came, engine.now.went, way == 1u);
    let step_ = run - select(engine.before.came, engine.before.went, way == 1u);
    let along_ = fract(chance.x + run);
    at = on_way(way, along_, chance);
    was = on_way(way, along_ - step_, chance);
    let ends = smoothstep(0.0, 0.05, along_) * smoothstep(1.0, 0.985, along_);
    if (way == 0u) { color = vec4f(fresh, 0.55 * ends); }
    else { color = vec4f(glow_at(engine.out_heat * (1.15 - 0.35 * along_)), 0.62 * ends); }
  } else {
    let rank = hash(vec2f(f, 23.0));
    at = in_cylinder(engine.now, chance, rank);
    was = in_cylinder(engine.before, chance, rank);
    let plug = vec3f(0.0, engine.rim + ROOF - 0.03, 0.0);
    let old = rank < (1.0 - engine.fresh) * engine.now.share || (engine.burning > 0.0 && distance(at, plug) < engine.radius);
    color = select(vec4f(fresh, 0.8 / (1.0 + 0.22 * engine.dense)), vec4f(glow_at(engine.heat), mix(0.75, 0.10, sqrt(engine.burning))), old);
    color.a *= step(rank, engine.now.share);
  }
  // As long as its way over the eye's last moments.
  let far = dot(at - eye.at.xyz, eye.ahead.xyz);
  let a = shown_at(at);
  let b = shown_at(was);
  let half_ = 0.5 * eye.middle.zw;
  let moved = (a.xy / a.w - b.xy / b.w) * half_;
  let long = min(length(moved), 0.12 * eye.middle.w);
  let size = max(0.0075 * eye.right.w / far, 0.9 * eye.ahead.w);
  let ahead = select(vec2f(1.0, 0.0), moved / max(length(moved), 1e-4), length(moved) > 0.01);
  let q = vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0;
  let p = vec2f(select(-long - size, size, q.x > 0.0), q.y * size);
  let off = ahead * p.x + vec2f(-ahead.y, ahead.x) * p.y;
  var place = vec4f(a.xy + off / half_ * a.w, a.zw);
  if (color.a <= 0.0) { place = vec4f(0.0, 0.0, 2.0, 1.0); }
  color.a /= 1.0 + 0.35 * long / size;
  return Grain(place, p / size, long / size, far, color);
}
@fragment fn grain_fragment(in: Grain) -> @location(0) vec4f {
  if (in.far > far_at(vec2i(in_picture(in.at).xy)) + 0.004) { discard; }
  let d = vec2f(in.p.x + clamp(-in.p.x, 0.0, in.long), in.p.y);
  let a = in.color.a * smoothstep(1.0, 0.35, length(d));
  return vec4f(pow(exposed(in.color.rgb), vec3f(2.2)) * a, 0.7 * a);
}
