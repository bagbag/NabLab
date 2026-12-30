import { allLate, createNeutrons, type Neutrons } from './neutron-nodes';
import { createPlant, decaying, plantLaw } from './power-plant';

/**
 * The core of a large pressurised water reactor in 193 fuel assemblies by 24 heights, in real time: neutrons
 * (model/neutron-nodes.ts), iodine and xenon, heat in fuel, cladding and water, flow, damage, and the plant behind it
 * (model/power-plant.ts), which gets the heat that the water really brings.
 *
 * The plant is invented, its core near the end of a fuel load. Sizes and material values are those of textbooks,
 * rounded; `set` marks what was chosen to give the known behaviour of such cores. Left out: the pressuriser (the loop
 * stays at 155 bar), boron, flow from one assembly into the next, the heat of cladding that burns in steam, and all that
 * happens to fuel after it has melted. cm, seconds, degrees Celsius, MW, MJ, kg.
 */
export const coreLaw = {
  heights: 24,
  wide: 23,
  tall: 390,
  /** Set: what the water round the core sends back, as a longer way to the flux's zero. */
  beyond: 9,
  /** Neutrons, 1/cm. `water` stands for its density against that at full power. */
  takesFast: 0.0095,
  takesSlowFuel: 0.0905,
  takesSlowWater: 0.0045,
  slows: 0.0174,
  /** Set: more water slows more neutrons past the range where uranium 238 swallows them. */
  slowsPower: 1.12,
  bornFast: 0.0068,
  bornSlow: 0.132,
  /** Set so that the core is critical at full power with xenon and the steering group 15 % in. */
  yields: 0.92666,
  /** What the fuel has to spare with cold fuel, water of 290 degrees, no xenon and all rods out: follows from the above. */
  reserve: 0.056,
  /** Set: hot fuel swallows more fast neutrons, with the root of its absolute temperature. */
  broadening: 4.4e-5,
  /** Set: fuel at the edge gives so much more than in the middle, as cores are loaded to make all work alike. */
  edge: 0.025,
  rodFast: 0.006,
  rodSlow: 0.06,
  perSplit: 2.43,
  /** MJ of one split. */
  splitHeat: 3.204e-17,
  /** Neutrons of the steady source, each second in a cm³. */
  source: 40,
  /** Iodine and xenon 135: how many of a split, 1/s, and cm² of xenon for slow neutrons of this warmth. */
  iodineShare: 0.0639,
  xenonShare: 0.0024,
  iodineRate: 2.93e-5,
  xenonRate: 2.11e-5,
  xenonTakes: 1.6e-18,
  /** One assembly: rods, and of a metre of rod MJ/K of fuel and cladding, m² of surface, MW/K from fuel to cladding. */
  rods: 300,
  fuelHolds: 1.6e-4,
  cladHolds: 3.9e-5,
  surface: 0.0298,
  fuelGives: 5.2e-5,
  /** MW/m²/K into flowing water, into water that boils at the rod, and into steam round a dry rod: at rest and with full flow. */
  toWater: 0.035,
  toBoiling: 0.05,
  toSteam: 0.0002,
  toFastSteam: 0.0035,
  /** K from the middle of a pellet to its mean, for each MW a metre gives off. */
  middleOver: 14_000,
  /** m² of water in an assembly, and tonnes a second through the core. */
  waterArea: 0.029,
  flow: 19.5,
  /** Set: MW/m² at which a rod boils dry in cold still water (Zuber), and the share of steam at which it does at any heat. */
  driesAt: 2.8,
  driesWith: 0.6,
  /** The hottest rod of an assembly against its mean. */
  hottest: 1.3,
  /** A dry rod gets wet again only below this. */
  wetsAt: 420,
  cladFails: 1200,
  fuelMelts: 2850,
  /** Height in m from the core's middle to the steam generators', and MPa of the pumps. Set: standing pumps brake threefold. */
  rises: 10,
  pumps: 0.65,
  standing: 3,
  /** Seconds in which the pumps' flywheels lose half their speed. */
  pumpsHold: 12,
  /** Tonnes in the loop below which steam breaks its round, and at which the core's top and foot lie dry. */
  roundNeeds: 200,
  topDry: 110,
  footDry: 60,
  /** Share of its length a rod falls and is driven in a second. */
  falls: 0.5,
} as const;
const law = coreLaw;

