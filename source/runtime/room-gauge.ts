import { gridOutputPlane } from '../model/grid-field';
import { roomCelsius, roomDepth, roomHaste, roomSeat, roomMetres } from '../model/scene-presentation';
import type { ViewPoint } from '../model/view-transform';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** Scene seconds between readings, and those over which the armchair's sensors and the unit's meters even them out. */
const every = 0.2,
  slow = { seat: 2, unit: 1 } as const;
/** Air holds 1.2 kg/m³ and 1.005 kJ/(kg·K). */
const airHeat = 1.2 * 1.005;

/** The slot the unit blows through, in cells: its middle, half its width across the blow and half its length along it. */
export type RoomOutlet = Readonly<ViewPoint & { along: number; across: number; blow: ViewPoint }>;
/** What passes a real unit's outlet, in °C, m³/h and kW that leave the room; `heat` is negative while it warms. */
export type RoomSupply = Readonly<{ celsius: number; flow: number; heat: number }>;
export type RoomReading = Readonly<{
  /** The air in °C along the room at each height of the armchair's sensors, cell for cell. */
  levels: readonly Float32Array[];
  /** That line's first cell in world units, and the cells to one. */
  first: number;
  cells: number;
  /** Where the unit's outlet is in world units, and what passes it, while the unit runs. */
  unit?: Readonly<ViewPoint> & RoomSupply;
}>;

const celsius = (dye: number) => roomCelsius.zero + roomCelsius.perUnit * dye;

/** The armchair's sensors at world `x`, from the ankles up. */
export const seatCelsius = ({ levels, first, cells }: RoomReading, x: number): readonly number[] =>
  levels.map((level) => level[Math.max(0, Math.min(level.length - 1, Math.round((x - first) * cells)))]);

/**
 * Sums the air over a line across the outlet: its flow, how warm it leaves, and how much warmer the air is that the
 * unit draws in behind. `air` gives the velocity in world units a second and the dye at a cell.
 */
export function roomSupply(
  { x, y, along, across, blow }: RoomOutlet,
  metresPerCell: number,
  air: (i: number, j: number) => Readonly<ViewPoint & { dye: number }>,
): RoomSupply {
  const steps = Math.max(8, Math.ceil(4 * across)),
    behind = along + 2;
  let speed = 0,
    warmth = 0,
    drawn = 0;
  for (let k = 0; k < steps; k++) {
    const s = across * ((2 * k + 1) / steps - 1),
      at = (on: number) =>
        air(Math.round(x - s * blow.y + on * blow.x), Math.round(y + s * blow.x + on * blow.y)),
      // At its front end, where the air has taken on what the unit gives it.
      out = at(along - 1),
      through = out.x * blow.x + out.y * blow.y;
    speed += through;
    warmth += through * out.dye;
    drawn += at(-behind).dye;
  }
  const flow = ((speed / steps) * roomMetres * 2 * across * metresPerCell * roomDepth) / roomHaste,
    supply = Math.abs(speed) > 1e-6 ? warmth / speed : air(Math.round(x), Math.round(y)).dye;
  return {
    celsius: celsius(supply),
    flow: 3600 * flow,
    heat: airHeat * flow * (drawn / steps - supply) * roomCelsius.perUnit,
  };
}

/** Reads the two rows of the armchair's sensors and the unit's outlet now and then, without holding up a frame. */
export function createRoomGauge(context: WebGpuContext) {
  let of: GridAdapter | undefined,
    levels: readonly Float32Array[] | undefined,
    supply: RoomSupply | undefined,
    asked = -Infinity,
    pending = false;
  /**
   * `outputs` holds the grid's outputs from the word `offset` on. A sensor's row in cells is `floor` less its height
   * over it; a world x lies at the cell `cells · (x − first)`.
   */
  return (
    grid: GridAdapter,
    outputs: GPUBuffer,
    offset: number,
    place: Readonly<{ first: number; cells: number; floor: number }>,
    outlet: (RoomOutlet & Readonly<{ world: ViewPoint }>) | undefined,
  ): RoomReading | undefined => {
    const { since, nodes, definition } = grid,
      [nx, ny] = nodes;
    if (grid !== of || since < asked) {
      of = grid;
      levels = supply = undefined;
      asked = -Infinity;
    }
    if (!outlet) {
      supply = undefined;
    }
    if (!pending && since >= asked + every) {
      const before = asked,
        at = (asked = since),
        dye = offset + gridOutputPlane(definition, nx * ny, 'value').word,
        velocity = offset + gridOutputPlane(definition, nx * ny, 'velocity').word,
        metresPerCell = roomMetres / place.cells,
        reach = outlet && Math.ceil(Math.hypot(outlet.along + 2, outlet.across)) + 1,
        within = (v: number, n: number) => Math.max(0, Math.min(n - 1, Math.round(v))),
        left = outlet ? within(outlet.x - reach!, nx) : 0,
        right = outlet ? within(outlet.x + reach!, nx) : 0,
        top = outlet ? within(outlet.y - reach!, ny) : 0,
        bottom = outlet ? within(outlet.y + reach!, ny) : 0,
        wide = right - left + 1,
        high = bottom - top + 1,
        rows = Array.from({ length: outlet ? high : 0 }, (_, k) => (top + k) * nx + left);
      pending = true;
      readWords(context, outputs, [
        ...roomSeat.heights.map((up) => ({
          word: dye + within(place.floor - up / metresPerCell, ny) * nx,
          count: nx,
        })),
        ...rows.map((row) => ({ word: dye + row, count: wide })),
        ...rows.map((row) => ({ word: velocity + 2 * row, count: 2 * wide })),
      ])
        .then((words) => {
          // A Restart meanwhile starts over.
          if (grid !== of || at > asked) {
            return;
          }
          const share = (seconds: number) => 1 - Math.exp(-(at - before) / seconds),
            settled = share(slow.seat),
            last = levels;
          levels = roomSeat.heights.map((_, k) =>
            words
              .slice(k * nx, (k + 1) * nx)
              .map((value, i) =>
                last ? last[k][i] + settled * (celsius(value) - last[k][i]) : celsius(value),
              ),
          );
          if (outlet) {
            const block = roomSeat.heights.length * nx,
              now = roomSupply(outlet, metresPerCell, (i, j) => {
                const k = (within(j, ny) - top) * wide + within(i, nx) - left,
                  v = block + wide * high + 2 * k;
                return { x: words[v], y: words[v + 1], dye: words[block + k] };
              }),
              even = (from: number, to: number) => from + share(slow.unit) * (to - from);
            supply = supply
              ? {
                  celsius: even(supply.celsius, now.celsius),
                  flow: even(supply.flow, now.flow),
                  heat: even(supply.heat, now.heat),
                }
              : now;
          }
        })
        .catch(() => {
          // The air goes on without its gauges.
        })
        .finally(() => (pending = false));
    }
    return (
      levels && {
        levels,
        first: place.first,
        cells: place.cells,
        ...(supply && outlet && { unit: { ...outlet.world, ...supply } }),
      }
    );
  };
}
