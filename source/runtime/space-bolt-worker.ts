import { createStormBox, type StormPlaces } from '../model/space-bolt';

const grow = createStormBox();
export type BoltOrder = Readonly<{
  key: string;
  places: StormPlaces;
  exponent: number;
  seed: number;
  nodes: readonly [number, number];
}>;
/** Grows bolts beside the page, which draws on meanwhile. */
self.onmessage = ({ data: { key, places, exponent, seed, nodes } }: MessageEvent<BoltOrder>) => {
  const bolt = grow(places, exponent, seed, nodes);
  self.postMessage(
    { key, bolt },
    {
      transfer: [bolt.pieces, bolt.front, bolt.rest, bolt.full].map(({ buffer }) => buffer),
    },
  );
};
