// What the plant is made of. fields/solid-light.wgsl knows the materials that any machine has, and lights them.
var<private> SUNLIGHT: vec3f;
var<private> ZENITH: vec3f;
var<private> HORIZON: vec3f;
var<private> LAND_COLOR: vec3f;
/** Before the core a work lamp in a dark room; over the plant a low sun that falls into the opened houses. */
fn set_light() {
  SUNLIGHT = mix(vec3f(2.1, 1.62, 1.14), vec3f(3.0, 1.95, 1.15), plant.hall);
  ZENITH = mix(vec3f(0.040, 0.046, 0.056), vec3f(0.078, 0.104, 0.155), plant.hall);
  HORIZON = mix(vec3f(0.070, 0.062, 0.052), vec3f(0.170, 0.145, 0.130), plant.hall);
  LAND_COLOR = mix(vec3f(0.014, 0.014, 0.015), vec3f(0.030, 0.029, 0.028), plant.hall);
}
/** A photographed surface on a face that looks any way, its grain level. */
fn faced(layer: i32, q: vec3f, n: vec3f, color: vec3f, rough: f32) -> Look {
  let a = abs(n);
  var at = vec2f(q.x, -q.y);
  var right = vec3f(1.0, 0.0, 0.0);
  var up = vec3f(0.0, 1.0, 0.0);
  if (a.y > 0.7) { at = q.xz; up = vec3f(0.0, 0.0, -1.0); }
  else if (a.x > 0.8) { at = vec2f(q.z, -q.y); right = vec3f(0.0, 0.0, 1.0); }
  let s = material(layer, at, dpdx(at), dpdy(at));
  return Look(color * s.color, 0.0, rough, normalize(n * s.normal.z + 1.5 * (right * s.normal.x + up * s.normal.y)), vec3f(0.0));
}
/** 1 on lines this far apart, half as wide as `wide`, soft by a pixel. */
fn lines(x: f32, apart: f32, wide: f32, foot: f32) -> f32 {
  let d = abs(fract(x / apart + 0.5) - 0.5) * apart;
  return smoothstep(wide + foot, wide - 0.2 * foot, d) * min(1.0, 2.0 * wide / foot);
}
struct Rods { covers: f32, bent: f32 }
/** Rods side by side along `u`: how much of a pixel they cover, and which way they look there. */
fn rods_at(u: f32, foot: f32) -> Rods {
  let at = u / 0.0126 + 8.5;
  let d = fract(at) - 0.5;
  let blur = clamp(foot / 0.0126, 0.02, 1.0);
  let sharp_ = smoothstep(0.377 + 0.5 * blur, 0.377 - 0.5 * blur, abs(d));
  let fades = smoothstep(0.85, 0.30, blur);
  return Rods(mix(0.75, sharp_, fades), clamp(d / 0.377, -0.95, 0.95) * fades);
}
fn look_of(word: u32, own: vec3f, q: vec3f, n: vec3f) -> Look {
  let s = touch_at(own, n, f32((word >> 16u) & 255u) / 255.0, 0.25);
  let foot = s.foot;
  switch word & 255u {
    case OF_CONCRETE: {
      var look = faced(CONCRETE, q, n, vec3f(0.290, 0.290, 0.282), 0.86);
      // Where the forms met, and the holes of their ties.
      if (abs(n.y) < 0.5) {
        let u = select(q.z, q.x, abs(n.z) > 0.6);
        let seam = max(lines(u, 2.4, 0.008, foot), lines(q.y - 0.1, 2.4, 0.008, foot));
        let tie = vec2f(abs(fract(u / 1.2 + 0.25) - 0.5) * 1.2, abs(fract((q.y - 0.1) / 1.2 + 0.25) - 0.5) * 1.2);
        look.color *= (1.0 - 0.45 * seam) * (1.0 - 0.7 * smoothstep(0.03 + foot, 0.03, length(tie)));
        // Stains run down.
        look.color *= 1.0 - 0.28 * smoothstep(0.55, 0.85, noise3(vec3f(q.x * 1.7, q.y * 0.16, q.z * 1.7)));
      } else {
        // Trodden and driven on, poured in fields of 6 m.
        let joint = max(lines(q.x, 6.0, 0.012, foot), lines(q.z, 6.0, 0.012, foot));
        look.color *= 0.60 * (1.0 - 0.6 * joint) * (1.0 - 0.14 * smoothstep(0.35, 0.85, noise3(q * 0.35)));
      }
      return look;
    }
    case OF_CONCRETE_CUT: {
      // Sawn: small stones in their mortar, and along its faces the ends of the steel in it.
      var look = faced(WORN, q, n, vec3f(0.200, 0.202, 0.200), 0.62);
      let stones = noise3(q * 90.0);
      look.color *= mix(1.0, 0.80 + 0.40 * stones, smoothstep(0.02, 0.005, foot));
      let r = abs(q.x);
      let off = min(min(abs(r - 3.05), abs(r - 3.30)), min(abs(r - 5.08), abs(r - 4.84)));
      let bar = length(vec2f(off, (fract(q.y / 0.30) - 0.5) * 0.30));
      let steel_ = smoothstep(0.020 + foot, 0.020 - 0.3 * foot, bar) * step(-2.1, q.y) * step(q.y, 7.25) * step(r, 5.2);
      look.color = mix(look.color, vec3f(0.120, 0.115, 0.110), steel_);
      look.n = n;
      return look;
    }
    case OF_FLOOR: { var look = faced(WORN, q, n, vec3f(0.155, 0.190, 0.185), 0.36); look.n = normalize(mix(n, look.n, 0.35)); return look; }
    case OF_LINER: {
      let turn_ = atan2(q.z, q.x - 4.6) * 14.2;
      let seam = max(lines(turn_, 3.1, 0.012, foot), lines(q.y, 2.6, 0.012, foot));
      let c = vec3f(0.315, 0.325, 0.322) * (0.86 + 0.24 * s.broad) * (1.0 - 0.35 * seam);
      return Look(c * (1.0 - 0.18 * smoothstep(0.5, 0.9, noise3(vec3f(turn_ * 0.7, q.y * 0.12, 3.0)))), 0.0, 0.55, n, vec3f(0.0));
    }
    case OF_STEEL: { return steel(s); }
    case OF_ROTOR: { var look = steel(s); look.color *= 0.72; return look; }
    case OF_BLADE: { return Look(vec3f(0.70, 0.71, 0.72), 1.0, 0.30, n, vec3f(0.0)); }
    case OF_STAINLESS: {
      let brushed = noise3(vec3f(own.x * 3.0, own.y * 90.0, own.z * 3.0));
      return Look(vec3f(0.60, 0.605, 0.60) * (0.82 + 0.2 * s.broad), 0.85, 0.36 + 0.12 * brushed, n, vec3f(0.0));
    }
    case OF_FORGED: {
      let c = vec3f(0.150, 0.152, 0.150) * (0.8 + 0.4 * s.broad);
      return Look(c, 0.35, 0.46 + 0.15 * s.small, dented(s, 0.0009 * s.small), vec3f(0.0));
    }
    case OF_SAWN: { return sawn(s, vec3f(0.300, 0.052, 0.022)); }
    case OF_CLADDING: {
      // Sheets of aluminium round the lagging.
      let c = vec3f(0.80, 0.81, 0.82) * (0.80 + 0.22 * s.broad);
      return Look(c, 0.9, 0.34 + 0.14 * s.small, dented(s, 0.0040 * s.broad), vec3f(0.0));
    }
    case OF_HOOD: { return enamel(s, vec3f(0.050, 0.098, 0.125)); }
    case OF_HOOD_IN: { return Look(vec3f(0.40, 0.365, 0.280) * (0.8 + 0.3 * s.broad), 0.0, 0.62, n, vec3f(0.0)); }
    case OF_COPPER: { return copper(s, 0.12); }
    case OF_CORE_IRON: {
      let sheets = mix(0.5, step(0.5, fract(q.x * 9.0)), smoothstep(0.08, 0.03, foot));
      return Look(vec3f(0.085, 0.090, 0.100) * (0.75 + 0.5 * sheets), 0.6, 0.45, n, vec3f(0.0));
    }
    case OF_BEAM: { return enamel(s, vec3f(0.095, 0.120, 0.140)); }
    case OF_RAIL: { return enamel(s, vec3f(0.62, 0.36, 0.020)); }
    case OF_CRANE: { return enamel(s, vec3f(0.60, 0.33, 0.020)); }
    case OF_DOOR: { return enamel(s, vec3f(0.055, 0.105, 0.150)); }
    case OF_FUEL: {
      let side_ = abs(n.y) < 0.5;
      let u = select(own.z, own.x, abs(dot(n, turned_by(vec3f(0.0, 0.0, 1.0), ASKEW))) > 0.7);
      let rods = rods_at(u, length(vec2f(dpdx(u), dpdy(u))));
      let along_ = normalize(cross(n, vec3f(0.0, 1.0, 0.0)) + vec3f(1e-5));
      let looks = select(n, normalize(n - along_ * rods.bent * 1.15), side_);
      let c = vec3f(0.37, 0.375, 0.385) * (0.86 + 0.28 * s.chance) * (0.90 + 0.2 * s.broad);
      return Look(c * rods.covers, 0.55, 0.40, looks, vec3f(0.0));
    }
    case OF_GRID: {
      let u = select(own.z, own.x, abs(dot(n, turned_by(vec3f(0.0, 0.0, 1.0), ASKEW))) > 0.7);
      let f = length(vec2f(dpdx(u), dpdy(u)));
      let dimple = lines(u, 0.0126, 0.0018, f);
      return Look(vec3f(0.66, 0.655, 0.63) * (1.0 - 0.4 * dimple), 0.9, 0.34, n, vec3f(0.0));
    }
    case OF_NOZZLE: { return Look(vec3f(0.62, 0.615, 0.60) * (0.85 + 0.2 * s.broad), 0.9, 0.33, n, vec3f(0.0)); }
    case OF_ABSORBER: { return Look(vec3f(0.075, 0.078, 0.085), 0.7, 0.34, n, vec3f(0.0)); }
    case OF_DRIVE: { return Look(vec3f(0.62, 0.62, 0.61), 0.9, 0.32, n, vec3f(0.0)); }
    case OF_COIL: { return enamel(s, vec3f(0.075, 0.070, 0.066)); }
    case OF_TUBE: {
      // In the steam generator the water comes in hot on the left and leaves cooler on the right.
      if (q.x < 15.0) { return Look(mix(vec3f(0.86, 0.38, 0.15), vec3f(0.22, 0.42, 0.62), smoothstep(-1.1, 1.1, q.x - 10.6)), 0.55, 0.36, n, vec3f(0.0)); }
      return Look(mix(vec3f(0.74, 0.52, 0.36), vec3f(0.52, 0.36, 0.26), s.broad), 0.9, 0.34, n, vec3f(0.0));
    }
    case OF_EARTH: {
      let bed = noise3(vec3f(q.x * 0.10, q.y * 0.9 + 0.25 * noise3(q * 0.12), q.z * 0.10));
      var look = faced(WORN, q * 0.4, n, mix(vec3f(0.022, 0.020, 0.018), vec3f(0.044, 0.039, 0.034), bed), 0.95);
      if (n.y > 0.7 && q.y > 0.0) { look.color = vec3f(0.050, 0.062, 0.036) * (0.55 + 0.5 * noise3(q * 0.8) + 0.4 * noise3(q * vec3f(0.02, 1.0, 0.05))); }
      look.color *= 0.75 + 0.5 * noise3(q * 3.0);
      look.n = n;
      return look;
    }
    case OF_CERAMIC: { return Look(vec3f(0.200, 0.070, 0.036), 0.0, 0.14, n, vec3f(0.0)); }
    case OF_TOWN: {
      if (n.y > 0.7) { return Look(vec3f(0.075, 0.074, 0.076), 0.0, 0.9, n, vec3f(0.0)); }
      let u = select(q.z, q.x, abs(n.z) > 0.6);
      let up = (q.y - TOWN_GROUND) / FLOOR;
      let pane = smoothstep(0.31, 0.27, abs(fract(u / BAY) - 0.5)) * smoothstep(0.28, 0.24, abs(fract(up) - 0.5));
      let wall = mix(vec3f(0.200, 0.180, 0.160), vec3f(0.105, 0.110, 0.122), s.chance);
      return Look(mix(wall, vec3f(0.022, 0.026, 0.034), pane * smoothstep(1.6, 0.5, foot)), 0.0, 0.7, n, vec3f(0.0));
    }
    default: { return Look(vec3f(0.2), 0.0, 0.5, n, vec3f(0.0)); }
  }
}
/** The work lamp's cone before the core: outside it the room is dark. */
fn lamplit(p: vec3f) -> f32 {
  if (plant.hall > 0.5) { return 1.0; }
  let off = length(p - vec3f(0.3, 7.6, 0.0) - eye.sun.xyz * dot(p - vec3f(0.3, 7.6, 0.0), eye.sun.xyz));
  return mix(0.16, 1.0, smoothstep(8.0, 2.0, off));
}
fn facing_eye(n: vec3f, way: vec3f) -> vec3f { let m = normalize(n); return select(m, -m, dot(m, way) > 0.0); }
/** How open a place is to the sky or the room: deep in machines little is left. */
fn open_at(p: vec3f) -> f32 {
  let r = length(p.xz);
  if (r < 2.2 && p.y < 13.0) { return 0.62; }
  // The gap round the vessel.
  if (r < 3.0 && p.y < 7.3) { return 0.45; }
  return 1.0;
}
/** How a face takes the core's light, which comes from the middle of the vessel and out through its opening. */
fn answers(p: vec3f, n: vec3f) -> f32 {
  let r = length(p.xz);
  if (r < 2.19) {
    let to = normalize(vec3f(-p.x, 0.35 * clamp(5.0 - p.y, -2.0, 2.0), -p.z) + vec3f(1e-4));
    return 0.45 + 0.55 * dot(n, to);
  }
  // Seven places of the core: which of them does the vessel's wall not hide?
  var sum = 0.0;
  for (var k = 0; k < 9; k++) {
    let from_ = vec3f((f32(k % 3) - 1.0) * 1.2, 3.7 + 1.3 * f32(k / 3), 1.5);
    let to = from_ - p;
    let a = dot(to.xz, to.xz);
    let b = dot(p.xz, to.xz);
    let h = b * b - a * (r * r - 2.3 * 2.3);
    var seen = 1.0;
    if (h > 0.0) {
      let at = p + to * (-b - sqrt(h)) / a;
      seen = smoothstep(-0.06, 0.06, OPENS - abs(atan2(at.x, at.z))) * smoothstep(1.2, 1.6, at.y);
    }
    sum += seen * max(0.0, dot(n, normalize(to)));
  }
  return sum / 9.0;
}
fn kept(light: vec3f) -> vec3f { return pow(light / (1.0 + light), vec3f(1.0 / 2.2)); }
fn unkept(c: vec3f) -> vec3f { let k = min(pow(c, vec3f(2.2)), vec3f(0.985)); return k / (1.0 - k); }

