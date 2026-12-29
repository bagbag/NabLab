// What the locomotive is made of, and the light of its fire: fields/solid-light.wgsl knows the materials that any machine has.
const EMBERS = vec3f(1.0, 0.33, 0.070);
/** How far an eye opens for the fire: wide at rest, and stopped down where it burns so bright that all would be white. */
fn eased() -> f32 {
  let bright = min(fire_seen[4], 1.0);
  return 1.3 / (1.0 + 2.0 * bright * bright);
}
/** How bright the fire burns now: the glow of its bed, and all the light of its flames (fields/loco-fire.wgsl). */
fn blaze() -> f32 {
  return 0.55 * smoothstep(500.0, 1150.0, face_celsius(fire_seen[5])) * (1.0 - 0.9 * machine.plug) + 7.5 * fire_seen[4];
}
/** In the firebox or its chamber, walls included. */
fn by_fire(q: vec3f) -> bool {
  return q.z < 0.03 && q.z > -LOCO_FIREBOX_DEEP - 0.03 && q.x > box_back(q.y) - 0.03 && q.x < LOCO_FIREBOX_END + 0.03
    && q.y > select(grate(q.x) - 0.06, LOCO_FIREBOX_FLOOR - 0.03, q.x > LOCO_FIREBOX_FRONT + 0.03) && q.y < LOCO_FIREBOX_CROWN.y + 0.02;
}
/** What the fire throws on a face: inside its box and chamber, out through the sawn side, through its door and under its grate; `aside` is the share that what stands beside the sawn side gets. */
fn firelight(q: vec3f, n: vec3f, aside: f32) -> vec3f {
  var light = vec3f(0.0);
  let middle_ = vec3f(0.5 * (LOCO_FIREBOX_BACK + LOCO_FIREBOX_FRONT), LOCO_FIREBOX_GRATE.x, 0.0);
  if (q.z < 0.03) {
    if (by_fire(q)) {
      // From the flames, wherever they are the nearest: over the bed, at the arch's edge or on the way to the tubes.
      let bed_ = vec3f(middle_.x, middle_.y + 0.15, -0.5);
      let turn = vec3f(LOCO_FIREBOX_ARCH_TIP.x, LOCO_FIREBOX_ARCH_TIP.y + 0.3, -0.5);
      let end = vec3f(LOCO_FIREBOX_END, LOCO_FIREBOX_CROWN.y - 0.4, -0.5);
      for (var k = 0; k < 3; k++) {
        let to = array(bed_, turn, end)[k] - q;
        let far = length(to);
        light += vec3f(1.0, 0.30, 0.06) * 6.0 * eased() * fire_seen[4] * (0.22 + 0.78 * max(dot(n, to) / far, 0.0)) / (0.6 + far * far);
      }
      // The bed shines on the walls beside it and on the arch, whatever burns above; from wall to wall a little gets round into the chamber.
      let to = vec3f(clamp(q.x, LOCO_FIREBOX_BACK + 0.3, LOCO_FIREBOX_FRONT - 0.2), grate(q.x) + 0.1, -0.5) - q;
      let far = length(to);
      light += vec3f(1.0, 0.17, 0.022) * 2.2 * smoothstep(500.0, 1150.0, face_celsius(fire_seen[5])) * (1.0 - 0.95 * machine.plug)
        * ((0.35 + 0.65 * max(dot(n, to) / far, 0.0)) / (0.25 + 2.2 * far * far * far) + 0.22 / (1.0 + far * far));
      return light;
    } else if (q.x > LOCO_SHELL_BACK.x && q.x < LOCO_SHELL_FRONT && q.y > 0.7 && q.y < grate(q.x) && q.z > -0.6) {
      light += EMBERS * vec3f(1.0, 0.7, 0.5) * 0.9 * (0.4 + 0.6 * max(0.0, n.y));
    }
  }
  if (q.z > 0.02) {
    for (var k = 0; k < 3; k++) {
      let to = middle_ + vec3f(0.8 * (f32(k) - 1.0), 0.4, 0.0) - q;
      let d2 = dot(to, to);
      light += aside * EMBERS * vec3f(1.0, 1.1, 1.2) * 3.4 * max(0.0, dot(n, to)) * q.z / (d2 * (0.12 + d2));
    }
  }
  let door = vec3f(shell_back(LOCO_FIREBOX_DOOR), LOCO_FIREBOX_DOOR, -0.08);
  if (q.x < door.x && q.x > LOCO_CAB_ROOF.x && q.z < 0.2) {
    let to = door - q;
    let d2 = dot(to, to);
    let out = to.x / sqrt(d2);
    light += EMBERS * vec3f(1.0, 1.15, 1.3) * 9.0 * (0.20 * out + pow(out, 7.0)) * max(0.0, 0.15 + 0.85 * dot(n, to) / sqrt(d2)) / (0.16 + d2);
  }
  if (q.y < 0.3) {
    // Between the rails under the ash pan.
    let to = vec3f(middle_.x, 0.8, 0.0) - q;
    let d2 = dot(to, to);
    light += EMBERS * 0.55 * max(0.0, dot(n, to)) * to.y / (d2 * (0.3 + d2)) * (0.4 + 0.6 * machine.damper);
  }
  return light * blaze();
}
/** What spills out of the firebox's open side onto all that is low and near: wheels, rods, ballast and the fields by the line. */
fn hearth(p: vec3f, n: vec3f) -> vec3f {
  let to = vec3f(0.5 * (LOCO_FIREBOX_BACK + LOCO_FIREBOX_FRONT), 1.75, 0.7) - p;
  let d2 = dot(to, to);
  return EMBERS * vec3f(1.0, 1.15, 1.3) * 15.0 * (0.15 + 0.85 * max(0.0, dot(n, to) / sqrt(d2))) / (2.0 + d2 + 0.40 * d2 * d2) * blaze();
}
/** The group of the rear unit that moves as this one does. */
fn as_rear(group: u32) -> u32 { return select(group, group - MOVES, group >= BY_DRIVES + MOVES && group < BY_DRIVES + 2u * MOVES); }
/** Black steel, painted or bare: oil gives it a sheen, dust lies low on it, and rust only where that is thickest. */
fn black(s: Touch, tone: f32, rough: f32) -> Look {
  let oil = smoothstep(0.42, 0.72, 0.65 * s.broad + 0.35 * s.small);
  let rust = smoothstep(0.45, 0.80, s.dust) * smoothstep(0.50, 0.72, s.small);
  let c = mix(mix(vec3f(0.92, 0.98, 1.04) * tone * (0.8 + 0.4 * s.broad), vec3f(0.082, 0.078, 0.073), 0.55 * s.dust), vec3f(0.105, 0.056, 0.034), 0.6 * rust);
  return Look(c, 0.72 * (1.0 - 0.7 * s.dust), clamp(rough - 0.10 * oil + 0.35 * s.dust + 0.08 * s.fine, 0.1, 0.95), dented(s, 0.0006 * s.broad + 0.00025 * s.small), vec3f(0.0));
}
/** The steel of the motion, each part finished its own way, so that the rods read apart where they cross. */
fn motion_steel(s: Touch, group: u32) -> Look {
  var look = steel(s);
  // Turned bright, not mirrors: the marks of the tool break what they give back.
  look.color = vec3f(0.62, 0.62, 0.61);
  switch as_rear(group) {
    // The main rod, the piston's rod and crosshead: polished bright.
    case BY_PUSHES, BY_CROSSES: { look.color = vec3f(0.92, 0.91, 0.89); look.rough = 0.17 + 0.10 * s.fine; }
    // The coupling rods: satin.
    case BY_COUPLES: { look.color = vec3f(0.74, 0.74, 0.73); look.rough = 0.22 + 0.10 * s.small; }
    // The valve gear: bright too, under more oil.
    case BY_THROWS, BY_LINKS, BY_SLIDES, BY_COMBINES, BY_JOINS, BY_LIFTS, BY_HANGS: { look.color = vec3f(0.52, 0.52, 0.51); look.rough = 0.24 + 0.16 * s.broad; }
    case BY_FAR_PUSHES, BY_FAR_COUPLES, BY_FAR_CROSSES: { look.color *= 0.35; look.rough = 0.45; }
    default: {}
  }
  return look;
}
/**
 * How black the coal is at a place from the last that was thrown: the stoker's jets scatter it all over the grate, always
 * otherwise, and it catches.
 */
