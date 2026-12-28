// What else stands on the plain, put together from boxes: wind turbines, the farmhouse, a hamlet with its church, a water tower,
// vehicles, an irrigation machine and a bridge. Each box belongs to a piece (`pieceKinds`), and goes where the wind has taken
// that (fields/tornado-look.wgsl).

struct Part {
  /** The middle of the box, from its piece's: along it, up, and across. */
  at: vec3f,
  /** `partLooks` of model/tornado-land.ts. */
  look: f32,
  size: vec3f,
  /** How wide it is at its upper end, as a share of its lower one: 0 makes a wall a gable. */
  taper: f32,
  piece: f32,
  /** `partJoints`: how it hangs on its piece. */
  joint: f32,
  /** How far it leans over in its place, as the half of a roof does. */
  tilt: f32,
  seed: f32,
}
@group(0) @binding(12) var<storage, read> parts: array<Part>;

/** Where a box is, and its own three directions. */
struct Frame {
  at: vec3f,
  x: vec3f,
  y: vec3f,
  z: vec3f,
}
/** Leaned over toward a side. */
fn leant(v: vec3f, side: vec2f, angle: f32) -> vec3f {
  let d = dot(v.xy, side);
  return vec3f(v.xy - d * side + (d * cos(angle) + v.z * sin(angle)) * side, v.z * cos(angle) - d * sin(angle));
}
/** A turbine: its tower, what turns with the wind on it, and a blade of its rotor. */
fn on_mill(part: Part, mill: Thing, flight: Flight) -> Frame {
  var yaw = flight.at.x;
  var turned = flight.turned;
  if (view.rest > 0.5) {
    let wind = ground_wind(mill.at.xy, mill.size.y).xy;
    yaw = atan2(-wind.y, -wind.x);
    turned = 0.8 * view.time * rotor_pace(length(wind));
  }
  let ahead = vec3f(cos(yaw), sin(yaw), 0.0);
  let side = vec3f(-ahead.y, ahead.x, 0.0);
  var frame = Frame(vec3f(0.0, 0.0, part.at.y), side, vec3f(0.0, 0.0, 1.0), ahead);
  if (part.joint == ON_TOP) { frame.at += part.at.z * ahead; }
  if (part.joint == ON_ROTOR) {
    let a = turned + 2.0944 * part.seed;
    frame.y = sin(a) * side + cos(a) * frame.y;
    frame.x = cross(frame.y, ahead);
    frame.at = vec3f(0.0, 0.0, mill.size.y) + part.at.z * ahead + part.at.y * frame.y;
  }
  let over = flight.speed.xy;
  let angle = flight.at.z;
  return Frame(mill.at + leant(frame.at, over, angle), leant(frame.x, over, angle), leant(frame.y, over, angle), leant(frame.z, over, angle));
}
fn frame_of(part: Part) -> Frame {
  let i = i32(part.piece);
  let piece = pieces[i];
  let flight = flights[i];
  let kind = i32(piece.kind);
  if (kind == MILL) { return on_mill(part, piece, flight); }
  let x = vec3f(cos(piece.turn), sin(piece.turn), 0.0);
  let up = vec3f(0.0, 0.0, 1.0);
  let across = vec3f(-x.y, x.x, 0.0);
  let place = part.at.x * x + part.at.y * up + part.at.z * across;
  if (falls_over(kind)) {
    let over = flight.at.xy;
    return Frame(piece.at + leant(place, over, flight.turned), leant(x, over, flight.turned), leant(up, over, flight.turned), leant(across, over, flight.turned));
  }
  if (rolls(kind)) {
    // It rolls over its own edges.
    let moved = flight.state > 0.5;
    let over = flight.speed.xy / max(1e-6, length(flight.speed.xy));
    let a = select(0.0, flight.turned, moved);
    let high = 0.5 * piece.size.y * (abs(cos(a)) + 0.8 * abs(sin(a)));
    return Frame(vec3f(select(piece.at.xy, flight.at.xy, moved), high) + leant(place, over, a), leant(x, over, a), leant(up, over, a), leant(across, over, a));
  }
  if (flight.state > 2.5) {
    // A wall turns about its foot, its gable with it.
    let over = flight.at.xy;
    let a = flight.turned;
    let at = vec3f(piece.at.xy, 0.0002) + leant(vec3f(0.0, 0.0, piece.at.z), over, a);
    return Frame(at, x, leant(up, over, a), leant(across, over, a));
  }
  if (flight.state < 0.5) {
    let y = cos(part.tilt) * up + sin(part.tilt) * across;
    return Frame(piece.at + place, x, y, cross(x, y));
  }
  // In the air it tumbles as the other pieces do; at last it lies flat.
  let lies = flight.state > 1.5;
  let a = flight.turned + 6.28 * piece.seed;
  let b = select(0.7 * flight.turned + 11.0 * piece.seed, 0.0, lies);
  let own = vec3f(cos(a) * cos(b), sin(a) * cos(b), sin(b));
  let over = normalize(cross(own, select(vec3f(sin(b), cos(a), 0.4), up, lies)));
  return Frame(select(flight.at, vec3f(flight.at.xy, 0.0003), lies), own, over, cross(own, over));
}