/** Once for each view: light of lamp or sun and of the room. */
@fragment fn solid_fragment(in: Seen) -> @location(0) vec4f {
  set_light();
  SUNLIGHT *= lamplit(in.world);
  let way = normalize(in.world - eye.at.xyz);
  let n = facing_eye(in.n, way);
  let look = look_of(in.word, in.own, in.world, n);
  let c = lit(look, in.world, way, vec3f(0.0), open_at(in.world));
  // Over the fields the air of the evening.
  let hazy = 1.0 - exp(-max(0.0, length(in.world - eye.at.xyz) - 170.0) / 420.0);
  return vec4f(kept(mix(c, vec3f(0.105, 0.085, 0.095), hazy * select(1.0, 0.75, (in.word & 255u) == OF_TOWN))), 1.0);
}
/** And what it would give back of the core's light; the last number is how much water between rods shows. */
@fragment fn answer_fragment(in: Seen) -> @location(0) vec4f {
  let way = normalize(in.world - eye.at.xyz);
  let n = facing_eye(in.n, way);
  let look = look_of(in.word, in.own, in.world, n);
  let own_ = look.color * (1.0 - 0.45 * look.metal);
  var gaps = 0.0;
  if ((in.word & 255u) == OF_FUEL && abs(n.y) < 0.5) {
    let u = select(in.own.z, in.own.x, abs(dot(n, turned_by(vec3f(0.0, 0.0, 1.0), ASKEW))) > 0.7);
    gaps = 1.0 - rods_at(u, length(vec2f(dpdx(u), dpdy(u)))).covers;
  }
  return vec4f(sqrt(clamp(own_ * answers(in.world, look.n), vec3f(0.0), vec3f(1.0))), gaps);
}
/** What moves is drawn every time, light, water and all. */
@fragment fn moving_fragment(in: Seen) -> @location(0) vec4f {
  let far = dot(in.world - eye.at.xyz, eye.ahead.xyz);
  if (NEAREST / far < textureLoad(still_deep, vec2i(in.at.xy), 0)) { discard; }
  set_light();
  SUNLIGHT *= lamplit(in.world);
  let way = normalize(in.world - eye.at.xyz);
  let n = facing_eye(in.n, way);
  let look = look_of(in.word, in.own, in.world, n);
  let c = lit(look, in.world, way, corelight(in.world) * (0.4 + 0.6 * max(0.0, answers(in.world, n))), open_at(in.world));
  return vec4f(kept(through_water(c, eye.at.xyz, in.world - eye.at.xyz, 1.0, 7)), 1.0);
}