/** Water at 155 bar: degrees, MJ/kg, kg/m³. */
const waterTable = [
  [150, 0.64, 926],
  [200, 0.858, 877],
  [230, 0.993, 842],
  [250, 1.087, 814],
  [270, 1.184, 782],
  [280, 1.234, 765],
  [290, 1.285, 746],
  [300, 1.338, 726],
  [310, 1.394, 704],
  [320, 1.454, 678],
  [330, 1.521, 646],
  [340, 1.594, 610],
  [344.8, 1.63, 594],
] as const;
export const boils = 344.8,
  boilsAt = 1.63,
  steamHeat = 0.966,
  steamDense = 102;
/** A column of the table where another has a value. */
const look = (from: 0 | 1, to: 0 | 1 | 2) => {
  const first = waterTable[0][from],
    fine = 512,
    grain = (waterTable.at(-1)![from] - first) / fine,
    // Evenly spaced, so that a box finds its place at once.
    values = Float64Array.from({ length: fine + 2 }, (_, k) => {
      const value = first + k * grain,
        n = Math.max(
          1,
          waterTable.findIndex((row) => row[from] >= value),
        ),
        [a, b] = value > waterTable.at(-1)![from] ? waterTable.slice(-2) : [waterTable[n - 1], waterTable[n]];
      return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
    });
  return (value: number) => {
    const at = Math.max(0, Math.min(fine, (value - first) / grain)),
      k = Math.floor(at);
    return values[k] + (at - k) * (values[k + 1] - values[k]);
  };
};
export const heatOf = look(0, 1),
  degreesOf = look(1, 0),
  denseOf = look(1, 2);

/** Rows of an almost round core of 193 assemblies. */
const rowHalf = [7, 7, 7, 7, 6, 6, 5, 3];
export const hasFuel = (x: number, y: number) =>
  Math.abs(y - 7) <= 7 && Math.abs(x - 7) <= rowHalf[Math.abs(y - 7)];
/** Groups of rods from the one that steers to the one that only shuts down, by how far assemblies lie from the middle. */
const groupPlaces = [
  ['0,0', '4,0', '4,4'],
  ['2,2', '6,2'],
  ['2,0', '6,0', '4,2'],
  ['6,4', '3,1', '5,3'],
];
export const rodGroups = groupPlaces.length;
/** The group whose rod stands in an assembly, or -1. */
export const groupAt = (x: number, y: number) => {
  const a = Math.abs(x - 7),
    b = Math.abs(y - 7);
  return groupPlaces.findIndex((places) => places.includes(`${Math.max(a, b)},${Math.min(a, b)}`));
};
/** One lever for all groups: from 0, all out, to 1, all in, they go one after the other, each starting before the last is in. */
export const depthsAt = (lever: number) =>
  groupPlaces.map((_, n) => Math.max(0, Math.min(1, 2.5 * lever - 0.5 * n)));

/** All assemblies, row by row; `group` is that of its rod, -1 where none is. */
export const assemblies = Array.from({ length: 225 }, (_, n) => ({ x: n % 15, y: Math.floor(n / 15) }))
  .filter(({ x, y }) => hasFuel(x, y))
  .map(({ x, y }) => ({ x, y, group: groupAt(x, y) }));

export type Protection = 'power' | 'flow' | 'heat' | 'climb';
export type CoreOptions = Readonly<{
  /** For checks: each box cut in so many in every direction. */
  split?: number;
  yields?: number;
  /** Share of its length that a driven rod moves in a second. */
  rodSpeed?: number;
}>;

