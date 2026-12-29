import { locoSizes } from './loco-sizes';
import type { Point } from './solid-shapes';

/**
 * The rods of one unit as they stand at a crank angle and a place of the lever. Every rod keeps its length: the main rod,
 * the eccentric's and all of the valve gear are turned until their pins meet. fields/loco-gear.wgsl does the same for the
 * picture.
 */
export type LocoUnit = 'rear' | 'front';
const { sizes, near } = { sizes: locoSizes, near: Math.hypot },
  { stroke, mainRod, axis, wheels, gear: at } = sizes;

/** What follows from the sizes of a unit: lengths of its rods, and where what stands still has its pins. */
export function locoRods(unit: LocoUnit) {
  const { cylinder, valve } = sizes[unit],
    crank = stroke / 2,
    main = sizes.axles[unit][0],
    /** The valve's lap and lead come from the crosshead, by this share of its way; the rest of the travel from the link. */
    share = (valve.lap + valve.lead) / crank,
    block = Math.sqrt((valve.travel / 2) ** 2 - (valve.lap + valve.lead) ** 2) / (1 - share),
    swing = Math.asin(block / valve.reach),
    hang: Point = [main + at.link, at.high],
    foot: Point = [hang[0], hang[1] - at.down],
    /** The eccentric goes a quarter turn ahead of the crank, less what its rod slants. */
    slant = Math.atan2(foot[1] - wheels.driver, at.link),
    throws = at.down * Math.sin(swing) * Math.cos(slant),
    /** The combination lever upright: its foot, the valve's pin and the radius rod's over it. */
    stem = cylinder - at.lever,
    high = (valve.y - share * at.foot) / (1 - share),
    centre: Point = [stem - hang[0], high - hang[1]];
  return {
    crank,
    main,
    share,
    hang,
    slant,
    throws,
    eccentricRod: near(foot[0] - main, foot[1] - wheels.driver, throws),
    stem,
    lever: high - at.foot,
    /** The link is a bow round this place, seen from its hanger, so that the lead stays as the lever moves. */
    centre,
    radiusRod: near(...centre),
    union: stem - (main + mainRod + at.union),
    /** The reversing shaft, its arm and the hanger that holds the radius rod, `held` before the link. */
    shaft: [hang[0] + 0.94, hang[1] + 0.38] as Point,
    arm: 0.6,
    hanger: 0.4,
    held: 0.35,
  };
}
const rods = { rear: locoRods('rear'), front: locoRods('front') };
/** The same lengths for fields/loco-gear.wgsl, `RODS[0]` behind and `RODS[1]` in front. */
export const locoRodWords = (() => {
  const list = (['rear', 'front'] as const).map((unit) => {
      const { eccentricRod, radiusRod, union, ...its } = rods[unit],
        { valve } = sizes[unit];
      return {
        ...its,
        eccentric_rod: eccentricRod,
        radius_rod: radiusRod,
        union_rod: union,
        valve_y: valve.y,
        reach: valve.reach,
      };
    }),
    names = Object.entries(list[0]),
    number = (value: number) => value.toFixed(6);
  return `struct Rods { ${names.map(([name, value]) => `${name}: ${typeof value === 'number' ? 'f32' : 'vec2f'}`).join(', ')} }
const RODS = array<Rods, 2>(${list
    .map(
      (its) =>
        `Rods(${Object.values(its)
          .map((value) =>
            typeof value === 'number' ? number(value) : `vec2f(${value.map(number).join(', ')})`,
          )
          .join(', ')})`,
    )
    .join(', ')});
`;
})();

export function locoGear(unit: LocoUnit, angle: number, lever: number) {
  const its = rods[unit],
    { crank, main, hang, share } = its,
    { valve, behind } = sizes[unit],
    away = (r: number, a: number): Point => [main + r * Math.cos(a), wheels.driver - r * Math.sin(a)],
    pin = away(crank, angle),
    cross: Point = [pin[0] + Math.sqrt(mainRod ** 2 - (pin[1] - axis) ** 2), axis],
    eccentric = away(its.throws, angle + Math.PI / 2 - its.slant),
    // The link's foot is as far from the eccentric as its rod is long.
    [dx, dy] = [eccentric[0] - hang[0], eccentric[1] - hang[1]],
    far = near(dx, dy),
    toward = (at.down ** 2 + far ** 2 - its.eccentricRod ** 2) / (2 * far),
    aside = Math.sqrt(Math.max(0, at.down ** 2 - toward ** 2)),
    foot: Point = [hang[0] + (toward * dx - aside * dy) / far, hang[1] + (toward * dy + aside * dx) / far],
    tilt = Math.atan2(foot[0] - hang[0], hang[1] - foot[1]),
    /** A place on the link, `up` from its hanger along the bow. */
    onLink = (up: number): Point => {
      const turn = -up / its.radiusRod,
        [cx, cy] = its.centre,
        x = cx - cx * Math.cos(turn) + cy * Math.sin(turn),
        y = cy - cx * Math.sin(turn) - cy * Math.cos(turn);
      return [
        hang[0] + x * Math.cos(tilt) - y * Math.sin(tilt),
        hang[1] + x * Math.sin(tilt) + y * Math.cos(tilt),
      ];
    },
    lifts = locoLift(unit, lever),
    tip: Point = [its.shaft[0] - its.arm * Math.cos(lifts), its.shaft[1] + its.arm * Math.sin(lifts)],
    armFoot: Point = [cross[0] + at.union, at.foot],
    part = its.held / its.radiusRod;
  let up = lever * valve.reach,
    sin = 0,
    block = onLink(up),
    radius: Point = [0, 0],
    leverFoot: Point = [0, 0],
    held: Point = [0, 0];
  for (let k = 0; k < 16; k++) {
    const cos = Math.sqrt(1 - sin * sin),
      high = valve.y + share * its.lever * cos,
      low = valve.y - (1 - share) * its.lever * cos;
    block = onLink(up);
    radius = [block[0] + Math.sqrt(its.radiusRod ** 2 - (high - block[1]) ** 2), high];
    leverFoot = [armFoot[0] + Math.sqrt(its.union ** 2 - (low - armFoot[1]) ** 2), low];
    sin = (radius[0] - leverFoot[0]) / its.lever;
    held = [block[0] + part * (radius[0] - block[0]), block[1] + part * (radius[1] - block[1])];
    up += (tip[1] - Math.sqrt(its.hanger ** 2 - (held[0] - tip[0]) ** 2) - held[1]) / (1 - part);
  }
  return {
    pin,
    cross,
    piston: cross[0] + behind,
    eccentric,
    foot,
    tilt,
    block,
    radius,
    leverFoot,
    armFoot,
    valvePin: [radius[0] - share * its.lever * sin, valve.y] as Point,
    tip,
    held,
  };
}
/** Radians that the reversing shaft's arm stands over the level: the link's block then hangs where the lever wants it. */
export function locoLift(unit: LocoUnit, lever: number) {
  const its = rods[unit],
    part = its.held / its.radiusRod,
    { hang, centre } = its,
    // With the link upright.
    held = hang[1] + (1 - part) * lever * sizes[unit].valve.reach + part * centre[1];
  return Math.asin((held + its.hanger - its.shaft[1]) / its.arm);
}
