import type { CompositionFrame } from '../composition';
import { shapeOutline } from '../fields/shape-field';
import type { FieldObjectDefinition } from '../model/field-document';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';

type Ring = readonly ViewPoint[];
/** One closed piece of glass: an outer edge and the edges of its holes, in any order. */
type GlassPiece = readonly Ring[];

/** Traced glass is large and never changes, so it stands in the overlay's compare text by its number alone. */
class TracedGlass {
  static #count = 0;
  readonly #id = ++TracedGlass.#count;
  readonly pieces: readonly GlassPiece[];
  constructor(pieces: readonly GlassPiece[]) {
    this.pieces = pieces;
  }
  toJSON(): number {
    return this.#id;
  }
}

/** The glass that a wave runs in, as it is filled: its pieces and the canvas transform that takes them to CSS pixels. */
export type GlassBody = Readonly<{
  glass: TracedGlass | Readonly<{ pieces: readonly GlassPiece[] }>;
  place: readonly [number, number, number, number, number, number];
}>;

const traced = new WeakMap<readonly number[], TracedGlass>();

/** The outline of a painted index at half its height, in the frame of the object: 0 is its centre, 1 its width. */
export function traceGlass(values: readonly number[], n: number): TracedGlass {
  const known = traced.get(values);
  if (known) {
    return known;
  }
  const top = values.reduce((most, value) => Math.max(most, value), 0),
    level = top / 2;
  // A picture of two values has stairs for edges; one with soft rims gives its edge to a part of a sample.
  const stairs = values.every((value) => value === 0 || value === top);
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= n || j >= n ? 0 : values[j * n + i]);
  // An edge between two samples: twice its first sample's number, and one more where it goes down.
  const row = n + 2;
  const edge = (i: number, j: number, down: 0 | 1) => 2 * ((j + 1) * row + i + 1) + down;
  const next = new Map<number, number>();
  const points = new Map<number, ViewPoint>();
  const cut = (i: number, j: number, down: 0 | 1) => {
    const key = edge(i, j, down);
    if (!points.has(key)) {
      const a = at(i, j),
        b = down ? at(i, j + 1) : at(i + 1, j),
        t = (level - a) / (b - a);
      points.set(key, { x: i + (down ? 0 : t), y: j + (down ? t : 0) });
    }
    return key;
  };
  for (let j = -1; top > 0 && j < n; j++) {
    for (let i = -1; i < n; i++) {
      const code =
        Number(at(i, j) > level) +
        2 * Number(at(i + 1, j) > level) +
        4 * Number(at(i + 1, j + 1) > level) +
        8 * Number(at(i, j + 1) > level);
      if (code === 0 || code === 15) {
        continue;
      }
      const up = () => cut(i, j, 0),
        right = () => cut(i + 1, j, 1),
        low = () => cut(i, j + 1, 0),
        left = () => cut(i, j, 1);
      // The glass is always on the same side, so each piece follows on from the last.
      const ways: Readonly<Record<number, readonly (readonly [() => number, () => number])[]>> = {
        1: [[left, up]],
        2: [[up, right]],
        3: [[left, right]],
        4: [[right, low]],
        5: [
          [left, up],
          [right, low],
        ],
        6: [[up, low]],
        7: [[left, low]],
        8: [[low, left]],
        9: [[low, up]],
        10: [
          [up, right],
          [low, left],
        ],
        11: [[low, right]],
        12: [[right, left]],
        13: [[right, up]],
        14: [[up, left]],
      };
      for (const [from, to] of ways[code]) {
        next.set(from(), to());
      }
    }
  }
  const rings: Ring[] = [];
  for (const start of points.keys()) {
    const ring: ViewPoint[] = [];
    for (let key: number | undefined = start; key !== undefined && next.has(key);) {
      ring.push(points.get(key)!);
      const follow = next.get(key);
      next.delete(key);
      key = follow;
    }
    if (ring.length > 2) {
      rings.push(
        straightened(ring, stairs ? 1.05 : 0.1).map(({ x, y }) => ({
          x: x / (n - 1) - 0.5,
          y: y / (n - 1) - 0.5,
        })),
      );
    }
  }
  const glass = new TracedGlass([rings]);
  traced.set(values, glass);
  return glass;
}

