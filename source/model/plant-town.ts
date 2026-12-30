import { oblong, type Place, type Solids } from './solid-shapes';

/**
 * The town behind the plant that its power lights: blocks of houses on a grid of streets, invented, over the fields where one
 * sees them past the turbine hall. Only its lamps are more than a picture: how many are wanted and fed is computed.
 */
const floor = 3.2,
  /** Every corner lies on this grid, so that the shader knows where the windows are. */
  bay = 3.4,
  street = 13 * bay,
  ground = 2.48,
  eye = [-29, 62] as const;
export const town = { floor, bay, ground, districts: 32 } as const;
const chance = (a: number, b: number, c = 0) => {
  const x = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return x - Math.floor(x);
};
type House = Readonly<{ x: number; z: number; wide: number; deep: number; floors: number; district: number }>;
const houses: readonly House[] = Array.from({ length: 34 }, (_, i) => i).flatMap((i) =>
  Array.from({ length: 24 }, (_, j): House[] => {
    const [cx, cz] = [150 + i * street, -340 - j * street],
      bearing = Math.atan2(cx - eye[0], eye[1] - cz),
      far = Math.hypot(cx - eye[0], cz - eye[1]),
      middle = Math.exp(-(((bearing - 0.66) / 0.24) ** 2) - ((far - 720) / 280) ** 2);
    if (bearing > 1.25 || chance(i, j) > 0.62 + 0.5 * middle) {
      return [];
    }
    const [wide, deep] = [1, 2].map((n) => bay * Math.round(4 + 5 * chance(i, j, n))),
      floors = Math.round(3 + 4 * chance(i, j, 3) + 22 * middle * chance(i, j, 4) ** 1.5),
      place = (at: number, n: number) => bay * (Math.round(at / bay) + Math.floor(3 * chance(i, j, n)));
    return [
      {
        x: place(cx, 5),
        z: place(cz, 6),
        wide,
        deep,
        floors,
        district: Math.floor(town.districts * chance(Math.floor(i / 3), Math.floor(j / 3), 7)),
      },
    ];
  }).flat(),
);
export function townHouses({ plate }: Solids, material: number) {
  for (const { x, z, wide, deep, floors } of houses) {
    const top = ground + floors * floor + 0.9;
    plate(oblong(x, x + wide, ground, top), z - deep, z, material);
    // What stands on a roof.
    plate(oblong(x + bay, x + 2.4 * bay, top, top + 2.6), z - 2.6 * bay, z - bay, material);
  }
}
/**
 * Its lamps: a place, and a number that says what it is (0 a window toward z, 1 one toward -x, 2 a street lamp) plus four
 * times its district; the rest, below 1, is how early in the evening it is wanted.
 */
export const townLamps: readonly (readonly [...Place, number])[] = [
  ...houses.flatMap(({ x, z, wide, deep, floors, district }, h) =>
    [0, 1].flatMap((side) =>
      Array.from({ length: Math.round((side ? deep : wide) / bay) }, (_, u) =>
        Array.from({ length: floors }, (_, n) => {
          const order = chance(h, 50 * u + n, side) / 0.42;
          return order < 0.999
            ? [
                [
                  side ? x - 0.05 : x + (u + 0.5) * bay,
                  ground + (n + 0.5) * floor,
                  side ? z - (u + 0.5) * bay : z + 0.05,
                  side + 4 * district + order,
                ] as const,
              ]
            : [];
        }).flat(),
      ).flat(),
    ),
  ),
  ...houses.flatMap(({ x, z, wide, district }, h) =>
    [-0.3, 0.5, 1.3].map(
      (at, n) => [x + at * wide, ground + 5, z + 6, 2 + 4 * district + 0.6 * chance(h, n)] as const,
    ),
  ),
];
