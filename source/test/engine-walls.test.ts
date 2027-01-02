import { expect, test } from 'vite-plus/test';

import { turboStart } from '../model/engine-machine';
import { exhaustStart, type ExhaustShape } from '../model/exhaust-line';
import { hotBulbGrid, hotBulbWalls, layHotBulb } from '../model/hot-bulb-parts';
import { boostGas, layBoost } from '../model/petrol-boost-parts';
import { gapOf } from '../model/petrol-engine';
import {
  by,
  engineShapes,
  headGrids,
  layPetrol,
  of,
  petrolWalls,
  withExhaust,
  withTurbo,
} from '../model/petrol-parts';
import { cornerBytes, type createSolids } from '../model/solid-shapes';
import { layWankel, wankelGrid, wankelWalls } from '../model/wankel-parts';

type SolidBodies = ReturnType<ReturnType<typeof createSolids>['done']>;
type Spot = readonly [number, number];
/** Whether a place in the cut is on a sawn face of the still metal. */
function sawn({ corners, indices }: SolidBodies, own: number) {
  const data = new DataView(corners.buffer, corners.byteOffset),
    spot = (k: number) => {
      const at = k * cornerBytes;
      return [0, 4, 8].map((n) => data.getFloat32(at + n, true)) as [number, number, number];
    },
    faces: { three: readonly Spot[]; z: number; gas: boolean }[] = [];
  for (let k = 0; k < indices.length; k += 3) {
    const three = [0, 1, 2].map((n) => indices[k + n]!),
      spots = three.map(spot),
      word = data.getUint32(three[0]! * cornerBytes + cornerBytes - 4, true),
      z = spots[0]![2];
    if (
      ((word >> 8) & 255) === own &&
      Math.abs(z) < 0.02 &&
      spots.every((one) => Math.abs(one[2] - z) < 1e-4)
    ) {
      faces.push({ three: spots.map(([x, y]) => [x, y] as const), z, gas: (word & 255) === of.inside });
    }
  }
  return (x: number, y: number) => {
    const met = faces.filter(({ three: [a, b, c] }) => {
      const sides = [[a, b], [b, c], [c, a]].map(([p, q]) => (q![0] - p![0]) * (y - p![1]) - (q![1] - p![1]) * (x - p![0])); // prettier-ignore
      return sides.every((v) => v > 0) || sides.every((v) => v < 0);
    });
    return met.length > 0 && !met.reduce((top, one) => (one.z > top.z ? one : top)).gas;
  };
}

