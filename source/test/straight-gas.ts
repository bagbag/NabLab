import { heatTank, litre } from '../model/heat-pump-scene';
import type { CoilPool } from '../runtime/coil-pool';
import type { CompressorGas, GasOrder } from '../runtime/compressor-gas';
import { gasPlaces, openPort, valveRoom } from '../runtime/compressor-metal';
import type { HeatTank } from '../runtime/heat-tank';

/** Stands in for the gas on the graphics chip: what comes into the compressor leaves it in the same order, as fast as the machine asks. */
export function straightGas(): CompressorGas {
  let queue: { slot: number; carries: number }[] = [],
    left: { slot: number; x: number; y: number }[] = [],
    due = 0,
    usual = 1,
    marked = -1,
    port = 0;
  return {
    picture: { grains: {} as GPUBuffer, room: {} as GPUBuffer, count: 0 },
    fill(_, all) {
      queue = all.map(({ carries }, slot) => ({ slot, carries })).filter(({ carries }) => carries);
      left = [];
      usual = queue.length;
    },
    enter: (slot, _, __, ___, carries) => void queue.push({ slot, carries }),
    join: (slot, _, __, carries) => void queue.push({ slot, carries }),
    free: () => undefined,
    run({ leaves, marked: now, cup }: GasOrder, seconds) {
      marked = now;
      port = openPort(cup);
      // The emptier it is, the slower they leave.
      for (
        due += leaves * seconds * Math.min(1.35, (queue.length / usual) ** 2);
        queue.length && due >= queue[0].carries;
      ) {
        const { slot, carries } = queue.shift()!;
        due -= carries;
        left.push({ slot, x: port, y: valveRoom.ends });
      }
    },
    news() {
      const told = left;
      left = [];
      const drop = { x: 0, y: 0, squeezed: 0.5, place: 1 };
      return {
        ago: 0,
        left: told,
        turn: 0,
        ways: Array<number>(gasPlaces.all).fill(0.5),
        holds: Array<number>(gasPlaces.all).fill(100),
        drop: queue.some(({ slot }) => slot === marked) ? drop : undefined,
      };
    },
    inspect() {
      throw Error('It has no buffers');
    },
    dispose: () => undefined,
  };
}

/** Stands in for the pool in the cold coil. */
export const noPool = (): CoilPool => ({
  picture: { buffer: {} as GPUBuffer, offset: 0, lower: true, share: 1 },
  fill: () => undefined,
  run: () => undefined,
  inspect() {
    throw Error('It has no buffers');
  },
  dispose: () => undefined,
});

/** Stands in for the tank's water: stirred, so all of it is as warm. */
export function stirredTank(): HeatTank {
  let celsius: number = heatTank.start,
    taken = 0;
  return {
    picture: { water: {} as GPUBuffer, told: {} as GPUBuffer },
    fill() {
      celsius = heatTank.start;
      taken = 0;
    },
    run({ heat, draws }, seconds) {
      const lost = draws * litre * (celsius - heatTank.cold) * seconds * heatTank.faster;
      taken += lost;
      celsius += (heat * seconds * heatTank.faster - lost) / (60 * litre * heatTank.litres);
    },
    news: () => ({
      rows: new Float32Array(heatTank.cells[1]).fill(celsius),
      drawn: celsius,
      tapped: celsius,
      taken,
      gap: 0,
    }),
    inspect() {
      throw Error('It has no buffers');
    },
    dispose: () => undefined,
  };
}
