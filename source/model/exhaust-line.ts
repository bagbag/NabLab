/**
 * The exhaust as one outline: pieces of pipe along the gas's way, from the valve to the open end. The gas line has its
 * slices from it (`model/gas-line.ts`), and the picture its walls. SI units.
 */
const { PI, cbrt, log, max, min, round, sqrt } = Math;

/** What of an engine's exhaust is its own: what one chooses at the desk goes by these. */
export type ExhaustSizes = Readonly<{
  /** m: of the header, and across it and the tailpipe. */
  header: number;
  bore: number;
  end: number;
  /** The silencer's can, m long and wide, and the shares of its length that its rooms have, where it has any; the pipes
   * between them share the rest. `hole`: m across the way out of the last room, where that is narrower than the tailpipe. */
  silencer: Readonly<{ long: number; wide: number; rooms: readonly number[]; hole?: number }>;
}>;

export const silencers = ['open', 'straight', 'chambers'] as const;
/** None, and its length of plain pipe instead; a pipe full of holes straight through a can of wool; or empty rooms. */
export type Silencer = (typeof silencers)[number];
/** What can be changed about it. By how many times the engine's own: the can's volume, in the same proportions, the
 * header's length, and how wide header and tailpipe are; and the tailpipe in m. */
export type ExhaustShape = Readonly<{
  silencer: Silencer;
  size: number;
  header: number;
  width: number;
  tail: number;
}>;
export const exhaustStart: ExhaustShape = { silencer: 'chambers', size: 1, header: 1, width: 1, tail: 0.7 };

/** A piece of it: how many slices long, m across, and m across the wool round it. */
export type ExhaustPiece = Readonly<{ slices: number; wide: number; wool?: number }>;

/** Header, silencer and tailpipe, in slices of so many m. */
export function exhaustPieces(sizes: ExhaustSizes, shape: ExhaustShape, slice: number) {
  const { silencer } = sizes,
    [bore, end] = [sizes.bore * shape.width, sizes.end * shape.width],
    grown = cbrt(shape.size),
    piece = (long: number, wide: number): ExhaustPiece => ({ slices: max(1, round(long / slice)), wide }),
    long = silencer.long * grown,
    // Never narrower than what leads into it.
    wide = max(silencer.wide * grown, 1.2 * bore),
    { rooms } = silencer,
    between = (1 - rooms.reduce((sum, one) => sum + one, 0)) / max(1, rooms.length - 1);
  return {
    header: piece(sizes.header * shape.header, bore),
    silencer: {
      open: () => [piece(silencer.long, bore)],
      straight: () => [{ ...piece(long, bore), wool: wide }],
      chambers: () =>
        rooms.flatMap((share, k) => [
          ...(k ? [piece(between * long, end)] : []),
          piece(share * long, wide),
          ...(silencer.hole && k === rooms.length - 1 ? [piece(0, silencer.hole * shape.width)] : []),
        ]),
    }[shape.silencer](),
    tail: piece(shape.tail, end),
  };
}
export const sameExhaust = (a: ExhaustShape, b: ExhaustShape) =>
  (Object.keys(a) as (keyof ExhaustShape)[]).every((key) => a[key] === b[key]);

/**
 * Wool in the can: Pa s/m² that a metre of it holds a flow back, how much of it is free for gas, and J/(m³ K) that its
 * fibres hold: a hundred times what the gas does, so sound in it swings at one heat. Owens Corning's glass fibre at 100 g a
 * litre, measured cold (ASTM C522; Lee, dissertation, Ohio State University 2005, table 5.1); in hot gas it holds back as
 * much more as that is thicker.
 */
export const wool = { resists: 4896, free: 0.96, fibres: 100 * 800 } as const;
/**
 * What a slice of `slice` m of wool round a pipe is for the gas in that (`sides` of `model/gas-pipe.ts`). The gas spreads
 * from the holes outwards, and each ring takes its part, so that the mean way is this integral over the rings. The holes
 * themselves are taken as so many that they hold nothing back.
 */
export function woolRound(pipe: number, can: number, slice: number, thicker: number) {
  const [r, s] = [pipe / 2, can / 2],
    ring = s * s - r * r;
  return {
    room: wool.free * PI * ring * slice,
    way: (s ** 4 * log(s / r) - s * s * ring + (s ** 4 - r ** 4) / 4) / ring ** 2 / (2 * PI * slice),
    drag: wool.resists * thicker,
    fibres: wool.fibres,
  };
}

/**
 * Of a hiss at the valve, the share of its swing that gets out. Its pitch, above some 2 kHz, is too high for the line's
 * slices, so this is worked out from the same pieces: a room that is so many times as wide lets through the mean over all
 * phases of what the plane-wave formula gives, and wool all but nothing (27 to 40 dB less at 2 to 3 kHz as measured; Lee, fig. 7.16 a).
 */
export function hissThrough(pieces: readonly ExhaustPiece[], bore: number) {
  return pieces.reduce((share, { wide, wool: packed }) => {
    const wider = max(1, (wide / bore) ** 2);
    return share * (packed ? 0.03 : min(1, (1 + 0.25 * (wider - 1 / wider) ** 2) ** -0.25));
  }, 1);
}
/** m² of a round pipe. */
export const roundArea = (wide: number) => (PI * wide * wide) / 4;
/** m across a round pipe of so many m². */
export const acrossOf = (area: number) => sqrt((4 * area) / PI);

/**
 * A turbine's scroll as one outline, for the gas line and the picture: `wheel` and `pipe` are the radii of the wheel and of
 * the header that leads into it, and all comes in their unit. Its section is as wide as that pipe where the gas comes in, and
 * shrinks evenly both ways round the shaft to the narrow one across from there, which goes by the housing's nozzle (so many
 * times the engine's own). `ring`: how far from the shaft the sections begin; `room`: the volume of it all.
 */
export function scrollOf(wheel: number, pipe: number, nozzle: number) {
  const ring = 1.06 * wheel + 0.35 * pipe,
    narrow = 0.45 * pipe * sqrt(nozzle),
    // Means over the way round of the radius squared and cubed: a section's middle is its radius further out than the ring.
    square = (pipe * pipe + pipe * narrow + narrow * narrow) / 3,
    cube = ((pipe + narrow) * (pipe * pipe + narrow * narrow)) / 4;
  return { ring, narrow, room: 2 * PI * PI * (ring * square + cube) };
}
