import type { FieldAtoms } from './field-atoms';
import { gasWarmth } from './grid-solvers/gas';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/**
 * The pressures left and right of the middle of a box of gas: 1 is that of the box spread evenly with one atom in 6.5
 * cells at the warmth of `gasWarmth`. `most` is the highest left one since the gas began.
 */
export type GasSides = Readonly<{ left: number; right: number; most: number }>;

const cellsPerAtom = 6.5;
/** Reads the atoms' speeds and pushes without holding up a frame, and evens out their jitter over this many seconds. */
const settling = 0.35;

export function createGasSides(context: WebGpuContext) {
  let run = '',
    at = 0,
    pending: Promise<void> | undefined,
    shown: GasSides | undefined;
  return {
    async read(
      key: string,
      time: number,
      { buffer, count, nodes }: Pick<FieldAtoms, 'buffer' | 'count' | 'nodes'>,
      exact: boolean,
    ) {
      if (key !== run || time < at) {
        run = key;
        shown = undefined;
        pending = undefined;
      }
      if (!pending && (!shown || time - at > 0.08)) {
        const mine = readWords(context, buffer, [{ word: 0, count: 8 * count }])
          .then((words) => {
            if (key !== run) {
              return;
            }
            const sums = [0, 0];
            for (let k = 0; k < words.length; k += 8) {
              sums[words[k] < (nodes[0] - 1) / 2 ? 0 : 1] += words[k + 6] + words[k + 7];
            }
            const [left, right] = sums.map(
                (sum) => (sum * cellsPerAtom) / (gasWarmth * (nodes[0] / 2) * nodes[1]),
              ),
              share = shown ? 1 - Math.exp(-(time - at) / settling) : 1,
              mix = (from: number, to: number) => from + share * (to - from),
              next = { left: mix(shown?.left ?? 0, left), right: mix(shown?.right ?? 0, right) };
            shown = { ...next, most: Math.max(next.left, shown?.most ?? 0) };
            at = time;
          })
          .catch(() => {
            // The picture is submitted with the last reading.
          })
          .finally(() => {
            if (pending === mine) {
              pending = undefined;
            }
          });
        pending = mine;
      }
      if (exact) {
        await pending;
      }
      return shown;
    },
  };
}
