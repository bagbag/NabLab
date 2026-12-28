import { heatPumpMachine, readHeatPump, type HeatPump, type HeatPumpReading } from '../model/heat-pump';
import { cutaways, type Cutaway, type CutawayPoint } from '../model/machine-cutaway';
import { machineKinds, type MachineKind } from '../model/two-machines';

/** Places in a coil with its two pipes, and those of the whole loop: outdoors, indoors, to the compressor and from it. */
const places = heatPumpMachine.cells + 2,
  starts = { outdoor: 0, indoor: places, suction: 2 * places, discharge: 2 * places + 1 } as const,
  whole = 2 * places + 2;
type Way = keyof typeof starts;
export const loopOf = {
  /** Parcels of propane in each machine, all of one mass. */
  parcels: 420,
  places: whole,
  /**
   * So many times slower than real the propane runs in the picture; the faster, the more it is held back, below so many
   * metres a second.
   */
  slower: 5,
  fastest: 1.6,
} as const;
const wayOf = (c: number): Way =>
    c < places ? 'outdoor' : c < 2 * places ? 'indoor' : c < 2 * places + 1 ? 'suction' : 'discharge',
  /** The piece of a way that holds a place. */
  pieceOf = (points: readonly CutawayPoint[], at: number) => {
    let k = 1;
    while (k < points.length - 1 && points[k][2] < at) {
      k++;
    }
    return [points[k - 1], points[k]] as const;
  };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Every piece of pipe of a machine: both ends, then half its width and the loop's places at both. */
export function pieces(kind: MachineKind) {
  const own = cutaways[kind],
    coiled = (c: number) => c > 1 && c < places - 1;
  // The pipe from the compressor passes before the one to the outdoor coil.
  const pipes = (['outdoor', 'indoor', 'suction', 'discharge'] as const).flatMap((way) =>
    own[way].slice(1).flatMap((to, k) => {
      const from = own[way][k],
        inCoil = way !== 'suction' && way !== 'discharge' && coiled((from[2] + to[2]) / 2),
        half = !inCoil ? own.pipe[1] : way === 'outdoor' ? own.pipe[0] : 0.0055;
      // The monoblock's plates are drawn as such.
      return inCoil && way === 'indoor' && kind === 'floor'
        ? []
        : [[from[0], from[1], to[0], to[1], half, starts[way] + from[2], starts[way] + to[2]]];
    }),
  );
  // The wall unit's pipes run into the picture: the cut shows them round, and the bends that join them.
  const round =
    kind === 'unit'
      ? own.indoor
          .filter(([, , c]) => coiled(c))
          .map(([x, y, c]) => [x, y, x, y, 0.0108, places + c, places + c])
      : [];
  return [...pipes, ...round];
}

/** What one place holds: °C, the share of its room that liquid fills, kg, and places a second that it moves on. */
type Hold = { celsius: number; liquid: number; mass: number; pace: number };

/**
 * The propane of a machine as it is seen. Pressure, warmth, state and flow in every place are the model's; the parcels only
 * go with them, so that they crowd where it is liquid and hurry where it is gas.
 */
