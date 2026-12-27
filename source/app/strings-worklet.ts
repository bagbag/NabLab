/**
 * Swings the strings on the sound's own thread, where a busy page cannot make them stutter. It runs only while the page
 * goes on asking for it; a page out of sight, paused or gone falls silent here at once, and nothing is made up for later.
 */
import { createStringPlay, type StringOrders, type StringPlay } from '../model/string-play';
import { stringRate } from '../model/strings';
import type { StringsAsked, StringsSeen } from './strings-voice';

// What a worklet has around it; the page's types do not tell.
declare const sampleRate: number;
declare const registerProcessor: (name: string, processor: unknown) => void;
declare const AudioWorkletProcessor: new () => { readonly port: MessagePort };

/** Seconds without a word from the page after which it falls silent. */
const patience = 0.3;
/** Seconds in which it does so, and in which it swells up. */
const fades = 0.008;
/** From the pressure of the model to what a loudspeaker takes: a strong pull comes to about 0.3. */
const loudness = 9;
/** A string slower than this makes no tone, only thumps. */
const tooSlow = 0.12;

registerProcessor(
  'strings',
  class extends AudioWorkletProcessor {
    private play: StringPlay | undefined;
    private orders: StringOrders | undefined;
    private turn = -1;
    private speed = 1;
    /** Samples until it falls silent, and whether it is over. */
    private waits = 0;
    private over = false;
    private level = 0;
    private phase = 0;
    private last = 0;
    private now = 0;

    constructor() {
      super();
      this.port.onmessage = ({ data }: MessageEvent<StringsAsked>) => {
        if ('ends' in data) {
          this.over ||= data.ends;
          this.waits = 0;
          return;
        }
        const { turn, state, orders, speed } = data;
        this.orders = orders;
        this.play ??= createStringPlay(orders);
        this.play.order(orders);
        if (state) {
          this.turn = turn;
          this.play.load(state);
          // Whatever sounded before, this begins softly.
          this.level = 0;
        }
        this.speed = speed;
        this.waits = patience * sampleRate;
      };
    }

    process(_: unknown, [[out]]: Float32Array[][]) {
      const { play } = this;
      if (!play || (this.waits <= 0 && this.level < 1e-3)) {
        this.level = 0;
        return !this.over;
      }
      const pace = play.pace(this.speed),
        look = (state: Float64Array) =>
          this.port.postMessage({ turn: this.turn, state } satisfies StringsSeen, [state.buffer]),
        ease = 1 / (fades * sampleRate);
      for (let i = 0; i < out.length; i++) {
        this.phase += (pace * stringRate) / sampleRate;
        for (; this.phase >= 1; this.phase--) {
          this.last = this.now;
          this.now = play.step(pace, look);
        }
        this.level += (Number(this.waits > 0 && pace > tooSlow) - this.level) * ease;
        out[i] = loudness * this.level * (this.last + (this.now - this.last) * this.phase);
      }
      this.waits -= out.length;
      return true;
    }
  },
);