fn fresh_coal(q: vec3f) -> f32 {
  return smoothstep(0.3, 2.5, machine.fresh / GRATE_AREA) * smoothstep(0.50, 0.62, noise3(vec3f(q.x * 2.6, 1.7 * machine.thrown / SHOVEL, q.z * 2.6)));
}
/** A place in a pipe: its strip, the share of its length there, and the m along it. */
struct Bore { strip: i32, share: f32, along: f32 }
/** Fresh steam where the saw shows it: in the dry pipe and the header, in the superheater's loops, on its way to the rear cylinders. */
fn live_in(q: vec3f) -> Bore {
  if (q.y > LOCO_WAYS_DRY_3.y - 0.29 && (q.y > LOCO_WAYS_DRY_2.y - 0.15 || q.x > LOCO_TUBES_END)) {
    let share = along_dry(q);
    return Bore(STRIP_DRY, share, DRY_LONG * share);
  }
  if (q.x < LOCO_TUBES_END && q.y > LOCO_TUBES_LARGE_LOWEST - 0.1 && q.z < 0.5) {
    // There and back twice; the saw shows it as once, back in the upper legs.
    let back = (LOCO_TUBES_END - q.x) / (LOCO_TUBES_END - LOCO_TUBES_LOOPS_BACK);
    let up = q.y - LOCO_TUBES_LARGE_LOWEST - round((q.y - LOCO_TUBES_LARGE_LOWEST) / LOCO_TUBES_LARGE_APART) * LOCO_TUBES_LARGE_APART;
    let share = select(0.5 * back, 1.0 - 0.5 * back, up > 0.0);
    return Bore(STRIP_LOOPS, share, 2.0 * (LOCO_TUBES_END - LOCO_TUBES_LOOPS_BACK) * share);
  }
  let share = along_live(q);
  return Bore(STRIP_LIVE, share, LIVE_LONG * share);
}
/** The bore of a pipe: the even glow of its steam's colour by pressure, under the dots that are the steam. */
fn bore_look(s: Touch, at: Bore) -> Look {
  let steam = strip_at(at.strip, at.share);
  let c = light_of(steam_seen(steam));
  // Where dry steam turns wet its white comes on over half a metre or so, not at a line.
  var white = 0.0;
  for (var k = -2; k <= 2; k++) { white += 0.2 * white_of(strip_at(at.strip, at.share + 0.05 * f32(k)).z); }
  let lit_ = mix(c * mix(0.78, 1.0, view.heat), vec3f(0.55, 0.58, 0.64), white * 0.18);
  return Look(0.42 * lit_, 0.0, 0.7, s.n, 0.48 * lit_);
}
/** What a part is made of. `q` is its place on the engine, `own` in the piece itself. */
fn look_of(word: u32, own: vec3f, q: vec3f, n: vec3f) -> Look {
  if ((word & 255u) == OF_BED) {
    // It covers much of the picture and needs none of the marks below.
    let at = vec2f(own.x, own.z * 1.12);
    let stones = material(BALLAST, at, dpdx(at), dpdy(at));
    return Look(vec3f(0.080, 0.090, 0.095) * mix(vec3f(1.0), stones.color, 0.5) * (0.65 + 0.40 * stones.height), 0.0, 0.95, normalize(n + 0.45 * vec3f(stones.normal.x, 0.0, stones.normal.y)), vec3f(0.0));
  }
  let s = touch_at(own, n, f32((word >> 16u) & 255u) / 255.0, smoothstep(1.25, 0.1, q.y));
  switch word & 255u {
    case OF_PAINTED: {
      // Inside the cab light paint over a dark dado, so that its fittings show.
      if (q.x > LOCO_CAB_WALL - 0.02 && q.x < shell_back(q.y) + 0.1 && q.y > 1.30 && q.y < 4.40 && q.z < -0.03 && q.z > -LOCO_CAB_HALF - 0.005 && n.z > -0.2) {
        return enamel(s, mix(vec3f(0.050, 0.074, 0.062), vec3f(0.40, 0.40, 0.33), smoothstep(2.520, 2.530, q.y)));
      }
      var look = black(s, 0.125, 0.30);
      if (n.y > 0.9 && q.y < 1.9) {
        // A deck: boots wear its paint down to dull steel in the middle, dust stays along its edges.
        let worn = smoothstep(0.45, 0.62, noise3(own * vec3f(2.3, 1.0, 2.3)) + 0.15 * (s.small - 0.5)) * smoothstep(1.35, 0.9, abs(q.z));
        look.color = mix(look.color * 0.8, vec3f(0.115, 0.115, 0.118), 0.6 * worn);
        look.color = mix(look.color, vec3f(0.075, 0.069, 0.062), 0.6 * smoothstep(0.95, 1.35, abs(q.z)));
        look.rough = mix(0.62, 0.45, worn);
      }
      return look;
    }
    case OF_RED: { return enamel(s, vec3f(0.20, 0.018, 0.012)); }
    case OF_STEEL, OF_BORE: { return motion_steel(s, (word >> 8u) & 255u); }
    case OF_FORGED: {
      // The flutes of the rods: as they came from the hammer, under old oil.
      let group = (word >> 8u) & 255u;
      if (as_rear(group) > BY_DRIVES_THIRD && as_rear(group) < BY_FAR_COUPLES) { return Look(vec3f(0.30, 0.30, 0.295) * (0.8 + 0.4 * s.broad), 0.9, 0.42, n, vec3f(0.0)); }
      return black(s, 0.175, 0.44);
    }
    case OF_CAST: { return black(s, 0.140, 0.48); }
    case OF_BRASS: { return brass(s); }
    case OF_COPPER: { return copper(s, 0.25); }
    case OF_RUSTY: { return rusty(s); }
    case OF_WOOD: {
      // The poles by the line are weathered, and their grain stands upright.
      if (((word >> 8u) & 255u) == BY_POLES) { return Look(vec3f(0.105, 0.080, 0.060) * (0.7 + 0.5 * noise3(own * vec3f(60.0, 1.5, 60.0))), 0.0, 0.9, n, vec3f(0.0)); }
      return wood(s, vec3f(0.215, 0.120, 0.062), vec3f(0.105, 0.055, 0.030), 0.0);
    }
    case OF_SLEEPER: { return wood(s, vec3f(0.140, 0.108, 0.082), vec3f(0.066, 0.048, 0.036), 1.0); }
    case OF_SAWN: {
      // The sawn piston is bare metal, so that it stands out from the red walls round it.
      if (as_rear((word >> 8u) & 255u) == BY_CROSSES) { return Look(vec3f(0.62, 0.64, 0.67) * (0.92 + 0.12 * s.fine), 1.0, 0.34, n, vec3f(0.0)); }
      // Cut edges have rank: bright round boiler, firebox, cylinders and receiver, where the eye is to go; thin and dark elsewhere.
      let leads = q.z > 0.4 || (q.x > shell_back(q.y) - 0.06 && q.x < LOCO_TUBES_END + 0.05 && q.y > grate(q.x) - 0.2);
      return sawn(s, select(vec3f(0.070, 0.018, 0.014), vec3f(0.420, 0.036, 0.020), leads));
    }
    case OF_SAWN_BRASS: { return Look(vec3f(0.98, 0.76, 0.34), 0.85, 0.40 + 0.05 * s.fine, n, select(vec3f(0.0), vec3f(0.10, 0.060, 0.012), as_rear((word >> 8u) & 255u) == BY_VALVES)); }
    case OF_SOOTY: {
      // The smokebox's front is brushed with oil and graphite.
      if (q.x > LOCO_SMOKEBOX_TO - 0.04) { return black(s, 0.105, 0.34); }
      let c = mix(vec3f(0.020, 0.020, 0.021) * (0.7 + 0.7 * s.broad), vec3f(0.085, 0.050, 0.034), 0.35 * smoothstep(0.55, 0.85, s.broad * 0.6 + s.small * 0.4));
      return Look(c, 0.0, 0.62 + 0.25 * s.small, dented(s, 0.0010 * s.small + 0.0004 * s.fine), vec3f(0.0));
    }
    case OF_SCALED: {
      // Boiler plate where water stands on it: rust under a crust of lime.
      let crust = smoothstep(0.34, 0.66, 0.55 * s.broad + 0.45 * s.small);
      return Look(mix(vec3f(0.115, 0.066, 0.046), vec3f(0.30, 0.265, 0.225), crust), 0.0, 0.75, dented(s, 0.0014 * crust + 0.0004 * s.fine), vec3f(0.0));
    }
    case OF_STAYED: {
      // The fire's side: burnt steel, with the head of a stay every hand's breadth.
      let at = fract(vec2f(q.x + 0.05, q.y + 0.35 * abs(q.z)) / 0.10) - 0.5;
      let stay = smoothstep(0.16, 0.10, length(at));
      let c = mix(vec3f(0.150, 0.085, 0.056), vec3f(0.062, 0.044, 0.038), smoothstep(0.3, 0.7, 0.6 * s.broad + 0.4 * s.small));
      if (q.x > LOCO_FIREBOX_END - 0.03 && abs(n.x) > 0.7) {
        // The tube plate: every mouth glows as hot as the gas calculated before it.
        let small_ = q.y < TUBES_BETWEEN;
        let apart = select(LOCO_TUBES_LARGE_APART, LOCO_TUBES_SMALL_APART, small_);
        let row = round(q.z / (0.866 * apart));
        let up = (q.y - select(LOCO_TUBES_LARGE_LOWEST, LOCO_TUBES_SMALL_LOWEST, small_)) / apart - 0.5 * abs(row % 2.0);
        let off = length(vec2f(q.z - row * 0.866 * apart, (up - round(up)) * apart)) / select(LOCO_TUBES_LARGE_BORE, LOCO_TUBES_SMALL_BORE, small_);
        let before_ = (vec3f(LOCO_FIREBOX_END - 0.03, q.yz) - FIRE_LOW) / FIRE_CELL;
        let enters = textureSampleLevel(fire_load, evenly, before_ / vec3f(FIRE_CELLS), 0.0).z;
        let mouth = smoothstep(1.05, 0.95, off);
        return Look(c * (1.0 - 0.9 * mouth) * (1.0 + 0.5 * smoothstep(1.25, 1.1, off)), 0.1, 0.72, n, 2.5 * eased() * mouth * fire_glow(enters));
      }
      // The chamber's plates lie over the box's: a dark edge, and rivets along the lap.
      let lap = q.x - LOCO_FIREBOX_FRONT;
      let rivet = smoothstep(0.34, 0.24, length(vec2f((lap - 0.045) / 0.07, fract(q.y / 0.07) - 0.5)));
      let on_ = step(-0.02, lap) * step(lap, 0.09);
      let head = mix(stay, rivet, on_);
      return Look(c * (1.0 + 0.7 * head) * mix(1.0, 0.70, on_) * (1.0 - 0.75 * smoothstep(0.012, 0.004, abs(lap - 0.09))), 0.1, 0.72, dented(s, 0.0010 * s.small + 0.004 * head), vec3f(0.0));
    }
    case OF_LAGGING: { return Look(vec3f(0.34, 0.32, 0.275) * (0.7 + 0.5 * s.small), 0.0, 0.95, dented(s, 0.003 * s.small), vec3f(0.0)); }
    case OF_WAGON: {
      let worn = smoothstep(0.48, 0.74, 0.6 * s.broad + 0.4 * s.small);
      return Look(mix(vec3f(0.046, 0.030, 0.026), vec3f(0.056, 0.046, 0.040), worn), 0.0, 0.62 + 0.25 * worn, dented(s, 0.0008 * s.small), vec3f(0.0));
    }
    // The bore of a pipe shows the steam in it by its pressure.
    case OF_LIVE: { return bore_look(s, live_in(q)); }
    case OF_BETWEEN: {
      // Before the intercepting valve it is the rear's own chest end.
      if (q.x < LOCO_SADDLE_SEAT) { return bore_look(s, Bore(STRIP_REAR_UNDER, 0.0, 0.0)); }
      let share = along_receiver(q);
      return bore_look(s, Bore(STRIP_RECEIVER, share, RECEIVER_LONG * share));
    }
    case OF_SPENT: {
      let share = along_exhaust(q);
      return bore_look(s, Bore(STRIP_EXHAUST, share, EXHAUST_LONG * share));
    }
    case OF_BRICK: {
      // Courses of pale firebrick with dark mortar between them, along the arch from its foot as they are built.
      let rises = LOCO_FIREBOX_ARCH_TIP - LOCO_FIREBOX_ARCH_FOOT;
      let up = vec2f(rises.y, -rises.x) / length(rises);
      let from_ = q.xy - LOCO_FIREBOX_ARCH_FOOT;
      let course = dot(from_, rises) / dot(rises, rises) * LOCO_FIREBOX_ARCH_BRICKS;
      let along = fract(course);
      let row = floor(course);
      let side_ = -q.z / 0.235 + 0.5 * abs(row % 2.0);
      let beside = fract(side_);
      // Seen straight from the side these joints would crowd into lines like those of boards.
      let turned = smoothstep(0.08, 0.30, abs(eye.right.z));
      let joint = max(smoothstep(0.075, 0.035, min(along, 1.0 - along)), 0.7 * turned * smoothstep(0.050, 0.020, min(beside, 1.0 - beside)) * step(q.z, -0.02));
      let each = noise3(vec3f(row, floor(side_) * turned, 0.0) * 7.3 + 0.5);
      let over = 0.5 * LOCO_FIREBOX_ARCH_THICK + dot(from_, up);
      // Slag has dripped along the side of the bed; on what looks up lie patches of soot.
      let slag = smoothstep(0.35, 0.60, 0.5 * noise3(q * 16.0) + 0.5 * noise3(q * 43.0) - 0.10 + 0.32 * exp(-max(over, 0.0) / 0.022)) * smoothstep(0.075, 0.030, over);
      // The top is seen along its face: what is round on it would look like the grain of wood, so it is drawn out in depth.
      let top = smoothstep(0.4, 0.8, dot(n.xy, up));
      let long = vec3f(q.xy, q.z * mix(1.0, 0.2, top));
      let grit = noise3(long * mix(140.0, 60.0, top));
      // Its paleness must show in the light of flames too, which has hardly any blue.
      let clay = mix(vec3f(0.42, 0.375, 0.300), vec3f(0.22, 0.21, 0.50), top * smoothstep(-0.03, -0.35, q.z)) * (0.55 + 0.65 * each) * (0.80 + 0.40 * grit) * (1.0 - 0.55 * smoothstep(0.42, 0.68, 0.5 * noise3(long * 11.0) + 0.5 * noise3(long * 31.0)) * top);
      let c = mix(clay, vec3f(0.050, 0.040, 0.034), 0.80 * slag) * (1.0 - 0.85 * joint);
      // It takes minutes to heat through: over the bed it glows by the bed's heat and draught, and less the deeper in it is.
      let face = 0.001 * (machine.fire - 330.0 * exp(-0.4 * fire_seen[5])) + 0.273 - 0.16;
      let under_ = 5.0 * eased() * fire_glow(face - 4.5 * max(over, 0.0) - 0.10 * slag);
      // Where flames run along it now they light it: from under it and over its end.
      let near_ = (vec3f(q.xy + up * select(-0.06 - over, LOCO_FIREBOX_ARCH_THICK - over + 0.06, over > 0.5 * LOCO_FIREBOX_ARCH_THICK), -0.06) - FIRE_LOW) / FIRE_CELL;
      let load = textureSampleLevel(fire_load, evenly, near_ / vec3f(FIRE_CELLS), 0.0);
      let edge = min(max(over, 0.0), max(LOCO_FIREBOX_ARCH_THICK - over, 0.0));
      let licks = 2.0 * eased() * fire_glow(load.z) * min(load.w, 1.0) * exp(-edge / 0.02);
      return Look(c, 0.0, mix(0.95, 0.45, slag), dented(s, 0.0016 * grit + 0.002 * slag), (under_ + licks * (c + 0.1)) * (1.0 - 0.8 * joint) * (1.0 - 0.95 * machine.plug));
    }
    case OF_COAL: {
      return Look(vec3f(0.0085, 0.0085, 0.0100) * (0.6 + 0.9 * s.chance), 0.0, 0.16 + 0.42 * smoothstep(0.35, 0.7, s.broad * 0.5 + s.chance * 0.5), dented(s, 0.0022 * s.small), vec3f(0.0));
    }
    case OF_EMBER: {
      let top = grate(q.x) + 0.13 + BED_RISES * (machine.bed + machine.fresh);
      let deep_ = clamp((top - q.y) / 0.16, 0.0, 1.0);
      // Where the last shovel fell the bed is black, until it has caught.
      let black = fresh_coal(q) * smoothstep(0.75, 0.15, deep_ - 0.3 * s.chance);
      // Lumps before the saw's plane stand dark, with ash on what looks up; heat shows behind, between and below them.
      let gap = smoothstep(-0.035, -0.115, q.z + 0.05 * (noise3(q * 41.0) - 0.5)) * smoothstep(0.02, 0.30, deep_);
      let crust = clamp(0.75 * smoothstep(0.22, 0.66, 0.6 * s.small + 0.4 * s.fine) + 0.30 * n.y, 0.0, 1.0) * (1.0 - 0.8 * gap);
      // What has fallen through the grate is out.
      let out_ = smoothstep(-0.05, 0.02, q.y - grate(q.x));
      let t = 0.001 * face_celsius(fire_seen[5]) + 0.273 + 0.26 * gap + 0.10 * deep_ - 0.36 * crust - 0.26 * (s.chance - 0.4);
      let hot = out_ * 6.5 * eased() * fire_glow(t) * (1.0 - 0.97 * black) * (1.0 - 0.95 * machine.plug);
      return Look(mix(vec3f(0.030, 0.026, 0.024), vec3f(0.006), black), 0.0, mix(0.85, 0.3, black), dented(s, 0.003 * s.small), hot);
    }
    case OF_DIAL: {
      var c = vec3f(0.74, 0.72, 0.66);
      if (n.z > 0.9 && q.y > 3.0) {
        // Its marks, a stroke for each bar.
        let p = q.xy - LOCO_HANDS_GAUGE;
        let far = length(p);
        let a = (3.93 - atan2(p.y, p.x)) / 4.71 * 16.0;
        let turn_ = select(a, a - 21.35, a > 18.0);
        let stroke = abs(fract(turn_ + 0.5) - 0.5) * 4.71 / 16.0 * far;
        if (turn_ > -0.3 && turn_ < 16.3 && far > 0.064 && far < 0.084) { c = mix(c, vec3f(0.02), smoothstep(0.0022, 0.0010, stroke)); }
      }
      return Look(c, 0.0, 0.25, n, vec3f(0.0));
    }
    case OF_GLASS: { return Look(vec3f(0.30, 0.36, 0.36), 0.0, 0.06, n, vec3f(0.0)); }
    case OF_TREAD: {
      let r = length(own.xy);
      let off = min(min(abs(r - LOCO_WHEELS_DRIVER), abs(r - LOCO_WHEELS_TRAILING)), min(abs(r - LOCO_WHEELS_LEADING), abs(r - LOCO_WHEELS_WAGON)));
      let polished = smoothstep(0.056, 0.046, off);
      return Look(mix(vec3f(0.120, 0.118, 0.115), vec3f(0.70, 0.70, 0.70), polished), 0.9, 0.55 - 0.25 * polished + 0.08 * s.fine, n, vec3f(0.0));
    }
    case OF_STONE: { return Look(mix(vec3f(0.165, 0.148, 0.130), vec3f(0.085, 0.068, 0.055), s.chance) * (0.65 + 0.7 * s.small), 0.0, 0.92, dented(s, 0.0030 * s.small), vec3f(0.0)); }
    case OF_RAIL: {
      let head = smoothstep(-0.006, -0.002, own.y);
      let c = mix(mix(vec3f(0.105, 0.056, 0.036), vec3f(0.066, 0.042, 0.032), s.small), vec3f(0.66, 0.65, 0.63), head);
      return Look(c, mix(0.1, 1.0, head), mix(0.82, 0.16 + 0.10 * noise3(own * vec3f(1.5, 1.0, 400.0)), head), n, vec3f(0.0));
    }
    case OF_LAMP: { return Look(vec3f(0.55, 0.53, 0.47), 0.0, 0.08, n, vec3f(2.6, 1.6, 0.60)); }
    default: { return Look(vec3f(0.03), 0.3, 0.5, n, vec3f(0.0)); }
  }
}
/** In the temperature view what is measured shines in the scale's colors, and all else steps back. */
fn heated(look: Look, stuff: u32, group: u32, q: vec3f) -> Look {
  var t = 0.0;
  let front_ = q.x > LOCO_HINGE.x;
  let ahead = select(LOCO_REAR_CYLINDER, LOCO_FRONT_CYLINDER, front_) - q.x;
  let unit = u32(front_);
  if (q.z > 0.70 && abs(ahead) < 0.68 && q.y > 0.25 && q.y < 1.75 && (group == BY_FIXED || as_rear(group) == BY_CROSSES)) {
    // The bore's rings from one end to the other, and the piston from face to face.
    let in_bore = i32(clamp((ahead / LOCO_STROKE + 0.5) * f32(SAMPLES), 0.0, f32(SAMPLES - 1)));
    t = film[i32(unit) * SAMPLES + in_bore].x;
    if (group != BY_FIXED) {
      let faces = 2 * SAMPLES + 2 * i32(unit);
      let part = (piston_mid(unit) - q.x) / LOCO_PISTON + 0.5;
      t = select(0.0, mix(film[faces].x, film[faces + 1].x, clamp(part, 0.0, 1.0)), abs(part - 0.5) < 0.7);
    }
  } else if (group == BY_FIXED && stuff != OF_BRICK && stuff != OF_LIVE && q.z < 0.03 && in_boiler(q.xy)) {
    t = machine.boiler_celsius;
  }
  if (stuff == OF_LIVE || stuff == OF_BETWEEN || stuff == OF_SPENT) { return look; }
  let grey = vec3f(0.075, 0.085, 0.095) + 0.30 * dot(look.color, vec3f(0.30, 0.55, 0.15));
  if (t <= 0.0) { return Look(grey, 0.3 * look.metal, max(look.rough, 0.4), look.n, 0.2 * look.glows); }
  let c = light_of(by_heat(t));
  return Look(0.4 * c, 0.0, 0.6, look.n, 0.7 * c);
}
@fragment fn solid_fragment(in: Seen) -> @location(0) vec4f {
  let way = normalize(in.world - eye.at.xyz);
  var n = normalize(in.n);
  if (dot(n, way) > 0.0) { n = -n; }
  // Deep in the engine and under it little sky is left.
  let q = in.q;
  let inner = select(1.0, 0.42 + 0.58 * smoothstep(-1.1, 0.05, q.z), q.y > 1.6 && q.x > 0.1 && q.x < LOCO_SMOKEBOX_TO + 0.1);
  let under_ = mix(1.0, 0.30, smoothstep(1.2, 0.9, q.y) * smoothstep(0.75, 0.2, abs(q.z)) * step(q.x, 17.6));
  var look = look_of(in.word, in.own, q, n);
  let group = (in.word >> 8u) & 255u;
  let stuff = in.word & 255u;
  // Along the upper edges of the decks boots and hands have rubbed the paint off.
  if ((stuff == OF_PAINTED || stuff == OF_CAST) && (q.x > LOCO_SMOKEBOX_TO || q.x < 0.4) && q.y > 1.1 && q.y < 1.5 && n.z > 0.5 && n.y > 0.5) { look = Look(vec3f(0.50, 0.50, 0.51), 0.9, 0.35, n, vec3f(0.0)); }
  // Before the temperature view changes it.
  let bright = look.metal > 0.5 && (stuff == OF_STEEL || stuff == OF_BORE || stuff == OF_TREAD || stuff == OF_SAWN || (stuff == OF_FORGED && look.color.x > 0.2));
  if (view.heat > 0.0 && group != BY_TRACK && group != BY_POLES) { look = heated(look, stuff, group, q); }
  // Wheels, rods and frame get far less than the ground under them, or paint and steel would lose their own color.
  let aside = select(0.10, 1.0, group == BY_TRACK);
  var fire = firelight(q, n, aside);
  if (q.y < 1.30) { fire += aside * hearth(q, n); }
  fire *= 1.0 - 0.8 * view.heat;
  // The bores of the sawn cylinders and chests are dull with oil and mirror nothing: a smooth fall of light from the sky
  // above to the shade under their roofs, with one soft sheen, and no edge of anything outside on them.
  // Where the saw has cut it, at the cylinder's middle, its rim is bright steel like the rest.
  if (stuff == OF_BORE && view.heat == 0.0 && q.z < select(LOCO_REAR_Z, LOCO_FRONT_Z, q.x > LOCO_HINGE.x) - 0.003) {
    let sheen = (n.y - 0.55) / 0.40;
    let dull = vec3f(0.050, 0.058, 0.074) * (0.45 + 0.75 * smoothstep(-1.0, 1.0, n.y)) + vec3f(0.028, 0.030, 0.034) * exp(-sheen * sheen);
    return vec4f(exposed(hazed(dull, in.world)), 1.0);
  }
  var c = lit(look, in.world, way, fire, inner * under_);
  // How round it is here, 1 / m: only what is round or an edge draws a line of light, a flat plate does not shine as a whole.
  // Strongest on the rim of the smokebox's front.
  let round_ = smoothstep(0.15, 0.9, length(fwidth(in.n)) / max(length(fwidth(in.world)), 1e-5));
  let iron = bright || stuff == OF_PAINTED || stuff == OF_FORGED || stuff == OF_CAST || stuff == OF_SOOTY;
  if (iron) {
    // The bright band over the hills lies as a line along all that is round and black.
    let up = (reflect(way, look.n).y - 0.13) / 0.11;
    c += (1.0 - look.rough) * (1.0 - look.rough) * exp(-up * up) * vec3f(0.115, 0.105, 0.105) * select(1.0 + round_ * select(1.6, 5.0, abs(q.x - LOCO_SMOKEBOX_TO) < 0.12), 1.0, bright) * inner * under_ * (1.0 - view.heat);
    // Soot and dust take the glare from what is seen along its face.
    if (!bright) { c *= 1.0 - 0.80 * pow(1.0 - clamp(dot(n, -way), 0.0, 1.0), 1.4); }
    // The low sun alone would make rust of it: only the fire warms black steel.
    c = mix(c, dot(c, vec3f(0.30, 0.55, 0.15)) * vec3f(0.97, 1.0, 1.06), 0.75 / (1.0 + 6.0 * fire.x));
  }
  // The evening behind the train draws a warm line along what stands against it, and the blue sky fills the side we see,
  // so that wheels, rods and frame stay readable.
  let against = pow(1.0 - clamp(dot(n, -way), 0.0, 1.0), 3.0) * (0.25 + 0.75 * clamp(n.y + 0.4, 0.0, 1.0)) * select(1.0, mix(0.12, 1.25, round_), iron && !bright);
  c += (mix(vec3f(1.45, 0.72, 0.36), vec3f(0.95, 0.80, 0.70), f32(iron)) * against * (0.16 + look.color) + mix(vec3f(0.090, 0.140, 0.260), vec3f(0.085, 0.100, 0.125), f32(iron)) * (look.color + 0.014) * max(0.0, 0.7 * n.z + 0.3 * n.y))
    * (1.0 - 0.8 * view.heat) * inner * under_;
  // The steam's pipes are filled as chests and cylinders are (`room_fill`): darker by the wall, with no light along it.
  if (stuff == OF_LIVE || stuff == OF_BETWEEN || stuff == OF_SPENT) { c = (look.glows + 0.42 * look.color) * mix(mix(0.62, 1.0, view.heat), 1.0, smoothstep(0.0, 0.85, dot(n, -way))); }
  // No daylight reaches the firebox: behind the saw's cut only the fire lights it.
  if (by_fire(q)) { c = mix(c, look.glows + fire * (look.color + 0.015), smoothstep(-0.02, -0.20, q.z) * (1.0 - view.heat)); }
  return vec4f(exposed(hazed(c, in.world)), 1.0);
}
