import {
  fillWarmCoil,
  readHeatPump,
  restingHeatPump,
  stepHeatPump,
  type HeatPump,
  type HeatPumpInputs,
  type HeatPumpReading,
} from './heat-pump';
import { saturation } from './humidity';
import { stepRoomAir, stillAir, type RoomAir } from './room-air';

/**
 * A room with two machines outside it, each of which heats and cools: a monoblock that sends only water in, to the
 * floor, and a split air conditioner whose wall unit blows the room's own air. Both are the circuit of
 * model/heat-pump.ts. Heat goes between the air, the room's surfaces and outdoors; none is scaled, so what a machine
 * gives is what it takes and its power. Only what the solids and the water store is a `faster`-th of the real heat.
 * kW, kJ, °C, m, s; W and J for a square metre.
 */
const width = 1.75 / 0.3, // 5.8 m, as the other room (`roomMetres` in scene-presentation.ts)
  /** 16:9 with the floor's thickness below it, as the other room. */
  height = (width * 0.943 * 9) / 16,
  depth = 4,
  glass = 1.25 * depth;
export const machineRoom = {
  width,
  height,
  depth,
  /** Metres from the left-hand wall, and heights of ankles, a seated head and a standing one (ISO 7730, ISO 7726). */
  person: { at: 3.25, half: 0.2, ankles: 0.1, seated: 1.1, head: 1.7 },
  /** The window's glass in the right-hand wall. */
  window: [0.9, 2.15],
  /** Set, a house of the 1990s: together 0.05 kW/K. */
  losses: { wall: 0.6, glass: 2.6, airings: 0.5 },
  /**
   * 500 m³/h at 4 m/s, as through the 70 by 5 cm mouth of a real one, so that its push is a real one's too, spread over the
   * room's depth; degrees below the level, and the hottest air it blows, in °C: set.
   */
  unit: { flow: 500 / 3600, speed: 4, from: 2.3, to: 2.75, reach: 0.25, warm: 60, cold: 10, hottest: 45 },
  /** kW/K that the floor's water carries: 3.6 litres a minute. */
  water: 0.25,
  /**
   * Of the floor, for a m²: 5 cm of screed and a tile, in J/K, and from the water to the screed's middle and on to the
   * tile's face in m²K/W. Both together as Ning, Schiavon and Bauman found for a floor with pipes every 15 cm
   * (escholarship.org/uc/item/1sx88662, table 2: 82 W/m² with water of 35 °C and a room of 20 °C, after a time constant of 66 minutes).
   */
  floor: { screed: 90e3, tile: 15e3, toScreed: 0.05, toTile: 0.034 },
  /** J/K for a m² of the other surfaces, as far as a few hours reach: set. */
  walls: 50e3,
  /** kJ/K of 60 litres of water. */
  waterHolds: 250,
  /** Warmer or colder floors are unpleasant: ISO 7730 and EN 1264. */
  floorWithin: [19, 29],
  /** The floor's water stays this far above the dew point, in kelvin. */
  aboveDew: 1.5,
  coldestWater: 18,
  /**
   * How large each machine is beside the one of model/heat-pump.ts: with its flows and its heat by this much smaller it
   * also runs as little as a well insulated room asks for. Set.
   */
  size: 0.6,
  /** °C of the room's heavy inner parts at first, a little too cold or too warm: set. */
  starts: { winter: 21, summer: 27 },
} as const;
const { losses, unit, floor, person, size } = machineRoom,
  /** kJ/(m³·K), kJ/(kg·K) and kJ to turn a gram of vapour into water. */
  airHolds = 1.206,
  airHeat = 1.005,
  vapourHeat = 2.5,
  area = width * depth,
  volume = area * height,
  /** Radiation between surfaces near 20 °C, W/(m²·K), for paint, plaster and waxed boards. */
  radiates = 5.1;
/** The room's surfaces. The walls in front of and behind the cut lead to rooms as warm as this one. */
const surfaces = {
  floor: { area, leads: 0 },
  ceiling: { area, leads: losses.wall },
  left: { area: height * depth, leads: losses.wall },
  right: { area: height * depth - glass, leads: losses.wall },
  glass: { area: glass, leads: losses.glass },
  sides: { area: 2 * width * height, leads: 0 },
} as const;
export type Surface = keyof typeof surfaces;
const names = Object.keys(surfaces) as Surface[],
  whole = names.reduce((sum, name) => sum + surfaces[name].area, 0),
  /** W/K from each surface to all others, which it cannot see itself among. */
  shines = Object.fromEntries(
    names.map((name) => [name, (radiates * surfaces[name].area) / (1 - surfaces[name].area / whole)]),
  ) as Record<Surface, number>;
