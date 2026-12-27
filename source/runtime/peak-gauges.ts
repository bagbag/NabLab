import { peakWords, type AirPicture } from './air-pictures';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** A gauge in a town: where it stands and the highest pressure there so far over the air's own, undefined in a house. */
export type PeakGauge = Readonly<{ id: string; name: string; x: number; y: number; peak?: number }>;

/** Follows the gauges of a town without holding up a frame for them. */
export function createPeakGauges(context: WebGpuContext) {
  let latest: readonly PeakGauge[] = [],
    pending: Promise<void> | undefined;
  return {
    async read(air: AirPicture, source: GPUBuffer, exact: boolean): Promise<readonly PeakGauge[]> {
      const { gauges = [], pressure, things } = air;
      if (!gauges.length) {
        return [];
      }
      if (exact) {
        await pending;
      }
      pending ??= readWords(
        context,
        source,
        peakWords(air).map((word) => ({ word, count: 1 })),
      )
        .then((values) => {
          latest = gauges.map((gauge, k) => {
            const indoors = things.some(
              ([x, y, wide, deep]) => Math.abs(gauge.x - x) < wide && Math.abs(gauge.y - y) < deep,
            );
            return indoors ? gauge : { ...gauge, peak: Math.max(0, values[k] / pressure - 1) };
          });
        })
        .catch(() => {
          // The picture is submitted without its instrument.
        })
        .finally(() => {
          pending = undefined;
        });
      if (exact) {
        await pending;
      }
      return latest;
    },
  };
}
