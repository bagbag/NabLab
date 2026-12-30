import type { PetrolSnapshot } from '../model/petrol-run';
import { petrolWaves, type PetrolWaves } from '../model/petrol-waves';

export type PetrolWavesAsk = Readonly<{ key: string; from: PetrolSnapshot }>;
export type PetrolWavesAnswer = Readonly<{ key: string; waves: PetrolWaves | undefined }>;

/** Seconds of work each time, so it has a worker of its own: the engine goes on meanwhile. */
self.onmessage = ({ data: { key, from } }: MessageEvent<PetrolWavesAsk>) => {
  const waves = petrolWaves(from);
  self.postMessage({ key, waves } satisfies PetrolWavesAnswer, {
    transfer: waves ? [waves.momentary.buffer, waves.envelope.buffer] : [],
  });
};
