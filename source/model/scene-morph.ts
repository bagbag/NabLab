import {
  compositionTransformPoint,
  identityCompositionFrame,
  inverseCompositionFrame,
  type CompositionFrame,
} from '../composition';
import type { FieldDocument, FieldObjectDefinition } from './field-document';
import type { FieldEditOperation } from './field-edits';

/** The camera of a workspace: eased with the objects, since they travel in world space. */
export type MorphCamera = Readonly<{ x: number; y: number; zoom: number }>;
/** What a scene change leaves on screen: its document, the poses showing (local frames) and the camera. */
export type MorphShowing = Readonly<{
  document: FieldDocument;
  poses: Readonly<Record<string, Readonly<{ frame: CompositionFrame; removed?: boolean }>>>;
  camera: MorphCamera;
}>;
export type MorphTarget = Readonly<{ document: FieldDocument; camera: MorphCamera }>;
export type MorphStep = Readonly<{ operations: readonly FieldEditOperation[]; camera: MorphCamera }>;

const frameKeys = ['x', 'y', 'size', 'rotation'] as const;

/**
 * Objects of the same formula pair in order across any two setups (the prototype's stepMorph): same kind, same
 * producer kind (the shape for shapes, the formula for influences, the solver for grids), taken in tree order
 * within each. Ids and parents play no part, since catalogue scenes share ids for unrelated objects.
 */
function pairingKey(node: FieldObjectDefinition): string {
  switch (node.kind) {
    case 'group':
      return `group:${node.aggregate?.kind ?? 'none'}`;
    case 'grid':
      return `grid:${node.grid.solver}`;
    case 'field':
      return `field:${node.producer.kind}:${
        node.producer.kind === 'influence'
          ? node.producer.formula
          : node.producer.kind === 'shape'
            ? node.producer.shape
            : ''
      }`;
    default:
      return `${node.kind}:${node.producer.kind}`;
  }
}

function leaves(document: FieldDocument): Map<string, FieldObjectDefinition[]> {
  const byKey = new Map<string, FieldObjectDefinition[]>();
  const visit = (node: FieldObjectDefinition) => {
    const key = pairingKey(node);
    byKey.set(key, [...(byKey.get(key) ?? []), node]);
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(document.root);
  return byKey;
}

/** A moving object's start must lie in its motion box: from outside it (a probe that flew off) nothing travels. */
function mayStartAt(node: FieldObjectDefinition, { x, y }: CompositionFrame): boolean {
  if (node.kind !== 'field' || node.motion.mode === 'still') {
    return true;
  }
  const box = inverseCompositionFrame(node.domain ?? identityCompositionFrame),
    at = compositionTransformPoint(box, x, y);
  return at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1;
}

type Pair = Readonly<{
  id: string;
  group: boolean;
  frame: Readonly<Partial<Record<(typeof frameKeys)[number], readonly [number, number]>>>;
  gain?: readonly [number, number];
  offset?: readonly [number, number];
  softness?: readonly [number, number];
}>;

const differs = (from: number, to: number): readonly [number, number] | undefined =>
  from === to ? undefined : [from, to];

/**
 * The glide from what is showing to the target, or undefined when nothing would move. Eased: a paired object's
 * frame (x, y, size, rotation), a scalar's gain and offset, an influence's softness, a scalar group's gain and
 * offset, and the camera. Everything else (seeds, counts, integers, Look, threshold) takes the target's value
 * under the dissolve. `step(e)` is the patch to apply to the target document: `step(0)` puts every paired object
 * where it was showing, `step(1)` leaves the target exactly.
 */
export function planMorph(
  showing: MorphShowing,
  target: MorphTarget,
): ((e: number) => MorphStep) | undefined {
  const from = leaves(showing.document),
    pairs: Pair[] = [];
  for (const [key, targets] of leaves(target.document)) {
    const sources = (from.get(key) ?? []).filter((node) => !showing.poses[node.id]?.removed);
    targets.slice(0, sources.length).forEach((after, index) => {
      const before = sources[index],
        pose = showing.poses[before.id]?.frame ?? before.frame;
      if (!mayStartAt(after, pose)) {
        return;
      }
      const frame: Record<string, readonly [number, number]> = {};
      for (const frameKey of frameKeys) {
        const range = differs(pose[frameKey], after.frame[frameKey]);
        if (range) {
          frame[frameKey] = range;
        }
      }
      let pair: Pair = { id: after.id, group: after.kind === 'group', frame };
      if (before.kind === 'field' && after.kind === 'field') {
        pair = {
          ...pair,
          gain: differs(before.gain, after.gain),
          offset: differs(before.offset, after.offset),
          ...(before.producer.kind === 'influence' && after.producer.kind === 'influence'
            ? { softness: differs(before.producer.softness, after.producer.softness) }
            : {}),
        };
      } else if (
        before.kind === 'group' &&
        after.kind === 'group' &&
        before.aggregate?.kind === 'scalar' &&
        after.aggregate?.kind === 'scalar'
      ) {
        pair = {
          ...pair,
          gain: differs(before.aggregate.gain, after.aggregate.gain),
          offset: differs(before.aggregate.offset, after.aggregate.offset),
        };
      }
      if (Object.keys(frame).length || pair.gain || pair.offset || pair.softness) {
        pairs.push(pair);
      }
    });
  }
  const cameraMoves = (['x', 'y', 'zoom'] as const).some((key) => showing.camera[key] !== target.camera[key]);
  if (!pairs.length && !cameraMoves) {
    return undefined;
  }
  return (e) => {
    const at = ([a, b]: readonly [number, number]) => (e >= 1 ? b : a + (b - a) * e);
    const operations: FieldEditOperation[] = [];
    for (const { id, group, frame, gain, offset, softness } of pairs) {
      const moved = Object.entries(frame).map(([key, range]) => [key, at(range)] as const);
      if (moved.length) {
        operations.push({
          kind: 'patch-spatial-transform',
          target: id,
          patch: { frame: Object.fromEntries(moved) },
        });
      }
      const values = {
        ...(gain ? { gain: at(gain) } : {}),
        ...(offset ? { offset: at(offset) } : {}),
      };
      if (Object.keys(values).length) {
        operations.push(
          group
            ? { kind: 'patch-scalar-aggregate', target: id, patch: values }
            : { kind: 'patch-scalar-values', targets: [id], patch: values },
        );
      }
      if (softness) {
        operations.push({
          kind: 'patch-scalar-influence',
          targets: [id],
          patch: { softness: at(softness) },
        });
      }
    }
    const lerp = (key: keyof MorphCamera) => at([showing.camera[key], target.camera[key]]);
    return { operations, camera: { x: lerp('x'), y: lerp('y'), zoom: lerp('zoom') } };
  };
}
