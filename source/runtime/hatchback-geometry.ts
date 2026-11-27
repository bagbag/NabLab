import type { CompositionFrame } from '../composition';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridCellTransform } from '../model/grid-field';
import type { PlaneRegion } from './plane-sum';
import { spatialStrength, type SpatialRuntimeState } from './spatial-state';

type CarPiece = Readonly<{
  frame: CompositionFrame;
  aspect: number;
  wheel: boolean;
  cabin: boolean;
}>;
export type HatchbackBody = Readonly<{
  id: string;
  name: string;
  pieces: readonly CarPiece[];
  blend: number;
}>;

function hatchbackBody(
  node: FieldObjectDefinition,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  state: SpatialRuntimeState,
): HatchbackBody | undefined {
  if (
    node.appearance !== 'hatchback' ||
    node.kind !== 'group' ||
    node.aggregate?.kind !== 'scalar' ||
    node.aggregate.method !== 'union' ||
    node.aggregate.gain <= 0 ||
    node.aggregate.offset !== 0
  ) {
    return undefined;
  }
  const pieces: CarPiece[] = [];
  let minGain = Infinity;
  for (const piece of node.children) {
    if (!enabled.has(piece.id)) {
      continue;
    }
    if (
      piece.kind !== 'field' ||
      piece.producer.kind !== 'shape' ||
      piece.producer.shape === 'box' ||
      piece.offset !== 0
    ) {
      return undefined;
    }
    const gain = spatialStrength(state, piece.id, piece.gain);
    if (gain <= 0) {
      return undefined;
    }
    minGain = Math.min(minGain, gain);
    const wheel = piece.producer.shape === 'circle';
    pieces.push({
      frame: frames.get(piece.id)!,
      aspect: wheel ? 1 : (piece.producer.aspect ?? 1),
      wheel,
      cabin: piece.appearance === 'hatchback-cabin',
    });
  }
  return pieces.length
    ? {
        id: node.id,
        name: node.name,
        pieces,
        blend: ((node.aggregate.blend?.width ?? 0) * (pieces.length - 1)) / minGain,
      }
    : undefined;
}

export function hatchbacksInTunnel(
  grid: GridFieldObject,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  state: SpatialRuntimeState,
) {
  const binding = grid.grid.inputs.obstacles;
  const obstacles = binding && enabled.get(binding.object);
  if (
    !binding ||
    binding.mapping.level !== 0 ||
    obstacles?.kind !== 'group' ||
    obstacles.aggregate?.kind !== 'scalar' ||
    obstacles.aggregate.method !== 'union' ||
    obstacles.aggregate.gain <= 0 ||
    obstacles.aggregate.offset !== 0 ||
    obstacles.aggregate.blend?.width
  ) {
    return { bodies: [], isolated: false };
  }
  const children = obstacles.children.filter(({ id }) => enabled.has(id));
  const bodies = children.flatMap((node) => {
    const body = hatchbackBody(node, enabled, frames, state);
    return body ? [body] : [];
  });
  return { bodies, isolated: bodies.length === children.length };
}

/** Every force link starts at a fluid node at most one cell from its solid neighbour. */
export function hatchbackForceRegions(
  grid: GridFieldObject,
  frame: CompositionFrame,
  bodies: readonly HatchbackBody[],
): readonly PlaneRegion[] | undefined {
  const [a, b, c, d, e, f] = gridCellTransform(grid, frame);
  const scale = Math.hypot(a, b);
  const regions = bodies.map(({ pieces, blend }) => {
    const boxes = pieces.map(({ frame: piece, aspect }) => {
      const angle = piece.rotation - frame.rotation;
      const cos = Math.abs(Math.cos(angle));
      const sin = Math.abs(Math.sin(angle));
      const x = a * piece.x + b * piece.y + c;
      const y = d * piece.x + e * piece.y + f;
      const w = piece.size * scale * (aspect * cos + sin);
      const h = piece.size * scale * (aspect * sin + cos);
      return { x0: x - w, y0: y - h, x1: x + w, y1: y + h };
    });
    const pad = 1 + blend * scale;
    return {
      x0: Math.floor(Math.min(...boxes.map(({ x0 }) => x0)) - pad),
      y0: Math.floor(Math.min(...boxes.map(({ y0 }) => y0)) - pad),
      x1: Math.ceil(Math.max(...boxes.map(({ x1 }) => x1)) + pad) + 1,
      y1: Math.ceil(Math.max(...boxes.map(({ y1 }) => y1)) + pad) + 1,
    };
  });
  return regions.some((a, i) =>
    regions.slice(i + 1).some((b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1),
  )
    ? undefined
    : regions;
}
