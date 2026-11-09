import { sourceFormulas } from '../field';
import {
  validateScalarDocument,
  type ScalarDocument,
  type ScalarFieldDefinition,
  type ScalarObjectDefinition,
} from './scalar-document';

const softShapes = new Set(
  sourceFormulas.filter((formula) => formula.supportsSoftness).map((formula) => formula.id),
);

function isRemixableField(node: ScalarObjectDefinition): node is ScalarFieldDefinition & {
  producer: Extract<ScalarFieldDefinition['producer'], { kind: 'influence' }>;
} {
  return (
    node.kind === 'field' &&
    node.enabled &&
    node.producer.kind === 'influence' &&
    node.producer.formula !== 'custom' &&
    node.gain !== 0
  );
}

/**
 * What one Mutate press varies. `amount` is the largest relative change, in (0, 1]; `scope` names the objects (and
 * so their descendants) to vary, else everything; `stationary` lists the fields whose size and position may vary
 * (moving objects keep their pose until fx-fev's pose-history contract); absent means none.
 */
export type MutateOptions = Readonly<{
  amount: number;
  scope?: ReadonlySet<string>;
  stationary?: ReadonlySet<string>;
}>;

export const mutateAmountBounds = { min: 0.05, max: 1, default: 0.3 } as const;
/** The same rule in whole percent, for the Amount control. */
export const mutateAmountPercent = {
  min: Math.round(mutateAmountBounds.min * 100),
  max: Math.round(mutateAmountBounds.max * 100),
  default: Math.round(mutateAmountBounds.default * 100),
} as const;
/** A varied value never collapses to zero, so a mutated field stays mutable. */
const minimumFactor = 0.05;
/** The largest position shift at Amount 100%, in the parent's units. */
const maximumShift = 0.25;

function validateAmount(amount: number): void {
  if (!(amount >= mutateAmountBounds.min && amount <= mutateAmountBounds.max)) {
    throw new Error('Mutate amount must be between 5% and 100%');
  }
}

/** Fields the options reach: remixable, and inside the scope. */
function varied(document: ScalarDocument, scope: ReadonlySet<string> | undefined) {
  const result: ScalarFieldDefinition[] = [];
  const visit = (node: ScalarObjectDefinition, inScope: boolean): void => {
    if (!node.enabled) {
      return;
    }
    inScope = inScope || scope === undefined || scope.has(node.id);
    if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, inScope));
    } else if (inScope && isRemixableField(node)) {
      result.push(node);
    }
  };
  visit(document.root, false);
  return result;
}

/** Inspect an already validated document without preparing or evaluating a candidate. */
export function hasRemixableScalarFields(document: ScalarDocument, scope?: ReadonlySet<string>): boolean {
  return varied(document, scope).length > 0;
}

/** Prepare one authored edit; runtime GPU validation must still accept its intermediate contributions. */
export function remixScalarDocument(
  document: ScalarDocument,
  seed: number,
  options: MutateOptions,
): ScalarDocument {
  validateScalarDocument(document);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('Remix seed must be an unsigned 32-bit integer');
  }
  validateAmount(options.amount);
  const chosen = new Set(varied(document, options.scope).map((field) => field.id));
  let state = seed;
  // Same local uint32 sequence as scene layouts and range estimates; signed in [-1, 1).
  const draw = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (2 * state) / 0x100000000 - 1;
  };
  const factor = () => Math.max(minimumFactor, 1 + options.amount * draw());
  const visit = (node: ScalarObjectDefinition): ScalarObjectDefinition => {
    if (!node.enabled) {
      return node;
    }
    if (node.kind === 'group') {
      const children = node.children.map(visit);
      return children.every((child, index) => child === node.children[index]) ? node : { ...node, children };
    }
    if (!chosen.has(node.id) || !isRemixableField(node)) {
      return node;
    }
    const strength = factor();
    const gain = node.gain * strength;
    const softness = softShapes.has(node.producer.formula)
      ? node.producer.softness * strength
      : node.producer.softness;
    const producer = softness === node.producer.softness ? node.producer : { ...node.producer, softness };
    let frame = node.frame;
    if (options.stationary?.has(node.id)) {
      const size = frame.size * factor();
      const shift = (value: number) =>
        Math.min(
          Math.max(value + maximumShift * options.amount * draw(), Math.min(value, 0)),
          Math.max(value, 1),
        );
      frame = { ...frame, size, x: shift(frame.x), y: shift(frame.y) };
    }
    return gain === node.gain && producer === node.producer && frame === node.frame
      ? node
      : { ...node, gain, producer, frame };
  };
  const root = visit(document.root) as ScalarDocument['root'];
  const result = root === document.root ? document : { ...document, root };
  validateScalarDocument(result);
  return result;
}
