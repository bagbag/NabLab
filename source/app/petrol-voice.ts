import type { PetrolNoise } from '../model/petrol-sound';
import workletUrl from './petrol-worklet.ts?worker&url';

/** What the page asks of the worklet with every picture; `ends` for good. */
export type PetrolAsked = Readonly<{ noise: PetrolNoise; pace: number }> | Readonly<{ ends: boolean }>;

/** An engine that sounds into `output` while `follow` is called on every picture. */
export function petrolVoice(context: BaseAudioContext, output: AudioNode) {
  let node: AudioWorkletNode | undefined,
    ended = false;
  context.audioWorklet.addModule(workletUrl).then(
    () => {
      if (ended) {
        return;
      }
      node = new AudioWorkletNode(context, 'petrol', { numberOfInputs: 0, outputChannelCount: [2] });
      node.connect(output);
    },
    () => {
      // Closed meanwhile, or no worklets here: the engine runs in silence.
    },
  );
  return {
    follow(noise: PetrolNoise, pace: number) {
      node?.port.postMessage({ noise, pace } satisfies PetrolAsked);
    },
    end() {
      node?.port.postMessage({ ends: true } satisfies PetrolAsked);
      ended = true;
    },
  };
}
