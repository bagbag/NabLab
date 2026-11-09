import { identityCompositionFrame } from '../../composition';
import { createCombiner, sourceFormulas, type CombineMethod, type CombineSettings } from '../../field';
import type { NativeInfluenceId } from '../../fields/native-influence';
import {
  validateFieldDocument,
  type ExperimentReferences,
  type FieldDocument,
  type FieldGroupDefinition,
  type ScalarFieldObject,
} from '../../model/field-document';
import { squareLattice } from '../../model/lattice';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
import { createSpatialState } from '../../runtime/spatial-state';

/** Sum, mean, subtract and max groups at known gains and offsets, read against the CPU formulas. */
const refs: ExperimentReferences = { painted: '$painted', living: '$living', scalarAggregate: '$scalar' };
const softness = 0.18;
const base = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });

type Leaf = Readonly<{
  id: string;
  formula: NativeInfluenceId;
  x: number;
  y: number;
  size: number;
  gain: number;
  offset: number;
}>;
type Group = Readonly<{
  id: string;
  method: CombineMethod;
  gain: number;
  offset: number;
  children: readonly Node[];
}> &
  CombineSettings;
type Node = (Leaf | Group) & Readonly<{ enabled?: false }>;

const leaf = (
  id: string,
  formula: NativeInfluenceId,
  x: number,
  y: number,
  gain: number,
  offset: number,
): Leaf => ({
  id,
  formula,
  x,
  y,
  size: 0.3,
  gain,
  offset,
});

export const contributionsDocumentA: Group = {
  id: '$scalar',
  method: 'sum',
  gain: 1.25,
  offset: 0.1,
  children: [
    leaf('A', 'blob', 0.45, 0.5, 0.9, 0.05),
    leaf('B', 'ring', 0.55, 0.45, 0.7, -0.1),
    {
      id: 'M',
      method: 'mean',
      gain: 0.5,
      offset: 0.2,
      children: [leaf('C', 'square', 0.5, 0.55, 1.1, 0), leaf('D', 'diamond', 0.4, 0.4, 0.6, 0.1)],
    },
    {
      id: 'S',
      method: 'subtract',
      gain: 0.75,
      offset: 0.15,
      children: [
        { ...leaf('Y', 'blob', 0.5, 0.5, 1, 0), enabled: false },
        leaf('E', 'cone', 0.6, 0.6, 0.8, 0.02),
        leaf('F', 'ellipse', 0.42, 0.58, 0.5, -0.05),
      ],
    },
    {
      id: 'X',
      method: 'max',
      gain: 0.8,
      offset: -0.1,
      children: [leaf('G', 'blob', 0.48, 0.47, 1, 0), leaf('H', 'ring', 0.53, 0.52, 1.2, 0.1)],
    },
    { ...leaf('Z', 'blob', 0.5, 0.5, 1, 0), enabled: false },
  ],
};

/** Saturating sum over a blended Max, a blended Min and a Strongest group with a negative lobe. */
export const contributionsDocumentC: Group = {
  id: '$scalar',
  method: 'saturate',
  level: 0.8,
  gain: 1.2,
  offset: 0.05,
  children: [
    leaf('A', 'blob', 0.45, 0.5, 0.9, 0.05),
    {
      id: 'P',
      method: 'max',
      blend: { width: 0.6, profile: 'circular' },
      gain: 1,
      offset: 0,
      // Close values, so every sample point lies inside the blend band and the kernel matters.
      children: [leaf('B', 'blob', 0.5, 0.5, 0.8, 0), leaf('C', 'blob', 0.52, 0.5, 0.85, 0)],
    },
    {
      id: 'R',
      method: 'min',
      blend: { width: 0.5, profile: 'cubic' },
      gain: 1,
      offset: 0,
      children: [leaf('F', 'blob', 0.45, 0.45, 0.9, 0), leaf('G', 'blob', 0.55, 0.5, 0.8, 0)],
    },
    {
      id: 'Q',
      method: 'strongest',
      gain: 0.9,
      offset: 0,
      children: [leaf('D', 'diamond', 0.4, 0.4, 0.6, 0.1), leaf('E', 'cone', 0.6, 0.6, -1.4, 0)],
    },
  ],
};

