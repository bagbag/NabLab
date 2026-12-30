/**
 * Makes the petrol engine's sound on the sound's own thread, where a busy page cannot make it stutter. It runs only while
 * the page goes on asking for it.
 */
import { createPetrolVoice } from '../model/petrol-sound';
import type { PetrolAsked } from './petrol-voice';

// What a worklet has around it; the page's types do not tell.
declare const sampleRate: number;
declare const registerProcessor: (name: string, processor: unknown) => void;
declare const AudioWorkletProcessor: new () => { readonly port: MessagePort };

/** Seconds without a word from the page after which it falls silent, and in which it swells and fades. */
const patience = 0.3,
  fades = 0.02;

registerProcessor(
  'petrol',
  class extends AudioWorkletProcessor {
    private readonly voice = createPetrolVoice(sampleRate);
    /** Samples until it falls silent. */
    private waits = 0;
    private over = false;
    private level = 0;
    private pace = 1;

    constructor() {
      super();
      this.port.onmessage = ({ data }: MessageEvent<PetrolAsked>) => {
        if ('ends' in data) {
          this.over = true;
          this.waits = 0;
          return;
        }
        this.voice.set(data.noise);
        this.pace = data.pace;
        this.waits = patience * sampleRate;
      };
    }

    process(_: unknown, [[left, right]]: Float32Array[][]) {
      if (this.waits <= 0 && this.level < 1e-3) {
        this.level = 0;
        return !this.over;
      }
      this.voice.render(left!, right!, this.pace);
      const ease = 1 / (fades * sampleRate);
      for (let i = 0; i < left!.length; i++) {
        this.level += (Number(this.waits > 0) - this.level) * ease;
        left![i]! *= this.level;
        right![i]! *= this.level;
      }
      this.waits -= left!.length;
      return true;
    }
  },
);