/** Turns a second of a machine that stands ready. */
const readySpeed = 70;
/** kW/K of the air that seeps in and out. */
const seeps = (losses.airings * volume * airHolds) / 3600;
export const roomLoss =
  seeps + names.reduce((sum, name) => sum + (surfaces[name].area * surfaces[name].leads) / 1000, 0);

/**
 * W/(m²·K) between a surface and the room's air by the air's own rising: Min and others, ASHRAE Trans. 62, 337 (1956),
 * as the ASHRAE handbook's chapter on panel heating gives them. Air lies still under a warm ceiling and on a cold floor.
 */
export function convects(surface: Surface, warmer: number) {
  const by = Math.abs(warmer);
  return surface === 'floor' || surface === 'ceiling'
    ? warmer > 0 === (surface === 'floor')
      ? 2.13 * by ** 0.31
      : 0.87 * by ** 0.25
    : 1.78 * by ** 0.32;
}

export const machineKinds = ['floor', 'unit'] as const;
export type MachineKind = (typeof machineKinds)[number];
export type RoomWeather = Readonly<{
  /** Which machine runs, if any. */
  runs?: MachineKind;
  heating: boolean;
  outside: number;
  /** As the person is to feel it: half the air, half the surfaces. */
  wanted: number;
  /** kW of sun through the window, half of which falls on the floor: set. */
  sun: number;
  /** g of water in a kg of the room's air. */
  moisture: number;
}>;
/** What the air tells the machines and the surfaces: on the graphics chip a few frames late (runtime/room-air.ts). */
export type AirNews = Readonly<{
  /** °C of the air, along each surface, and where the wall unit draws it in. */
  mean: number;
  beside: Readonly<Record<Surface, number>>;
  intake: number;
  /** Round the body and at ankles and heads, °C and m/s. */
  body: number;
  speed: number;
  ankles: number;
  seated: number;
  head: number;
}>;
/** What the machines and the surfaces do to the air until they are asked again. */
export type AirOrders = Readonly<{
  /** °C of each surface, and W/(m²·K) between it and the air. */
  surface: Readonly<Record<Surface, number>>;
  h: Readonly<Record<Surface, number>>;
  outside: number;
  heating: boolean;
  /** The wall unit's fan from 0 to 1, and the kelvin that it adds to the air it draws. */
  turns: number;
  warms: number;
}>;
export type Machines = {
  surface: Record<Surface, number>;
  screed: number;
  water: number;
  machine: Record<MachineKind, HeatPump>;
  asked: number;
  /**
   * kW as they are now: what a machine gives to the water or the air, uses, takes from the air outdoors (negative: gives
   * to it), and what the room loses; g of water a second that the coil takes, and the kW of its vapour.
   */
  flows: {
    machine: number;
    electric: number;
    outdoors: number;
    toFloor: number;
    lost: number;
    dries: number;
    moist: number;
    /** What the propane brings to the indoor coil or takes there: its metal keeps the rest, or gives it back. */
    brings: number;
  };
  /** kJ since the start: from the machine and the sun, lost, and used from the socket. */
  sums: { came: number; lost: number; electric: number; heat: number };
  reading?: HeatPumpReading;
  /** How many times less heat than real ones the solids and the water store. */
  readonly faster: number;
};
export type MachineRoom = Machines & { air: RoomAir };