/** The ring without the points that lie within `tolerance` of the line between those that are kept. */
function straightened(ring: Ring, tolerance: number): Ring {
  const first = ring[0];
  let far = 0;
  ring.forEach(({ x, y }, i) => {
    if (Math.hypot(x - first.x, y - first.y) > Math.hypot(ring[far].x - first.x, ring[far].y - first.y)) {
      far = i;
    }
  });
  const kept = new Set([0, far]);
  const spans: [number, number][] = [
    [0, far],
    [far, ring.length],
  ];
  for (let span = spans.pop(); span; span = spans.pop()) {
    const [from, to] = span,
      a = ring[from],
      b = ring[to % ring.length],
      length = Math.hypot(b.x - a.x, b.y - a.y);
    let most = tolerance,
      worst: number | undefined;
    for (let i = from + 1; i < to; i++) {
      const { x, y } = ring[i];
      const off = length
        ? Math.abs((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) / length
        : Math.hypot(x - a.x, y - a.y);
      if (off > most) {
        most = off;
        worst = i;
      }
    }
    if (worst !== undefined) {
      kept.add(worst);
      spans.push([from, worst], [worst, to]);
    }
  }
  return [...kept].sort((a, b) => a - b).map((i) => ring[i]);
}

function shapeRing(object: FieldObjectDefinition, frame: CompositionFrame): Ring | undefined {
  if (object.kind !== 'field' || object.producer.kind !== 'shape' || object.gain <= 0) {
    return undefined;
  }
  const { producer } = object,
    c = Math.cos(frame.rotation) * frame.size,
    s = Math.sin(frame.rotation) * frame.size;
  return shapeOutline(producer.shape, producer.shape === 'circle' ? 1 : producer.aspect)
    .flatMap((piece) =>
      piece.kind === 'line'
        ? [{ x: piece.ax, y: piece.ay }]
        : Array.from({ length: 33 }, (_, i) => {
            const angle = piece.mid + (i / 16 - 1) * piece.half;
            return { x: piece.x + piece.r * Math.cos(angle), y: piece.y + piece.r * Math.sin(angle) };
          }),
    )
    .map(({ x, y }) => ({ x: frame.x + c * x - s * y, y: frame.y + s * x + c * y }));
}

/** The shapes under an index object; what a group cuts out of a shape is a hole in it. */
function shapePieces(
  object: FieldObjectDefinition,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
): readonly GlassPiece[] {
  if (!enabled.has(object.id)) {
    return [];
  }
  if (object.kind !== 'group') {
    const ring = shapeRing(object, frames.get(object.id)!);
    return ring ? [[ring]] : [];
  }
  const { aggregate } = object;
  if (aggregate?.kind !== 'scalar' || aggregate.gain <= 0) {
    return [];
  }
  const pieces = object.children.flatMap((child) => shapePieces(child, enabled, frames));
  return aggregate.method === 'cut' && pieces.length ? [pieces.flat()] : pieces;
}

/** Glass painted as an index picture or built up from shapes; undefined for what has no outline of its own. */
export function planGlassBody(
  object: FieldObjectDefinition,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
): GlassBody | undefined {
  const css = (x: number, y: number) => viewWorldToCss(view, { x, y });
  if (object.kind === 'field' && object.producer.kind === 'painted') {
    const frame = frames.get(object.id);
    if (!frame || object.gain <= 0) {
      return undefined;
    }
    const c = Math.cos(frame.rotation) * frame.size,
      s = Math.sin(frame.rotation) * frame.size,
      o = css(frame.x, frame.y),
      a = css(frame.x + c, frame.y + s),
      b = css(frame.x - s, frame.y + c);
    return {
      glass: traceGlass(object.producer.values, object.producer.samples),
      place: [a.x - o.x, a.y - o.y, b.x - o.x, b.y - o.y, o.x, o.y],
    };
  }
  if (
    object.kind !== 'group' ||
    (object.aggregate?.kind === 'scalar' && object.aggregate.method === 'intersection')
  ) {
    return undefined;
  }
  const pieces = shapePieces(object, enabled, frames).map((piece) =>
    piece.map((ring) => ring.map(({ x, y }) => css(x, y))),
  );
  return pieces.length ? { glass: { pieces }, place: [1, 0, 0, 1, 0, 0] } : undefined;
}

export function paintGlassBody(context: CanvasRenderingContext2D, { glass, place }: GlassBody): void {
  const scale = Math.hypot(place[0], place[1]);
  context.save();
  context.transform(...place);
  context.lineJoin = 'round';
  for (const piece of glass.pieces) {
    context.beginPath();
    for (const ring of piece) {
      ring.forEach(({ x, y }, i) => (i ? context.lineTo(x, y) : context.moveTo(x, y)));
      context.closePath();
    }
    // Clear enough for the light inside to keep its colours, blue enough to be seen where it is dark.
    context.fillStyle = 'rgba(122,178,232,.2)';
    context.fill('evenodd');
    context.save();
    context.clip('evenodd');
    context.strokeStyle = 'rgba(190,224,255,.2)';
    context.lineWidth = 8 / scale;
    context.stroke();
    context.restore();
    context.strokeStyle = 'rgba(200,228,250,.7)';
    context.lineWidth = 1.25 / scale;
    context.stroke();
  }
  context.restore();
}