export const contributionsDocumentD: Group = {
  id: '$scalar',
  method: 'strongest',
  gain: 1,
  offset: 0,
  children: [
    leaf('A', 'blob', 0.45, 0.5, 0.9, 0.05),
    leaf('B', 'ring', 0.55, 0.45, -1.3, 0.1),
    // C and T tie in magnitude at every point with opposite signs: the first child, C, must win.
    leaf('C', 'square', 0.5, 0.55, 2, 0),
    leaf('T', 'square', 0.5, 0.55, -2, 0),
  ],
};

export const contributionsDocumentB: Group = {
  id: '$scalar',
  method: 'max',
  gain: 1.5,
  offset: -0.2,
  children: [
    leaf('A', 'blob', 0.45, 0.5, 0.9, 0.05),
    {
      id: 'N',
      method: 'max',
      gain: 0.9,
      offset: 0,
      children: [leaf('B', 'ring', 0.55, 0.45, 0.7, -0.1), leaf('C', 'square', 0.5, 0.55, 1.1, 0)],
    },
  ],
};

function definition(node: Node): ScalarFieldObject | FieldGroupDefinition {
  const enabled = node.enabled === false ? { enabled: false } : {};
  if ('formula' in node) {
    return {
      ...base(node.id),
      ...enabled,
      kind: 'field',
      frame: { ...identityCompositionFrame, x: node.x, y: node.y, size: node.size },
      gain: node.gain,
      offset: node.offset,
      producer: { kind: 'influence', formula: node.formula, code: '', softness },
    };
  }
  return {
    ...base(node.id),
    ...enabled,
    kind: 'group',
    children: node.children.map(definition),
    memberMotion: { mode: 'still' },
    aggregate: {
      kind: 'scalar',
      method: node.method,
      units: 'dimensionless',
      gain: node.gain,
      offset: node.offset,
      ...(node.blend === undefined ? {} : { blend: node.blend }),
      ...(node.level === undefined ? {} : { level: node.level }),
    },
  };
}

/** The prepared program reading the `$scalar` root, at time 0. */
export function contributionsProgram(root: Group) {
  const painted: ScalarFieldObject = {
    ...base('$painted'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
  };
  const living: FieldGroupDefinition = {
    ...base('$living'),
    kind: 'group',
    children: [definition(root)],
    memberMotion: { mode: 'still' },
    aggregate: null,
  };
  const document: FieldDocument = {
    format: 'nablab',
    version: 2,
    root: {
      ...base('$document'),
      kind: 'group',
      children: [painted, living],
      memberMotion: { mode: 'still' },
      aggregate: null,
    },
  };
  const admitted = validateFieldDocument(document, refs),
    program = createOrderedFieldProgram(document, admitted, refs, 'living', [
      { ref: { object: '$scalar', kind: 'scalar', output: 'value' }, lattice: squareLattice(9) },
    ]);
  return prepareFieldProgram(program, document, { ...createSpatialState(document.root), time: 0 }, []);
}

const formulas = new Map(sourceFormulas.map((formula) => [formula.id, formula]));
const f32 = Math.fround;

/** CPU oracle: a node's value at a world point, through scaleSourceValue-style gain·(v + offset) per node. */
export function oracleValue(node: Node, [x, y]: readonly [number, number]): number {
  if ('formula' in node) {
    const raw = formulas
      .get(node.formula)!
      .evaluate((x - node.x) / node.size, (y - node.y) / node.size, 0, f32(softness));
    return f32(node.gain) * (raw + f32(node.offset));
  }
  const values = node.children
    .filter((child) => child.enabled !== false)
    .map((child) => oracleValue(child, [x, y]));
  // A disabled first child of subtract still takes the first place, as zero.
  if (node.method === 'subtract' && node.children[0]?.enabled === false) {
    values.unshift(0);
  }
  return f32(node.gain) * (createCombiner(node.method, node)(values) + f32(node.offset));
}
