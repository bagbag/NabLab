import { stormMetres } from '../model/growth-scenes';
import type { SpaceBolt, StormPlaces, Struck } from '../model/space-bolt';
import type { GridAdapter } from './grid-webgpu';
import type { BoltOrder } from './space-bolt-worker';
import type { WebGpuContext } from './webgpu-context';

/** Ticks of fields/grid-growth.wgsl a scene second. */
const rate = 120;
/** Drawn frames from one landing to the next at least, so that flashes stay a second apart however fast the scene runs. */
const flashFrames = 120;
/** GROWTH_KEY and the word it holds while the bolt comes from here. */
const keyWord = 8,
  given = -1;

/** The bolt on show. */
export type ShownBolt = Readonly<{
  bolt: SpaceBolt;
  /** Which it is since the Restart, from 0. */
  round: number;
  /** Scene seconds since then at which it sets out and lands. */
  start: number;
  lands: number;
}>;
export type BoltPicture = Readonly<{
  shown: ShownBolt | undefined;
  /** How far the cloud glows, 0 to 1, while a bolt that was asked for is not ready yet. */
  charge: number;
  /** What the bolts have struck since cloud, mast and church stand as they do. */
  struck: Readonly<Record<Struck, number>>;
  /** Where things stand now. */
  look(places: StormPlaces): void;
}>;

/** What is moved rests once it has stood for this long, in milliseconds. */
const restsAfter = 120;
const none = { mast: 0, church: 0, tree: 0, ground: 0 } as const;

/**
 * The grid of a plain under a thundercloud. Its bolts grow in space in a worker (`model/space-bolt.ts`), one ahead, so that
 * one is ready when it is asked for; the grid only shows them from the front and lights them.
 */
export function withBolt(grid: GridAdapter, context: WebGpuContext): GridAdapter {
  const queue = context.device.gpu.queue;
  let worker: Worker | undefined,
    places: StormPlaces | undefined,
    ordered = '',
    ready: Readonly<{ key: string; bolt: SpaceBolt }> | undefined,
    shown: ShownBolt | undefined,
    round = 0,
    waiting = false,
    asked = false,
    landed = false,
    /** Whether anything was moved since the bolt on show set out: it counts for nothing then. */
    moved = false,
    charge = 0,
    /** Runs while something moves: no bolt is grown for a place on the way. */
    resting: ReturnType<typeof setTimeout> | undefined,
    lately = '',
    frames = flashFrames,
    struck: BoltPicture['struck'] = none,
    /** The bolt and the nodes that the grid's planes hold. */
    written = '';
  const keyNow = () =>
    JSON.stringify([places, grid.definition.params.exponent, round, grid.nodes] satisfies unknown[]);
  const order = () => {
    const key = keyNow();
    // One at a time; once it is there it is seen whether another is wanted.
    if (!places || waiting || resting !== undefined || key === ordered) {
      return;
    }
    ordered = key;
    if (!worker) {
      worker = new Worker(new URL('./space-bolt-worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<NonNullable<typeof ready>>) => {
        ready = data;
        waiting = false;
        order();
      };
    }
    waiting = true;
    worker.postMessage({
      key,
      places,
      exponent: grid.definition.params.exponent,
      // The first of these has a clear shape.
      seed: round + 4,
      nodes: grid.nodes,
    } satisfies BoltOrder);
  };
  /** Seconds a tip takes down to what it strikes: it gets on straight down at half its speed. */
  const falls = ({ path }: SpaceBolt) => {
    const { size, params } = grid.definition;
    return ((2 * (path[0][1] - path.at(-1)![1])) / stormMetres) * (size / params.speed);
  };
  const write = () => {
    const [nx, ny] = grid.nodes,
      count = nx * ny,
      { meanSquare } = grid.inspect(),
      fits = (bolt?: SpaceBolt) => (bolt?.rest.length === count ? bolt : undefined),
      // A bolt of a grid of another size is not on this one's nodes, and once something moves the field is another.
      own = landed && moved ? undefined : fits(shown?.bolt),
      bolt = own ?? fits(ready?.bolt),
      state = `${own ? `${shown!.round}:${landed}` : ready?.key}:${count}`;
    if (!bolt || state === written) {
      return;
    }
    written = state;
    const planes = new Float32Array(4 * count);
    planes.set(own && landed ? bolt.full : bolt.rest);
    if (own && shown) {
      planes.set(bolt.front, count);
      const ticks = rate * (shown.lands - shown.start);
      for (let k = count; k < 2 * count; k++) {
        planes[k] *= ticks;
      }
    }
    // The first row lies in the cloud; its first words are the clock's.
    queue.writeBuffer(meanSquare, 64, planes, 16);
  };
  return Object.create(
    grid,
    Object.getOwnPropertyDescriptors({
      get bolt(): BoltPicture {
        return {
          shown,
          struck,
          charge,
          look(now) {
            if (JSON.stringify(now) !== JSON.stringify(places)) {
              places = now;
              struck = none;
              moved = true;
            }
            const wanted = JSON.stringify([places, grid.definition.params.exponent, grid.nodes]);
            if (lately && wanted !== lately) {
              clearTimeout(resting);
              resting = setTimeout(() => {
                resting = undefined;
                order();
              }, restsAfter);
            }
            lately = wanted;
            order();
          },
        };
      },
      trigger(event: string) {
        asked ||= event === 'strike';
      },
      restart(sceneTime: number) {
        shown = undefined;
        asked = landed = false;
        charge = 0;
        round = 0;
        frames = flashFrames;
        struck = none;
        written = '';
        grid.restart(sceneTime);
      },
      advance(...[seconds, ...rest]: Parameters<GridAdapter['advance']>) {
        const { since, definition } = grid,
          { storm, pause } = definition.params;
        frames++;
        if (shown && !landed && since >= shown.lands) {
          landed = true;
          frames = 0;
          if (!moved) {
            struck = { ...struck, [shown.bolt.struck]: struck[shown.bolt.struck] + 1 };
          }
        }
        const due = storm > 0 && (!shown || (landed && since >= shown.lands + pause));
        if (
          (asked || due) &&
          (!shown || !landed || frames >= flashFrames) &&
          ready?.key === keyNow() &&
          seconds > 0
        ) {
          shown = { bolt: ready.bolt, round, start: since, lands: since + falls(ready.bolt) };
          asked = landed = moved = false;
          round++;
          order();
        }
        // It lights up in a tenth of a second and goes out behind the bolt.
        charge += (Number(asked) - charge) * Math.min(1, 10 * seconds);
        const now = grid.since;
        queue.writeBuffer(
          grid.inspect().meanSquare,
          4 * keyWord,
          new Float32Array([
            given,
            shown ? 1 + rate * (now - shown.start) : 0,
            shown && landed ? 1 + rate * (shown.lands - shown.start) : 0,
            shown?.round ?? 0,
          ]),
        );
        const slices = grid.advance(seconds, ...rest);
        // After what a Restart clears.
        write();
        return slices;
      },
      dispose() {
        clearTimeout(resting);
        worker?.terminate();
        grid.dispose();
      },
    }),
  ) as GridAdapter;
}