export function createCore({ split = 1, yields = law.yields, rodSpeed = 1 / 60 }: CoreOptions = {}) {
  const nz = law.heights * split,
    high = law.tall / nz,
    neutrons: Neutrons = createNeutrons({
      nx: 15 * split,
      ny: 15 * split,
      nz,
      fuel: (x, y) => hasFuel(Math.floor(x / split), Math.floor(y / split)),
      wide: law.wide / split,
      high,
      beyond: law.beyond,
    }),
    { count, columns, section, slope, fast, slow } = neutrons,
    across = columns.length,
    group = columns.map(({ x, y }) => groupAt(Math.floor(x / split), Math.floor(y / split))),
    /** What the fuel of each column gives. */
    richness = columns.map(
      ({ x, y }) =>
        yields *
        (1 + law.edge * ((((x + 0.5) / split - 7.5) ** 2 + ((y + 0.5) / split - 7.5) ** 2) / 30.6 - 1)),
    ),
    field = (value = 0) => new Float64Array(count).fill(value),
    volume = (law.wide / split) ** 2 * high,
    /** Of a box: metres of rod, m³ of water, kg/s at full flow. */
    metres = (law.rods * high) / 100 / split ** 2,
    holds = (law.waterArea * high) / 100 / split ** 2,
    fullFlow = (1000 * law.flow) / across,
    fuelHolds = metres * law.fuelHolds,
    cladHolds = metres * law.cladHolds,
    fuelGives = metres * law.fuelGives,
    surface = metres * law.surface,
    /** The state of every box. */
    fuel = field(295),
    clad = field(295),
    heat = field(heatOf(293)),
    steam = field(),
    iodine = field(),
    xenon = field(),
    products = decaying.map(() => field()),
    dry = new Uint8Array(count),
    /** 0 whole, 1 its cladding has failed, 2 molten: for good. */
    damage = new Uint8Array(count),
    /** At the end of the step that is being tried. */
    next = {
      fuel: field(),
      clad: field(),
      heat: field(),
      steam: field(),
      given: field(),
      dry: new Uint8Array(count),
    },
    power = field(),
    rodded = field(),
    dense = field(1),
    liquid = field(1),
    fuelSlope = field(),
    denseSlope = field();
  const allDecay = decaying.reduce((sum, [share]) => sum + share, 0),
    reference = { fuel: Math.sqrt(900 + 0) },
    denseFull = 720;
  let plant = createPlant(0),
    depths = depthsAt(0),
    wanted = [...depths],
    dropped = false as false | 'hand' | Protection,
    pumpsOn = true,
    pumpSpeed = 1,
    flow = 1,
    fed = true,
    demand = 1,
    guarded = true,
    time = 0,
    tried = 1 / 60,
    /** How fast the power climbs, 1/s, over the last third of a second. */
    climbs = 0,
    fission = 0,
    steps = 0,
    intoWater = 0;

  /** MW of the splits in every box, and in all. */
  function splitNow(): number {
    const each = (law.splitHeat / law.perSplit) * volume;
    let sum = 0;
    for (let i = 0; i < count; i++) {
      sum += power[i] = each * (law.bornFast * fast[i] + law.bornSlow * slow[i]);
    }
    return sum;
  }
  const covered = () =>
    Math.max(0, Math.min(1, (plant.reading.loopWater - law.footDry) / (law.topDry - law.footDry)));
  /** Heat through fuel, cladding and water from the foot up, at the end of a step of `dt`. Gives the MW the water takes. */
  function warm(dt: number, cold: number): number {
    const top = covered() * nz,
      coming = heatOf(cold),
      stream = Math.max(flow, 0.01) * fullFlow,
      still = 1 / dt;
    let all = 0;
    for (let c = 0; c < across; c++) {
      let below = coming,
        belowSlope = 0,
        risen = 0,
        steamWarm: number = boils;
      for (let z = 0; z < nz; z++) {
        const i = z * across + c;
        let made = (1 - allDecay) * power[i];
        for (let k = 0; k < products.length; k++) {
          const life = decaying[k][1];
          made += (products[k][i] + (dt / life) * decaying[k][0] * power[i]) / (1 + dt / life);
        }
        const inWater = z < top,
          x = Math.max(0, (heat[i] - boilsAt) / steamHeat),
          flux = (next.given[i] / surface) * law.hottest,
          // Quality counts below zero too: cold water dries later.
          limit =
            law.driesAt * Math.max(0, (law.driesWith - (heat[i] - boilsAt) / steamHeat) / law.driesWith),
          isDry = !inWater || (dry[i] ? clad[i] > law.wetsAt || x > law.driesWith : flux > limit),
          boiling = Math.max(0, Math.min(1, (clad[i] - boils) / 8)),
          gives =
            surface *
            (isDry
              ? law.toSteam + (inWater ? law.toFastSteam * Math.max(flow, 0) ** 0.8 : 0)
              : law.toWater * Math.max(flow, 0.01) ** 0.8 + law.toBoiling * boiling),
          // Fuel and cladding put into one: MW into the water = u (level − water).
          a = fuelHolds * still + fuelGives,
          fromFuel = (fuelHolds * still * fuel[i] + made) / a,
          b = cladHolds * still + (fuelGives * fuelHolds * still) / a,
          rest = cladHolds * still * clad[i] + (fuelGives * (fuelHolds * still * fuel[i] + made)) / a,
          u = (gives * b) / (b + gives),
          level = b > 0 ? rest / b : Infinity;
        let water: number, q: number;
        const answers = fuelGives / a;
        if (inWater) {
          const mass = holds * dense[i] * denseFull,
            old = next.heat[i] || heat[i],
            wet = old < boilsAt,
            degrees = wet ? degreesOf(old) : boils,
            // Degrees for each MJ/kg.
            soft = wet ? 185 : 0,
            left = mass * still + stream,
            // Steady: b is 0 and all heat made goes over.
            given = b > 1e-12 ? u * (level - degrees) : made,
            pull = b > 1e-12 ? u * soft : 0,
            h = (mass * still * heat[i] + stream * below + given + pull * old) / (left + pull);
          q = given - pull * (h - old);
          water = h < boilsAt ? degreesOf(h) : boils;
          next.heat[i] = h;
          belowSlope = (stream * belowSlope + made * answers) / left;
          below = h;
          risen += Math.max(0, q);
          const share = Math.max(0, Math.min(1, (h - boilsAt) / steamHeat)),
            // Steam runs ahead of the water.
            filled = share <= 0 ? 0 : 1 / (1 + ((1 - share) / share) * (steamDense / 594) * 1.5);
          next.steam[i] = filled;
        } else {
          // Round a dry core only what steams off below it goes up.
          const carries = Math.max((risen / steamHeat) * 0.0033, 1e-6);
          water = b > 1e-12 ? (carries * steamWarm + u * level) / (carries + u) : boils;
          q = carries * (water - steamWarm);
          steamWarm = water;
          next.heat[i] = boilsAt + steamHeat;
          next.steam[i] = 1;
          belowSlope = 0;
        }
        const cladNow = b > 1e-12 ? (rest + gives * water) / (b + gives) : water + made / gives;
        next.clad[i] = cladNow;
        next.fuel[i] = fromFuel + (fuelGives * cladNow) / a;
        next.given[i] = q;
        next.dry[i] = Number(isDry);
        all += q;
        fuelSlope[i] = made / a;
        denseSlope[i] = inWater && next.steam[i] < 1 ? belowSlope : 0;
      }
    }
    return all;
  }
  /** What the neutrons meet, from the state at the end of the step. */
  function meet(): void {
    let tip = 0;
    for (let i = 0; i < count; i++) {
      const c = i % across,
        z = (i - c) / across,
        g = group[c];
      tip = g < 0 ? 0 : depths[g] * nz - (nz - 1 - z);
      const rod = (rodded[i] = Math.max(0, Math.min(1, tip))),
        h = Math.min(next.heat[i], boilsAt),
        wet = denseOf(h) / denseFull,
        filled = next.steam[i],
        now = wet * (1 - filled) + (filled * steamDense) / denseFull,
        root = Math.sqrt(next.fuel[i] + 273),
        spread = 0.3 + 0.7 * now;
      liquid[i] = wet;
      dense[i] = now;
      section.spreadFast[i] = 1.4 / spread;
      section.spreadSlow[i] = 0.4 / spread;
      section.takesFast[i] = law.takesFast + law.broadening * (root - reference.fuel) + rod * law.rodFast;
      section.takesSlow[i] =
        law.takesSlowFuel + law.takesSlowWater * now + rod * law.rodSlow + law.xenonTakes * xenon[i];
      section.slows[i] = law.slows * now ** law.slowsPower;
      section.bornFast[i] = richness[c] * law.bornFast;
      section.bornSlow[i] = richness[c] * law.bornSlow;
      // Density falls by about 4 parts of water a MJ/kg while it is liquid, and far faster once it boils.
      const thins = filled > 0 ? 6 : 2.1,
        falls = -thins * denseSlope[i];
      slope.takesFast[i] = (law.broadening * fuelSlope[i]) / (2 * root);
      slope.takesSlow[i] = law.takesSlowWater * falls;
      slope.slows[i] = (section.slows[i] * law.slowsPower * falls) / now;
    }
  }
  /** Iodine, xenon and the fission products' heat at the end of the step. */
  function age(dt: number): void {
    const perBox = 1 / (law.splitHeat * volume);
    for (let i = 0; i < count; i++) {
      const splits = power[i] * perBox;
      iodine[i] = (iodine[i] + dt * law.iodineShare * splits) / (1 + dt * law.iodineRate);
      xenon[i] =
        (xenon[i] + dt * (law.xenonShare * splits + law.iodineRate * iodine[i])) /
        (1 + dt * (law.xenonRate + law.xenonTakes * slow[i]));
      for (let k = 0; k < products.length; k++) {
        const part = dt / decaying[k][1];
        products[k][i] = (products[k][i] + part * decaying[k][0] * power[i]) / (1 + part);
      }
    }
  }
  function drive(dt: number): void {
    for (let g = 0; g < rodGroups; g++) {
      const most = dt * (dropped ? law.falls : rodSpeed);
      depths[g] += Math.max(-most, Math.min(most, wanted[g] - depths[g]));
    }
    pumpSpeed = pumpsOn
      ? Math.min(1, pumpSpeed + dt / 20)
      : pumpSpeed / (1 + (dt * pumpSpeed) / law.pumpsHold);
    const { hot, cold, loopWater } = plant.reading,
      lifts =
        loopWater < law.roundNeeds
          ? 0
          : (9.81e-6 *
              law.rises *
              Math.max(0, denseOf(heatOf(cold)) - denseOf(Math.min(boilsAt, heatOf(hot))))) /
            law.pumps;
    flow = Math.sqrt(pumpSpeed ** 2 + lifts / (1 + (law.standing - 1) * (1 - pumpSpeed)));
  }
  const drop = (why: 'hand' | Protection) => {
    dropped = why;
    wanted = wanted.map(() => 1);
  };
  /** One step, or none if the power would change too much in it. */
  function step(dt: number): boolean {
    const was = { depths: [...depths], pumpSpeed, flow },
      from = fission;
    drive(dt);
    neutrons.begin();
    next.heat.set(heat);
    let taken = 0;
    for (let round = 0; round < 2; round++) {
      splitNow();
      taken = warm(dt, plant.reading.cold);
      meet();
      if (round === 0) {
        neutrons.connect();
      }
      neutrons.solve(dt, law.source, 3);
    }
    const now = splitNow(),
      grown = Math.log(now / from);
    if (Math.abs(grown) > 0.25 && dt > 1 / 500 && now > 1e-3) {
      neutrons.undo();
      depths = was.depths;
      ({ pumpSpeed, flow } = was);
      splitNow();
      tried = dt / 3;
      return false;
    }
    neutrons.close(dt);
    age(dt);
    fuel.set(next.fuel);
    clad.set(next.clad);
    heat.set(next.heat);
    steam.set(next.steam);
    dry.set(next.dry);
    for (let i = 0; i < count; i++) {
      const middle = fuel[i] + law.middleOver * (Math.max(0, fuelGives * (fuel[i] - clad[i])) / metres);
      if (middle > law.fuelMelts) {
        damage[i] = 2;
      } else if (clad[i] > law.cladFails && !damage[i]) {
        damage[i] = 1;
      }
    }
    plant.take(dt, taken, flow, !!dropped, demand, fed);
    fission = now;
    intoWater = taken;
    climbs += (grown / dt - climbs) * (dt / (dt + 0.3));
    time += dt;
    steps++;
    // A step cut short by the end of a frame says nothing about how long the next may be.
    tried = Math.abs(grown) < 0.1 ? Math.max(tried, 1.6 * dt) : dt;
    if (guarded && !dropped) {
      const share = fission / plantLaw.heat;
      if (share > 1.15) {
        drop('power');
      } else if (share > 0.1 && flow < 0.9) {
        drop('flow');
      } else if (plant.reading.hot > 338) {
        drop('heat');
      } else if (share > 1e-5 && share < 0.25 && climbs > 1 / 8) {
        drop('climb');
      }
    }
    return true;
  }
  const reading = () => {
    const { lost, born } = neutrons.balance(),
      more = neutrons.worth();
    let rods = 0,
      hotFuel = 0,
      water = 0,
      bubbles = 0,
      poison = 0,
      hottestFuel = 0,
      hottestClad = 0,
      dries = 0,
      decay = 0;
    const broken = [0, 0, 0];
    for (let i = 0; i < count; i++) {
      const f = fast[i] * fast[i],
        s = more * fast[i] * slow[i],
        slowing = (one: number) =>
          law.slows * (one ** law.slowsPower - 1) * (f - more * f) + law.takesSlowWater * (one - 1) * s;
      rods += rodded[i] * (law.rodFast * f + law.rodSlow * s);
      hotFuel += law.broadening * (Math.sqrt(fuel[i] + 273) - Math.sqrt(565)) * f;
      const wet = slowing(liquid[i]) - slowing(746 / denseFull);
      water += wet;
      bubbles += slowing(dense[i]) - slowing(liquid[i]);
      poison += law.xenonTakes * xenon[i] * s;
      hottestFuel = Math.max(hottestFuel, fuel[i]);
      hottestClad = Math.max(hottestClad, clad[i]);
      dries += dry[i];
      broken[damage[i]]++;
      products.forEach((one) => (decay += one[i]));
    }
    const reactivity = 1 - lost / born,
      parts = {
        rods: -rods / born,
        fuel: -hotFuel / born,
        water: -water / born,
        steam: -bubbles / born,
        xenon: -poison / born,
      },
      // Rods and steam also push the flux about, so that more leaks out: that part is theirs, by their size.
      rest = reactivity - law.reserve - Object.values(parts).reduce((sum, one) => sum + one, 0),
      pushes = parts.rods + parts.steam - 1e-6;
    parts.rods += (rest * (parts.rods - 1e-6)) / pushes;
    parts.steam += (rest * parts.steam) / pushes;
    return {
      time,
      steps,
      /** Shares of full heat: of the splits, and of the fission products. */
      power: fission / plantLaw.heat,
      decay: decay / plantLaw.heat,
      reactivity,
      dollars: reactivity / allLate,
      /** What takes the fuel's reserve away: with it they make up the reactivity. */
      parts,
      /** Seconds in which the power grows (or, below zero, falls) by e. */
      period: 1 / climbs,
      depths: [...depths],
      wanted: [...wanted],
      dropped,
      flow,
      /** MW that the water takes from the rods. */
      intoWater,
      hottestFuel,
      hottestClad,
      /** Boxes that are dry, and that have lost their cladding or are molten. */
      dry: dries,
      failed: broken[1],
      molten: broken[2],
      plant: plant.reading,
    };
  };
  /** The core as after long work at a share of full power, critical or not. Gives how much each neutron makes. */
  function settle(
    share: number,
    { withXenon = true, cold }: { withXenon?: boolean; cold?: number } = {},
  ): number {
    let k = 1;
    flow = pumpSpeed = 1;
    fission = 0;
    // The plant at rest with that heat, and its water with the core.
    plant = createPlant(0);
    if (share > 0.1) {
      plant.take(1500, share * plantLaw.heat, 1, false, demand, true);
    }
    xenon.fill(0);
    iodine.fill(0);
    next.heat.set(heat);
    fast.fill(1);
    slow.fill(0.2);
    // The power moves only partly toward the flux each round: feedback answers more strongly than one round can bear.
    const held = new Float64Array(count).fill((share * plantLaw.heat) / count);
    for (let round = 0; round < 60; round++) {
      const now = splitNow();
      for (let i = 0; i < count; i++) {
        const to = (share * plantLaw.heat) / now;
        fast[i] *= to;
        slow[i] *= to;
        const raw = power[i] * to;
        power[i] = held[i] += 0.25 * (raw - held[i]);
        products.forEach((one, n) => (one[i] = decaying[n][0] * power[i]));
        if (withXenon) {
          const splits = power[i] / (law.splitHeat * volume);
          iodine[i] = (law.iodineShare * splits) / law.iodineRate;
          xenon[i] =
            ((law.iodineShare + law.xenonShare) * splits) /
            (law.xenonRate + law.xenonTakes * slow[i] * (power[i] / raw));
        }
      }
      warm(1e9, cold ?? plant.reading.cold);
      clad.set(next.clad);
      heat.set(next.heat);
      meet();
      k = neutrons.multiplies(25);
    }
    const now = splitNow();
    for (let i = 0; i < count; i++) {
      fast[i] *= (share * plantLaw.heat) / now;
      slow[i] *= (share * plantLaw.heat) / now;
    }
    fission = splitNow();
    fuel.set(next.fuel);
    steam.set(next.steam);
    neutrons.settleLate();
    dry.fill(0);
    damage.fill(0);
    next.dry.fill(0);
    climbs = 0;
    time = 0;
    return k;
  }
  return {
    neutrons,
    columns,
    fuel,
    clad,
    heat,
    steam,
    xenon,
    iodine,
    dry,
    damage,
    settle,
    power,
    /** MW of the fission products in a box. */
    decayAt: (i: number) => products.reduce((sum, one) => sum + one[i], 0),
    get reading() {
      return reading();
    },
    get time() {
      return time;
    },
    get steps() {
      return steps;
    },
    /** Whether a rod is on its way. */
    get moving() {
      return depths.some((depth, g) => depth !== wanted[g]);
    },
    /** Share of the fuel's height that stands in water. */
    get covered() {
      return covered();
    },
    /** Sends rods to a depth, 0 out and 1 in: all by one lever, or one group. */
    move(to: number, one?: number): void {
      dropped = false;
      wanted = one === undefined ? depthsAt(to) : wanted.map((depth, g) => (g === one ? to : depth));
    },
    /** For checks: rods at once at these depths. */
    place(to: readonly number[]): void {
      depths = [...to];
      wanted = [...to];
      dropped = false;
    },
    drop: () => drop('hand'),
    turn(what: Partial<Readonly<{ pumps: boolean; fed: boolean; guarded: boolean; demand: number }>>): void {
      pumpsOn = what.pumps ?? pumpsOn;
      fed = what.fed ?? fed;
      guarded = what.guarded ?? guarded;
      demand = Math.max(1e-3, what.demand ?? demand);
    },
    /** Moves on by so many seconds, in steps no longer than `longest`; stops early after `most` steps. Gives the seconds done. */
    advance(seconds: number, longest = 1 / 20, most = Infinity): number {
      let left = seconds,
        tries = 0;
      while (left > 1e-9 && tries < most) {
        const dt = Math.min(left, longest, Math.max(tried, 1 / 500));
        tries++;
        if (step(dt)) {
          left -= dt;
        }
      }
      return seconds - left;
    },
  };
}
export type Core = ReturnType<typeof createCore>;