export function createMachines(
  celsius: number,
  { outside, heating }: Pick<RoomWeather, 'outside' | 'heating'>,
  faster = 60,
): Machines {
  // Ready to go, as if it had just run: from cold a machine takes half a minute to give any heat.
  const machine = (kind: MachineKind) => {
    const pump = fillWarmCoil(restingHeatPump(outside, celsius, undefined, undefined, heating)),
      water = kind === 'floor';
    stepHeatPump(
      pump,
      {
        outdoor: { temperature: outside, flow: 1, medium: 'air' },
        indoor: {
          temperature: celsius,
          flow: (water ? machineRoom.water : unit.flow * airHolds) / size,
          medium: water ? 'water' : 'air',
        },
        heating,
        speed: readySpeed,
      },
      60,
    );
    return pump;
  };
  return {
    surface: Object.fromEntries(names.map((name) => [name, celsius])) as Record<Surface, number>,
    screed: celsius,
    water: celsius,
    machine: { floor: machine('floor'), unit: machine('unit') },
    asked: readySpeed,
    flows: { machine: 0, electric: 0, outdoors: 0, toFloor: 0, lost: 0, dries: 0, moist: 0, brings: 0 },
    sums: { came: 0, lost: 0, electric: 0, heat: 0 },
    faster,
  };
}
export const createMachineRoom = (
  celsius: number,
  weather: Pick<RoomWeather, 'outside' | 'heating'>,
  { nx = 73, faster = 60 } = {},
): MachineRoom => ({
  ...createMachines(celsius, weather, faster),
  air: stillAir(width, height, nx, celsius),
});

/**
 * The room as it is some hours after both machines stopped: its heavy inner parts are as warm as `starts` says, and the
 * other surfaces and the air follow them and the weather. Cold air falls from the window.
 */
export function settledRoom(weather: RoomWeather): MachineRoom {
  const inner = machineRoom.starts[weather.heating ? 'winter' : 'summer'],
    surface = Object.fromEntries(names.map((name) => [name, inner])) as Record<Surface, number>;
  let celsius: number = inner;
  for (let k = 0; k < 300; k++) {
    const shine = shineOf(surface);
    let [gets, by] = [1000 * seeps * weather.outside, 1000 * seeps];
    for (const name of names) {
      const { area: metres2, leads } = surfaces[name],
        h = convects(name, surface[name] - celsius) + 0.1,
        sees = shines[name] / metres2;
      if (leads) {
        surface[name] +=
          0.5 * ((h * celsius + sees * shine + leads * weather.outside) / (h + sees + leads) - surface[name]);
      }
      gets += h * metres2 * surface[name];
      by += h * metres2;
    }
    celsius += 0.5 * (gets / by - celsius);
  }
  const room = createMachineRoom(celsius, weather, { nx: 24 });
  Object.assign(room.surface, surface);
  room.screed = room.water = inner;
  // The air takes minutes to find its way, in which the walls stay as they are. In cells this large it may take long steps.
  const step = 4 * machineSlice;
  for (let k = 0; k < 120 / step; k++) {
    const orders = stepMachines(room, { ...weather, runs: undefined }, airNews(room.air), step);
    Object.assign(room.surface, surface);
    room.screed = room.water = inner;
    stepAir(room.air, orders, step);
  }
  Object.assign(room, { sums: { came: 0, lost: 0, electric: 0, heat: 0 } });
  return room;
}

const meanOf = (values: Float32Array) => values.reduce((sum, value) => sum + value, 0) / values.length;
/** The mean of the surfaces as each shines on the others. */
const shineOf = (surface: Record<Surface, number>) => {
  const [heat, all] = names.reduce(
    ([sum, by], name) => [sum + shines[name] * surface[name], by + shines[name]],
    [0, 0],
  );
  return heat / all;
};
/** °C at which the air's vapour starts to settle. */
export function dewPoint(moisture: number) {
  let [low, high] = [-30, 40];
  for (let k = 0; k < 30; k++) {
    const middle = (low + high) / 2;
    [low, high] = saturation(middle) < moisture ? [middle, high] : [low, middle];
  }
  return low;
}
/** The coldest water that may go through the floor. */
export const coldestWater = ({ moisture }: Pick<RoomWeather, 'moisture'>) =>
  Math.max(machineRoom.coldestWater, dewPoint(moisture) + machineRoom.aboveDew);

const rowOf = (y: number, { cell, ny }: Pick<RoomAir, 'cell' | 'ny'>) =>
  clamp(Math.floor(y / cell), 0, ny - 1);