@vertex
fn part_vertex(@builtin(vertex_index) n: u32, @builtin(instance_index) i: u32) -> Drawn {
  let part = parts[i];
  let state = flights[i32(part.piece)].state;
  let frame = frame_of(part);
  let c = corner(n % 6u);
  let face = i32(n / 6u);
  let s = f32(face & 1) * 2.0 - 1.0;
  let round = part.look < ROUND;
  var v = vec3f(c.x, c.y, s);
  var facing = vec3f(0.0, 0.0, s);
  var wide = part.size.xy;
  if (face / 2 == 1) { v = vec3f(s, c.y, c.x); facing = vec3f(s, 0.0, 0.0); wide = part.size.zy; }
  if (face / 2 == 2) { v = vec3f(c.x, s, c.y); facing = vec3f(0.0, s, 0.0); wide = part.size.xz; }
  var y = 0.5 * v.y * part.size.y;
  // Of a blade that broke off, its root is left on the hub.
  if (part.joint == ON_ROTOR && part.seed == 0.0 && state > 2.5 && part.size.y > 0.02) { y = -0.5 * part.size.y; }
  var x_way = frame.x;
  var z_way = frame.z;
  if (round) {
    // What is round turns its flat face to the eye, which shades it as a drum.
    x_way = normalize(cross(frame.y, view.eye - frame.at));
    z_way = cross(x_way, frame.y);
  }
  // No thinner than a pixel sees, so that a blade or a leg does not come and go.
  let slim = mix(1.0, part.taper, 0.5 * (v.y + 1.0));
  let least = select(1.2 * view.pixel * length(frame.at - view.eye), 0.0, part.taper < 0.15);
  let thick = max(part.size.xz * slim, vec2f(least));
  let p = frame.at + 0.5 * v.x * thick.x * x_way + y * frame.y + 0.5 * v.z * thick.y * z_way;
  var out: Drawn;
  out.at = project(p);
  // A loose blade is seen only once it has come off.
  if (i32(pieces[i32(part.piece)].kind) == BLADE && state < 0.5) { out.at = vec4f(0.0); }
  // A wheel is a few discs side by side.
  if (part.look == WHEEL && face > 1) { out.at = vec4f(0.0); }
  out.local = select(500.0 * c * wide, vec2f(c.x, 500.0 * c.y * part.size.y), round);
  out.world = p;
  // With the seed goes the height in metres.
  out.what = vec4f(part.look, part.seed + floor(1000.0 * part.size.y + 0.5), f32(face), select(0.0, 500.0 * wide.x, part.taper == 1.0));
  out.facing = normalize(facing.x * x_way + facing.y * frame.y + facing.z * z_way);
  return out;
}
/** Places on a face are in metres; on what is round, the first goes from edge to edge. */
@fragment
fn part_fragment(in: Drawn) -> Staged {
  let look = in.what.x;
  let far = length(in.world - view.eye);
  let way = (in.world - view.eye) / far;
  let foot = 1000.0 * view.pixel * far;
  var facing = in.facing * -sign(dot(in.facing, way));
  if (look < ROUND) {
    let side = normalize(cross(vec3f(0.0, 0.0, 1.0), facing) + vec3f(1e-5, 0.0, 0.0));
    facing = normalize(in.local.x * side + sqrt(max(0.0, 1.0 - in.local.x * in.local.x)) * facing);
  }
  let seed = fract(in.what.y);
  let worn = noise_at(vec3f(in.local * 0.021, seed)).x;
  var paints = PAINTS;
  var color = paints[i32(look)] * (0.75 + 0.5 * worn);
  if (look == BOARDED || look == BRICKED) {
    // Sash windows 1 m wide in each storey; those of the church are 4 m high.
    let tall = floor(in.what.y);
    let church = look == BRICKED && tall > 6.5;
    if (in.what.w > 1.0 && in.what.z < 1.5 && tall < 10.0) {
      let wide = 2.0 * in.what.w / max(1.0, floor(in.what.w / 1.4));
      let x = abs(fract((in.local.x + in.what.w) / wide) - 0.5) * wide;
      let storey = select(in.local.y + 0.5 * tall - 1.6, in.local.y - 0.2, church);
      let y = abs(select(storey - 2.6 * clamp(round(storey / 2.6), 0.0, max(0.0, floor(tall / 2.6) - 1.0)), storey, church));
      let inside = max(x - 0.48, y - select(0.68, 2.0 - 1.1 * x, church));
      if (inside < 0.12) { color = select(vec3f(0.50), vec3f(0.030, 0.036, 0.044) + 0.10 * SKYLIGHT, inside < 0.0); }
    }
    if (look == BOARDED) { color *= 1.0 - 0.22 * smoothstep(0.75, 1.0, fract(in.local.y * 5.0)) * exp(-pow(foot * 8.0, 2.0)); }
  } else if (look == SHINGLED) {
    color *= 1.0 - 0.3 * smoothstep(0.7, 1.0, fract(in.local.y * 6.0)) * exp(-pow(foot * 9.0, 2.0));
  } else if (look == RIBBED) {
    color *= 0.90 + 0.10 * sin(in.local.x * 21.0) * exp(-pow(foot * 6.0, 2.0));
  }
  if (look == LACQUERED) {
    // White, silver, dark blue, red, black and sand.
    var coats = array(vec3f(0.62, 0.62, 0.60), vec3f(0.33, 0.35, 0.37), vec3f(0.028, 0.055, 0.13), vec3f(0.27, 0.022, 0.018), vec3f(0.022, 0.023, 0.026), vec3f(0.36, 0.31, 0.23));
    color = coats[i32(6.0 * seed)];
  }
  if (look == WHEEL) {
    let r = length(in.local) / in.what.w;
    if (r > 1.0) { discard; }
    let lugs = 0.8 + 0.4 * step(0.5, fract(8.0 * atan2(in.local.y, in.local.x) / 3.14159 + 1.5 * r));
    color = select(vec3f(0.021, 0.020, 0.019) * lugs, vec3f(0.42, 0.31, 0.055), r < 0.56) * select(1.0, 0.3, abs(r - 0.56) < 0.04 || r < 0.14);
  } else if (look == GLASS) {
    // The sky before it, more of it at a slant.
    color += (0.25 + 0.75 * pow(1.0 - abs(dot(facing, way)), 3.0)) * vec3f(0.5, 0.56, 0.6);
  }
  var looks = facing;
  var rough = select(0.92, 0.35, look == LACQUERED || look == GLASS);
  if (look == 2.0) {
    // Of a turbine: smooth, and rounded from edge to edge.
    let side = cross(vec3f(0.0, 0.0, 1.0), facing);
    looks = normalize(facing + 0.7 * clamp(in.local.x / max(0.4, in.what.w), -1.0, 1.0) * side);
    rough = 0.45;
  }
  if (look == BOARDED || look == RIBBED || look == BRICKED || look == CLAYED) {
    var layer = select(SHEET, BOARDS, look == BOARDED);
    if (look == BRICKED) { layer = BRICK; }
    if (look == CLAYED) { layer = TILED; }
    let own = surface(layer, in.local + 7.0 * seed, foot / max(0.12, -dot(facing, way)));
    let along = normalize(cross(vec3f(0.0, 0.0, 1.0), facing) + vec3f(1e-4, 0.0, 0.0));
    color *= own.color;
    looks = normalize(facing + own.normal.x * along + own.normal.y * cross(facing, along));
    rough = own.rough;
  }
  let lit = face_lit(color, looks, way, in.world, rough, 0.55 + 0.45 * smoothstep(0.0, 0.004, in.world.z));
  return Staged(vec4f(haze(lit, way, far), 1.0), vec4f(far, 0.0, 0.0, 1.0));
}