// ---- Outside
fn hill(x: f32, seed: f32) -> f32 { return noise3(vec3f(x, seed, 0.5)) + 0.5 * noise3(vec3f(2.3 * x, seed, 7.5)); }
/** The evening behind the windows and round the houses. */
fn evening(way_: vec3f) -> vec3f {
  let way = normalize(way_);
  let up = way.y / max(0.05, length(way.xz));
  let side = atan2(way.x, -way.z);
  let sun = exp(-pow((side - 0.95) * 1.15, 2.0));
  let high = clamp((up + 0.10) / 0.42, 0.0, 1.0);
  var c = mix(mix(vec3f(0.42, 0.30, 0.25), vec3f(1.30, 0.66, 0.30), sun), vec3f(0.115, 0.160, 0.245), pow(high, 0.62));
  let cloud = smoothstep(0.50, 0.80, noise3(vec3f(side * 5.0, up * 26.0, 1.0)) * 0.65 + 0.35 * noise3(vec3f(side * 14.0, up * 60.0, 4.0)));
  c = mix(c, mix(vec3f(0.20, 0.17, 0.19), vec3f(0.95, 0.46, 0.26), sun * (1.0 - high)), 0.5 * cloud * smoothstep(0.02, 0.2, high));
  for (var k = 0; k < 3; k++) {
    let f = f32(k);
    let edge = -0.030 - 0.022 * f + 0.040 * hill(side * (5.0 + 4.0 * f) + 11.0 * f, 3.0 + f);
    let land = mix(vec3f(0.150, 0.135, 0.150), vec3f(0.030, 0.036, 0.034), f / 2.0) * (1.0 + 0.6 * sun);
    c = mix(c, land, smoothstep(-0.0008, 0.0008, edge - up));
  }
  return 0.36 * c;
}
@vertex fn evening_vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
@fragment fn evening_fragment(@builtin(position) at: vec4f) -> @location(0) vec4f { return vec4f(kept(evening(sight(at.xy))), 1.0); }