/** Where each reading is taken, as cells from the left and from the floor, the last ones not among them. */
export function airPlaces(grid: Pick<RoomAir, 'nx' | 'ny' | 'cell'>) {
  const { cell, nx } = grid,
    beside = [
      Math.floor((person.at - person.half) / cell),
      Math.ceil((person.at + person.half) / cell),
    ] as const,
    rows = (low: number, high: number) => [rowOf(low, grid), rowOf(high, grid) + 1] as const,
    at = (y: number) => [...beside, ...rows(y - 0.05, y + 0.05)] as const,
    [sill, top] = machineRoom.window.map((y) => rowOf(y, grid)),
    reach = Math.ceil(unit.reach / cell);
  return {
    body: [...beside, ...rows(person.ankles, person.head)] as const,
    ankles: at(person.ankles),
    seated: at(person.seated),
    head: at(person.head),
    intake: [0, reach, rowOf(unit.to, grid), rowOf(unit.to, grid) + 1] as const,
    /** The cell that the wall unit blows into, and the rows of the glass. */
    blows: [reach, rowOf(unit.from, grid)] as const,
    glass: [sill, top] as const,
    right: nx - 1,
  };
}
export function airNews(air: RoomAir): AirNews {
  const { nx, ny, celsius, across, up } = air,
    places = airPlaces(air),
    over = ([left, right, low, high]: readonly [number, number, number, number]) => {
      let [warm, speed] = [0, 0];
      for (let y = low; y < high; y++) {
        for (let x = left; x < right; x++) {
          const n = y * nx + x,
            face = y * (nx + 1) + x;
          warm += celsius[n];
          speed += Math.hypot(0.5 * (across[face] + across[face + 1]), 0.5 * (up[n] + up[n + nx]));
        }
      }
      const count = (right - left) * (high - low);
      return { celsius: warm / count, speed: speed / count };
    },
    [sill, top] = places.glass,
    column = over([nx - 1, nx, 0, ny]).celsius,
    glass = over([nx - 1, nx, sill, top]).celsius,
    mean = meanOf(celsius),
    body = over(places.body);
  return {
    mean,
    beside: {
      floor: over([0, nx, 0, 1]).celsius,
      ceiling: over([0, nx, ny - 1, ny]).celsius,
      left: over([0, 1, 0, ny]).celsius,
      right: (column * ny - glass * (top - sill)) / (ny - top + sill),
      glass,
      sides: mean,
    },
    intake: over(places.intake).celsius,
    body: body.celsius,
    speed: body.speed,
    ankles: over(places.ankles).celsius,
    seated: over(places.seated).celsius,
    head: over(places.head).celsius,
  };
}
/** What the person feels: half the air round the body, half what shines on it. */
export const felt = ({ surface }: Pick<Machines, 'surface'>, { body }: Pick<AirNews, 'body'>) =>
  (body + shineOf(surface)) / 2;
export function feltBy(room: Pick<MachineRoom, 'air' | 'surface'>) {
  const news = airNews(room.air);
  return { ...news, air: news.body, felt: felt(room, news) };
}
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));

/** Seconds in a slice: fine enough for the air. */
export const machineSlice = 0.05;
export function stepMachineRoom(room: MachineRoom, weather: RoomWeather, seconds: number): void {
  const slices = Math.ceil(seconds / machineSlice - 1e-9);
  for (let k = 0; k < slices; k++) {
    stepAir(room.air, stepMachines(room, weather, airNews(room.air), seconds / slices), seconds / slices);
  }
}

/** °C of the floor's water on its way in and back. A valve mixes water that comes back into what is too cold for the floor. */
export function floorWater(
  { water, screed }: Pick<Machines, 'water' | 'screed'>,
  weather: Pick<RoomWeather, 'heating' | 'moisture'>,
) {
  const by = area / floor.toScreed / 1000 / machineRoom.water / 2,
    mean = weather.heating ? water : Math.max(water, (coldestWater(weather) + by * screed) / (1 + by));
  return { supply: mean + by * (mean - screed), back: mean - by * (mean - screed), mean };
}

