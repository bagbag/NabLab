import { composeCompositionFrames, compositionTransformPoint, type CompositionFrame } from '../composition';
import { createCombiner } from '../field';
import { shapeDistance } from '../fields/shape-field';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridCellTransform } from '../model/grid-field';
import { holdsWing, pivotPlace, sectionOutline } from '../model/naca-wing';
import type { ObjectAppearance } from '../model/scene-presentation';
import type { ViewPoint } from '../model/view-transform';
import type { PlaneRegion } from './plane-sum';

/** A thing standing in a wind tunnel, as the air sees it. */
export type WindBody = Readonly<{
  id: string;
  name: string;
  /** The piece that is shown: the body itself, or the one of its shapes that is switched on. */
  form: string;
  formName: string;
  appearance: ObjectAppearance;
  frame: CompositionFrame;
  /** The shown piece's rotation in the world. */
  rotation: number;
  /** Its edge in the world: the upper side from the left, then the lower side back. */
  outline: readonly ViewPoint[];
}>;

const identity: CompositionFrame = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
type Solid = Readonly<{
  /** Positive inside, as the grid's obstacle input samples it. */
  depth: (x: number, y: number) => number;
  /** How far from (0.5, 0.5) it extends at most. */
  reach: number;
}>;

function solidOf(node: FieldObjectDefinition, parent: CompositionFrame): Solid | undefined {
  const frame = composeCompositionFrames(parent, node.frame);
  if (node.kind === 'group' && node.aggregate?.kind === 'scalar') {
    const parts = node.children.filter(({ enabled }) => enabled).map((child) => solidOf(child, frame));
    if (!parts.length || !parts.every((part) => part !== undefined)) {
      return undefined;
    }
    const combine = createCombiner(node.aggregate.method, { blend: node.aggregate.blend });
    const reaches = parts.map(({ reach }) => reach);
    return {
      depth: (x, y) => combine(parts.map(({ depth }) => depth(x, y))),
      reach: node.aggregate.method === 'intersection' ? Math.min(...reaches) : Math.max(...reaches),
    };
  }
  if (node.kind !== 'field' || node.producer.kind !== 'shape') {
    return undefined;
  }
  const { producer } = node;
  const aspect = producer.shape === 'circle' ? 1 : producer.aspect;
  const cos = Math.cos(frame.rotation),
    sin = Math.sin(frame.rotation);
  const rounded = node.offset ?? 0;
  return {
    depth: (x, y) => {
      const dx = (x - frame.x) / frame.size,
        dy = (y - frame.y) / frame.size;
      return (
        rounded + frame.size * shapeDistance(producer.shape, aspect, cos * dx + sin * dy, cos * dy - sin * dx)
      );
    },
    reach: rounded + Math.hypot(frame.x - 0.5, frame.y - 0.5) + frame.size * Math.hypot(aspect, 1),
  };
}

const outlineColumns = 120;
/** By what gives a form its edge, not by the form: a drag makes a new form for every step. */
const outlines = new WeakMap<
  object,
  Readonly<{ size: number; aggregate: unknown; outline: readonly ViewPoint[] }>
>();

/** The edge of a form in its own frame. Every form is one piece from top to bottom in each column. */
function formOutline(form: FieldObjectDefinition): readonly ViewPoint[] {
  // A shape's own size counts, its place and tilt do not.
  const size = form.kind === 'group' ? 1 : form.frame.size;
  const [shape, aggregate] =
    form.kind === 'group'
      ? [form.children, form.aggregate]
      : [form.kind === 'field' ? form.producer : form, undefined];
  const known = outlines.get(shape);
  if (known?.size === size && known.aggregate === aggregate) {
    return known.outline;
  }
  const solid = solidOf({ ...form, frame: { ...identity, size } }, identity);
  const upper: ViewPoint[] = [];
  const lower: ViewPoint[] = [];
  if (solid) {
    const { depth, reach } = solid;
    const edge = (x: number, side: 1 | -1) => {
      const step = (2 * reach) / 400;
      for (let k = 0; k <= 400; k++) {
        const y = 0.5 + side * (k * step - reach);
        const here = depth(x, y);
        if (here > 0) {
          const before = depth(x, y - side * step);
          return y - (side * step * here) / Math.max(here - before, 1e-9);
        }
      }
      return undefined;
    };
    const inside = Array.from({ length: 801 }, (_, k) => 0.5 + reach * (k / 400 - 1)).filter(
      (x) => edge(x, 1) !== undefined,
    );
    const left = inside[0],
      right = inside.at(-1)!;
    for (let k = 0; k <= outlineColumns && inside.length; k++) {
      // Columns lie closer towards the ends, where a body is round.
      const x = (left + right) / 2 - ((right - left) / 2) * Math.cos((Math.PI * k) / outlineColumns);
      const top = edge(x, 1);
      if (top !== undefined) {
        upper.push({ x, y: top });
        lower.unshift({ x, y: edge(x, -1)! });
      }
    }
  }
  const outline = [...upper, ...lower];
  outlines.set(shape, { size, aggregate, outline });
  return outline;
}

