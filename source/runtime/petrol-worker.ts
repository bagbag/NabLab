import type { EngineHeard } from '../model/engine-ear';
import { createPetrolRun, type PetrolCycle, type PetrolMoment, type PetrolOrder, type PetrolRun, type PetrolSettings } from '../model/petrol-run'; // prettier-ignore

/** What the page tells. Each answer carries the `run` of the last start, so that one from before a restart can be told. */
export type PetrolAsk = Readonly<
  | { do: 'start'; run: number; settings: PetrolSettings }
  | { do: 'order'; order: PetrolOrder }
  | { do: 'advance'; seconds: number; settings: PetrolSettings }
>;
/** `cycle`: the last whole one, if a new one ran meanwhile. `heard`: what the engine gave its sound meanwhile. */
export type PetrolAnswer = Readonly<{
  run: number;
  moment: PetrolMoment;
  cycle: PetrolCycle | undefined;
  heard: EngineHeard | undefined;
}>;

let run: PetrolRun | undefined, number: number;
/** Runs the engine beside the page, at its true speed: at 6000 turns a minute a tenth of a second's work a second. */
self.onmessage = ({ data }: MessageEvent<PetrolAsk>) => {
  if (data.do === 'order') {
    run!.order(data.order);
    return;
  }
  if (data.do === 'start') {
    number = data.run;
    run = createPetrolRun(data.settings);
    return;
  }
  run!.set(data.settings);
  run!.advance(data.seconds);
  const cycle = run!.take(),
    heard = run!.heard();
  self.postMessage({ run: number, moment: run!.moment, cycle, heard } satisfies PetrolAnswer, {
    transfer: [
      ...(cycle ? [cycle.samples.buffer] : []),
      ...(cycle?.injector ? [cycle.injector.buffer] : []),
      ...(cycle?.carburettor ? [cycle.carburettor.buffer] : []),
      ...(cycle?.bulb ? [cycle.bulb.buffer] : []),
      ...(heard
        ? [heard, heard.boost ?? {}].flatMap((streams) =>
            Object.values(streams).flatMap((of) => (of instanceof Float32Array ? [of.buffer] : [])),
          )
        : []),
    ],
  });
};