export function createLoop(kind: MachineKind, pump: HeatPump) {
  const own: Cutaway = cutaways[kind],
    at = new Float32Array(loopOf.parcels),
    /** Across the pipe, -1 to 1. */
    beside = Float32Array.from(at, (_, n) => ((n * 0.618034) % 1) * 2 - 1),
    /** °C and the share of liquid by place. */
    tells = new Float32Array(2 * whole),
    /** Where each is, how it moves in metres a second, °C, the share of liquid round it, and whether it is seen. */
    specks = new Float32Array(8 * loopOf.parcels);
  let holds: Hold[] = [];
  const look = (now: HeatPumpReading) => {
    const [outdoor, indoor] = now.heating ? [now.evaporator, now.condenser] : [now.condenser, now.evaporator],
      coil = (side: typeof outdoor, { flow }: HeatPump['outdoor']) => {
        const { compressor, valve } = side.pipes,
          { stock } = side;
        return [compressor, ...side.cells, valve].map((cell, k): Hold => {
          const mass = stock.gas[k] + stock.liquid[k];
          return {
            celsius: cell.temperature,
            liquid: Math.min(1, stock.liquid[k] / side.liquidDensity / (mass / cell.density)),
            mass,
            pace: (flow[k] + flow[k + 1]) / 2 / mass,
          };
        });
      },
      pipe = (celsius: number, density: number): Hold => {
        const mass = density * heatPumpMachine.pipes.compressor;
        return { celsius, liquid: 0, mass, pace: now.compressorFlow / mass };
      };
    holds = [
      ...coil(outdoor, pump.outdoor),
      ...coil(indoor, pump.indoor),
      pipe((now.heating ? outdoor : indoor).pipes.compressor.temperature, now.suctionDensity),
      pipe(now.discharge.temperature, now.discharge.density),
    ];
    holds.forEach(({ celsius, liquid }, k) => tells.set([celsius, liquid], 2 * k));
  };
  /** Puts a parcel in its place in the picture. */
  const put = (n: number) => {
    const way = wayOf(at[n]),
      c = at[n] - starts[way],
      [from, to] = pieceOf(own[way], c),
      t = (c - from[2]) / Math.max(1e-6, to[2] - from[2]),
      far = Math.max(1e-6, Math.hypot(to[0] - from[0], to[1] - from[1])),
      [ux, uy] = [(to[0] - from[0]) / far, (to[1] - from[1]) / far],
      hold = holds[Math.floor(at[n])],
      plates = kind === 'floor' && way === 'indoor' && c > 1 && c < places - 1,
      /** Three of the plates' gaps are the propane's. */
      off = plates
        ? 0.0377 * (Math.floor(1.5 * (beside[n] + 1)) - 1) + 0.003 * Math.sin(40 * beside[n])
        : 0.5 * own.pipe[1] * beside[n],
      metres = far / Math.max(1e-6, to[2] - from[2]),
      speed = paced(hold.pace, metres) * metres;
    specks.set(
      [
        mix(from[0], to[0], t) - off * uy,
        mix(from[1], to[1], t) + off * ux,
        ux * speed,
        uy * speed,
        hold.celsius,
        hold.liquid,
        // In the wall unit's coil they run into the picture.
        kind === 'unit' && way === 'indoor' && c > 1 && c < places - 1 ? 0 : 1,
        0,
      ],
      8 * n,
    );
  };
  const paced = (pace: number, metres: number) => {
    const slow = pace / loopOf.slower;
    return slow / (1 + (Math.abs(slow) * metres) / loopOf.fastest);
  };
  const read = (heating: boolean) => {
    const side = { temperature: 20, flow: 0, medium: 'air' } as const;
    return readHeatPump(pump, { outdoor: side, indoor: side, heating, speed: 0 });
  };
  /** As many parcels everywhere as there is propane. */
  look(read(pump.slider < 0.5));
  const all = holds.reduce((sum, { mass }) => sum + mass, 0);
  let [place, before] = [0, 0];
  for (let n = 0; n < at.length; n++) {
    const wanted = ((n + 0.5) / at.length) * all;
    while (place < whole - 1 && before + holds[place].mass < wanted) {
      before += holds[place++].mass;
    }
    at[n] = place + Math.min(0.999, (wanted - before) / holds[place].mass);
    put(n);
  }
  return {
    tells,
    specks,
    /** The place in the loop, 0 to 34, that a parcel is in. */
    placeOf: (n: number) => at[n],
    /** Moves it all on by so many seconds, by what the machine that runs has read. */
    advance(now: HeatPumpReading, seconds: number) {
      look(now);
      const hot = now.heating ? starts.indoor : starts.outdoor,
        cold = now.heating ? starts.outdoor : starts.indoor;
      for (let n = 0; n < at.length; n++) {
        const way = wayOf(at[n]),
          c = at[n] - starts[way],
          [from, to] = pieceOf(own[way], c),
          metres = Math.hypot(to[0] - from[0], to[1] - from[1]) / Math.max(1e-6, to[2] - from[2]),
          next = c + paced(holds[Math.floor(at[n])].pace, metres) * seconds;
        if (way === 'suction' || way === 'discharge') {
          at[n] = next < 1 ? starts[way] + next : way === 'suction' ? starts.discharge : hot;
        } else if (next >= places) {
          // Through the valve into the other coil.
          at[n] = starts[way === 'outdoor' ? 'indoor' : 'outdoor'] + places - 0.001;
        } else if (next < 0) {
          at[n] = starts[way] === cold ? starts.suction : hot;
        } else {
          at[n] = starts[way] + next;
        }
        put(n);
      }
    },
  };
}
export type MachineLoop = ReturnType<typeof createLoop>;
export const createLoops = (machine: Readonly<Record<MachineKind, HeatPump>>) =>
  Object.fromEntries(machineKinds.map((kind) => [kind, createLoop(kind, machine[kind])])) as Record<
    MachineKind,
    MachineLoop
  >;
