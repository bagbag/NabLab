import { createTokamakRun, type TokamakMoment, type TokamakWish } from '../model/tokamak-run';

/** What the page asks for. The answer to each `advance` carries its `run`, so that one from before a restart can be told. */
export type TokamakAsk = Readonly<
  | { do: 'start' }
  | { do: 'clear' }
  | {
      do: 'advance';
      run: number;
      seconds: number;
      wish: TokamakWish;
    }
>;
export type TokamakAnswer = Readonly<{ run: number; moment: TokamakMoment }>;

const run = createTokamakRun();
/** Runs the machine beside the page, which draws on meanwhile. */
self.onmessage = ({ data }: MessageEvent<TokamakAsk>) => {
  if (data.do === 'start') {
    run.start();
  } else if (data.do === 'clear') {
    run.clear();
  } else {
    run.advance(data.seconds, data.wish);
    self.postMessage({ run: data.run, moment: run.moment() } satisfies TokamakAnswer);
  }
};
