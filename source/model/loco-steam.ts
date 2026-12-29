import { layCylinder, addPipe, type LineParts, type SteamReservoir } from './line-engine';
import { locoGear, type LocoUnit } from './loco-gear';
import { locoSizes } from './loco-sizes';
import { steamAt } from './steam-state';

/**
 * The steam's way through the compound engine: regulator, dry pipe, superheater, live pipe, two high pressure cylinders at the
 * rear, receiver, two low pressure ones in front, exhaust pipe, nozzle. Sizes that loco-sizes.ts has are not here.
 */
const { sizes, bored } = { sizes: locoSizes, bored: (half: number) => Math.PI * half ** 2 },
  long = (way: readonly (readonly number[])[]) =>
    way
      .slice(1)
      .reduce((sum, [x, y, z], k) => sum + Math.hypot(x - way[k][0], y - way[k][1], z - way[k][2]), 0),
  { ways, bores, stroke, steam: room } = sizes;
export const locoUnits = ['rear', 'front'] as const;
/** m that a unit's valve is ahead of its middle. */
const valve = (unit: LocoUnit, angle: number, lever: number) =>
  locoGear(unit, angle, lever).valvePin[0] - (sizes[unit].cylinder - sizes.gear.lever);
export const locoSteam = {
  /**
   * Slices of each part; of a cylinder: on each side of a piston. A page's chip has room for 252 by default. Against 1488 slices
   * work and steam of a turn are within 0.5 % in normal driving, and within 4 % in full reverse and at speed on a short lever.
   */
  slices: { dry: 7, loops: 15, live: 11, chest: 8, cylinder: 17, under: 6, receiver: 18, exhaust: 8 },
  /**
   * The intercepting and reducing valve in the saddle (American Mallets' usual one): live steam goes to the front at two fifths
   * of the boiler's pressure over the air's until the rear's exhaust pushes the valve over; m² of the reducing one (set) and
   * the bar in which it closes.
   */
  reduces: { part: 0.4, area: 0.0065, fades: 0.4, turns: 0.75, falls: 0.2 },
} as const;

