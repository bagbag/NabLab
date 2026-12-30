import {
  createReactorRun,
  type Play,
  type ReactorMoment,
  type ReactorOrder,
  type ReactorRun,
} from '../model/reactor-run';

/** What the page tells. Each answer carries the `run` of the last start, so that one from before a restart can be told. */
export type ReactorAsk = Readonly<
  | { do: 'start'; run: number; play: Play }
  | { do: 'order'; order: ReactorOrder }
  | { do: 'advance'; seconds: number }
>;
/** `owed`: seconds the reactor still has to work out. `to`: what is answered; each is answered once. */
export type ReactorAnswer = Readonly<{
  to: ReactorAsk['do'];
  run: number;
  owed: number;
  moment: ReactorMoment;
}>;

let run: ReactorRun | undefined, number: number;
/** Works the reactor out beside the page, which draws on meanwhile. */
self.onmessage = ({ data }: MessageEvent<ReactorAsk>) => {
  if (data.do === 'start') {
    number = data.run;
    run = createReactorRun(data.play);
  } else if (data.do === 'order') {
    run!.order(data.order);
  } else {
    run!.advance(data.seconds);
  }
  const { moment } = run!;
  // The block goes over without a copy.
  self.postMessage({ to: data.do, run: number, owed: run!.owed, moment } satisfies ReactorAnswer, {
    transfer: [moment.block.buffer],
  });
};