/** The wing that belongs to a tunnel itself, at the tilt it has now, in degrees; its id is the grid's. */
export function windWing(
  { id, grid }: GridFieldObject,
  frame: CompositionFrame,
  tilt: number,
): WindBody | undefined {
  if (!holdsWing(grid)) {
    return undefined;
  }
  const { chord } = grid.params,
    world = (x: number, y: number) => compositionTransformPoint(frame, 0.5 + x, 0.5 + y),
    hub = world(pivotPlace.x, pivotPlace.y),
    rotation = frame.rotation + (tilt * Math.PI) / 180,
    place = { ...hub, size: chord * frame.size, rotation };
  return {
    id,
    name: 'Wing',
    form: id,
    formName: 'NACA 0012',
    appearance: 'wind-wing',
    frame: { ...hub, size: frame.size, rotation },
    rotation,
    outline: sectionOutline.map(({ x, y }) => compositionTransformPoint(place, 0.5 + x, 0.5 + y)),
  };
}

/**
 * The bodies in a wind tunnel: its own wing, at `tilt` or else at the tilt it is set to, and the members of the union its
 * Obstacles input reads that have a skin.
 */
export function windBodies(
  grid: GridFieldObject,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  tilt = grid.grid.params.tilt,
): readonly WindBody[] {
  const place = frames.get(grid.id),
    wing = place && windWing(grid, place, tilt);
  if (wing) {
    return [wing];
  }
  const input = grid.grid.inputs.obstacles;
  const obstacles = input && enabled.get(input.object);
  if (obstacles?.kind !== 'group') {
    return [];
  }
  return obstacles.children.flatMap((body): WindBody[] => {
    if (!enabled.has(body.id)) {
      return [];
    }
    const form =
      body.appearance || body.kind !== 'group'
        ? body
        : body.children.find((child) => enabled.has(child.id) && child.appearance);
    const outline = form?.appearance ? formOutline(form) : [];
    if (!form?.appearance || !outline.length) {
      return [];
    }
    const world = frames.get(form.id)!;
    // The outline of a shape already has its size.
    const place = { ...world, size: form.kind === 'group' ? world.size : world.size / form.frame.size };
    return [
      {
        id: body.id,
        name: body.name,
        form: form.id,
        formName: form.name,
        appearance: form.appearance,
        frame: frames.get(body.id)!,
        rotation: world.rotation,
        outline: outline.map(({ x, y }) => compositionTransformPoint(place, x, y)),
      },
    ];
  });
}

/**
 * The columns of the grid whose force belongs to each body, split halfway between neighbours; undefined where two bodies
 * stand above one another or touch.
 */
export function windForceRegions(
  grid: GridFieldObject,
  frame: CompositionFrame,
  bodies: readonly WindBody[],
  nodes: readonly [number, number],
): readonly PlaneRegion[] | undefined {
  const [a, b, c] = gridCellTransform(grid, frame);
  const spans = bodies.map(({ outline }) => {
    const columns = outline.map(({ x, y }) => a * x + b * y + c);
    return { from: Math.min(...columns), to: Math.max(...columns) };
  });
  const order = spans.map((_, at) => at).sort((p, q) => spans[p].from - spans[q].from);
  const regions: PlaneRegion[] = [];
  for (const [place, at] of order.entries()) {
    const before = place ? spans[order[place - 1]].to : -Infinity;
    const after = place + 1 < order.length ? spans[order[place + 1]].from : Infinity;
    if (spans[at].from - before < 3) {
      return undefined;
    }
    regions[at] = {
      x0: place ? Math.round((before + spans[at].from) / 2) : 0,
      x1: place + 1 < order.length ? Math.round((spans[at].to + after) / 2) : nodes[0],
      y0: 0,
      y1: nodes[1],
    };
  }
  return regions;
}
