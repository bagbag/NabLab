import type { StringLoan, StringOrders } from '../model/string-play';
import workletUrl from './strings-worklet.ts?worker&url';

/** What the page asks of the worklet, on every picture: `state` only where it takes the strings over. */
export type StringsAsked =
  | Readonly<{ turn: number; state?: Float64Array; orders: StringOrders; speed: number }>
  /** It falls silent, for good or until it is asked again. */
  | Readonly<{ ends: boolean }>;
/** The strings at a look, for the picture. */
export type StringsSeen = Readonly<{ turn: number; state: Float64Array<ArrayBuffer> }>;

/** Strings that sound into `output` while `follow` is called on every picture. */
export function stringsVoice(context: BaseAudioContext, output: AudioNode) {
  let node: AudioWorkletNode | undefined,
    ended = false,
    /** What it plays, and which turn of it. */
    playing: StringLoan | undefined,
    turn: number | undefined;
  context.audioWorklet.addModule(workletUrl).then(
    () => {
      if (ended) {
        return;
      }
      node = new AudioWorkletNode(context, 'strings', { numberOfInputs: 0, outputChannelCount: [1] });
      node.port.onmessage = ({ data }: MessageEvent<StringsSeen>) => playing?.bring(data.turn, data.state);
      node.connect(output);
    },
    () => {
      // Closed meanwhile, or no worklets here: the strings swing in silence.
    },
  );
  const stop = (ends: boolean) => {
    if (playing || ends) {
      node?.port.postMessage({ ends } satisfies StringsAsked);
    }
    playing?.takeBack();
    playing = turn = undefined;
  };
  return {
    follow(loan: StringLoan, speed: number) {
      if (!node) {
        return;
      }
      const taken = playing !== loan || turn !== loan.turn;
      playing = loan;
      turn = loan.turn;
      node.port.postMessage({
        turn,
        orders: loan.orders,
        speed,
        ...(taken && { state: loan.state }),
      } satisfies StringsAsked);
    },
    /** Falls silent, and gives the strings back. */
    rest: () => stop(false),
    end() {
      stop(true);
      ended = true;
    },
  };
}
