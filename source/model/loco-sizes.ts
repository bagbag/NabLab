/**
 * The locomotive's sizes, one list for all: its bodies (loco-parts.ts), its valve gear (loco-gear.ts), its picture, fire and
 * smoke. A compound Mallet of 1949, 2-6-6-2: high pressure steam drives the rear six wheels, the same steam once more the
 * front six. Metres: x forward from where the engine meets its tender, y up from the rail, z toward the eye, 0 in the
 * middle of the track. Unmarked numbers are from a register form for the sister engine, a railway diagram of the class
 * before it and Locobase; `set` ones are estimated.
 */
export const locoSizes = {
  /** To the front coupler, from the rear one of the tender, and what one coal wagon takes with its couplers (set). */
  long: 18.2,
  tenderEnd: -11.88,
  wagon: 10.5,
  /** Where it turns with the slope: the middle of all that stands on the rail before the tender. */
  pivot: 9.1,
  /** Half the way between both rails' middles. */
  rail: 0.75,
  wheels: { driver: 0.711, trailing: 0.559, leading: 0.381, tender: 0.419, wagon: 0.42 },
  /** Along the engine: the three driven axles of both units, the first of each with the crank, and the carrying ones. */
  axles: {
    rear: [4.782, 6.306, 7.83],
    front: [11.03, 12.554, 14.078],
    trailing: 1.886,
    leading: 16.77,
    tender: [-1.838, -3.616, -7.858, -9.636],
    /** From a wagon's front coupler. */
    wagon: [-1.35, -3.13, -7.37, -9.15],
  },
  hinge: [9.95, 1],
  /** Both cylinders lie on this line; bore and what stands on it for each: high pressure behind, low in front. */
  axis: 0.77,
  stroke: 0.8128,
  mainRod: 2.77,
  piston: 0.13,
  pistonRod: 0.11,
  /** Between piston and cover at each end. */
  clearance: 0.012,
  rear: {
    cylinder: 9.201,
    bore: 0.5588,
    z: 1.12,
    /** From the crosshead's pin to the piston. */
    behind: 1.65,
    valve: { y: 1.36, travel: 0.1651, lap: 0.0254, lead: 0.0032, port: 0.05, reach: 0.21 },
  },
  front: {
    cylinder: 15.551,
    bore: 0.889,
    z: 1.16,
    behind: 1.75,
    valve: { y: 1.48, travel: 0.1524, lap: 0.0286, lead: 0.0048, port: 0.06, reach: 0.19 },
  },
  /** Piston valves, their bore; the outer edge of each port from the middle, and half of the chest. */
  valve: { bore: 0.3048, port: 0.385, chest: 0.52 },
  /**
   * Walschaerts gear, set: the link hangs `link` before the crank's axle and as high as this, its foot below; the
   * combination lever's foot is at `foot`, its upright middle place `lever` behind the cylinder.
   */
  gear: { link: 0.84, high: 1.54, down: 0.58, foot: 0.4, lever: 1.02, union: 0.02 },
  boiler: {
    axis: 2.975,
    bottom: 1.83,
    /** Rings of the barrel: from, to, and its top at both ends. */
    rings: [
      [4.19, 8.21, 4.27, 4.24],
      [8.21, 11.08, 4.18, 4.18],
      [11.08, 13.49, 4.12, 4.12],
    ],
    /** The plates are drawn thicker than they are. */
    plate: 0.03,
    /** Usual level of the water, and the ends of the glass. */
    water: 3.76,
    glass: [3.68, 3.94],
  },
  /** The outer shell of the firebox: back at its foot and at its top, foot behind and in front, top behind, and its half width. */
  shell: { back: [1.15, 1.8], foot: [1.6, 1.3], front: 4.22, top: 4.13, deep: 1.33 },
  /**
   * Inside: its back leans to `backTop`; from `front` on the combustion chamber goes on over `floor` to the tubes at `end`.
   * `crown` behind and in front, half width, upper edge of the grate behind and in front.
   */
  firebox: {
    back: 1.35,
    backTop: 1.98,
    front: 4.1,
    end: 6.48,
    foot: [1.62, 1.35],
    crown: [3.43, 3.56],
    floor: 2.08,
    deep: 1.22,
    grate: [1.76, 1.48],
    area: 6.71,
    door: 2.34,
    /** Middle line of the bricks (set), carried by water tubes. Its foot stands on the chamber's floor and lets no gas under it. */
    arch: { foot: [4.16, 2.12], tip: [2.45, 2.86], thick: 0.12, bricks: 9 },
  },
  tubes: {
    end: 13.49,
    /** 241 and 36 in all: rows, the lowest, the way to the next, half their bore. */
    small: { rows: 10, lowest: 2.05, apart: 0.0762, bore: 0.0255 },
    large: { rows: 4, lowest: 2.91, apart: 0.178, bore: 0.0665 },
    /** The superheater's loops in the large ones, from the header back to here; half their thickness (set). */
    loops: { back: 7.1, thick: 0.019 },
  },
  smokebox: { from: 13.49, to: 15.42, radius: 1.15, floor: 2.07, step: 13.85 },
  /** Its mouth, and from where on the exhaust pipe narrows to it. */
  nozzle: { y: 2.42, radius: 0.085, foot: 2.24 },
  chimney: {
    at: 14.3,
    bell: 3.3,
    bellRadius: 0.48,
    choke: 3.62,
    chokeRadius: 0.29,
    top: 4.572,
    topRadius: 0.334,
  },
  dome: { at: 9.6, half: 0.42, top: 4.55 },
  sand: { at: [7.79, 12.67], half: 0.55, top: 4.53 },
  whistle: 3.3,
  safety: [3.8, 3.98],
  /** The mouth of the turbine that makes the lamps' current (set), on the firebox before the cab. */
  generator: [2.62, 4.62, -0.05],
  /**
   * The intercepting valve in the rear cylinders' casting (set, after the American Locomotive Company's), all on the engine:
   * x of its seat, half the hole in it, how thick the valve is and how far it opens; the reducing valve's passage from the
   * live pipe, its height, where it comes down and half its width, and the casting's top over it and its end; the way out that boost opens, and half of that.
   */
  saddle: {
    seat: 9.862,
    hole: 0.08,
    valve: 0.028,
    lifts: 0.09,
    passage: 1.64,
    down: 9.935,
    slot: 0.024,
    high: 1.72,
    end: 10.02,
    out: 9.812,
    outHalf: 0.03,
  },
  /**
   * The casting round both chests (set): how thick the bore's liner is, how high the casting stands over the bore, from where
   * the front's way out opens in the roof, from the cylinder's middle, and how high over the bore it has narrowed to its pipe.
   */
  casting: { liner: 0.012, roof: 0.077, mouth: 0.36, narrows: 0.17 },
  /** Half the bore of each pipe. */
  bores: { dry: 0.09, live: 0.105, receiver: 0.14, exhaust: 0.14 },
  /**
   * Middle lines of the steam's pipes on the near side (set), each corner x, y, z: from the regulator in the dome to the
   * superheater's header, from there to the rear cylinders, on to the front ones, and back to the nozzle. New steam comes into the middle of a chest from
   * above; spent steam leaves at the front end, to which that of the other end comes through the hollow valve.
   */
  ways: {
    dry: [
      [9.5, 4.4, 0],
      [9.5, 3.93, 0],
      [13.74, 3.92, 0],
      [13.74, 3.72, 0],
    ],
    live: [
      [13.74, 3.46, 0],
      [13.74, 2.31, 0.25],
      [12.6, 2.31, 1.12],
      [12, 2.31, 1.12],
      [10.55, 2.02, 1.12],
      [9.201, 2.02, 1.12],
      [9.201, 1.5244, 1.12],
    ],
    receiver: [
      [9.862, 1.36, 1.12],
      [10.14, 1.36, 1.1],
      [10.44, 1.61, 0.55],
      [14.45, 1.61, 0.55],
      [15, 1.93, 1.08],
      [15.36, 1.93, 1.16],
      // On into the chest, so that it can bend wider than its own bore.
      [15.551, 1.8, 1.16],
      [15.551, 1.5, 1.16],
    ],
    exhaust: [
      [15.931, 1.6444, 1.16],
      [15.931, 2.27, 1.16],
      [15.2, 2.27, 1.13],
      // Round in two corners, so that it bends wider than its own bore.
      [14.6, 1.9, 0.2],
      [14.3, 2.035, 0],
      // The nozzle's foot (`bentWay` goes on to its mouth).
      [14.3, 2.24, 0],
    ],
  },
  /**
   * Room and metal that the steam meets on its way, set but for the count of the loops: 36 there and back twice, m each
   * and their bore; the part of a stroke that is left at each end with its port; the part of a port's edge round the
   * valve that its bridges leave; m² of a port's walls; the ways round a chest's ends, m and m²; m² of regulator, of each cock and
   * of the valves that let air in; bar at which the relief valve at each end of a cylinder lifts, and its m².
   */
  steam: {
    loops: { count: 36, long: 26, bore: 0.03 },
    spare: 0.08,
    edge: 0.75,
    portWalls: 0.45,
    chest: { area: 0.055, across: 0.15 },
    under: { rear: [0.9, 0.05], front: [0.9, 0.07], across: 0.2 },
    regulator: 0.01,
    cock: 1.2e-4,
    air: 0.006,
    relief: { rear: 16.5, front: 10.5, area: 0.003 },
  },
  cab: { wall: 0.12, roof: [-0.89, 2.04], top: 4.5, floor: 1.83, half: 1.5 },
  /** What the crew uses, all set: the pressure gauge, and the pivots of regulator, reversing lever, brake and whistle cord. */
  hands: {
    gauge: [1.47, 3.6],
    regulator: [1.7, 3.88],
    lever: [1.0, 1.86],
    brake: [0.72, 2.72],
    cord: [0.95, 4.02],
  },
  /** The stoker's screw, from the tender's trough to where it climbs to the fire door. */
  stoker: { y: 1.62, from: -3, to: 0.2 },
  tank: { front: -0.66, top: 4, bottom: 1.3 },
} as const;

/** What stands under the picture's shader for all of it: numbers as `LOCO_BOILER_WATER`, pairs and more as vectors. */
export const locoSizeWords = (() => {
  const lines: string[] = [],
    number = (value: number) => value.toFixed(5),
    walk = (name: string, value: unknown) => {
      const upper = name.replace(/([A-Z])/g, '_$1').toUpperCase();
      if (typeof value === 'number') {
        lines.push(`const ${upper} = ${number(value)};`);
      } else if (Array.isArray(value)) {
        if (typeof value[0] === 'number') {
          lines.push(`const ${upper} = vec${value.length}f(${value.map(number).join(', ')});`);
        } else {
          value.forEach((one, k) => walk(`${name}_${k}`, one));
        }
      } else {
        Object.entries(value as object).forEach(([key, one]) => walk(`${name}_${key}`, one));
      }
    };
  walk('loco', locoSizes);
  return `${lines.join('\n')}\n`;
})();