/** Machines, water, floor and surfaces for a moment, from what the air tells. */
export function stepMachines(room: Machines, weather: RoomWeather, news: AirNews, dt: number): AirOrders {
  const { surface, faster } = room,
    { runs, heating, outside, sun, wanted } = weather,
    /** W that each surface gets. */
    gets = Object.fromEntries(names.map((name) => [name, 0])) as Record<Surface, number>,
    sign = heating ? 1 : -1,
    flows = { machine: 0, electric: 0, outdoors: 0, toFloor: 0, lost: 0, dries: 0, moist: 0, brings: 0 },
    pipes = floorWater(room, weather);
  flows.toFloor = (area * (pipes.mean - room.screed)) / floor.toScreed / 1000;
  if (runs !== 'floor' && !heating) {
    // Without its pump the water stands and takes the floor's warmth, no more.
    flows.toFloor = (area * (room.water - room.screed)) / floor.toScreed / 1000;
  }
  room.reading = undefined;
  let turns = 0,
    warms = 0;
  if (runs) {
    const onWater = runs === 'floor',
      back = onWater ? room.water - flows.toFloor / machineRoom.water / 2 : news.intake,
      pump = room.machine[runs],
      coil = pump.indoor.wall.reduce((sum, celsius) => sum + celsius, 0) / pump.indoor.wall.length;
    // Fan and water pump wait until the coil has something to give, as a real unit's do.
    turns = clamp((sign * (coil - back)) / 12, 0.05, 1);
    const flow = turns * unit.flow,
      carries = onWater ? turns * machineRoom.water : flow * airHolds,
      // A coil below the dew point takes vapour as well, as if more air passed it.
      dries =
        onWater || heating
          ? 0
          : ((flow * airHolds) / airHeat) *
            Math.max(0, weather.moisture - saturation(coil)) *
            clamp((news.intake - pump.indoor.wall[0]) / 10, 0, 1) *
            0.8,
      sensible = Math.max(0.05, carries * (news.intake - coil)),
      wetter = 1 + (dries * vapourHeat) / sensible,
      inputs: HeatPumpInputs = {
        outdoor: { temperature: outside, flow: 1, medium: 'air' },
        indoor: {
          temperature: back,
          flow: (carries * wetter) / size,
          medium: onWater ? 'water' : 'air',
        },
        heating,
        speed: room.asked < 4 ? 0 : room.asked,
      };
    stepHeatPump(pump, inputs, dt);
    const now = readHeatPump(pump, inputs);
    room.reading = now;
    const gives = (now.leaving.indoor - back) * carries * wetter,
      electric = size * now.electric;
    // Enough for the weather and to bring the person nearer to what is wanted, within what the floor may be.
    const needs =
        sign * (roomLoss * (wanted - outside) - sun) +
        sign * (onWater ? 0.6 : 1) * (wanted - felt(room, news)),
      [least, most] = machineRoom.floorWithin,
      floorMay = heating ? 1.5 * (most - surface.floor) + 1.5 : 1.5 * (surface.floor - least) + 1.5,
      // The floor's own share, and what brings the water of the tank to the coldest that the floor may get.
      waterMay = heating
        ? 9
        : 0.25 *
            (room.water +
              (area * (room.water - room.screed)) / floor.toScreed / 2000 / machineRoom.water -
              coldestWater(weather)) -
          flows.toFloor,
      airMay = heating ? carries * (unit.hottest - news.intake) : 9,
      wants = clamp(onWater ? Math.min(needs, floorMay, waterMay) : Math.min(needs, airMay), 0, 4.5);
    // It never asks for much more than the compressor does already, or it would overshoot.
    room.asked = clamp(
      Math.min(room.asked, pump.speed + 6) + (4 / size) * clamp(wants - sign * gives, -2, 2) * dt,
      wants > 0.15 ? 5 : 0,
      90,
    );
    flows.electric = electric;
    flows.brings =
      size * now.compressorFlow * ((heating ? now.discharge.enthalpy : now.suction) - now.beforeValve) * sign;
    flows.outdoors = size * (heating ? now.heatIn : -now.heatOut);
    room.sums.electric += electric * dt;
    room.sums.heat += sign * gives * dt;
    if (onWater) {
      room.water += (gives * faster * dt) / machineRoom.waterHolds;
      turns = 0;
    } else {
      warms = gives / wetter / carries;
      flows.dries = dries;
      flows.moist = gives - gives / wetter;
    }
    flows.machine = onWater ? gives : gives / wetter;
  }

  // Water to screed to tile.
  const toTile = (area * (room.screed - surface.floor)) / floor.toTile;
  room.water -= (flows.toFloor * faster * dt) / machineRoom.waterHolds;
  room.screed += ((1000 * flows.toFloor - toTile) * faster * dt) / (floor.screed * area);
  gets.floor += toTile + 500 * sun;
  gets.sides += 500 * sun;

  // The surfaces shine on each other, and give to the air beside them and outdoors; air seeps in along the window.
  const shine = shineOf(surface),
    was = { ...surface },
    h = Object.fromEntries(names.map((name) => [name, convects(name, surface[name] - news.mean)])) as Record<
      Surface,
      number
    >;
  flows.lost = seeps * (news.beside.glass - outside);
  for (const name of names) {
    const { area: metres2, leads } = surfaces[name],
      out = metres2 * leads * (surface[name] - outside);
    flows.lost += out / 1000;
    gets[name] -= h[name] * metres2 * (surface[name] - news.beside[name]);
    gets[name] -= shines[name] * (surface[name] - shine) + out;
    surface[name] +=
      (gets[name] * faster * dt) / (metres2 * (name === 'floor' ? floor.tile : machineRoom.walls));
  }
  room.flows = flows;
  room.sums.came += (flows.machine + sun) * dt;
  room.sums.lost += flows.lost * dt;
  return { surface: was, h, outside, heating, turns, warms };
}