const { small, big } = engineShapes,
  head = (shape: typeof small.petrol) => ({
    bodies: [{ laid: layPetrol(shape), group: by.head, unit: shape.unit, rim: 0 }],
    grid: headGrids[shape.gear === 'overhead' ? 'overhead' : 'pushrods'],
    walls: (x: number, y: number) => petrolWalls(shape, x, y),
  }),
  /** A boosted engine: its head, and beside it what boosts it, which has the world's own measures. */
  boosted = (of_: typeof small.petrol, boost: 'turbo' | 'belt') => {
    const shape = { ...of_, boost },
      { unit, machine } = shape,
      gap = gapOf(machine.begins.compression, machine),
      laid = layBoost(shape, boost, gap);
    return {
      ...boostGas(shape),
      bodies: [...head(shape).bodies, { laid, group: by.fixed, unit, rim: shape.top + (10 * gap) / unit }],
    };
  },
  alone = (...all: SolidBodies[]) => all.map((laid) => ({ laid, group: by.fixed, unit: 1, rim: 0 })),
  rotor = { ...small.wankel, boost: 'turbo' as const },
  /** (The Wankel's rotor covers the still gear in the middle.) */
  bored = (walls: (x: number, y: number) => number) => (x: number, y: number) =>
    Math.hypot(x, y) < 0.45 ? 1 : walls(x, y),
  widest = { width: 1.3, size: 2 },
  piped = (shape: typeof small.petrol, chosen: Partial<ExhaustShape>) =>
    withExhaust(shape, { ...exhaustStart, ...chosen }) as typeof small.petrol,
  /** The largest wheels in the widest housing with all that one can fit, and the smallest in the tightest. */
  tuned = (shape: unknown, wheels: number) =>
    withTurbo(shape as typeof small.petrol, { ...turboStart, wheels, nozzle: wheels > 1 ? 1.6 : 0.6, liftOff: 'back', gatePipe: true }) as typeof small.petrol, // prettier-ignore
  wankelOf = (shape: typeof rotor) => ({ bodies: alone(layWankel(shape), layBoost(shape, 'turbo', 0)), grid: boostGas(shape).grid, walls: bored(boostGas(shape).walls) }), // prettier-ignore
  engines = {
    'the small engine': head(small.petrol),
    'the one with a carburettor': head(small.carburettor),
    'the diesel': head(small.diesel),
    'the big engine': head(big.petrol),
    'the small engine with its turbo': boosted(small.petrol, 'turbo'),
    'the small engine with its blower': boosted(small.petrol, 'belt'),
    'the big engine with its turbo': boosted(big.petrol, 'turbo'),
    'the big engine with its blower': boosted(big.petrol, 'belt'),
    'the two-stroke': { bodies: alone(layHotBulb(big.bulb)), grid: hotBulbGrid, walls: hotBulbWalls },
    'the Wankel': { bodies: alone(layWankel(small.wankel)), grid: wankelGrid, walls: bored(wankelWalls) },
    'the Wankel with its turbo': wankelOf(rotor),
    'the small engine, its pipe wide': head(piped(small.petrol, widest)),
    'the two-stroke, its pipe wide': { bodies: alone(layHotBulb(piped(big.bulb as typeof small.petrol, widest))), grid: hotBulbGrid, walls: (x: number, y: number) => hotBulbWalls(x, y, widest.width) }, // prettier-ignore
    'the Wankel, its pipe wide': { bodies: alone(layWankel(piped(small.wankel as typeof small.petrol, widest))), grid: wankelGrid, walls: bored((x, y) => wankelWalls(x, y, false, widest.width)) }, // prettier-ignore
    'the small engine with its turbo, pipe and silencer wide': boosted(piped(small.petrol, widest), 'turbo'),
    'the big engine with its turbo and no silencer': boosted(piped(big.petrol, { ...widest, silencer: 'open' }), 'turbo'), // prettier-ignore
    'the Wankel with its turbo and wool': wankelOf(piped(rotor as unknown as typeof small.petrol, { ...widest, silencer: 'straight' }) as unknown as typeof rotor), // prettier-ignore
    'the small engine with the largest turbo': boosted(tuned(small.petrol, 1.6), 'turbo'),
    'the small engine with the smallest turbo': boosted(tuned(small.petrol, 0.7), 'turbo'),
    'the big engine with the largest turbo, pipe wide': boosted(
      tuned(piped(big.petrol, widest), 1.6),
      'turbo',
    ),
    'the big engine with the smallest turbo': boosted(tuned(big.petrol, 0.7), 'turbo'),
    'the Wankel with the largest turbo, pipe wide': wankelOf(tuned(piped(rotor as unknown as typeof small.petrol, widest), 1.6) as unknown as typeof rotor), // prettier-ignore
    'the Wankel with the smallest turbo': wankelOf(tuned(rotor, 0.7) as unknown as typeof rotor),
  };

test.each(Object.entries(engines))('in %s the gas has no room where metal is drawn in the cut', (_, one) => {
  const { bodies, grid, walls } = one,
    metals = bodies.map(({ laid, group, unit, rim }) => {
      const at = sawn(laid, group);
      return (x: number, y: number) => at(unit * x, unit * (y + rim));
    }),
    met: string[] = [];
  let all = 0;
  for (let j = 2; j < grid.size[1]; j += 4) {
    for (let i = 2; i < grid.size[0]; i += 4) {
      const x = grid.low[0] + i * grid.cell,
        y = grid.low[1] + j * grid.cell;
      if (walls(x, y) < -1.5 * grid.cell) {
        all++;
        if (metals.some((metal) => metal(x, y))) {
          met.push(`${x.toFixed(2)} ${y.toFixed(2)}`);
        }
      }
    }
  }
  expect(all).toBeGreaterThan(900);
  // The valves' seats, the throttle's shaft and the flaps' bars stand in it, which the flow has as moving metal.
  expect(met.length / all, met.join(', ')).toBeLessThan(0.015);
});
