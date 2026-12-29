import { pistonAt } from './engine-crank';

/** What an engine of pipes, chambers and pistons is put together from (fields/steam-line.wgsl): a pipe is a row of slices of one width; its far end may be a piston. A pipe of one slice is a chamber. */
export type SteamPipe = Readonly<{
  /** m, and m². A pipe with a piston is so long at most. */
  long: number;
  area: number;
  /** Slices when it is that long. */
  slices: number;
  /** How far away the piston starts. */
  piston?: number;
}>;
/** Gas that no flow changes: a boiler, the air. kg/m³ and Pa. */
export type SteamReservoir = Readonly<{ density: number; pressure: number }>;
/** The near end of a pipe (0), its far end (1), or a hole in its side at this part of its length. */
export type SteamPlace = Readonly<{ pipe: number; at: number }>;
export type SteamOpening = Readonly<{
  from: SteamPlace | SteamReservoir;
  to: SteamPlace | SteamReservoir;
  /** m² at the start, and those that gas going back finds, where they are not the same. */
  area: number;
  back?: number;
}>;
/** What an engine is put together from, before the steam is let in. */
export type LineParts = { pipes: SteamPipe[]; openings: SteamOpening[] };
/** Slices, m, m², and m that steam in it is across: that says how much metal there is. */
type Room = Readonly<{ slices: number; long: number; area: number; across: number }>;
export type LineCylinder = Readonly<{
  /** m; the part of the piston that its rod covers, and m of the connecting rod. */
  bore: number;
  stroke: number;
  rodTakes: number;
  rod: number;
  slices: number;
  /** m that port and gap at each end add to the piston's way, and m² of the port's walls. */
  neck: number;
  portWalls: number;
  /**
   * m: how far the valve goes from its middle until it opens for steam, and for the exhaust (below 0 where it is open
   * in its middle), how wide the port is and how long its edge; `rim` is all of the edges that steam slips past.
   */
  valve: Readonly<{ lap: number; exhaust: number; port: number; face: number; rim: number }>;
  /** The relief valve at each end: bar at which it starts to lift, and m² once a twentieth more lifts it all the way. */
  relief: Readonly<{ bar: number; area: number }>;
  /** Where the steam waits, and where it goes when it is spent. */
  chest: Room;
  under: Room;
}>;
const add = <T>(list: T[], item: T) => list.push(item) - 1;
export const addPipe = (pipes: SteamPipe[], { slices, long, area }: Omit<Room, 'across'>) =>
  add(pipes, { slices, long, area });
export const wallsOf = ({ long, area, across }: Omit<Room, 'slices'>) => (4 * area * long) / across;

/**
 * A cylinder with its valve, chest and ports, laid into the lists of an engine. Its first side is the one away from the crank.
 * Returns where its steam goes in, where it comes out, and its places in those lists.
 */
export function layCylinder(
  { pipes, openings }: LineParts,
  its: LineCylinder,
  angle: number,
  air: SteamReservoir,
) {
  const { bore, stroke, rodTakes, rod, neck } = its,
    area = (Math.PI * bore ** 2) / 4,
    faces = [area, area * (1 - rodTakes)],
    crank = { radius: stroke / 2, rod },
    standsAt = (at: number) => {
      const goes = pistonAt(crank, at);
      return [neck + goes, neck + stroke - goes];
    },
    most = neck + stroke,
    rooms = standsAt(angle).map((piston, side) =>
      add(pipes, { long: most, area: faces[side], slices: its.slices, piston }),
    ),
    chest = addPipe(pipes, its.chest),
    under = addPipe(pipes, its.under),
    opens = {
      /** From the chest to each side of the piston, from there out, and into the air through the cocks. */
      steam: [0, 1].map((at) =>
        add(openings, { from: { pipe: chest, at }, to: { pipe: rooms[at], at: 0 }, area: 0 }),
      ),
      exhaust: [0, 1].map((at) =>
        add(openings, { from: { pipe: rooms[at], at: 0 }, to: { pipe: under, at }, area: 0 }),
      ),
      drains: rooms.map((pipe) => add(openings, { from: { pipe, at: 0.01 }, to: air, area: 0 })),
      reliefs: rooms.map((pipe) => add(openings, { from: { pipe, at: 0.01 }, to: air, area: 0, back: 0 })),
    };
  return {
    inlet: { pipe: chest, at: 0.5 } as SteamPlace,
    outlet: { pipe: under, at: 0.5 } as SteamPlace,
    its,
    faces,
    rooms,
    chest,
    under,
    opens,
  };
}
