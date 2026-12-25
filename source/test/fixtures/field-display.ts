import { identityCompositionFrame as frame } from '../../composition';
import type { CombineMethod } from '../../field';
import type { NativeInfluenceId } from '../../fields/native-influence';
import { squareLattice } from '../../model/lattice';
import type {
  FieldNumericDescriptor,
  FieldProgramInstruction,
  PreparedFieldProgram,
} from '../../runtime/field-plan';

/** `paints` gives the samples per side of each Paint leaf after the native ones. */
export function displayFixture(
  formulas: readonly NativeInfluenceId[] = ['blob'],
  method: CombineMethod = 'sum',
  paints: readonly number[] = [],
): PreparedFieldProgram {
  const output = { nativeKind: 'scalar', units: 'dimensionless' } as const;
  const instructions: FieldProgramInstruction[] = formulas.map((formula, i) => ({
    id: `native-${i}`,
    kind: 'native-scalar',
    formula,
    output,
  }));
  const descriptors: FieldNumericDescriptor[] = formulas.map((_, i) => ({
    instruction: i,
    id: `native-${i}`,
    kind: 'native-scalar',
    frame: { ...frame, x: 0.4 + i * 0.005, size: 0.8, rotation: 0.2 },
    gain: i % 2 ? -0.2 : 0.3,
    offset: -0.1,
    softness: 0.12,
    time: 3600.37,
  }));
  const residentInputs: PreparedFieldProgram['residentInputs'][number][] = [];
  for (const samples of paints) {
    const instruction = instructions.length,
      id = `painted-${instruction}`;
    instructions.push({ id, kind: 'resident-input', output, outside: 'unavailable' });
    descriptors.push({
      instruction,
      id,
      kind: 'painted',
      frame,
      ...(residentInputs.length ? { gain: -0.4, offset: 0.1 } : { gain: 0.6, offset: -0.2 }),
    });
    residentInputs.push({
      instruction,
      id,
      wordOffset: 5 + residentInputs.length * 9,
      samples,
      dimensions: [samples, samples],
      frame: { ...frame },
      reconstruction: 'component-bilinear',
      outside: 'unavailable',
    });
  }
  const index = instructions.length;
  instructions.push({
    id: 'selected',
    kind: 'scalar-reducer',
    method,
    output,
    operands: instructions.map((_, instruction) => ({
      instruction,
      selection: { kind: 'scalar', output: 'value' },
      selectedOutput: output,
    })),
  });
  descriptors.push({
    instruction: index,
    id: 'selected',
    kind: 'scalar-reducer',
    frame,
    gain: 0.7,
    offset: 0.05,
  });
  const closure = instructions.map((_, i) => i);
  const root = {
    instruction: index,
    object: 'selected',
    nativeSelection: { kind: 'scalar', output: 'value' } as const,
    nativeOutput: output,
    lattice: squareLattice(3),
    sampleOffset: 0,
    sampleCount: 9,
    closure,
  };
  return {
    program: {
      instructions,
      roots: [root],
      requests: [
        { nativeRoot: 0, object: root.object, selection: root.nativeSelection, outputUnits: output.units },
      ],
      jobs: [
        {
          nativeRoot: 0,
          lattice: root.lattice,
          invocationOffset: 0,
          invocationCount: 9,
          closure,
        },
      ],
      bound: [],
      closure,
    },
    descriptors,
    residentInputs,
  };
}
