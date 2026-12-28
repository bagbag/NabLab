import {
  createHouseDamage,
  roofRows,
  type HouseAir,
  type HouseDamage,
  type RoofAir,
} from '../model/blast-house';
import { blastMetres } from '../model/gas-blast-scene';
import { gasGamma } from '../model/grid-field';
import type { AirPicture } from './air-pictures';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** Of the calm air, in kPa, and its speed of sound in m/s. */
const calm = 101.3,
  sound = 340;
/** Scene seconds after a charge while its waves still act on the house. */
export const actsSeconds = 12;
/** Cells from a wall or a roof to where its air is read, and the middles of the storeys' windows in metres. */
const off = 3,
  storeys = [1.62, 4.55] as const;

/** The nodes before the left and the right wall, by storey, then over the rows of the two slopes. */
export function houseNodes({ x, y, things, ground }: AirPicture): readonly number[] {
  const [wall, [middle, house, half, tall]] = things,
    cell = 1 / x[0],
    eaves = house - tall,
    node = (worldX: number, worldY: number) => {
      const at = ([a, b, c, n]: AirPicture['x']) =>
        Math.max(0, Math.min(n - 1, Math.round(a * worldX + b * worldY + c)));
      return at(y) * x[3] + at(x);
    };
  return [
    ...[-1, 1].flatMap((side) => {
      const face = middle + side * half,
        // A wall that stands against the house hands its push on.
        covered =
          wall[2] && side * (wall[0] - face) - wall[2] < off * cell && side * (wall[0] - face) + wall[2] > 0,
        from = covered ? wall[0] + side * wall[2] : face;
      return storeys.map((up) => node(from + side * off * cell, ground - up / blastMetres));
    }),
    ...[-1, 1].flatMap((side) =>
      Array.from({ length: roofRows }, (_, k) => {
        const up = ((k + 0.5) / roofRows) * half;
        return node(middle + side * (half - up + off * cell), eaves - up - off * cell);
      }),
    ),
  ];
}

/** Follows what the air does to the house of a blast, from every frame's pressure and wind, without holding one up. */
export function createBlastHouse(context: WebGpuContext) {
  let key = '',
    house = createHouseDamage(),
    read = 0,
    stepped = 0,
    last: Promise<void> = Promise.resolve();
  const start = (run: string) => {
    if (run !== key) {
      key = run;
      house = createHouseDamage();
      read = stepped = 0;
    }
  };
  return {
    /** What is broken in this run, whose name changes with every Restart. */
    damage(run: string): HouseDamage {
      start(run);
      return house.damage;
    },
    /** `since` is the time of `source`, in scene seconds since the Restart. */
    async follow(run: string, air: AirPicture, source: GPUBuffer, since: number, exact: boolean) {
      start(run);
      if (since > read) {
        read = since;
        const nodes = houseNodes(air),
          roofs = nodes.slice(4),
          cells = air.x[3] * air.y[3],
          real = (blastMetres * Math.sqrt((gasGamma * air.pressure) / air.density)) / sound,
          speed = sound / Math.sqrt((gasGamma * air.pressure) / air.density),
          mine = house,
          values = readWords(context, source, [
            ...nodes.map((node) => ({ word: air.words[1] + node, count: 1 })),
            ...roofs.map((node) => ({ word: air.words[0] + cells + 2 * node, count: 2 })),
          ]);
        // One after the other, as they were asked for.
        last = Promise.all([values, last]).then(
          ([found]) => {
            if (mine !== house) {
              return;
            }
            const push = (k: number) => calm * (found[k] / air.pressure - 1),
              roof = (from: number): readonly RoofAir[] =>
                Array.from({ length: roofRows }, (_, k) => {
                  const wind = nodes.length + 2 * (from + k);
                  return {
                    push: push(4 + from + k),
                    right: speed * found[wind],
                    up: -speed * found[wind + 1],
                  };
                }),
              state: HouseAir = {
                walls: [
                  { low: push(0), high: push(1) },
                  { low: push(2), high: push(3) },
                ],
                roof: [roof(0), roof(roofRows)],
              };
            house.step(state, (since - stepped) * real, since);
            stepped = since;
          },
          () => {
            // The picture is submitted without its instrument.
          },
        );
      }
      if (exact) {
        await last;
      }
    },
  };
}
