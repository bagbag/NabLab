/**
 * What stands between the split nucleus and the light in the city: a pressurised water plant as a few balances of heat
 * and motion, in MW, MJ, kg, seconds and degrees Celsius. The core's power comes in as a share of full power.
 *
 * Its numbers are those of a large plant of 3,850 MW heat and 1,300 MW electricity: 155 bar in the loop, 290 to 325
 * degrees, steam of about 66 bar, 1,500 turns a minute. The plant itself is invented.
 */
export const plantLaw = {
  heat: 3850,
  electric: 1300,
  /** Seconds until heat in the fuel is in the water: a rod's heat takes to reach the water. */
  fuelLag: 4.4,
  /** The loop: MW it carries for each degree between hot and cold (19 t/s of 5.7 kJ), and MJ in a degree of either half. */
  loopCarries: 108,
  loopHalf: 850,
  /** The steam generators: MW through the tubes for each degree, MJ in a degree of their water and steel. */
  tubes: 151,
  boiler: 1300,
  /** MJ that a kilogram takes from feed water of 220 degrees to steam. */
  steamHeat: 1.83,
  /** Tonnes of water in the steam generators, below which share of it their tubes lie dry, and tonnes in the loop. */
  boilerWater: 200,
  tubesNeed: 0.3,
  loopWater: 300,
  /** Set: tonnes a second that fill the loop up again when it has lost water. Their cold is left out. */
  refills: 0.1,
  /** The loop is kept at 155 bar: there its water boils, and what more heat comes lets steam out, MJ for a kilogram. */
  loopBoils: 344.8,
  loopSteamHeat: 0.966,
  /** MJ in the turning shaft at full speed (4.5 s of 1,500 MVA), and MW lost in bearings and air. */
  shaft: 6750,
  drag: 15,
  /** Lights are switched off below 49 Hz, and the plant leaves the grid at 47.5. */
  shedsAt: 0.98,
  leavesAt: 0.95,
  /** Bar at which steam goes past the turbine into the condenser. */
  dumpsAt: 80,
  /** Turns a minute, and the grid's Hz. */
  turns: 1500,
  grid: 50,
} as const;
const law = plantLaw;
/** Kilograms a second. */
export const fullSteam = law.heat / law.steamHeat;
/** What a MW of steam heat gives at the shaft: about a third. */
const third = (law.electric + law.drag) / law.heat;

/** Bar over boiling water of so many degrees: Wagner and Pruss, 1993. */
export function boilingPressure(degrees: number): number {
  const kelvin = degrees + 273.15,
    t = 1 - kelvin / 647.096;
  return (
    220.64 *
    Math.exp(
      (647.096 / kelvin) *
        (-7.85951783 * t +
          1.84408259 * t ** 1.5 -
          11.7866497 * t ** 3 +
          22.6807411 * t ** 3.5 -
          15.9618719 * t ** 4 +
          1.80122502 * t ** 7.5),
    )
  );
}

/**
 * Heat of the fission products, in shares of all heat and with their lives in seconds: set so that a shutdown after long
 * work follows Way and Wigner's 0.066 t^-0.2 from a second to an hour.
 */
export const decaying = [
  [0.024, 3],
  [0.0155, 30],
  [0.0097, 300],
  [0.0061, 3000],
  [0.0105, 60_000],
] as const;
const decayShare = decaying.reduce((sum, [share]) => sum + share, 0);

export type PlantReading = Readonly<{
  /** Degrees of the loop's water behind and before the core. */
  hot: number;
  cold: number;
  /** Bar in the steam generators, kg/s of steam to the turbine, and past it. */
  pressure: number;
  steam: number;
  dumped: number;
  /** Shares of 1,500 turns a minute and of the heat at full power. */
  speed: number;
  heat: number;
  /** MW: what the city wants and gets, and what the cooling water carries away. */
  wanted: number;
  supplied: number;
  carriedAway: number;
  /** Tonnes of water left in the steam generators and in the loop. */
  boilerWater: number;
  loopWater: number;
  /** For the picture: turns of the shaft and tonnes of steam so far. */
  turned: number;
  flowed: number;
}>;

