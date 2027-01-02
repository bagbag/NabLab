import {
  petrolPieces,
  type PetrolBuild,
  type PetrolPiece,
  type PetrolPieceName,
} from '../model/petrol-pieces';

export type PetrolLayAsk = Readonly<{ name: PetrolPieceName; build: PetrolBuild }>;
/** The answers come in the order of the questions. */
export type PetrolLayAnswer = PetrolPiece<PetrolPieceName>;

/** Works out an engine's gas walls and bodies, a tenth of a second and more, beside the page. */
self.onmessage = ({ data: { name, build } }: MessageEvent<PetrolLayAsk>) => {
  const laid: PetrolLayAnswer = petrolPieces[name].lay(build);
  self.postMessage(laid, {
    transfer: !laid
      ? []
      : 'values' in laid
        ? [laid.values.buffer]
        : [laid.corners.buffer as ArrayBuffer, laid.indices.buffer as ArrayBuffer],
  });
};
