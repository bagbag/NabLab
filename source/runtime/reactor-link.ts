import { signal } from '@preact/signals';

import type { Play, ReactorMoment, ReactorOrder } from '../model/reactor-run';
import type { ReactorAnswer, ReactorAsk } from './reactor-worker';

/** The page's side of the reactor: tells orders, asks for time, and has the last moment that came. */
export function createReactorLink() {
  const worker = new Worker(new URL('./reactor-worker.ts', import.meta.url), { type: 'module' }),
    ask = (what: ReactorAsk) => worker.postMessage(what),
    /** Each game as it opened: it is the same every time, so a restart shows it at once. */
    openings = new Map<Play, ReactorMoment>(),
    moment = signal<ReactorMoment>();
  let run = 0,
    /** Seconds not yet asked for, asked for and not answered, and left over in the worker. */
    owed = 0,
    asked = 0,
    behind = 0,
    failed: string | undefined,
    opened: Readonly<{ done: (first: ReactorMoment) => void; fail: (error: Error) => void }> | undefined;
  worker.onmessage = ({ data }: MessageEvent<ReactorAnswer>) => {
    if (data.to === 'advance') {
      asked = 0;
    }
    if (data.run !== run) {
      return;
    }
    behind = data.owed;
    if (data.to === 'start') {
      openings.set(data.moment.play, data.moment);
    }
    moment.value = data.moment;
    opened?.done(data.moment);
    opened = undefined;
  };
  worker.onerror = (event) => {
    failed = event.message;
    opened?.fail(Error(`The reactor's worker failed: ${failed}`));
  };
  const start = (play: Play) => {
    run++;
    owed = behind = 0;
    moment.value = openings.get(play) ?? moment.peek();
    ask({ do: 'start', run, play });
  };
  return {
    /** The last moment that came; after `open` there always is one. */
    moment,
    /** Starts the first game and gives its opening, which takes about half a second to work out. */
    open: (play: Play) =>
      new Promise<ReactorMoment>((done, fail) => {
        opened = { done, fail };
        start(play);
      }),
    start,
    order: (order: ReactorOrder) => ask({ do: 'order', order }),
    /** Seconds the reactor has been given and not yet worked out. */
    get late() {
      return owed + asked + behind;
    },
    /** The reactor moves on 30 times a second, so it is not asked more often. Seconds that the worker has not been asked for wait for its next answer: none is lost. */
    advance(seconds: number) {
      if (failed) {
        throw Error(`The reactor's worker failed: ${failed}`);
      }
      owed += seconds;
      if (!asked && (owed >= 1 / 31 || behind > 1 / 31)) {
        // A sliver, so that the ask counts as under way even when only what is left over is wanted.
        asked = owed || 1e-9;
        ask({ do: 'advance', seconds: owed });
        owed = 0;
      }
    },
    dispose: () => worker.terminate(),
  };
}
