import { expect, test } from 'vite-plus/test';

import { hotBulbGrid, hotBulbWalls, layHotBulb } from '../model/hot-bulb-parts';
import { boostTank, layBoost } from '../model/petrol-boost-parts';
import { gapOf } from '../model/petrol-engine';
import { by, engineShapes, headGrids, layPetrol, of, petrolWalls } from '../model/petrol-parts';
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
  boosted = { ...small.petrol, boosted: true },
  tank = boostTank(boosted),
  gap = gapOf(boosted.machine.begins.compression, boosted.machine),
  head = (shape: typeof boosted) => ({
    bodies: layPetrol(shape),
    group: by.head,
    grid: headGrids[shape.gear === 'overhead' ? 'overhead' : 'pushrods'],
    walls: (x: number, y: number) => petrolWalls(shape, x, y),
    unit: shape.unit,
    rim: 0,
  }),
  engines = {
    'the small engine': head(small.petrol),
    'the one with a carburettor': head(small.carburettor),
    'the diesel': head(small.diesel),
    'the big engine': head(big.petrol),
    'a boosted engine': head(boosted),
    'the two-stroke': { bodies: layHotBulb(big.bulb), group: by.fixed, grid: hotBulbGrid, walls: hotBulbWalls, unit: 1, rim: 0 }, // prettier-ignore
    // (Its rotor covers the still gear in the middle.)
    'the Wankel': { bodies: layWankel(small.wankel), group: by.fixed, grid: wankelGrid, walls: (x: number, y: number) => (Math.hypot(x, y) < 0.45 ? 1 : wankelWalls(x, y)), unit: 1, rim: 0 }, // prettier-ignore
    'the boost’s tank': { bodies: layBoost(boosted, 'turbo', gap), group: by.fixed, grid: tank.grid, walls: tank.walls, unit: boosted.unit, rim: boosted.top + (10 * gap) / boosted.unit }, // prettier-ignore
  };

test.each(Object.entries(engines))('in %s the gas has no room where metal is drawn in the cut', (_, one) => {
  const { bodies, group, grid, walls, unit, rim } = one,
    metal = sawn(bodies, group),
    met: string[] = [];
  let all = 0;
  for (let j = 2; j < grid.size[1]; j += 4) {
    for (let i = 2; i < grid.size[0]; i += 4) {
      const x = grid.low[0] + i * grid.cell,
        y = grid.low[1] + j * grid.cell;
      if (walls(x, y) < -1.5 * grid.cell) {
        all++;
        if (metal(unit * x, unit * (y + rim))) {
          met.push(`${x.toFixed(2)} ${y.toFixed(2)}`);
        }
      }
    }
  }
  expect(all).toBeGreaterThan(900);
  // The valves' seats, the throttle's shaft and the flaps' bars stand in it, which the flow has as moving metal.
  expect(met.length / all, met.join(', ')).toBeLessThan(0.015);
});
