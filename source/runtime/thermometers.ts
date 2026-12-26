import { chipLayout } from '../model/chip-scene';
import type { ObjectAppearance } from '../model/scene-presentation';
import { windowLayout } from '../model/window-scene';

/** Where a heat scene is measured, in world units from the middle of its grid. */
const places: Partial<Record<ObjectAppearance, readonly (readonly [number, number])[]>> = {
  /** Just inside the glass that faces the room, one pane and then two. */
  window: windowLayout.windows.map(({ glass }) => glass),
  /** The middle of the chip, and the air as it leaves the fins. */
  'heat-sink': [
    [(chipLayout.chip[0] + chipLayout.chip[2]) / 2, (chipLayout.chip[1] + chipLayout.chip[3]) / 2],
    [chipLayout.out.x, chipLayout.out.y],
  ],
};

/** Reads whole °C off a temperature plane of `nx` × `ny` nodes, `size` to a world unit. */
export function createThermometers(appearance: ObjectAppearance, nx: number, ny: number, size: number) {
  const cells = places[appearance]!.map(
    ([x, y]) => Math.round((ny - 1) / 2 + y * size) * nx + Math.round((nx - 1) / 2 + x * size),
  );
  return (temperature: ArrayLike<number>): readonly number[] =>
    cells.map((at) => Math.round(temperature[at]));
}