/** The river's edge as it is: with bays and points. */
fn shore_at(p: vec2f) -> f32 {
  let near = river(p);
  if (near > 0.03) { return near; }
  return near + 0.012 * (noise_at(vec3f(p * 2.3, 0.35)).x - 0.5) + 0.004 * (noise_at(vec3f(p * 11.0, 0.15)).x - 0.5);
}
struct Yard {
  gravel: f32,
  /** Mown grass round the buildings, and between the wheels of the track. */
  lawn: f32,
  /** How low it lies, so where rain stands. */
  wet: f32,
}
/** The farm's yard, and the track that leaves the road and leads past the place to watch from. */
fn farm_floor(p: vec2f, foot: vec2f) -> Yard {
  if (p.y < -1.04 || p.y > -0.60 || p.x < 0.02 || p.x > 0.22) { return Yard(0.0, 0.0, 0.0); }
  let rough = noise_at(vec3f(p * 9.0, 0.7)).x - 0.5;
  let soft = 0.0003 + foot.x;
  // The track leaves the road in one long bend.
  let t = clamp((p.y + 1.04) / 0.34, 0.0, 1.0);
  let slope = 0.078 * 6.0 * t * (1.0 - t) / 0.34;
  // So flat from afar, a pixel reaches over much of it on its way back.
  let blur = foot.x + foot.y * slope;
  let aside = abs(p.x - ROAD - 0.078 * t * t * (3.0 - 2.0 * t)) / sqrt(1.0 + slope * slope) + 0.0008 * rough * seen_at(foot.y, 60.0);
  let on_track = 1.0 - smoothstep(-0.70, -0.69, p.y);
  let rut = 1.0 - smoothstep(0.00045, 0.00070 + blur, abs(aside - 0.00095));
  // Farther off its two ruts are one pale band.
  let track = mix(rut, 0.5 * (1.0 - smoothstep(0.0012, 0.0018 + blur, aside)), smoothstep(0.0004, 0.0012, blur)) * on_track;
  // The yard goes from the shed to the house; the tractor stands on a place of its own beside the track.
  let along = clamp((p.x - 0.082) / 0.088, 0.0, 1.0);
  let edge = min(length(p - vec2f(0.082 + 0.088 * along, -0.672 - 0.017 * along)) - 0.0165, length(p - vec2f(0.0985, -0.768)) - 0.006) + 0.008 * rough;
  let paved = 1.0 - smoothstep(0.0, 0.0012 + soft, edge);
  let green = max(1.0 - smoothstep(0.010, 0.016, edge), (1.0 - smoothstep(0.0022, 0.0030 + blur, aside)) * on_track);
  let pools = noise_at(vec3f(p * vec2f(47.0, 17.0), 0.25)).x;
  return Yard(max(track, paved), green, clamp(0.25 + 1.6 * (pools - 0.36), 0.0, 1.0) * seen_at(foot.y, 60.0));
}

