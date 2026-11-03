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

/** Inspect an already validated document without preparing or evaluating a candidate. */
export function hasRemixableScalarFields(document: ScalarDocument): boolean {
  const visit = (node: ScalarObjectDefinition): boolean =>
    node.enabled && (node.kind === 'group' ? node.children.some(visit) : isRemixableField(node));
  return visit(document.root);
}

/** Prepare one authored edit; runtime GPU validation must still accept its intermediate contributions. */
export function remixScalarDocument(document: ScalarDocument, seed: number): ScalarDocument {
  validateScalarDocument(document);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('Remix seed must be an unsigned 32-bit integer');
  }
  let state = seed;
  const visit = (node: ScalarObjectDefinition): ScalarObjectDefinition => {
    if (!node.enabled) {
      return node;
    }
    if (node.kind === 'group') {
      const children = node.children.map(visit);
      return children.every((child, index) => child === node.children[index]) ? node : { ...node, children };
    }
    if (!isRemixableField(node)) {
      return node;
    }
    // Same local uint32 sequence as scene layouts and range estimates.
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const factor = 0.8 + 0.4 * (state / 0x100000000);
    const gain = node.gain * factor;
    const softness = softShapes.has(node.producer.formula)
      ? node.producer.softness * factor
      : node.producer.softness;
    const producer = softness === node.producer.softness ? node.producer : { ...node.producer, softness };
    return gain === node.gain && producer === node.producer ? node : { ...node, gain, producer };
  };
  const root = visit(document.root) as ScalarDocument['root'];
  const result = root === document.root ? document : { ...document, root };
  validateScalarDocument(result);
  return result;
}