/** The lists of the whole way: pipes, openings, cylinders and valves. */
/** `angles` are those of the near crank of each unit. */
export function layLocoSteam(angles: readonly [number, number]) {
  const { slices } = locoSteam,
    parts: LineParts = { pipes: [], openings: [] },
    open = (opening: LineParts['openings'][number]) => parts.openings.push(opening) - 1,
    live: SteamReservoir = { density: 1, pressure: 1e5 },
    air: SteamReservoir = { density: 1.2, pressure: 1.013e5 },
    pipe = (
      name: 'dry' | 'loops' | 'live' | 'receiver' | 'exhaust',
      metres: number,
      area: number,
      across: number,
    ) => {
      const room = { slices: slices[name], long: metres, area, across };
      return { ...room, at: addPipe(parts.pipes, room) };
    },
    dry = pipe('dry', long(ways.dry), bored(bores.dry), 2 * bores.dry),
    loops = pipe('loops', room.loops.long, room.loops.count * bored(room.loops.bore / 2), room.loops.bore),
    // One on each side of the engine; here they are one with the room and the walls of both.
    feeds = pipe('live', long(ways.live), 2 * bored(bores.live), 2 * bores.live),
    receiver = pipe('receiver', long(ways.receiver), bored(bores.receiver), 2 * bores.receiver),
    exhaust = pipe('exhaust', long(ways.exhaust), bored(bores.exhaust), 2 * bores.exhaust),
    edge = room.edge * Math.PI * sizes.valve.bore,
    laid = locoUnits.flatMap((unit, u) =>
      [0, 1].map((side) => {
        const { bore, valve: slides } = sizes[unit],
          [far, wide] = room.under[unit];
        return layCylinder(
          parts,
          {
            bore,
            stroke,
            rodTakes: (sizes.pistonRod / bore) ** 2,
            rod: sizes.mainRod,
            slices: slices.cylinder,
            neck: room.spare * stroke,
            portWalls: room.portWalls,
            relief: { bar: room.relief[unit], area: room.relief.area },
            valve: {
              lap: slides.lap,
              exhaust: 0,
              port: slides.port,
              face: edge,
              rim: 2 * Math.PI * sizes.valve.bore,
            },
            chest: { slices: slices.chest, long: 2 * sizes.valve.chest, ...room.chest },
            under: { slices: slices.under, long: far, area: wide, across: room.under.across },
          },
          angles[u] + (side * Math.PI) / 2,
          air,
        );
      }),
    ),
    opens = {
      regulator: open({ from: live, to: { pipe: dry.at, at: 0 }, area: 0 }),
      reducer: open({
        from: { pipe: feeds.at, at: 1 },
        to: { pipe: receiver.at, at: 0.1 },
        area: 0,
        back: 0,
      }),
      /** From the high pressure cylinders into the receiver, or past it into the exhaust pipe. */
      joins: laid
        .slice(0, 2)
        .map(({ outlet }) => open({ from: outlet, to: { pipe: receiver.at, at: 0 }, area: 0 })),
      parts: laid
        .slice(0, 2)
        .map(({ outlet }) => open({ from: outlet, to: { pipe: exhaust.at, at: 0 }, area: 0 })),
      nozzle: open({ from: { pipe: exhaust.at, at: 1 }, to: air, area: bored(sizes.nozzle.radius) }),
      air: [feeds.at, receiver.at].map((to) =>
        open({ from: air, to: { pipe: to, at: 0.9 }, area: room.air, back: 0 }),
      ),
    };
  open({ from: { pipe: dry.at, at: 1 }, to: { pipe: loops.at, at: 0 }, area: dry.area });
  open({ from: { pipe: loops.at, at: 1 }, to: { pipe: feeds.at, at: 0 }, area: loops.area });
  laid.forEach(({ inlet, outlet }, k) => {
    open({
      from: { pipe: k < 2 ? feeds.at : receiver.at, at: 1 },
      to: inlet,
      area: k < 2 ? bored(bores.live) : 0.8 * receiver.area,
    });
    if (k > 1) {
      open({ from: outlet, to: { pipe: exhaust.at, at: 0 }, area: 0.8 * exhaust.area });
    }
  });
  /** The valve's way at every angle and place of the lever, or each step would solve the gear's rods. */
  const turns = 128,
    levers = 16,
    table = locoUnits.map((unit) =>
      Float64Array.from({ length: (turns + 1) * (levers + 1) }, (_, k) =>
        valve(
          unit,
          ((k / (levers + 1)) | 0) * ((2 * Math.PI) / turns),
          (2 * (k % (levers + 1))) / levers - 1,
        ),
      ),
    ),
    valveAt = (unit: number, angle: number, lever: number) => {
      const moves = table[unit],
        a = ((angle / (2 * Math.PI)) % 1) * turns,
        x = a < 0 ? a + turns : a,
        y = Math.min(1, Math.max(-1, lever)) * 0.5 * levers + 0.5 * levers,
        i = Math.min(turns - 1, Math.floor(x)),
        j = Math.min(levers - 1, Math.floor(y)),
        at = i * (levers + 1) + j,
        q = y - j,
        near = moves[at] + q * (moves[at + 1] - moves[at]),
        next = moves[at + levers + 1] + q * (moves[at + levers + 2] - moves[at + levers + 1]);
      return near + (x - i) * (next - near);
    };
  return {
    parts,
    live,
    air,
    /** What it is all full of at the start. */
    fill: { density: steamAt(1.013e5, 150), pressure: 1.013e5 } as SteamReservoir,
    laid,
    opens,
    pipes: { dry: dry.at, loops: loops.at, live: feeds.at, receiver: receiver.at, exhaust: exhaust.at },
    /** The iron is warm from standing under steam: cylinders, chests and ways out of each unit, and the pipes. */
    warmths: [
      [175, 200, 140],
      [135, 145, 105],
    ] as const,
    linings: [
      { room: dry, celsius: 199 },
      { room: loops, celsius: 290, thin: true },
      { room: feeds, celsius: 250 },
      { room: receiver, celsius: 150 },
      { room: exhaust, celsius: 105 },
    ] as { room: typeof dry; celsius: number; thin?: boolean }[],
    valves: { turns, levers, table },
    valveAt,
    areas: { joins: 0.8 * receiver.area, parts: 0.6 * exhaust.area },
  };
}