/** The plant hot and turning without load, as it stands with the core at `power`. */
export function createPlant(power = 0.03) {
  const products = decaying.map(([share]) => share * power);
  let stored = (1 - decayShare) * power,
    hot = 292,
    cold = 291,
    boiling = 290.3,
    speed = 1,
    valve = 0,
    /** The share of the city that is connected. */
    lit = 0,
    tripped = false,
    steam = 0,
    dumped = 0,
    supplied = 0,
    wanted = 1,
    heat = power,
    turned = 0,
    flowed = 0,
    boilerWater: number = law.boilerWater,
    loopWater: number = law.loopWater;
  /** From the power of the fission alone: the fuel's delay and the fission products' heat. */
  const inFuel = (dt: number, power: number) => {
    stored += ((1 - decayShare) * power - stored) * (1 - Math.exp(-dt / law.fuelLag));
    heat = stored;
    decaying.forEach(([share, life], n) => {
      products[n] += (share * power - products[n]) * (1 - Math.exp(-dt / life));
      heat += products[n];
    });
  };
  /** `flow`: how fast the loop's water goes round, as a share of what its pumps do; `fed`: steam generators and loop get water. */
  const step = (dt: number, flow: number, fed: boolean) => {
    const wet = Math.min(1, boilerWater / law.boilerWater / law.tubesNeed),
      through = wet * law.tubes * ((hot + cold) / 2 - boiling),
      carried = law.loopCarries * flow * (hot - cold);
    hot += (dt * (law.heat * heat - carried)) / law.loopHalf;
    cold += (dt * (carried - through)) / law.loopHalf;
    if (hot > law.loopBoils) {
      loopWater = Math.max(0, loopWater - ((hot - law.loopBoils) * law.loopHalf) / law.loopSteamHeat / 1000);
      hot = law.loopBoils;
    }
    if (fed) {
      loopWater = Math.min(law.loopWater, loopWater + law.refills * dt);
    }
    cold = Math.min(cold, law.loopBoils);
    const pressure = boilingPressure(boiling);
    // The valve holds the speed; a trip closes it within a second.
    const load = law.electric * wanted * lit,
      asks = tripped
        ? 0
        : ((load + law.drag) / third / law.steamHeat / fullSteam) * (66 / pressure) + 12 * (1 - speed);
    valve += Math.max(-dt, Math.min(0.25 * dt, Math.max(0, Math.min(1.1, asks)) - valve));
    steam = (fullSteam * valve * pressure) / 66;
    dumped = fullSteam * Math.max(0, Math.min(0.9, (pressure - law.dumpsAt) / 4));
    boiling += (dt * (through - law.steamHeat * (steam + dumped))) / law.boiler;
    supplied = load;
    speed = Math.max(
      0,
      speed +
        (dt * (third * law.steamHeat * steam - load - law.drag * speed ** 3)) /
          (2 * law.shaft * Math.max(speed, 0.05)),
    );
    // As much of the city is connected as the heat that comes through the tubes can feed, a little more or less by how far
    // the steam's pressure stands from what belongs to this load. When the shaft slows, parts are switched off at once.
    if (speed < law.leavesAt || tripped) {
      lit = 0;
    } else if (speed < law.shedsAt) {
      lit = Math.max(0, lit - 0.5 * dt);
    } else if (lit > 0 || heat > 0.08) {
      const feeds = third * through - law.drag + 25 * (pressure - (74 - (8 * load) / law.electric));
      lit += dt * Math.max(-0.1, Math.min(0.06, 0.5 * (feeds / (law.electric * wanted) - lit)));
      lit = Math.max(0, Math.min(1, lit));
    }
    boilerWater = fed ? law.boilerWater : Math.max(0, boilerWater - (dt * (steam + dumped)) / 1000);
    turned += (dt * speed * law.turns) / 60;
    flowed += (dt * steam) / 1000;
  };
  const each = (seconds: number, what: (dt: number) => void) => {
    for (let left = seconds; left > 1e-9; left -= 1 / 60) {
      what(Math.min(left, 1 / 60));
    }
  };
  return {
    /** Moves on by so many seconds. `closed`: the rods have dropped, and with them the turbine's valves. */
    advance(seconds: number, power: number, closed = false, wants = 1): void {
      tripped = closed;
      wanted = wants;
      each(seconds, (dt) => {
        inFuel(dt, power);
        step(dt, 1, true);
      });
    },
    /** The same with the MW that the core's water really brings, at the flow it really has. */
    take(
      seconds: number,
      megawatts: number,
      flow: number,
      closed: boolean,
      wants: number,
      fed: boolean,
    ): void {
      tripped = closed;
      wanted = wants;
      heat = megawatts / law.heat;
      each(seconds, (dt) => step(dt, flow, fed));
    },
    get reading(): PlantReading {
      return {
        hot,
        cold,
        pressure: boilingPressure(boiling),
        steam,
        dumped,
        speed,
        heat,
        wanted: law.electric * wanted,
        supplied,
        boilerWater,
        loopWater,
        carriedAway: law.steamHeat * (steam + dumped) - third * law.steamHeat * steam,
        turned,
        flowed,
      };
    },
  };
}
export type Plant = ReturnType<typeof createPlant>;