/** The sky with the storm in it, at a place of the picture. */
fn sky_and_storm(place: vec2f) -> vec3f {
  let at = clamp(place * vec2f(0.5, -0.5) + 0.5, vec2f(0.0), vec2f(1.0));
  let cloud = textureSampleLevel(veil, smoothly, at, 0.0);
  return textureSampleLevel(heaven, smoothly, at, 0.0).xyz * (1.0 - cloud.w) + cloud.xyz;
}
/**
 * Water as the eye sees it: the sky and the storm in it, broken up by waves the harder the wind blows, with foam on them. A
 * wave that faces the eye mirrors the cloud high up and lets the eye look in, one that lies flat the bright gap.
 */
fn water(p: vec2f, place: vec2f, way: vec3f, foot: vec2f, shore: f32) -> vec3f {
  let wind = ground_wind(p, 0.011).xy;
  let speed = length(wind);
  let rough = smoothstep(0.03, 0.55, speed);
  let drift = view.time * 0.2 * wind;
  let small = (noise_at(vec3f((p - drift) * vec2f(19.0, 31.0), 0.2)).xy - 0.5) * seen_at(foot.y, 260.0);
  let long = (noise_at(vec3f((p - drift) * vec2f(4.0, 9.0), 0.6)).xy - 0.5) * seen_at(foot.y, 60.0);
  let wave = (small + long) * (0.10 + 0.55 * rough);
  let mirrored = vec2f(place.x + 0.25 * wave.x, -place.y - 2.0 * view.ahead.z / view.up.z + wave.y);
  let steep = clamp(0.62 + 0.25 * rough + 1.3 * long.y + 1.1 * small.y, 0.15, 1.0);
  // The banks and their reeds stand in it.
  let above = mix(sky_and_storm(mirrored), sky_and_storm(mirrored + vec2f(0.0, 0.55 + 0.25 * rough)), steep) * mix(0.30, 1.0, smoothstep(0.0, 0.012, -shore));
  let glance = 0.02 + 0.98 * pow(1.0 - min(1.0, abs(way.z) + 0.20 * steep), 5.0);
  let foam = smoothstep(0.22, 0.60, speed) * smoothstep(0.54 - 0.14 * rough, 0.68, noise_at(vec3f((p - drift) * vec2f(13.0, 24.0), 0.8)).y);
  let day = daylight(p);
  return mix(mix(vec3f(0.050, 0.047, 0.031) * day, above, glance), 0.42 * day, 0.8 * foam);
}

