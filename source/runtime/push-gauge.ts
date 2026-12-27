import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** The air's pressure on the sheltered house against the air at rest, a point each `every` scene seconds, the newest last. */
export type PushTrace = readonly Readonly<{
  time: number;
  push: number;
  /** The first cell read. */ at?: number;
}>[];

const every = 0.02;
export const pushTraceSeconds = 4;

/**
 * Follows the pressure in a few cells, the highest of them, over the last `seconds`, `apart` seconds apart,
 * without holding up a frame for it.
 */
export function createPushGauge(context: WebGpuContext, seconds = pushTraceSeconds, apart = every) {
  let key = '',
    trace: PushTrace = [],
    taken = -Infinity,
    pending: Promise<void> | undefined;
  return {
    /** `words` are the cells' places in `source`; another `run` starts the trace over. */
    async read(
      run: string,
      time: number,
      source: GPUBuffer,
      words: readonly number[],
      rest: number,
      exact: boolean,
    ): Promise<PushTrace> {
      if (run !== key || time < taken) {
        key = run;
        trace = [];
        taken = -Infinity;
      }
      if (!pending && time - taken >= apart) {
        taken = time;
        pending = readWords(
          context,
          source,
          words.map((word) => ({ word, count: 1 })),
        )
          .then((values) => {
            const push = Math.max(...values) / rest;
            if (run === key && Number.isFinite(push)) {
              trace = [...trace.filter((point) => point.time > time - seconds), { time, push, at: words[0] }];
            }
          })
          .catch(() => {
            // The picture is submitted without its instrument.
          })
          .finally(() => {
            pending = undefined;
          });
      }
      if (exact) {
        await pending;
      }
      return trace;
    },
  };
}
