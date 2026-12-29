// The rods of a unit, 0 behind and 1 in front, at a crank angle and a place of the lever: model/loco-gear.ts explains it and
// gives the lengths (`RODS`), test/browser/loco-gear.test.ts holds both together.
struct Gear {
  pin: vec2f, cross_: vec2f, eccentric: vec2f, foot: vec2f, block: vec2f, radius: vec2f,
  lever_foot: vec2f, arm_foot: vec2f, valve: vec2f, tip: vec2f, held: vec2f,
}
/** A place on the link, `up` from its hanger along its bow, the link turned by `tilt`. */
fn on_link(r: Rods, up: f32, tilt: f32) -> vec2f {
  let a = -up / r.radius_rod;
  let p = r.centre - mat2x2f(cos(a), sin(a), -sin(a), cos(a)) * r.centre;
  return r.hang + mat2x2f(cos(tilt), sin(tilt), -sin(tilt), cos(tilt)) * p;
}
fn gear_at(r: Rods, angle: f32, lever: f32) -> Gear {
  let axle = vec2f(r.main, LOCO_WHEELS_DRIVER);
  let ahead = angle + 0.5 * PI - r.slant;
  var g: Gear;
  g.pin = axle + r.crank * vec2f(cos(angle), -sin(angle));
  let low = g.pin.y - LOCO_AXIS;
  g.cross_ = vec2f(g.pin.x + sqrt(LOCO_MAIN_ROD * LOCO_MAIN_ROD - low * low), LOCO_AXIS);
  g.eccentric = axle + r.throws * vec2f(cos(ahead), -sin(ahead));
  let d = g.eccentric - r.hang;
  let far = length(d);
  let toward = (LOCO_GEAR_DOWN * LOCO_GEAR_DOWN + far * far - r.eccentric_rod * r.eccentric_rod) / (2.0 * far);
  let aside_ = sqrt(max(0.0, LOCO_GEAR_DOWN * LOCO_GEAR_DOWN - toward * toward));
  g.foot = r.hang + (toward * d + aside_ * vec2f(-d.y, d.x)) / far;
  let tilt = atan2(g.foot.x - r.hang.x, r.hang.y - g.foot.y);
  // The reversing shaft's arm lifts the radius rod to where the link, upright, would have the block for this lever.
  let part = r.held / r.radius_rod;
  let wants = r.hang.y + (1.0 - part) * lever * r.reach + part * r.centre.y;
  let lifts = asin((wants + r.hanger - r.shaft.y) / r.arm);
  g.tip = r.shaft + r.arm * vec2f(-cos(lifts), sin(lifts));
  g.arm_foot = vec2f(g.cross_.x + LOCO_GEAR_UNION, LOCO_GEAR_FOOT);
  var up = lever * r.reach;
  var leans = 0.0;
  for (var k = 0; k < 16; k++) {
    let upright = sqrt(1.0 - leans * leans);
    let high = r.valve_y + r.share * r.lever * upright;
    let foot = r.valve_y - (1.0 - r.share) * r.lever * upright;
    g.block = on_link(r, up, tilt);
    g.radius = vec2f(g.block.x + sqrt(r.radius_rod * r.radius_rod - (high - g.block.y) * (high - g.block.y)), high);
    g.lever_foot = vec2f(g.arm_foot.x + sqrt(r.union_rod * r.union_rod - (foot - g.arm_foot.y) * (foot - g.arm_foot.y)), foot);
    leans = (g.radius.x - g.lever_foot.x) / r.lever;
    g.held = mix(g.block, g.radius, part);
    let across_ = g.held.x - g.tip.x;
    up += (g.tip.y - sqrt(r.hanger * r.hanger - across_ * across_) - g.held.y) / (1.0 - part);
  }
  g.valve = vec2f(g.radius.x - r.share * r.lever * leans, r.valve_y);
  return g;
}