/** A card of leaves in the crown of a near tree: `size` is how wide it is and how far from the trunk. It goes with the tree. */
fn leaves_at(thing: Thing, c: vec2f, fallen: f32, felt: vec3f) -> vec3f {
  let wind = ground_wind(thing.at.xy, 0.011).xy;
  let share = thing.at.z / 0.013;
  let swing = sin(view.time * (5.0 + 3.0 * thing.seed) + 6.28 * thing.seed) + 0.6 * sin(view.time * 17.0 + 9.0 * thing.turn);
  let place = leant(vec3f(thing.size.y * vec2f(cos(thing.turn), sin(thing.turn)), thing.at.z), felt.yz / max(felt.x, 0.01), 1.45 * fallen);
  let middle = vec3f(thing.at.xy, 0.0) + place + (1.0 - fallen) * vec3f(wind, -0.4 * length(wind)) * share * share * 0.009 * (1.0 + 0.3 * swing);
  let toward = normalize(view.eye - middle);
  let side = normalize(vec3f(-toward.y, toward.x, 0.0));
  let turned = turned_by(c, 2.0 * thing.turn);
  return vec3f(middle.xy, max(middle.z, 0.0008)) + 0.5 * thing.size.x * (turned.x * side + turned.y * cross(toward, side));
}
fn leaves(in: Drawn, sunny: f32, way: vec3f, far: f32) -> Staged {
  let own = in.what.y + fract(7.7 * in.what.w) + in.facing.x;
  let twigs = noise_at(vec3f(in.local * 0.45 + own, 0.3 + own)).z - 0.5;
  let leaf = noise_at(vec3f(in.local * 1.6 + 2.3 * own, 0.6 + own)).z - 0.5;
  let c = 0.62 - length(in.local) + 1.3 * twigs + 1.7 * leaf - 1.6 * smoothstep(0.36, 0.66, in.what.z);
  let size = max(0.05, view.pixel * far / 0.0018);
  let cover = smoothstep(-size, size, c);
  if (cover < 0.05) { discard; }
  // Leaves inside the crown and under it lie in its shade.
  let lit = clamp(0.50 + 0.55 * in.facing.z + 0.9 * leaf + 0.7 * twigs, 0.08, 1.2);
  let sun = sunny * lit * (max(0.0, 0.25 + 0.75 * dot(in.facing, SUN)) + 0.25 * pow(max(0.0, dot(way, SUN)), 2.0));
  let color = vec3f(0.062, 0.082, 0.031) * (1.05 * sun * SUNLIGHT + (0.25 + 0.95 * lit) * sky_light(in.facing));
  return Staged(vec4f(haze(color, way, far), cover), vec4f(far, 0.0, 0.0, step(0.8, cover)));
}

/** Scene seconds that a rag of low cloud takes from the edge of the storm to its wall cloud. */
const SCUD = 9.0;
fn scud_age(thing: Thing) -> f32 { return fract(deck_time() / SCUD + thing.seed); }
/** It is drawn in and up round the storm, by the circulation of its air, faster the nearer it comes. */
fn scud_at(thing: Thing, c: vec2f) -> vec3f {
  let age = scud_age(thing);
  let r = mix(0.66, 0.24, age);
  let angle = 6.28 * thing.turn + 0.8 * view.spin * SCUD / 0.42 * (1.0 / r - 1.0 / 0.66);
  let p = view.place + r * vec2f(cos(angle), sin(angle));
  let middle = vec3f(p, min(thing.at.z + 0.10 * age, deck_high(p) - 0.6 * thing.size.y));
  let toward = normalize(view.eye.xy - middle.xy);
  return middle + 0.5 * c.x * thing.size.x * vec3f(-toward.y, toward.x, 0.12) + vec3f(0.0, 0.0, 0.5 * c.y * thing.size.y);
}
fn scud(in: Drawn, way: vec3f, far: f32) -> Staged {
  let age = in.facing.x;
  let big = noise_at(vec3f(in.local * vec2f(0.22, 0.10) + in.what.y * 7.0, 0.2 + 0.3 * age)).z - 0.5;
  let small = noise_at(vec3f(in.local * vec2f(0.7, 0.28) + in.what.y * 3.0, 0.6 + 0.5 * age)).z - 0.5;
  let cover = 0.85 * smoothstep(0.10, 0.60, 1.0 - length(in.local) + 1.1 * big + 1.3 * small) * smoothstep(0.0, 0.2, age) * (1.0 - smoothstep(0.75, 1.0, age));
  if (cover < 0.02) { discard; }
  return Staged(vec4f(haze(SKYLIGHT * (0.27 + 0.12 * in.local.y + 0.4 * small), way, far), cover), vec4f(far, 0.0, 0.0, 0.0));
}
