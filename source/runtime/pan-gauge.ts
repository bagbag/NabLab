import { panLayout } from '../model/pan-scene';

/** What a pan shows, in whole °C: its metal now, and the hottest each piece of food has been: cooked stays cooked. */
export type PanReading = Readonly<{
  middle: number;
  rim: number;
  butter: readonly number[];
  /** Row by row over the square round the egg. */
  egg: readonly number[];
  /** The water that boils off the food now, 1 as much as from a fresh egg on metal of 180 °C. */
  boils: number;
}>;

const rimSites = Array.from({ length: 12 }, (_, k) => {
  const angle = (k * Math.PI) / 6;
  return [0.94 * panLayout.radius * Math.cos(angle), 0.94 * panLayout.radius * Math.sin(angle)] as const;
});
const { reach, cells } = panLayout.egg;
const eggSites = Array.from({ length: cells ** 2 }, (_, k) => {
  const at = (index: number) => reach * ((2 * index) / (cells - 1) - 1);
  return [at(k % cells), at(Math.floor(k / cells))] as const;
});

/** Seconds in which food closes most (63%) of the gap to the metal under it: about 40 at the pace of a kitchen. */
const warming = 3;
/** Seconds in which the metal at 180 °C boils the water out of what lies on it: some 3 minutes in a kitchen. */
const drying = 14;

/**
 * Reads the pans off a temperature plane of `nx` × `ny` nodes, `size` to a world unit. Its food starts at the room's
 * temperature with the first reading.
 */
export function createPanGauge(nx: number, ny: number, size: number) {
  const raw = (): { now: number; peak: number; water: number } => ({
    now: panLayout.room,
    peak: panLayout.room,
    water: 1,
  });
  const food = panLayout.pans.map(() => ({
    butter: panLayout.butter.map(raw),
    egg: eggSites.map(raw),
  }));
  let last: number | undefined;
  return (temperature: ArrayLike<number>, time: number): readonly PanReading[] => {
    const passed = time - (last ?? time),
      closed = 1 - Math.exp(-passed / warming);
    last = time;
    return panLayout.pans.map((pan, index) => {
      const at = ([x, y]: readonly [number, number]) =>
        temperature[
          Math.round((ny - 1) / 2 + (pan.y + y) * size) * nx + Math.round((nx - 1) / 2 + (pan.x + x) * size)
        ];
      const cook = (pieces: ReturnType<typeof raw>[], sites: readonly (readonly [number, number])[]) => {
        sites.forEach((site, k) => {
          const piece = pieces[k];
          piece.now += closed * (at(site) - piece.now);
          piece.peak = Math.max(piece.peak, piece.now);
        });
        return pieces.map(({ peak }) => Math.round(peak));
      };
      const butter = cook(food[index].butter, panLayout.butter),
        egg = cook(food[index].egg, eggSites),
        pieces = [...food[index].egg, ...food[index].butter],
        boils = pieces.reduce((sum, piece) => {
          const loss = (piece.water * Math.max(0, piece.now - 100)) / 80;
          piece.water *= Math.exp(-(passed * Math.max(0, piece.now - 100)) / 80 / drying);
          return sum + loss / pieces.length;
        }, 0);
      return {
        middle: Math.round(at([0, 0])),
        rim: Math.round(rimSites.reduce((sum, site) => sum + at(site), 0) / rimSites.length),
        butter,
        egg,
        boils,
      };
    });
  };
}