/** Per kelvin a second in a cell of the section: what a W/(m²·K) of a wall beside it does, and of those before and behind it. */
export const airWarms = ({ cell }: Pick<RoomAir, 'cell'>) => ({
  wall: 1 / 1000 / airHolds / cell,
  sides: 2 / 1000 / airHolds / depth,
  /** Of the air that seeps in along so many rows of glass. */
  seeps: seeps / airHolds / cell ** 2 / depth,
});
/** Which way the wall unit blows, in m/s, and the m² of the section that it moves a second. */
export function blowing({ turns, heating }: Pick<AirOrders, 'turns' | 'heating'>) {
  const angle = ((heating ? unit.warm : unit.cold) * Math.PI) / 180;
  return {
    flow: (turns * unit.flow) / depth,
    across: turns * unit.speed * Math.cos(angle),
    up: -turns * unit.speed * Math.sin(angle),
  };
}

/** The air for a slice, as fields/room-air.wgsl does it on the graphics chip. */
export function stepAir(air: RoomAir, orders: AirOrders, dt: number): void {
  const { nx, ny } = air,
    { surface, h, outside, turns, warms } = orders,
    { glass, intake, blows } = airPlaces(air),
    rate = airWarms(air),
    now = air.celsius.slice(),
    warm = (n: number, name: Surface, by: number) =>
      (air.celsius[n] += dt * by * h[name] * (surface[name] - now[n]));
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const n = y * nx + x;
      warm(n, 'sides', rate.sides);
      if (y === 0) {
        warm(n, 'floor', rate.wall);
      }
      if (y === ny - 1) {
        warm(n, 'ceiling', rate.wall);
      }
      if (x === 0) {
        warm(n, 'left', rate.wall);
      }
      if (x === nx - 1) {
        const isGlass = y >= glass[0] && y < glass[1];
        warm(n, isGlass ? 'glass' : 'right', rate.wall);
        if (isGlass) {
          air.celsius[n] -= ((dt * rate.seeps) / (glass[1] - glass[0])) * (now[n] - outside);
        }
      }
    }
  }
  if (!turns) {
    stepRoomAir(air, dt);
    return;
  }
  // The wall unit draws the air in on top and blows it out below.
  const { flow, across, up } = blowing(orders),
    [first, last, row] = intake,
    drawn = Array.from({ length: last - first }, (_, k) => row * nx + first + k);
  stepRoomAir(
    air,
    dt,
    [
      {
        cell: blows[1] * nx + blows[0],
        flow,
        celsius: drawn.reduce((sum, n) => sum + now[n], 0) / drawn.length + warms,
        across,
        up,
      },
    ],
    drawn.map((n) => ({ cell: n, flow: flow / drawn.length })),
  );
}

/** kJ in the air, the solids and the water, above 0 °C, as the scene counts them. */
export function heatIn({ air, surface, screed, water, faster }: MachineRoom) {
  const solids =
    names.reduce(
      (sum, name) =>
        sum + surfaces[name].area * (name === 'floor' ? floor.tile : machineRoom.walls) * surface[name],
      area * floor.screed * screed,
    ) / 1000;
  return (
    meanOf(air.celsius) * air.nx * air.ny * airHolds * air.cell ** 2 * depth +
    (solids + machineRoom.waterHolds * water) / faster
  );
}
