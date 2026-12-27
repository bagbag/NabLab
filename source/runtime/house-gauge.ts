import {
  houseArea,
  houseColdFaces,
  houseLayout,
  houseMetres,
  houseOpenings,
  houseRooms,
  type Metres,
} from '../model/house-scene';
import { relativeHumidity } from '../model/humidity';

/** What is measured in a house: per room of `houseRooms`, and for the whole of it. */
export type HouseReading = Readonly<{
  rooms: readonly Readonly<{ fresh: number; celsius: number; humidity: number }>[];
  /** Times an hour that the air coming in would fill the house. */
  changes: number;
  /** °C of the air that a ventilation unit draws, or would. */
  drawn: number;
  /** The water on each of `houseColdFaces`, in g per kg of the air beside it. */
  water: readonly number[];
}>;

/** Reads the published planes of a house's grid of `nx` × `ny` nodes, `size` to a world unit: velocity, °C, stale air, humidity, water. */
export function createHouseGauge(nx: number, ny: number, size: number) {
  const cells = size / houseMetres,
    count = nx * ny,
    // The house keeps its place about the grid's middle.
    { air } = houseLayout,
    left = (air.left + air.right) / 2 - nx / 2 / cells,
    top = air.top / 2 + ny / 2 / cells;
  const nodes = ([from, to, low, high]: Metres) => {
    const found: number[] = [];
    for (let row = Math.round((top - high) * cells); row < Math.round((top - low) * cells); row++) {
      for (
        let column = Math.round((from - left) * cells);
        column < Math.round((to - left) * cells);
        column++
      ) {
        found.push(row * nx + column);
      }
    }
    return found;
  };
  // The stove stands in a room but holds none of its air.
  const stove = new Set(
    nodes([houseLayout.stove.left, houseLayout.stove.pipe[0] + 0.25, 0, houseLayout.stove.top]),
  );
  const rooms = houseRooms.map(({ air }) => nodes(air).filter((node) => !stove.has(node)));
  const drawn = [...nodes(houseLayout.unit.ports.kitchen), ...nodes(houseLayout.unit.ports.bath)];
  // The wall's first cells behind each line.
  const faces = houseColdFaces.map(({ line: [from, to, low, high], into: [right, up] }) => {
    const cell = 1 / cells;
    return nodes([
      from - Math.max(0, right) * cell,
      to + Math.max(0, -right) * cell,
      low - Math.max(0, up) * cell,
      high + Math.max(0, -up) * cell,
    ]);
  });
  // What comes in is counted on a line through the middle of each window, and down the chimney's flue. A window is seen
  // to let air in and out at once; what sinks in the flue beside smoke that rises turns before it reaches a room.
  const windows = houseOpenings
    .filter(({ kind }) => kind === 'window')
    .map(({ gap: [from, to, low, high] }) => ({
      inward: from === 0 ? 1 : -1,
      line: nodes([(from + to) / 2, (from + to) / 2 + 1 / cells, low, high]),
    }));
  const flue = nodes([...houseLayout.chimney.flue, 7, 7 + 1 / cells]);
  let changes: number | undefined;
  return (planes: Float32Array): HouseReading => {
    const mean = (at: readonly number[], offset: number) =>
      at.reduce((sum, node) => sum + planes[offset + node], 0) / at.length;
    const inflow =
      windows.reduce(
        (sum, { inward, line }) =>
          sum + line.reduce((part, node) => part + Math.max(0, inward * planes[2 * node]), 0),
        0,
      ) +
      Math.max(
        0,
        flue.reduce((sum, node) => sum + planes[2 * node + 1], 0),
      );
    const now = (3600 * inflow * houseMetres) / cells / houseArea;
    // Gusts and swirls in a window come and go within a second or two.
    changes = changes === undefined ? now : changes + 0.25 * (now - changes);
    return {
      rooms: rooms.map((at) => {
        const celsius = mean(at, 2 * count);
        return {
          fresh: 1 - mean(at, 3 * count),
          celsius,
          humidity: relativeHumidity(mean(at, 5 * count), celsius),
        };
      }),
      changes,
      drawn: mean(drawn, 2 * count),
      water: faces.map((at) => mean(at, 5 * count)),
    };
  };
}
